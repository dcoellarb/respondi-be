/**
 * One-off: replay existing business history into PostHog so dashboards do not
 * start empty. Sends, with their original dates:
 *   business_created + business group properties (profiles),
 *   payment_approved / payment_declined (finished payments),
 *   channel_connected (current connections),
 *   business_content_added (products, FAQs, addresses).
 * Message history cannot be backfilled (the table keeps only this month's count).
 *
 * Only analytics-safe fields are sent (same mapper as the live stream: no names,
 * phones, emails, fiscal ids, tokens or messages). The public demo account is
 * skipped. Event ids are derived from item keys, so a re-run repeats the same ids.
 *
 * Dry run by default (prints counts). Pass --send to actually send.
 *
 * Usage:
 *   pnpm exec ts-node --transpile-only scripts/backfill-posthog.ts --env production [--send]
 */
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, ScanCommand } from "@aws-sdk/lib-dynamodb";
import {
  GetSecretValueCommand,
  SecretsManagerClient,
} from "@aws-sdk/client-secrets-manager";
import { backfillInputFor } from "../src/lambdas/utils/analytics/backfill";
import { buildBatchBody } from "../src/lambdas/utils/analytics/client";
import { parseAnalyticsSecret } from "../src/lambdas/utils/analytics/config";
import { ServerEvent } from "../src/lambdas/utils/analytics/events";
import { isDemoBusinessPhone } from "../src/lambdas/utils/analytics/exclusions";
import { eventsFromStreamRecord } from "../src/lambdas/utils/analytics/stream-events";

const ENVS = ["development", "staging", "production"] as const;
type EnvName = (typeof ENVS)[number];

const BATCH_SIZE = 100;

function parseArgs(argv: string[]) {
  const args = argv.filter((a) => a !== "--");
  let env: EnvName | undefined;
  let profile = process.env.AWS_PROFILE || "aws-milos-pet-club";
  let region = process.env.AWS_REGION || "us-east-2";
  let send = false;
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === "--env") env = args[++i] as EnvName;
    else if (arg === "--profile") profile = args[++i];
    else if (arg === "--region") region = args[++i];
    else if (arg === "--send") send = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (!env || !(ENVS as readonly string[]).includes(env)) {
    throw new Error(`--env is required (${ENVS.join(" | ")})`);
  }
  return { env, profile, region, send };
}

async function main() {
  const { env, profile, region, send } = parseArgs(process.argv.slice(2));
  process.env.AWS_PROFILE = profile;
  const tableName = `RespondiBe-${env}`;
  const doc = DynamoDBDocumentClient.from(new DynamoDBClient({ region }));

  const items: Record<string, unknown>[] = [];
  let startKey: Record<string, unknown> | undefined;
  do {
    const page = await doc.send(
      new ScanCommand({ TableName: tableName, ExclusiveStartKey: startKey }),
    );
    items.push(...(page.Items ?? []));
    startKey = page.LastEvaluatedKey;
  } while (startKey);
  const scanned = items.length;

  // The demo account is identified by its profile phone; skip all its items.
  const demoAccounts = new Set(
    items
      .filter((item) => item.entityType === "PROFILE" && isDemoBusinessPhone(item.phoneE164 as string))
      .map((item) => String(item.accountId)),
  );

  const events: ServerEvent[] = [];
  for (const item of items) {
    if (demoAccounts.has(String(item.accountId))) continue;
    const input = backfillInputFor(item);
    if (input) events.push(...eventsFromStreamRecord(input));
  }

  const counts = new Map<string, number>();
  for (const e of events) counts.set(e.event, (counts.get(e.event) ?? 0) + 1);
  console.log(`${send ? "" : "[dry-run] "}${tableName}: scanned ${scanned} items, ${events.length} events`);
  for (const [name, count] of [...counts].sort()) console.log(`  ${name}: ${count}`);
  const accounts = new Set(events.map((e) => e.distinctId));
  console.log(`  businesses: ${accounts.size} (demo accounts skipped: ${demoAccounts.size})`);

  if (!send) {
    console.log("Dry run only. Re-run with --send to send these events.");
    return;
  }

  const secrets = new SecretsManagerClient({ region });
  const secret = await secrets.send(
    new GetSecretValueCommand({ SecretId: `RespondiBeStack-${env}-posthog` }),
  );
  const config = parseAnalyticsSecret(secret.SecretString);
  if (!config) throw new Error("PostHog secret has no projectKey; set it first.");

  let sent = 0;
  for (let i = 0; i < events.length; i += BATCH_SIZE) {
    const chunk = events.slice(i, i + BATCH_SIZE);
    const response = await fetch(`${config.host}/batch/`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(buildBatchBody(config.projectKey, chunk, true)),
    });
    if (!response.ok) {
      throw new Error(`PostHog rejected batch at ${i}: HTTP ${response.status} ${await response.text()}`);
    }
    sent += chunk.length;
  }
  console.log(`Sent ${sent} events to ${config.host}`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
