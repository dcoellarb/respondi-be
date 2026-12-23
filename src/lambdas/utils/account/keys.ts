import { randomBytes } from "crypto";

export const PROFILE_SK = "PROFILE";
export const PHONE_SK = "ACCOUNT";
export const CONSENT_SK = "CONSENT";
export const ADDRESS_PREFIX = "ADDR#";
export const PRODUCT_PREFIX = "PROD#";
export const FAQ_PREFIX = "FAQ#";
export const CONVERSATION_PREFIX = "CONVERSATION#";
export const CONVERSATION_ENTITY = "CONVERSATION";
export const REPLY_BLOCK_PREFIX = "BLOCK#";
export const REPLY_BLOCK_ENTITY = "REPLY_BLOCK";
export const REPLY_BLOCK_SK = "ACTIVE";
/** Rolling window of inbound + outbound turns kept per conversation. */
export const MAX_CONVERSATION_MESSAGES = 10;
/**
 * Privacy retention: Dynamo TTL deletes the row this long after its last message
 * (sliding). Short-lived context only; expired rows are never read.
 */
export const CONVERSATION_TTL_MS = 60 * 60 * 1000;
/** Auto-reply loop guard: quiet phone must not bot-reply to other phone. */
export const REPLY_BLOCK_TTL_MS = 60 * 60 * 1000;
/**
 * After the owner replies by hand from their own app, the bot stays out of that
 * chat this long. Each new manual reply starts the hour again.
 */
export const OWNER_HANDOFF_TTL_MS = 60 * 60 * 1000;
/** When each customer last wrote to a business, to spot the business app's automatic replies. */
export const LAST_INBOUND_PREFIX = "LASTIN#";
export const LAST_INBOUND_ENTITY = "LAST_INBOUND";
export const LAST_INBOUND_SK = "LATEST";
export const LAST_INBOUND_TTL_MS = 60 * 60 * 1000;
/** Seen inbound message ids, so Meta redeliveries are not processed twice. */
export const INBOUND_SEEN_PREFIX = "INBOUND#";
export const INBOUND_SEEN_ENTITY = "INBOUND_SEEN";
export const INBOUND_SEEN_SK = "SEEN";
/** Meta retries undelivered webhooks for up to 7 days; keep ids a little longer. */
export const INBOUND_SEEN_TTL_MS = 8 * 24 * 60 * 60 * 1000;

export const PLANS_PK = "PLANS";
export const PLANS_SK = "PLANS";

export const PAYMENT_PREFIX = "PAY#";

export function paymentSk(clientTransactionId: string): string {
  return `${PAYMENT_PREFIX}${clientTransactionId}`;
}

export const INVOICE_PREFIX = "INV#";

/** One invoice per payment, keyed by the payment's clientTransactionId. */
export function invoiceSk(clientTransactionId: string): string {
  return `${INVOICE_PREFIX}${clientTransactionId}`;
}

/** Partition listing invoices still waiting on Asapp; read by the invoice poller. */
export const INVOICE_PENDING_PK = "INVOICE_PENDING";

export function invoicePendingSk(accountId: string, clientTransactionId: string): string {
  return `${accountId}#${clientTransactionId}`;
}

/**
 * Generate a unique clientTransactionId for Payphone (max 50 chars).
 * Format: `rsp-{last8 of accountId}-{timestamp}` (~22 chars).
 */
export function generateClientTransactionId(accountId: string, now = Date.now()): string {
  const short = accountId.replace(/-/g, "").slice(-8);
  return `rsp-${short}-${now}`;
}

/** Ceiling for a plan whose faqsCap is "unlimited"; other plans use their own cap. */
export const MAX_FAQS = 50;
export const MAX_ADDRESSES = 50;

/**
 * Default caps when no plan is set — matches basic plan.
 * Used to gate create operations for addresses, products, services, and FAQs.
 */
export const DEFAULT_CAPS = {
  addressesCap: 1,
  servicesCap: 10,
  productsCap: 5,
  faqsCap: 10,
} as const;
export const MAX_PRODUCT_PAGE = 50;
export const DEFAULT_PRODUCT_PAGE = 20;
export const MAX_IMAGE_URLS = 8;
export const MAX_SCHEDULE_WINDOWS = 28;

const ENTITY_ID = /^[0-9a-z]{8,12}-[0-9a-f]{12}$/;

export function createEntityId(now = Date.now()): string {
  const time = now.toString(36).padStart(8, "0");
  return `${time}-${randomBytes(6).toString("hex")}`;
}

export function isEntityId(value: string): boolean {
  return ENTITY_ID.test(value);
}

export function accountPk(accountId: string): string {
  return `ACC#${accountId}`;
}

export function phonePk(phone: string): string {
  return `PHONE#${phone}`;
}

/** Unique page lookup: one Respondi account per Facebook Page. */
export function pagePk(pageId: string): string {
  return `PAGE#${pageId}`;
}

/** Unique Instagram lookup: one Respondi account per Instagram business account. */
export function igPk(igUserId: string): string {
  return `IG#${igUserId}`;
}

export function addressSk(id: string): string {
  return `${ADDRESS_PREFIX}${id}`;
}

export function productSk(id: string): string {
  return `${PRODUCT_PREFIX}${id}`;
}

export function faqSk(id: string): string {
  return `${FAQ_PREFIX}${id}`;
}

/** One active WhatsApp thread per account + customer phone. */
export function conversationPk(accountId: string, customerPhoneE164: string): string {
  return `${CONVERSATION_PREFIX}${accountId}#${customerPhoneE164}`;
}

/**
 * Loop guard: `quietPhone` must not auto-reply when messaged by `otherPhone`
 * (e.g. after quietPhone messaged otherPhone as a customer).
 */
export function inboundSeenPk(channel: string, messageId: string): string {
  return `${INBOUND_SEEN_PREFIX}${channel}#${messageId}`;
}

export function lastInboundPk(businessKey: string, customerKey: string): string {
  return `${LAST_INBOUND_PREFIX}${businessKey}#${customerKey}`;
}

export function replyBlockPk(quietPhoneE164: string, otherPhoneE164: string): string {
  return `${REPLY_BLOCK_PREFIX}${quietPhoneE164}#${otherPhoneE164}`;
}
