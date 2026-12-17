import { buildInstagramTextReply } from "./outbound";

describe("buildInstagramTextReply", () => {
  it("builds a valid Send API payload", () => {
    expect(buildInstagramTextReply("5678901234", "Hello!")).toEqual({
      recipient: { id: "5678901234" },
      messaging_type: "RESPONSE",
      message: { text: "Hello!" },
    });
  });

  it("trims and truncates the message body to 1000 chars", () => {
    const long = "x".repeat(2000);
    const result = buildInstagramTextReply("123", long);
    expect(result.message.text).toHaveLength(1000);
  });

  it("throws when IGSID is empty", () => {
    expect(() => buildInstagramTextReply("", "hi")).toThrow(
      "Instagram recipient IGSID is required",
    );
  });

  it("throws when body is empty", () => {
    expect(() => buildInstagramTextReply("123", "  ")).toThrow(
      "Instagram message body is empty",
    );
  });
});
