import { StreamRecordInput } from "./stream-events";

/** Entity types worth replaying into analytics history. */
export const BACKFILL_ENTITY_TYPES = [
  "PROFILE",
  "PAYMENT",
  "WHATSAPP",
  "MESSENGER",
  "INSTAGRAM",
  "PRODUCT",
  "FAQ",
  "ADDRESS",
] as const;

function epochSeconds(iso: unknown): number | undefined {
  if (typeof iso !== "string") return undefined;
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? undefined : Math.floor(ms / 1000);
}

/**
 * Turns an existing table item into a synthetic stream INSERT dated when the
 * thing happened, so the normal mapper produces the historical event:
 * - PROFILE → business_created (at createdAt) + current business group properties
 * - PAYMENT approved/cancelled → payment_approved / payment_declined (at updatedAt)
 * - channel connections → channel_connected (at connectedAt)
 * - products / FAQs / addresses → business_content_added (at createdAt)
 *
 * Pending payments are skipped (they expire within the hour). The event id seed
 * is the item key, so re-running the backfill yields the same event ids.
 */
export function backfillInputFor(item: Record<string, unknown>): StreamRecordInput | null {
  const entityType = item.entityType;
  if (typeof entityType !== "string") return null;
  if (!(BACKFILL_ENTITY_TYPES as readonly string[]).includes(entityType)) return null;

  let when: number | undefined;
  if (entityType === "PAYMENT") {
    if (item.status !== "approved" && item.status !== "cancelled") return null;
    when = epochSeconds(item.updatedAt) ?? epochSeconds(item.createdAt);
  } else if (entityType === "WHATSAPP" || entityType === "MESSENGER" || entityType === "INSTAGRAM") {
    when = epochSeconds(item.connectedAt) ?? epochSeconds(item.updatedAt);
  } else {
    when = epochSeconds(item.createdAt) ?? epochSeconds(item.updatedAt);
  }

  return {
    eventName: "INSERT",
    eventId: `backfill:${String(item.PK)}:${String(item.SK)}`,
    approximateCreationTime: when,
    newItem: item,
  };
}
