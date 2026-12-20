import { AccountStore } from "../account/store";
import { isSendConfigured } from "../messaging/secrets";
import {
  ChannelAdapter,
  InboundMessage,
  OutboundEnvelope,
  SendResult,
} from "../messaging/types";
import { getInstagramConnection } from "./connection-store";
import { extractInstagramInboundText } from "./message";
import {
  buildInstagramTextReply,
  InstagramTextReplyPayload,
  sendInstagramTextReply,
} from "./outbound";
import { isInstagramWebhookPayload } from "./payload";

/**
 * Instagram DM channel adapter.
 *
 * Payload: `object: "instagram"`, sender identified by IGSID.
 * Send API: POST /{igUserId}/messages with Page Access Token.
 */
export const instagramAdapter: ChannelAdapter = {
  channel: "instagram",

  matchesPayload(parsed: unknown): boolean {
    return isInstagramWebhookPayload(parsed);
  },

  extractInbound(parsed: unknown): InboundMessage | null {
    const inbound = extractInstagramInboundText(parsed);
    if (!inbound) return null;

    return {
      channel: "instagram",
      text: inbound.text,
      senderId: inbound.igsid,
      senderKey: inbound.igsid, // IGSID is the conversation key for Instagram
      businessId: inbound.igUserId,
      businessPhoneE164: null, // Instagram accounts don't have a phone number
      messageId: inbound.mid || null,
    };
  },

  async resolveAccount(
    store: AccountStore,
    inbound: InboundMessage,
  ): Promise<{ accountId: string } | null> {
    const accountId = await store.findAccountIdByIgUserId(inbound.businessId);
    return accountId ? { accountId } : null;
  },

  buildOutbound(inbound: InboundMessage, replyText: string): OutboundEnvelope {
    const payload = buildInstagramTextReply(inbound.senderId, replyText);
    return { channelPayload: payload, replyText };
  },

  async send(
    envelope: OutboundEnvelope,
    inbound: InboundMessage,
    accountId: string,
    _envAccessToken: string,
    isSimulation: boolean,
  ): Promise<SendResult> {
    // Instagram uses the per-account Page Access Token (same token as Messenger).
    const connection = await getInstagramConnection(accountId);
    const pageAccessToken = connection?.pageAccessToken;
    const igUserId = connection?.igUserId || inbound.businessId;

    const shouldSend =
      !isSimulation && !!pageAccessToken && isSendConfigured(pageAccessToken);
    if (!shouldSend) {
      if (isSimulation) {
        console.log("Instagram simulation request; skipping Send API call");
      } else {
        console.warn(
          "Instagram pageAccessToken is missing or REPLACE_ME; skipping Send API call",
        );
      }
      return { messageId: null };
    }

    const result = await sendInstagramTextReply({
      igUserId,
      pageAccessToken,
      message: envelope.channelPayload as InstagramTextReplyPayload,
    });
    return { messageId: result.messageId };
  },
};
