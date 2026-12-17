/**
 * DynamoDB stream consumer: every payment that becomes `approved` gets an
 * electronic invoice through Asapp. The event source filter only lets through
 * PAYMENT items whose new status is approved (and was not approved before).
 *
 * The payment is re-read from the table (consistent read) instead of
 * unmarshalling the stream image. Idempotency comes from the INV# item being
 * created with a condition, so stream retries never emit twice.
 */
import { DynamoDBBatchResponse, DynamoDBStreamEvent } from "aws-lambda";
import { GetCommand } from "@aws-sdk/lib-dynamodb";
import { getDocumentClient, requireTableName } from "../../utils/dynamo/client";
import { asappConfig } from "../../utils/invoices/asapp";
import { invoicePayment } from "../../utils/invoices/service";
import { PaymentItem } from "../../utils/payments/types";

export const handler = async (event: DynamoDBStreamEvent): Promise<DynamoDBBatchResponse> => {
  const config = asappConfig();
  const doc = getDocumentClient();
  const tableName = requireTableName();
  const batchItemFailures: DynamoDBBatchResponse["batchItemFailures"] = [];

  for (const record of event.Records) {
    const pk = record.dynamodb?.Keys?.PK?.S;
    const sk = record.dynamodb?.Keys?.SK?.S;
    if (!pk || !sk) continue;
    try {
      const result = await doc.send(
        new GetCommand({ TableName: tableName, Key: { PK: pk, SK: sk }, ConsistentRead: true }),
      );
      const payment = result.Item as PaymentItem | undefined;
      if (!payment || payment.entityType !== "PAYMENT" || payment.status !== "approved") {
        console.warn(`[invoice-stream] Skipping ${pk} ${sk}: not an approved payment`);
        continue;
      }
      await invoicePayment(payment, { config });
    } catch (error) {
      console.error(`[invoice-stream] Failed on ${pk} ${sk}:`, error);
      if (record.dynamodb?.SequenceNumber) {
        batchItemFailures.push({ itemIdentifier: record.dynamodb.SequenceNumber });
      }
    }
  }
  return { batchItemFailures };
};
