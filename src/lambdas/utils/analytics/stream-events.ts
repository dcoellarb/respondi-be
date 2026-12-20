import {
  AnalyticsValue,
  SERVER_EVENTS,
  ServerEvent,
  businessEvent,
  businessGroupIdentify,
} from "./events";
import { isDemoBusinessPhone } from "./exclusions";

/**
 * Maps one DynamoDB stream record (already unmarshalled) to analytics events.
 *
 * Allowlist only: entity types not handled here produce nothing. That keeps
 * conversations, reply blocks, phone/page/IG lookups, plans, consent and
 * invoices out of analytics. Properties are picked field by field; items are
 * never forwarded whole (they hold tokens, fiscal data, names and phones).
 */
export interface StreamRecordInput {
  eventName: "INSERT" | "MODIFY" | "REMOVE";
  /** Stream record id; seeds deterministic event ids so retries dedupe. */
  eventId: string;
  /** ApproximateCreationDateTime (epoch seconds). */
  approximateCreationTime?: number;
  /** True when DynamoDB's TTL removed the item (userIdentity = dynamodb service). */
  removedByTtl?: boolean;
  newItem?: Record<string, unknown>;
  oldItem?: Record<string, unknown>;
}

type Item = Record<string, unknown>;

const ACC_PREFIX = "ACC#";

const CHANNEL_BY_ENTITY: Record<string, string> = {
  WHATSAPP: "whatsapp",
  MESSENGER: "messenger",
  INSTAGRAM: "instagram",
};

const CONTENT_BY_ENTITY: Record<string, string> = {
  PRODUCT: "product",
  FAQ: "faq",
  ADDRESS: "address",
};

/** PROFILE attributes that change without meaning anything for analytics. */
const PROFILE_NOISE_KEYS = new Set(["updatedAt", "messagesCount", "businessSummary"]);

function str(value: unknown): string | undefined {
  return typeof value === "string" && value ? value : undefined;
}

function num(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function accountIdOf(item: Item): string | undefined {
  const direct = str(item.accountId);
  if (direct) return direct;
  const pk = str(item.PK);
  return pk?.startsWith(ACC_PREFIX) ? pk.slice(ACC_PREFIX.length) : undefined;
}

interface PlanLike {
  name?: string;
  frequency?: string;
  price?: number;
}

function planOf(item: Item | undefined): PlanLike | null {
  const plan = item?.plan;
  if (!plan || typeof plan !== "object") return null;
  const p = plan as Record<string, unknown>;
  const name = str(p.name);
  if (!name) return null;
  return { name, frequency: str(p.frequency), price: num(p.price) };
}

function planProps(plan: PlanLike | null, prefix = ""): Record<string, AnalyticsValue | undefined> {
  return {
    [`${prefix}plan_name`]: plan?.name,
    [`${prefix}plan_frequency`]: plan?.frequency,
    [`${prefix}plan_price`]: plan?.price,
  };
}

function changed(oldItem: Item, newItem: Item): string[] {
  const keys = new Set([...Object.keys(oldItem), ...Object.keys(newItem)]);
  return [...keys].filter(
    (key) => JSON.stringify(oldItem[key]) !== JSON.stringify(newItem[key]),
  );
}

/** Business group properties from a PROFILE item (no names, phones, fiscal data). */
export function businessGroupProperties(profile: Item): Record<string, AnalyticsValue | undefined> {
  const plan = planOf(profile);
  return {
    plan_name: plan?.name ?? null,
    plan_frequency: plan?.frequency ?? null,
    plan_price: plan?.price ?? null,
    subscription_status: plan ? "active" : "none",
    schedule_mode: str(profile.scheduleMode),
    faq_count: num(profile.faqCount),
    business_created_at: str(profile.createdAt),
  };
}

function profileEvents(input: StreamRecordInput, accountId: string, ctx: Ctx): ServerEvent[] {
  const { newItem, oldItem } = input;
  const subject = newItem ?? oldItem;
  if (subject && isDemoBusinessPhone(str(subject.phoneE164))) return [];

  if (input.eventName === "INSERT" && newItem) {
    return [
      businessEvent(accountId, SERVER_EVENTS.BUSINESS_CREATED, {
        schedule_mode: str(newItem.scheduleMode),
        ...planProps(planOf(newItem)),
      }, ctx.opts),
      businessGroupIdentify(accountId, businessGroupProperties(newItem), ctx.opts),
    ];
  }

  if (input.eventName === "REMOVE") {
    return [businessEvent(accountId, SERVER_EVENTS.BUSINESS_DELETED, {
      ...planProps(planOf(oldItem)),
    }, ctx.opts)];
  }

  if (!newItem || !oldItem) return [];
  const diff = changed(oldItem, newItem).filter((key) => !PROFILE_NOISE_KEYS.has(key));
  if (diff.length === 0) return [];

  const events: ServerEvent[] = [];
  if (diff.includes("plan")) {
    const before = planOf(oldItem);
    const after = planOf(newItem);
    if (!before && after) {
      events.push(businessEvent(accountId, SERVER_EVENTS.SUBSCRIPTION_STARTED, planProps(after), ctx.opts));
    } else if (before && !after) {
      events.push(businessEvent(accountId, SERVER_EVENTS.SUBSCRIPTION_ENDED, planProps(before, "previous_"), ctx.opts));
    } else if (
      before && after &&
      (before.name !== after.name || before.frequency !== after.frequency)
    ) {
      events.push(businessEvent(accountId, SERVER_EVENTS.SUBSCRIPTION_CHANGED, {
        ...planProps(after),
        ...planProps(before, "previous_"),
      }, ctx.opts));
    }
  }
  events.push(businessGroupIdentify(accountId, businessGroupProperties(newItem), ctx.opts));
  return events;
}

function paymentProps(item: Item): Record<string, AnalyticsValue | undefined> {
  return {
    payment_id: str(item.clientTransactionId),
    amount: num(item.amount),
    currency: str(item.currency),
    plan_name: str(item.planName),
    plan_frequency: str(item.frequency),
  };
}

function paymentEvents(input: StreamRecordInput, accountId: string, ctx: Ctx): ServerEvent[] {
  const { newItem, oldItem } = input;
  const before = str(oldItem?.status);
  const after = str(newItem?.status);

  if (input.eventName === "REMOVE") {
    // Pending checkouts carry a 1-hour TTL; a TTL delete means it was never paid.
    if (input.removedByTtl && before === "pending" && oldItem) {
      return [businessEvent(accountId, SERVER_EVENTS.CHECKOUT_EXPIRED, paymentProps(oldItem), ctx.opts)];
    }
    return [];
  }
  if (!newItem || after === before) return [];

  if (after === "pending") {
    return [businessEvent(accountId, SERVER_EVENTS.CHECKOUT_CREATED, paymentProps(newItem), ctx.opts)];
  }
  if (after === "approved") {
    const charged = num(newItem.chargedAmountCents);
    const amount = num(newItem.amount);
    return [businessEvent(accountId, SERVER_EVENTS.PAYMENT_APPROVED, {
      ...paymentProps(newItem),
      // Pre-IVA amount; use this for revenue.
      revenue: amount,
      charged_amount: charged !== undefined ? charged / 100 : undefined,
      payphone_transaction_id: num(newItem.payphoneTransactionId),
    }, ctx.opts)];
  }
  if (after === "cancelled") {
    return [businessEvent(accountId, SERVER_EVENTS.PAYMENT_DECLINED, paymentProps(newItem), ctx.opts)];
  }
  return [];
}

interface Ctx {
  opts: { timestamp?: string; uuidSeed: string };
}

export function eventsFromStreamRecord(input: StreamRecordInput): ServerEvent[] {
  const subject = input.newItem ?? input.oldItem;
  if (!subject) return [];
  const entityType = str(subject.entityType);
  if (!entityType) return [];
  const accountId = accountIdOf(subject);
  if (!accountId) return [];

  const ctx: Ctx = {
    opts: {
      timestamp: input.approximateCreationTime
        ? new Date(input.approximateCreationTime * 1000).toISOString()
        : undefined,
      uuidSeed: input.eventId,
    },
  };

  if (entityType === "PROFILE") return profileEvents(input, accountId, ctx);
  if (entityType === "PAYMENT") return paymentEvents(input, accountId, ctx);

  const channel = CHANNEL_BY_ENTITY[entityType];
  if (channel) {
    if (input.eventName === "INSERT") {
      return [businessEvent(accountId, SERVER_EVENTS.CHANNEL_CONNECTED, { channel }, ctx.opts)];
    }
    if (input.eventName === "REMOVE") {
      return [businessEvent(accountId, SERVER_EVENTS.CHANNEL_DISCONNECTED, { channel }, ctx.opts)];
    }
    return [];
  }

  const contentType = CONTENT_BY_ENTITY[entityType];
  if (contentType) {
    const kind = contentType === "product" ? str(subject.kind) ?? "service" : undefined;
    if (input.eventName === "INSERT") {
      return [businessEvent(accountId, SERVER_EVENTS.BUSINESS_CONTENT_ADDED, {
        content_type: contentType,
        product_kind: kind,
      }, ctx.opts)];
    }
    if (input.eventName === "REMOVE") {
      return [businessEvent(accountId, SERVER_EVENTS.BUSINESS_CONTENT_REMOVED, {
        content_type: contentType,
        product_kind: kind,
      }, ctx.opts)];
    }
  }
  return [];
}
