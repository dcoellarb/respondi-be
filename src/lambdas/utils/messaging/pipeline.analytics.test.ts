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
  checkMessageQuota: jest.fn(),
  consumeMessageQuota: jest.fn(),
  getProfile: jest.fn(async () => ({ businessSummary: "Gym" })),
};
jest.mock("../account/store", () => ({ defaultStore: () => store }));

type Block = { ownerMessageAt: number | null } | null;
const getReplyBlock = jest.fn(async (..._args: unknown[]): Promise<Block> => null);
const putReplyBlock = jest.fn(async (..._args: unknown[]) => undefined);
const deleteOwnerReplyBlock = jest.fn(async (..._args: unknown[]) => undefined);
jest.mock("./reply-block", () => ({
  getReplyBlock: (...args: unknown[]) => getReplyBlock(...args),
  putReplyBlock: (...args: unknown[]) => putReplyBlock(...args),
  deleteOwnerReplyBlock: (...args: unknown[]) => deleteOwnerReplyBlock(...args),
}));

const recordLastInbound = jest.fn(async (..._args: unknown[]) => undefined);
const getLastInboundAt = jest.fn(async (..._args: unknown[]): Promise<number | null> => null);
jest.mock("./automatic-message", () => ({
  ...jest.requireActual("./automatic-message"),
  recordLastInbound: (...args: unknown[]) => recordLastInbound(...args),
  getLastInboundAt: (...args: unknown[]) => getLastInboundAt(...args),
}));

const blocked: Block = { ownerMessageAt: null };

const claimInboundMessage = jest.fn(async (..._args: unknown[]) => true);
const markSentByRespondi = jest.fn(async (..._args: unknown[]) => undefined);
const wasSentByRespondi = jest.fn(async (..._args: unknown[]) => false);
jest.mock("./inbound-dedupe", () => ({
  claimInboundMessage: (...args: unknown[]) => claimInboundMessage(...args),
  markSentByRespondi: (...args: unknown[]) => markSentByRespondi(...args),
  wasSentByRespondi: (...args: unknown[]) => wasSentByRespondi(...args),
}));

const appendConversationMessages = jest.fn(async (..._args: unknown[]) => undefined);
jest.mock("./conversation", () => ({
  getConversation: jest.fn(async () => null),
  clearConversations: jest.fn(async () => 0),
  appendConversationMessages: (...args: unknown[]) => appendConversationMessages(...args),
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
  messageId: "wamid.in-1",
};

const send = jest.fn(async (): Promise<{ messageId: string | null }> => ({ messageId: "wamid.1" }));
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
    store.checkMessageQuota.mockReset().mockResolvedValue(allowedQuota);
    store.consumeMessageQuota.mockReset().mockResolvedValue(allowedQuota);
    claimInboundMessage.mockReset().mockResolvedValue(true);
    classifyBusinessIntent.mockReset().mockResolvedValue({
      businessRelated: true,
      sources: ["profile", "faqs"],
      reason: "asks opening hours",
    });
    generateReply.mockReset().mockResolvedValue({ answered: true, text: "8 a 13" });
    getReplyBlock.mockReset().mockResolvedValue(null);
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
    store.checkMessageQuota.mockResolvedValue({ ...allowedQuota, allowed: false });
    expect((await outcomeFor()).outcome).toBe("cap_reached");
  });

  it("records businesses without a plan", async () => {
    store.checkMessageQuota.mockRejectedValue(new AccountError("no plan", 403, "NO_PLAN"));
    expect((await outcomeFor()).outcome).toBe("no_plan");
  });

  it("records loop-blocked replies", async () => {
    getReplyBlock.mockResolvedValue(blocked);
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
    expect(store.checkMessageQuota).not.toHaveBeenCalled();
    expect(store.consumeMessageQuota).not.toHaveBeenCalled();
  });

  it("never records the customer's sender key or message text", async () => {
    const t = await outcomeFor();
    const serialized = JSON.stringify(t);
    expect(serialized).not.toContain("+593933333333");
    expect(serialized).not.toContain("abren");
  });
});

describe("pipeline delivery handling", () => {
  beforeEach(() => {
    tracked.length = 0;
    store.checkMessageQuota.mockReset().mockResolvedValue(allowedQuota);
    store.consumeMessageQuota.mockReset().mockResolvedValue(allowedQuota);
    claimInboundMessage.mockReset().mockResolvedValue(true);
    classifyBusinessIntent.mockReset().mockResolvedValue({
      businessRelated: true,
      sources: ["profile"],
      reason: "asks opening hours",
    });
    generateReply.mockReset().mockResolvedValue({ answered: true, text: "8 a 13" });
    getReplyBlock.mockReset().mockResolvedValue(null);
    send.mockReset().mockResolvedValue({ messageId: "wamid.1" });
    jest.spyOn(console, "log").mockImplementation(() => undefined);
    jest.spyOn(console, "warn").mockImplementation(() => undefined);
    jest.spyOn(console, "error").mockImplementation(() => undefined);
  });

  it("answers Meta with 200 when a message is not handled, so it is not redelivered", async () => {
    classifyBusinessIntent.mockResolvedValue({ businessRelated: false, sources: [], reason: "spam" });
    expect((await processInboundMessage(event(), [adapter])).statusCode).toBe(200);

    store.checkMessageQuota.mockResolvedValue({ ...allowedQuota, allowed: false });
    expect((await processInboundMessage(event(), [adapter])).statusCode).toBe(200);

    store.checkMessageQuota.mockResolvedValue(allowedQuota);
    generateReply.mockRejectedValue(new Error("bedrock down"));
    expect((await processInboundMessage(event(), [adapter])).statusCode).toBe(200);
  });

  it("keeps real status codes for the simulator", async () => {
    classifyBusinessIntent.mockResolvedValue({ businessRelated: false, sources: [], reason: "spam" });
    const res = await processInboundMessage(event({ isSimulation: true }), [adapter]);
    expect(res.statusCode).toBe(422);
  });

  it("acknowledges delivery receipts without logging a rejection", async () => {
    const noInbound = { ...adapter, extractInbound: () => null } as unknown as ChannelAdapter;
    const body = { entry: [{ changes: [{ field: "messages", value: { statuses: [{}] } }] }] };
    const res = await processInboundMessage(event(body), [noInbound]);
    expect(res.statusCode).toBe(200);
    expect(console.warn).not.toHaveBeenCalled();
  });

  it("skips a redelivered message without charging or tracking it", async () => {
    claimInboundMessage.mockResolvedValue(false);
    const res = await processInboundMessage(event(), [adapter]);
    expect(res.statusCode).toBe(200);
    expect(classifyBusinessIntent).not.toHaveBeenCalled();
    expect(store.consumeMessageQuota).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
    // No account resolved → buildMessageProcessedEvent drops it (not sent to PostHog).
    expect(tracked[0].accountId).toBeUndefined();
  });

  it("still processes the message when the dedupe lookup fails", async () => {
    claimInboundMessage.mockRejectedValue(new Error("dynamo down"));
    await processInboundMessage(event(), [adapter]);
    expect(send).toHaveBeenCalled();
  });

  it("charges the quota only after a reply is sent", async () => {
    await processInboundMessage(event(), [adapter]);
    expect(store.consumeMessageQuota).toHaveBeenCalledTimes(1);
  });

  it("does not charge off-topic, failed or unsent messages", async () => {
    classifyBusinessIntent.mockResolvedValue({ businessRelated: false, sources: [], reason: "spam" });
    await processInboundMessage(event(), [adapter]);

    classifyBusinessIntent.mockRejectedValue(new Error("No tool calls found in the response."));
    await processInboundMessage(event(), [adapter]);

    classifyBusinessIntent.mockResolvedValue({ businessRelated: true, sources: [], reason: "ok" });
    send.mockRejectedValue(new Error("graph error"));
    await processInboundMessage(event(), [adapter]);

    send.mockResolvedValue({ messageId: null });
    await processInboundMessage(event(), [adapter]);

    expect(store.consumeMessageQuota).not.toHaveBeenCalled();
  });

  it("passes the business reply language and sends the fallback in it", async () => {
    store.getProfile.mockResolvedValueOnce({ businessSummary: "Gym", replyLanguage: "en" } as never);
    generateReply.mockResolvedValue({ answered: false, reason: "missing" });
    await processInboundMessage(event(), [adapter]);
    expect(generateReply).toHaveBeenCalledWith(expect.objectContaining({ replyLanguage: "en" }));
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({ replyText: expect.stringContaining("Thanks for your message") }),
      expect.anything(), expect.anything(), expect.anything(), expect.anything(),
    );
  });

  it("keeps the Spanish fallback on auto", async () => {
    generateReply.mockResolvedValue({ answered: false, reason: "missing" });
    await processInboundMessage(event(), [adapter]);
    expect(generateReply).toHaveBeenCalledWith(expect.objectContaining({ replyLanguage: "auto" }));
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({ replyText: expect.stringContaining("Gracias por tu mensaje") }),
      expect.anything(), expect.anything(), expect.anything(), expect.anything(),
    );
  });

  it("keeps the reply successful when counting it fails", async () => {
    store.consumeMessageQuota.mockRejectedValue(new Error("dynamo down"));
    const res = await processInboundMessage(event(), [adapter]);
    expect(res.statusCode).toBe(200);
    expect(tracked[0].outcome).toBe("replied");
  });
});

describe("owner replies by hand (coexistence echoes)", () => {
  const ownerReplies = {
    businessId: "pn-1",
    businessPhoneE164: "+593911111111",
    replies: [
      { customerKey: "+593933333333", text: "Te espero a las 7", messageId: "wamid.echo1", sentAt: 1797874305 },
    ],
  };
  const withEchoes = {
    ...adapter,
    extractOwnerReplies: () => ownerReplies,
  } as unknown as ChannelAdapter;

  beforeEach(() => {
    tracked.length = 0;
    putReplyBlock.mockClear();
    deleteOwnerReplyBlock.mockClear();
    recordLastInbound.mockClear();
    getLastInboundAt.mockReset().mockResolvedValue(null);
    appendConversationMessages.mockClear();
    classifyBusinessIntent.mockClear();
    claimInboundMessage.mockReset().mockResolvedValue(true);
    wasSentByRespondi.mockReset().mockResolvedValue(false);
    markSentByRespondi.mockClear();
    send.mockReset().mockResolvedValue({ messageId: "wamid.1" });
    getReplyBlock.mockReset().mockResolvedValue(null);
    store.checkMessageQuota.mockReset().mockResolvedValue(allowedQuota);
    store.consumeMessageQuota.mockReset().mockResolvedValue(allowedQuota);
    classifyBusinessIntent.mockResolvedValue({ businessRelated: true, sources: ["faqs"], reason: "q" });
    generateReply.mockReset().mockResolvedValue({ answered: true, text: "ok" });
    jest.spyOn(console, "log").mockImplementation(() => undefined);
    jest.spyOn(console, "warn").mockImplementation(() => undefined);
    jest.spyOn(console, "error").mockImplementation(() => undefined);
  });

  it("pauses the bot for that customer and remembers the owner's text", async () => {
    const res = await processInboundMessage(event(), [withEchoes]);
    expect(res.statusCode).toBe(200);
    expect(putReplyBlock).toHaveBeenCalledWith(
      "+593911111111",
      "+593933333333",
      expect.any(Date),
      6 * 60 * 60 * 1000,
      1797874305,
    );
    expect(deleteOwnerReplyBlock).not.toHaveBeenCalled();
    expect(appendConversationMessages).toHaveBeenCalledWith(
      expect.objectContaining({
        customerPhoneE164: "+593933333333",
        messages: [{ direction: "outbound", text: "Te espero a las 7" }],
      }),
    );
    expect(classifyBusinessIntent).not.toHaveBeenCalled();
    expect(tracked[0].accountId).toBeUndefined(); // not sent as message_processed
  });

  it("does not pause for the business app's automatic reply to the customer's message", async () => {
    getLastInboundAt.mockResolvedValue(1797874304); // customer wrote 1 s earlier
    await processInboundMessage(event(), [withEchoes]);
    expect(deleteOwnerReplyBlock).toHaveBeenCalledWith("+593911111111", "+593933333333", 1797874305);
    // Still remembered as context for the bot.
    expect(appendConversationMessages).toHaveBeenCalledWith(
      expect.objectContaining({ messages: [{ direction: "outbound", text: "Te espero a las 7" }] }),
    );
  });

  it("still pauses when the owner answers after a person could have typed it", async () => {
    getLastInboundAt.mockResolvedValue(1797874305 - 60);
    await processInboundMessage(event(), [withEchoes]);
    expect(deleteOwnerReplyBlock).not.toHaveBeenCalled();
  });

  it("replies when the automatic message's pause landed before the customer's message", async () => {
    const timed = {
      ...adapter,
      extractInbound: () => ({ ...inbound, sentAt: 1797874304 }),
    } as unknown as ChannelAdapter;
    getReplyBlock.mockResolvedValue({ ownerMessageAt: 1797874305 });
    await processInboundMessage(event(), [timed]);
    expect(recordLastInbound).toHaveBeenCalledWith("+593911111111", "+593933333333", 1797874304);
    expect(deleteOwnerReplyBlock).toHaveBeenCalledWith("+593911111111", "+593933333333", 1797874305);
    expect(tracked[0].outcome).toBe("replied");
  });

  it("stays paused for a later customer message after the owner wrote", async () => {
    const timed = {
      ...adapter,
      extractInbound: () => ({ ...inbound, sentAt: 1797874305 + 30 }),
    } as unknown as ChannelAdapter;
    getReplyBlock.mockResolvedValue({ ownerMessageAt: 1797874305 });
    await processInboundMessage(event(), [timed]);
    expect(deleteOwnerReplyBlock).not.toHaveBeenCalled();
    expect(tracked[0].outcome).toBe("reply_blocked");
  });

  it("ignores echoes of messages Respondi sent itself", async () => {
    wasSentByRespondi.mockResolvedValue(true);
    await processInboundMessage(event(), [withEchoes]);
    expect(putReplyBlock).not.toHaveBeenCalled();
  });

  it("ignores a redelivered echo", async () => {
    claimInboundMessage.mockResolvedValue(false);
    await processInboundMessage(event(), [withEchoes]);
    expect(putReplyBlock).not.toHaveBeenCalled();
  });

  it("does not treat simulator requests as owner replies", async () => {
    await processInboundMessage(event({ isSimulation: true }), [withEchoes]);
    expect(putReplyBlock).not.toHaveBeenCalledWith(
      expect.anything(), expect.anything(), expect.anything(), 6 * 60 * 60 * 1000,
    );
    expect(classifyBusinessIntent).toHaveBeenCalled();
  });

  it("keeps the customer's messages in memory while the bot is paused", async () => {
    getReplyBlock.mockResolvedValue(blocked);
    await processInboundMessage(event(), [adapter]);
    expect(appendConversationMessages).toHaveBeenCalledWith(
      expect.objectContaining({ messages: [{ direction: "inbound", text: inbound.text }] }),
    );
  });

  it("records ids of replies Respondi sends", async () => {
    await processInboundMessage(event(), [adapter]);
    expect(markSentByRespondi).toHaveBeenCalledWith("whatsapp", "wamid.1");
  });
});
