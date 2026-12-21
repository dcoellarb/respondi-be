import { DeleteCommand, GetCommand, PutCommand } from "@aws-sdk/lib-dynamodb";
import {
  REPLY_BLOCK_ENTITY,
  REPLY_BLOCK_SK,
  REPLY_BLOCK_TTL_MS,
  replyBlockPk,
} from "../account/keys";
import { getDocumentClient, requireTableName } from "../dynamo/client";

/** An active reply block. */
export interface ReplyBlock {
  /**
   * Set when the owner's own message caused the block: when WhatsApp says it was
   * sent (unix seconds).
   */
  ownerMessageAt: number | null;
}

/**
 * The block that keeps `quietKey` from auto-replying to inbound from `otherKey`
 * (BLOCK#{quiet}#{other}), or null when there is none. Strongly consistent, so a
 * block written by a concurrent owner echo is seen.
 */
export async function getReplyBlock(
  quietKey: string,
  otherKey: string,
): Promise<ReplyBlock | null> {
  const result = await getDocumentClient().send(
    new GetCommand({
      TableName: requireTableName(),
      Key: {
        PK: replyBlockPk(quietKey, otherKey),
        SK: REPLY_BLOCK_SK,
      },
      ConsistentRead: true,
    }),
  );
  if (!result.Item) return null;
  const ownerMessageAt = result.Item.ownerMessageAt;
  return { ownerMessageAt: typeof ownerMessageAt === "number" ? ownerMessageAt : null };
}

/**
 * Record that `quietKey` must not auto-reply to `otherKey` for `ttlMs` (Dynamo TTL).
 * Used after business `otherKey` auto-replies to customer `quietKey` (loop guard,
 * one hour), and after an owner replies by hand (business stays quiet, longer;
 * `ownerMessageAt` is when the owner's message was sent).
 */
export async function putReplyBlock(
  quietKey: string,
  otherKey: string,
  now = new Date(),
  ttlMs = REPLY_BLOCK_TTL_MS,
  ownerMessageAt: number | null = null,
): Promise<void> {
  const createdAt = now.toISOString();
  const expiresAt = Math.floor((now.getTime() + ttlMs) / 1000);
  await getDocumentClient().send(
    new PutCommand({
      TableName: requireTableName(),
      Item: {
        PK: replyBlockPk(quietKey, otherKey),
        SK: REPLY_BLOCK_SK,
        entityType: REPLY_BLOCK_ENTITY,
        quietPhoneE164: quietKey,
        otherPhoneE164: otherKey,
        createdAt,
        expiresAt,
        ...(ownerMessageAt !== null ? { ownerMessageAt } : {}),
      },
    }),
  );
}

/**
 * Lift the block an owner message sent at `ownerMessageAt` caused, once that
 * message turned out to be the business app's automatic reply. Leaves the block
 * alone if a later owner message has replaced it.
 */
export async function deleteOwnerReplyBlock(
  quietKey: string,
  otherKey: string,
  ownerMessageAt: number,
): Promise<void> {
  try {
    await getDocumentClient().send(
      new DeleteCommand({
        TableName: requireTableName(),
        Key: { PK: replyBlockPk(quietKey, otherKey), SK: REPLY_BLOCK_SK },
        ConditionExpression: "ownerMessageAt = :at",
        ExpressionAttributeValues: { ":at": ownerMessageAt },
      }),
    );
  } catch (error) {
    if (error instanceof Error && error.name === "ConditionalCheckFailedException") return;
    throw error;
  }
}
