import { BUSINESS_GROUP_TYPE, SERVER_EVENTS } from "./events";
import { DEMO_BUSINESS_PHONE_E164 } from "./exclusions";
import { StreamRecordInput, eventsFromStreamRecord } from "./stream-events";

const ACCOUNT = "sub-123";

const plan = (name: string, frequency = "monthly", price = 19) => ({
  name,
  frequency,
  price,
  subtitle: "x",
  messagesCap: 500,
  addressesCap: 1,
  servicesCap: 10,
  productsCap: 10,
  faqsCap: 10,
  payphonePlanId: "pp-secret-ish",
});

const profile = (extra: Record<string, unknown> = {}) => ({
  PK: `ACC#${ACCOUNT}`,
  SK: "PROFILE",
  entityType: "PROFILE",
  accountId: ACCOUNT,
  email: "owner@example.com",
  businessName: "Gym",
  phoneE164: "+593911111111",
  contactName: "Ana",
  contactPhoneE164: "+593922222222",
  fiscalId: "1710034065",
  scheduleMode: "business",
  hours: [],
  faqCount: 2,
  createdAt: "2026-12-01T10:00:00.000Z",
  updatedAt: "2026-12-01T10:00:00.000Z",
  ...extra,
});

const payment = (status: string, extra: Record<string, unknown> = {}) => ({
  PK: `ACC#${ACCOUNT}`,
  SK: "PAY#tx-1",
  entityType: "PAYMENT",
  accountId: ACCOUNT,
  clientTransactionId: "tx-1",
  amount: 19,
  currency: "USD",
  description: "Plan Pro",
  planName: "Pro",
  frequency: "monthly",
  customer: { fiscalId: "1710034065", name: "Ana", email: "a@x.com", fiscalCountry: "EC" },
  status,
  ...extra,
});

function run(input: Partial<StreamRecordInput>) {
  return eventsFromStreamRecord({
    eventName: "MODIFY",
    eventId: "evt-1",
    approximateCreationTime: 1_766_000_000,
    ...input,
  } as StreamRecordInput);
}

const names = (events: ReturnType<typeof run>) => events.map((e) => e.event);

/** Every value sent, flattened, to check nothing sensitive leaks. */
function sentValues(events: ReturnType<typeof run>): string {
  return JSON.stringify(events.map((e) => e.properties));
}

describe("eventsFromStreamRecord", () => {
  describe("PROFILE", () => {
    it("emits business_created and a group update on insert", () => {
      const events = run({ eventName: "INSERT", newItem: profile() });
      expect(names(events)).toEqual([SERVER_EVENTS.BUSINESS_CREATED, SERVER_EVENTS.GROUP_IDENTIFY]);
      expect(events[0].distinctId).toBe(ACCOUNT);
      expect(events[0].properties.$groups).toEqual({ [BUSINESS_GROUP_TYPE]: ACCOUNT });
      expect(events[0].timestamp).toBe(new Date(1_766_000_000 * 1000).toISOString());
      expect(events[1].properties).toMatchObject({
        $group_type: BUSINESS_GROUP_TYPE,
        $group_key: ACCOUNT,
        $group_set: expect.objectContaining({
          subscription_status: "none",
          faq_count: 2,
          schedule_mode: "business",
        }),
      });
    });

    it("never sends names, emails, phones or fiscal ids", () => {
      const events = run({
        eventName: "INSERT",
        newItem: profile({ plan: plan("Pro") }),
      });
      const sent = sentValues(events);
      for (const secret of ["Gym", "Ana", "owner@example.com", "+5939", "1710034065", "pp-secret-ish"]) {
        expect(sent).not.toContain(secret);
      }
    });

    it("ignores message-counter and summary-only updates", () => {
      const events = run({
        oldItem: profile({ messagesCount: [{ year: 2026, month: 12, count: 1 }] }),
        newItem: profile({
          messagesCount: [{ year: 2026, month: 12, count: 2 }],
          businessSummary: "new summary",
          updatedAt: "2026-12-02T00:00:00.000Z",
        }),
      });
      expect(events).toEqual([]);
    });

    it("detects subscription start, change and end", () => {
      expect(names(run({ oldItem: profile(), newItem: profile({ plan: plan("Pro") }) }))).toEqual([
        SERVER_EVENTS.SUBSCRIPTION_STARTED,
        SERVER_EVENTS.GROUP_IDENTIFY,
      ]);

      const changed = run({
        oldItem: profile({ plan: plan("Basic", "monthly", 9) }),
        newItem: profile({ plan: plan("Pro") }),
      });
      expect(names(changed)[0]).toBe(SERVER_EVENTS.SUBSCRIPTION_CHANGED);
      expect(changed[0].properties).toMatchObject({
        plan_name: "Pro",
        previous_plan_name: "Basic",
        previous_plan_price: 9,
      });

      const ended = run({ oldItem: profile({ plan: plan("Pro") }), newItem: profile({ plan: null }) });
      expect(names(ended)[0]).toBe(SERVER_EVENTS.SUBSCRIPTION_ENDED);
      expect(ended[0].properties).toMatchObject({ previous_plan_name: "Pro" });
    });

    it("only updates the group when other business data changes", () => {
      const events = run({ oldItem: profile(), newItem: profile({ faqCount: 3 }) });
      expect(names(events)).toEqual([SERVER_EVENTS.GROUP_IDENTIFY]);
    });

    it("skips the public demo account", () => {
      const demo = profile({ phoneE164: DEMO_BUSINESS_PHONE_E164 });
      expect(run({ eventName: "INSERT", newItem: demo })).toEqual([]);
    });
  });

  describe("PAYMENT", () => {
    it("emits checkout_created when a pending payment is created", () => {
      const events = run({ eventName: "INSERT", newItem: payment("pending") });
      expect(names(events)).toEqual([SERVER_EVENTS.CHECKOUT_CREATED]);
      expect(events[0].properties).toMatchObject({ amount: 19, plan_name: "Pro", payment_id: "tx-1" });
    });

    it("emits payment_approved with revenue, without customer data", () => {
      const events = run({
        oldItem: payment("pending"),
        newItem: payment("approved", { chargedAmountCents: 2185, payphoneTransactionId: 42 }),
      });
      expect(names(events)).toEqual([SERVER_EVENTS.PAYMENT_APPROVED]);
      expect(events[0].properties).toMatchObject({
        revenue: 19,
        charged_amount: 21.85,
        payphone_transaction_id: 42,
      });
      const sent = sentValues(events);
      for (const secret of ["1710034065", "Ana", "a@x.com"]) {
        expect(sent).not.toContain(secret);
      }
    });

    it("emits payment_approved for a payment inserted already approved", () => {
      expect(names(run({ eventName: "INSERT", newItem: payment("approved") }))).toEqual([
        SERVER_EVENTS.PAYMENT_APPROVED,
      ]);
    });

    it("emits payment_declined on pending → cancelled", () => {
      expect(names(run({ oldItem: payment("pending"), newItem: payment("cancelled") }))).toEqual([
        SERVER_EVENTS.PAYMENT_DECLINED,
      ]);
    });

    it("emits checkout_expired only for TTL removal of a pending payment", () => {
      expect(
        names(run({ eventName: "REMOVE", oldItem: payment("pending"), removedByTtl: true })),
      ).toEqual([SERVER_EVENTS.CHECKOUT_EXPIRED]);
      expect(run({ eventName: "REMOVE", oldItem: payment("pending"), removedByTtl: false })).toEqual([]);
      expect(run({ eventName: "REMOVE", oldItem: payment("approved"), removedByTtl: true })).toEqual([]);
    });

    it("ignores updates that do not change the status", () => {
      expect(run({ oldItem: payment("approved"), newItem: payment("approved", { updatedAt: "x" }) })).toEqual([]);
    });
  });

  describe("channels and content", () => {
    const connection = (entityType: string) => ({
      PK: `ACC#${ACCOUNT}`,
      SK: entityType,
      entityType,
      accountId: ACCOUNT,
      accessToken: "EAAG-secret-token",
      pageAccessToken: "EAAG-secret-token",
      pageName: "Gym Page",
    });

    it.each([
      ["WHATSAPP", "whatsapp"],
      ["MESSENGER", "messenger"],
      ["INSTAGRAM", "instagram"],
    ])("tracks %s connect/disconnect without tokens", (entityType, channel) => {
      const connected = run({ eventName: "INSERT", newItem: connection(entityType) });
      expect(names(connected)).toEqual([SERVER_EVENTS.CHANNEL_CONNECTED]);
      expect(connected[0].properties.channel).toBe(channel);
      expect(sentValues(connected)).not.toContain("EAAG");
      expect(sentValues(connected)).not.toContain("Gym Page");

      expect(names(run({ eventName: "REMOVE", oldItem: connection(entityType) }))).toEqual([
        SERVER_EVENTS.CHANNEL_DISCONNECTED,
      ]);
      expect(run({ oldItem: connection(entityType), newItem: connection(entityType) })).toEqual([]);
    });

    it("tracks products, FAQs and addresses", () => {
      const product = { PK: `ACC#${ACCOUNT}`, SK: "PROD#1", entityType: "PRODUCT", accountId: ACCOUNT, kind: "product", name: "Secret" };
      const added = run({ eventName: "INSERT", newItem: product });
      expect(added[0].event).toBe(SERVER_EVENTS.BUSINESS_CONTENT_ADDED);
      expect(added[0].properties).toMatchObject({ content_type: "product", product_kind: "product" });
      expect(sentValues(added)).not.toContain("Secret");

      const faq = { PK: `ACC#${ACCOUNT}`, SK: "FAQ#1", entityType: "FAQ", accountId: ACCOUNT };
      const removed = run({ eventName: "REMOVE", oldItem: faq });
      expect(removed[0].event).toBe(SERVER_EVENTS.BUSINESS_CONTENT_REMOVED);
      expect(removed[0].properties.content_type).toBe("faq");
    });
  });

  it("ignores conversations, lookups and other entity types", () => {
    const conversation = {
      PK: `CONVERSATION#${ACCOUNT}#+593933333333`,
      SK: "2026-12-01T00:00:00.000Z",
      messages: [{ direction: "inbound", text: "hola" }],
    };
    expect(run({ eventName: "INSERT", newItem: conversation })).toEqual([]);
    for (const entityType of ["PHONE", "PAGE_LOOKUP", "IG_LOOKUP", "CONSENT", "INVOICE", "INVOICE_PENDING"]) {
      expect(
        run({ eventName: "INSERT", newItem: { PK: `ACC#${ACCOUNT}`, SK: "x", entityType, accountId: ACCOUNT } }),
      ).toEqual([]);
    }
  });

  it("gives replayed records the same event ids", () => {
    const a = run({ eventName: "INSERT", newItem: payment("pending") });
    const b = run({ eventName: "INSERT", newItem: payment("pending") });
    expect(a[0].uuid).toBeDefined();
    expect(a[0].uuid).toBe(b[0].uuid);
    const other = run({ eventName: "INSERT", eventId: "evt-2", newItem: payment("pending") });
    expect(other[0].uuid).not.toBe(a[0].uuid);
  });
});
