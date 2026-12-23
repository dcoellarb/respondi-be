import { APIGatewayProxyEvent, APIGatewayProxyResult } from "aws-lambda";
import { isAccountError } from "../account/errors";
import type { ReplyLanguage } from "../account/types";
import {
  MessageTracking,
  trackMessageProcessed,
} from "../analytics/message-events";
import { defaultStore } from "../account/store";
import { loadAnswerContext, summarizeAnswerContext } from "./answer-context";
import { classifyBusinessIntent, CustomerLanguage } from "./business-intent";
import { trackAlertResolved } from "../alerts/analytics";
import { recordAccountAlert, recordChatAlert, resolveChatAlert } from "../alerts/store";
import type { AccountAlertReason, AlertTopic, ChatAlertReason } from "../alerts/types";
import {
  Conversation,
  appendConversationMessages,
  clearConversations,
  formatConversationForPrompt,
  getConversation,
} from "./conversation";
import { formatForChannel } from "./channel-format";
import { generateReply } from "./generate-reply";
import { headerValue, rawBody, webhookError, webhookReply } from "./http";
import {
  claimInboundMessage,
  markSentByRespondi,
  wasSentByRespondi,
} from "./inbound-dedupe";
import {
  getLastInboundAt,
  isAutomaticOwnerMessage,
  recordLastInbound,
} from "./automatic-message";
import { getReplyBlock, putReplyBlock } from "./reply-block";
import { getWebhookSecrets } from "./secrets";
import { verifyMetaSignature } from "./signature";
import { OWNER_HANDOFF_TTL_MS } from "../account/keys";
import {
  ChannelAdapter,
  InboundMessage,
  OutboundEnvelope,
  OwnerReplies,
} from "./types";

type FallbackLanguage = "es" | "en";

/**
 * Friendly fallback sent when the AI determines the question is business-related
 * but cannot answer from the available account data.
 */
const FALLBACK_REPLY: Record<FallbackLanguage, string> = {
  es: "Gracias por tu mensaje. 😊 En este momento no tengo la información para ayudarte con eso, pero pronto te responderemos.",
  en: "Thanks for your message. 😊 I don't have that information right now, but we'll get back to you soon.",
};

/** Second fallback in the same conversation: shorter, and not a copy of the first. */
const FALLBACK_REPEAT_REPLY: Record<FallbackLanguage, string> = {
  es: "Eso tampoco lo tengo a mano, pero te responderemos pronto. 🙏",
  en: "I don't have that one either, but we'll get back to you soon. 🙏",
};

/**
 * Exported for unit tests. The fallback for this turn, or null when the
 * conversation already has both fallbacks and another would only repeat them.
 * Language: the business's forced language, else the customer's when it is
 * English, else Spanish. With allowSilence false (the simulators, which
 * always need a reply) it keeps sending the short repeat instead of null.
 */
export function pickFallbackReply(input: {
  replyLanguage: ReplyLanguage;
  customerLanguage?: CustomerLanguage;
  previousOutbound: readonly string[];
  allowSilence?: boolean;
}): string | null {
  const language: FallbackLanguage =
    input.replyLanguage === "en" ||
    (input.replyLanguage === "auto" && input.customerLanguage === "en")
      ? "en"
      : "es";
  const sent = new Set(input.previousOutbound.map((text) => text.trim()));
  const sentFirst = Object.values(FALLBACK_REPLY).some((text) => sent.has(text));
  if (!sentFirst) return FALLBACK_REPLY[language];
  const sentRepeat = Object.values(FALLBACK_REPEAT_REPLY).some((text) =>
    sent.has(text),
  );
  if (!sentRepeat || input.allowSilence === false) {
    return FALLBACK_REPEAT_REPLY[language];
  }
  return null;
}

/**
 * Check for Respondi test-harness boolean flags on the parsed body.
 * These flags are channel-agnostic: any adapter's test harness can set them.
 */
function isSimulationPayload(parsed: unknown): boolean {
  return booleanFlag(parsed, "isSimulation");
}

function isStartCleanPayload(parsed: unknown): boolean {
  return booleanFlag(parsed, "startClean");
}

function booleanFlag(value: unknown, key: string): boolean {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  return (value as Record<string, unknown>)[key] === true;
}

/**
 * Shared inbound message pipeline. Channels plug in via adapters.
 *
 * Flow:
 * 1. Load secrets, parse body, verify HMAC
 * 2. Find matching adapter, extract inbound
 * 3. Drop redeliveries, resolve account, check reply block
 * 4. Manage conversation, check the monthly cap
 * 5. Classify intent, load context, generate reply
 * 6. Build outbound via adapter, persist, send, then charge the reply to the cap
 *
 * Once a request is verified as coming from Meta, every outcome is answered with
 * 200. Meta redelivers anything else for days, and each redelivery used to be
 * processed and charged again. Simulator requests keep their real status codes.
 */
export async function processInboundMessage(
  event: APIGatewayProxyEvent,
  adapters: ChannelAdapter[],
): Promise<APIGatewayProxyResult> {
  // Analytics: one `message_processed` event per message, sent after the reply.
  const tracking: MessageTracking = {};
  try {
    return await runPipeline(event, adapters, tracking);
  } finally {
    await trackMessageProcessed(tracking);
  }
}

async function runPipeline(
  event: APIGatewayProxyEvent,
  adapters: ChannelAdapter[],
  tracking: MessageTracking,
): Promise<APIGatewayProxyResult> {
  // Filled in as the pipeline learns more, so every rejection log says who it was for.
  const logContext: Record<string, unknown> = {};
  // Set once the request is a verified Meta delivery (not the simulator).
  let acknowledgeToMeta = false;
  const fail = (error: string, statusCode: number): APIGatewayProxyResult => {
    console.warn("Webhook rejected", { statusCode, error, ...logContext });
    if (acknowledgeToMeta) {
      return webhookReply({ skipped: true, error });
    }
    return webhookError(error, statusCode);
  };

  try {
    let appSecret: string;
    let envAccessToken: string;
    try {
      ({ appSecret, accessToken: envAccessToken } = await getWebhookSecrets());
    } catch (error) {
      console.error(error);
      return fail(
        error instanceof Error ? error.message : "Webhook is not configured",
        403,
      );
    }

    const body = rawBody(event);
    if (!body) {
      return fail("Request body is required", 400);
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(body);
    } catch {
      return fail("Invalid JSON in request body", 400);
    }

    // Simulation requests (Respondi test harness) skip HMAC — they never come from Meta
    // and the frontend does not have the app secret. WAF rate limiting still applies.
    const simulation = isSimulationPayload(parsed);
    Object.assign(logContext, describePayload(parsed), { isSimulation: simulation });
    tracking.isSimulation = simulation;

    // Dummy CDK seed value: skip HMAC so Swagger/local probes work before Meta secrets are set.
    if (!simulation && appSecret !== "REPLACE_ME") {
      const signature = headerValue(event, "X-Hub-Signature-256");
      if (!verifyMetaSignature(body, signature, appSecret)) {
        return fail("Invalid webhook signature", 401);
      }
    }
    acknowledgeToMeta = !simulation;

    // --- Channel dispatch ---
    const adapter = adapters.find((a) => a.matchesPayload(parsed));
    if (!adapter) {
      return fail("Unsupported messaging channel", 400);
    }
    logContext.channel = adapter.channel;
    tracking.channel = adapter.channel;

    // The owner answered by hand from their own app (coexistence echo): step aside.
    // Not tracked as message_processed (no customer message to answer).
    const ownerReplies = simulation ? null : adapter.extractOwnerReplies?.(parsed);
    if (ownerReplies) {
      await handleOwnerReplies(adapter, ownerReplies);
      return webhookReply({ skipped: true, reason: "owner_reply" });
    }

    const inbound = adapter.extractInbound(parsed);
    if (!inbound) {
      // Delivery/read receipts carry no customer message: acknowledge silently.
      if (logContext.hasStatuses === true && logContext.hasMessages !== true) {
        return webhookReply({ skipped: true, reason: "status_update" });
      }
      // Echo of a message the business sent (Respondi's own reply included).
      if (logContext.messageType === "echo") {
        return webhookReply({ skipped: true, reason: "echo" });
      }
      return fail("Could not extract message from webhook payload", 400);
    }
    logContext.businessKey = inbound.businessPhoneE164 ?? inbound.businessId;
    logContext.senderKey = inbound.senderKey;

    // Meta redelivers a message when it thinks delivery failed: handle each id once.
    if (!simulation && inbound.messageId) {
      try {
        const firstDelivery = await claimInboundMessage(adapter.channel, inbound.messageId);
        if (!firstDelivery) {
          console.log("Duplicate webhook delivery ignored", logContext);
          return webhookReply({ skipped: true, reason: "duplicate" });
        }
      } catch (error) {
        // Fail open — still serve the customer if the lookup fails.
        console.error("Failed to record inbound message id", error);
      }
    }
    tracking.businessKey = inbound.businessPhoneE164 ?? inbound.businessId;
    tracking.step = "account";

    const store = defaultStore();
    const resolution = await adapter.resolveAccount(store, inbound);
    if (!resolution) {
      return fail("No account found for the business identifier in the payload", 404);
    }
    const { accountId } = resolution;
    logContext.accountId = accountId;
    tracking.accountId = accountId;
    tracking.step = "reply_block";

    // Loop guard: if this business recently messaged the sender, stay quiet.
    const blockKey = inbound.businessPhoneE164 ?? inbound.businessId;
    const sentAt = inbound.sentAt ?? null;
    // Written before the block is read, and the echo path does the reverse, so
    // however the two webhooks interleave one of them sees the other.
    if (!simulation && sentAt !== null) {
      try {
        await recordLastInbound(blockKey, inbound.senderKey, sentAt);
      } catch (error) {
        console.error("Failed to record last inbound time", error);
      }
    }
    try {
      const block = await getReplyBlock(blockKey, inbound.senderKey);
      if (block) {
        console.log("Auto-reply blocked", {
          channel: adapter.channel,
          businessKey: blockKey,
          senderKey: inbound.senderKey,
          accountId,
        });
        tracking.outcome = "reply_blocked";
        // Keep the customer's side of a chat the owner is handling, so the bot
        // has context when it takes over again.
        if (!simulation) {
          await appendToLatestConversation(accountId, inbound.senderKey, [
            { direction: "inbound", text: inbound.text },
          ]);
        }
        return webhookReply({
          skipped: true,
          reason: "reply_blocked",
        });
      }
    } catch (error) {
      // Fail open — still serve customers if the block lookup fails.
      console.error("Failed to check reply block", error);
    }

    const isSimulation = simulation;
    const startClean = isStartCleanPayload(parsed);

    let conversation: Conversation | null = null;
    tracking.step = "conversation";
    try {
      if (startClean) {
        const deleted = await clearConversations(accountId, inbound.senderKey);
        console.log("startClean cleared conversation", {
          channel: adapter.channel,
          accountId,
          senderKey: inbound.senderKey,
          deleted,
        });
      } else {
        conversation = await getConversation(accountId, inbound.senderKey);
      }
    } catch (error) {
      console.error(error);
      return fail(
        error instanceof Error
          ? error.message
          : startClean
            ? "Failed to clear conversation"
            : "Failed to load conversation",
        500,
      );
    }

    // Message cap: only replies actually sent count against the plan's messagesCap
    // (charged after sending, below). Check it here so capped accounts skip the AI.
    // Simulation harness skips so FE tests are not blocked by plan restrictions.
    if (!isSimulation) {
      tracking.step = "quota";
      try {
        const msgQuota = await store.checkMessageQuota(accountId);
        if (!msgQuota.allowed) {
          tracking.outcome = "cap_reached";
          await safeRecordAccountAlert(accountId, "cap_reached");
          return fail(
            `Monthly message limit reached (${msgQuota.count}/${msgQuota.cap} in ${msgQuota.year}-${String(msgQuota.month).padStart(2, "0")})`,
            429,
          );
        }
      } catch (error) {
        // NO_PLAN → no active subscription
        if (isAccountError(error) && error.code === "NO_PLAN") {
          tracking.outcome = "no_plan";
          await safeRecordAccountAlert(accountId, "no_plan");
          return fail("No active subscription plan", 403);
        }
        console.error(error);
        return fail(
          error instanceof Error ? error.message : "Failed to check message quota",
          500,
        );
      }
    }

    const conversationHistory = conversation
      ? formatConversationForPrompt(conversation.messages)
      : "";

    // Load business summary for the classifier (lightweight single GetItem).
    let businessSummary: string | undefined;
    let replyLanguage: ReplyLanguage = "auto";
    try {
      const profileForContext = await store.getProfile(accountId);
      businessSummary = profileForContext?.businessSummary ?? undefined;
      replyLanguage = profileForContext?.replyLanguage ?? "auto";
    } catch (error) {
      // Fail open — classify without summary if profile fetch fails.
      console.error("Failed to load profile for business summary", error);
    }

    let intent;
    tracking.step = "classify";
    try {
      intent = await classifyBusinessIntent(inbound.text, conversationHistory, businessSummary);
    } catch (error) {
      console.error(error);
      return fail(
        error instanceof Error ? error.message : "Failed to classify message",
        500,
      );
    }

    tracking.attention = intent.attention;
    const attentionReasons: ChatAlertReason[] =
      intent.attention && intent.attention !== "none" ? [intent.attention] : [];

    if (!intent.businessRelated) {
      tracking.outcome = "not_business_related";
      // "Quiero hablar con alguien" can come with no business question at all.
      await recordAlertForMessage({
        accountId,
        inbound,
        isSimulation: simulation,
        reasons: attentionReasons,
        topic: intent.topic,
        items: [],
        tracking,
      });
      const reason = `Message is not business-related: ${intent.reason}`;
      console.log("Webhook not-business-related", {
        channel: adapter.channel,
        accountId,
        businessKey: blockKey,
        senderKey: inbound.senderKey,
        reason: intent.reason,
        conversationMessages: conversation?.messages.length ?? 0,
      });
      await safeAppendConversation({
        accountId,
        customerPhoneE164: inbound.senderKey,
        existing: conversation,
        messages: [
          { direction: "inbound", text: inbound.text },
          { direction: "system", text: reason },
        ],
      });
      return fail(reason, 422);
    }

    tracking.answerSources = intent.sources;
    let context;
    tracking.step = "context";
    try {
      context = await loadAnswerContext(store, accountId, intent.sources);
    } catch (error) {
      console.error(error);
      return fail(
        error instanceof Error ? error.message : "Failed to load account context",
        500,
      );
    }

    let reply;
    tracking.step = "generate";
    try {
      reply = await generateReply({
        customerMessage: inbound.text,
        context,
        sources: intent.sources,
        intentReason: intent.reason,
        conversationHistory,
        firstTurn: !(conversation?.messages ?? []).some(
          (message) => message.direction === "outbound",
        ),
        businessSummary,
        replyLanguage,
        customerLanguage: intent.language,
      });
    } catch (error) {
      console.error(error);
      return fail(
        error instanceof Error ? error.message : "Failed to generate reply",
        500,
      );
    }

    // When the AI cannot answer from the loaded data, send a friendly
    // fallback so the customer knows a human will follow up. The simulators
    // always need a reply, so they never skip a repeated fallback.
    const fallbackText = reply.answered
      ? null
      : pickFallbackReply({
          replyLanguage,
          customerLanguage: intent.language,
          previousOutbound: (conversation?.messages ?? [])
            .filter((message) => message.direction === "outbound")
            .map((message) => message.text),
          allowSilence: !isSimulation,
        });

    // What the owner should know about this message, recorded once the
    // customer has been served (or deliberately not, below).
    const alertReasons: ChatAlertReason[] = reply.answered
      ? attentionReasons
      : [...attentionReasons, "no_answer"];
    const recordThisAlert = () =>
      recordAlertForMessage({
        accountId,
        inbound,
        isSimulation,
        reasons: alertReasons,
        topic: intent.topic,
        items: reply.items ?? [],
        tracking,
      });

    if (!reply.answered && fallbackText === null) {
      tracking.outcome = "fallback_skipped";
      await recordThisAlert();
      console.log("Webhook unanswerable — fallback already sent twice, staying quiet", {
        channel: adapter.channel,
        accountId,
        businessKey: blockKey,
        senderKey: inbound.senderKey,
        sources: intent.sources,
        unansweredReason: reply.reason,
      });
      await safeAppendConversation({
        accountId,
        customerPhoneE164: inbound.senderKey,
        existing: conversation,
        messages: [{ direction: "inbound", text: inbound.text }],
      });
      return webhookReply({ skipped: true, reason: "fallback_already_sent" });
    }

    const replyText = reply.answered
      ? formatForChannel(reply.text, adapter.channel)
      : (fallbackText as string);

    if (!reply.answered) {
      console.log("Webhook unanswerable — sending fallback", {
        channel: adapter.channel,
        accountId,
        businessKey: blockKey,
        senderKey: inbound.senderKey,
        sources: intent.sources,
        reason: intent.reason,
        unansweredReason: reply.reason,
        context: summarizeAnswerContext(context),
      });
    }

    const envelope: OutboundEnvelope = adapter.buildOutbound(inbound, replyText);

    await safeAppendConversation({
      accountId,
      customerPhoneE164: inbound.senderKey,
      existing: conversation,
      messages: [
        { direction: "inbound", text: inbound.text },
        { direction: "outbound", text: replyText },
      ],
    });

    // Sender messaged business → sender must not auto-reply when business's answer arrives.
    await safePutReplyBlock(inbound.senderKey, blockKey);

    let sendResult;
    tracking.step = "send";
    try {
      sendResult = await adapter.send(
        envelope,
        inbound,
        accountId,
        envAccessToken,
        isSimulation,
      );
    } catch (error) {
      console.error(error);
      return fail(
        error instanceof Error ? error.message : "Failed to send message",
        502,
      );
    }

    tracking.outcome = reply.answered ? "replied" : "fallback_sent";
    tracking.replySent = sendResult.messageId !== null;
    await recordThisAlert();

    if (!isSimulation && sendResult.messageId) {
      try {
        await markSentByRespondi(adapter.channel, sendResult.messageId);
      } catch (error) {
        console.error("Failed to record sent message id", error);
      }
    }

    if (!isSimulation && tracking.replySent) {
      try {
        await store.consumeMessageQuota(accountId);
      } catch (error) {
        // The reply is already out; a failed count must not turn it into an error.
        console.error("Failed to count reply against message quota", error);
      }
    }

    console.log("Webhook accepted", {
      channel: adapter.channel,
      accountId,
      businessKey: blockKey,
      senderKey: inbound.senderKey,
      businessRelated: true,
      sources: intent.sources,
      reason: intent.reason,
      context: summarizeAnswerContext(context),
      replyLength: replyText.length,
      fallback: !reply.answered,
      conversationMessages: conversation?.messages.length ?? 0,
      cloudMessageId: sendResult.messageId,
      isSimulation,
      startClean,
      sent: sendResult.messageId !== null,
    });

    return webhookReply({ channelMessage: envelope.channelPayload });
  } catch (error) {
    console.error(error);
    return fail(
      error instanceof Error ? error.message : "Failed to process webhook",
      500,
    );
  }
}

/**
 * Small, PII-free summary of a webhook body for rejection logs: which Meta object
 * and field it is, whether it carries messages or only delivery statuses, the
 * type of the first message (text, image, audio, sticker…; never its content)
 * and the receiving business id (WhatsApp phone number id or page/IG account id).
 */
export function describePayload(parsed: unknown): Record<string, unknown> {
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
  const body = parsed as { object?: unknown; entry?: unknown };
  const entry = Array.isArray(body.entry) ? body.entry[0] : undefined;
  const change = Array.isArray(entry?.changes) ? entry.changes[0] : undefined;
  const value = change?.value;
  const businessId =
    typeof value?.metadata?.phone_number_id === "string"
      ? value.metadata.phone_number_id
      : typeof entry?.id === "string" && Array.isArray(entry?.messaging)
        ? entry.id
        : undefined;
  return {
    object: typeof body.object === "string" ? body.object : undefined,
    field: typeof change?.field === "string" ? change.field : undefined,
    hasMessages: Array.isArray(value?.messages) || Array.isArray(entry?.messaging),
    hasStatuses: Array.isArray(value?.statuses),
    messageType: firstMessageType(value?.messages, entry?.messaging),
    businessId,
  };
}

/** WhatsApp `messages[0].type`, or the Messenger/Instagram equivalent. */
function firstMessageType(waMessages: unknown, messaging: unknown): string | undefined {
  if (Array.isArray(waMessages)) {
    const type = (waMessages[0] as { type?: unknown } | undefined)?.type;
    return typeof type === "string" ? type : undefined;
  }
  if (!Array.isArray(messaging)) return undefined;
  const event = messaging[0] as Record<string, unknown> | undefined;
  if (!event || typeof event !== "object") return undefined;
  const message = event.message as
    | { text?: unknown; is_echo?: unknown; attachments?: Array<{ type?: unknown }> }
    | undefined;
  if (message) {
    if (message.is_echo === true) return "echo";
    const attachment = Array.isArray(message.attachments) ? message.attachments[0]?.type : undefined;
    if (typeof attachment === "string") return attachment;
    return typeof message.text === "string" ? "text" : "unknown";
  }
  for (const key of ["reaction", "postback", "read", "delivery"]) {
    if (key in event) return key;
  }
  return undefined;
}

/**
 * For each message the owner sent by hand: pause auto-replies to that customer
 * for OWNER_HANDOFF_TTL_MS and add the owner's text to the conversation memory
 * as a business turn. Never throws: Meta always gets 200 for echoes.
 */
async function handleOwnerReplies(
  adapter: ChannelAdapter,
  owner: OwnerReplies,
): Promise<void> {
  const businessKey = owner.businessPhoneE164 ?? owner.businessId;
  let accountId: string | null = null;
  try {
    const resolution = await adapter.resolveAccount(defaultStore(), {
      channel: adapter.channel,
      text: "",
      senderId: "",
      senderKey: "",
      businessId: owner.businessId,
      businessPhoneE164: owner.businessPhoneE164,
      messageId: null,
    });
    accountId = resolution?.accountId ?? null;
  } catch (error) {
    console.error("Failed to resolve account for owner reply", error);
  }
  if (!accountId) {
    console.warn("Owner reply for unknown business", { channel: adapter.channel, businessKey });
    return;
  }

  for (const reply of owner.replies) {
    try {
      if (reply.messageId) {
        if (await wasSentByRespondi(adapter.channel, reply.messageId)) continue;
        if (!(await claimInboundMessage(`${adapter.channel}_echo`, reply.messageId))) continue;
      }
      if (reply.text) {
        await appendToLatestConversation(accountId, reply.customerKey, [
          { direction: "outbound", text: reply.text },
        ]);
      }
      // The business app's greeting/away message: leave any pause as it is.
      // (If its echo beats the customer's message here, it pauses like a manual
      // reply: rare, and only for one hour.)
      if (reply.sentAt !== null) {
        const customerSentAt = await getLastInboundAt(businessKey, reply.customerKey);
        if (
          customerSentAt !== null &&
          isAutomaticOwnerMessage(customerSentAt, reply.sentAt, reply.text ?? "")
        ) {
          console.log("Automatic business-app message ignored", {
            channel: adapter.channel,
            accountId,
            businessKey,
            senderKey: reply.customerKey,
          });
          continue;
        }
      }
      // A manual reply: pause the bot for a fresh hour, replacing any earlier pause.
      await putReplyBlock(
        businessKey,
        reply.customerKey,
        new Date(),
        OWNER_HANDOFF_TTL_MS,
        reply.sentAt,
      );
      const resolved = await resolveChatAlert(
        accountId,
        adapter.channel,
        reply.customerKey,
        "owner_reply",
      ).catch((error) => {
        console.error("Failed to resolve alert after owner reply", error);
        return null;
      });
      if (resolved) await trackAlertResolved(accountId, resolved, "owner_reply");
      console.log("Owner replied by hand; auto-replies paused", {
        channel: adapter.channel,
        accountId,
        businessKey,
        senderKey: reply.customerKey,
        pausedForHours: OWNER_HANDOFF_TTL_MS / 3_600_000,
      });
    } catch (error) {
      console.error("Failed to handle owner reply", error);
    }
  }
}

/**
 * Opens or updates the customer's alert when this message needs the owner.
 * Never from the simulators, and never fails the reply.
 */
async function recordAlertForMessage(input: {
  accountId: string;
  inbound: InboundMessage;
  isSimulation: boolean;
  reasons: ChatAlertReason[];
  topic: AlertTopic;
  items: string[];
  tracking: MessageTracking;
}): Promise<void> {
  if (input.isSimulation || input.reasons.length === 0) return;
  input.tracking.alertReasons = input.reasons;
  try {
    const { opened } = await recordChatAlert(input.accountId, {
      channel: input.inbound.channel,
      customerKey: input.inbound.senderKey,
      customerName: input.inbound.senderName ?? null,
      reasons: input.reasons,
      topic: input.topic,
      items: input.items,
    });
    input.tracking.alertOpened = opened;
  } catch (error) {
    console.error("Failed to record alert", error);
  }
}

async function safeRecordAccountAlert(
  accountId: string,
  reason: AccountAlertReason,
): Promise<void> {
  try {
    await recordAccountAlert(accountId, reason);
  } catch (error) {
    console.error("Failed to record account alert", error);
  }
}

async function appendToLatestConversation(
  accountId: string,
  customerPhoneE164: string,
  messages: Parameters<typeof appendConversationMessages>[0]["messages"],
): Promise<void> {
  try {
    const existing = await getConversation(accountId, customerPhoneE164);
    await appendConversationMessages({ accountId, customerPhoneE164, existing, messages });
  } catch (error) {
    console.error("Failed to persist conversation", error);
  }
}

async function safeAppendConversation(
  input: Parameters<typeof appendConversationMessages>[0],
): Promise<void> {
  try {
    await appendConversationMessages(input);
  } catch (error) {
    // Reply path should not fail solely because history persistence failed.
    console.error("Failed to persist conversation", error);
  }
}

async function safePutReplyBlock(
  quietKey: string,
  otherKey: string,
): Promise<void> {
  try {
    await putReplyBlock(quietKey, otherKey);
  } catch (error) {
    console.error("Failed to persist reply block", error);
  }
}
