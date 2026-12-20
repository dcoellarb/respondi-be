/**
 * @openapi
 * /webhooks/meta:
 *   post:
 *     operationId: receiveMetaWebhook
 *     summary: Receive Meta webhook events (WhatsApp + Messenger)
 *     description: |-
 *       Unified Meta webhook receiver. Accepts WhatsApp Cloud API and Messenger
 *       Platform webhook POSTs. Validates X-Hub-Signature-256 with Secrets Manager
 *       `appSecret` (shared by both channels).
 *
 *       Dispatches to the appropriate channel adapter based on the `object` field:
 *       - `whatsapp_business_account` → WhatsApp adapter
 *       - `page` → Messenger adapter (not yet implemented)
 *
 *       The processing pipeline is shared: resolve account, classify intent with
 *       Nova Micro, load Dynamo context, generate reply with Nova Pro, persist
 *       conversation, send via the channel's outbound API.
 *
 *       Verified Meta deliveries are always answered with 200, even when no reply
 *       is sent (off-topic, monthly cap, errors, delivery receipts, redeliveries),
 *       because Meta redelivers anything else for days. Those bodies are
 *       `{ skipped: true, reason | error }`. The error codes below apply only to
 *       simulator requests (`isSimulation`) and to requests that fail the secret,
 *       JSON or signature checks. Each message id is handled once, and only replies
 *       actually sent count against the plan's messagesCap.
 *     tags: [Webhooks]
 *     parameters:
 *       - name: X-Hub-Signature-256
 *         in: header
 *         required: false
 *         description: |-
 *           Meta webhook signature (`sha256=` + hex HMAC-SHA256 of the raw body). Required
 *           once Secrets Manager `appSecret` is a real value; optional while it is REPLACE_ME.
 *         schema:
 *           type: string
 *           example: sha256=0f33d19b24cad5b296d44458b10928c067806de10e206d65b7a1e0004da35496
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [object, entry]
 *             properties:
 *               object:
 *                 type: string
 *                 enum: [whatsapp_business_account, page]
 *               entry:
 *                 type: array
 *                 items:
 *                   type: object
 *               isSimulation:
 *                 type: boolean
 *                 description: |-
 *                   Respondi test harness only. When true, runs the full reply pipeline but
 *                   does not call the channel send API. Meta webhooks omit this field.
 *               startClean:
 *                 type: boolean
 *                 description: |-
 *                   Respondi test harness only. When true, deletes any existing conversation
 *                   for the sender before processing so history starts empty.
 *                   Meta webhooks omit this field.
 *     responses:
 *       "200":
 *         description: Webhook accepted; includes the channel-specific outbound message body
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               required: [channelMessage]
 *               properties:
 *                 channelMessage:
 *                   type: object
 *                   description: Channel-specific outbound payload (WhatsApp Cloud API or Messenger Send API)
 *       "400":
 *         description: Invalid payload, unsupported channel, or missing message content
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               required: [error]
 *               properties:
 *                 error:
 *                   type: string
 *       "401":
 *         description: Missing or invalid signature
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               required: [error]
 *               properties:
 *                 error:
 *                   type: string
 *       "403":
 *         description: Webhook secret is not configured
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               required: [error]
 *               properties:
 *                 error:
 *                   type: string
 *       "404":
 *         description: No account owns the business identifier in the payload
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               required: [error]
 *               properties:
 *                 error:
 *                   type: string
 *       "422":
 *         description: |-
 *           Message is not business-related, or it is business-related but account
 *           data cannot answer it (no outbound message is produced).
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               required: [error]
 *               properties:
 *                 error:
 *                   type: string
 *       "429":
 *         description: Monthly message quota (plan messagesCap) exceeded
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               required: [error]
 *               properties:
 *                 error:
 *                   type: string
 */
import { APIGatewayProxyEvent, APIGatewayProxyResult } from "aws-lambda";
import { processInboundMessage } from "../../../utils/messaging/pipeline";
import { ChannelAdapter } from "../../../utils/messaging/types";
import { whatsappAdapter } from "../../../utils/whatsapp/adapter";
import { messengerAdapter } from "../../../utils/messenger/adapter";
import { instagramAdapter } from "../../../utils/instagram/adapter";

const adapters: ChannelAdapter[] = [whatsappAdapter, messengerAdapter, instagramAdapter];

export const handler = async (
  event: APIGatewayProxyEvent,
): Promise<APIGatewayProxyResult> => processInboundMessage(event, adapters);
