import {
  buildScheduleByService,
  compactContext,
  formatDaysLabel,
  formatMoney,
  generateReply,
  normalizeReplyResult,
  catalogItems,
  replyLanguageInstruction,
  stripFaqPointers,
  resetGenerateReplyModel,
} from "./generate-reply";

const invoke = jest.fn();

jest.mock("@langchain/aws", () => ({
  ChatBedrockConverse: jest.fn().mockImplementation(() => ({
    withStructuredOutput: jest.fn().mockReturnValue({ invoke }),
  })),
}));

describe("generateReply", () => {
  const previous = process.env.BEDROCK_ANSWER_MODEL_ID;

  beforeEach(() => {
    resetGenerateReplyModel();
    process.env.BEDROCK_ANSWER_MODEL_ID = "us.amazon.nova-pro-v1:0";
    invoke.mockReset();
    invoke.mockResolvedValue({
      answered: true,
      reply:
        "*Funcional*: lunes a viernes 06:00–10:00. ¿Te ayudo con algo más?",
    });
  });

  afterAll(() => {
    if (previous === undefined) delete process.env.BEDROCK_ANSWER_MODEL_ID;
    else process.env.BEDROCK_ANSWER_MODEL_ID = previous;
  });

  it("formats minor units as major currency display", () => {
    expect(formatMoney(5000, "USD")).toBe("50 USD");
    expect(formatMoney(7450, "usd")).toBe("74.50 USD");
  });

  it("collapses consecutive days into ranges", () => {
    expect(
      formatDaysLabel(["monday", "tuesday", "wednesday", "thursday"]),
    ).toBe("monday–thursday");
    expect(formatDaysLabel(["monday", "friday"])).toBe("monday, friday");
    expect(formatDaysLabel(["friday"])).toBe("friday");
  });

  it("groups by service, merges shared hours, and collapses days", () => {
    const names = new Map([
      ["prod-func", "Funcional"],
      ["prod-pil", "Pilates"],
    ]);
    const summary = buildScheduleByService(
      [
        { dayOfWeek: "monday", start: "06:00", end: "10:00", productId: "prod-func" },
        { dayOfWeek: "tuesday", start: "06:00", end: "10:00", productId: "prod-func" },
        { dayOfWeek: "wednesday", start: "06:00", end: "10:00", productId: "prod-func" },
        { dayOfWeek: "thursday", start: "06:00", end: "10:00", productId: "prod-func" },
        { dayOfWeek: "friday", start: "06:00", end: "10:00", productId: "prod-func" },
        { dayOfWeek: "monday", start: "10:00", end: "11:00", productId: "prod-pil" },
        { dayOfWeek: "tuesday", start: "10:00", end: "11:00", productId: "prod-pil" },
        { dayOfWeek: "wednesday", start: "10:00", end: "11:00", productId: "prod-pil" },
        { dayOfWeek: "thursday", start: "10:00", end: "11:00", productId: "prod-pil" },
        { dayOfWeek: "friday", start: "10:00", end: "11:00", productId: "prod-pil" },
        { dayOfWeek: "monday", start: "16:00", end: "17:00", productId: "prod-pil" },
        { dayOfWeek: "tuesday", start: "16:00", end: "17:00", productId: "prod-pil" },
        { dayOfWeek: "wednesday", start: "16:00", end: "17:00", productId: "prod-pil" },
        { dayOfWeek: "thursday", start: "16:00", end: "17:00", productId: "prod-pil" },
        { dayOfWeek: "monday", start: "17:00", end: "20:00" },
        { dayOfWeek: "tuesday", start: "17:00", end: "20:00" },
        { dayOfWeek: "wednesday", start: "17:00", end: "20:00" },
        { dayOfWeek: "thursday", start: "17:00", end: "20:00" },
      ],
      names,
    );

    expect(summary).toEqual([
      {
        serviceKey: "prod-func",
        serviceLabel: "Funcional",
        slots: [
          {
            days: ["monday", "tuesday", "wednesday", "thursday", "friday"],
            daysLabel: "monday–friday",
            start: "06:00",
            end: "10:00",
          },
          {
            days: ["monday", "tuesday", "wednesday", "thursday"],
            daysLabel: "monday–thursday",
            start: "17:00",
            end: "20:00",
          },
        ],
      },
      {
        serviceKey: "prod-pil",
        serviceLabel: "Pilates",
        slots: [
          {
            days: ["monday", "tuesday", "wednesday", "thursday", "friday"],
            daysLabel: "monday–friday",
            start: "10:00",
            end: "11:00",
          },
          {
            days: ["monday", "tuesday", "wednesday", "thursday"],
            daysLabel: "monday–thursday",
            start: "16:00",
            end: "17:00",
          },
          {
            days: ["monday", "tuesday", "wednesday", "thursday"],
            daysLabel: "monday–thursday",
            start: "17:00",
            end: "20:00",
          },
        ],
      },
    ]);
  });

  it("keeps shared-only schedules when no product-linked windows exist", () => {
    expect(
      buildScheduleByService(
        [
          { dayOfWeek: "monday", start: "09:00", end: "17:00" },
          { dayOfWeek: "friday", start: "09:00", end: "17:00" },
        ],
        new Map(),
      ),
    ).toEqual([
      {
        serviceKey: "all_services",
        serviceLabel: "all_services",
        slots: [
          {
            days: ["monday", "friday"],
            daysLabel: "monday, friday",
            start: "09:00",
            end: "17:00",
          },
        ],
      },
    ]);
  });

  it("puts scheduleByService on the profile only when hours are requested", () => {
    const context = {
      accountId: "user-1",
      profile: {
        accountId: "user-1",
        email: "ada@example.com",
        businessName: "Ada Gym",
        phone: "+15551234567",

        contactName: "Ada",
        contactPhone: null,
        fiscalCountry: "EC",
        fiscalId: "1710034065",
        scheduleMode: "business" as const,
        hours: [
          {
            dayOfWeek: "friday" as const,
            start: "06:00",
            end: "10:00",
            productId: "prod-1",
          },
        ],
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
        plan: null,
        messagesCount: [],
        businessSummary: null,
        scheduleRules: null,
        addressRules: null,
        productRules: null,
        faqRules: null,
        replyLanguage: "auto" as const,
        planCancelledAt: null,
        planEndsAt: null,
      },
      products: [
        {
          id: "prod-1",
          name: "Funcional",
          description: null,
          kind: "service" as const,
          priceMinor: 5000,
          currency: "USD",
          priceRules: null,
          pricingRules: null,
          plans: [],
          imageUrls: [],
          createdAt: "2026-01-01T00:00:00.000Z",
          updatedAt: "2026-01-01T00:00:00.000Z",
        },
      ],
    };

    expect(compactContext(context, { includeSchedule: true }).profile).toEqual(
      expect.objectContaining({
        scheduleByService: [
          {
            serviceKey: "prod-1",
            serviceLabel: "Funcional",
            slots: [
              {
                days: ["friday"],
                daysLabel: "friday",
                start: "06:00",
                end: "10:00",
              },
            ],
          },
        ],
      }),
    );

    expect(
      (compactContext(context, { includeSchedule: false }).profile as Record<
        string,
        unknown
      >).scheduleByService,
    ).toBeUndefined();
  });

  it("skips product-linked windows when the product name is unknown", () => {
    expect(
      buildScheduleByService(
        [
          {
            dayOfWeek: "monday",
            start: "06:00",
            end: "10:00",
            productId: "orphan-id",
          },
          { dayOfWeek: "monday", start: "17:00", end: "20:00" },
        ],
        new Map(),
      ),
    ).toEqual([
      {
        serviceKey: "all_services",
        serviceLabel: "all_services",
        slots: [
          {
            days: ["monday"],
            daysLabel: "monday",
            start: "17:00",
            end: "20:00",
          },
        ],
      },
    ]);
  });

  it("normalizes answered and unanswered results", () => {
    expect(
      normalizeReplyResult({
        answered: true,
        reply: "Hola, estamos en Cuenca.",
      }),
    ).toEqual({ answered: true, text: "Hola, estamos en Cuenca." });

    expect(
      normalizeReplyResult({
        answered: false,
        reason: "no parking info in context",
      }),
    ).toEqual({ answered: false, reason: "no parking info in context" });
  });

  it("calls Nova Pro structured output and returns an answered reply", async () => {
    const result = await generateReply({
      customerMessage: "What are your hours?",
      sources: ["hours"],
      intentReason: "asks about hours",
      context: {
        accountId: "user-1",
        profile: {
          accountId: "user-1",
          email: "ada@example.com",
          businessName: "Ada Gym",
          phone: "+15551234567",

          contactName: "Ada",
          contactPhone: null,
          fiscalCountry: "EC",
          fiscalId: "1710034065",
          scheduleMode: "business",
          hours: [{ dayOfWeek: "monday", start: "09:00", end: "17:00" }],
          createdAt: "2026-01-01T00:00:00.000Z",
          updatedAt: "2026-01-01T00:00:00.000Z",
          plan: null,
          messagesCount: [],
          businessSummary: null,
          scheduleRules: null,
          addressRules: null,
          productRules: null,
          faqRules: null,
          replyLanguage: "auto",
          planCancelledAt: null,
          planEndsAt: null,
        },
        addresses: [],
      },
    });

    expect(result).toEqual({
      answered: true,
      text: "*Funcional*: lunes a viernes 06:00–10:00. ¿Te ayudo con algo más?",
      items: [],
    });

    const { ChatBedrockConverse } = require("@langchain/aws");
    expect(ChatBedrockConverse).toHaveBeenCalledWith({
      model: "us.amazon.nova-pro-v1:0",
      temperature: 0.15,
      maxTokens: 700,
    });
    expect(invoke).toHaveBeenCalledTimes(1);
  });
});

describe("replyLanguageInstruction", () => {
  it("follows the customer on auto and forces Spanish or English otherwise", () => {
    expect(replyLanguageInstruction("auto")).toBeNull();
    expect(replyLanguageInstruction("es")).toMatch(/entire reply in Spanish/);
    expect(replyLanguageInstruction("en")).toMatch(/entire reply in English/);
  });

  it("names the customer's language on auto, and the business setting wins", () => {
    expect(replyLanguageInstruction("auto", "en")).toMatch(/customer wrote in English/);
    expect(replyLanguageInstruction("auto", "es")).toMatch(/customer wrote in Spanish/);
    expect(replyLanguageInstruction("auto", "other")).toBeNull();
    expect(replyLanguageInstruction("es", "en")).toMatch(/entire reply in Spanish/);
  });
});

describe("stripFaqPointers", () => {
  it("drops sentences that send the customer to the FAQs", () => {
    expect(
      stripFaqPointers(
        "En CircuitFit ofrecemos funcional y Pilates. Para más detalles, consulta nuestras FAQs o pregúntanos algo específico.",
      ),
    ).toBe("En CircuitFit ofrecemos funcional y Pilates.");
    expect(
      stripFaqPointers("We offer Pilates. Check our FAQ for more! What else can I help with?"),
    ).toBe("We offer Pilates. What else can I help with?");
  });

  it("keeps replies that only mention preguntas frecuentes as a plan limit", () => {
    const text = "El plan Basic incluye 10 preguntas frecuentes.";
    expect(stripFaqPointers(text)).toBe(text);
  });
});

describe("catalogItems", () => {
  const context = {
    accountId: "a",
    products: [
      {
        id: "p1",
        name: "Respuestas automáticas",
        plans: [{ name: "Pro Mensual", priceMinor: 1999 }],
      },
      { id: "p2", name: "Clase de prueba", plans: [] },
    ],
  } as never;

  it("keeps only catalog names, spelled as the business wrote them", () => {
    expect(
      catalogItems(["pro mensual", "Clase de prueba", "Plan inventado", "PRO MENSUAL"], context),
    ).toEqual(["Pro Mensual", "Clase de prueba"]);
  });

  it("is empty without products or mentions", () => {
    expect(catalogItems(undefined, context)).toEqual([]);
    expect(catalogItems(["Pro Mensual"], { accountId: "a" } as never)).toEqual([]);
  });
});
