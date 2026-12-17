/**
 * One-off: give existing profiles that predate the fiscal fields a placeholder
 * fiscalCountry/fiscalId, so every profile has the (now required) fields.
 *
 * The placeholder is not a valid cédula/RUC on purpose:
 * - prepare-payment refuses to start a payment for these accounts
 *   (FISCAL_DATA_REQUIRED) until a real id is saved, and
 * - the invoice service would hold any of their invoices for review.
 *
 * Only profiles without a fiscalId are touched (conditional update).
 *
 * Usage:
 *   pnpm exec ts-node --transpile-only scripts/backfill-fiscal-dummy.ts --env development [--dry-run]
 */
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, ScanCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";

const ENVS = ["development", "staging", "production"] as const;
type EnvName = (typeof ENVS)[number];

export const DUMMY_FISCAL_COUNTRY = "EC";
export const DUMMY_FISCAL_ID = "PENDIENTE";

function parseArgs(argv: string[]) {
  const args = argv.filter((a) => a !== "--");
  let env: EnvName | undefined;
  let profile = process.env.AWS_PROFILE || "aws-milos-pet-club";
  let region = process.env.AWS_REGION || "us-east-2";
  let dryRun = false;
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === "--env") env = args[++i] as EnvName;
    else if (arg === "--profile") profile = args[++i];
    else if (arg === "--region") region = args[++i];
    else if (arg === "--dry-run") dryRun = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (!env || !(ENVS as readonly string[]).includes(env)) {
    throw new Error(`--env is required (${ENVS.join(" | ")})`);
  }
  return { env, profile, region, dryRun };
}

async function main() {
  const { env, profile, region, dryRun } = parseArgs(process.argv.slice(2));
  process.env.AWS_PROFILE = profile;
  const tableName = `RespondiBe-${env}`;
  const doc = DynamoDBDocumentClient.from(new DynamoDBClient({ region }));

  console.log(`${dryRun ? "[dry-run] " : ""}Backfilling fiscal placeholders in ${tableName}`);
  let scanned = 0;
  let updated = 0;
  let startKey: Record<string, unknown> | undefined;
  do {
    const page = await doc.send(
      new ScanCommand({
        TableName: tableName,
        FilterExpression: "entityType = :profile AND attribute_not_exists(fiscalId)",
        ExpressionAttributeValues: { ":profile": "PROFILE" },
        ProjectionExpression: "PK, SK, accountId, businessName",
        ExclusiveStartKey: startKey,
      }),
    );
    for (const item of page.Items ?? []) {
      scanned += 1;
      console.log(`  ${item.accountId} (${item.businessName})`);
      if (dryRun) continue;
      try {
        await doc.send(
          new UpdateCommand({
            TableName: tableName,
            Key: { PK: item.PK, SK: item.SK },
            UpdateExpression: "SET fiscalCountry = :country, fiscalId = :id",
            ConditionExpression: "attribute_exists(PK) AND attribute_not_exists(fiscalId)",
            ExpressionAttributeValues: {
              ":country": DUMMY_FISCAL_COUNTRY,
              ":id": DUMMY_FISCAL_ID,
            },
          }),
        );
        updated += 1;
      } catch (error) {
        if ((error as { name?: string }).name === "ConditionalCheckFailedException") continue;
        throw error;
      }
    }
    startKey = page.LastEvaluatedKey;
  } while (startKey);

  console.log(
    dryRun ? `[dry-run] ${scanned} profile(s) would be updated` : `Updated ${updated} of ${scanned} profile(s)`,
  );
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
