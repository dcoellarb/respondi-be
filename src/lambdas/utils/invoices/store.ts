import {
  GetCommand,
  QueryCommand,
  TransactWriteCommand,
  UpdateCommand,
} from "@aws-sdk/lib-dynamodb";
import { ConditionalCheckFailedException } from "@aws-sdk/client-dynamodb";
import { getDocumentClient, requireTableName } from "../dynamo/client";
import {
  INVOICE_PENDING_PK,
  accountPk,
  invoicePendingSk,
  invoiceSk,
} from "../account/keys";
import { FINAL_INVOICE_STATUSES, InvoiceItem, InvoiceStatus } from "./types";

export interface PendingInvoiceRef {
  accountId: string;
  clientTransactionId: string;
}

function invoiceKey(accountId: string, clientTransactionId: string) {
  return { PK: accountPk(accountId), SK: invoiceSk(clientTransactionId) };
}

function pendingKey(accountId: string, clientTransactionId: string) {
  return { PK: INVOICE_PENDING_PK, SK: invoicePendingSk(accountId, clientTransactionId) };
}

function isConditionFailure(error: unknown): boolean {
  if (error instanceof ConditionalCheckFailedException) return true;
  const name = (error as { name?: string } | null)?.name;
  if (name === "ConditionalCheckFailedException") return true;
  if (name === "TransactionCanceledException") {
    const reasons = (error as { CancellationReasons?: Array<{ Code?: string }> })
      .CancellationReasons;
    return !!reasons?.some((r) => r.Code === "ConditionalCheckFailed");
  }
  return false;
}

/**
 * Creates the invoice and, unless it is already final, its pending-index entry.
 * Returns false when an invoice for this payment already exists (stream retry).
 */
export async function createInvoice(item: InvoiceItem): Promise<boolean> {
  const doc = getDocumentClient();
  const tableName = requireTableName();
  const transactItems: NonNullable<
    ConstructorParameters<typeof TransactWriteCommand>[0]["TransactItems"]
  > = [
    {
      Put: {
        TableName: tableName,
        Item: item,
        ConditionExpression: "attribute_not_exists(SK)",
      },
    },
  ];
  if (!FINAL_INVOICE_STATUSES.includes(item.status)) {
    transactItems.push({
      Put: {
        TableName: tableName,
        Item: {
          ...pendingKey(item.accountId, item.clientTransactionId),
          entityType: "INVOICE_PENDING",
          accountId: item.accountId,
          clientTransactionId: item.clientTransactionId,
          createdAt: item.createdAt,
        },
      },
    });
  }
  try {
    await doc.send(new TransactWriteCommand({ TransactItems: transactItems }));
    return true;
  } catch (error) {
    if (isConditionFailure(error)) return false;
    throw error;
  }
}

export async function getInvoice(
  accountId: string,
  clientTransactionId: string,
): Promise<InvoiceItem | null> {
  const result = await getDocumentClient().send(
    new GetCommand({
      TableName: requireTableName(),
      Key: invoiceKey(accountId, clientTransactionId),
      ConsistentRead: true,
    }),
  );
  return (result.Item as InvoiceItem | undefined) ?? null;
}

export type InvoiceUpdate = Partial<
  Omit<InvoiceItem, "PK" | "SK" | "entityType" | "accountId" | "clientTransactionId" | "createdAt">
>;

/**
 * Updates an invoice only if it is still in `fromStatus`. Moving to a final
 * status also removes the pending-index entry, in the same transaction.
 * Returns false when the invoice was no longer in `fromStatus`.
 */
export async function updateInvoice(
  accountId: string,
  clientTransactionId: string,
  fromStatus: InvoiceStatus,
  fields: InvoiceUpdate,
): Promise<boolean> {
  const doc = getDocumentClient();
  const tableName = requireTableName();
  const values: Record<string, unknown> = {
    ":fromStatus": fromStatus,
    ":updatedAt": new Date().toISOString(),
  };
  const names: Record<string, string> = { "#status": "status" };
  const sets = ["updatedAt = :updatedAt"];
  for (const [key, value] of Object.entries(fields)) {
    if (value === undefined) continue;
    names[`#${key}`] = key;
    values[`:${key}`] = value;
    sets.push(`#${key} = :${key}`);
  }
  const update = {
    TableName: tableName,
    Key: invoiceKey(accountId, clientTransactionId),
    UpdateExpression: `SET ${sets.join(", ")}`,
    ConditionExpression: "#status = :fromStatus",
    ExpressionAttributeNames: names,
    ExpressionAttributeValues: values,
  };

  try {
    if (fields.status && FINAL_INVOICE_STATUSES.includes(fields.status)) {
      await doc.send(
        new TransactWriteCommand({
          TransactItems: [
            { Update: update },
            { Delete: { TableName: tableName, Key: pendingKey(accountId, clientTransactionId) } },
          ],
        }),
      );
    } else {
      await doc.send(new UpdateCommand(update));
    }
    return true;
  } catch (error) {
    if (isConditionFailure(error)) return false;
    throw error;
  }
}

export async function listPendingInvoices(): Promise<PendingInvoiceRef[]> {
  const doc = getDocumentClient();
  const tableName = requireTableName();
  const refs: PendingInvoiceRef[] = [];
  let startKey: Record<string, unknown> | undefined;
  do {
    const page = await doc.send(
      new QueryCommand({
        TableName: tableName,
        KeyConditionExpression: "PK = :pk",
        ExpressionAttributeValues: { ":pk": INVOICE_PENDING_PK },
        ExclusiveStartKey: startKey,
      }),
    );
    for (const item of page.Items ?? []) {
      if (typeof item.accountId === "string" && typeof item.clientTransactionId === "string") {
        refs.push({ accountId: item.accountId, clientTransactionId: item.clientTransactionId });
      }
    }
    startKey = page.LastEvaluatedKey;
  } while (startKey);
  return refs;
}
