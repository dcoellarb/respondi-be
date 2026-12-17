/**
 * @openapi
 * /account/messenger:
 *   delete:
 *     operationId: disconnectMessenger
 *     summary: Remove the Messenger connection for the signed-in account
 *     description: |
 *       Deletes the stored Page Access Token and page lookup item. Does not
 *       call Meta to unsubscribe the page — the webhook will simply stop
 *       finding a matching account for inbound messages from this page.
 *     tags: [Account]
 *     responses:
 *       "200":
 *         description: Disconnected (or already disconnected)
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               required: [data]
 *               properties:
 *                 data:
 *                   type: object
 *                   required: [connected]
 *                   properties:
 *                     connected:
 *                       type: boolean
 *                       enum: [false]
 *       "401":
 *         $ref: "#/components/responses/Unauthorized"
 */
import { APIGatewayProxyEvent, APIGatewayProxyResult } from "aws-lambda";
import { handleAccount } from "../../../utils/account/http";
import { createSuccessResponse } from "../../../utils/http/response";
import { deleteMessengerConnection } from "../../../utils/messenger/connection-store";

export const handler = async (
  event: APIGatewayProxyEvent,
): Promise<APIGatewayProxyResult> =>
  handleAccount(event, async ({ accountId }) => {
    await deleteMessengerConnection(accountId);
    return createSuccessResponse({ connected: false as const });
  });
