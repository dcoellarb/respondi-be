/**
 * @openapi
 * /account/messenger/connect:
 *   post:
 *     operationId: connectMessenger
 *     summary: Connect a Facebook Page for Messenger auto-reply
 *     description: |
 *       Exchanges a Facebook user access token for a long-lived Page Access Token,
 *       subscribes the page to the app's webhook for `messages` events, and stores
 *       the connection on the account.
 *
 *       Frontend must complete Facebook Login with `pages_messaging` permission,
 *       list the user's pages, and send the chosen page ID along with the user
 *       access token.
 *     tags: [Account]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: "#/components/schemas/MessengerConnectRequest"
 *     responses:
 *       "200":
 *         description: Messenger connected
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               required: [data]
 *               properties:
 *                 data:
 *                   $ref: "#/components/schemas/MessengerConnection"
 *       "400":
 *         $ref: "#/components/responses/BadRequest"
 *       "401":
 *         $ref: "#/components/responses/Unauthorized"
 *       "409":
 *         $ref: "#/components/responses/Conflict"
 *       "502":
 *         description: Meta Graph API error
 */
import { APIGatewayProxyEvent, APIGatewayProxyResult } from "aws-lambda";
import {
  handleAccount,
  notFound,
  readAccountBody,
  validationError,
} from "../../../utils/account/http";
import { defaultStore } from "../../../utils/account/store";
import { FieldError } from "../../../utils/account/types";
import { isNonEmptyString } from "../../../utils/http/body";
import {
  createErrorResponse,
  createSuccessResponse,
} from "../../../utils/http/response";
import { saveMessengerConnection } from "../../../utils/messenger/connection-store";
import {
  fetchPageAccessToken,
  MessengerGraphError,
  subscribePageToApp,
} from "../../../utils/messenger/graph-api";

function parseConnectBody(
  raw: Record<string, unknown>,
):
  | { ok: true; value: { userAccessToken: string; pageId: string } }
  | FieldError {
  if (!isNonEmptyString(raw.userAccessToken)) {
    return {
      ok: false,
      error: "userAccessToken is required",
      code: "MISSING_REQUIRED_FIELDS",
    };
  }
  if (!isNonEmptyString(raw.pageId)) {
    return {
      ok: false,
      error: "pageId is required",
      code: "MISSING_REQUIRED_FIELDS",
    };
  }

  return {
    ok: true,
    value: {
      userAccessToken: raw.userAccessToken.trim(),
      pageId: raw.pageId.trim(),
    },
  };
}

export const handler = async (
  event: APIGatewayProxyEvent,
): Promise<APIGatewayProxyResult> =>
  handleAccount(event, async ({ accountId }) => {
    const body = readAccountBody(event);
    if (!body.ok) return body.response;

    const parsed = parseConnectBody(body.value);
    if (!parsed.ok) return validationError(parsed);

    const profile = await defaultStore().getProfile(accountId);
    if (!profile) return notFound("Account profile not found", "ACCOUNT_NOT_FOUND");

    // Check the page is not already linked to a different account
    const existingOwner = await defaultStore().findAccountIdByPageId(parsed.value.pageId);
    if (existingOwner && existingOwner !== accountId) {
      return createErrorResponse(
        "This Facebook Page is already linked to another account",
        409,
        { code: "PAGE_IN_USE" },
      );
    }

    try {
      // 1. Get Page Access Token and page name
      const { pageAccessToken, pageName } = await fetchPageAccessToken({
        pageId: parsed.value.pageId,
        userAccessToken: parsed.value.userAccessToken,
      });

      // 2. Subscribe page to our app's webhook for messages
      await subscribePageToApp({
        pageId: parsed.value.pageId,
        pageAccessToken,
      });

      // 3. Store connection (ACC#/MESSENGER + PAGE# lookup)
      const connection = await saveMessengerConnection({
        accountId,
        pageId: parsed.value.pageId,
        pageName,
        pageAccessToken,
      });

      return createSuccessResponse(connection);
    } catch (error) {
      if (error instanceof MessengerGraphError) {
        const status = error.status >= 400 && error.status < 600 ? error.status : 502;
        return createErrorResponse(error.message, status >= 500 ? 502 : status, {
          code: error.code ?? "MESSENGER_GRAPH_ERROR",
        });
      }
      throw error;
    }
  });
