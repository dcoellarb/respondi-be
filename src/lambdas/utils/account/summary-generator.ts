import { ChatBedrockConverse } from "@langchain/aws";
import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import { UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { z } from "zod";
import { getDocumentClient, requireTableName } from "../dynamo/client";
import { accountPk, MAX_PRODUCT_PAGE, PROFILE_SK } from "./keys";
import { defaultStore } from "./store";

const DEFAULT_MODEL_ID = "us.amazon.nova-micro-v1:0";

const SummarySchema = z.object({
  summary: z
    .string()
    .describe(
      "A short business identity profile (60-80 words, under 500 characters) written in Spanish",
    ),
});

const SYSTEM_PROMPT = `You generate short business identity profiles for an AI message classifier.

Given the business data below, write a profile (60-80 words, UNDER 500 characters) that answers:
- What is this business? (industry, sector, what it does)
- What categories of products or services does it offer? (list names only, no prices or details)
- What topics do customers typically ask about? (infer from FAQs if provided)

Do NOT include: addresses, hours, prices, plan details, contact info, or operational details.
ALWAYS write in Spanish regardless of the language of the business data.
Be factual — only describe what the data shows.
This profile helps an AI classifier decide whether a customer message is relevant to this business.`;

let model: ChatBedrockConverse | undefined;

export function resetSummaryModel(): void {
  model = undefined;
}

function summaryModel(): ChatBedrockConverse {
  if (!model) {
    model = new ChatBedrockConverse({
      model: process.env.BEDROCK_MODEL_ID?.trim() || DEFAULT_MODEL_ID,
      temperature: 0.1,
      maxTokens: 250,
    });
  }
  return model;
}

/** Max stored length for businessSummary field. */
const MAX_SUMMARY_LENGTH = 500;

/**
 * Load business identity data, generate a short profile context via LLM,
 * and write it to the PROFILE item as `businessSummary`.
 *
 * Only uses profile basics + product/service names + FAQs.
 * Intentionally excludes addresses, hours, prices, and operational details —
 * those are loaded later by the answer pipeline when needed.
 */
export async function generateAndSaveBusinessSummary(
  accountId: string,
): Promise<string | null> {
  const store = defaultStore();

  // Load only what the profile context needs — no addresses or hours
  const [profile, productPage, faqs] = await Promise.all([
    store.getProfile(accountId),
    store.listProducts(accountId, { limit: MAX_PRODUCT_PAGE }),
    store.listFaqs(accountId),
  ]);

  if (!profile) {
    console.log("[summary-generator] No profile found for account:", accountId);
    return null;
  }

  // Build a slim data snapshot — identity + offerings + FAQ topics only
  const dataSnapshot: Record<string, unknown> = {
    businessName: profile.businessName,
  };

  if (profile.productRules) dataSnapshot.productRules = profile.productRules;

  const products = productPage?.items ?? [];
  if (products.length > 0) {
    dataSnapshot.offerings = products.map((p) => ({
      name: p.name,
      kind: p.kind ?? "service",
    }));
  }

  if (faqs.length > 0) {
    dataSnapshot.faqTopics = faqs.map((f) => f.question);
  }

  // Generate summary
  const userContent = `Business data:\n${JSON.stringify(dataSnapshot, null, 2)}`;

  const result = await summaryModel()
    .withStructuredOutput(SummarySchema)
    .invoke([new SystemMessage(SYSTEM_PROMPT), new HumanMessage(userContent)]);

  const raw = result.summary?.trim();
  if (!raw) {
    console.warn("[summary-generator] LLM returned empty summary for account:", accountId);
    return null;
  }
  // Hard-cap to keep token costs low when injected into classifier prompts.
  const summary = raw.slice(0, MAX_SUMMARY_LENGTH);

  // Write directly to PROFILE item (targeted update, no other fields touched)
  const doc = getDocumentClient();
  const tableName = requireTableName();
  await doc.send(
    new UpdateCommand({
      TableName: tableName,
      Key: { PK: accountPk(accountId), SK: PROFILE_SK },
      UpdateExpression: "SET businessSummary = :bs, updatedAt = :now",
      ExpressionAttributeValues: {
        ":bs": summary,
        ":now": new Date().toISOString(),
      },
    }),
  );

  console.log("[summary-generator] Saved business summary for account:", accountId, {
    summaryLength: summary.length,
  });

  return summary;
}
