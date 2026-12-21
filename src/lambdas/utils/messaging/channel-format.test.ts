import { formatForChannel } from "./channel-format";

describe("formatForChannel", () => {
  it("converts Markdown bold to WhatsApp bold", () => {
    expect(formatForChannel("**Pilates:**\n- Lunes", "whatsapp")).toBe("*Pilates:*\n- Lunes");
    expect(formatForChannel("Plan __Fortaleza__ 98 USD", "whatsapp")).toBe("Plan *Fortaleza* 98 USD");
  });

  it("keeps WhatsApp's own single-asterisk bold and list dashes", () => {
    const text = "*Horario*\n- Lunes a viernes: 06:00 - 10:00";
    expect(formatForChannel(text, "whatsapp")).toBe(text);
  });

  it("turns headings into a bold line on WhatsApp", () => {
    expect(formatForChannel("### Precios\nFuncional: 50 USD", "whatsapp")).toBe("*Precios*\nFuncional: 50 USD");
    expect(formatForChannel("## **Horarios**", "whatsapp")).toBe("*Horarios*");
  });

  it("strips formatting on Messenger and Instagram", () => {
    expect(formatForChannel("**Pilates:** 10:00\n### Precios", "messenger")).toBe("Pilates: 10:00\nPrecios");
    expect(formatForChannel("**Pilates:**", "instagram")).toBe("Pilates:");
  });

  it("flattens Markdown links", () => {
    expect(formatForChannel("Mira [el mapa](https://maps.app.goo.gl/x)", "whatsapp")).toBe(
      "Mira el mapa: https://maps.app.goo.gl/x",
    );
    expect(formatForChannel("[https://a.co](https://a.co)", "messenger")).toBe("https://a.co");
  });

  it("leaves plain text and stray asterisks alone", () => {
    expect(formatForChannel("Precio: 50 USD * mes", "whatsapp")).toBe("Precio: 50 USD * mes");
    expect(formatForChannel("Hola 👋", "instagram")).toBe("Hola 👋");
  });
});
