import {
  classifyBusinessIntent,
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
      sources: ["products", "hours"],
      reason: "hours and price",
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
    });
  });

  it("calls structured output once and returns sources", async () => {
    const result = await classifyBusinessIntent(
      "How much is the monthly plan and what are downtown hours?",
    );

    expect(result).toEqual({
      businessRelated: true,
      sources: ["products", "addresses"],
      reason: "price and downtown hours",
    });

    const { ChatBedrockConverse } = require("@langchain/aws");
    expect(ChatBedrockConverse).toHaveBeenCalledWith({
      model: "us.amazon.nova-micro-v1:0",
      temperature: 0,
      maxTokens: 160,
    });
    expect(invoke).toHaveBeenCalledTimes(1);
  });
});
