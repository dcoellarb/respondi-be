/**
 * @openapi
 * /account/instagram:
 *   get:
 *     operationId: getInstagramConnection
 *     summary: Get Instagram connection status for the signed-in account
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
 *                   $ref: "#/components/schemas/InstagramConnectionStatus"
 *       "401":
 *         $ref: "#/components/responses/Unauthorized"
 */
import { APIGatewayProxyEvent, APIGatewayProxyResult } from "aws-lambda";
import { handleAccount } from "../../../utils/account/http";
import { createSuccessResponse } from "../../../utils/http/response";
import { getPublicInstagramConnection } from "../../../utils/instagram/connection-store";

export const handler = async (
  event: APIGatewayProxyEvent,
): Promise<APIGatewayProxyResult> =>
  handleAccount(event, async ({ accountId }) => {
    const connection = await getPublicInstagramConnection(accountId);
    return createSuccessResponse(connection);
  });
