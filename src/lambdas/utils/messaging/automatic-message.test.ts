import { AUTOMATIC_MESSAGE_WINDOW_S, isAutomaticOwnerMessage } from "./automatic-message";

describe("isAutomaticOwnerMessage", () => {
  const customer = 1797874304;

  it("treats an owner message right after the customer's as automatic", () => {
    expect(isAutomaticOwnerMessage(customer, customer)).toBe(true);
    expect(isAutomaticOwnerMessage(customer, customer + 1)).toBe(true);
    expect(isAutomaticOwnerMessage(customer, customer + AUTOMATIC_MESSAGE_WINDOW_S)).toBe(true);
  });

  it("allows one second of clock rounding before the customer's message", () => {
    expect(isAutomaticOwnerMessage(customer, customer - 1)).toBe(true);
    expect(isAutomaticOwnerMessage(customer, customer - 2)).toBe(false);
  });

  it("treats slower answers as typed by a person", () => {
    expect(isAutomaticOwnerMessage(customer, customer + AUTOMATIC_MESSAGE_WINDOW_S + 1)).toBe(false);
    expect(isAutomaticOwnerMessage(customer, customer + 45)).toBe(false);
  });
});
