import { ChatBedrockConverse } from "@langchain/aws";
import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import { z } from "zod";
import {
  ALERT_TOPICS,
  ATTENTION_VALUES,
  Attention,
  AlertTopic,
} from "../alerts/types";

/**
 * Data slices needed to answer a business customer message.
 * Multi-label: one message can need several (e.g. products + addresses).
 */
export const BUSINESS_DATA_SOURCES = [
  "profile",
  "products",
  "addresses",
  "hours",
  "faqs",
] as const;

export type BusinessDataSource = (typeof BUSINESS_DATA_SOURCES)[number];

export const CUSTOMER_LANGUAGES = ["es", "en", "other"] as const;

export type CustomerLanguage = (typeof CUSTOMER_LANGUAGES)[number];

export interface BusinessIntentResult {
  businessRelated: boolean;
  /** Which account data to load. Empty when not business-related. */
  sources: BusinessDataSource[];
  reason: string;
  /** Language of the latest customer message, when the classifier gave one. */
  language?: CustomerLanguage;
  /** Whether the owner should step in, and why. "none" when absent. */
  attention: Attention;
  /** What the message is about, from a fixed list. */
  topic: AlertTopic;
}

const DEFAULT_MODEL_ID = "us.amazon.nova-micro-v1:0";

/** Per attempt. Classification normally takes under a second; see generate-reply. */
export const CLASSIFY_ATTEMPT_TIMEOUT_MS = 6_000;

/** Zod schema passed to `.withStructuredOutput()` — replaces manual JSON parsing. */
export const BusinessIntentSchema = z.object({
  language: z
    .enum(CUSTOMER_LANGUAGES)
    .describe(
      'Language of the latest customer message: "es" Spanish, "en" English, "other" anything else',
    ),
  businessRelated: z
    .boolean()
    .describe(
      "true if the customer asks about the business; false for chit-chat, spam, or unrelated topics",
    ),
  sources: z
    .array(z.enum(["profile", "products", "addresses", "hours", "faqs"]))
    .describe(
      "Data slices needed to answer. Empty when not business-related.",
    ),
  attention: z
    .enum(ATTENTION_VALUES)
    .describe(
      'Whether the business owner should step in: "purchase_intent", "special_request", "complaint", "wants_human" or "none"',
    ),
  topic: z
    .enum(ALERT_TOPICS)
    .describe("What the latest message is about, from the fixed list"),
  reason: z.string().describe("Short explanation of the classification"),
});

type BusinessIntentRaw = z.infer<typeof BusinessIntentSchema>;

const SYSTEM_PROMPT = `You classify inbound customer messages for a small-business assistant.

Step 1 — businessRelated:
true if the customer asks about the shop/service — products, prices, hours, booking, location, orders, support, availability, payments, policies, suitability for a service (e.g. pregnancy, age, beginners, injuries, men/women), differences between offerings, what to bring, or similar.
Also true for broad interest in the business: asking for more information, details, what you offer, how you can help, or "tell me more" — even when wrapped in a greeting (e.g. "buenas noches, me ayuda con más información?").
Questions about how the business's product or service works — features, integrations, compatibility, setup, security, guarantees or trust (e.g. "does it connect with Meta?", "is it safe?") — are businessRelated too, also as short follow-ups to an earlier answer.
Questions about whether the business has something — facilities, amenities, extras, parking, payment methods, discounts, an app, delivery (e.g. "¿tienen parqueadero?", "¿tienen sauna?", "do you have showers?") — are businessRelated too, even if the business does not offer it or it is not in its data.
Personal details in a service question still count as businessRelated (e.g. "I'm pregnant, can I do Pilates?").
false ONLY for pure chit-chat / empty greetings with NO ask for info or help about the business (e.g. only "hola" / "buenas noches"), spam, jokes, or topics that have nothing to do with any business (weather, sports, personal chat).

Step 2 — sources (ONLY when businessRelated is true):
Return EVERY relevant data slice. A message can need more than one.
- "profile": business name, contact, phone, general account info
- "products": products or services, prices, plans, catalog, offerings; also for broad "more information" / what do you offer asks
- "addresses": physical locations / branches only (street, city, how to get there). Do NOT use this for opening hours.
- "hours": opening hours, schedule, when open/closed, available times
- "faqs": policies, what to bring, how to start, or other Q&A; use when the ask is business-related but does not clearly need the slices above

For broad "more information" / tell-me-about-the-business messages, prefer sources ["products", "faqs"] (add "profile" only if they ask who you are / contact).
If businessRelated is false, sources must be [].
If businessRelated is true and nothing else fits, sources must be ["faqs"].
Deduplicate sources; keep array order as listed above when multiple apply.

Step 3 — attention (always set; judge the latest message, using the conversation only to understand it):
- "purchase_intent": an explicit decision to buy, pay, sign up or book now ("lo quiero, ¿cómo pago?", "quiero inscribirme en el plan X", "¿tienen cupo mañana a las 7? quiero ir", "I'll take it"). Asking a price, what a plan includes or opening hours is NOT purchase_intent.
- "special_request": a request the regular offer does not cover — bulk or wholesale orders, custom or made-to-measure work, a quote for a company or event ("necesito 30 camisetas para mi empresa", "¿hacen precio por mayor?").
- "complaint": the customer is upset or reports a problem with an order, a service or the attention received ("me llegó mal el pedido", "nadie me responde", "my order arrived damaged").
- "wants_human": the customer asks to talk to a person, an agent or the owner, in any language ("quiero hablar con alguien", "¿me atiende un asesor?", "can I talk to someone?", "I want a real person").
- "none": anything else, including ordinary questions.
A complaint or a request for a person is businessRelated even when it asks nothing else.

Step 4 — topic (always set): "prices", "hours", "location", "products" (products or services offered), "payments", "shipping", "booking", "policies", or "other".

Always set language: the language of the latest customer message ("es", "en" or "other"), judged from that message alone, not from the conversation or the business context.`;

let model: ChatBedrockConverse | undefined;
let forcedToolModel: ChatBedrockConverse | undefined;

export function resetBusinessIntentModel(): void {
  model = undefined;
  forcedToolModel = undefined;
}

function classifierModel(): ChatBedrockConverse {
  if (!model) {
    model = new ChatBedrockConverse({
      model: modelId(),
      temperature: 0,
      maxTokens: 260,
    });
  }
  return model;
}

/**
 * Same classifier, but the request forces Nova to call the schema tool.
 * @langchain/aws only sends toolChoice for Claude and Mistral, so by default
 * Nova may answer short messages ("ok", "?", "audio") in plain text, which
 * fails with "No tool calls found in the response" — identically on every
 * retry at temperature 0. Used only as the fallback: forcing the tool on the
 * first try slightly changes routing on some multi-part questions.
 */
function forcedToolClassifierModel(): ChatBedrockConverse {
  if (!forcedToolModel) {
    forcedToolModel = new ChatBedrockConverse({
      model: modelId(),
      temperature: 0,
      maxTokens: 260,
      supportsToolChoiceValues: ["auto", "any", "tool"],
    });
  }
  return forcedToolModel;
}

function modelId(): string {
  return process.env.BEDROCK_MODEL_ID?.trim() || DEFAULT_MODEL_ID;
}

/**
 * One-shot Nova Micro classification: business filter + multi-label data routing.
 * Optional recent conversation turns help resolve short follow-ups ("and prices?").
 * Optional businessSummary provides domain context for the specific business.
 */
export async function classifyBusinessIntent(
  message: string,
  conversationHistory?: string,
  businessSummary?: string,
): Promise<BusinessIntentResult> {
  const trimmed = message.trim();
  if (!trimmed) {
    return {
      businessRelated: false,
      sources: [],
      reason: "empty message",
      attention: "none",
      topic: "other",
    };
  }

  const history = conversationHistory?.trim();
  const summary = businessSummary?.trim();

  const systemContent = summary
    ? `${SYSTEM_PROMPT}\n\nBusiness context:\n${summary.slice(0, 600)}\n\nUse this context to determine if the customer's message is related to this specific business.`
    : SYSTEM_PROMPT;

  const userContent = [
    history ? `Recent conversation:\n${history.slice(0, 3000)}` : null,
    `Latest customer message: ${trimmed.slice(0, 2000)}`,
  ]
    .filter(Boolean)
    .join("\n\n");

  const messages = [
    new SystemMessage(systemContent),
    new HumanMessage(userContent),
  ];

  const MAX_RETRIES = 3;
  let lastError: unknown;
  let forceTool = false;
  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    try {
      const chosen = forceTool ? forcedToolClassifierModel() : classifierModel();
      const raw = await chosen
        .withStructuredOutput(BusinessIntentSchema)
        .invoke(messages, { signal: AbortSignal.timeout(CLASSIFY_ATTEMPT_TIMEOUT_MS) });
      return normalizeBusinessIntent(raw, trimmed);
    } catch (error) {
      lastError = error;
      console.warn(
        `[business-intent] Structured output attempt ${attempt}/${MAX_RETRIES} failed:`,
        error instanceof Error ? error.message : error,
      );
      // Plain-text answer instead of a tool call: retrying the same request
      // repeats it, so force the tool from here on.
      forceTool = true;
      if (attempt < MAX_RETRIES) {
        // Brief pause before retry
        await new Promise((resolve) => setTimeout(resolve, 200 * attempt));
      }
    }
  }

  console.error(
    "[business-intent] All structured output retries exhausted, skipping reply",
    lastError instanceof Error ? lastError.message : lastError,
  );
  throw lastError;
}

/** Exported for unit tests. Applies business rules on top of the schema-validated output. */
export function normalizeBusinessIntent(
  raw: Omit<BusinessIntentRaw, "language" | "attention" | "topic"> & {
    language?: CustomerLanguage;
    attention?: Attention;
    topic?: AlertTopic;
  },
  message = "",
): BusinessIntentResult {
  const reason =
    raw.reason?.trim() ? raw.reason.trim().slice(0, 240) : "unspecified";

  // Nova Micro mislabels plain English questions as Spanish when the business
  // context is Spanish, so the word count wins and the model only breaks ties.
  const language = guessLanguage(message) ?? raw.language;

  const attention: Attention = ATTENTION_VALUES.includes(raw.attention as Attention)
    ? (raw.attention as Attention)
    : "none";
  const topic: AlertTopic = ALERT_TOPICS.includes(raw.topic as AlertTopic)
    ? (raw.topic as AlertTopic)
    : "other";

  if (!raw.businessRelated) {
    return {
      businessRelated: false,
      sources: [],
      reason,
      ...(language ? { language } : {}),
      attention,
      topic,
    };
  }

  const sources = normalizeSources(raw.sources);
  return {
    businessRelated: true,
    sources: sources.length ? sources : ["faqs"],
    reason,
    ...(language ? { language } : {}),
    attention,
    topic,
  };
}

const ENGLISH_WORDS = new Set([
  "the", "you", "your", "do", "does", "is", "are", "can", "what", "how", "much",
  "hello", "hi", "please", "thanks", "thank", "price", "prices", "have", "for",
  "with", "this", "info", "more", "open", "when", "where", "i", "my", "it", "of",
  "time", "there", "any", "want", "need", "would", "could", "get", "about",
]);
const SPANISH_WORDS = new Set([
  "el", "la", "los", "las", "de", "que", "qué", "y", "es", "en", "por", "para",
  "con", "hola", "gracias", "precio", "cuánto", "cuanto", "tienen", "tiene",
  "quiero", "información", "como", "cómo", "un", "una", "me", "mi", "su",
  "hora", "abren", "dónde", "donde", "quedan", "hay", "puedo", "necesito", "buenas",
]);

/**
 * Exported for unit tests. Spanish/English guess from common words and
 * Spanish punctuation. Undefined when it cannot tell (e.g. "ok", an emoji).
 */
export function guessLanguage(message: string): CustomerLanguage | undefined {
  const words = message.toLowerCase().match(/[\p{L}']+/gu) ?? [];
  let english = 0;
  let spanish = /[ñ¿¡áéíóú]/i.test(message) ? 1 : 0;
  for (const word of words) {
    if (ENGLISH_WORDS.has(word)) english += 1;
    if (SPANISH_WORDS.has(word)) spanish += 1;
  }
  if (english > spanish) return "en";
  if (spanish > english) return "es";
  return undefined;
}

/**
 * Dedup and order sources according to BUSINESS_DATA_SOURCES. FAQs always
 * ride along: they hold what the structured data cannot (no physical office,
 * what a plan term means, a free trial), and the plan caps keep them small.
 */
function normalizeSources(value: BusinessDataSource[]): BusinessDataSource[] {
  const seen = new Set(value);
  seen.add("faqs");
  return BUSINESS_DATA_SOURCES.filter((source) => seen.has(source));
}
