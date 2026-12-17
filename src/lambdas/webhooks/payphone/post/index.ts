/**
 * @openapi
 * /webhooks/payphone:
 *   post:
 *     operationId: payphoneWebhook
 *     summary: Receive Payphone payment notifications
 *     description: |
 *       Payphone sends POST notifications for recurring subscription payments.
 *       This endpoint logs the full payload and acknowledges receipt.
 *       No Cognito auth — Payphone authenticates via pre-configured webhook URL.
 *     tags: [Webhooks]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *     responses:
 *       "200":
 *         description: Notification acknowledged
 */
import { APIGatewayProxyEvent, APIGatewayProxyResult } from "aws-lambda";

export const handler = async (
  event: APIGatewayProxyEvent,
): Promise<APIGatewayProxyResult> => {
  try {
    let payload: Record<string, unknown> = {};
    if (event.body) {
      try {
        payload = JSON.parse(event.body);
      } catch {
        console.warn("[payphone-webhook] Non-JSON body received:", event.body?.slice(0, 500));
        return {
          statusCode: 200,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ Response: false, ErrorCode: "111" }),
        };
      }
    }

    // Log everything for format discovery during initial testing
    console.log("[payphone-webhook] Received notification:", JSON.stringify({
      payload,
      headers: event.headers,
      httpMethod: event.httpMethod,
    }));

    const statusCode = typeof payload.StatusCode === "number" ? payload.StatusCode : undefined;
    const clientTransactionId =
      typeof payload.ClientTransactionId === "string" ? payload.ClientTransactionId : undefined;
    const transactionId =
      typeof payload.TransactionId === "number" ? payload.TransactionId : undefined;

    if (statusCode === 3) {
      console.log("[payphone-webhook] APPROVED recurring payment:", {
        clientTransactionId,
        transactionId,
        amount: payload.Amount,
        email: payload.Email,
      });
      // TODO: After testing, extend subscription period / record renewal
    } else if (statusCode === 2) {
      console.log("[payphone-webhook] CANCELLED/FAILED recurring payment:", {
        clientTransactionId,
        transactionId,
        amount: payload.Amount,
        email: payload.Email,
      });
      // TODO: After testing, handle failed renewal (notify user, etc.)
    } else {
      console.log("[payphone-webhook] Unknown statusCode:", statusCode);
    }

    return {
      statusCode: 200,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ Response: true, ErrorCode: "000" }),
    };
  } catch (error) {
    console.error("[payphone-webhook] Error processing notification:", error);
    return {
      statusCode: 200, // Always 200 to prevent Payphone retries
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ Response: false, ErrorCode: "222" }),
    };
  }
};
