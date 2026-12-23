import type { ChannelKind } from "../messaging/types";

/**
 * Why a chat needs the owner. The first four come from the classifier; the
 * last one from the pipeline, when the bot could not answer.
 */
export const CHAT_ALERT_REASONS = [
  "purchase_intent",
  "special_request",
  "complaint",
  "wants_human",
  "no_answer",
] as const;
export type ChatAlertReason = (typeof CHAT_ALERT_REASONS)[number];

/** Classifier output: the chat reasons it can detect, or none. */
export const ATTENTION_VALUES = [
  "none",
  "purchase_intent",
  "special_request",
  "complaint",
  "wants_human",
] as const;
export type Attention = (typeof ATTENTION_VALUES)[number];

/** Account-wide problems: the bot stopped answering everyone. */
export const ACCOUNT_ALERT_REASONS = ["cap_reached", "no_plan"] as const;
export type AccountAlertReason = (typeof ACCOUNT_ALERT_REASONS)[number];

export type AlertReason = ChatAlertReason | AccountAlertReason;

/**
 * What a message was about, from a fixed list, so an alert gives context
 * without storing anything the customer wrote.
 */
export const ALERT_TOPICS = [
  "prices",
  "hours",
  "location",
  "products",
  "payments",
  "shipping",
  "booking",
  "policies",
  "other",
] as const;
export type AlertTopic = (typeof ALERT_TOPICS)[number];

export type AlertStatus = "open" | "resolved";
export type AlertResolvedBy = "owner_reply" | "manual";

/** Kept this long after the last activity, then DynamoDB TTL deletes it. */
export const ALERT_TTL_MS = 7 * 24 * 60 * 60 * 1000;
/** Caps so a long chat cannot grow an alert without bound. */
export const MAX_ALERT_TOPICS = 4;
export const MAX_ALERT_ITEMS = 6;

export interface Alert {
  alertId: string;
  kind: "chat" | "account";
  /** Null for account alerts. */
  channel: ChannelKind | null;
  /** Phone (E.164) on WhatsApp, Meta id on Instagram and Messenger; null for account alerts. */
  customerKey: string | null;
  customerName: string | null;
  reasons: AlertReason[];
  topics: AlertTopic[];
  /** Product, service or plan names from the business's own catalog. */
  items: string[];
  status: AlertStatus;
  firstAt: string;
  lastAt: string;
  count: number;
  resolvedAt: string | null;
  resolvedBy: AlertResolvedBy | null;
}

/** One message's contribution to a chat alert. */
export interface ChatAlertSignal {
  channel: ChannelKind;
  customerKey: string;
  customerName: string | null;
  reasons: ChatAlertReason[];
  topic: AlertTopic | null;
  items: string[];
}
