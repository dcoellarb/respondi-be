import { captureServerEvents } from "../analytics/client";
import { SERVER_EVENTS, businessEvent } from "../analytics/events";
import type { Alert, AlertResolvedBy } from "./types";

/**
 * Exported for unit tests. `alert_resolved` with no customer data: only the
 * reasons, the channel, how it was closed and how long it stayed open.
 */
export function buildAlertResolvedEvent(
  accountId: string,
  alert: Alert,
  resolvedBy: AlertResolvedBy,
  now: Date,
) {
  const minutesOpen = Math.max(
    0,
    Math.round((now.getTime() - new Date(alert.firstAt).getTime()) / 60_000),
  );
  return businessEvent(accountId, SERVER_EVENTS.ALERT_RESOLVED, {
    alert_kind: alert.kind,
    channel: alert.channel ?? undefined,
    alert_reasons: [...alert.reasons],
    resolved_by: resolvedBy,
    minutes_open: minutesOpen,
  });
}

/** Sends `alert_resolved`. Never throws. */
export async function trackAlertResolved(
  accountId: string,
  alert: Alert,
  resolvedBy: AlertResolvedBy,
  now = new Date(),
): Promise<void> {
  try {
    await captureServerEvents([buildAlertResolvedEvent(accountId, alert, resolvedBy, now)], {
      timeoutMs: 1500,
    });
  } catch (error) {
    console.warn("[analytics] alert_resolved failed", error);
  }
}
