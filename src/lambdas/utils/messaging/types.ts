import { AccountStore } from "../account/store";

/** Identifies which messaging channel produced the inbound webhook. */
export type ChannelKind = "whatsapp" | "messenger" | "instagram";

/** Normalized representation of an inbound message, regardless of channel. */
export interface InboundMessage {
  /** The channel this message arrived on. */
  channel: ChannelKind;
  /** The raw text the customer sent. */
  text: string;
  /** Channel-native sender identifier (WhatsApp: phone digits; Messenger: PSID). */
  senderId: string;
  /** Normalized key for conversation PK (E.164 for WhatsApp, PSID for Messenger). */
  senderKey: string;
  /** Channel-native business identifier (phoneNumberId for WhatsApp, pageId for Messenger). */
  businessId: string;
  /** E.164 phone of the business (for phone-based lookup; null for Messenger). */
  businessPhoneE164: string | null;
  /**
   * Channel-native id of the inbound message (WhatsApp `wamid`, Messenger/Instagram `mid`).
   * Used to drop Meta's redelivery of a message already handled. Null when absent.
   */
  messageId: string | null;
  /** When the customer sent it (channel unix seconds); absent where the channel gives none. */
  sentAt?: number | null;
  /** Customer's profile name when the channel sends it (WhatsApp does). */
  senderName?: string | null;
}

/** A message the business owner sent by hand (not through Respondi). */
export interface OwnerReply {
  /** Same normalized key as InboundMessage.senderKey for that customer. */
  customerKey: string;
  /** Text of the owner's message; null for media, edits and deletions. */
  text: string | null;
  messageId: string | null;
  /** When it was sent (WhatsApp unix seconds); null when Meta omits it. */
  sentAt: number | null;
}

/** Owner replies found in one webhook, with the business they belong to. */
export interface OwnerReplies {
  businessId: string;
  businessPhoneE164: string | null;
  replies: OwnerReply[];
}

/** Channel-specific outbound message payload (opaque to the pipeline). */
export interface OutboundEnvelope {
  /** Channel-specific message body (WhatsApp Cloud API payload, Messenger Send API, etc.). */
  channelPayload: unknown;
  /** Human-readable reply text for logging/response. */
  replyText: string;
}

/** Result of actually sending the outbound message. */
export interface SendResult {
  messageId: string | null;
}

/**
 * Channel adapter: encapsulates everything channel-specific so the shared
 * pipeline does not know WhatsApp from Messenger.
 */
export interface ChannelAdapter {
  readonly channel: ChannelKind;

  /** Detect whether this raw parsed JSON belongs to this channel. */
  matchesPayload(parsed: unknown): boolean;

  /** Extract a normalized inbound message from the channel's webhook payload. */
  extractInbound(parsed: unknown): InboundMessage | null;

  /**
   * Messages the owner sent by hand from their own app (WhatsApp coexistence
   * echoes). Null when the payload holds none or the channel has no such feed.
   */
  extractOwnerReplies?(parsed: unknown): OwnerReplies | null;

  /**
   * Resolve the accountId from the inbound message.
   * WhatsApp: phone lookup. Messenger: page lookup (future).
   */
  resolveAccount(
    store: AccountStore,
    inbound: InboundMessage,
  ): Promise<{ accountId: string } | null>;

  /** Build the channel-native outbound envelope for a text reply. */
  buildOutbound(inbound: InboundMessage, replyText: string): OutboundEnvelope;

  /**
   * Send the outbound envelope via the channel's API.
   * Returns null messageId on skip (simulation or unconfigured token).
   */
  send(
    envelope: OutboundEnvelope,
    inbound: InboundMessage,
    accountId: string,
    accessToken: string,
    isSimulation: boolean,
  ): Promise<SendResult>;
}
