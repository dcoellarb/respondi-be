import { DynamoDBRecord } from "aws-lambda";
import { captureServerEvents } from "../../utils/analytics/client";
import { isAnalyticsEnabled } from "../../utils/analytics/config";
import { ServerEvent } from "../../utils/analytics/events";
import {
  StreamRecordInput,
  eventsFromStreamRecord,
} from "../../utils/analytics/stream-events";

/** Turns a stream image into a plain item (the handler passes `unmarshall`). */
export type ImageDecoder = (image: unknown) => Record<string, unknown>;

/**
 * Analytics for the table stream. Runs in the same Lambda as the summary
 * builder (the table already has two stream consumers, the AWS-recommended
 * maximum). Never throws: an analytics problem must not fail the batch,
 * which would also retry the summary work.
 */
export async function trackStreamAnalytics(
  records: DynamoDBRecord[],
  decode: ImageDecoder,
): Promise<void> {
  if (!isAnalyticsEnabled()) return;
  try {
    const events: ServerEvent[] = [];
    for (const record of records) {
      const input = toInput(record, decode);
      if (input) events.push(...eventsFromStreamRecord(input));
    }
    if (events.length > 0) {
      await captureServerEvents(events, { timeoutMs: 3000 });
    }
  } catch (error) {
    console.warn("[account-stream] analytics failed", error);
  }
}

function toInput(record: DynamoDBRecord, decode: ImageDecoder): StreamRecordInput | null {
  const eventName = record.eventName;
  if (eventName !== "INSERT" && eventName !== "MODIFY" && eventName !== "REMOVE") {
    return null;
  }
  const image = (value: unknown) => (value ? decode(value) : undefined);

  return {
    eventName,
    eventId: record.eventID ?? `${record.dynamodb?.SequenceNumber ?? ""}`,
    approximateCreationTime: record.dynamodb?.ApproximateCreationDateTime,
    removedByTtl:
      record.userIdentity?.type === "Service" &&
      record.userIdentity?.principalId === "dynamodb.amazonaws.com",
    newItem: image(record.dynamodb?.NewImage),
    oldItem: image(record.dynamodb?.OldImage),
  };
}
