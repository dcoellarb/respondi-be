import { createHash } from "crypto";

/**
 * Server-side analytics events (PostHog). Every event is keyed by the account
 * id (the Cognito `sub`), which is also the frontend's identified user and the
 * `business` group key, so backend and frontend data join up.
 *
 * Never put PII or message content in properties: no names, emails, phones,
 * fiscal ids, tokens, customer sender keys, message text or AI reasons.
 */
export const SERVER_EVENTS = {
  BUSINESS_CREATED: "business_created",
  BUSINESS_DELETED: "business_deleted",
  SUBSCRIPTION_STARTED: "subscription_started",
  SUBSCRIPTION_CHANGED: "subscription_changed",
  SUBSCRIPTION_ENDED: "subscription_ended",
  CHECKOUT_CREATED: "checkout_created",
  CHECKOUT_EXPIRED: "checkout_expired",
  PAYMENT_APPROVED: "payment_approved",
  PAYMENT_DECLINED: "payment_declined",
  CHANNEL_CONNECTED: "channel_connected",
  CHANNEL_DISCONNECTED: "channel_disconnected",
  BUSINESS_CONTENT_ADDED: "business_content_added",
  BUSINESS_CONTENT_REMOVED: "business_content_removed",
  MESSAGE_PROCESSED: "message_processed",
  ALERT_RESOLVED: "alert_resolved",
  /** PostHog's built-in event for setting group properties. */
  GROUP_IDENTIFY: "$groupidentify",
} as const;

export const BUSINESS_GROUP_TYPE = "business";

export type AnalyticsValue =
  | string
  | number
  | boolean
  | null
  | readonly string[]
  | Record<string, unknown>;

export interface ServerEvent {
  event: string;
  distinctId: string;
  properties: Record<string, AnalyticsValue | undefined>;
  /** ISO time the thing happened; defaults to send time in PostHog. */
  timestamp?: string;
  /** Deterministic id so a replayed stream record maps to the same event. */
  uuid?: string;
}

/**
 * Name-based UUID (SHA-1, version 5 layout) so the same input always yields the
 * same event id across retries and backfills.
 */
export function deterministicUuid(name: string): string {
  const hash = createHash("sha1").update(`respondi-analytics:${name}`).digest();
  const bytes = Buffer.from(hash.subarray(0, 16));
  bytes[6] = (bytes[6] & 0x0f) | 0x50; // version 5
  bytes[8] = (bytes[8] & 0x3f) | 0x80; // RFC 4122 variant
  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** An event about one business, attached to its `business` group. */
export function businessEvent(
  accountId: string,
  event: string,
  properties: Record<string, AnalyticsValue | undefined>,
  options: { timestamp?: string; uuidSeed?: string } = {},
): ServerEvent {
  return {
    event,
    distinctId: accountId,
    properties: {
      ...properties,
      source: "backend",
      $groups: { [BUSINESS_GROUP_TYPE]: accountId },
    },
    timestamp: options.timestamp,
    uuid: options.uuidSeed ? deterministicUuid(`${options.uuidSeed}:${event}`) : undefined,
  };
}

/** Sets properties on the business group (PostHog `$groupidentify`). */
export function businessGroupIdentify(
  accountId: string,
  groupProperties: Record<string, AnalyticsValue | undefined>,
  options: { timestamp?: string; uuidSeed?: string } = {},
): ServerEvent {
  return {
    event: SERVER_EVENTS.GROUP_IDENTIFY,
    distinctId: accountId,
    properties: {
      $group_type: BUSINESS_GROUP_TYPE,
      $group_key: accountId,
      $group_set: groupProperties,
    },
    timestamp: options.timestamp,
    uuid: options.uuidSeed
      ? deterministicUuid(`${options.uuidSeed}:${SERVER_EVENTS.GROUP_IDENTIFY}`)
      : undefined,
  };
}
