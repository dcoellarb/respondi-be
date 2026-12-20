import { readFileSync } from "fs";
import * as path from "path";
import { DEMO_BUSINESS_PHONE_E164 } from "./exclusions";
import { buildMessageProcessedEvent } from "./message-events";

describe("buildMessageProcessedEvent", () => {
  const base = {
    accountId: "sub-1",
    channel: "whatsapp",
    businessKey: "+593911111111",
    isSimulation: false,
  };

  it("skips messages that were never attributed to an account", () => {
    expect(buildMessageProcessedEvent({ channel: "whatsapp", step: "account" })).toBeNull();
  });

  it("skips the public demo account", () => {
    expect(
      buildMessageProcessedEvent({ ...base, businessKey: DEMO_BUSINESS_PHONE_E164, outcome: "replied" }),
    ).toBeNull();
  });

  it("records a reply with its sources", () => {
    const event = buildMessageProcessedEvent({
      ...base,
      outcome: "replied",
      answerSources: ["products", "faqs"],
      replySent: true,
    });
    expect(event?.event).toBe("message_processed");
    expect(event?.distinctId).toBe("sub-1");
    expect(event?.properties).toMatchObject({
      channel: "whatsapp",
      outcome: "replied",
      answer_sources: ["products", "faqs"],
      reply_sent: true,
      is_simulation: false,
      $groups: { business: "sub-1" },
    });
    expect(event?.properties.failed_step).toBeUndefined();
  });

  it("treats a missing outcome as an error at the last step reached", () => {
    const event = buildMessageProcessedEvent({ ...base, step: "generate" });
    expect(event?.properties).toMatchObject({ outcome: "error", failed_step: "generate" });
  });

  it("flags owner simulator tests", () => {
    const event = buildMessageProcessedEvent({ ...base, isSimulation: true, outcome: "replied" });
    expect(event?.properties.is_simulation).toBe(true);
  });

  it("never includes the business key", () => {
    const event = buildMessageProcessedEvent({ ...base, outcome: "cap_reached" });
    expect(JSON.stringify(event)).not.toContain("+593911111111");
  });
});

describe("demo account exclusion", () => {
  it("matches the phone in the demo seed file", () => {
    const seedPath = path.join(__dirname, "../../../../scripts/seed/demo-account.json");
    const seed = readFileSync(seedPath, "utf8");
    expect(seed).toContain(`"phoneE164": "${DEMO_BUSINESS_PHONE_E164}"`);
  });
});
