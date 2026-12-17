/**
 * @openapi
 * /account/payments/confirm:
 *   post:
 *     operationId: confirmPayment
 *     summary: Confirm a Payphone payment and activate the subscription
 *     description: |
 *       After the user pays via the Payphone widget, the frontend calls this
 *       endpoint with the transaction id and clientTransactionId. The backend
 *       confirms with Payphone and activates the plan on success.
 *       Must be called within 5 minutes or Payphone auto-reverses.
 *       Idempotent — calling twice returns the stored result.
 *     tags: [Payments]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [id, clientTransactionId]
 *             properties:
 *               id:
 *                 type: number
 *               clientTransactionId:
 *                 type: string
 *     responses:
 *       "200":
 *         description: Payment result (approved or cancelled)
 *       "400":
 *         $ref: "#/components/responses/BadRequest"
 *       "401":
 *         $ref: "#/components/responses/Unauthorized"
 *       "403":
 *         description: Transaction does not belong to this user
 *       "502":
 *         description: Payphone API error
 */
import { APIGatewayProxyEvent, APIGatewayProxyResult } from "aws-lambda";
import { GetCommand } from "@aws-sdk/lib-dynamodb";
import {
  handleAccount,
  readAccountBody,
  validationError,
} from "../../../../utils/account/http";
import { defaultStore } from "../../../../utils/account/store";
import { PLANS_PK, PLANS_SK } from "../../../../utils/account/keys";
import { AccountPlan, FieldError } from "../../../../utils/account/types";
import { isNonEmptyString } from "../../../../utils/http/body";
import {
  createErrorResponse,
  createSuccessResponse,
} from "../../../../utils/http/response";
import { getDocumentClient, requireTableName } from "../../../../utils/dynamo/client";
import { getPayphoneSecrets } from "../../../../utils/payments/secrets";
import { getPayment, markPaymentApproved, markPaymentCancelled } from "../../../../utils/payments/store";
import { confirmTransaction, PayphoneError } from "../../../../utils/payments/payphone";

function parseBody(
  raw: Record<string, unknown>,
): { ok: true; value: { id: number; clientTransactionId: string } } | FieldError {
  if (typeof raw.id !== "number" || !Number.isFinite(raw.id)) {
    return { ok: false, error: "id must be a number", code: "MISSING_REQUIRED_FIELDS" };
  }
  if (!isNonEmptyString(raw.clientTransactionId)) {
    return {
      ok: false,
      error: "clientTransactionId is required",
      code: "MISSING_REQUIRED_FIELDS",
    };
  }
  return {
    ok: true,
    value: { id: raw.id, clientTransactionId: raw.clientTransactionId.trim() },
  };
}

export const handler = async (
  event: APIGatewayProxyEvent,
): Promise<APIGatewayProxyResult> =>
  handleAccount(event, async ({ accountId }) => {
    const body = readAccountBody(event);
    if (!body.ok) return body.response;

    const parsed = parseBody(body.value);
    if (!parsed.ok) return validationError(parsed);

    // 1. Get pending payment
    const payment = await getPayment(accountId, parsed.value.clientTransactionId);
    if (!payment) {
      return createErrorResponse("No pending payment found for this transaction", 400, {
        code: "INVALID_TRANSACTION",
      });
    }

    // 2. Verify ownership
    if (payment.accountId !== accountId) {
      return createErrorResponse("Transaction does not belong to this account", 403, {
        code: "TRANSACTION_OWNER_MISMATCH",
      });
    }

    // 3. Idempotent: return stored result if already processed
    if (payment.status === "approved") {
      return createSuccessResponse({
        status: "approved",
        transactionId: payment.payphoneTransactionId,
        authorizationCode: payment.authorizationCode,
        plan: payment.planName
          ? { name: payment.planName, frequency: payment.frequency }
          : null,
      });
    }
    if (payment.status === "cancelled") {
      return createSuccessResponse({
        status: "cancelled",
        transactionId: payment.payphoneTransactionId,
        message: "El pago fue cancelado por el usuario.",
      });
    }

    // 4. Confirm with Payphone
    const secrets = await getPayphoneSecrets();
    let result;
    try {
      result = await confirmTransaction({
        id: parsed.value.id,
        clientTransactionId: parsed.value.clientTransactionId,
        token: secrets.token,
      });
    } catch (error) {
      if (error instanceof PayphoneError) {
        const status = error.status >= 500 ? 502 : error.status;
        return createErrorResponse(error.message, status, {
          code: error.code ?? "PAYPHONE_ERROR",
        });
      }
      throw error;
    }

    // 5. Handle result
    if (result.statusCode === 3) {
      // Approved — activate plan
      await markPaymentApproved(
        accountId,
        parsed.value.clientTransactionId,
        result.transactionId,
        result.authorizationCode,
        result.amount,
      );

      // Payments without a plan are invoiced but activate nothing.
      if (!payment.planName || !payment.frequency) {
        return createSuccessResponse({
          status: "approved",
          transactionId: result.transactionId,
          authorizationCode: result.authorizationCode,
          plan: null,
        });
      }

      // Load plan from catalog to activate on profile
      const doc = getDocumentClient();
      const tableName = requireTableName();
      const plansResult = await doc.send(
        new GetCommand({
          TableName: tableName,
          Key: { PK: PLANS_PK, SK: PLANS_SK },
        }),
      );
      const plans = (plansResult.Item as Record<string, unknown> | undefined)?.plans;
      const plan = Array.isArray(plans)
        ? (plans.find(
            (p: unknown) =>
              p !== null &&
              typeof p === "object" &&
              (p as AccountPlan).name === payment.planName &&
              (p as AccountPlan).frequency === payment.frequency,
          ) as AccountPlan | undefined)
        : undefined;

      if (plan) {
        const store = defaultStore();
        const currentProfile = await store.getProfile(accountId);
        if (currentProfile) {
          await store.saveProfile(accountId, currentProfile.email, {
            businessName: currentProfile.businessName,
            phone: currentProfile.phone,
            contactName: currentProfile.contactName,
            contactPhone: currentProfile.contactPhone,
            scheduleMode: currentProfile.scheduleMode,
            hours: currentProfile.hours,
            plan,
          });
        }
      }

      return createSuccessResponse({
        status: "approved",
        transactionId: result.transactionId,
        authorizationCode: result.authorizationCode,
        plan: plan
          ? { name: plan.name, frequency: plan.frequency, price: plan.price }
          : { name: payment.planName, frequency: payment.frequency },
      });
    }

    if (result.statusCode === 2) {
      // Cancelled
      console.log("[payments-confirm] Payment cancelled by Payphone:", JSON.stringify(result));
      await markPaymentCancelled(
        accountId,
        parsed.value.clientTransactionId,
        result.transactionId,
      );
      return createSuccessResponse({
        status: "cancelled",
        transactionId: result.transactionId,
        message: "El pago fue cancelado por el usuario.",
      });
    }

    // Unexpected status
    console.error("[payments-confirm] Unexpected Payphone statusCode:", result);
    return createErrorResponse(
      `Unexpected payment status: ${result.transactionStatus || result.statusCode}`,
      502,
      { code: "PAYPHONE_UNEXPECTED_STATUS" },
    );
  });
