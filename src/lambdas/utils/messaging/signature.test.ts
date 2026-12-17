import { createHmac } from "crypto";
import { verifyMetaSignature } from "./signature";

const secret = "meta-app-secret";
const body = JSON.stringify({
  object: "whatsapp_business_account",
  entry: [],
});

describe("verifyMetaSignature", () => {
  it("accepts a valid Meta signature", () => {
    const digest = createHmac("sha256", secret).update(body, "utf8").digest("hex");
    expect(verifyMetaSignature(body, `sha256=${digest}`, secret)).toBe(true);
  });

  it("rejects a tampered body or header", () => {
    const digest = createHmac("sha256", secret).update(body, "utf8").digest("hex");
    expect(verifyMetaSignature(`${body} `, `sha256=${digest}`, secret)).toBe(false);
    expect(verifyMetaSignature(body, `sha256=${"0".repeat(64)}`, secret)).toBe(false);
    expect(verifyMetaSignature(body, undefined, secret)).toBe(false);
  });
});
