/**
 * The public CircuitFit demo account behind the landing-page simulator
 * (scripts/seed/demo-account.json). Its traffic is visitors trying the demo,
 * not a real business, so it is kept out of backend analytics.
 * A unit test keeps this in sync with the seed file.
 */
export const DEMO_BUSINESS_PHONE_E164 = "+593980000000";

export function isDemoBusinessPhone(phone: string | null | undefined): boolean {
  return phone === DEMO_BUSINESS_PHONE_E164;
}
