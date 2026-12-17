import { DynamoDBStreamEvent, DynamoDBRecord } from "aws-lambda";
import { unmarshall } from "@aws-sdk/util-dynamodb";
import { AttributeValue } from "@aws-sdk/client-dynamodb";
import { generateAndSaveBusinessSummary } from "../../utils/account/summary-generator";

/** Entity types whose changes should trigger a summary rebuild. */
const TRIGGER_ENTITY_TYPES = new Set(["PROFILE", "PRODUCT", "ADDRESS", "FAQ"]);

/** Prefix on the PK that holds the account id. */
const ACC_PREFIX = "ACC#";

export const handler = async (event: DynamoDBStreamEvent): Promise<void> => {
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

  // Skip if this is a PROFILE update that ONLY changed businessSummary + updatedAt
  // (prevents infinite loop: stream → generate summary → write summary → stream)
  if (entityType === "PROFILE" && record.eventName === "MODIFY") {
    if (isOnlySummaryUpdate(record)) {
      return null;
    }
  }

  const pk = item.PK;
  if (typeof pk !== "string" || !pk.startsWith(ACC_PREFIX)) {
    return null;
  }

  return pk.slice(ACC_PREFIX.length);
}

/**
 * Returns true if `businessSummary` changed AND no other business data changed.
 * Prevents infinite loop: stream → generate summary → write summary → stream.
 */
function isOnlySummaryUpdate(record: DynamoDBRecord): boolean {
  const oldImage = record.dynamodb?.OldImage;
  const newImage = record.dynamodb?.NewImage;
  if (!oldImage || !newImage) return false;

  const oldItem = unmarshall(oldImage as Record<string, AttributeValue>);
  const newItem = unmarshall(newImage as Record<string, AttributeValue>);

  // businessSummary must have actually changed for this to be a summary-write loop
  const oldSummary = oldItem.businessSummary ?? null;
  const newSummary = newItem.businessSummary ?? null;
  if (JSON.stringify(oldSummary) === JSON.stringify(newSummary)) {
    return false; // businessSummary didn't change — this is a real data update
  }

  // Collect all keys from both images
  const allKeys = new Set([...Object.keys(oldItem), ...Object.keys(newItem)]);

  for (const key of allKeys) {
    if (key === "businessSummary" || key === "updatedAt") continue;
    // Compare as JSON — simple deep equality for DynamoDB values
    if (JSON.stringify(oldItem[key]) !== JSON.stringify(newItem[key])) {
      return false;
    }
  }

  return true;
}
