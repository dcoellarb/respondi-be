import { captureServerEvents } from "./client";
import { SERVER_EVENTS, ServerEvent, businessEvent } from "./events";
import { isDemoBusinessPhone } from "./exclusions";

/** How an inbound customer message ended. */
export type MessageOutcome =
  | "replied"
  | "fallback_sent"
  | "fallback_skipped"
  | "not_business_related"
  | "cap_reached"
  | "no_plan"
  | "reply_blocked"
  | "error";

/** Pipeline step, used to say where an `error` outcome happened. */
export type MessageStep =
  | "account"
  | "reply_block"
  | "conversation"
  | "quota"
  | "classify"
  | "context"
  | "generate"
  | "send";

/**
 * Filled in by the webhook pipeline as it runs. Only safe fields: never the
 * customer's sender key, the message text, or the AI's free-text reasons.
 */
export interface MessageTracking {
  accountId?: string;
  channel?: string;
  /** Business phone or page/IG id that received the message (demo filter only; not sent). */
  businessKey?: string;
  isSimulation?: boolean;
  step?: MessageStep;
  outcome?: MessageOutcome;
  answerSources?: readonly string[];
  replySent?: boolean;
  /** Classifier's attention verdict (a fixed label, never text). */
  attention?: string;
  /** Alert reasons this message added, and whether it opened the alert. */
  alertReasons?: readonly string[];
  alertOpened?: boolean;
}

/** Builds the `message_processed` event, or null when it should not be tracked. */
export function buildMessageProcessedEvent(tracking: MessageTracking): ServerEvent | null {
  // Before the account is resolved the message cannot be attributed (and is
  // mostly Meta status noise or bad requests): skip it.
  if (!tracking.accountId) return null;
  if (isDemoBusinessPhone(tracking.businessKey)) return null;

  const outcome = tracking.outcome ?? "error";
  return businessEvent(tracking.accountId, SERVER_EVENTS.MESSAGE_PROCESSED, {
    channel: tracking.channel,
    outcome,
    failed_step: outcome === "error" ? tracking.step ?? "unknown" : undefined,
    answer_sources: tracking.answerSources ? [...tracking.answerSources] : undefined,
    reply_sent: tracking.replySent,
    attention: tracking.attention,
    alert_reasons: tracking.alertReasons?.length ? [...tracking.alertReasons] : undefined,
    alert_opened: tracking.alertOpened,
    is_simulation: tracking.isSimulation === true,
  });
}

/** Sends `message_processed`. Never throws. */
export async function trackMessageProcessed(tracking: MessageTracking): Promise<void> {
  try {
    const event = buildMessageProcessedEvent(tracking);
    if (event) await captureServerEvents([event], { timeoutMs: 1500 });
  } catch (error) {
    console.warn("[analytics] message_processed failed", error);
  }
}
