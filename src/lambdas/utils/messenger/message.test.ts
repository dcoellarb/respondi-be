import { extractMessengerInboundText } from "./message";

describe("extractMessengerInboundText", () => {
  it("extracts sender PSID, page ID, and text from a standard payload", () => {
    const payload = {
      object: "page",
      entry: [
        {
          id: "111222333",
          time: 1458692752478,
          messaging: [
            {
              sender: { id: "987654321" },
              recipient: { id: "111222333" },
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

    expect(extractMessengerInboundText(payload)).toEqual({
      psid: "987654321",
      pageId: "111222333",
      text: "Hola, quiero saber los precios",
      mid: "mid.1457764197618:41d102a3e1ae206a38",
    });
  });

  it("returns null for delivery receipts (no message object)", () => {
    const payload = {
      object: "page",
      entry: [
        {
          id: "111222333",
          time: 1458692752478,
          messaging: [
            {
              sender: { id: "987654321" },
              recipient: { id: "111222333" },
              timestamp: 1458692752478,
              delivery: { mids: ["mid.xxx"], watermark: 1458692752478 },
            },
          ],
        },
      ],
    };

    expect(extractMessengerInboundText(payload)).toBeNull();
  });

  it("returns null for empty text messages", () => {
    const payload = {
      object: "page",
      entry: [
        {
          id: "111222333",
          time: 1458692752478,
          messaging: [
            {
              sender: { id: "987654321" },
              recipient: { id: "111222333" },
              timestamp: 1458692752478,
              message: { mid: "mid.xxx", text: "   " },
            },
          ],
        },
      ],
    };

    expect(extractMessengerInboundText(payload)).toBeNull();
  });

  it("returns null for attachment-only messages (no text)", () => {
    const payload = {
      object: "page",
      entry: [
        {
          id: "111222333",
          time: 1458692752478,
          messaging: [
            {
              sender: { id: "987654321" },
              recipient: { id: "111222333" },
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

    expect(extractMessengerInboundText(payload)).toBeNull();
  });

  it("returns null for missing entry", () => {
    expect(extractMessengerInboundText({ object: "page" })).toBeNull();
    expect(extractMessengerInboundText(null)).toBeNull();
    expect(extractMessengerInboundText("bad")).toBeNull();
  });

  it("ignores echoes of messages the business sent (its own replies)", () => {
    const payload = {
      object: "page",
      entry: [
        {
          id: "111222333",
          messaging: [
            {
              sender: { id: "111222333" },
              recipient: { id: "5678901234" },
              message: { mid: "mid.echo", text: "Respondi contesta...", is_echo: true },
            },
          ],
        },
      ],
    };

    expect(extractMessengerInboundText(payload)).toBeNull();
  });

  it("ignores a message whose sender is the business itself", () => {
    const payload = {
      object: "page",
      entry: [
        {
          id: "111222333",
          messaging: [
            {
              sender: { id: "111222333" },
              recipient: { id: "5678901234" },
              message: { mid: "mid.self", text: "Hola" },
            },
          ],
        },
      ],
    };

    expect(extractMessengerInboundText(payload)).toBeNull();
  });
});
