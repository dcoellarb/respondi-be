/**
 * Minimal check that the POST body matches a Messenger Platform webhook.
 * Messenger payloads have `object: "page"` and an `entry` array.
 * Extra fields (e.g. isSimulation, startClean) are allowed for Respondi test harnesses.
 * @see https://developers.facebook.com/docs/messenger-platform/webhooks
 */
export function isMessengerWebhookPayload(value: unknown): boolean {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const payload = value as Record<string, unknown>;
  return payload.object === "page" && Array.isArray(payload.entry);
}
