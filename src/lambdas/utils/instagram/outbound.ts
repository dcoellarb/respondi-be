/**
 * Instagram Send API payload for a text reply.
 * Uses the same Messenger Platform Send API format.
 * @see https://developers.facebook.com/docs/messenger-platform/instagram/features/send-message
 */
export interface InstagramTextReplyPayload {
  recipient: { id: string };
  messaging_type: "RESPONSE";
  message: { text: string };
}

const MAX_INSTAGRAM_TEXT = 1000;
const DEFAULT_GRAPH_VERSION = "v21.0";

export function buildInstagramTextReply(
  recipientIgsid: string,
  body: string,
): InstagramTextReplyPayload {
  const trimmedIgsid = recipientIgsid.trim();
  const trimmedBody = body.trim().slice(0, MAX_INSTAGRAM_TEXT);
  if (!trimmedIgsid) throw new Error("Instagram recipient IGSID is required");
  if (!trimmedBody) throw new Error("Instagram message body is empty");

  return {
    recipient: { id: trimmedIgsid },
    messaging_type: "RESPONSE",
    message: { text: trimmedBody },
  };
}

/**
 * Sends a text reply via the Instagram Send API (Messenger Platform).
 * POST https://graph.facebook.com/{version}/{igUserId}/messages?access_token={token}
 * @see https://developers.facebook.com/docs/messenger-platform/instagram/features/send-message
 */
export async function sendInstagramTextReply(input: {
  igUserId: string;
  pageAccessToken: string;
  message: InstagramTextReplyPayload;
  graphApiVersion?: string;
}): Promise<{ messageId: string | null }> {
  const igUserId = input.igUserId.trim();
  if (!igUserId) throw new Error("Instagram user ID is required");

  const version =
    input.graphApiVersion?.trim() ||
    process.env.INSTAGRAM_GRAPH_API_VERSION?.trim() ||
    DEFAULT_GRAPH_VERSION;
  const url = `https://graph.facebook.com/${version}/${encodeURIComponent(igUserId)}/messages?access_token=${encodeURIComponent(input.pageAccessToken)}`;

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
      `Instagram Send API failed (${response.status}): ${detail}`,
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
