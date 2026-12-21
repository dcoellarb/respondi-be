export const DAYS_OF_WEEK = [
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
  "sunday",
] as const;

export type DayOfWeek = (typeof DAYS_OF_WEEK)[number];
export type ScheduleMode = "business" | "per_address";
export type PlanFrequency = "monthly" | "annual";

/** A cap value: a non-negative integer limit, or "unlimited". */
export type CapValue = number | "unlimited";

/** Subscription plan attached to an account. */
export interface AccountPlan {
  name: string;
  subtitle: string;
  messagesCap: CapValue;
  addressesCap: CapValue;
  servicesCap: CapValue;
  productsCap: CapValue;
  faqsCap: CapValue;
  price: number;
  frequency: PlanFrequency;
  /** Payphone subscription plan ID (set when Payphone billing is configured). */
  payphonePlanId?: string;
}

export interface MessageCount {
  year: number;
  month: number;
  count: number;
}

export interface ScheduleWindow {
  dayOfWeek: DayOfWeek;
  start: string;
  end: string;
  /** Null/omitted = applies to all services. Non-null = linked to that product/service id. */
  productId?: string | null;
}

/**
 * Language of the bot's replies. "auto" (default) answers in the customer's
 * language; "es" / "en" always answer in that language.
 */
export type ReplyLanguage = "auto" | "es" | "en";
export const REPLY_LANGUAGES: readonly ReplyLanguage[] = ["auto", "es", "en"];

export interface PublicProfile {
  accountId: string;
  email: string;
  businessName: string;
  phone: string;
  contactName: string;
  contactPhone: string | null;
  /** ISO 3166-1 alpha-2 country where the business is taxed (only "EC" today). */
  fiscalCountry: string | null;
  /** Tax id (cédula or RUC for Ecuador) used on electronic invoices. */
  fiscalId: string | null;
  scheduleMode: ScheduleMode;
  hours: ScheduleWindow[];
  createdAt: string;
  updatedAt: string;
  plan: AccountPlan | null;
  /** When the owner cancelled. The plan stays active until `planEndsAt`. */
  planCancelledAt: string | null;
  /** End of the paid period of a cancelled plan; null while it renews. */
  planEndsAt: string | null;
  messagesCount: MessageCount[];
  /** AI-generated summary of what the business does, used by the intent classifier. */
  businessSummary: string | null;
  /** Free-text rules / context about how schedules are set up. */
  scheduleRules: string | null;
  /** Free-text rules / context about addresses / locations. */
  addressRules: string | null;
  /** Free-text rules / context about products & services. */
  productRules: string | null;
  /** Free-text rules / context about FAQs. */
  faqRules: string | null;
  replyLanguage: ReplyLanguage;
}

export interface ProfileWrite {
  businessName: string;
  phone: string;
  contactName: string;
  contactPhone: string | null;
  /**
   * Required by PUT /account. Optional here so internal writers (payments,
   * WhatsApp connect) can omit them: omitted = keep the stored value.
   */
  fiscalCountry?: string;
  fiscalId?: string;
  scheduleMode: ScheduleMode;
  hours: ScheduleWindow[];
  plan?: AccountPlan | null;
  scheduleRules?: string | null;
  addressRules?: string | null;
  productRules?: string | null;
  faqRules?: string | null;
  /** Omitted = keep the stored value ("auto" for new accounts). */
  replyLanguage?: ReplyLanguage;
}

export interface ProfilePatch {
  businessName?: string;
  phone?: string;
  contactName?: string;
  contactPhone?: string | null;
  fiscalCountry?: string;
  fiscalId?: string;
  scheduleMode?: ScheduleMode;
  hours?: ScheduleWindow[];
  plan?: AccountPlan | null;
  scheduleRules?: string | null;
  addressRules?: string | null;
  productRules?: string | null;
  faqRules?: string | null;
  replyLanguage?: ReplyLanguage;
}

export interface PublicAddress {
  id: string;
  label: string | null;
  line1: string;
  line2: string | null;
  city: string;
  region: string | null;
  postalCode: string | null;
  country: string;
  hours: ScheduleWindow[];
  createdAt: string;
  updatedAt: string;
}

export interface AddressWrite {
  label: string | null;
  line1: string;
  line2: string | null;
  city: string;
  region: string | null;
  postalCode: string | null;
  country: string;
  hours: ScheduleWindow[];
}

export interface AddressPatch {
  label?: string | null;
  line1?: string;
  line2?: string | null;
  city?: string;
  region?: string | null;
  postalCode?: string | null;
  country?: string;
  hours?: ScheduleWindow[];
}

export type ProductKind = "product" | "service";

export interface PricePlan {
  name: string;
  priceMinor: number;
  rules: string | null;
}

export interface PublicProduct {
  id: string;
  name: string;
  description: string | null;
  kind?: ProductKind;
  priceMinor: number;
  priceRules?: string | null;
  pricingRules?: string | null;
  plans?: PricePlan[];
  currency: string;
  imageUrls: string[];
  createdAt: string;
  updatedAt: string;
}

export interface ProductWrite {
  name: string;
  description: string | null;
  kind?: ProductKind;
  priceMinor: number;
  priceRules?: string | null;
  pricingRules?: string | null;
  plans?: PricePlan[];
  currency: string;
  imageUrls: string[];
}

export interface ProductPatch {
  name?: string;
  description?: string | null;
  kind?: ProductKind;
  priceMinor?: number;
  priceRules?: string | null;
  pricingRules?: string | null;
  plans?: PricePlan[];
  currency?: string;
  imageUrls?: string[];
}

export interface PublicFaq {
  id: string;
  question: string;
  answer: string;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

export interface FaqWrite {
  question: string;
  answer: string;
  sortOrder?: number;
}

export interface FaqPatch {
  question?: string;
  answer?: string;
  sortOrder?: number;
}

export interface ProductPage {
  items: PublicProduct[];
  nextCursor: string | null;
}

export interface FieldError {
  ok: false;
  error: string;
  code: string;
  details?: Record<string, unknown>;
}

export type Parsed<T> = { ok: true; value: T } | FieldError;
