import { GetCommand, PutCommand, QueryCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { getDocumentClient, requireTableName } from "../dynamo/client";
import { accountPk, PAYMENT_PREFIX, paymentSk } from "../account/keys";
import { PaymentCustomer, PaymentItem, PaymentStatus } from "./types";
import { PlanFrequency } from "../account/types";

const PAYMENT_TTL_MS = 60 * 60 * 1000; // 1 hour

export interface CreatePaymentInput {
  accountId: string;
  clientTransactionId: string;
  /** Amount before IVA in US dollars; rounded to cents. Must be > 0. */
  amount: number;
  description: string;
  planName?: string;
  frequency?: PlanFrequency;
  customer: PaymentCustomer;
}

export async function createPendingPayment(
  input: CreatePaymentInput,
): Promise<PaymentItem> {
  const doc = getDocumentClient();
  const tableName = requireTableName();
  if (!Number.isFinite(input.amount) || input.amount <= 0) {
    throw new Error(`Payment amount must be a positive number, got ${input.amount}`);
  }
  const now = new Date();
  const item: PaymentItem = {
    PK: accountPk(input.accountId),
    SK: paymentSk(input.clientTransactionId),
    entityType: "PAYMENT",
    accountId: input.accountId,
    clientTransactionId: input.clientTransactionId,
    amount: Math.round(input.amount * 100) / 100,
    currency: "USD",
    description: input.description,
    ...(input.planName !== undefined && { planName: input.planName }),
    ...(input.frequency !== undefined && { frequency: input.frequency }),
    customer: input.customer,
    status: "pending",
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
    expiresAt: Math.floor((now.getTime() + PAYMENT_TTL_MS) / 1000),
  };

  await doc.send(
    new PutCommand({
      TableName: tableName,
      Item: item,
      ConditionExpression: "attribute_not_exists(SK)",
    }),
  );

  return item;
}

export async function getPayment(
  accountId: string,
  clientTransactionId: string,
): Promise<PaymentItem | null> {
  const doc = getDocumentClient();
  const tableName = requireTableName();
  const result = await doc.send(
    new GetCommand({
      TableName: tableName,
      Key: {
        PK: accountPk(accountId),
        SK: paymentSk(clientTransactionId),
      },
    }),
  );
  if (!result.Item) return null;
  return result.Item as PaymentItem;
}

export async function markPaymentApproved(
  accountId: string,
  clientTransactionId: string,
  payphoneTransactionId: number,
  authorizationCode: string,
  chargedAmountCents?: number,
): Promise<void> {
  const doc = getDocumentClient();
  const tableName = requireTableName();
  await doc.send(
    new UpdateCommand({
      TableName: tableName,
      Key: {
        PK: accountPk(accountId),
        SK: paymentSk(clientTransactionId),
      },
      // Moving to "approved" fires the invoice stream Lambda.
      UpdateExpression:
        "SET #status = :status, payphoneTransactionId = :txId, authorizationCode = :authCode, chargedAmountCents = :charged, updatedAt = :updatedAt REMOVE expiresAt",
      ConditionExpression: "attribute_exists(SK) AND accountId = :accountId",
      ExpressionAttributeNames: { "#status": "status" },
      ExpressionAttributeValues: {
        ":status": "approved" as PaymentStatus,
        ":txId": payphoneTransactionId,
        ":authCode": authorizationCode,
        ":charged": chargedAmountCents ?? null,
        ":updatedAt": new Date().toISOString(),
        ":accountId": accountId,
      },
    }),
  );
}

export async function markPaymentCancelled(
  accountId: string,
  clientTransactionId: string,
  payphoneTransactionId?: number,
): Promise<void> {
  const doc = getDocumentClient();
  const tableName = requireTableName();
  await doc.send(
    new UpdateCommand({
      TableName: tableName,
      Key: {
        PK: accountPk(accountId),
        SK: paymentSk(clientTransactionId),
      },
      UpdateExpression:
        "SET #status = :status, payphoneTransactionId = :txId, updatedAt = :updatedAt REMOVE expiresAt",
      ExpressionAttributeNames: { "#status": "status" },
      ExpressionAttributeValues: {
        ":status": "cancelled" as PaymentStatus,
        ":txId": payphoneTransactionId ?? null,
        ":updatedAt": new Date().toISOString(),
        ":accountId": accountId,
      },
      ConditionExpression: "attribute_exists(SK) AND accountId = :accountId",
    }),
  );
}

/**
 * Most recent approved payment that bought a subscription plan, or null.
 * Its approval time anchors the Payphone billing cycle.
 */
export async function latestApprovedPlanPayment(
  accountId: string,
): Promise<PaymentItem | null> {
  const doc = getDocumentClient();
  const tableName = requireTableName();
  let latest: PaymentItem | null = null;
  let startKey: Record<string, unknown> | undefined;
  do {
    const result = await doc.send(
      new QueryCommand({
        TableName: tableName,
        KeyConditionExpression: "PK = :pk AND begins_with(SK, :prefix)",
        ExpressionAttributeValues: {
          ":pk": accountPk(accountId),
          ":prefix": PAYMENT_PREFIX,
        },
        ExclusiveStartKey: startKey,
      }),
    );
    for (const raw of result.Items ?? []) {
      const item = raw as PaymentItem;
      if (item.status !== "approved" || !item.planName) continue;
      if (!latest || item.updatedAt > latest.updatedAt) latest = item;
    }
    startKey = result.LastEvaluatedKey;
  } while (startKey);
  return latest;
}
