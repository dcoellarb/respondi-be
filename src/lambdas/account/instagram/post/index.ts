/**
 * @openapi
 * /account/instagram/connect:
 *   post:
 *     operationId: connectInstagram
 *     summary: Connect an Instagram business account for DM auto-reply
 *     description: |
 *       Exchanges a Facebook user access token for a Page Access Token, looks up
 *       the Instagram business account linked to the chosen Facebook Page, and
 *       stores the connection on the account.
 *
 *       Frontend must complete Facebook Login with `pages_show_list`,
 *       `pages_read_engagement`, `pages_manage_metadata`, `instagram_basic` and
 *       `instagram_manage_messages`, list pages, and send the chosen page ID
 *       along with the user access token. The Page is subscribed to the app's
 *       webhooks so Instagram DMs reach Respondi.
 *     tags: [Account]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: "#/components/schemas/InstagramConnectRequest"
 *     responses:
 *       "200":
 *         description: Instagram connected
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               required: [data]
 *               properties:
 *                 data:
 *                   $ref: "#/components/schemas/InstagramConnection"
 *       "400":
 *         $ref: "#/components/responses/BadRequest"
 *       "401":
 *         $ref: "#/components/responses/Unauthorized"
 *       "404":
 *         $ref: "#/components/responses/NotFound"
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
import { saveInstagramConnection } from "../../../utils/instagram/connection-store";
import {
  fetchInstagramBusinessAccount,
  InstagramGraphError,
} from "../../../utils/instagram/graph-api";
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

    try {
      // 1. Get Page Access Token from user token (same as Messenger connect)
      const { pageAccessToken } = await fetchPageAccessToken({
        pageId: parsed.value.pageId,
        userAccessToken: parsed.value.userAccessToken,
      });

      // 2. Get the Instagram business account linked to the Facebook Page
      const { igUserId, igUsername } = await fetchInstagramBusinessAccount({
        pageId: parsed.value.pageId,
        pageAccessToken,
      });

      // 3. Check the IG account is not already linked to a different account
      const existingOwner = await defaultStore().findAccountIdByIgUserId(igUserId);
      if (existingOwner && existingOwner !== accountId) {
        return createErrorResponse(
          "This Instagram account is already linked to another account",
          409,
          { code: "INSTAGRAM_IN_USE" },
        );
      }

      // 4. Subscribe the Page to the app: Instagram DM webhooks are delivered
      //    through the linked Page's subscription (needs pages_manage_metadata).
      await subscribePageToApp({
        pageId: parsed.value.pageId,
        pageAccessToken,
      });

      // 5. Store connection (ACC#/INSTAGRAM + IG# lookup)
      const connection = await saveInstagramConnection({
        accountId,
        igUserId,
        igUsername,
        pageId: parsed.value.pageId,
        pageAccessToken,
      });

      return createSuccessResponse(connection);
    } catch (error) {
      if (error instanceof InstagramGraphError) {
        const status = error.status >= 400 && error.status < 600 ? error.status : 502;
        return createErrorResponse(error.message, status >= 500 ? 502 : status, {
          code: error.code ?? "INSTAGRAM_GRAPH_ERROR",
        });
      }
      if (error instanceof MessengerGraphError) {
        const status = error.status >= 400 && error.status < 600 ? error.status : 502;
        return createErrorResponse(error.message, status >= 500 ? 502 : status, {
          code: error.code ?? "GRAPH_ERROR",
        });
      }
      throw error;
    }
  });
