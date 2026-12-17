/**
 * @openapi
 * /account/payments/prepare:
 *   post:
 *     operationId: preparePayment
 *     summary: Prepare a Payphone subscription payment
 *     description: |
 *       Generates a clientTransactionId and returns the configuration needed
 *       to render the Payphone "Cajita de Pagos" widget in subscription mode.
 *       Saves a pending payment record with a 1-hour TTL, including the
 *       pre-IVA amount and a copy of the account's fiscal data. When the
 *       payment is approved an electronic invoice is issued automatically.
 *       Returns 400 FISCAL_DATA_REQUIRED if the profile has no valid
 *       fiscalCountry/fiscalId.
 *     tags: [Payments]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [planName, frequency]
 *             properties:
 *               planName:
 *                 type: string
 *               frequency:
 *                 type: string
 *                 enum: [monthly, annual]
 *     responses:
 *       "200":
 *         description: Payment preparation config
 *       "400":
 *         $ref: "#/components/responses/BadRequest"
 *       "401":
 *         $ref: "#/components/responses/Unauthorized"
 *       "404":
 *         $ref: "#/components/responses/NotFound"
 *       "409":
 *         description: Plan already active
 */
import { APIGatewayProxyEvent, APIGatewayProxyResult } from "aws-lambda";
import { GetCommand } from "@aws-sdk/lib-dynamodb";
import {
  handleAccount,
  notFound,
  readAccountBody,
  validationError,
} from "../../../../utils/account/http";
import { defaultStore } from "../../../../utils/account/store";
import {
  PLANS_PK,
  PLANS_SK,
  generateClientTransactionId,
} from "../../../../utils/account/keys";
import { AccountPlan, FieldError, PlanFrequency } from "../../../../utils/account/types";
import { isNonEmptyString } from "../../../../utils/http/body";
import {
  createErrorResponse,
  createSuccessResponse,
} from "../../../../utils/http/response";
import { getDocumentClient, requireTableName } from "../../../../utils/dynamo/client";
import { getPayphoneSecrets } from "../../../../utils/payments/secrets";
import { createPendingPayment } from "../../../../utils/payments/store";
import { isSupportedFiscalCountry, validateFiscalId } from "../../../../utils/fiscal/fiscal";

const FREQUENCY_LABEL: Record<PlanFrequency, string> = {
  monthly: "mensual",
  annual: "anual",
};

const VALID_FREQUENCIES: PlanFrequency[] = ["monthly", "annual"];

function parseBody(
  raw: Record<string, unknown>,
): { ok: true; value: { planName: string; frequency: PlanFrequency } } | FieldError {
  if (!isNonEmptyString(raw.planName)) {
    return { ok: false, error: "planName is required", code: "MISSING_REQUIRED_FIELDS" };
  }
  if (!isNonEmptyString(raw.frequency) || !VALID_FREQUENCIES.includes(raw.frequency as PlanFrequency)) {
    return { ok: false, error: "frequency must be 'monthly' or 'annual'", code: "INVALID_FREQUENCY" };
  }
  return {
    ok: true,
    value: { planName: raw.planName.trim(), frequency: raw.frequency.trim() as PlanFrequency },
  };
}

export const handler = async (
  event: APIGatewayProxyEvent,
): Promise<APIGatewayProxyResult> =>
  handleAccount(event, async ({ accountId }) => {
    const body = readAccountBody(event);
    if (!body.ok) return body.response;

    const parsed = parseBody(body.value);
    if (!parsed.ok) return validationError(parsed);

    // 1. Load Payphone secrets
    const secrets = await getPayphoneSecrets();

    // 2. Load plans catalog
    const doc = getDocumentClient();
    const tableName = requireTableName();
    const plansResult = await doc.send(
      new GetCommand({
        TableName: tableName,
        Key: { PK: PLANS_PK, SK: PLANS_SK },
      }),
    );
    const plans = (plansResult.Item as Record<string, unknown> | undefined)?.plans;
    if (!Array.isArray(plans)) {
      return createErrorResponse("Plans catalog not configured", 500, {
        code: "INTERNAL_ERROR",
      });
    }

    // 3. Find plan by name + frequency
    const plan = plans.find(
      (p: unknown) =>
        p !== null &&
        typeof p === "object" &&
        (p as AccountPlan).name === parsed.value.planName &&
        (p as AccountPlan).frequency === parsed.value.frequency,
    ) as AccountPlan | undefined;

    if (!plan) {
      return createErrorResponse("Plan not found", 400, { code: "PLAN_NOT_FOUND" });
    }

    if (!plan.payphonePlanId) {
      return createErrorResponse("Plan does not have Payphone billing configured", 400, {
        code: "PLAN_NOT_CONFIGURED",
      });
    }

    // 4. Load profile
    const profile = await defaultStore().getProfile(accountId);
    if (!profile) return notFound("Account profile not found", "ACCOUNT_NOT_FOUND");

    // 5. Check plan not already active
    if (
      profile.plan &&
      profile.plan.name === parsed.value.planName &&
      profile.plan.frequency === parsed.value.frequency
    ) {
      return createErrorResponse("This plan is already active on your account", 409, {
        code: "PLAN_ALREADY_ACTIVE",
      });
    }

    // 6. Every payment is invoiced, so the account needs valid fiscal data first
    const fiscalCountry = profile.fiscalCountry;
    const fiscalId =
      fiscalCountry && isSupportedFiscalCountry(fiscalCountry) && profile.fiscalId
        ? validateFiscalId(fiscalCountry, profile.fiscalId)
        : null;
    if (!fiscalCountry || !fiscalId || !fiscalId.ok) {
      return createErrorResponse(
        "A valid fiscal country and RUC/cédula are required before paying",
        400,
        { code: "FISCAL_DATA_REQUIRED" },
      );
    }

    if (!(typeof plan.price === "number" && plan.price > 0)) {
      return createErrorResponse("Plan price is not configured", 500, {
        code: "PLAN_NOT_CONFIGURED",
      });
    }

    // 7. Generate clientTransactionId and save pending payment
    const clientTransactionId = generateClientTransactionId(accountId);
    await createPendingPayment({
      accountId,
      clientTransactionId,
      amount: plan.price,
      description: `Suscripción Respondi - Plan ${plan.name} (${FREQUENCY_LABEL[plan.frequency]})`,
      planName: parsed.value.planName,
      frequency: parsed.value.frequency,
      customer: {
        fiscalCountry,
        fiscalId: fiscalId.value,
        name: profile.businessName,
        email: profile.email,
      },
    });

    // 8. Return widget config
    return createSuccessResponse({
      clientTransactionId,
      payphoneToken: secrets.token,
      storeId: secrets.storeId,
      payphonePlanId: plan.payphonePlanId,
      currency: "USD",
    });
  });
