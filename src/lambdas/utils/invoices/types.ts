import { PaymentCustomer } from "../payments/types";

/**
 * queued          — created, not yet sent (emission disabled or API key not set)
 * emitting        — POST to Asapp in flight (lock against double emission)
 * submitted       — Asapp accepted it (202); waiting for the SRI
 * authorized      — SRI authorized it; Asapp emailed the RIDE        (final)
 * rejected        — SRI did not authorize it (NoAutorizado/Devuelto) (final, needs a person)
 * annulled        — annulled in the Asapp portal                     (final)
 * requires_action — our side cannot continue safely: bad data, amount
 *                   mismatch, or a POST whose outcome is unknown     (final, needs a person)
 */
export type InvoiceStatus =
  | "queued"
  | "emitting"
  | "submitted"
  | "authorized"
  | "rejected"
  | "annulled"
  | "requires_action";

export const FINAL_INVOICE_STATUSES: readonly InvoiceStatus[] = [
  "authorized",
  "rejected",
  "annulled",
  "requires_action",
];

export interface InvoiceItem {
  PK: string;
  SK: string;
  entityType: "INVOICE";
  accountId: string;
  /** The payment this invoice bills (also its idempotency key). */
  clientTransactionId: string;
  status: InvoiceStatus;
  customer: PaymentCustomer;
  description: string;
  ivaRate: number;
  subtotalCents: number;
  ivaCents: number;
  totalCents: number;
  payphoneTransactionId: number | null;
  ambiente: string | null;
  comprobanteId: number | null;
  claveAcceso: string | null;
  numeroComprobante: string | null;
  estadoWorkflow: string | null;
  estadoGeneral: string | null;
  numeroAutorizacion: string | null;
  fechaAutorizacion: string | null;
  motivoRechazo: string | null;
  /** Our reason code when status is requires_action, or Asapp's errorCode. */
  errorCode: string | null;
  error: string | null;
  /** Number of status checks made against Asapp. */
  checks: number;
  emittingAt: string | null;
  submittedAt: string | null;
  createdAt: string;
  updatedAt: string;
}
