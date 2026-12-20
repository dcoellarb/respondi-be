import { DynamoDBStreamEvent, DynamoDBRecord } from "aws-lambda";
import { unmarshall } from "@aws-sdk/util-dynamodb";
import { AttributeValue } from "@aws-sdk/client-dynamodb";
import { generateAndSaveBusinessSummary } from "../../utils/account/summary-generator";
import { trackStreamAnalytics } from "./analytics";
import { NON_SUMMARY_PROFILE_KEYS, onlyChangedWithin } from "./relevance";

/** Entity types whose changes should trigger a summary rebuild. */
const TRIGGER_ENTITY_TYPES = new Set(["PROFILE", "PRODUCT", "ADDRESS", "FAQ"]);

/** Prefix on the PK that holds the account id. */
const ACC_PREFIX = "ACC#";

export const handler = async (event: DynamoDBStreamEvent): Promise<void> => {
  // Analytics first: it is quick and never throws, so it cannot block summaries.
  await trackStreamAnalytics(event.Records, (image) =>
    unmarshall(image as Record<string, AttributeValue>),
  );

  const accountIds = new Set<string>();

  for (const record of event.Records) {
    const accountId = extractAccountIdIfRelevant(record);
    if (accountId) {
      accountIds.add(accountId);
    }
  }

  if (accountIds.size === 0) {
    return;
  }

  console.log("[account-summary-stream] Processing accounts:", [...accountIds]);

  for (const accountId of accountIds) {
    try {
      await generateAndSaveBusinessSummary(accountId);
    } catch (error) {
      // Log and continue — don't fail the batch for one account
      console.error(
        "[account-summary-stream] Failed to generate summary for account:",
        accountId,
        error,
      );
    }
  }
};

function extractAccountIdIfRelevant(record: DynamoDBRecord): string | null {
  // Use the new image for INSERT/MODIFY, old image for REMOVE
  const image =
    record.dynamodb?.NewImage ?? record.dynamodb?.OldImage;
  if (!image) return null;

  const item = unmarshall(image as Record<string, AttributeValue>);

  const entityType = item.entityType;
  if (!entityType || !TRIGGER_ENTITY_TYPES.has(entityType)) {
    return null;
  }

  // Skip PROFILE updates that only touch attributes the summary does not use:
  // the summary write itself (prevents stream → summary → write → stream) and
  // the per-message counter (prevents a Bedrock call on every customer message).
  if (entityType === "PROFILE" && record.eventName === "MODIFY") {
    if (isNonSummaryProfileUpdate(record)) {
      return null;
    }
  }

  const pk = item.PK;
  if (typeof pk !== "string" || !pk.startsWith(ACC_PREFIX)) {
    return null;
  }

  return pk.slice(ACC_PREFIX.length);
}

/** True if the PROFILE MODIFY only changed attributes the summary does not use. */
function isNonSummaryProfileUpdate(record: DynamoDBRecord): boolean {
  const oldImage = record.dynamodb?.OldImage;
  const newImage = record.dynamodb?.NewImage;
  if (!oldImage || !newImage) return false;

  const oldItem = unmarshall(oldImage as Record<string, AttributeValue>);
  const newItem = unmarshall(newImage as Record<string, AttributeValue>);
  return onlyChangedWithin(oldItem, newItem, NON_SUMMARY_PROFILE_KEYS);
}
