import { accountPk, invoiceSk } from "../account/keys";
import { isSupportedFiscalCountry, validateFiscalId } from "../fiscal/fiscal";
import { PaymentItem } from "../payments/types";
import { centsToDollars, computeInvoiceAmounts } from "./amounts";
import {
  AsappAmbiente,
  AsappConfig,
  AsappFacturaV2,
  consultarSri,
  createFactura,
  ecuadorTimestamp,
  getAsappSettings,
  getEstado,
} from "./asapp";
import { createInvoice, getInvoice, updateInvoice } from "./store";
import { InvoiceItem, InvoiceStatus } from "./types";

/** An invoice left in `emitting` this long means the Lambda died mid-POST. */
export const EMITTING_STALE_MS = 10 * 60 * 1000;
/** ~24 h of 5-minute polls before a submitted invoice is handed to a person. */
export const MAX_STATUS_CHECKS = 288;
/** Asapp v2 alias for SRI code 20, "otros con utilización del sistema financiero". */
const PAYMENT_METHOD = "otros";

const SRI_REJECTED_WORKFLOWS = new Set(["NoAutorizado", "Devuelto", "Rechazado"]);

/**
 * Logged with a fixed prefix so a CloudWatch metric filter can alarm on it.
 * Every invoice that needs a person goes through here.
 */
function flagForReview(invoice: Pick<InvoiceItem, "accountId" | "clientTransactionId">, code: string, detail: string): void {
  console.error(
    `[invoice] ATTENTION ${code} account=${invoice.accountId} payment=${invoice.clientTransactionId}: ${detail}`,
  );
}

// ── Building ──────────────────────────────────────────────────────────

/**
 * Builds the invoice for an approved payment. Data problems produce an
 * invoice already in `requires_action`, so the payment is never silently lost.
 */
export function buildInvoice(payment: PaymentItem, now = new Date()): InvoiceItem {
  const timestamp = now.toISOString();
  const customer = payment.customer ?? {
    fiscalCountry: "",
    fiscalId: "",
    name: "",
    email: "",
  };
  const amounts = computeInvoiceAmounts(
    typeof payment.amount === "number" ? payment.amount : 0,
    customer.fiscalCountry,
  );

  let errorCode: string | null = null;
  let error: string | null = null;
  if (!payment.customer) {
    errorCode = "MISSING_CUSTOMER";
    error = "Payment has no customer billing snapshot";
  } else if (!isSupportedFiscalCountry(customer.fiscalCountry)) {
    errorCode = "UNSUPPORTED_FISCAL_COUNTRY";
    error = `Fiscal country ${customer.fiscalCountry || "(empty)"} is not supported`;
  } else if (!validateFiscalId(customer.fiscalCountry, customer.fiscalId).ok) {
    errorCode = "INVALID_FISCAL_ID";
    error = `Fiscal id ${customer.fiscalId || "(empty)"} is not valid`;
  } else if (!(amounts.subtotalCents > 0)) {
    errorCode = "INVALID_AMOUNT";
    error = `Payment amount ${payment.amount} is not a positive number`;
  } else if (
    typeof payment.chargedAmountCents === "number" &&
    payment.chargedAmountCents !== amounts.totalCents
  ) {
    errorCode = "AMOUNT_MISMATCH";
    error = `Payphone charged ${payment.chargedAmountCents} cents but the invoice total is ${amounts.totalCents} cents`;
  }

  return {
    PK: accountPk(payment.accountId),
    SK: invoiceSk(payment.clientTransactionId),
    entityType: "INVOICE",
    accountId: payment.accountId,
    clientTransactionId: payment.clientTransactionId,
    status: errorCode ? "requires_action" : "queued",
    customer,
    description: payment.description || "Servicio Respondi",
    ...amounts,
    payphoneTransactionId: payment.payphoneTransactionId ?? null,
    ambiente: null,
    comprobanteId: null,
    claveAcceso: null,
    numeroComprobante: null,
    estadoWorkflow: null,
    estadoGeneral: null,
    numeroAutorizacion: null,
    fechaAutorizacion: null,
    motivoRechazo: null,
    errorCode,
    error,
    checks: 0,
    emittingAt: null,
    submittedAt: null,
    createdAt: timestamp,
    updatedAt: timestamp,
  };
}

export function buildAsappRequest(
  invoice: InvoiceItem,
  config: AsappConfig,
  ambiente: AsappAmbiente,
  now = new Date(),
): AsappFacturaV2 {
  const infoAdicional = [{ nombre: "Referencia", valor: invoice.clientTransactionId }];
  if (invoice.payphoneTransactionId) {
    infoAdicional.push({ nombre: "Transaccion Payphone", valor: String(invoice.payphoneTransactionId) });
  }
  return {
    tipo: "factura",
    ambiente,
    establecimiento: config.establecimiento,
    puntoEmision: config.puntoEmision,
    fecha: ecuadorTimestamp(now),
    cliente: {
      identificacion: invoice.customer.fiscalId,
      nombre: invoice.customer.name,
      ...(invoice.customer.email && { email: invoice.customer.email }),
    },
    items: [
      {
        codigo: "RESPONDI",
        descripcion: invoice.description,
        cantidad: 1,
        precioUnitario: centsToDollars(invoice.subtotalCents),
        iva: invoice.ivaRate === 15 ? "15" : "0",
      },
    ],
    pagos: [{ metodo: PAYMENT_METHOD, total: centsToDollars(invoice.totalCents) }],
    infoAdicional,
  };
}

// ── Flow ──────────────────────────────────────────────────────────────

export interface InvoiceContext {
  config: AsappConfig;
  now?: () => Date;
}

/** Stream entry point: create the invoice for an approved payment and try to send it. */
export async function invoicePayment(payment: PaymentItem, ctx: InvoiceContext): Promise<void> {
  const invoice = buildInvoice(payment, ctx.now?.() ?? new Date());
  const created = await createInvoice(invoice);
  if (!created) {
    console.log(`[invoice] Invoice already exists for payment ${payment.clientTransactionId}`);
    return;
  }
  if (invoice.status === "requires_action") {
    flagForReview(invoice, invoice.errorCode ?? "UNKNOWN", invoice.error ?? "");
    return;
  }
  await emitInvoice(invoice, ctx);
}

/** Poller entry point: move one pending invoice forward. */
export async function advanceInvoice(
  accountId: string,
  clientTransactionId: string,
  ctx: InvoiceContext,
): Promise<InvoiceStatus | null> {
  const invoice = await getInvoice(accountId, clientTransactionId);
  if (!invoice) {
    console.warn(`[invoice] Pending entry without invoice: ${accountId}#${clientTransactionId}`);
    return null;
  }
  switch (invoice.status) {
    case "queued":
      return emitInvoice(invoice, ctx);
    case "emitting":
      return recoverStaleEmitting(invoice, ctx);
    case "submitted":
      return checkInvoice(invoice, ctx);
    default:
      return invoice.status;
  }
}

/**
 * Sends a queued invoice to Asapp. Only a definite answer moves it forward:
 * a POST whose outcome is unknown is never retried, because Asapp would
 * assign a new secuencial and the customer would get two invoices.
 */
export async function emitInvoice(invoice: InvoiceItem, ctx: InvoiceContext): Promise<InvoiceStatus> {
  const { config } = ctx;
  const now = ctx.now?.() ?? new Date();
  const settings = await getAsappSettings(config.secretName);
  if (!settings) {
    console.warn(`[invoice] Asapp API key not configured; ${invoice.clientTransactionId} stays queued`);
    return "queued";
  }

  const locked = await updateInvoice(invoice.accountId, invoice.clientTransactionId, "queued", {
    status: "emitting",
    emittingAt: now.toISOString(),
    ambiente: settings.ambiente,
  });
  if (!locked) return "emitting";

  const result = await createFactura(
    settings,
    buildAsappRequest(invoice, config, settings.ambiente, now),
  );
  const move = (fields: Parameters<typeof updateInvoice>[3]) =>
    updateInvoice(invoice.accountId, invoice.clientTransactionId, "emitting", fields);

  if (result.kind === "ok" && typeof result.body.comprobanteId === "number") {
    await move({
      status: "submitted",
      comprobanteId: result.body.comprobanteId,
      claveAcceso: result.body.claveAcceso,
      numeroComprobante: result.body.numeroComprobante,
      estadoWorkflow: result.body.estado,
      submittedAt: now.toISOString(),
      errorCode: null,
      error: null,
    });
    console.log(
      `[invoice] Submitted ${invoice.clientTransactionId} as ${result.body.numeroComprobante} (comprobante ${result.body.comprobanteId})`,
    );
    return "submitted";
  }

  if (result.kind === "rejected" && result.status === 401) {
    // Bad or revoked key: Asapp created nothing, safe to send again later.
    await move({ status: "queued", errorCode: "ASAPP_UNAUTHORIZED", error: "Asapp rejected the API key" });
    console.error(`[invoice] Asapp rejected the API key; ${invoice.clientTransactionId} back to queued`);
    return "queued";
  }

  let errorCode: string;
  let error: string;
  if (result.kind === "rejected") {
    errorCode = String(result.body?.errorCode ?? `HTTP_${result.status}`);
    error = String(result.body?.error ?? result.body?.title ?? `Asapp returned ${result.status}`);
  } else if (result.kind === "ok") {
    errorCode = String(result.body.errorCode ?? "ASAPP_ERROR");
    error = String(result.body.error ?? "Asapp accepted the request without a comprobanteId");
  } else {
    errorCode = "AMBIGUOUS_SUBMISSION";
    error = `Unknown outcome (${result.status ?? "no response"}): ${result.message}. Search the Asapp portal for Referencia ${invoice.clientTransactionId} before re-emitting.`;
  }
  await move({ status: "requires_action", errorCode, error });
  flagForReview(invoice, errorCode, error);
  return "requires_action";
}

async function recoverStaleEmitting(invoice: InvoiceItem, ctx: InvoiceContext): Promise<InvoiceStatus> {
  const now = (ctx.now?.() ?? new Date()).getTime();
  const since = invoice.emittingAt ? Date.parse(invoice.emittingAt) : 0;
  if (now - since < EMITTING_STALE_MS) return "emitting";
  const error = `Stuck in emitting since ${invoice.emittingAt}. Search the Asapp portal for Referencia ${invoice.clientTransactionId} before re-emitting.`;
  const moved = await updateInvoice(invoice.accountId, invoice.clientTransactionId, "emitting", {
    status: "requires_action",
    errorCode: "AMBIGUOUS_SUBMISSION",
    error,
  });
  if (moved) flagForReview(invoice, "AMBIGUOUS_SUBMISSION", error);
  return "requires_action";
}

/** Polls Asapp for a submitted invoice. Timeout is not final: it asks Asapp to re-query the SRI. */
export async function checkInvoice(invoice: InvoiceItem, ctx: InvoiceContext): Promise<InvoiceStatus> {
  const { config } = ctx;
  const settings = await getAsappSettings(config.secretName);
  if (!settings || invoice.comprobanteId === null) return "submitted";
  const id = invoice.comprobanteId;
  const checks = invoice.checks + 1;
  const move = (fields: Parameters<typeof updateInvoice>[3]) =>
    updateInvoice(invoice.accountId, invoice.clientTransactionId, "submitted", { checks, ...fields });

  const stillWaiting = async (fields: Parameters<typeof updateInvoice>[3] = {}): Promise<InvoiceStatus> => {
    if (checks >= MAX_STATUS_CHECKS) {
      const error = `Not authorized after ${checks} checks (last workflow ${fields.estadoWorkflow ?? invoice.estadoWorkflow})`;
      await move({ ...fields, status: "requires_action", errorCode: "STUCK", error });
      flagForReview(invoice, "STUCK", error);
      return "requires_action";
    }
    await move(fields);
    return "submitted";
  };

  const estado = await getEstado(settings, id);
  if (estado.kind !== "ok") {
    console.warn(`[invoice] Status check failed for comprobante ${id}:`, JSON.stringify(estado));
    return stillWaiting();
  }
  const body = estado.body;
  const common = {
    estadoWorkflow: body.estadoWorkflow,
    estadoGeneral: body.estadoGeneral,
    motivoRechazo: body.motivoRechazo ?? null,
  };

  if (body.estadoGeneral === "Finalizado") {
    await move({
      ...common,
      status: "authorized",
      numeroAutorizacion: body.numeroAutorizacion,
      fechaAutorizacion: body.fechaAutorizacion,
    });
    console.log(`[invoice] Authorized ${invoice.clientTransactionId} (${invoice.numeroComprobante})`);
    return "authorized";
  }
  if (body.estadoGeneral === "Anulado") {
    await move({ ...common, status: "annulled" });
    return "annulled";
  }
  if (body.estadoGeneral === "RequiereAccion") {
    if (body.estadoWorkflow !== "Timeout") {
      const error = body.motivoRechazo ?? `SRI workflow ${body.estadoWorkflow}`;
      await move({ ...common, status: "rejected", errorCode: body.estadoWorkflow, error });
      flagForReview(invoice, `SRI_${body.estadoWorkflow}`, error);
      return "rejected";
    }
    // This account has no automatic re-query at Asapp: ask for one.
    const sri = await consultarSri(settings, id);
    if (sri.kind === "ok") {
      const nuevo = sri.body.estadoNuevo ?? "";
      if (nuevo === "Autorizado") {
        await move({
          ...common,
          estadoWorkflow: nuevo,
          estadoGeneral: "Finalizado",
          status: "authorized",
          numeroAutorizacion: sri.body.numeroAutorizacion,
          fechaAutorizacion: sri.body.fechaAutorizacion,
        });
        return "authorized";
      }
      if (SRI_REJECTED_WORKFLOWS.has(nuevo)) {
        const error = `SRI re-query returned ${nuevo}`;
        await move({ ...common, estadoWorkflow: nuevo, status: "rejected", errorCode: nuevo, error });
        flagForReview(invoice, `SRI_${nuevo}`, error);
        return "rejected";
      }
    } else {
      console.warn(`[invoice] consultar-sri failed for comprobante ${id}:`, JSON.stringify(sri));
    }
    return stillWaiting(common);
  }
  return stillWaiting(common);
}
