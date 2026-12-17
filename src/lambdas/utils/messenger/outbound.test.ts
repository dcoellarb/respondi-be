import { buildMessengerTextReply } from "./outbound";

describe("buildMessengerTextReply", () => {
  it("builds a valid Send API payload", () => {
    expect(buildMessengerTextReply("987654321", "Hello!")).toEqual({
      recipient: { id: "987654321" },
      messaging_type: "RESPONSE",
      message: { text: "Hello!" },
    });
  });

  it("trims and truncates the message body to 2000 chars", () => {
    const long = "x".repeat(3000);
    const result = buildMessengerTextReply("123", long);
    expect(result.message.text).toHaveLength(2000);
  });

  it("throws when PSID is empty", () => {
    expect(() => buildMessengerTextReply("", "hi")).toThrow(
      "Messenger recipient PSID is required",
    );
  });

  it("throws when body is empty", () => {
    expect(() => buildMessengerTextReply("123", "  ")).toThrow(
      "Messenger message body is empty",
    );
  });
});
