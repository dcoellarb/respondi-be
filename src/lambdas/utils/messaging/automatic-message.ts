import { GetCommand, PutCommand } from "@aws-sdk/lib-dynamodb";
import {
  LAST_INBOUND_ENTITY,
  LAST_INBOUND_SK,
  LAST_INBOUND_TTL_MS,
  lastInboundPk,
} from "../account/keys";
import { getDocumentClient, requireTableName } from "../dynamo/client";

/**
 * The WhatsApp Business app's greeting and away messages are echoed to us exactly
 * like messages the owner types, with no flag and with whatever text the owner set.
 * What gives them away is timing plus length: WhatsApp sends them the moment the
 * customer's message arrives, and they are long. A person can answer "Si" in a few
 * seconds, but not type a long message that fast. An owner message sent this many
 * seconds or less after the customer's message, and longer than
 * AUTOMATIC_MESSAGE_MIN_CHARS, counts as automatic.
 */
export const AUTOMATIC_MESSAGE_WINDOW_S = 10;
export const AUTOMATIC_MESSAGE_MIN_CHARS = 40;

/**
 * True when an owner message with `text`, sent at `ownerSentAt`, was the business
 * app answering a customer message sent at `customerSentAt` (both WhatsApp unix
 * seconds). One second of slack before, since the two clocks round separately.
 */
export function isAutomaticOwnerMessage(
  customerSentAt: number,
  ownerSentAt: number,
  text: string,
): boolean {
  const delay = ownerSentAt - customerSentAt;
  return (
    delay >= -1 &&
    delay <= AUTOMATIC_MESSAGE_WINDOW_S &&
    text.trim().length > AUTOMATIC_MESSAGE_MIN_CHARS
  );
}

/** Remembers when the customer last wrote to the business (WhatsApp unix seconds). */
export async function recordLastInbound(
  businessKey: string,
  customerKey: string,
  sentAt: number,
  now = new Date(),
): Promise<void> {
  await getDocumentClient().send(
    new PutCommand({
      TableName: requireTableName(),
      Item: {
        PK: lastInboundPk(businessKey, customerKey),
        SK: LAST_INBOUND_SK,
        entityType: LAST_INBOUND_ENTITY,
        sentAt,
        expiresAt: Math.floor((now.getTime() + LAST_INBOUND_TTL_MS) / 1000),
      },
    }),
  );
}

/** When the customer last wrote to the business, or null if not in the last hour. */
export async function getLastInboundAt(
  businessKey: string,
  customerKey: string,
): Promise<number | null> {
  const result = await getDocumentClient().send(
    new GetCommand({
      TableName: requireTableName(),
      Key: { PK: lastInboundPk(businessKey, customerKey), SK: LAST_INBOUND_SK },
      ConsistentRead: true,
    }),
  );
  const sentAt = result.Item?.sentAt;
  return typeof sentAt === "number" ? sentAt : null;
}
