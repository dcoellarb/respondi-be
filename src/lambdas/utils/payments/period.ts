import { PlanFrequency } from "../account/types";

/** Adds whole months, clamping to the last day (Jan 31 + 1 month = Feb 28/29). */
function addMonths(date: Date, months: number): Date {
  const target = new Date(date.getTime());
  const day = target.getUTCDate();
  target.setUTCDate(1);
  target.setUTCMonth(target.getUTCMonth() + months);
  const lastDay = new Date(
    Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0),
  ).getUTCDate();
  target.setUTCDate(Math.min(day, lastDay));
  return target;
}

/**
 * End of the billing period that contains `now`.
 *
 * Payphone renews a subscription on the same day every month (or year), counted
 * from when it started (`anchor`). Renewals are not recorded here, so the
 * current period ends on the first anniversary of `anchor` that is after `now`.
 */
export function currentPeriodEnd(
  anchor: Date,
  frequency: PlanFrequency,
  now: Date,
): Date {
  const step = frequency === "annual" ? 12 : 1;
  let periods = 1;
  let end = addMonths(anchor, step);
  while (end.getTime() <= now.getTime()) {
    periods += 1;
    end = addMonths(anchor, step * periods);
  }
  return end;
}

/** First day of next month (UTC): the period end when no payment is on record. */
export function startOfNextMonth(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
}
