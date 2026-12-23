export interface WhatsAppInboundText {
  text: string;
  /** Customer WhatsApp id / phone as Meta sends it (usually digits, no +). */
  from: string;
  /** Business phone number id from metadata — required to send via Cloud API. */
  phoneNumberId: string;
  /** WhatsApp message id (`wamid.xxx`); empty when Meta omits it. */
  id: string;
  /** When the customer sent it (unix seconds); null when Meta omits it. */
  timestamp: number | null;
  /** Customer's WhatsApp profile name from `contacts`; null when Meta omits it. */
  profileName: string | null;
}

/** Profile name Meta sends in `value.contacts` for this sender, if any. */
function contactProfileName(value: object, from: string): string | null {
  const contacts = (value as { contacts?: unknown }).contacts;
  if (!Array.isArray(contacts)) return null;
  for (const contact of contacts) {
    if (!contact || typeof contact !== "object" || Array.isArray(contact)) continue;
    const typed = contact as { wa_id?: unknown; profile?: unknown };
    if (typeof typed.wa_id === "string" && typed.wa_id.trim() !== from) continue;
    const profile = typed.profile;
    if (!profile || typeof profile !== "object" || Array.isArray(profile)) continue;
    const name = (profile as { name?: unknown }).name;
    if (typeof name === "string" && name.trim()) return name.trim().slice(0, 80);
  }
  return null;
}

/**
 * First inbound text message from a WhatsApp Cloud API webhook payload.
 * Ignores status-only and non-text messages.
 */
export function extractWhatsAppInboundText(
  payload: unknown,
): WhatsAppInboundText | null {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
  const entry = (payload as { entry?: unknown }).entry;
  if (!Array.isArray(entry)) return null;

  for (const item of entry) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const changes = (item as { changes?: unknown }).changes;
    if (!Array.isArray(changes)) continue;
    for (const change of changes) {
      if (!change || typeof change !== "object" || Array.isArray(change)) continue;
      const value = (change as { value?: unknown }).value;
      if (!value || typeof value !== "object" || Array.isArray(value)) continue;
      const metadata = (value as { metadata?: unknown }).metadata;
      let phoneNumberId = "";
      if (metadata && typeof metadata === "object" && !Array.isArray(metadata)) {
        const id = (metadata as { phone_number_id?: unknown }).phone_number_id;
        if (typeof id === "string" && id.trim()) phoneNumberId = id.trim();
      }
      const messages = (value as { messages?: unknown }).messages;
      if (!Array.isArray(messages)) continue;
      for (const message of messages) {
        if (!message || typeof message !== "object" || Array.isArray(message)) continue;
        const typed = message as {
          type?: unknown;
          text?: unknown;
          from?: unknown;
          id?: unknown;
          timestamp?: unknown;
        };
        if (typed.type !== "text") continue;
        if (typeof typed.from !== "string" || !typed.from.trim()) continue;
        const text = typed.text;
        if (!text || typeof text !== "object" || Array.isArray(text)) continue;
        const body = (text as { body?: unknown }).body;
        if (typeof body !== "string") continue;
        const trimmed = body.trim();
        if (!trimmed) continue;
        if (!phoneNumberId) return null;
        return {
          text: trimmed,
          from: typed.from.trim(),
          phoneNumberId,
          id: typeof typed.id === "string" ? typed.id.trim() : "",
          timestamp: parseWhatsAppTimestamp(typed.timestamp),
          profileName: contactProfileName(value, typed.from.trim()),
        };
      }
    }
  }
  return null;
}

/** Meta sends unix seconds as a string (sometimes a number). Null when unusable. */
export function parseWhatsAppTimestamp(value: unknown): number | null {
  const seconds = typeof value === "string" && value.trim() ? Number(value) : value;
  return typeof seconds === "number" && Number.isInteger(seconds) && seconds > 0 ? seconds : null;
}

/** @deprecated Prefer extractWhatsAppInboundText */
export function extractWhatsAppTextMessage(payload: unknown): string | null {
  return extractWhatsAppInboundText(payload)?.text ?? null;
}
