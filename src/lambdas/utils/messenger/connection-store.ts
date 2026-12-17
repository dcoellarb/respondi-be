import {
  DeleteCommand,
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  TransactWriteCommand,
} from "@aws-sdk/lib-dynamodb";
import { accountPk, pagePk, PHONE_SK } from "../account/keys";
import { getDocumentClient, requireTableName } from "../dynamo/client";

export const MESSENGER_SK = "MESSENGER";

export interface MessengerConnection {
  accountId: string;
  pageId: string;
  pageName: string;
  pageAccessToken: string;
  connectedAt: string;
  updatedAt: string;
}

/** Safe for API responses — never includes the page access token. */
export interface PublicMessengerConnection {
  connected: true;
  pageId: string;
  pageName: string;
  connectedAt: string;
  updatedAt: string;
}

interface MessengerItem {
  PK: string;
  SK: string;
  entityType: "MESSENGER";
  accountId: string;
  pageId: string;
  pageName: string;
  pageAccessToken: string;
  connectedAt: string;
  updatedAt: string;
}

function toConnection(item: MessengerItem): MessengerConnection {
  return {
    accountId: item.accountId,
    pageId: item.pageId,
    pageName: item.pageName,
    pageAccessToken: item.pageAccessToken,
    connectedAt: item.connectedAt,
    updatedAt: item.updatedAt,
  };
}

function toPublic(item: MessengerItem): PublicMessengerConnection {
  return {
    connected: true,
    pageId: item.pageId,
    pageName: item.pageName,
    connectedAt: item.connectedAt,
    updatedAt: item.updatedAt,
  };
}

export async function getMessengerConnection(
  accountId: string,
  doc: DynamoDBDocumentClient = getDocumentClient(),
  tableName = requireTableName(),
): Promise<MessengerConnection | null> {
  const result = await doc.send(
    new GetCommand({
      TableName: tableName,
      Key: { PK: accountPk(accountId), SK: MESSENGER_SK },
    }),
  );
  if (!result.Item || result.Item.entityType !== "MESSENGER") return null;
  return toConnection(result.Item as MessengerItem);
}

export async function getPublicMessengerConnection(
  accountId: string,
): Promise<PublicMessengerConnection | { connected: false }> {
  const connection = await getMessengerConnection(accountId);
  if (!connection) return { connected: false };
  return toPublic({
    ...connection,
    PK: "",
    SK: "",
    entityType: "MESSENGER",
  } as MessengerItem);
}

/**
 * Saves the Messenger connection for an account.
 * Uses a transaction to atomically write both the account item (`ACC#/MESSENGER`)
 * and the page lookup item (`PAGE#<pageId>/ACCOUNT`).
 */
export async function saveMessengerConnection(
  input: {
    accountId: string;
    pageId: string;
    pageName: string;
    pageAccessToken: string;
    connectedAt?: string;
  },
  doc: DynamoDBDocumentClient = getDocumentClient(),
  tableName = requireTableName(),
): Promise<PublicMessengerConnection> {
  const now = new Date().toISOString();
  const existing = await getMessengerConnection(input.accountId, doc, tableName);
  const item: MessengerItem = {
    PK: accountPk(input.accountId),
    SK: MESSENGER_SK,
    entityType: "MESSENGER",
    accountId: input.accountId,
    pageId: input.pageId,
    pageName: input.pageName,
    pageAccessToken: input.pageAccessToken,
    connectedAt: existing?.connectedAt ?? input.connectedAt ?? now,
    updatedAt: now,
  };

  // If the page changed, clean up the old page lookup.
  const oldPageId = existing?.pageId;
  const pageChanged = oldPageId && oldPageId !== input.pageId;

  const transactItems: Array<{
    Put?: { TableName: string; Item: Record<string, unknown> };
    Delete?: { TableName: string; Key: Record<string, string> };
  }> = [
    { Put: { TableName: tableName, Item: item as unknown as Record<string, unknown> } },
    {
      Put: {
        TableName: tableName,
        Item: {
          PK: pagePk(input.pageId),
          SK: PHONE_SK,
          entityType: "PAGE_LOOKUP",
          accountId: input.accountId,
        },
      },
    },
  ];

  if (pageChanged) {
    transactItems.push({
      Delete: {
        TableName: tableName,
        Key: { PK: pagePk(oldPageId), SK: PHONE_SK },
      },
    });
  }

  await doc.send(new TransactWriteCommand({ TransactItems: transactItems }));
  return toPublic(item);
}

export async function deleteMessengerConnection(
  accountId: string,
  doc: DynamoDBDocumentClient = getDocumentClient(),
  tableName = requireTableName(),
): Promise<boolean> {
  const existing = await getMessengerConnection(accountId, doc, tableName);
  if (!existing) return false;

  await doc.send(
    new TransactWriteCommand({
      TransactItems: [
        {
          Delete: {
            TableName: tableName,
            Key: { PK: accountPk(accountId), SK: MESSENGER_SK },
          },
        },
        {
          Delete: {
            TableName: tableName,
            Key: { PK: pagePk(existing.pageId), SK: PHONE_SK },
          },
        },
      ],
    }),
  );
  return true;
}
