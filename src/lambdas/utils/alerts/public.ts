import type { Alert } from "./types";

/** Meta Business Suite inbox: Messenger has no reliable link to one chat. */
export const MESSENGER_INBOX_URL = "https://business.facebook.com/latest/inbox/all";

export interface PublicAlert {
  alertId: string;
  kind: Alert["kind"];
  channel: Alert["channel"];
  customerName: string | null;
  /** E.164, WhatsApp only. */
  customerPhone: string | null;
  /** Opens the chat (WhatsApp) or the inbox it lives in; null when unknown. */
  chatUrl: string | null;
  reasons: Alert["reasons"];
  topics: Alert["topics"];
  items: string[];
  status: Alert["status"];
  firstAt: string;
  lastAt: string;
  count: number;
  resolvedAt: string | null;
  resolvedBy: Alert["resolvedBy"];
}

/** Exported for unit tests. Where "Abrir chat" goes for this alert. */
export function chatUrlFor(alert: Alert): string | null {
  if (alert.kind !== "chat" || !alert.customerKey) return null;
  if (alert.channel === "whatsapp") {
    const digits = alert.customerKey.replace(/\D/g, "");
    return digits ? `https://wa.me/${digits}` : null;
  }
  if (alert.channel === "messenger") return MESSENGER_INBOX_URL;
  // Instagram needs the customer's username, which Meta does not send.
  return null;
}

/** What the dashboard sees: no raw Meta ids, the phone only on WhatsApp. */
export function toPublicAlert(alert: Alert): PublicAlert {
  return {
    alertId: alert.alertId,
    kind: alert.kind,
    channel: alert.channel,
    customerName: alert.customerName,
    customerPhone: alert.channel === "whatsapp" ? alert.customerKey : null,
    chatUrl: chatUrlFor(alert),
    reasons: alert.reasons,
    topics: alert.topics,
    items: alert.items,
    status: alert.status,
    firstAt: alert.firstAt,
    lastAt: alert.lastAt,
    count: alert.count,
    resolvedAt: alert.resolvedAt,
    resolvedBy: alert.resolvedBy,
  };
}
