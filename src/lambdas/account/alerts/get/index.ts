/**
 * @openapi
 * /account/alerts:
 *   get:
 *     operationId: listAlerts
 *     summary: List the chats that need the owner (alerts from the last 7 days)
 *     tags: [Account]
 *     responses:
 *       "200":
 *         description: Open alerts first, newest first, with the open count for the menu badge
 *         content:
 *           application/json:
 *             schema:
 *               $ref: "#/components/schemas/AlertList"
 *       "401":
 *         $ref: "#/components/responses/Unauthorized"
 */
import { APIGatewayProxyEvent, APIGatewayProxyResult } from "aws-lambda";
import { handleAccount } from "../../../utils/account/http";
import { toPublicAlert } from "../../../utils/alerts/public";
import { listAlerts } from "../../../utils/alerts/store";
import { createSuccessResponse } from "../../../utils/http/response";

export const handler = async (
  event: APIGatewayProxyEvent,
): Promise<APIGatewayProxyResult> =>
  handleAccount(event, async ({ accountId }) => {
    const alerts = await listAlerts(accountId);
    return createSuccessResponse({
      items: alerts.map(toPublicAlert),
      openCount: alerts.filter((alert) => alert.status === "open").length,
    });
  });
