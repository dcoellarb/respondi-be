import {
  DynamoDBDocumentClient,
  GetCommand,
  TransactWriteCommand,
} from "@aws-sdk/lib-dynamodb";
import { accountPk, igPk, PHONE_SK } from "../account/keys";
import { getDocumentClient, requireTableName } from "../dynamo/client";

export const INSTAGRAM_SK = "INSTAGRAM";

export interface InstagramConnection {
  accountId: string;
  igUserId: string;
  igUsername: string;
  pageId: string;
  pageAccessToken: string;
  connectedAt: string;
  updatedAt: string;
}

/** Safe for API responses — never includes the page access token. */
export interface PublicInstagramConnection {
  connected: true;
  igUserId: string;
  igUsername: string;
  pageId: string;
  connectedAt: string;
  updatedAt: string;
}

interface InstagramItem {
  PK: string;
  SK: string;
  entityType: "INSTAGRAM";
  accountId: string;
  igUserId: string;
  igUsername: string;
  pageId: string;
  pageAccessToken: string;
  connectedAt: string;
  updatedAt: string;
}

function toConnection(item: InstagramItem): InstagramConnection {
  return {
    accountId: item.accountId,
    igUserId: item.igUserId,
    igUsername: item.igUsername,
    pageId: item.pageId,
    pageAccessToken: item.pageAccessToken,
    connectedAt: item.connectedAt,
    updatedAt: item.updatedAt,
  };
}

function toPublic(item: InstagramItem): PublicInstagramConnection {
  return {
    connected: true,
    igUserId: item.igUserId,
    igUsername: item.igUsername,
    pageId: item.pageId,
    connectedAt: item.connectedAt,
    updatedAt: item.updatedAt,
  };
}

export async function getInstagramConnection(
  accountId: string,
  doc: DynamoDBDocumentClient = getDocumentClient(),
  tableName = requireTableName(),
): Promise<InstagramConnection | null> {
  const result = await doc.send(
    new GetCommand({
      TableName: tableName,
      Key: { PK: accountPk(accountId), SK: INSTAGRAM_SK },
    }),
  );
  if (!result.Item || result.Item.entityType !== "INSTAGRAM") return null;
  return toConnection(result.Item as InstagramItem);
}

export async function getPublicInstagramConnection(
  accountId: string,
): Promise<PublicInstagramConnection | { connected: false }> {
  const connection = await getInstagramConnection(accountId);
  if (!connection) return { connected: false };
  return toPublic({
    ...connection,
    PK: "",
    SK: "",
    entityType: "INSTAGRAM",
  } as InstagramItem);
}

/**
 * Saves the Instagram connection for an account.
 * Uses a transaction to atomically write both the account item (`ACC#/INSTAGRAM`)
 * and the IG user lookup item (`IG#<igUserId>/ACCOUNT`).
 */
export async function saveInstagramConnection(
  input: {
    accountId: string;
    igUserId: string;
    igUsername: string;
    pageId: string;
    pageAccessToken: string;
    connectedAt?: string;
  },
  doc: DynamoDBDocumentClient = getDocumentClient(),
  tableName = requireTableName(),
): Promise<PublicInstagramConnection> {
  const now = new Date().toISOString();
  const existing = await getInstagramConnection(input.accountId, doc, tableName);
  const item: InstagramItem = {
    PK: accountPk(input.accountId),
    SK: INSTAGRAM_SK,
    entityType: "INSTAGRAM",
    accountId: input.accountId,
    igUserId: input.igUserId,
    igUsername: input.igUsername,
    pageId: input.pageId,
    pageAccessToken: input.pageAccessToken,
    connectedAt: existing?.connectedAt ?? input.connectedAt ?? now,
    updatedAt: now,
  };

  // If the IG account changed, clean up the old lookup.
  const oldIgUserId = existing?.igUserId;
  const igChanged = oldIgUserId && oldIgUserId !== input.igUserId;

  const transactItems: Array<{
    Put?: { TableName: string; Item: Record<string, unknown> };
    Delete?: { TableName: string; Key: Record<string, string> };
  }> = [
    { Put: { TableName: tableName, Item: item as unknown as Record<string, unknown> } },
    {
      Put: {
        TableName: tableName,
        Item: {
          PK: igPk(input.igUserId),
          SK: PHONE_SK,
          entityType: "IG_LOOKUP",
          accountId: input.accountId,
        },
      },
    },
  ];

  if (igChanged) {
    transactItems.push({
      Delete: {
        TableName: tableName,
        Key: { PK: igPk(oldIgUserId), SK: PHONE_SK },
      },
    });
  }

  await doc.send(new TransactWriteCommand({ TransactItems: transactItems }));
  return toPublic(item);
}

export async function deleteInstagramConnection(
  accountId: string,
  doc: DynamoDBDocumentClient = getDocumentClient(),
  tableName = requireTableName(),
): Promise<boolean> {
  const existing = await getInstagramConnection(accountId, doc, tableName);
  if (!existing) return false;

  await doc.send(
    new TransactWriteCommand({
      TransactItems: [
        {
          Delete: {
            TableName: tableName,
            Key: { PK: accountPk(accountId), SK: INSTAGRAM_SK },
          },
        },
        {
          Delete: {
            TableName: tableName,
            Key: { PK: igPk(existing.igUserId), SK: PHONE_SK },
          },
        },
      ],
    }),
  );
  return true;
}
