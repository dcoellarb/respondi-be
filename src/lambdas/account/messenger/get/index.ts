/**
 * @openapi
 * /account/messenger:
 *   get:
 *     operationId: getMessengerConnection
 *     summary: Get Messenger connection status for the signed-in account
 *     tags: [Account]
 *     responses:
 *       "200":
 *         description: Connection status (page access token is never returned)
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               required: [data]
 *               properties:
 *                 data:
 *                   $ref: "#/components/schemas/MessengerConnectionStatus"
 *       "401":
 *         $ref: "#/components/responses/Unauthorized"
 */
import { APIGatewayProxyEvent, APIGatewayProxyResult } from "aws-lambda";
import { handleAccount } from "../../../utils/account/http";
import { createSuccessResponse } from "../../../utils/http/response";
import { getPublicMessengerConnection } from "../../../utils/messenger/connection-store";

export const handler = async (
  event: APIGatewayProxyEvent,
): Promise<APIGatewayProxyResult> =>
  handleAccount(event, async ({ accountId }) => {
    const connection = await getPublicMessengerConnection(accountId);
    return createSuccessResponse(connection);
  });
