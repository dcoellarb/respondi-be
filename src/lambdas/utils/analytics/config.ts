import {
  GetSecretValueCommand,
  SecretsManagerClient,
} from "@aws-sdk/client-secrets-manager";

/**
 * PostHog settings for server-side analytics.
 *
 * Sending is on only when ANALYTICS_ENABLED=true (set by CDK for the production
 * stack only, matching the frontend) and the secret named by POSTHOG_SECRET_NAME
 * holds a real `projectKey`. The secret is JSON: { projectKey, host }.
 */
export interface AnalyticsConfig {
  projectKey: string;
  host: string;
}

const DEFAULT_HOST = "https://us.i.posthog.com";

/** How long a warm Lambda waits before re-reading a secret that had no key yet. */
const UNCONFIGURED_RECHECK_MS = 5 * 60 * 1000;

let secretsClient: SecretsManagerClient | undefined;
let cached: AnalyticsConfig | null | undefined;
let cachedAt = 0;

export function resetAnalyticsConfigCache(): void {
  cached = undefined;
  cachedAt = 0;
  secretsClient = undefined;
}

export function isAnalyticsEnabled(): boolean {
  return process.env.ANALYTICS_ENABLED === "true";
}

/** Parses the secret JSON; null when it is missing or still a placeholder. */
export function parseAnalyticsSecret(raw: string | undefined): AnalyticsConfig | null {
  if (!raw) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const record = parsed as Record<string, unknown>;
  const projectKey =
    typeof record.projectKey === "string" ? record.projectKey.trim() : "";
  if (!projectKey || projectKey === "REPLACE_ME") return null;
  const host =
    typeof record.host === "string" && record.host.trim()
      ? record.host.trim().replace(/\/+$/, "")
      : DEFAULT_HOST;
  return { projectKey, host };
}

/**
 * Returns the PostHog config, or null when analytics is off or unconfigured.
 * A real key is cached for the Lambda's lifetime. A placeholder is re-checked
 * every few minutes, so setting the key does not wait for Lambdas to recycle.
 * Read errors are not cached, so a transient failure does not disable sending.
 */
export async function getAnalyticsConfig(): Promise<AnalyticsConfig | null> {
  if (!isAnalyticsEnabled()) return null;
  if (cached) return cached;
  if (cached === null && Date.now() - cachedAt < UNCONFIGURED_RECHECK_MS) return null;

  const secretName = process.env.POSTHOG_SECRET_NAME?.trim();
  if (!secretName) return null;

  if (!secretsClient) secretsClient = new SecretsManagerClient({});
  try {
    const result = await secretsClient.send(
      new GetSecretValueCommand({ SecretId: secretName }),
    );
    cached = parseAnalyticsSecret(result.SecretString);
    cachedAt = Date.now();
    if (!cached) {
      console.warn("[analytics] PostHog secret has no projectKey; events are not sent");
    }
    return cached;
  } catch (error) {
    console.warn("[analytics] Failed to read PostHog secret", error);
    return null;
  }
}
