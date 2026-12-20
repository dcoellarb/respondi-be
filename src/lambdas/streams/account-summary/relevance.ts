/**
 * Pure helpers for deciding whether a stream record should rebuild the AI
 * business summary. Kept free of `@aws-sdk/util-dynamodb` so they are testable;
 * callers pass already-unmarshalled items.
 */

/**
 * PROFILE attributes that do not feed the business summary. A MODIFY that only
 * touches these must not trigger a rebuild:
 * - `businessSummary` / `updatedAt`: the summary write itself (prevents the
 *   stream → summary → write → stream loop).
 * - `messagesCount`: bumped by the webhook on every customer message; without
 *   this, each message would cost a Bedrock call to regenerate the summary.
 */
export const NON_SUMMARY_PROFILE_KEYS: ReadonlySet<string> = new Set([
  "businessSummary",
  "updatedAt",
  "messagesCount",
]);

/** Attribute names whose values differ between two items (deep compare via JSON). */
export function changedKeys(
  oldItem: Record<string, unknown>,
  newItem: Record<string, unknown>,
): string[] {
  const keys = new Set([...Object.keys(oldItem), ...Object.keys(newItem)]);
  return [...keys].filter(
    (key) => JSON.stringify(oldItem[key]) !== JSON.stringify(newItem[key]),
  );
}

/** True when every changed attribute is in `ignored` (including when nothing changed). */
export function onlyChangedWithin(
  oldItem: Record<string, unknown>,
  newItem: Record<string, unknown>,
  ignored: ReadonlySet<string>,
): boolean {
  return changedKeys(oldItem, newItem).every((key) => ignored.has(key));
}
