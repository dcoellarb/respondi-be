import { backfillInputFor } from "./backfill";
import { SERVER_EVENTS } from "./events";
import { eventsFromStreamRecord } from "./stream-events";

const ACCOUNT = "sub-9";

function eventsFor(item: Record<string, unknown>) {
  const input = backfillInputFor(item);
  return input ? eventsFromStreamRecord(input) : [];
}

describe("backfillInputFor", () => {
  it("dates approved payments at their update time with stable ids", () => {
    const item = {
      PK: `ACC#${ACCOUNT}`,
      SK: "PAY#tx-9",
      entityType: "PAYMENT",
      accountId: ACCOUNT,
      clientTransactionId: "tx-9",
      amount: 49,
      currency: "USD",
      planName: "Pro",
      frequency: "annual",
      status: "approved",
      createdAt: "2026-10-01T10:00:00.000Z",
      updatedAt: "2026-10-01T10:05:00.000Z",
    };
    const events = eventsFor(item);
    expect(events.map((e) => e.event)).toEqual([SERVER_EVENTS.PAYMENT_APPROVED]);
    expect(events[0].timestamp).toBe("2026-10-01T10:05:00.000Z");
    expect(events[0].properties).toMatchObject({ revenue: 49, plan_frequency: "annual" });
    expect(eventsFor(item)[0].uuid).toBe(events[0].uuid);
  });

  it("skips pending payments", () => {
    expect(
      backfillInputFor({ PK: "ACC#x", SK: "PAY#1", entityType: "PAYMENT", status: "pending" }),
    ).toBeNull();
  });

  it("dates channel connections at connectedAt", () => {
    const events = eventsFor({
      PK: `ACC#${ACCOUNT}`,
      SK: "WHATSAPP",
      entityType: "WHATSAPP",
      accountId: ACCOUNT,
      connectedAt: "2026-11-02T08:00:00.000Z",
      updatedAt: "2026-12-01T08:00:00.000Z",
    });
    expect(events[0]).toMatchObject({
      event: SERVER_EVENTS.CHANNEL_CONNECTED,
      timestamp: "2026-11-02T08:00:00.000Z",
    });
  });

  it("creates the business and its group from a profile", () => {
    const events = eventsFor({
      PK: `ACC#${ACCOUNT}`,
      SK: "PROFILE",
      entityType: "PROFILE",
      accountId: ACCOUNT,
      phoneE164: "+593911111111",
      scheduleMode: "business",
      faqCount: 0,
      createdAt: "2026-09-15T12:00:00.000Z",
    });
    expect(events.map((e) => e.event)).toEqual([
      SERVER_EVENTS.BUSINESS_CREATED,
      SERVER_EVENTS.GROUP_IDENTIFY,
    ]);
  });

  it("ignores items that are not analytics-relevant", () => {
    expect(backfillInputFor({ PK: "PHONE#+5939", SK: "ACCOUNT", entityType: "PHONE" })).toBeNull();
    expect(backfillInputFor({ PK: "CONVERSATION#a#b", SK: "t" })).toBeNull();
  });
});
