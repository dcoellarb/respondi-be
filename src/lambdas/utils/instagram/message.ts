export interface InstagramInboundText {
  /** Customer's Instagram-Scoped ID. */
  igsid: string;
  /** Instagram business/creator account ID that received the message. */
  igUserId: string;
  /** Text body of the message. */
  text: string;
  /** Instagram message ID (`mid.xxx`). */
  mid: string;
}

/**
 * First inbound text message from an Instagram Messaging webhook payload.
 * Ignores postbacks, attachments-only, story replies without text, and
 * delivery/read receipts.
 *
 * Payload shape:
 * ```json
 * {
 *   "object": "instagram",
 *   "entry": [{
 *     "id": "<IG_USER_ID>",
 *     "time": 1458692752478,
 *     "messaging": [{
 *       "sender":    { "id": "<IGSID>" },
 *       "recipient": { "id": "<IG_USER_ID>" },
 *       "timestamp": 1458692752478,
 *       "message": { "mid": "mid.xxx", "text": "hello" }
 *     }]
 *   }]
 * }
 * ```
 * @see https://developers.facebook.com/docs/messenger-platform/instagram/features/webhook
 */
export function extractInstagramInboundText(
  payload: unknown,
): InstagramInboundText | null {
  if (!payload || typeof payload !== "object" || Array.isArray(payload))
    return null;
  const entry = (payload as { entry?: unknown }).entry;
  if (!Array.isArray(entry)) return null;

  for (const item of entry) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const igUserId = (item as { id?: unknown }).id;
    if (typeof igUserId !== "string" || !igUserId.trim()) continue;

    const messaging = (item as { messaging?: unknown }).messaging;
    if (!Array.isArray(messaging)) continue;

    for (const event of messaging) {
      if (!event || typeof event !== "object" || Array.isArray(event)) continue;
      const typed = event as {
        sender?: { id?: unknown };
        recipient?: { id?: unknown };
        message?: { mid?: unknown; text?: unknown; is_echo?: unknown };
      };

      // Skip events without a message (delivery, read receipts, postbacks, etc.)
      if (!typed.message) continue;
      // Skip echoes: messages the business account itself sent (including
      // Respondi's own replies). Replying to them would answer ourselves.
      if (typed.message.is_echo === true) continue;

      const igsid =
        typed.sender && typeof typed.sender.id === "string"
          ? typed.sender.id.trim()
          : "";
      if (!igsid || igsid === igUserId.trim()) continue;

      const mid =
        typeof typed.message.mid === "string" ? typed.message.mid.trim() : "";
      const text =
        typeof typed.message.text === "string"
          ? typed.message.text.trim()
          : "";
      if (!text) continue;

      return { igsid, igUserId: igUserId.trim(), text, mid };
    }
  }
  return null;
}
