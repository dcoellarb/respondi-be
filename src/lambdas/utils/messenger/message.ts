export interface MessengerInboundText {
  /** Customer's Page-Scoped ID. */
  psid: string;
  /** Facebook Page ID that received the message. */
  pageId: string;
  /** Text body of the message. */
  text: string;
  /** Messenger message ID (`mid.xxx`). */
  mid: string;
}

/**
 * First inbound text message from a Messenger Platform webhook payload.
 * Ignores postbacks, attachments-only, and delivery/read receipts.
 *
 * Payload shape:
 * ```json
 * {
 *   "object": "page",
 *   "entry": [{
 *     "id": "<PAGE_ID>",
 *     "time": 1458692752478,
 *     "messaging": [{
 *       "sender":    { "id": "<PSID>" },
 *       "recipient": { "id": "<PAGE_ID>" },
 *       "timestamp": 1458692752478,
 *       "message": { "mid": "mid.xxx", "text": "hello" }
 *     }]
 *   }]
 * }
 * ```
 * @see https://developers.facebook.com/docs/messenger-platform/webhooks
 */
export function extractMessengerInboundText(
  payload: unknown,
): MessengerInboundText | null {
  if (!payload || typeof payload !== "object" || Array.isArray(payload))
    return null;
  const entry = (payload as { entry?: unknown }).entry;
  if (!Array.isArray(entry)) return null;

  for (const item of entry) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const pageId = (item as { id?: unknown }).id;
    if (typeof pageId !== "string" || !pageId.trim()) continue;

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

      const psid =
        typed.sender && typeof typed.sender.id === "string"
          ? typed.sender.id.trim()
          : "";
      if (!psid || psid === pageId.trim()) continue;

      const mid =
        typeof typed.message.mid === "string" ? typed.message.mid.trim() : "";
      const text =
        typeof typed.message.text === "string"
          ? typed.message.text.trim()
          : "";
      if (!text) continue;

      return { psid, pageId: pageId.trim(), text, mid };
    }
  }
  return null;
}
