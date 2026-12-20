import { GetCommand, PutCommand } from "@aws-sdk/lib-dynamodb";
import {
  INBOUND_SEEN_ENTITY,
  INBOUND_SEEN_SK,
  INBOUND_SEEN_TTL_MS,
  inboundSeenPk,
} from "../account/keys";
import { getDocumentClient, requireTableName } from "../dynamo/client";

/**
 * Records that an inbound message id is being handled. Returns false when the id
 * was already recorded, which means Meta is redelivering a message we have seen:
 * the caller must not process it (or charge for it) again.
 *
 * The record expires after Meta's retry window (Dynamo TTL on `expiresAt`).
 */
export async function claimInboundMessage(
  channel: string,
  messageId: string,
  now = new Date(),
): Promise<boolean> {
  try {
    await getDocumentClient().send(
      new PutCommand({
        TableName: requireTableName(),
        Item: {
          PK: inboundSeenPk(channel, messageId),
          SK: INBOUND_SEEN_SK,
          entityType: INBOUND_SEEN_ENTITY,
          createdAt: now.toISOString(),
          expiresAt: Math.floor((now.getTime() + INBOUND_SEEN_TTL_MS) / 1000),
        },
        ConditionExpression: "attribute_not_exists(PK)",
      }),
    );
    return true;
  } catch (error) {
    if (
      error instanceof Error &&
      error.name === "ConditionalCheckFailedException"
    ) {
      return false;
    }
    throw error;
  }
}

/** Remembers that Respondi itself sent this outbound message id. */
export async function markSentByRespondi(
  channel: string,
  messageId: string,
  now = new Date(),
): Promise<void> {
  await claimInboundMessage(`${channel}_sent`, messageId, now);
}

/**
 * True when the id belongs to a message Respondi sent. Guards the owner-reply
 * handling: Meta documents echoes only for app sends, but if it ever echoed our
 * own replies, the bot must not pause itself.
 */
export async function wasSentByRespondi(channel: string, messageId: string): Promise<boolean> {
  const result = await getDocumentClient().send(
    new GetCommand({
      TableName: requireTableName(),
      Key: { PK: inboundSeenPk(`${channel}_sent`, messageId), SK: INBOUND_SEEN_SK },
    }),
  );
  return Boolean(result.Item);
}
