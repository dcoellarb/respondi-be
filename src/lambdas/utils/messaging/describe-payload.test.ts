import { describePayload } from "./pipeline";

describe("describePayload", () => {
  it("reports the WhatsApp message type and phone number id, never the content", () => {
    const summary = describePayload({
      object: "whatsapp_business_account",
      entry: [
        {
          changes: [
            {
              field: "messages",
              value: {
                metadata: { phone_number_id: "pn-1", display_phone_number: "593900000000" },
                messages: [{ from: "593911111111", type: "audio", audio: { id: "media-1" } }],
              },
            },
          ],
        },
      ],
    });
    expect(summary).toEqual({
      object: "whatsapp_business_account",
      field: "messages",
      hasMessages: true,
      hasStatuses: false,
      messageType: "audio",
      businessId: "pn-1",
    });
    expect(JSON.stringify(summary)).not.toContain("593911111111");
  });

  it("reports Messenger/Instagram attachment, reaction and text types", () => {
    const page = (event: unknown) =>
      describePayload({ object: "instagram", entry: [{ id: "ig-1", messaging: [event] }] });
    expect(page({ message: { mid: "m", attachments: [{ type: "image" }] } })).toMatchObject({
      messageType: "image",
      businessId: "ig-1",
    });
    expect(page({ reaction: { emoji: "❤️" } }).messageType).toBe("reaction");
    expect(page({ message: { mid: "m", text: "hola" } }).messageType).toBe("text");
    expect(page({ message: { mid: "m", is_echo: true, text: "x" } }).messageType).toBe("echo");
  });
});
