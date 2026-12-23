/**
 * @openapi
 * /account/alerts/{alertId}/resolve:
 *   post:
 *     operationId: resolveAlert
 *     summary: Mark an alert as handled
 *     tags: [Account]
 *     parameters:
 *       - $ref: "#/components/parameters/AlertId"
 *     responses:
 *       "200":
 *         description: Whether the alert was open and is now handled
 *         content:
 *           application/json:
 *             schema:
 *               $ref: "#/components/schemas/AlertResolveResponse"
 *       "400":
 *         $ref: "#/components/responses/BadRequest"
 *       "401":
 *         $ref: "#/components/responses/Unauthorized"
 */
import { APIGatewayProxyEvent, APIGatewayProxyResult } from "aws-lambda";
import { handleAccount } from "../../../../../utils/account/http";
import { resolveAlert, skFromAlertId } from "../../../../../utils/alerts/store";
import { createErrorResponse, createSuccessResponse } from "../../../../../utils/http/response";

export const handler = async (
  event: APIGatewayProxyEvent,
): Promise<APIGatewayProxyResult> =>
  handleAccount(event, async ({ accountId }) => {
    const alertId = event.pathParameters?.alertId ?? "";
    if (!skFromAlertId(alertId)) {
      return createErrorResponse("alertId is invalid", 400, { code: "INVALID_ID" });
    }
    // Analytics for a manual close is sent by the dashboard (these account
    // Lambdas have no PostHog access); the webhook tracks owner replies.
    const previous = await resolveAlert(accountId, alertId, "manual");
    return createSuccessResponse({ resolved: previous !== null });
  });
