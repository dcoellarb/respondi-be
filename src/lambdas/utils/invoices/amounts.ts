import { ivaRateFor } from "../fiscal/fiscal";

export interface InvoiceAmounts {
  /** IVA rate in percent (15 for Ecuador, 0 otherwise). */
  ivaRate: number;
  subtotalCents: number;
  ivaCents: number;
  totalCents: number;
}

/**
 * Splits a pre-IVA amount (US dollars) into subtotal / IVA / total in cents.
 * IVA is rounded half-up to the cent, as the SRI does: Asapp and the SRI reject
 * the invoice ([52] ERROR EN DIFERENCIAS) when IVA is off by $0.01.
 */
export function computeInvoiceAmounts(amount: number, fiscalCountry: string): InvoiceAmounts {
  const subtotalCents = Math.round(amount * 100);
  const ivaRate = ivaRateFor(fiscalCountry);
  // Integer math: subtotalCents * rate is exact; only the final division can land on .5.
  const ivaCents = Math.floor((subtotalCents * ivaRate + 50) / 100);
  return {
    ivaRate,
    subtotalCents,
    ivaCents,
    totalCents: subtotalCents + ivaCents,
  };
}

export function centsToDollars(cents: number): number {
  return Math.round(cents) / 100;
}
