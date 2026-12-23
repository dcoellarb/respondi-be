import { ChatBedrockConverse } from "@langchain/aws";
import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import { z } from "zod";
import {
  DAYS_OF_WEEK,
  DayOfWeek,
  PricePlan,
  PublicAddress,
  PublicProduct,
  PublicProfile,
  ReplyLanguage,
  ScheduleWindow,
} from "../account/types";
import { AnswerContext } from "./answer-context";
import { CustomerLanguage } from "./business-intent";

/** Amazon Nova Pro — stronger reply writing than Nova Micro classifier. */
export const DEFAULT_ANSWER_MODEL_ID = "us.amazon.nova-pro-v1:0";

/**
 * Per attempt. A reply normally takes 1–5 s; a Bedrock call that hangs would
 * otherwise eat the whole Lambda and the customer would get nothing.
 */
export const REPLY_ATTEMPT_TIMEOUT_MS = 10_000;

/** Zod schema passed to `.withStructuredOutput()` — replaces manual JSON parsing. */
export const ReplyOutputSchema = z.object({
  answered: z
    .boolean()
    .describe(
      "true if the reply can be answered from the business context; false if facts are missing",
    ),
  reply: z
    .string()
    .optional()
    .describe("Customer-facing reply text (required when answered is true)"),
  reason: z
    .string()
    .optional()
    .describe(
      "Short explanation of why the question cannot be answered (required when answered is false)",
    ),
  mentionedItems: z
    .array(z.string())
    .optional()
    .describe(
      "Exact names of the products, services or plans from the business context JSON that the customer asked about or that the reply mentions. Empty when none. Fill it whether or not answered is true.",
    ),
});

type ReplyOutputRaw = z.infer<typeof ReplyOutputSchema>;

const SYSTEM_PROMPT = `You draft messaging replies using ONLY the provided business context JSON.

Decide first whether you can answer from that JSON alone (plus recent conversation turns when provided — use them only for continuity, not as a source of new business facts).

If the customer's ask cannot be answered from the JSON (missing facts — e.g. payments, parking, policies, amenities not listed), set answered to false with a short reason.
Do NOT write a customer-facing apology or message when answered is false. Never invent facts.

Schedule exception (important): when scheduleByService IS present and the customer asks about a day/time that has NO listed slots, that means the business/service is CLOSED then. Answer that they are closed — do NOT set answered to false for missing days. Only invent open hours that appear in scheduleByService.

Context rules: the JSON may include scheduleRules, addressRules, productRules, or faqRules — free-text notes from the business owner explaining how their structured data should be interpreted. When present, use these rules as extra context to give more accurate answers. Never quote the rules verbatim to the customer; use them to infer facts.

When scheduleRules is present and you answer about hours or a closed day, add in a few words any note it gives that changes the answer (e.g. what the hours apply to, or something that stays available while closed).

Schedule slots: in scheduleByService each slot has "start" (block opens) and "end" (block closes). The "end" time is when the block finishes — it is NOT a start time for any activity. Use scheduleRules (when present) to understand what activities happen within each block and their duration.

If you CAN answer from the JSON, set answered to true and write the customer-facing reply.

When answered is true, the reply must:
- Answer ONLY what was asked. No opening hours unless scheduleByService is present AND they asked about hours.
- Broad "more information" / what do you offer / help me learn about the business: keep it short (about 3 lines). Say in one sentence what the business offers, name at most 3 main products/services (prices only if clearly listed, and at most one starting price — never list every plan or variant), and if faqs[] explain how to start, a free trial or how to book, state that fact itself (e.g. "puedes probarlo gratis"). End with a short question inviting a more specific ask. Never write "FAQs", "preguntas frecuentes" as a place to look, "nuestras FAQs" or "revisa la información". Do NOT set answered to false just because the ask is vague when products (or profile) are present.
- List every plan, price or variant only when the customer asks about prices, plans or the differences between them.
- Never invent or echo internal ids. Use human service names only.
- The customer cannot see the JSON or the FAQ list: never tell them to check, review or consult "our FAQs", "the FAQs", "the information" or any list. Answer with the facts themselves.
- Never invent prices, addresses, products, plans, policies, payment methods, parking, or amenities.
- Never define or explain a term (e.g. what a word in a plan's rules means, what a feature does) unless the JSON explains it. If the customer asks what something means and the JSON does not explain it, set answered to false.
- Price conditions (taxes, fees, what is or is not included): whenever you state a price, add the conditions that apply to it from pricingRules, priceRules or the plan's rules (e.g. "+ IVA"). Repeat them exactly as the JSON states them. "+ IVA", "sin IVA" or "plus tax" means the tax is NOT included. Never say a price includes or excludes a tax unless the JSON says so, and never reverse it.
- Prices: use priceDisplay; never treat priceMinor as major-unit money.
- Prefer plans[] for services; FAQs only from faqs[].
- Greeting: use "¡Hola!" / "Hi" / similar ONLY when firstTurn is true. If firstTurn is false, do NOT greet again — continue naturally (e.g. "Los sábados estamos cerrados…").
- Structure: (1) brief warm lead-in (greeting only on firstTurn), (2) clear facts, (3) short in-chat CTA. No contact-us / phone CTA.
- Match the customer's language. Prefer under 900 characters. Light *bold* ok; no markdown headings.
- For scheduleByService: one service at a time; use daysLabel exactly; never widen open days; days not listed = closed; Friday mornings only when afternoon slots are missing.
- When asked about the first or last activity of a day, consider ALL time slots for the entire day (morning + afternoon). Do not restrict to one part of the day unless the customer explicitly says so.
- Spanish "mañana" is ambiguous: it means "tomorrow" unless explicitly paired with a time-of-day context like "de la mañana" or "en la mañana" (then it means "morning"). Default to "tomorrow".`;

export type ReplyResult =
  | { answered: true; text: string; items?: string[] }
  | { answered: false; reason: string; items?: string[] };

export interface ScheduleSlotSummary {
  days: DayOfWeek[];
  /** Collapsed consecutive day ranges, e.g. "monday–thursday" or "monday, friday". */
  daysLabel: string;
  start: string;
  end: string;
}

export interface ScheduleByServiceSummary {
  serviceKey: string;
  serviceLabel: string;
  slots: ScheduleSlotSummary[];
}

let model: ChatBedrockConverse | undefined;

export function resetGenerateReplyModel(): void {
  model = undefined;
}

function replyModel(): ChatBedrockConverse {
  if (!model) {
    model = new ChatBedrockConverse({
      model: answerModelId(),
      temperature: 0.15,
      maxTokens: 700,
    });
  }
  return model;
}

function answerModelId(): string {
  return process.env.BEDROCK_ANSWER_MODEL_ID?.trim() || DEFAULT_ANSWER_MODEL_ID;
}

/**
 * Drafts a reply from Dynamo context, or signals that facts are missing.
 */
export async function generateReply(input: {
  customerMessage: string;
  context: AnswerContext;
  sources: string[];
  intentReason: string;
  conversationHistory?: string;
  /** True when there is no prior Business outbound in this conversation. */
  firstTurn?: boolean;
  /** AI-generated business profile summary for additional context. */
  businessSummary?: string;
  /** Business setting: "auto" (default) follows the customer; "es"/"en" force it. */
  replyLanguage?: ReplyLanguage;
  /** Language of the customer's message, from the classifier. */
  customerLanguage?: CustomerLanguage;
}): Promise<ReplyResult> {
  const includeSchedule = input.sources.includes("hours");
  const contextJson = JSON.stringify(
    compactContext(input.context, { includeSchedule }),
  );
  const history = input.conversationHistory?.trim();
  const firstTurn =
    typeof input.firstTurn === "boolean" ? input.firstTurn : !history;
  // Current date/day so the model can resolve "today", "tomorrow", etc.
  // TODO: use account timezone once stored on profile; default America/Guayaquil for now.
  const now = new Date();
  const localDate = now.toLocaleDateString("en-CA", { timeZone: "America/Guayaquil" }); // YYYY-MM-DD
  const localDay = now.toLocaleDateString("en-US", { timeZone: "America/Guayaquil", weekday: "long" }).toLowerCase();
  const localTime = now.toLocaleTimeString("en-GB", { timeZone: "America/Guayaquil", hour: "2-digit", minute: "2-digit" }); // HH:mm

  const userPrompt = [
    `Current date: ${localDate} (${localDay}), local time: ${localTime}`,
    `Classifier reason: ${input.intentReason}`,
    `Data sources loaded: ${input.sources.join(", ") || "(none)"}`,
    `firstTurn: ${firstTurn}`,
    replyLanguageInstruction(input.replyLanguage ?? "auto", input.customerLanguage),
    firstTurn
      ? "This is the first bot reply in the thread — a short greeting is ok."
      : "This is a follow-up — do NOT greet again (no ¡Hola!/Hi); continue the thread.",
    history ? `Recent conversation:\n${history.slice(0, 3000)}` : null,
    `Customer message: ${input.customerMessage.slice(0, 2000)}`,
    input.businessSummary
      ? `Business profile overview: ${input.businessSummary.slice(0, 600)}`
      : null,
    `Business context JSON: ${contextJson}`,
    includeSchedule
      ? "If they ask about a day with no slots in scheduleByService, answer that you are closed that day (answered:true)."
      : null,
    input.sources.includes("products")
      ? "If they asked broadly for more information / what you offer, summarize products/services briefly then CTA for a more specific question (answered:true)."
      : null,
  ]
    .filter(Boolean)
    .join("\n");

  const structured = replyModel().withStructuredOutput(ReplyOutputSchema);
  const messages = [
    new SystemMessage(SYSTEM_PROMPT),
    new HumanMessage(userPrompt),
  ];

  const MAX_RETRIES = 3;
  let lastError: unknown;
  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    try {
      const raw = await structured.invoke(messages, {
        signal: AbortSignal.timeout(REPLY_ATTEMPT_TIMEOUT_MS),
      });
      const result = normalizeReplyResult(raw);
      return { ...result, items: catalogItems(raw.mentionedItems, input.context) };
    } catch (error) {
      lastError = error;
      console.warn(
        `[generate-reply] Structured output attempt ${attempt}/${MAX_RETRIES} failed:`,
        error instanceof Error ? error.message : error,
      );
      if (attempt < MAX_RETRIES) {
        await new Promise((resolve) => setTimeout(resolve, 200 * attempt));
      }
    }
  }

  console.error(
    "[generate-reply] All structured output retries exhausted, skipping reply",
    lastError instanceof Error ? lastError.message : lastError,
  );
  throw lastError;
}

/**
 * Exported for unit tests. Prompt line forcing the business's chosen language.
 * On "auto" it names the customer's language when the classifier detected it:
 * the business context is often all Spanish, and "Match the customer's
 * language" alone lets the model drift back to Spanish for English messages.
 */
export function replyLanguageInstruction(
  language: ReplyLanguage,
  customerLanguage?: CustomerLanguage,
): string | null {
  if (language === "es") {
    return "Reply language override: write the entire reply in Spanish, even when the customer writes in another language. This overrides \"Match the customer's language\".";
  }
  if (language === "en") {
    return "Reply language override: write the entire reply in English (including any greeting), even when the customer writes in another language. This overrides \"Match the customer's language\".";
  }
  if (customerLanguage === "en") {
    return "Reply language: the customer wrote in English. Write the entire reply in English (including any greeting), even though the business context is in Spanish. Translate the facts; keep product and plan names as they are.";
  }
  if (customerLanguage === "es") {
    return "Reply language: the customer wrote in Spanish. Write the entire reply in Spanish.";
  }
  return null;
}

/** Exported for unit tests. Applies business rules on top of the schema-validated output. */
export function normalizeReplyResult(raw: ReplyOutputRaw): ReplyResult {
  if (!raw.answered) {
    const reason =
      raw.reason?.trim()?.slice(0, 240) || "insufficient account data";
    return { answered: false, reason };
  }
  const text = stripFaqPointers(raw.reply?.trim() || "");
  if (!text) {
    throw new Error("Model marked answered but reply text was empty");
  }
  return { answered: true, text };
}

/**
 * Exported for unit tests. Keeps only names that exist in the loaded catalog
 * (products and their plans), spelled as the business wrote them, so an alert
 * never stores free text from the model or the customer.
 */
export function catalogItems(
  mentioned: readonly string[] | undefined,
  context: AnswerContext,
): string[] {
  if (!mentioned?.length || !context.products?.length) return [];
  const canonical = new Map<string, string>();
  for (const product of context.products) {
    canonical.set(product.name.trim().toLowerCase(), product.name.trim());
    for (const plan of product.plans ?? []) {
      canonical.set(plan.name.trim().toLowerCase(), plan.name.trim());
    }
  }
  const out: string[] = [];
  for (const name of mentioned) {
    const match = canonical.get(name.trim().toLowerCase());
    if (match && !out.includes(match)) out.push(match);
  }
  return out.slice(0, 6);
}

/**
 * Exported for unit tests. Drops sentences that send the customer to "our
 * FAQs": the model sometimes writes them despite the prompt, and the customer
 * has no FAQ page to look at.
 */
export function stripFaqPointers(text: string): string {
  return text
    .replace(/[^.!?\n]*\bFAQs?\b[^.!?\n]*[.!?]?/gi, "")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/ +([.!?,])/g, "$1")
    .trim();
}

export interface CompactContextOptions {
  /** When false, omit scheduleByService so the model cannot dump hours unprompted. */
  includeSchedule?: boolean;
}

/** Shrink/enrich context so the model sees accurate money + schedule semantics. */
export function compactContext(
  context: AnswerContext,
  options: CompactContextOptions = {},
): Record<string, unknown> {
  const includeSchedule = options.includeSchedule === true;
  const productNames = new Map<string, string>();
  for (const product of context.products ?? []) {
    productNames.set(product.id, product.name);
  }

  const out: Record<string, unknown> = {
    accountId: context.accountId,
    notes: [
      "Answer only with facts present in this JSON for what the customer asked.",
      "If a needed detail is missing, set answered to false — never invent it.",
      "Never mention internal ids (product/address ids).",
      "priceMinor is minor currency units; always use priceDisplay when speaking to the customer.",
      ...(includeSchedule
        ? [
            "Use scheduleByService as the source of truth for opening hours.",
            "Each entry is one named service (or all_services). Describe services separately.",
            "Use daysLabel for day ranges; never add open days beyond days[].",
            "Days/times not listed in scheduleByService mean closed — say so; do not set answered to false.",
          ]
        : ["Opening hours are intentionally omitted — do not invent or add a schedule."]),
    ],
  };

  if (context.profile) {
    out.profile = compactProfile(context.profile, productNames, includeSchedule);
    if (includeSchedule && context.profile.scheduleRules) {
      out.scheduleRules = context.profile.scheduleRules;
    }
  } else if (context.profile === null) {
    out.profile = null;
  }
  if (context.products) {
    out.products = context.products.map(compactProduct);
    if (context.profile?.productRules) {
      out.productRules = context.profile.productRules;
    }
  }
  if (context.addresses) {
    out.addresses = context.addresses.map((address) =>
      compactAddress(address, productNames, includeSchedule),
    );
    if (context.profile?.addressRules) {
      out.addressRules = context.profile.addressRules;
    }
  }
  if (context.faqs) {
    out.faqs = context.faqs.map((faq) => ({
      question: faq.question,
      answer: faq.answer,
      sortOrder: faq.sortOrder,
    }));
    if (context.profile?.faqRules) {
      out.faqRules = context.profile.faqRules;
    }
  }
  return out;
}

/**
 * Groups windows by service, then collapses identical start/end across days.
 * Shared (no productId) windows are merged into each named service when any
 * exist, so the model can describe one service at a time without blending.
 * Account-agnostic: works for any product-linked or general schedule.
 */
export function buildScheduleByService(
  hours: ScheduleWindow[],
  productNames: Map<string, string>,
): ScheduleByServiceSummary[] {
  const byService = new Map<string, ScheduleWindow[]>();
  for (const window of hours) {
    const key =
      typeof window.productId === "string" && window.productId.trim()
        ? window.productId.trim()
        : "";
    const list = byService.get(key) ?? [];
    list.push(window);
    byService.set(key, list);
  }

  const shared = byService.get("") ?? [];
  byService.delete("");

  // Skip product-linked windows we cannot name — never leak raw product ids.
  const namedKeys = [...byService.keys()]
    .filter((key) => productNames.has(key))
    .sort((left, right) => {
      const leftName = productNames.get(left) ?? left;
      const rightName = productNames.get(right) ?? right;
      return leftName.localeCompare(rightName);
    });

  // Prefer per-service rows with shared hours folded in; fall back to shared-only.
  const rows: Array<{ key: string; windows: ScheduleWindow[] }> =
    namedKeys.length > 0
      ? namedKeys.map((key) => ({
          key,
          windows: [...(byService.get(key) ?? []), ...shared],
        }))
      : shared.length > 0
        ? [{ key: "", windows: shared }]
        : [];

  return rows.map(({ key, windows }) => {
    const bySlot = new Map<string, DayOfWeek[]>();
    for (const window of windows) {
      const slotKey = `${window.start}|${window.end}`;
      const days = bySlot.get(slotKey) ?? [];
      if (!days.includes(window.dayOfWeek)) days.push(window.dayOfWeek);
      bySlot.set(slotKey, days);
    }

    const slots: ScheduleSlotSummary[] = [...bySlot.entries()]
      .map(([slotKey, days]) => {
        const [start, end] = slotKey.split("|");
        const sorted = sortDays(days);
        return {
          days: sorted,
          daysLabel: formatDaysLabel(sorted),
          start,
          end,
        };
      })
      .sort((left, right) => {
        const dayCmp = dayIndex(left.days[0]) - dayIndex(right.days[0]);
        if (dayCmp !== 0) return dayCmp;
        return left.start.localeCompare(right.start);
      });

    return {
      serviceKey: key || "all_services",
      serviceLabel: key ? productNames.get(key) ?? key : "all_services",
      slots,
    };
  });
}

/** Collapses consecutive weekdays into ranges for clearer model prompts. */
export function formatDaysLabel(days: DayOfWeek[]): string {
  if (days.length === 0) return "";
  const sorted = sortDays(days);
  const ranges: string[] = [];
  let rangeStart = sorted[0];
  let rangeEnd = sorted[0];

  for (let i = 1; i < sorted.length; i += 1) {
    const day = sorted[i];
    if (dayIndex(day) === dayIndex(rangeEnd) + 1) {
      rangeEnd = day;
      continue;
    }
    ranges.push(formatDayRange(rangeStart, rangeEnd));
    rangeStart = day;
    rangeEnd = day;
  }
  ranges.push(formatDayRange(rangeStart, rangeEnd));
  return ranges.join(", ");
}

function formatDayRange(start: DayOfWeek, end: DayOfWeek): string {
  if (start === end) return start;
  return `${start}–${end}`;
}

function compactProfile(
  profile: PublicProfile,
  productNames: Map<string, string>,
  includeSchedule: boolean,
): Record<string, unknown> {
  const out: Record<string, unknown> = {
    businessName: profile.businessName,
    phone: profile.phone,
    contactName: profile.contactName,
    contactPhone: profile.contactPhone,
    scheduleMode: profile.scheduleMode,
  };
  if (includeSchedule) {
    out.scheduleByService = buildScheduleByService(profile.hours, productNames);
  }
  return out;
}

function compactAddress(
  address: PublicAddress,
  productNames: Map<string, string>,
  includeSchedule: boolean,
): Record<string, unknown> {
  const out: Record<string, unknown> = {
    label: address.label,
    line1: address.line1,
    line2: address.line2,
    city: address.city,
    region: address.region,
    postalCode: address.postalCode,
    country: address.country,
  };
  if (includeSchedule) {
    out.scheduleByService = buildScheduleByService(address.hours, productNames);
  }
  return out;
}

function compactProduct(product: PublicProduct): Record<string, unknown> {
  return {
    id: product.id,
    name: product.name,
    description: product.description,
    kind: product.kind,
    priceMinor: product.priceMinor,
    priceDisplay: formatMoney(product.priceMinor, product.currency),
    currency: product.currency,
    priceRules: product.priceRules,
    pricingRules: product.pricingRules,
    plans: (product.plans ?? []).map((plan) => compactPlan(plan, product.currency)),
  };
}

function compactPlan(plan: PricePlan, currency: string): Record<string, unknown> {
  return {
    name: plan.name,
    priceMinor: plan.priceMinor,
    priceDisplay: formatMoney(plan.priceMinor, currency),
    rules: plan.rules,
  };
}

function sortDays(days: DayOfWeek[]): DayOfWeek[] {
  return [...days].sort((left, right) => dayIndex(left) - dayIndex(right));
}

function dayIndex(day: DayOfWeek): number {
  return DAYS_OF_WEEK.indexOf(day);
}

/** Exported for unit tests. priceMinor is always minor units (cents). */
export function formatMoney(priceMinor: number, currency: string): string {
  const major = priceMinor / 100;
  const display = Number.isInteger(major) ? String(major) : major.toFixed(2);
  return `${display} ${currency.toUpperCase()}`;
}
