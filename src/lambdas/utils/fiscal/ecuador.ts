/**
 * Ecuadorian tax identification checks (cédula and RUC).
 *
 * - Cédula: 10 digits, province 01–24 or 30 (Ecuadorians registered abroad),
 *   third digit 0–5, module-10 check digit.
 * - RUC persona natural: valid cédula + establishment suffix (3 digits, not 000).
 * - RUC sociedad pública: third digit 6, module-11 check digit at position 9,
 *   establishment suffix (4 digits, not 0000).
 * - RUC sociedad privada: third digit 9, establishment suffix (3 digits, not 000).
 *   The module-11 check digit is NOT enforced: the SRI has issued private-company
 *   RUCs that do not satisfy it, and rejecting a real RUC blocks a paying customer.
 */

export type EcuadorIdKind = "cedula" | "ruc_natural" | "ruc_publica" | "ruc_privada";

export type EcuadorIdResult =
  | { ok: true; kind: EcuadorIdKind; value: string }
  | { ok: false; reason: string };

const CEDULA_COEFFICIENTS = [2, 1, 2, 1, 2, 1, 2, 1, 2];
const PUBLIC_RUC_COEFFICIENTS = [3, 2, 7, 6, 5, 4, 3, 2];

function digitsOf(value: string): number[] {
  return value.split("").map((c) => Number(c));
}

function validProvince(value: string): boolean {
  const province = Number(value.slice(0, 2));
  return (province >= 1 && province <= 24) || province === 30;
}

export function isValidCedula(value: string): boolean {
  if (!/^\d{10}$/.test(value)) return false;
  if (!validProvince(value)) return false;
  const d = digitsOf(value);
  if (d[2] >= 6) return false;
  let sum = 0;
  for (let i = 0; i < 9; i++) {
    let product = d[i] * CEDULA_COEFFICIENTS[i];
    if (product >= 10) product -= 9;
    sum += product;
  }
  const check = (10 - (sum % 10)) % 10;
  return check === d[9];
}

function isValidPublicRuc(value: string): boolean {
  const d = digitsOf(value);
  let sum = 0;
  for (let i = 0; i < 8; i++) sum += d[i] * PUBLIC_RUC_COEFFICIENTS[i];
  const remainder = sum % 11;
  const check = remainder === 0 ? 0 : 11 - remainder;
  if (check === 10) return false;
  return check === d[8] && value.slice(9) !== "0000";
}

/** Validates an Ecuadorian cédula (10 digits) or RUC (13 digits). */
export function validateEcuadorId(raw: string): EcuadorIdResult {
  const value = raw.trim();
  if (!/^\d+$/.test(value)) {
    return { ok: false, reason: "must contain only digits" };
  }
  if (value.length === 10) {
    return isValidCedula(value)
      ? { ok: true, kind: "cedula", value }
      : { ok: false, reason: "is not a valid cédula" };
  }
  if (value.length !== 13) {
    return { ok: false, reason: "must have 10 digits (cédula) or 13 digits (RUC)" };
  }
  if (!validProvince(value)) {
    return { ok: false, reason: "has an invalid province code" };
  }

  const third = Number(value[2]);
  if (third < 6) {
    if (value.slice(10) === "000" || !isValidCedula(value.slice(0, 10))) {
      return { ok: false, reason: "is not a valid RUC" };
    }
    return { ok: true, kind: "ruc_natural", value };
  }
  if (third === 6) {
    return isValidPublicRuc(value)
      ? { ok: true, kind: "ruc_publica", value }
      : { ok: false, reason: "is not a valid RUC" };
  }
  if (third === 9) {
    return value.slice(10) !== "000"
      ? { ok: true, kind: "ruc_privada", value }
      : { ok: false, reason: "is not a valid RUC" };
  }
  return { ok: false, reason: "is not a valid RUC" };
}
