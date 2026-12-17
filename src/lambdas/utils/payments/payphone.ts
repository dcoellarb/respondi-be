const DEFAULT_CONFIRM_URL =
  "https://pay.payphonetodoesposible.com/api/button/V2/Confirm";

function confirmUrl(): string {
  return process.env.PAYPHONE_CONFIRM_URL?.trim() || DEFAULT_CONFIRM_URL;
}

export class PayphoneError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
  ) {
    super(message);
    this.name = "PayphoneError";
  }
}

export interface PayphoneConfirmResult {
  statusCode: number;
  transactionStatus: string;
  transactionId: number;
  authorizationCode: string;
  amount?: number;
  currency?: string;
  email?: string;
}

/**
 * Confirms a Payphone transaction via their V2 Confirm API.
 * Must be called within 5 minutes of payment or Payphone auto-reverses.
 */
export async function confirmTransaction(input: {
  id: number;
  clientTransactionId: string;
  token: string;
}): Promise<PayphoneConfirmResult> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10_000);

  try {
    const response = await fetch(confirmUrl(), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${input.token}`,
      },
      body: JSON.stringify({
        id: input.id,
        clientTxId: input.clientTransactionId,
      }),
      signal: controller.signal,
    });

    const text = await response.text();
    let parsed: unknown;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      parsed = null;
    }

    if (!response.ok) {
      const message =
        parsed && typeof parsed === "object" && !Array.isArray(parsed)
          ? (parsed as Record<string, unknown>).message ?? text.slice(0, 500)
          : text.slice(0, 500);
      throw new PayphoneError(
        `Payphone API error (${response.status}): ${message}`,
        response.status,
        "PAYPHONE_API_ERROR",
      );
    }

    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new PayphoneError("Payphone returned non-JSON response", 502, "PAYPHONE_BAD_RESPONSE");
    }

    const data = parsed as Record<string, unknown>;
    console.log("[payphone-confirm] Full Payphone response:", JSON.stringify(data));
    return {
      statusCode: typeof data.statusCode === "number" ? data.statusCode : -1,
      transactionStatus: typeof data.transactionStatus === "string" ? data.transactionStatus : "",
      transactionId: typeof data.transactionId === "number" ? data.transactionId : 0,
      authorizationCode: typeof data.authorizationCode === "string" ? data.authorizationCode : "",
      amount: typeof data.amount === "number" ? data.amount : undefined,
      currency: typeof data.currency === "string" ? data.currency : undefined,
      email: typeof data.email === "string" ? data.email : undefined,
    };
  } catch (error) {
    if (error instanceof PayphoneError) throw error;
    if (error instanceof DOMException && error.name === "AbortError") {
      throw new PayphoneError("Payphone API request timed out", 504, "PAYPHONE_TIMEOUT");
    }
    throw new PayphoneError(
      `Payphone request failed: ${error instanceof Error ? error.message : "Unknown error"}`,
      502,
      "PAYPHONE_ERROR",
    );
  } finally {
    clearTimeout(timeout);
  }
}
