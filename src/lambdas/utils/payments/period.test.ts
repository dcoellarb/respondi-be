import { currentPeriodEnd, startOfNextMonth } from "./period";

const d = (iso: string) => new Date(iso);

describe("currentPeriodEnd", () => {
  it("ends one month after the start during the first month", () => {
    expect(currentPeriodEnd(d("2026-12-17T18:24:00Z"), "monthly", d("2026-12-21T00:00:00Z")).toISOString())
      .toBe("2027-01-17T18:24:00.000Z");
  });

  it("rolls forward to the next renewal after several months", () => {
    expect(currentPeriodEnd(d("2026-09-10T12:00:00Z"), "monthly", d("2026-12-21T00:00:00Z")).toISOString())
      .toBe("2027-01-10T12:00:00.000Z");
  });

  it("clamps the 31st to shorter months", () => {
    expect(currentPeriodEnd(d("2027-01-31T10:00:00Z"), "monthly", d("2027-02-05T00:00:00Z")).toISOString())
      .toBe("2027-02-28T10:00:00.000Z");
    expect(currentPeriodEnd(d("2027-01-31T10:00:00Z"), "monthly", d("2027-03-01T00:00:00Z")).toISOString())
      .toBe("2027-03-31T10:00:00.000Z");
  });

  it("uses yearly periods for annual plans", () => {
    expect(currentPeriodEnd(d("2026-03-01T00:00:00Z"), "annual", d("2026-12-21T00:00:00Z")).toISOString())
      .toBe("2027-03-01T00:00:00.000Z");
    expect(currentPeriodEnd(d("2025-03-01T00:00:00Z"), "annual", d("2026-12-21T00:00:00Z")).toISOString())
      .toBe("2027-03-01T00:00:00.000Z");
  });

  it("treats the exact renewal instant as the start of a new period", () => {
    expect(currentPeriodEnd(d("2026-11-17T00:00:00Z"), "monthly", d("2026-12-17T00:00:00Z")).toISOString())
      .toBe("2027-01-17T00:00:00.000Z");
  });
});

describe("startOfNextMonth", () => {
  it("returns the first day of the following month", () => {
    expect(startOfNextMonth(d("2026-12-21T15:00:00Z")).toISOString()).toBe("2027-01-01T00:00:00.000Z");
  });
});
