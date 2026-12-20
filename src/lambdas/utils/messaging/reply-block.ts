import { GetCommand, PutCommand } from "@aws-sdk/lib-dynamodb";
import {
  REPLY_BLOCK_ENTITY,
  REPLY_BLOCK_SK,
  REPLY_BLOCK_TTL_MS,
  replyBlockPk,
} from "../account/keys";
import { getDocumentClient, requireTableName } from "../dynamo/client";

/**
 * True when `quietKey` must not auto-reply to inbound from `otherKey`
 * (BLOCK#{quiet}#{other} exists and has not expired).
 */
export async function isReplyBlocked(
  quietKey: string,
  otherKey: string,
): Promise<boolean> {
  const result = await getDocumentClient().send(
    new GetCommand({
      TableName: requireTableName(),
      Key: {
        PK: replyBlockPk(quietKey, otherKey),
        SK: REPLY_BLOCK_SK,
      },
    }),
  );
  return Boolean(result.Item);
}

/**
 * Record that `quietKey` must not auto-reply to `otherKey` for `ttlMs` (Dynamo TTL).
 * Used after business `otherKey` auto-replies to customer `quietKey` (loop guard,
 * one hour), and after an owner replies by hand (business stays quiet, longer).
 */
export async function putReplyBlock(
  quietKey: string,
  otherKey: string,
  now = new Date(),
  ttlMs = REPLY_BLOCK_TTL_MS,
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
      },
    }),
  );
}
