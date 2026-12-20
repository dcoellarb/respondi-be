import { APIGatewayProxyEvent } from "aws-lambda";
import { AccountError } from "../account/errors";
import type { MessageTracking } from "../analytics/message-events";
import { processInboundMessage } from "./pipeline";
import { ChannelAdapter, InboundMessage } from "./types";

/**
 * Checks the analytics outcome the pipeline records for each path.
 * Everything external (secrets, store, AI, conversation, send) is faked.
 */

const tracked: MessageTracking[] = [];
jest.mock("../analytics/message-events", () => ({
  trackMessageProcessed: jest.fn(async (t: MessageTracking) => {
    tracked.push(JSON.parse(JSON.stringify(t)));
  }),
}));

jest.mock("./secrets", () => ({
  getWebhookSecrets: jest.fn(async () => ({
    verifyToken: "v",
    appSecret: "REPLACE_ME",
    appId: "a",
    accessToken: "t",
  })),
}));

const store = {
  consumeMessageQuota: jest.fn(),
  getProfile: jest.fn(async () => ({ businessSummary: "Gym" })),
};
jest.mock("../account/store", () => ({ defaultStore: () => store }));

const isReplyBlocked = jest.fn(async () => false);
jest.mock("./reply-block", () => ({
  isReplyBlocked: (...args: unknown[]) => isReplyBlocked(...(args as [])),
  putReplyBlock: jest.fn(async () => undefined),
}));

jest.mock("./conversation", () => ({
  getConversation: jest.fn(async () => null),
  clearConversations: jest.fn(async () => 0),
  appendConversationMessages: jest.fn(async () => undefined),
  formatConversationForPrompt: jest.fn(() => ""),
}));

const classifyBusinessIntent = jest.fn();
jest.mock("./business-intent", () => ({
  classifyBusinessIntent: (...args: unknown[]) => classifyBusinessIntent(...args),
}));

jest.mock("./answer-context", () => ({
  loadAnswerContext: jest.fn(async () => ({})),
  summarizeAnswerContext: jest.fn(() => ({})),
}));

const generateReply = jest.fn();
jest.mock("./generate-reply", () => ({
  generateReply: (...args: unknown[]) => generateReply(...args),
}));

const inbound: InboundMessage = {
  channel: "whatsapp",
  text: "¿A qué hora abren?",
  senderId: "593933333333",
  senderKey: "+593933333333",
  businessId: "pn-1",
  businessPhoneE164: "+593911111111",
} as InboundMessage;

const send = jest.fn(async () => ({ messageId: "wamid.1" }));
const adapter = {
  channel: "whatsapp",
  matchesPayload: () => true,
  extractInbound: () => inbound,
  resolveAccount: jest.fn(async () => ({ accountId: "sub-1" })),
  buildOutbound: (_i: InboundMessage, replyText: string) => ({ channelPayload: {}, replyText }),
  send,
} as unknown as ChannelAdapter;

function event(body: Record<string, unknown> = {}): APIGatewayProxyEvent {
  return { body: JSON.stringify({ object: "whatsapp_business_account", ...body }), headers: {} } as unknown as APIGatewayProxyEvent;
}

const allowedQuota = { allowed: true, count: 1, year: 2026, month: 12, cap: 500 };

describe("pipeline analytics outcomes", () => {
  beforeEach(() => {
    tracked.length = 0;
    store.consumeMessageQuota.mockReset().mockResolvedValue(allowedQuota);
    classifyBusinessIntent.mockReset().mockResolvedValue({
      businessRelated: true,
      sources: ["profile", "faqs"],
      reason: "asks opening hours",
    });
    generateReply.mockReset().mockResolvedValue({ answered: true, text: "8 a 13" });
    isReplyBlocked.mockReset().mockResolvedValue(false);
    send.mockReset().mockResolvedValue({ messageId: "wamid.1" });
    jest.spyOn(console, "log").mockImplementation(() => undefined);
    jest.spyOn(console, "warn").mockImplementation(() => undefined);
    jest.spyOn(console, "error").mockImplementation(() => undefined);
  });

  async function outcomeFor(body?: Record<string, unknown>) {
    await processInboundMessage(event(body), [adapter]);
    expect(tracked).toHaveLength(1);
    return tracked[0];
  }

  it("records a sent reply with its sources", async () => {
    const t = await outcomeFor();
    expect(t).toMatchObject({
      accountId: "sub-1",
      channel: "whatsapp",
      outcome: "replied",
      answerSources: ["profile", "faqs"],
      replySent: true,
      isSimulation: false,
    });
  });

  it("records the fallback when the AI cannot answer", async () => {
    generateReply.mockResolvedValue({ answered: false, text: "", reason: "missing" });
    expect((await outcomeFor()).outcome).toBe("fallback_sent");
  });

  it("records off-topic messages", async () => {
    classifyBusinessIntent.mockResolvedValue({ businessRelated: false, sources: [], reason: "spam" });
    expect((await outcomeFor()).outcome).toBe("not_business_related");
  });

  it("records the monthly limit", async () => {
    store.consumeMessageQuota.mockResolvedValue({ ...allowedQuota, allowed: false });
    expect((await outcomeFor()).outcome).toBe("cap_reached");
  });

  it("records businesses without a plan", async () => {
    store.consumeMessageQuota.mockRejectedValue(new AccountError("no plan", 403, "NO_PLAN"));
    expect((await outcomeFor()).outcome).toBe("no_plan");
  });

  it("records loop-blocked replies", async () => {
    isReplyBlocked.mockResolvedValue(true);
    expect((await outcomeFor()).outcome).toBe("reply_blocked");
  });

  it("records errors with the step that failed", async () => {
    generateReply.mockRejectedValue(new Error("bedrock down"));
    let t = await outcomeFor();
    expect(t.step).toBe("generate");
    expect(t.outcome).toBeUndefined(); // reported as outcome "error", failed_step "generate"

    tracked.length = 0;
    generateReply.mockResolvedValue({ answered: true, text: "ok" });
    send.mockRejectedValue(new Error("graph error"));
    t = await outcomeFor();
    expect(t.step).toBe("send");
    expect(t.outcome).toBeUndefined();
  });

  it("flags simulator messages and skips the quota for them", async () => {
    const t = await outcomeFor({ isSimulation: true });
    expect(t).toMatchObject({ isSimulation: true, outcome: "replied" });
    expect(store.consumeMessageQuota).not.toHaveBeenCalled();
  });

  it("never records the customer's sender key or message text", async () => {
    const t = await outcomeFor();
    const serialized = JSON.stringify(t);
    expect(serialized).not.toContain("+593933333333");
    expect(serialized).not.toContain("abren");
  });
});
