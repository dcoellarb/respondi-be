/**
 * @openapi
 * /account/payments/cancel:
 *   post:
 *     operationId: cancelSubscription
 *     summary: Cancel the active subscription
 *     description: |
 *       Cancels the user's active subscription plan. In the future this will
 *       also cancel the subscription on Payphone's side.
 *     tags: [Payments]
 *     responses:
 *       "200":
 *         description: Subscription cancelled
 *       "400":
 *         $ref: "#/components/responses/BadRequest"
 *       "401":
 *         $ref: "#/components/responses/Unauthorized"
 *       "404":
 *         $ref: "#/components/responses/NotFound"
 */
import { APIGatewayProxyEvent, APIGatewayProxyResult } from "aws-lambda";
import {
  handleAccount,
  notFound,
} from "../../../../utils/account/http";
import { defaultStore } from "../../../../utils/account/store";
import {
  createErrorResponse,
  createSuccessResponse,
} from "../../../../utils/http/response";

export const handler = async (
  event: APIGatewayProxyEvent,
): Promise<APIGatewayProxyResult> =>
  handleAccount(event, async ({ accountId }) => {
    // 1. Load profile
    const profile = await defaultStore().getProfile(accountId);
    if (!profile) return notFound("Account profile not found", "ACCOUNT_NOT_FOUND");

    // 2. Verify has active plan
    if (!profile.plan) {
      return createErrorResponse("No active subscription to cancel", 400, {
        code: "NO_ACTIVE_PLAN",
      });
    }

    // 3. TODO: Call Payphone subscription cancellation API
    // This will be implemented once we confirm the Payphone management API
    // For now, just deactivate the plan locally
    console.log("[payments-cancel] Cancelling plan for account:", accountId, "plan:", profile.plan.name);

    // 4. Remove plan from profile
    const store = defaultStore();
    await store.saveProfile(accountId, profile.email, {
      businessName: profile.businessName,
      phone: profile.phone,
      contactName: profile.contactName,
      contactPhone: profile.contactPhone,
      scheduleMode: profile.scheduleMode,
      hours: profile.hours,
      plan: null,
    });

    return createSuccessResponse({
      status: "cancelled",
      message: "Tu suscripción ha sido cancelada.",
    });
  });
