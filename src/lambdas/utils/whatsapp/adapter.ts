import { AccountStore } from "../account/store";
import {
  ChannelAdapter,
  InboundMessage,
  OutboundEnvelope,
  SendResult,
} from "../messaging/types";
import { isSendConfigured } from "../messaging/secrets";
import { getWhatsAppConnection } from "./connection-store";
import { extractWhatsAppOwnerReplies } from "./echo";
import { extractWhatsAppInboundText } from "./message";
import {
  buildWhatsAppTextMessage,
  WhatsAppTextMessagePayload,
  sendWhatsAppTextMessage,
} from "./outbound";
import { isWhatsAppWebhookPayload } from "./payload";
import {
  extractWhatsAppBusinessPhone,
  normalizeWhatsAppCustomerPhone,
} from "./phone";

export const whatsappAdapter: ChannelAdapter = {
  channel: "whatsapp",

  matchesPayload(parsed: unknown): boolean {
    return isWhatsAppWebhookPayload(parsed);
  },

  extractOwnerReplies(parsed: unknown) {
    return extractWhatsAppOwnerReplies(parsed);
  },

  extractInbound(parsed: unknown): InboundMessage | null {
    const phoneE164 = extractWhatsAppBusinessPhone(parsed);
    if (!phoneE164) return null;

    const inbound = extractWhatsAppInboundText(parsed);
    if (!inbound) return null;

    const customerPhoneE164 = normalizeWhatsAppCustomerPhone(inbound.from);
    if (!customerPhoneE164) return null;

    return {
      channel: "whatsapp",
      text: inbound.text,
      senderId: inbound.from,
      senderKey: customerPhoneE164,
      businessId: inbound.phoneNumberId,
      businessPhoneE164: phoneE164,
      messageId: inbound.id || null,
      sentAt: inbound.timestamp,
      senderName: inbound.profileName,
    };
  },

  async resolveAccount(
    store: AccountStore,
    inbound: InboundMessage,
  ): Promise<{ accountId: string } | null> {
    if (!inbound.businessPhoneE164) return null;
    const accountId = await store.findAccountIdByPhone(inbound.businessPhoneE164);
    return accountId ? { accountId } : null;
  },

  buildOutbound(inbound: InboundMessage, replyText: string): OutboundEnvelope {
    const payload = buildWhatsAppTextMessage(inbound.senderId, replyText);
    return { channelPayload: payload, replyText };
  },

  async send(
    envelope: OutboundEnvelope,
    inbound: InboundMessage,
    accountId: string,
    accessToken: string,
    isSimulation: boolean,
  ): Promise<SendResult> {
    // Resolve effective token: per-account connection overrides env-level token.
    const connection = await getWhatsAppConnection(accountId);
    const effectiveToken = connection?.accessToken || accessToken;
    const phoneNumberId = connection?.phoneNumberId || inbound.businessId;

    const shouldSend = !isSimulation && isSendConfigured(effectiveToken);
    if (!shouldSend) {
      if (isSimulation) {
        console.log("WhatsApp simulation request; skipping Cloud API send");
      } else {
        console.warn(
          "WhatsApp accessToken is REPLACE_ME or missing; skipping Cloud API send",
        );
      }
      return { messageId: null };
    }

    const result = await sendWhatsAppTextMessage({
      phoneNumberId,
      accessToken: effectiveToken,
      message: envelope.channelPayload as WhatsAppTextMessagePayload,
    });
    return { messageId: result.messageId };
  },
};
