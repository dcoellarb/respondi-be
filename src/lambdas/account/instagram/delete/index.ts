/**
 * @openapi
 * /account/instagram:
 *   delete:
 *     operationId: disconnectInstagram
 *     summary: Remove the Instagram connection for the signed-in account
 *     description: |
 *       Deletes the stored Instagram connection and lookup item. The webhook will
 *       simply stop finding a matching account for inbound DMs from this Instagram
 *       account.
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
import { deleteInstagramConnection } from "../../../utils/instagram/connection-store";

export const handler = async (
  event: APIGatewayProxyEvent,
): Promise<APIGatewayProxyResult> =>
  handleAccount(event, async ({ accountId }) => {
    await deleteInstagramConnection(accountId);
    return createSuccessResponse({ connected: false as const });
  });
