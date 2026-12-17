/**
 * @openapi
 * /account/pages:
 *   post:
 *     operationId: listFacebookPages
 *     summary: List Facebook Pages the user can connect
 *     description: |
 *       Returns all Facebook Pages the user has access to, including pages
 *       managed through Business Portfolios.  The frontend calls this after
 *       Facebook Login to show a page picker for Messenger / Instagram connect.
 *
 *       Requires a Facebook user access token obtained via Facebook Login SDK
 *       with scopes `pages_show_list` and `business_management`.
 *     tags: [Account]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [userAccessToken]
 *             properties:
 *               userAccessToken:
 *                 type: string
 *                 description: Facebook user access token from Facebook Login SDK
 *     responses:
 *       "200":
 *         description: List of pages
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               required: [data]
 *               properties:
 *                 data:
 *                   type: array
 *                   items:
 *                     type: object
 *                     required: [id, name]
 *                     properties:
 *                       id:
 *                         type: string
 *                       name:
 *                         type: string
 *       "400":
 *         $ref: "#/components/responses/BadRequest"
 *       "401":
 *         $ref: "#/components/responses/Unauthorized"
 *       "502":
 *         description: Meta Graph API error
 */
import { APIGatewayProxyEvent, APIGatewayProxyResult } from "aws-lambda";
import {
  handleAccount,
  readAccountBody,
  validationError,
} from "../../../utils/account/http";
import { isNonEmptyString } from "../../../utils/http/body";
import {
  createErrorResponse,
  createSuccessResponse,
} from "../../../utils/http/response";
import { FieldError } from "../../../utils/account/types";
import { listAllPages, MessengerGraphError } from "../../../utils/messenger/graph-api";

function parseBody(
  raw: Record<string, unknown>,
): { ok: true; value: { userAccessToken: string } } | FieldError {
  if (!isNonEmptyString(raw.userAccessToken)) {
    return {
      ok: false,
      error: "userAccessToken is required",
      code: "MISSING_REQUIRED_FIELDS",
    };
  }
  return { ok: true, value: { userAccessToken: raw.userAccessToken.trim() } };
}

export const handler = async (
  event: APIGatewayProxyEvent,
): Promise<APIGatewayProxyResult> =>
  handleAccount(event, async () => {
    const body = readAccountBody(event);
    if (!body.ok) return body.response;

    const parsed = parseBody(body.value);
    if (!parsed.ok) return validationError(parsed);

    try {
      const pages = await listAllPages(parsed.value.userAccessToken);
      return createSuccessResponse(pages);
    } catch (error) {
      if (error instanceof MessengerGraphError) {
        const status = error.status >= 400 && error.status < 600 ? error.status : 502;
        return createErrorResponse(error.message, status >= 500 ? 502 : status, {
          code: error.code ?? "GRAPH_ERROR",
        });
      }
      throw error;
    }
  });
