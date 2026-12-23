import { ChatBedrockConverse } from "@langchain/aws";
import {
  classifyBusinessIntent,
  guessLanguage,
  normalizeBusinessIntent,
  resetBusinessIntentModel,
} from "./business-intent";

const invoke = jest.fn();

jest.mock("@langchain/aws", () => ({
  ChatBedrockConverse: jest.fn().mockImplementation(() => ({
    withStructuredOutput: jest.fn().mockReturnValue({ invoke }),
  })),
}));

describe("business intent", () => {
  const previous = process.env.BEDROCK_MODEL_ID;

  beforeEach(() => {
    resetBusinessIntentModel();
    process.env.BEDROCK_MODEL_ID = "us.amazon.nova-micro-v1:0";
    invoke.mockReset();
    invoke.mockResolvedValue({
      businessRelated: true,
      sources: ["products", "addresses"],
      reason: "price and downtown hours",
    });
  });

  afterAll(() => {
    if (previous === undefined) delete process.env.BEDROCK_MODEL_ID;
    else process.env.BEDROCK_MODEL_ID = previous;
  });

  it("normalizes sources: dedup, ordering, and defaults empty to faqs", () => {
    expect(
      normalizeBusinessIntent({
        businessRelated: true,
        sources: ["hours", "products", "products"],
        reason: "hours and price",
      }),
    ).toEqual({
      businessRelated: true,
      sources: ["products", "hours", "faqs"],
      reason: "hours and price",
      attention: "none",
      topic: "other",
    });

    expect(
      normalizeBusinessIntent({
        businessRelated: true,
        sources: [],
        reason: "policy",
      }),
    ).toEqual({
      businessRelated: true,
      sources: ["faqs"],
      reason: "policy",
      attention: "none",
      topic: "other",
    });

    expect(
      normalizeBusinessIntent({
        businessRelated: false,
        sources: ["products"],
        reason: "joke",
      }),
    ).toEqual({
      businessRelated: false,
      sources: [],
      reason: "joke",
      attention: "none",
      topic: "other",
    });
  });

  it("calls structured output once and returns sources", async () => {
    const result = await classifyBusinessIntent(
      "How much is the monthly plan and what are downtown hours?",
    );

    expect(result).toEqual({
      businessRelated: true,
      sources: ["products", "addresses", "faqs"],
      reason: "price and downtown hours",
      language: "en",
      attention: "none",
      topic: "other",
    });

    const { ChatBedrockConverse } = require("@langchain/aws");
    expect(ChatBedrockConverse).toHaveBeenCalledWith({
      model: "us.amazon.nova-micro-v1:0",
      temperature: 0,
      maxTokens: 260,
    });
    expect(invoke).toHaveBeenCalledTimes(1);
  });

  it("always loads FAQs with a business question", () => {
    expect(
      normalizeBusinessIntent({
        businessRelated: true,
        sources: ["products"],
        reason: "what does each plan include",
      }).sources,
    ).toEqual(["products", "faqs"]);
    expect(
      normalizeBusinessIntent({
        businessRelated: true,
        sources: ["addresses"],
        reason: "where are you",
      }).sources,
    ).toEqual(["addresses", "faqs"]);
  });

  it("passes the customer's language through, and leaves it out when missing", () => {
    expect(
      normalizeBusinessIntent({
        businessRelated: true,
        sources: ["products"],
        reason: "more info",
        language: "en",
      }).language,
    ).toBe("en");
    expect(
      normalizeBusinessIntent({
        businessRelated: false,
        sources: [],
        reason: "joke",
        language: "es",
      }),
    ).toEqual({
      businessRelated: false,
      sources: [],
      reason: "joke",
      language: "es",
      attention: "none",
      topic: "other",
    });
    expect(
      "language" in
        normalizeBusinessIntent({ businessRelated: true, sources: [], reason: "policy" }),
    ).toBe(false);
  });

  it("trusts the word count over the model for the language", () => {
    expect(
      normalizeBusinessIntent(
        { language: "es", businessRelated: true, sources: ["hours"], reason: "hours" },
        "What time do you open on Saturday?",
      ).language,
    ).toBe("en");
    expect(
      normalizeBusinessIntent(
        { language: "other", businessRelated: false, sources: [], reason: "ack" },
        "ok",
      ).language,
    ).toBe("other");
  });

  it("guesses Spanish and English from common words", () => {
    expect(guessLanguage("Hello! Can I get more info on this?")).toBe("en");
    expect(guessLanguage("Do you offer a discount for nonprofits?")).toBe("en");
    expect(guessLanguage("¿A qué hora abren mañana?")).toBe("es");
    expect(guessLanguage("Esto se conecta con la API de meta")).toBe("es");
    expect(guessLanguage("Dime las diferencias de cada plan")).toBe("es");
    expect(guessLanguage("ok")).toBeUndefined();
    expect(guessLanguage("👍")).toBeUndefined();
  });

  it("keeps the attention and topic labels, and defaults unknown ones", () => {
    expect(
      normalizeBusinessIntent({
        businessRelated: false,
        sources: [],
        reason: "asks for a person",
        attention: "wants_human",
        topic: "other",
      }),
    ).toMatchObject({ businessRelated: false, attention: "wants_human", topic: "other" });
    expect(
      normalizeBusinessIntent({
        businessRelated: true,
        sources: ["products"],
        reason: "buys",
        attention: "purchase_intent",
        topic: "payments",
      }),
    ).toMatchObject({ attention: "purchase_intent", topic: "payments" });
    expect(
      normalizeBusinessIntent({
        businessRelated: true,
        sources: [],
        reason: "x",
        attention: "bogus" as never,
        topic: "bogus" as never,
      }),
    ).toMatchObject({ attention: "none", topic: "other" });
  });

  it("forces the tool call after Nova answers in plain text", async () => {
    jest.spyOn(console, "warn").mockImplementation(() => undefined);
    const Converse = ChatBedrockConverse as unknown as jest.Mock;
    Converse.mockClear();
    invoke
      .mockRejectedValueOnce(new Error("No tool calls found in the response."))
      .mockResolvedValueOnce({ businessRelated: false, sources: [], reason: "short ack" });

    const result = await classifyBusinessIntent("ok");

    expect(result).toEqual({
      businessRelated: false,
      sources: [],
      reason: "short ack",
      attention: "none",
      topic: "other",
    });
    expect(Converse).toHaveBeenCalledTimes(2);
    expect(Converse.mock.calls[0][0].supportsToolChoiceValues).toBeUndefined();
    expect(Converse.mock.calls[1][0].supportsToolChoiceValues).toEqual(["auto", "any", "tool"]);
  });
});
