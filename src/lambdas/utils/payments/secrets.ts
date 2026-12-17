import {
  GetSecretValueCommand,
  SecretsManagerClient,
} from "@aws-sdk/client-secrets-manager";

export interface PayphoneSecrets {
  /** Payphone Bearer token for API calls. */
  token: string;
  /** Payphone store ID. */
  storeId: string;
}

let secretsClient: SecretsManagerClient | undefined;
let cached: PayphoneSecrets | undefined;

export function resetPayphoneSecretsCache(): void {
  cached = undefined;
  secretsClient = undefined;
}

function client(): SecretsManagerClient {
  if (!secretsClient) secretsClient = new SecretsManagerClient({});
  return secretsClient;
}

/**
 * Loads Payphone credentials from Secrets Manager.
 * Secret name comes from PAYPHONE_SECRET_NAME env var.
 */
export async function getPayphoneSecrets(): Promise<PayphoneSecrets> {
  if (cached) return cached;

  const secretName = process.env.PAYPHONE_SECRET_NAME?.trim();
  if (!secretName) {
    throw new Error("PAYPHONE_SECRET_NAME is not configured");
  }

  const result = await client().send(
    new GetSecretValueCommand({ SecretId: secretName }),
  );
  if (!result.SecretString) {
    throw new Error("Payphone secret is empty");
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(result.SecretString);
  } catch {
    throw new Error("Payphone secret must be JSON");
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Payphone secret must be a JSON object");
  }

  const record = parsed as Record<string, unknown>;
  const token =
    typeof record.token === "string" ? record.token.trim() : "";
  const storeId =
    typeof record.storeId === "string" ? record.storeId.trim() : "";

  if (!token || token === "REPLACE_ME") {
    throw new Error("Payphone token is not configured in Secrets Manager");
  }
  if (!storeId || storeId === "REPLACE_ME") {
    throw new Error("Payphone storeId is not configured in Secrets Manager");
  }

  cached = { token, storeId };
  return cached;
}
