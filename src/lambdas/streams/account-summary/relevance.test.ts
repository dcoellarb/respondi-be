import {
  NON_SUMMARY_PROFILE_KEYS,
  changedKeys,
  onlyChangedWithin,
} from "./relevance";

const base = {
  PK: "ACC#a1",
  SK: "PROFILE",
  entityType: "PROFILE",
  businessName: "Gym",
  messagesCount: [{ year: 2026, month: 12, count: 4 }],
  businessSummary: "old",
  updatedAt: "2026-12-01T00:00:00.000Z",
};

describe("account-summary relevance", () => {
  it("lists changed keys with deep comparison", () => {
    const next = {
      ...base,
      messagesCount: [{ year: 2026, month: 12, count: 5 }],
      updatedAt: "2026-12-02T00:00:00.000Z",
    };
    expect(changedKeys(base, next).sort()).toEqual(["messagesCount", "updatedAt"]);
  });

  it("ignores a message-counter bump (no summary rebuild per message)", () => {
    const next = {
      ...base,
      messagesCount: [{ year: 2026, month: 12, count: 5 }],
      updatedAt: "2026-12-02T00:00:00.000Z",
    };
    expect(onlyChangedWithin(base, next, NON_SUMMARY_PROFILE_KEYS)).toBe(true);
  });

  it("ignores the summary write itself (loop guard)", () => {
    const next = { ...base, businessSummary: "new", updatedAt: "later" };
    expect(onlyChangedWithin(base, next, NON_SUMMARY_PROFILE_KEYS)).toBe(true);
  });

  it("rebuilds when business data changes, even alongside the counter", () => {
    const next = {
      ...base,
      businessName: "Gym Pro",
      messagesCount: [{ year: 2026, month: 12, count: 5 }],
    };
    expect(onlyChangedWithin(base, next, NON_SUMMARY_PROFILE_KEYS)).toBe(false);
  });

  it("treats a newly added content attribute as a change", () => {
    const next = { ...base, productRules: "Only cash" };
    expect(onlyChangedWithin(base, next, NON_SUMMARY_PROFILE_KEYS)).toBe(false);
  });
});
