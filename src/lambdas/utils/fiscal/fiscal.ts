import { validateEcuadorId } from "./ecuador";

/**
 * Countries where an account can be invoiced. Only Ecuador for now: Payphone
 * plans charge Ecuadorian IVA, so a foreign customer would be charged IVA but
 * invoiced without it. Add a country here only once its pricing is sorted out.
 */
export const SUPPORTED_FISCAL_COUNTRIES = ["EC"] as const;
export type FiscalCountry = (typeof SUPPORTED_FISCAL_COUNTRIES)[number];

/** Ecuador IVA rate (percent) in force since April 2024. */
export const ECUADOR_IVA_RATE = 15;

export function isSupportedFiscalCountry(value: string): value is FiscalCountry {
  return (SUPPORTED_FISCAL_COUNTRIES as readonly string[]).includes(value);
}

export type FiscalIdResult = { ok: true; value: string } | { ok: false; reason: string };

/**
 * Validates a tax id for the given fiscal country. Ecuador ids go through the
 * cédula/RUC algorithm; other countries (not yet supported) only get a length check.
 */
export function validateFiscalId(country: string, raw: string): FiscalIdResult {
  if (country === "EC") {
    const result = validateEcuadorId(raw);
    return result.ok ? { ok: true, value: result.value } : result;
  }
  const value = raw.trim();
  if (!value || value.length > 20) return { ok: false, reason: "must have 1 to 20 characters" };
  return { ok: true, value };
}

/** IVA rate (percent) charged to a customer whose fiscal country is `country`. */
export function ivaRateFor(country: string): number {
  return country === "EC" ? ECUADOR_IVA_RATE : 0;
}
