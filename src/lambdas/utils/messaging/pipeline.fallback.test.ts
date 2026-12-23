import { pickFallbackReply } from "./pipeline";

const FIRST_ES =
  "Gracias por tu mensaje. 😊 En este momento no tengo la información para ayudarte con eso, pero pronto te responderemos.";
const FIRST_EN =
  "Thanks for your message. 😊 I don't have that information right now, but we'll get back to you soon.";
const REPEAT_ES = "Eso tampoco lo tengo a mano, pero te responderemos pronto. 🙏";
const REPEAT_EN = "I don't have that one either, but we'll get back to you soon. 🙏";

describe("pickFallbackReply", () => {
  it("answers in the customer's language on auto, Spanish by default", () => {
    expect(
      pickFallbackReply({ replyLanguage: "auto", customerLanguage: "en", previousOutbound: [] }),
    ).toBe(FIRST_EN);
    expect(pickFallbackReply({ replyLanguage: "auto", previousOutbound: [] })).toBe(FIRST_ES);
    expect(
      pickFallbackReply({ replyLanguage: "auto", customerLanguage: "other", previousOutbound: [] }),
    ).toBe(FIRST_ES);
  });

  it("follows the business's forced language over the customer's", () => {
    expect(
      pickFallbackReply({ replyLanguage: "es", customerLanguage: "en", previousOutbound: [] }),
    ).toBe(FIRST_ES);
    expect(
      pickFallbackReply({ replyLanguage: "en", customerLanguage: "es", previousOutbound: [] }),
    ).toBe(FIRST_EN);
  });

  it("sends a shorter second fallback, then stays quiet", () => {
    expect(
      pickFallbackReply({ replyLanguage: "auto", previousOutbound: ["¡Hola!", FIRST_ES] }),
    ).toBe(REPEAT_ES);
    expect(
      pickFallbackReply({
        replyLanguage: "auto",
        customerLanguage: "en",
        previousOutbound: [FIRST_ES],
      }),
    ).toBe(REPEAT_EN);
    expect(
      pickFallbackReply({ replyLanguage: "auto", previousOutbound: [FIRST_ES, REPEAT_ES] }),
    ).toBeNull();
  });

  it("keeps replying in the simulators", () => {
    expect(
      pickFallbackReply({
        replyLanguage: "auto",
        previousOutbound: [FIRST_ES, REPEAT_ES],
        allowSilence: false,
      }),
    ).toBe(REPEAT_ES);
  });
});
