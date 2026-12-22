# Project Context

This repository is the **Respondi backend**: an AWS CDK application written in TypeScript. It uses one stack per environment (`RespondiBeStack-development`, `RespondiBeStack-staging`, `RespondiBeStack-production`), Lambda + API Gateway for HTTP, and Cognito for auth.

## Lambdas

`src/lambdas/` — path-based layout (e.g. `auth/signup/post/`). One handler per folder; each `index.ts` exports `handler`. Shared code lives in `src/lambdas/utils/` and is copied into each handler bundle at build time.

## Infrastructure

CDK entry in `bin/respondi-be.ts`. Constructs live in `bin/lib/`. Keep a single stack per environment. Add new routes on the Rest API in that stack.

## Account

Same AWS account as Milos (`725921554236`, region `us-east-2`, CLI profile `aws-milos-pet-club`). Deploy only `RespondiBeStack-*`. Do not deploy, import, or modify `MilosClubBeStack-*`.

## Layers

Extra npm libraries that are not in the Node.js 22 runtime go in the node-modules layer (`scripts/build-node-modules-layer.js`, `bin/lib/node-modules-layer.ts`). `@aws-sdk/*` stays external.

## Build

`npm run build:all` compiles handlers into `dist/lambdas` and installs the layer into `dist/layers/node-modules`. CDK deploys those artifacts.

## Database

DynamoDB single table `RespondiBe-{env}` (`PK`, `SK`, TTL `expiresAt`). The account id is the Cognito `sub` from the access token, never a path, query, or body field. Item types:

- `PROFILE` — business profile
- `PHONE#{e164}` — unique phone lookup
- `ADDR#` — address
- `PROD#` — product
- `FAQ#` — FAQ (limit is the plan's `faqsCap`: 10 basic, 20 pro/gold)
- Short-lived `CONVERSATION#{accountId}#{senderKey}` (SK = creation ISO time) — last 6 messaging turns; `expiresAt` = createdAt + 1 hour. `senderKey` is E.164 phone for WhatsApp, PSID for Messenger.
- Short-lived `BLOCK#{quietKey}#{otherKey}` (SK = `ACTIVE`) — after business B auto-replies to A, blocks A from auto-replying to B for 1 hour. Also written for 1 hour when the owner replies by hand from the WhatsApp Business app (coexistence echo), with `ownerMessageAt`; each manual reply starts a fresh hour, replacing the earlier pause
- Short-lived `LASTIN#{businessKey}#{customerKey}` (SK = `LATEST`) — WhatsApp time of the customer's last message, 1 hour. An owner echo sent within 10 seconds of it and longer than 40 characters is the app's automatic greeting/away message (Meta does not flag them): it does nothing, neither pausing the bot nor lifting a pause. Shorter or slower echoes are manual replies
- `ACC#/MESSENGER` — Messenger connection (pageId, pageName, pageAccessToken)
- `PAGE#{pageId}` (SK = `ACCOUNT`) — unique page lookup (page ID → accountId)
- `ACC#/INSTAGRAM` — Instagram connection (igUserId, igUsername, pageId, pageAccessToken)
- `IG#{igUserId}` (SK = `ACCOUNT`) — unique Instagram lookup (IG user ID → accountId)
- `PLANS` (PK = `PLANS`, SK = `PLANS`) — catalog of available subscription plans
- `PAY#{clientTransactionId}` — payment: pre-IVA `amount`, `description`, optional `planName`/`frequency`, and a `customer` snapshot (fiscal data, name, email) taken at creation. Becoming `approved` triggers invoicing
- `INV#{clientTransactionId}` — electronic invoice for that payment (one per payment; the conditional create is the idempotency guard)
- `INVOICE_PENDING` (SK = `{accountId}#{clientTransactionId}`) — index of invoices not yet final, read by the invoice poller

Profile tracks `messagesCount` per UTC month; the webhook enforces the plan's `messagesCap` (one per reply, simulations excluded). There is no separate conversation cap. Business hours live on the profile or on each address, depending on `scheduleMode`. Do not add RDS or Prisma.

## Auth

Cognito email/password plus Google ID-token sign-in. Login identity lives on the Cognito user (`custom:authProvider`, `custom:providerSubject`). The business profile, catalog, and FAQs live in DynamoDB. Email is copied from Cognito and is not editable.

## Meta Webhook (WhatsApp + Messenger)

Public `GET|POST /api/webhooks/meta`. Unified Meta webhook serving WhatsApp, Messenger, and Instagram channels. GET echoes Meta `hub.challenge` after verify-token check. POST validates `X-Hub-Signature-256` then dispatches to the appropriate channel adapter based on the `object` field (`whatsapp_business_account` or `page`). Shared pipeline: resolve account → classify intent → load context → generate reply → send via channel API. Credentials are in Secrets Manager `RespondiBeStack-{env}-whatsapp-webhook` (`verifyToken`, `appSecret`, `appId`, optional env `accessToken`); Lambdas get `META_WEBHOOK_SECRET_NAME` only. Protect with API Gateway method throttling and a regional WAF IP rate limit on that path. Do not put Cognito on this route.

## WhatsApp Connect

Authenticated `POST /api/account/whatsapp/connect` completes Meta Embedded Signup (exchange `code`, subscribe WABA, optional phone register, store `ACC#/WHATSAPP` with business token + ids, sync profile phone). `GET|DELETE /api/account/whatsapp` for status/disconnect. Webhook send prefers the per-account token when present.

## Messenger Connect

Authenticated `POST /api/account/messenger/connect` completes Facebook Login flow (exchange user access token for Page Access Token, subscribe page to webhooks, store `ACC#/MESSENGER` with page token + ids). `GET|DELETE /api/account/messenger` for status/disconnect. Messenger channel adapter fully implemented. Account resolution via `PAGE#{pageId}` lookup. Send API: `POST /{pageId}/messages` with per-account Page Access Token.

## Instagram Connect

Authenticated `POST /api/account/instagram/connect` links the Instagram business account associated with a Facebook Page (fetches IG user ID + username via Graph API, stores `ACC#/INSTAGRAM` with page token + ids). `GET|DELETE /api/account/instagram` for status/disconnect. Instagram DM adapter fully implemented. Account resolution via `IG#{igUserId}` lookup. Send API: `POST /{igUserId}/messages` with the same Page Access Token used for Messenger.

## Electronic Invoicing (Asapp / SRI)

Every payment that becomes `approved` gets an SRI invoice through Asapp (`docs/facturacionElectronica/`). The profile requires `fiscalCountry` (only `EC` today) and `fiscalId` (cédula/RUC, validated with the SRI check-digit algorithm in `utils/fiscal`). Prepare-payment refuses accounts without valid fiscal data. Amounts are pre-IVA; Ecuador adds 15% IVA (half-up to the cent). Payment method on the invoice: `otros`.

- `invoices/stream` — DynamoDB stream consumer filtered to PAYMENT → approved; creates `INV#` and POSTs to Asapp v2. Failed records go to a DLQ.
- `invoices/poll` — every 5 minutes: sends `queued` invoices, polls `submitted` ones, calls `consultar-sri` on Timeout (no automatic re-query on this Asapp account).
- A POST whose outcome is unknown is never retried (Asapp would assign a new secuencial): the invoice goes to `requires_action`. Search the Asapp portal by `Referencia` (= clientTransactionId) before re-emitting by hand. Anything needing a person is logged as `[invoice] ATTENTION`.
- Emission is always on in every environment; test vs. production mode is set outside the code. Secrets Manager `RespondiBeStack-{env}-asapp` holds `apiKey`, `baseUrl` and `ambiente` (`pruebas` | `produccion`); edit it to switch, no deploy needed. Development/staging point to the test host (`pruebas`); production points to `https://electronic-api.asapp.com.ec` with `ambiente: produccion` (warm Lambdas cache it until they recycle). While `apiKey` is `REPLACE_ME`, invoices stay queued. Never change a secret's `generateSecretString` in CDK: CloudFormation regenerates the value and wipes keys set in the console (this happened once to the Asapp secrets).

## Analytics (PostHog)

Server-side events go to PostHog from the production stack only (`ANALYTICS_ENABLED=true` is set by CDK for production). Secrets Manager `RespondiBeStack-{env}-posthog` holds `projectKey` and `host`; while `projectKey` is `REPLACE_ME`, nothing is sent. Every event uses the account id (Cognito `sub`) as `distinct_id` and as the `business` group key, matching the frontend.

- **Stream events** (`utils/analytics/stream-events.ts`), sent from the `account-summary` stream Lambda (the table already has two stream consumers, the AWS-recommended maximum, so do not add a third): business created/deleted, subscription started/changed/ended, checkout created/expired, payment approved/declined, channel connected/disconnected, business content added/removed, and business group properties.
- **Message events** (`utils/analytics/message-events.ts`): one `message_processed` per inbound message from the Meta webhook pipeline, with `outcome` (`replied`, `fallback_sent`, `not_business_related`, `cap_reached`, `no_plan`, `reply_blocked`, `error` + `failed_step`), channel, answer sources and `is_simulation`.
- **Privacy:** allowlisted entity types and hand-picked properties only. Never send names, emails, phones, fiscal ids, tokens, customer sender keys, message text or AI reasons. Conversations, reply blocks and lookups are never mapped. The public demo account (`+593980000000`) is excluded.
- Sending is fail-open with a short timeout; analytics must never block a reply or fail a stream batch.
- History: `pnpm run backfill:posthog -- --env production` (dry run; add `--send`).

## Swagger

Public `GET /api/swagger` (UI) and `GET /api/swagger/swagger.json`. Built from `openapi:generate` into `src/lambdas/ops/swagger/get/openapi.json` and copied into the Lambda bundle at build time.

## Constraints

- Do not add Express, Fastify, or any other HTTP server framework. All APIs are served only via API Gateway and Lambda.
- Do not add RDS or Prisma.
- Do not deploy, import, or modify `MilosClubBeStack-*`.
