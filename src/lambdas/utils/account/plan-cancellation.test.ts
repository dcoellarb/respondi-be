import { DynamoDBDocumentClient, GetCommand, TransactWriteCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { createStore } from "./store";
import { accountPk, PROFILE_SK } from "./keys";

const plan = {
  name: "gold",
  subtitle: "",
  messagesCap: 1000,
  addressesCap: 5,
  servicesCap: 10,
  productsCap: 10,
  faqsCap: 10,
  price: 9.99,
  frequency: "monthly",
};

function profileItem(overrides: Record<string, unknown> = {}) {
  return {
    PK: accountPk("user-1"),
    SK: PROFILE_SK,
    entityType: "PROFILE",
    accountId: "user-1",
    email: "ada@example.com",
    businessName: "Ada Gym",
    phoneE164: "+15551234567",
    contactName: "Ada Lovelace",
    contactPhoneE164: null,
    scheduleMode: "business",
    hours: [],
    faqCount: 0,
    plan,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

function storeWith(item: Record<string, unknown>) {
  const send = jest.fn(async (command: unknown) => {
    if (command instanceof GetCommand) return { Item: item };
    return {};
  });
  const store = createStore({ send } as unknown as DynamoDBDocumentClient, "RespondiBe-test");
  return { store, send };
}

const updates = (send: jest.Mock) =>
  send.mock.calls.map((call) => call[0]).filter((c) => c instanceof UpdateCommand) as UpdateCommand[];

describe("plan cancellation", () => {
  it("keeps a cancelled plan active until its end date", async () => {
    const future = new Date(Date.now() + 86_400_000).toISOString();
    const { store, send } = storeWith(
      profileItem({ planCancelledAt: "2026-12-01T00:00:00.000Z", planEndsAt: future }),
    );
    const profile = await store.getProfile("user-1");
    expect(profile?.plan?.name).toBe("gold");
    expect(profile?.planEndsAt).toBe(future);
    expect(updates(send)).toHaveLength(0);
  });

  it("drops the plan once the paid period is over", async () => {
    const past = new Date(Date.now() - 1000).toISOString();
    const { store, send } = storeWith(
      profileItem({ planCancelledAt: "2026-11-01T00:00:00.000Z", planEndsAt: past }),
    );
    const profile = await store.getProfile("user-1");
    expect(profile?.plan).toBeNull();
    expect(profile?.planEndsAt).toBeNull();
    const [update] = updates(send);
    expect(update.input.UpdateExpression).toContain("REMOVE #plan, planCancelledAt, planEndsAt");
    expect(update.input.ConditionExpression).toBe("planEndsAt = :endsAt");
  });

  it("denies the message quota after the plan ended", async () => {
    const past = new Date(Date.now() - 1000).toISOString();
    const { store } = storeWith(profileItem({ planEndsAt: past }));
    await expect(store.checkMessageQuota("user-1")).rejects.toMatchObject({ code: "NO_PLAN" });
  });

  it("stores the end date when cancelling", async () => {
    const { store, send } = storeWith(profileItem());
    const end = await store.schedulePlanCancellation("user-1", "2027-01-17T18:24:00.000Z");
    expect(end).toBe("2027-01-17T18:24:00.000Z");
    const [update] = updates(send);
    expect(update.input.UpdateExpression).toContain("planEndsAt = :endsAt");
    expect(update.input.ConditionExpression).toContain("attribute_not_exists(planEndsAt)");
  });

  it("keeps the original end date when cancelled twice", async () => {
    const { store, send } = storeWith(profileItem({ planEndsAt: "2027-01-17T18:24:00.000Z" }));
    await expect(store.schedulePlanCancellation("user-1", "2027-02-01T00:00:00.000Z")).resolves.toBe(
      "2027-01-17T18:24:00.000Z",
    );
    expect(updates(send)).toHaveLength(0);
  });

  it("refuses to cancel without a plan", async () => {
    const { store } = storeWith(profileItem({ plan: undefined }));
    await expect(store.schedulePlanCancellation("user-1", "2027-01-01T00:00:00.000Z")).rejects.toMatchObject({
      code: "NO_ACTIVE_PLAN",
    });
  });

  it("clears a pending cancellation when a new plan is saved", async () => {
    const { store, send } = storeWith(profileItem({ planEndsAt: "2027-01-17T18:24:00.000Z" }));
    await store.saveProfile("user-1", "ada@example.com", {
      businessName: "Ada Gym",
      phone: "+15551234567",
      contactName: "Ada Lovelace",
      contactPhone: null,
      scheduleMode: "business",
      hours: [],
      plan: plan as never,
    });
    const transact = send.mock.calls
      .map((c) => c[0])
      .find((c): c is TransactWriteCommand => c instanceof TransactWriteCommand);
    expect(transact?.input.TransactItems?.[0].Update?.UpdateExpression).toContain("REMOVE whatsappBusinessInUse, planCancelledAt, planEndsAt");
  });
});
