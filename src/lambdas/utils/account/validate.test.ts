import {
  applyProfilePatch,
  normalizePhone,
  parseProductWrite,
  parseProfilePatch,
  parseProfileWrite,
} from "./validate";
import { PublicProfile } from "./types";

const profile: PublicProfile = {
  accountId: "user-1",
  email: "ada@example.com",
  businessName: "Ada Gym",
  phone: "+15551234567",
  contactName: "Ada Lovelace",
  contactPhone: null,
  fiscalCountry: "EC",
  fiscalId: "1710034065",
  scheduleMode: "per_address",
  hours: [],
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  plan: null,
  messagesCount: [],
  businessSummary: null,
  scheduleRules: null,
  addressRules: null,
  productRules: null,
  faqRules: null,
  replyLanguage: "auto",
  planCancelledAt: null,
  planEndsAt: null,
};

describe("account validation", () => {
  it("normalizes a phone number to E.164", () => {
    expect(normalizePhone("+1 (555) 123-4567")).toBe("+15551234567");
    expect(normalizePhone("5551234567")).toBeNull();
  });

  it("requires business hours and rejects overlapping windows", () => {
    const missing = parseProfileWrite({
      businessName: "Ada Gym",
      fiscalCountry: "EC",
      fiscalId: "1710034065",
      phone: "+15551234567",
      contactName: "Ada Lovelace",
      scheduleMode: "business",
    });
    expect(missing.ok).toBe(false);

    const overlap = parseProfileWrite({
      businessName: "Ada Gym",
      fiscalCountry: "EC",
      fiscalId: "1710034065",
      phone: "+1 555 123 4567",
      contactName: "Ada Lovelace",
      scheduleMode: "business",
      hours: [
        { dayOfWeek: "monday", start: "09:00", end: "13:00" },
        { dayOfWeek: "monday", start: "12:00", end: "17:00" },
      ],
    });
    expect(overlap.ok).toBe(false);
    if (!overlap.ok) expect(overlap.code).toBe("OVERLAPPING_HOURS");
  });

  it("keeps touching windows and stores per-address hours on addresses", () => {
    const parsed = parseProfileWrite({
      businessName: "Ada Gym",
      fiscalCountry: "EC",
      fiscalId: "1710034065",
      phone: "+15551234567",
      contactName: "Ada Lovelace",
      scheduleMode: "business",
      hours: [
        { dayOfWeek: "monday", start: "09:00", end: "12:00" },
        { dayOfWeek: "monday", start: "12:00", end: "17:00" },
      ],
    });
    expect(parsed.ok).toBe(true);

    const onProfile = parseProfileWrite({
      businessName: "Ada Gym",
      fiscalCountry: "EC",
      fiscalId: "1710034065",
      phone: "+15551234567",
      contactName: "Ada Lovelace",
      scheduleMode: "per_address",
      hours: [{ dayOfWeek: "monday", start: "09:00", end: "17:00" }],
    });
    expect(onProfile.ok).toBe(false);
    if (!onProfile.ok) expect(onProfile.code).toBe("SCHEDULE_MODE_CONFLICT");
  });

  it("accepts productId on schedule windows including null", () => {
    const withId = parseProfileWrite({
      businessName: "Ada Gym",
      fiscalCountry: "EC",
      fiscalId: "1710034065",
      phone: "+15551234567",
      contactName: "Ada Lovelace",
      scheduleMode: "business",
      hours: [
        {
          dayOfWeek: "monday",
          start: "09:00",
          end: "17:00",
          productId: "abc12345-deadbeefcafe",
        },
        {
          dayOfWeek: "monday",
          start: "09:00",
          end: "12:00",
          productId: "other000-deadbeefcafe",
        },
        { dayOfWeek: "tuesday", start: "09:00", end: "17:00", productId: null },
      ],
    });
    expect(withId.ok).toBe(true);
    if (withId.ok) {
      expect(withId.value.hours[0].productId).toBe("abc12345-deadbeefcafe");
      // null productId is treated as "all services" and omitted from the window.
      expect(withId.value.hours[2].productId).toBeUndefined();
    }

    const emptyId = parseProfileWrite({
      businessName: "Ada Gym",
      fiscalCountry: "EC",
      fiscalId: "1710034065",
      phone: "+15551234567",
      contactName: "Ada Lovelace",
      scheduleMode: "business",
      hours: [{ dayOfWeek: "monday", start: "09:00", end: "17:00", productId: "  " }],
    });
    expect(emptyId.ok).toBe(false);
    if (!emptyId.ok) expect(emptyId.code).toBe("INVALID_HOURS");
  });

  it("rejects identity and unknown fields", () => {
    const parsed = parseProfileWrite({
      businessName: "Ada Gym",
      fiscalCountry: "EC",
      fiscalId: "1710034065",
      phone: "+15551234567",
      contactName: "Ada Lovelace",
      scheduleMode: "per_address",
      email: "other@example.com",
    });
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.code).toBe("UNKNOWN_FIELD");
  });

  it("requires hours when switching the schedule onto the business", () => {
    const missing = applyProfilePatch(profile, { scheduleMode: "business" });
    expect(missing.ok).toBe(false);

    const switched = applyProfilePatch(profile, {
      scheduleMode: "business",
      hours: [{ dayOfWeek: "tuesday", start: "10:00", end: "14:00" }],
    });
    expect(switched.ok).toBe(true);
    if (switched.ok) expect(switched.value.hours).toHaveLength(1);
  });

  it("accepts service write fields and defaults legacy product writes", () => {
    const service = parseProductWrite({
      name: "Mensual",
      description: "Acceso al gym",
      kind: "service",
      priceMinor: 5000,
      pricingRules: "Inscripción anual aparte",
      plans: [
        { name: "Mensual", priceMinor: 5000, rules: "Congelación 1 vez/año" },
        { name: "Trimestral", priceMinor: 13500, rules: null },
      ],
      currency: "USD",
      imageUrls: [],
    });
    expect(service.ok).toBe(true);
    if (service.ok) {
      expect(service.value.kind).toBe("service");
      expect(service.value.plans).toHaveLength(2);
      expect(service.value.priceRules).toBeNull();
      expect(service.value.pricingRules).toBe("Inscripción anual aparte");
    }

    const legacy = parseProductWrite({
      name: "Day pass",
      description: null,
      priceMinor: 1500,
      currency: "usd",
      imageUrls: [],
    });
    expect(legacy.ok).toBe(true);
    if (legacy.ok) {
      expect(legacy.value.kind).toBe("service");
      expect(legacy.value.plans).toEqual([]);
      expect(legacy.value.priceRules).toBeNull();
      expect(legacy.value.pricingRules).toBeNull();
      expect(legacy.value.currency).toBe("USD");
    }
  });

  it("rejects a bad kind, fractional price, non-https image, and too many plans", () => {
    const kind = parseProductWrite({
      name: "Day pass",
      kind: "bundle",
      priceMinor: 1500,
      currency: "usd",
    });
    expect(kind.ok).toBe(false);
    if (!kind.ok) expect(kind.code).toBe("INVALID_FIELD");

    const price = parseProductWrite({
      name: "Day pass",
      priceMinor: 10.5,
      currency: "usd",
    });
    expect(price.ok).toBe(false);

    const image = parseProductWrite({
      name: "Day pass",
      priceMinor: 1500,
      currency: "usd",
      imageUrls: ["http://example.com/pass.png"],
    });
    expect(image.ok).toBe(false);

    const plans = parseProductWrite({
      name: "Day pass",
      priceMinor: 1500,
      currency: "usd",
      plans: Array.from({ length: 11 }, (_, index) => ({
        name: `Plan ${index}`,
        priceMinor: 1000,
      })),
    });
    expect(plans.ok).toBe(false);
    if (!plans.ok) expect(plans.code).toBe("INVALID_FIELD");
  });
});

describe("fiscal profile fields", () => {
  const base = {
    businessName: "Ada Gym",
    phone: "+15551234567",
    contactName: "Ada Lovelace",
    scheduleMode: "per_address",
  };

  it("requires fiscalCountry and fiscalId on PUT", () => {
    const noCountry = parseProfileWrite({ ...base, fiscalId: "1710034065" });
    expect(noCountry.ok).toBe(false);
    if (!noCountry.ok) expect(noCountry.details).toEqual({ missingFields: ["fiscalCountry"] });

    const noId = parseProfileWrite({ ...base, fiscalCountry: "EC" });
    expect(noId.ok).toBe(false);
    if (!noId.ok) expect(noId.details).toEqual({ missingFields: ["fiscalId"] });
  });

  it("validates Ecuadorian ids and normalizes the country", () => {
    const ok = parseProfileWrite({ ...base, fiscalCountry: "ec", fiscalId: " 0102981693001 " });
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.value.fiscalCountry).toBe("EC");
      expect(ok.value.fiscalId).toBe("0102981693001");
    }

    const bad = parseProfileWrite({ ...base, fiscalCountry: "EC", fiscalId: "1710034064" });
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.code).toBe("INVALID_FISCAL_ID");
  });

  it("rejects countries other than Ecuador for now", () => {
    const parsed = parseProfileWrite({ ...base, fiscalCountry: "CO", fiscalId: "900123456" });
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.code).toBe("UNSUPPORTED_FISCAL_COUNTRY");
  });

  it("validates a patched id against the stored country and keeps fields when absent", () => {
    const patch = parseProfilePatch({ fiscalId: "1710034064" });
    expect(patch.ok).toBe(true);
    if (!patch.ok) return;
    const merged = applyProfilePatch(profile, patch.value);
    expect(merged.ok).toBe(false);
    if (!merged.ok) expect(merged.code).toBe("INVALID_FISCAL_ID");

    const untouched = applyProfilePatch(profile, { businessName: "New name" });
    expect(untouched.ok).toBe(true);
    if (untouched.ok) {
      expect(untouched.value.fiscalId).toBeUndefined();
      expect(untouched.value.fiscalCountry).toBeUndefined();
    }
  });

  it("refuses to patch a dummy id without a valid replacement", () => {
    const dummy = { ...profile, fiscalId: "PENDIENTE" };
    const merged = applyProfilePatch(dummy, { fiscalCountry: "EC" });
    expect(merged.ok).toBe(false);
    if (!merged.ok) expect(merged.code).toBe("INVALID_FISCAL_ID");
  });
});

describe("reply language", () => {
  const base = {
    businessName: "Ada Gym",
    fiscalCountry: "EC",
    fiscalId: "1710034065",
    phone: "+15551234567",
    contactName: "Ada Lovelace",
    scheduleMode: "per_address",
  };

  it("accepts auto, es and en on PUT and leaves it out when omitted", () => {
    for (const replyLanguage of ["auto", "es", "en"]) {
      const parsed = parseProfileWrite({ ...base, replyLanguage });
      expect(parsed.ok && parsed.value.replyLanguage).toBe(replyLanguage);
    }
    const omitted = parseProfileWrite(base);
    expect(omitted.ok && "replyLanguage" in omitted.value).toBe(false);
  });

  it("rejects other values", () => {
    for (const replyLanguage of ["fr", "ES", "", null]) {
      const parsed = parseProfileWrite({ ...base, replyLanguage });
      expect(parsed.ok).toBe(false);
      if (!parsed.ok) expect(parsed.details).toEqual({ field: "replyLanguage" });
    }
  });

  it("patches the language and keeps it when the patch omits it", () => {
    const patch = parseProfilePatch({ replyLanguage: "en" });
    expect(patch.ok && patch.value).toEqual({ replyLanguage: "en" });

    const changed = applyProfilePatch(profile, { replyLanguage: "en" });
    expect(changed.ok && changed.value.replyLanguage).toBe("en");

    const kept = applyProfilePatch({ ...profile, replyLanguage: "es" }, { businessName: "Ada" });
    expect(kept.ok && kept.value.replyLanguage).toBe("es");
  });
});
