import { PlanFrequency } from "../account/types";

export type PaymentStatus = "pending" | "approved" | "cancelled";

/**
 * Billing data copied from the profile when the payment is created, so the
 * invoice reflects who paid even if the profile is edited later.
 */
export interface PaymentCustomer {
  fiscalCountry: string;
  fiscalId: string;
  /** Business name, used as the invoice razón social. */
  name: string;
  email: string;
}

export interface PaymentItem {
  PK: string;
  SK: string;
  entityType: "PAYMENT";
  accountId: string;
  clientTransactionId: string;
  /** Amount before IVA, in US dollars (2 decimals). The invoice is built from this. */
  amount: number;
  currency: "USD";
  /** Line description on the invoice. */
  description: string;
  /** Set when the payment buys a subscription plan. */
  planName?: string;
  frequency?: PlanFrequency;
  customer: PaymentCustomer;
  status: PaymentStatus;
  /** Payphone transaction ID, set after confirm. */
  payphoneTransactionId?: number;
  /** Payphone authorization code, set after confirm. */
  authorizationCode?: string;
  /** Amount Payphone reports as charged, in cents (IVA included). Set after confirm. */
  chargedAmountCents?: number;
  createdAt: string;
  updatedAt: string;
  /** DynamoDB TTL — epoch seconds. Only set on pending payments (1 hour). */
  expiresAt?: number;
}

export interface PublicPayment {
  clientTransactionId: string;
  amount: number;
  currency: "USD";
  description: string;
  planName?: string;
  frequency?: PlanFrequency;
  status: PaymentStatus;
  payphoneTransactionId?: number;
  authorizationCode?: string;
  createdAt: string;
  updatedAt: string;
}
