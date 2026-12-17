/**
 * Messenger Send API payload for a text reply.
 * @see https://developers.facebook.com/docs/messenger-platform/reference/send-api
 */
export interface MessengerTextReplyPayload {
  recipient: { id: string };
  messaging_type: "RESPONSE";
  message: { text: string };
}

const MAX_MESSENGER_TEXT = 2000;
const DEFAULT_GRAPH_VERSION = "v21.0";

export function buildMessengerTextReply(
  recipientPsid: string,
  body: string,
): MessengerTextReplyPayload {
  const trimmedPsid = recipientPsid.trim();
  const trimmedBody = body.trim().slice(0, MAX_MESSENGER_TEXT);
  if (!trimmedPsid) throw new Error("Messenger recipient PSID is required");
  if (!trimmedBody) throw new Error("Messenger message body is empty");

  return {
    recipient: { id: trimmedPsid },
    messaging_type: "RESPONSE",
    message: { text: trimmedBody },
  };
}

/**
 * Sends a text reply via the Messenger Send API.
 * POST https://graph.facebook.com/{version}/{pageId}/messages?access_token={token}
 * @see https://developers.facebook.com/docs/messenger-platform/reference/send-api
 */
export async function sendMessengerTextReply(input: {
  pageId: string;
  pageAccessToken: string;
  message: MessengerTextReplyPayload;
  graphApiVersion?: string;
}): Promise<{ messageId: string | null }> {
  const pageId = input.pageId.trim();
  if (!pageId) throw new Error("Messenger page ID is required");

  const version =
    input.graphApiVersion?.trim() ||
    process.env.MESSENGER_GRAPH_API_VERSION?.trim() ||
    DEFAULT_GRAPH_VERSION;
  const url = `https://graph.facebook.com/${version}/${encodeURIComponent(pageId)}/messages?access_token=${encodeURIComponent(input.pageAccessToken)}`;

  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input.message),
  });

  const raw = await response.text();
  let parsed: unknown;
  try {
    parsed = raw ? JSON.parse(raw) : null;
  } catch {
    parsed = null;
  }

  if (!response.ok) {
    const detail =
      parsed &&
      typeof parsed === "object" &&
      !Array.isArray(parsed) &&
      (parsed as { error?: { message?: unknown } }).error &&
      typeof (parsed as { error: { message?: unknown } }).error.message ===
        "string"
        ? (parsed as { error: { message: string } }).error.message
        : raw.slice(0, 500) || response.statusText;
    throw new Error(
      `Messenger Send API failed (${response.status}): ${detail}`,
    );
  }

  const messageId =
    parsed &&
    typeof parsed === "object" &&
    !Array.isArray(parsed) &&
    typeof (parsed as { message_id?: unknown }).message_id === "string"
      ? ((parsed as { message_id: string }).message_id as string)
      : null;

  return { messageId };
}
