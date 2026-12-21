/**
 * @openapi
 * /account/payments/cancel:
 *   post:
 *     operationId: cancelSubscription
 *     summary: Cancel the active subscription at the end of the paid period
 *     description: |
 *       Schedules the plan to end when the current paid period ends. The plan
 *       keeps working until then (`endsAt`), and afterwards the account has no
 *       plan. Cancelling again returns the same `endsAt`. The period is counted
 *       from the latest approved plan payment, because Payphone renews on the
 *       same day each month or year. Payphone's own subscription is not
 *       cancelled here yet.
 *     tags: [Payments]
 *     responses:
 *       "200":
 *         description: Subscription cancelled at the end of the period
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               required: [status, message, endsAt]
 *               properties:
 *                 status:
 *                   type: string
 *                   enum: [cancelled]
 *                 message:
 *                   type: string
 *                 endsAt:
 *                   type: string
 *                   format: date-time
 *                   description: When the plan stops working.
 *       "400":
 *         $ref: "#/components/responses/BadRequest"
 *       "401":
 *         $ref: "#/components/responses/Unauthorized"
 *       "404":
 *         $ref: "#/components/responses/NotFound"
 */
import { APIGatewayProxyEvent, APIGatewayProxyResult } from "aws-lambda";
import { AccountError } from "../../../../utils/account/errors";
import {
  handleAccount,
  notFound,
} from "../../../../utils/account/http";
import { defaultStore } from "../../../../utils/account/store";
import {
  createErrorResponse,
  createSuccessResponse,
} from "../../../../utils/http/response";
import { currentPeriodEnd, startOfNextMonth } from "../../../../utils/payments/period";
import { latestApprovedPlanPayment } from "../../../../utils/payments/store";

export const handler = async (
  event: APIGatewayProxyEvent,
): Promise<APIGatewayProxyResult> =>
  handleAccount(event, async ({ accountId }) => {
    const store = defaultStore();
    const profile = await store.getProfile(accountId);
    if (!profile) return notFound("Account profile not found", "ACCOUNT_NOT_FOUND");

    if (!profile.plan) {
      return createErrorResponse("No active subscription to cancel", 400, {
        code: "NO_ACTIVE_PLAN",
      });
    }

    // The paid period ends on the next renewal date. Plans granted without a
    // payment on record run until the end of the current month.
    const now = new Date();
    const payment = await latestApprovedPlanPayment(accountId);
    const endsAt = (
      payment
        ? currentPeriodEnd(new Date(payment.updatedAt), profile.plan.frequency, now)
        : startOfNextMonth(now)
    ).toISOString();

    // TODO: cancel the subscription on Payphone's side once its API is wired.
    // Until then it has to be cancelled by hand in Payphone.
    console.log("[payments-cancel] Plan cancelled at period end — cancel it in Payphone too", {
      accountId,
      plan: profile.plan.name,
      frequency: profile.plan.frequency,
      endsAt,
      anchorPayment: payment?.clientTransactionId ?? null,
    });

    try {
      const storedEnd = await store.schedulePlanCancellation(accountId, endsAt);
      return createSuccessResponse({
        status: "cancelled",
        message: "Tu suscripción fue cancelada. Seguirá activa hasta el final del período pagado.",
        endsAt: storedEnd,
      });
    } catch (error) {
      if (error instanceof AccountError && error.code === "NO_ACTIVE_PLAN") {
        return createErrorResponse("No active subscription to cancel", 400, {
          code: "NO_ACTIVE_PLAN",
        });
      }
      throw error;
    }
  });
