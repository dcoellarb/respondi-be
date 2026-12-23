/**
 * @openapi
 * /account/alerts/{alertId}/conversation:
 *   get:
 *     operationId: getAlertConversation
 *     summary: The chat behind an alert, while the conversation memory lasts
 *     description: Conversations are kept for one hour after the last message and then deleted, so this is empty after that.
 *     tags: [Account]
 *     parameters:
 *       - $ref: "#/components/parameters/AlertId"
 *     responses:
 *       "200":
 *         description: Customer and business turns, oldest first
 *         content:
 *           application/json:
 *             schema:
 *               $ref: "#/components/schemas/AlertConversation"
 *       "400":
 *         $ref: "#/components/responses/BadRequest"
 *       "401":
 *         $ref: "#/components/responses/Unauthorized"
 */
import { APIGatewayProxyEvent, APIGatewayProxyResult } from "aws-lambda";
import { handleAccount } from "../../../../../utils/account/http";
import { chatTargetFromAlertId } from "../../../../../utils/alerts/store";
import { createErrorResponse, createSuccessResponse } from "../../../../../utils/http/response";
import { getConversation } from "../../../../../utils/messaging/conversation";

export const handler = async (
  event: APIGatewayProxyEvent,
): Promise<APIGatewayProxyResult> =>
  handleAccount(event, async ({ accountId }) => {
    const target = chatTargetFromAlertId(event.pathParameters?.alertId ?? "");
    if (!target) {
      return createErrorResponse("alertId is invalid", 400, { code: "INVALID_ID" });
    }
    const conversation = await getConversation(accountId, target.customerKey);
    const items = (conversation?.messages ?? [])
      .filter((message) => message.direction !== "system")
      .map((message) => ({ direction: message.direction, text: message.text, at: message.at }));
    return createSuccessResponse({ items });
  });
