import {
  alertIdFromSk,
  chatAlertSk,
  chatTargetFromAlertId,
  mergeChatAlert,
  skFromAlertId,
} from "./store";
import type { ChatAlertSignal } from "./types";

const signal: ChatAlertSignal = {
  channel: "whatsapp",
  customerKey: "+593991234567",
  customerName: "María",
  reasons: ["purchase_intent"],
  topic: "booking",
  items: ["Plan Fortaleza"],
};

describe("alert ids", () => {
  it("round-trips a chat alert id without exposing the phone in plain text", () => {
    const sk = chatAlertSk("whatsapp", "+593991234567");
    const id = alertIdFromSk(sk);
    expect(id).not.toContain("593991234567");
    expect(skFromAlertId(id)).toBe(sk);
    expect(chatTargetFromAlertId(id)).toEqual({
      channel: "whatsapp",
      customerKey: "+593991234567",
    });
  });

  it("rejects ids it did not issue", () => {
    expect(skFromAlertId("../../etc")).toBeNull();
    expect(skFromAlertId(Buffer.from("PROFILE").toString("base64url"))).toBeNull();
    expect(chatTargetFromAlertId(alertIdFromSk("ALERT#account#no_plan#2026-12-23"))).toBeNull();
  });
});

describe("mergeChatAlert", () => {
  it("starts a fresh open alert", () => {
    expect(mergeChatAlert(null, signal, "2026-12-23T10:00:00.000Z")).toMatchObject({
      kind: "chat",
      status: "open",
      reasons: ["purchase_intent"],
      topics: ["booking"],
      items: ["Plan Fortaleza"],
      count: 1,
      firstAt: "2026-12-23T10:00:00.000Z",
    });
  });

  it("adds new reasons and context to an open alert, without duplicates", () => {
    const first = mergeChatAlert(null, signal, "2026-12-23T10:00:00.000Z");
    const merged = mergeChatAlert(
      first,
      { ...signal, customerName: null, reasons: ["no_answer", "purchase_intent"], topic: "payments", items: ["Plan Fortaleza", "Clase de prueba"] },
      "2026-12-23T10:05:00.000Z",
    );
    expect(merged).toMatchObject({
      customerName: "María",
      reasons: ["purchase_intent", "no_answer"],
      topics: ["booking", "payments"],
      items: ["Plan Fortaleza", "Clase de prueba"],
      count: 2,
      firstAt: "2026-12-23T10:00:00.000Z",
      lastAt: "2026-12-23T10:05:00.000Z",
    });
  });

  it("reopens a resolved alert from scratch", () => {
    const resolved = {
      ...mergeChatAlert(null, signal, "2026-12-20T10:00:00.000Z"),
      status: "resolved" as const,
      resolvedAt: "2026-12-20T11:00:00.000Z",
      resolvedBy: "manual" as const,
    };
    const reopened = mergeChatAlert(
      resolved,
      { ...signal, reasons: ["complaint"], topic: "other", items: [] },
      "2026-12-23T10:00:00.000Z",
    );
    expect(reopened).toMatchObject({
      status: "open",
      reasons: ["complaint"],
      topics: [],
      items: [],
      count: 1,
      resolvedAt: null,
      resolvedBy: null,
      firstAt: "2026-12-23T10:00:00.000Z",
    });
  });
});
