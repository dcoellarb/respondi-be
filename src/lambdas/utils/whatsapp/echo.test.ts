import { extractWhatsAppOwnerReplies } from "./echo";

function echoPayload(echoes: unknown[], field = "smb_message_echoes") {
  return {
    object: "whatsapp_business_account",
    entry: [
      {
        id: "waba-1",
        changes: [
          {
            field,
            value: {
              messaging_product: "whatsapp",
              metadata: { display_phone_number: "593987776976", phone_number_id: "pn-1" },
              message_echoes: echoes,
            },
          },
        ],
      },
    ],
  };
}

describe("extractWhatsAppOwnerReplies", () => {
  it("reads text echoes: customer from `to`, business from metadata", () => {
    expect(
      extractWhatsAppOwnerReplies(
        echoPayload([
          {
            from: "593987776976",
            to: "593982958520",
            id: "wamid.echo1",
            timestamp: "1739321024",
            type: "text",
            text: { body: "  Sí, mañana a las 7  " },
          },
        ]),
      ),
    ).toEqual({
      businessId: "pn-1",
      businessPhoneE164: "+593987776976",
      replies: [
        { customerKey: "+593982958520", text: "Sí, mañana a las 7", messageId: "wamid.echo1", sentAt: 1739321024 },
      ],
    });
  });

  it("keeps media and edits as replies without text", () => {
    const result = extractWhatsAppOwnerReplies(
      echoPayload([{ from: "593987776976", to: "593982958520", id: "wamid.2", type: "image", image: {} }]),
    );
    expect(result?.replies).toEqual([
      { customerKey: "+593982958520", text: null, messageId: "wamid.2", sentAt: null },
    ]);
  });

  it("skips echoes without a customer number", () => {
    expect(
      extractWhatsAppOwnerReplies(
        echoPayload([{ from: "593987776976", to_user_id: "US.1", id: "wamid.3", type: "text", text: { body: "hola" } }]),
      ),
    ).toBeNull();
  });

  it("ignores customer messages and other fields", () => {
    expect(extractWhatsAppOwnerReplies(echoPayload([], "messages"))).toBeNull();
    expect(
      extractWhatsAppOwnerReplies({
        object: "whatsapp_business_account",
        entry: [{ changes: [{ field: "messages", value: { messages: [{ from: "1", type: "text" }] } }] }],
      }),
    ).toBeNull();
  });
});
