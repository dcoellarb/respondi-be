import {
  extractWhatsAppInboundText,
  extractWhatsAppTextMessage,
  parseWhatsAppTimestamp,
} from "./message";

describe("extractWhatsAppInboundText", () => {
  it("reads the sender's profile name from contacts", () => {
    const result = extractWhatsAppInboundText({
      entry: [
        {
          changes: [
            {
              value: {
                metadata: { phone_number_id: "106540352242922" },
                contacts: [
                  { wa_id: "15550000000", profile: { name: "Someone else" } },
                  { wa_id: "16505551234", profile: { name: " María " } },
                ],
                messages: [
                  { from: "16505551234", id: "wamid.X", type: "text", text: { body: "Hola" } },
                ],
              },
            },
          ],
        },
      ],
    });
    expect(result?.profileName).toBe("María");
  });

  it("returns text, from, and phoneNumberId for the first text message", () => {
    expect(
      extractWhatsAppInboundText({
        entry: [
          {
            changes: [
              {
                value: {
                  metadata: { phone_number_id: "106540352242922" },
                  messages: [
                    {
                      from: "16505551234",
                      id: "wamid.HBgL",
                      timestamp: "1797874304",
                      type: "text",
                      text: { body: "  Do you have memberships?  " },
                    },
                  ],
                },
              },
            ],
          },
        ],
      }),
    ).toEqual({
      text: "Do you have memberships?",
      from: "16505551234",
      phoneNumberId: "106540352242922",
      id: "wamid.HBgL",
      timestamp: 1797874304,
      profileName: null,
    });
    expect(
      extractWhatsAppTextMessage({
        entry: [
          {
            changes: [
              {
                value: {
                  metadata: { phone_number_id: "106540352242922" },
                  messages: [
                    {
                      from: "16505551234",
                      type: "text",
                      text: { body: "Hi" },
                    },
                  ],
                },
              },
            ],
          },
        ],
      }),
    ).toBe("Hi");
  });

  it("returns null when phone_number_id is missing", () => {
    expect(
      extractWhatsAppInboundText({
        entry: [
          {
            changes: [
              {
                value: {
                  messages: [
                    {
                      from: "16505551234",
                      type: "text",
                      text: { body: "Hi" },
                    },
                  ],
                },
              },
            ],
          },
        ],
      }),
    ).toBeNull();
  });

  it("returns null for status-only payloads", () => {
    expect(
      extractWhatsAppInboundText({
        entry: [{ changes: [{ value: { statuses: [{ id: "wamid.1" }] } }] }],
      }),
    ).toBeNull();
  });
});

describe("parseWhatsAppTimestamp", () => {
  it("reads unix seconds sent as a string or a number", () => {
    expect(parseWhatsAppTimestamp("1797874304")).toBe(1797874304);
    expect(parseWhatsAppTimestamp(1797874304)).toBe(1797874304);
  });

  it("returns null for missing or malformed values", () => {
    expect(parseWhatsAppTimestamp(undefined)).toBeNull();
    expect(parseWhatsAppTimestamp("")).toBeNull();
    expect(parseWhatsAppTimestamp("soon")).toBeNull();
    expect(parseWhatsAppTimestamp("17.5")).toBeNull();
  });
});
