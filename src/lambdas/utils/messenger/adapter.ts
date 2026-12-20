import { AccountStore } from "../account/store";
import { isSendConfigured } from "../messaging/secrets";
import {
  ChannelAdapter,
  InboundMessage,
  OutboundEnvelope,
  SendResult,
} from "../messaging/types";
import { getMessengerConnection } from "./connection-store";
import { extractMessengerInboundText } from "./message";
import {
  buildMessengerTextReply,
  MessengerTextReplyPayload,
  sendMessengerTextReply,
} from "./outbound";
import { isMessengerWebhookPayload } from "./payload";

/**
 * Facebook Messenger channel adapter.
 *
 * Payload: `object: "page"`, sender identified by PSID.
 * Send API: POST /{pageId}/messages with Page Access Token.
 */
export const messengerAdapter: ChannelAdapter = {
  channel: "messenger",

  matchesPayload(parsed: unknown): boolean {
    return isMessengerWebhookPayload(parsed);
  },

  extractInbound(parsed: unknown): InboundMessage | null {
    const inbound = extractMessengerInboundText(parsed);
    if (!inbound) return null;

    return {
      channel: "messenger",
      text: inbound.text,
      senderId: inbound.psid,
      senderKey: inbound.psid, // PSID is the conversation key for Messenger
      businessId: inbound.pageId,
      businessPhoneE164: null, // Messenger pages don't have a phone number
      messageId: inbound.mid || null,
    };
  },

  async resolveAccount(
    store: AccountStore,
    inbound: InboundMessage,
  ): Promise<{ accountId: string } | null> {
    const accountId = await store.findAccountIdByPageId(inbound.businessId);
    return accountId ? { accountId } : null;
  },

  buildOutbound(inbound: InboundMessage, replyText: string): OutboundEnvelope {
    const payload = buildMessengerTextReply(inbound.senderId, replyText);
    return { channelPayload: payload, replyText };
  },

  async send(
    envelope: OutboundEnvelope,
    inbound: InboundMessage,
    accountId: string,
    _envAccessToken: string,
    isSimulation: boolean,
  ): Promise<SendResult> {
    // Messenger always uses the per-account Page Access Token (not an env-level token).
    const connection = await getMessengerConnection(accountId);
    const pageAccessToken = connection?.pageAccessToken;
    const pageId = connection?.pageId || inbound.businessId;

    const shouldSend =
      !isSimulation && !!pageAccessToken && isSendConfigured(pageAccessToken);
    if (!shouldSend) {
      if (isSimulation) {
        console.log("Messenger simulation request; skipping Send API call");
      } else {
        console.warn(
          "Messenger pageAccessToken is missing or REPLACE_ME; skipping Send API call",
        );
      }
      return { messageId: null };
    }

    const result = await sendMessengerTextReply({
      pageId,
      pageAccessToken,
      message: envelope.channelPayload as MessengerTextReplyPayload,
    });
    return { messageId: result.messageId };
  },
};
