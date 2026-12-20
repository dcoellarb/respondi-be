import { getAnalyticsConfig } from "./config";
import type { ServerEvent } from "./events";

/** Keep analytics from ever holding up a customer reply or a stream batch. */
const DEFAULT_TIMEOUT_MS = 2000;

/** PostHog batch payloads are limited in size; stay well under. */
const MAX_BATCH = 100;

export interface CaptureOptions {
  timeoutMs?: number;
  /** Mark old-dated events as a backfill (PostHog historical migration). */
  historicalMigration?: boolean;
}

/** Body for PostHog's `/batch/` endpoint. Exported for tests. */
export function buildBatchBody(
  projectKey: string,
  events: ServerEvent[],
  historicalMigration = false,
): Record<string, unknown> {
  return {
    api_key: projectKey,
    ...(historicalMigration ? { historical_migration: true } : {}),
    batch: events.map((e) => ({
      event: e.event,
      distinct_id: e.distinctId,
      properties: Object.fromEntries(
        Object.entries(e.properties).filter(([, v]) => v !== undefined),
      ),
      ...(e.timestamp ? { timestamp: e.timestamp } : {}),
      ...(e.uuid ? { uuid: e.uuid } : {}),
    })),
  };
}

/**
 * Sends events to PostHog. Fail-open: never throws, logs and returns false on
 * any problem. No-op (returns false) when analytics is disabled.
 */
export async function captureServerEvents(
  events: ServerEvent[],
  options: CaptureOptions = {},
): Promise<boolean> {
  if (events.length === 0) return true;
  try {
    const config = await getAnalyticsConfig();
    if (!config) return false;

    let ok = true;
    for (let i = 0; i < events.length; i += MAX_BATCH) {
      const chunk = events.slice(i, i + MAX_BATCH);
      const controller = new AbortController();
      const timer = setTimeout(
        () => controller.abort(),
        options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
      );
      try {
        const response = await fetch(`${config.host}/batch/`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(
            buildBatchBody(config.projectKey, chunk, options.historicalMigration),
          ),
          signal: controller.signal,
        });
        if (!response.ok) {
          ok = false;
          console.warn("[analytics] PostHog batch rejected", {
            status: response.status,
            events: chunk.length,
          });
        }
      } finally {
        clearTimeout(timer);
      }
    }
    return ok;
  } catch (error) {
    console.warn("[analytics] Failed to send events", {
      events: events.length,
      error: error instanceof Error ? error.message : String(error),
    });
    return false;
  }
}
