import { extractInstagramInboundText } from "./message";

describe("extractInstagramInboundText", () => {
  it("extracts sender IGSID, IG user ID, and text from a standard payload", () => {
    const payload = {
      object: "instagram",
      entry: [
        {
          id: "17841400123456789",
          time: 1458692752478,
          messaging: [
            {
              sender: { id: "5678901234" },
              recipient: { id: "17841400123456789" },
              timestamp: 1458692752478,
              message: {
                mid: "mid.1457764197618:41d102a3e1ae206a38",
                text: "Hola, quiero saber los precios",
              },
            },
          ],
        },
      ],
    };

    expect(extractInstagramInboundText(payload)).toEqual({
      igsid: "5678901234",
      igUserId: "17841400123456789",
      text: "Hola, quiero saber los precios",
      mid: "mid.1457764197618:41d102a3e1ae206a38",
    });
  });

  it("returns null for delivery receipts (no message object)", () => {
    const payload = {
      object: "instagram",
      entry: [
        {
          id: "17841400123456789",
          time: 1458692752478,
          messaging: [
            {
              sender: { id: "5678901234" },
              recipient: { id: "17841400123456789" },
              timestamp: 1458692752478,
              delivery: { mids: ["mid.xxx"], watermark: 1458692752478 },
            },
          ],
        },
      ],
    };

    expect(extractInstagramInboundText(payload)).toBeNull();
  });

  it("returns null for empty text messages", () => {
    const payload = {
      object: "instagram",
      entry: [
        {
          id: "17841400123456789",
          time: 1458692752478,
          messaging: [
            {
              sender: { id: "5678901234" },
              recipient: { id: "17841400123456789" },
              timestamp: 1458692752478,
              message: { mid: "mid.xxx", text: "   " },
            },
          ],
        },
      ],
    };

    expect(extractInstagramInboundText(payload)).toBeNull();
  });

  it("returns null for attachment-only messages (no text)", () => {
    const payload = {
      object: "instagram",
      entry: [
        {
          id: "17841400123456789",
          time: 1458692752478,
          messaging: [
            {
              sender: { id: "5678901234" },
              recipient: { id: "17841400123456789" },
              timestamp: 1458692752478,
              message: {
                mid: "mid.xxx",
                attachments: [{ type: "image", payload: { url: "https://example.com/img.jpg" } }],
              },
            },
          ],
        },
      ],
    };

    expect(extractInstagramInboundText(payload)).toBeNull();
  });

  it("returns null for missing entry", () => {
    expect(extractInstagramInboundText({ object: "instagram" })).toBeNull();
    expect(extractInstagramInboundText(null)).toBeNull();
    expect(extractInstagramInboundText("bad")).toBeNull();
  });

  it("ignores echoes of messages the business sent (its own replies)", () => {
    const payload = {
      object: "instagram",
      entry: [
        {
          id: "17841400123456789",
          messaging: [
            {
              sender: { id: "17841400123456789" },
              recipient: { id: "5678901234" },
              message: { mid: "mid.echo", text: "Respondi contesta...", is_echo: true },
            },
          ],
        },
      ],
    };

    expect(extractInstagramInboundText(payload)).toBeNull();
  });

  it("ignores a message whose sender is the business itself", () => {
    const payload = {
      object: "instagram",
      entry: [
        {
          id: "17841400123456789",
          messaging: [
            {
              sender: { id: "17841400123456789" },
              recipient: { id: "5678901234" },
              message: { mid: "mid.self", text: "Hola" },
            },
          ],
        },
      ],
    };

    expect(extractInstagramInboundText(payload)).toBeNull();
  });
});
