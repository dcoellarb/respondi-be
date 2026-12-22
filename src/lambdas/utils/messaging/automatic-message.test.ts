import {
  AUTOMATIC_MESSAGE_MIN_CHARS,
  AUTOMATIC_MESSAGE_WINDOW_S,
  isAutomaticOwnerMessage,
} from "./automatic-message";

describe("isAutomaticOwnerMessage", () => {
  const customer = 1797874304;
  const greeting =
    "¡Hola! Gracias por escribirnos. En este momento no podemos atenderte, te responderemos pronto.";

  it("treats a long owner message right after the customer's as automatic", () => {
    expect(isAutomaticOwnerMessage(customer, customer, greeting)).toBe(true);
    expect(isAutomaticOwnerMessage(customer, customer + 1, greeting)).toBe(true);
    expect(isAutomaticOwnerMessage(customer, customer + AUTOMATIC_MESSAGE_WINDOW_S, greeting)).toBe(true);
  });

  it("treats a short fast answer as typed by a person", () => {
    expect(isAutomaticOwnerMessage(customer, customer + 5, "Si")).toBe(false);
    expect(isAutomaticOwnerMessage(customer, customer + 3, "Si, claro, ya te ayudo")).toBe(false);
    const limit = "x".repeat(AUTOMATIC_MESSAGE_MIN_CHARS);
    expect(isAutomaticOwnerMessage(customer, customer + 1, limit)).toBe(false);
    expect(isAutomaticOwnerMessage(customer, customer + 1, `${limit}x`)).toBe(true);
  });

  it("treats media (no text) as a person's reply", () => {
    expect(isAutomaticOwnerMessage(customer, customer + 1, "")).toBe(false);
  });

  it("allows one second of clock rounding before the customer's message", () => {
    expect(isAutomaticOwnerMessage(customer, customer - 1, greeting)).toBe(true);
    expect(isAutomaticOwnerMessage(customer, customer - 2, greeting)).toBe(false);
  });

  it("treats slower answers as typed by a person", () => {
    expect(isAutomaticOwnerMessage(customer, customer + AUTOMATIC_MESSAGE_WINDOW_S + 1, greeting)).toBe(false);
    expect(isAutomaticOwnerMessage(customer, customer + 45, greeting)).toBe(false);
  });
});
