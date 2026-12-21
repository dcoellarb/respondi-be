import type { OwnerReplies, OwnerReply } from "../messaging/types";
import { parseWhatsAppTimestamp } from "./message";
import {
  extractWhatsAppBusinessPhone,
  normalizeWhatsAppCustomerPhone,
} from "./phone";

/**
 * Messages the business itself sent from the WhatsApp Business app (or a linked
 * device) on a coexistence number. Meta mirrors them to the Cloud API webhook as
 * `field: "smb_message_echoes"` with a `message_echoes` array; `from` is the
 * business and `to` the customer. Cloud API sends do not produce these.
 *
 * Returns null when the payload holds no echoes.
 * @see https://developers.facebook.com/docs/whatsapp/cloud-api/webhooks/reference/smb_message_echoes
 */
export function extractWhatsAppOwnerReplies(payload: unknown): OwnerReplies | null {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
  const entry = (payload as { entry?: unknown }).entry;
  if (!Array.isArray(entry)) return null;

  const replies: OwnerReply[] = [];
  let businessId = "";
  for (const item of entry) {
    if (!isObject(item)) continue;
    const changes = item.changes;
    if (!Array.isArray(changes)) continue;
    for (const change of changes) {
      if (!isObject(change) || change.field !== "smb_message_echoes") continue;
      const value = change.value;
      if (!isObject(value)) continue;
      if (isObject(value.metadata) && typeof value.metadata.phone_number_id === "string") {
        businessId = value.metadata.phone_number_id.trim();
      }
      const echoes = value.message_echoes;
      if (!Array.isArray(echoes)) continue;
      for (const echo of echoes) {
        if (!isObject(echo) || typeof echo.to !== "string") continue;
        // `to` can be omitted for users who adopted a username; nothing to pause then.
        const customerKey = normalizeWhatsAppCustomerPhone(echo.to);
        if (!customerKey) continue;
        const body =
          echo.type === "text" && isObject(echo.text) && typeof echo.text.body === "string"
            ? echo.text.body.trim()
            : "";
        replies.push({
          customerKey,
          text: body || null,
          messageId: typeof echo.id === "string" && echo.id.trim() ? echo.id.trim() : null,
          sentAt: parseWhatsAppTimestamp(echo.timestamp),
        });
      }
    }
  }

  if (replies.length === 0) return null;
  return {
    businessId,
    businessPhoneE164: extractWhatsAppBusinessPhone(payload),
    replies,
  };
}

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
