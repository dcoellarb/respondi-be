import {
  GetCommand,
  PutCommand,
  QueryCommand,
  UpdateCommand,
} from "@aws-sdk/lib-dynamodb";
import { getDocumentClient, requireTableName } from "../dynamo/client";
import type { ChannelKind } from "../messaging/types";
import {
  AccountAlertReason,
  Alert,
  ALERT_TTL_MS,
  AlertResolvedBy,
  ChatAlertSignal,
  MAX_ALERT_ITEMS,
  MAX_ALERT_TOPICS,
} from "./types";

export const ALERT_PREFIX = "ALERT#";
export const ALERT_ENTITY = "ALERT";

const CHANNELS: readonly ChannelKind[] = ["whatsapp", "messenger", "instagram"];

function accountPk(accountId: string): string {
  return `ACC#${accountId}`;
}

/** One chat alert per customer and channel: the key makes that natural. */
export function chatAlertSk(channel: ChannelKind, customerKey: string): string {
  return `${ALERT_PREFIX}chat#${channel}#${customerKey}`;
}

/** At most one account alert per reason and day. */
export function accountAlertSk(reason: AccountAlertReason, now: Date): string {
  return `${ALERT_PREFIX}account#${reason}#${now.toISOString().slice(0, 10)}`;
}

/** URL-safe id for the API, so phone numbers never sit raw in a path. */
export function alertIdFromSk(sk: string): string {
  return Buffer.from(sk.slice(ALERT_PREFIX.length), "utf8").toString("base64url");
}

/** Null when the id is not one this module issued. */
export function skFromAlertId(alertId: string): string | null {
  if (!/^[A-Za-z0-9_-]{1,400}$/.test(alertId)) return null;
  const decoded = Buffer.from(alertId, "base64url").toString("utf8");
  if (!decoded.startsWith("chat#") && !decoded.startsWith("account#")) return null;
  return `${ALERT_PREFIX}${decoded}`;
}

/** Customer key of a chat alert id, for the conversation lookup. */
export function chatTargetFromAlertId(
  alertId: string,
): { channel: ChannelKind; customerKey: string } | null {
  const sk = skFromAlertId(alertId);
  if (!sk) return null;
  const [, kind, channel, ...rest] = sk.split("#");
  const customerKey = rest.join("#");
  if (kind !== "chat" || !CHANNELS.includes(channel as ChannelKind) || !customerKey) {
    return null;
  }
  return { channel: channel as ChannelKind, customerKey };
}

function union<T>(base: readonly T[], extra: readonly T[], max: number): T[] {
  const out = [...base];
  for (const value of extra) {
    if (!out.includes(value)) out.push(value);
  }
  return out.slice(0, max);
}

/**
 * Exported for unit tests. Folds one message's signal into the customer's
 * alert: an open alert gains the new reasons and context; a missing or
 * resolved one starts over as a fresh open alert.
 */
export function mergeChatAlert(
  existing: Alert | null,
  signal: ChatAlertSignal,
  nowIso: string,
): Alert {
  const topics = signal.topic && signal.topic !== "other" ? [signal.topic] : [];
  if (existing && existing.status === "open") {
    return {
      ...existing,
      customerName: signal.customerName ?? existing.customerName,
      reasons: union(existing.reasons, signal.reasons, 10),
      topics: union(existing.topics, topics, MAX_ALERT_TOPICS),
      items: union(existing.items, signal.items, MAX_ALERT_ITEMS),
      lastAt: nowIso,
      count: existing.count + 1,
    };
  }
  const sk = chatAlertSk(signal.channel, signal.customerKey);
  return {
    alertId: alertIdFromSk(sk),
    kind: "chat",
    channel: signal.channel,
    customerKey: signal.customerKey,
    customerName: signal.customerName ?? existing?.customerName ?? null,
    reasons: union([], signal.reasons, 10),
    topics: union([], topics, MAX_ALERT_TOPICS),
    items: union([], signal.items, MAX_ALERT_ITEMS),
    status: "open",
    firstAt: nowIso,
    lastAt: nowIso,
    count: 1,
    resolvedAt: null,
    resolvedBy: null,
  };
}

function toItem(accountId: string, sk: string, alert: Alert, now: Date) {
  return {
    PK: accountPk(accountId),
    SK: sk,
    entityType: ALERT_ENTITY,
    accountId,
    ...alert,
    expiresAt: Math.floor((now.getTime() + ALERT_TTL_MS) / 1000),
  };
}

function fromItem(item: Record<string, unknown>): Alert {
  return {
    alertId: String(item.alertId),
    kind: item.kind === "account" ? "account" : "chat",
    channel: (item.channel as ChannelKind | null) ?? null,
    customerKey: (item.customerKey as string | null) ?? null,
    customerName: (item.customerName as string | null) ?? null,
    reasons: (item.reasons as Alert["reasons"]) ?? [],
    topics: (item.topics as Alert["topics"]) ?? [],
    items: (item.items as string[]) ?? [],
    status: item.status === "resolved" ? "resolved" : "open",
    firstAt: String(item.firstAt),
    lastAt: String(item.lastAt),
    count: Number(item.count ?? 1),
    resolvedAt: (item.resolvedAt as string | null) ?? null,
    resolvedBy: (item.resolvedBy as AlertResolvedBy | null) ?? null,
  };
}

function isConditionFailure(error: unknown): boolean {
  return (
    error instanceof Error &&
    (error.name === "ConditionalCheckFailedException" ||
      error.name === "TransactionCanceledException")
  );
}

/**
 * Records one message's signal on the customer's chat alert. Returns whether
 * this opened the alert (new, or reopened after being resolved).
 */
export async function recordChatAlert(
  accountId: string,
  signal: ChatAlertSignal,
  now = new Date(),
): Promise<{ opened: boolean }> {
  const doc = getDocumentClient();
  const TableName = requireTableName();
  const sk = chatAlertSk(signal.channel, signal.customerKey);

  // Read, merge, write only if nobody wrote in between; one retry is plenty
  // for a single customer's messages.
  for (let attempt = 0; attempt < 2; attempt++) {
    const current = await doc.send(
      new GetCommand({ TableName, Key: { PK: accountPk(accountId), SK: sk } }),
    );
    const existingItem = current.Item as Record<string, unknown> | undefined;
    const expired =
      existingItem && Number(existingItem.expiresAt ?? 0) * 1000 <= now.getTime();
    const existing = existingItem && !expired ? fromItem(existingItem) : null;
    const merged = mergeChatAlert(existing, signal, now.toISOString());
    try {
      await doc.send(
        new PutCommand({
          TableName,
          Item: toItem(accountId, sk, merged, now),
          ConditionExpression: existingItem
            ? "lastAt = :previous"
            : "attribute_not_exists(PK)",
          ExpressionAttributeValues: existingItem
            ? { ":previous": existingItem.lastAt }
            : undefined,
        }),
      );
      return { opened: !existing || existing.status === "resolved" };
    } catch (error) {
      if (!isConditionFailure(error) || attempt === 1) throw error;
    }
  }
  return { opened: false };
}

/** Records an account-wide alert once per reason and day. True when new. */
export async function recordAccountAlert(
  accountId: string,
  reason: AccountAlertReason,
  now = new Date(),
): Promise<boolean> {
  const sk = accountAlertSk(reason, now);
  const nowIso = now.toISOString();
  const alert: Alert = {
    alertId: alertIdFromSk(sk),
    kind: "account",
    channel: null,
    customerKey: null,
    customerName: null,
    reasons: [reason],
    topics: [],
    items: [],
    status: "open",
    firstAt: nowIso,
    lastAt: nowIso,
    count: 1,
    resolvedAt: null,
    resolvedBy: null,
  };
  try {
    await getDocumentClient().send(
      new PutCommand({
        TableName: requireTableName(),
        Item: toItem(accountId, sk, alert, now),
        ConditionExpression: "attribute_not_exists(PK)",
      }),
    );
    return true;
  } catch (error) {
    if (isConditionFailure(error)) return false;
    throw error;
  }
}

/** Alerts still within their 7 days: open first, newest first. */
export async function listAlerts(accountId: string, now = new Date()): Promise<Alert[]> {
  const doc = getDocumentClient();
  const items: Record<string, unknown>[] = [];
  let cursor: Record<string, unknown> | undefined;
  do {
    const page = await doc.send(
      new QueryCommand({
        TableName: requireTableName(),
        KeyConditionExpression: "PK = :pk AND begins_with(SK, :prefix)",
        FilterExpression: "expiresAt > :now",
        ExpressionAttributeValues: {
          ":pk": accountPk(accountId),
          ":prefix": ALERT_PREFIX,
          ":now": Math.floor(now.getTime() / 1000),
        },
        ExclusiveStartKey: cursor,
      }),
    );
    items.push(...((page.Items ?? []) as Record<string, unknown>[]));
    cursor = page.LastEvaluatedKey as Record<string, unknown> | undefined;
  } while (cursor);

  return items.map(fromItem).sort((left, right) => {
    if (left.status !== right.status) return left.status === "open" ? -1 : 1;
    return right.lastAt.localeCompare(left.lastAt);
  });
}

/**
 * Marks an open alert as handled. Returns the alert as it was before, or
 * null when it does not exist or was already resolved.
 */
export async function resolveAlert(
  accountId: string,
  alertId: string,
  resolvedBy: AlertResolvedBy,
  now = new Date(),
): Promise<Alert | null> {
  const sk = skFromAlertId(alertId);
  if (!sk) return null;
  try {
    const result = await getDocumentClient().send(
      new UpdateCommand({
        TableName: requireTableName(),
        Key: { PK: accountPk(accountId), SK: sk },
        UpdateExpression: "SET #status = :resolved, resolvedAt = :now, resolvedBy = :by",
        ConditionExpression: "#status = :open AND expiresAt > :epoch",
        ExpressionAttributeNames: { "#status": "status" },
        ExpressionAttributeValues: {
          ":resolved": "resolved",
          ":open": "open",
          ":now": now.toISOString(),
          ":by": resolvedBy,
          ":epoch": Math.floor(now.getTime() / 1000),
        },
        ReturnValues: "ALL_OLD",
      }),
    );
    return result.Attributes ? fromItem(result.Attributes) : null;
  } catch (error) {
    if (isConditionFailure(error)) return null;
    throw error;
  }
}

/** Resolves the customer's chat alert, if open (the owner replied by hand). */
export async function resolveChatAlert(
  accountId: string,
  channel: ChannelKind,
  customerKey: string,
  resolvedBy: AlertResolvedBy,
  now = new Date(),
): Promise<Alert | null> {
  return resolveAlert(
    accountId,
    alertIdFromSk(chatAlertSk(channel, customerKey)),
    resolvedBy,
    now,
  );
}
