/**
 * Instagram webhook payloads arrive with `"object": "instagram"`.
 */
export function isInstagramWebhookPayload(value: unknown): boolean {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const obj = value as Record<string, unknown>;
  return obj.object === "instagram" && Array.isArray(obj.entry);
}
