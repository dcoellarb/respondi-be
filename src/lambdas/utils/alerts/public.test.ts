import { buildAlertResolvedEvent } from "./analytics";
import { MESSENGER_INBOX_URL, chatUrlFor, toPublicAlert } from "./public";
import type { Alert } from "./types";

const base: Alert = {
  alertId: "id",
  kind: "chat",
  channel: "whatsapp",
  customerKey: "+593991234567",
  customerName: "María",
  reasons: ["purchase_intent"],
  topics: ["booking"],
  items: ["Plan Fortaleza"],
  status: "open",
  firstAt: "2026-12-23T10:00:00.000Z",
  lastAt: "2026-12-23T10:05:00.000Z",
  count: 2,
  resolvedAt: null,
  resolvedBy: null,
};

describe("toPublicAlert", () => {
  it("links WhatsApp chats with wa.me and shows the phone", () => {
    expect(chatUrlFor(base)).toBe("https://wa.me/593991234567");
    expect(toPublicAlert(base)).toMatchObject({ customerPhone: "+593991234567" });
  });

  it("never exposes Meta ids, and links Messenger to the inbox", () => {
    const messenger = { ...base, channel: "messenger" as const, customerKey: "psid-123" };
    expect(toPublicAlert(messenger)).toMatchObject({
      customerPhone: null,
      chatUrl: MESSENGER_INBOX_URL,
    });
    expect(JSON.stringify(toPublicAlert(messenger))).not.toContain("psid-123");
    const instagram = { ...base, channel: "instagram" as const, customerKey: "igsid-9" };
    expect(toPublicAlert(instagram).chatUrl).toBeNull();
    expect(JSON.stringify(toPublicAlert(instagram))).not.toContain("igsid-9");
  });

  it("has no chat link for account alerts", () => {
    expect(
      chatUrlFor({ ...base, kind: "account", channel: null, customerKey: null, reasons: ["no_plan"] }),
    ).toBeNull();
  });
});

describe("buildAlertResolvedEvent", () => {
  it("carries only labels and minutes, never the customer", () => {
    const event = buildAlertResolvedEvent(
      "acc-1",
      base,
      "owner_reply",
      new Date("2026-12-23T10:30:00.000Z"),
    );
    expect(event.event).toBe("alert_resolved");
    expect(event.properties).toMatchObject({
      alert_kind: "chat",
      channel: "whatsapp",
      alert_reasons: ["purchase_intent"],
      resolved_by: "owner_reply",
      minutes_open: 30,
    });
    expect(JSON.stringify(event)).not.toMatch(/María|593991234567|Fortaleza/);
  });
});
