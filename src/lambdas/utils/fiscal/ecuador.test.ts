import { isValidCedula, validateEcuadorId } from "./ecuador";

describe("Ecuador fiscal id validation", () => {
  it("accepts valid cédulas and rejects a wrong check digit", () => {
    expect(isValidCedula("1710034065")).toBe(true);
    expect(isValidCedula("0102981693")).toBe(true);
    expect(isValidCedula("1710034064")).toBe(false);
  });

  it("rejects bad province and third digit in cédulas", () => {
    expect(isValidCedula("2510034065")).toBe(false);
    expect(isValidCedula("1770034065")).toBe(false);
  });

  it("classifies a natural-person RUC", () => {
    expect(validateEcuadorId("0102981693001")).toEqual({
      ok: true,
      kind: "ruc_natural",
      value: "0102981693001",
    });
    expect(validateEcuadorId("0102981693000").ok).toBe(false);
    expect(validateEcuadorId("0102981694001").ok).toBe(false);
  });

  it("classifies private and public company RUCs", () => {
    expect(validateEcuadorId("1790016919001")).toMatchObject({ ok: true, kind: "ruc_privada" });
    expect(validateEcuadorId("1760001550001")).toMatchObject({ ok: true, kind: "ruc_publica" });
    expect(validateEcuadorId("1760001560001").ok).toBe(false);
    expect(validateEcuadorId("1790016919000").ok).toBe(false);
  });

  it("rejects non-numeric, wrong length, and unknown third digits", () => {
    expect(validateEcuadorId("PENDIENTE").ok).toBe(false);
    expect(validateEcuadorId("12345").ok).toBe(false);
    expect(validateEcuadorId("1770016919001").ok).toBe(false);
    expect(validateEcuadorId(" 1710034065 ")).toMatchObject({ ok: true, value: "1710034065" });
  });
});
