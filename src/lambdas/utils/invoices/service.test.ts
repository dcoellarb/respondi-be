import { computeInvoiceAmounts } from "./amounts";
import {
  AsappConfig,
  AsappSettings,
  consultarSri,
  createFactura,
  ecuadorTimestamp,
  getAsappSettings,
  getEstado,
  parseAsappSettings,
} from "./asapp";
import {
  MAX_STATUS_CHECKS,
  advanceInvoice,
  buildAsappRequest,
  buildInvoice,
  checkInvoice,
  emitInvoice,
  invoicePayment,
} from "./service";
import { createInvoice, getInvoice, updateInvoice } from "./store";
import { InvoiceItem } from "./types";
import { PaymentItem } from "../payments/types";

jest.mock("./store", () => ({
  createInvoice: jest.fn(),
  getInvoice: jest.fn(),
  updateInvoice: jest.fn(),
}));

jest.mock("./asapp", () => {
  const actual = jest.requireActual("./asapp");
  return {
    ...actual,
    getAsappSettings: jest.fn(),
    createFactura: jest.fn(),
    getEstado: jest.fn(),
    consultarSri: jest.fn(),
  };
});

const config: AsappConfig = {
  establecimiento: "001",
  puntoEmision: "001",
  secretName: "secret",
};
const settings: AsappSettings = {
  apiKey: "asapp_key",
  baseUrl: "https://asapp.test",
  ambiente: "pruebas",
};
const NOW = new Date("2026-12-17T15:30:00.000Z");
const ctx = { config, now: () => NOW };

function payment(overrides: Partial<PaymentItem> = {}): PaymentItem {
  return {
    PK: "ACC#acc-1",
    SK: "PAY#rsp-1",
    entityType: "PAYMENT",
    accountId: "acc-1",
    clientTransactionId: "rsp-1",
    amount: 19.9,
    currency: "USD",
    description: "Suscripción Respondi - Plan Pro (mensual)",
    planName: "Pro",
    frequency: "monthly",
    customer: {
      fiscalCountry: "EC",
      fiscalId: "0102981693001",
      name: "Ada Gym",
      email: "ada@example.com",
    },
    status: "approved",
    payphoneTransactionId: 555,
    authorizationCode: "AUTH",
    createdAt: NOW.toISOString(),
    updatedAt: NOW.toISOString(),
    ...overrides,
  };
}

function invoice(overrides: Partial<InvoiceItem> = {}): InvoiceItem {
  return { ...buildInvoice(payment(), NOW), ...overrides };
}

beforeEach(() => {
  jest.resetAllMocks();
  (getAsappSettings as jest.Mock).mockResolvedValue(settings);
  (updateInvoice as jest.Mock).mockResolvedValue(true);
});

describe("amounts", () => {
  it("adds 15% IVA for Ecuador, rounding half up to the cent", () => {
    expect(computeInvoiceAmounts(10, "EC")).toEqual({
      ivaRate: 15,
      subtotalCents: 1000,
      ivaCents: 150,
      totalCents: 1150,
    });
    // 19.90 * 15% = 2.985 → 2.99
    expect(computeInvoiceAmounts(19.9, "EC").ivaCents).toBe(299);
  });

  it("charges no IVA outside Ecuador", () => {
    expect(computeInvoiceAmounts(19.9, "US")).toMatchObject({ ivaCents: 0, totalCents: 1990 });
  });

  it("formats dates in Ecuador time", () => {
    expect(ecuadorTimestamp(NOW)).toBe("2026-12-17T10:30:00-05:00");
  });
});

describe("parseAsappSettings", () => {
  it("reads key, URL and ambiente from the secret", () => {
    expect(
      parseAsappSettings(
        JSON.stringify({ apiKey: "k", baseUrl: "https://electronic-api.asapp.com.ec/", ambiente: "produccion" }),
      ),
    ).toEqual({ apiKey: "k", baseUrl: "https://electronic-api.asapp.com.ec", ambiente: "produccion" });
  });

  it("defaults to the Asapp test API and returns null for a placeholder key", () => {
    expect(parseAsappSettings(JSON.stringify({ apiKey: "k" }))).toEqual({
      apiKey: "k",
      baseUrl: "https://electronic-api-dev.asapp.com.ec",
      ambiente: "pruebas",
    });
    expect(parseAsappSettings(JSON.stringify({ apiKey: "REPLACE_ME" }))).toBeNull();
    expect(() => parseAsappSettings(JSON.stringify({ apiKey: "k", ambiente: "prod" }))).toThrow();
  });
});

describe("buildInvoice", () => {
  it("queues a valid payment with amounts computed from the pre-IVA amount", () => {
    const built = buildInvoice(payment(), NOW);
    expect(built).toMatchObject({
      SK: "INV#rsp-1",
      status: "queued",
      subtotalCents: 1990,
      ivaCents: 299,
      totalCents: 2289,
      errorCode: null,
    });
  });

  it("holds invoices with a dummy fiscal id for review", () => {
    const built = buildInvoice(
      payment({ customer: { ...payment().customer, fiscalId: "PENDIENTE" } }),
      NOW,
    );
    expect(built.status).toBe("requires_action");
    expect(built.errorCode).toBe("INVALID_FISCAL_ID");
  });

  it("holds invoices when Payphone charged a different total", () => {
    expect(buildInvoice(payment({ chargedAmountCents: 1990 }), NOW).errorCode).toBe(
      "AMOUNT_MISMATCH",
    );
    expect(buildInvoice(payment({ chargedAmountCents: 2289 }), NOW).status).toBe("queued");
  });

  it("holds legacy payments without a customer snapshot", () => {
    const legacy = payment();
    delete (legacy as Partial<PaymentItem>).customer;
    expect(buildInvoice(legacy, NOW).errorCode).toBe("MISSING_CUSTOMER");
  });
});

describe("buildAsappRequest", () => {
  it("builds a v2 factura paid with 'otros'", () => {
    expect(buildAsappRequest(invoice(), config, "pruebas", NOW)).toEqual({
      tipo: "factura",
      ambiente: "pruebas",
      establecimiento: "001",
      puntoEmision: "001",
      fecha: "2026-12-17T10:30:00-05:00",
      cliente: { identificacion: "0102981693001", nombre: "Ada Gym", email: "ada@example.com" },
      items: [
        {
          codigo: "RESPONDI",
          descripcion: "Suscripción Respondi - Plan Pro (mensual)",
          cantidad: 1,
          precioUnitario: 19.9,
          iva: "15",
        },
      ],
      pagos: [{ metodo: "otros", total: 22.89 }],
      infoAdicional: [
        { nombre: "Referencia", valor: "rsp-1" },
        { nombre: "Transaccion Payphone", valor: "555" },
      ],
    });
  });
});

describe("invoicePayment", () => {
  it("does nothing more when the invoice already exists", async () => {
    (createInvoice as jest.Mock).mockResolvedValue(false);
    await invoicePayment(payment(), ctx);
    expect(createFactura).not.toHaveBeenCalled();
  });

  it("creates and sends a new invoice", async () => {
    (createInvoice as jest.Mock).mockResolvedValue(true);
    (createFactura as jest.Mock).mockResolvedValue({
      kind: "ok",
      status: 202,
      body: { comprobanteId: 7, claveAcceso: "123", numeroComprobante: "001-001-000000007", estado: "Generado" },
    });
    await invoicePayment(payment(), ctx);
    expect(createFactura).toHaveBeenCalledTimes(1);
    expect(updateInvoice).toHaveBeenLastCalledWith(
      "acc-1",
      "rsp-1",
      "emitting",
      expect.objectContaining({ status: "submitted", comprobanteId: 7 }),
    );
  });

  it("never sends an invoice that needs review", async () => {
    (createInvoice as jest.Mock).mockResolvedValue(true);
    jest.spyOn(console, "error").mockImplementation(() => undefined);
    await invoicePayment(payment({ amount: 0 }), ctx);
    expect(createFactura).not.toHaveBeenCalled();
  });
});

describe("emitInvoice", () => {
  it("keeps the invoice queued while the API key is a placeholder", async () => {
    (getAsappSettings as jest.Mock).mockResolvedValue(null);
    expect(await emitInvoice(invoice(), ctx)).toBe("queued");
    expect(createFactura).not.toHaveBeenCalled();
  });

  it("does not POST when another worker holds the lock", async () => {
    (updateInvoice as jest.Mock).mockResolvedValue(false);
    expect(await emitInvoice(invoice(), ctx)).toBe("emitting");
    expect(createFactura).not.toHaveBeenCalled();
  });

  it("puts the invoice back in the queue when Asapp rejects the key", async () => {
    (createFactura as jest.Mock).mockResolvedValue({ kind: "rejected", status: 401, body: null });
    jest.spyOn(console, "error").mockImplementation(() => undefined);
    expect(await emitInvoice(invoice(), ctx)).toBe("queued");
  });

  it("flags validation errors with Asapp's errorCode", async () => {
    (createFactura as jest.Mock).mockResolvedValue({
      kind: "rejected",
      status: 422,
      body: { errorCode: "CONSUMIDOR_FINAL_LIMITE_EXCEDIDO", error: "Total > 50" },
    });
    jest.spyOn(console, "error").mockImplementation(() => undefined);
    expect(await emitInvoice(invoice(), ctx)).toBe("requires_action");
    expect(updateInvoice).toHaveBeenLastCalledWith(
      "acc-1",
      "rsp-1",
      "emitting",
      expect.objectContaining({ errorCode: "CONSUMIDOR_FINAL_LIMITE_EXCEDIDO" }),
    );
  });

  it("never retries a POST with an unknown outcome", async () => {
    (createFactura as jest.Mock).mockResolvedValue({ kind: "unknown", status: null, message: "Request timed out" });
    jest.spyOn(console, "error").mockImplementation(() => undefined);
    expect(await emitInvoice(invoice(), ctx)).toBe("requires_action");
    expect(updateInvoice).toHaveBeenLastCalledWith(
      "acc-1",
      "rsp-1",
      "emitting",
      expect.objectContaining({ status: "requires_action", errorCode: "AMBIGUOUS_SUBMISSION" }),
    );
  });
});

describe("checkInvoice", () => {
  const submitted = () => invoice({ status: "submitted", comprobanteId: 7, checks: 2 });
  const estado = (body: Record<string, unknown>) =>
    (getEstado as jest.Mock).mockResolvedValue({ kind: "ok", status: 200, body });

  it("marks the invoice authorized when Asapp is Finalizado", async () => {
    estado({ estadoGeneral: "Finalizado", estadoWorkflow: "Autorizado", numeroAutorizacion: "N", fechaAutorizacion: "F" });
    expect(await checkInvoice(submitted(), ctx)).toBe("authorized");
    expect(updateInvoice).toHaveBeenCalledWith(
      "acc-1",
      "rsp-1",
      "submitted",
      expect.objectContaining({ status: "authorized", numeroAutorizacion: "N", checks: 3 }),
    );
  });

  it("asks the SRI again on Timeout", async () => {
    estado({ estadoGeneral: "RequiereAccion", estadoWorkflow: "Timeout" });
    (consultarSri as jest.Mock).mockResolvedValue({
      kind: "ok",
      status: 200,
      body: { estadoNuevo: "Autorizado", numeroAutorizacion: "N2", fechaAutorizacion: "F2" },
    });
    expect(await checkInvoice(submitted(), ctx)).toBe("authorized");
    expect(consultarSri).toHaveBeenCalledWith(settings, 7);
  });

  it("keeps waiting when the SRI re-query is still inconclusive", async () => {
    estado({ estadoGeneral: "RequiereAccion", estadoWorkflow: "Timeout" });
    (consultarSri as jest.Mock).mockResolvedValue({ kind: "ok", status: 200, body: { estadoNuevo: "Timeout" } });
    expect(await checkInvoice(submitted(), ctx)).toBe("submitted");
  });

  it("marks SRI rejections as rejected", async () => {
    estado({ estadoGeneral: "RequiereAccion", estadoWorkflow: "NoAutorizado", motivoRechazo: "[52] ERROR EN DIFERENCIAS" });
    jest.spyOn(console, "error").mockImplementation(() => undefined);
    expect(await checkInvoice(submitted(), ctx)).toBe("rejected");
    expect(consultarSri).not.toHaveBeenCalled();
  });

  it("hands the invoice to a person after too many checks", async () => {
    estado({ estadoGeneral: "EnProceso", estadoWorkflow: "Enviado" });
    jest.spyOn(console, "error").mockImplementation(() => undefined);
    expect(await checkInvoice(invoice({ status: "submitted", comprobanteId: 7, checks: 1 }), ctx)).toBe("submitted");
    expect(
      await checkInvoice(invoice({ status: "submitted", comprobanteId: 7, checks: MAX_STATUS_CHECKS - 1 }), ctx),
    ).toBe("requires_action");
  });
});

describe("advanceInvoice", () => {
  it("flags an invoice stuck in emitting", async () => {
    (getInvoice as jest.Mock).mockResolvedValue(
      invoice({ status: "emitting", emittingAt: new Date(NOW.getTime() - 11 * 60 * 1000).toISOString() }),
    );
    jest.spyOn(console, "error").mockImplementation(() => undefined);
    expect(await advanceInvoice("acc-1", "rsp-1", ctx)).toBe("requires_action");
  });

  it("leaves a recent emitting invoice alone", async () => {
    (getInvoice as jest.Mock).mockResolvedValue(
      invoice({ status: "emitting", emittingAt: new Date(NOW.getTime() - 60 * 1000).toISOString() }),
    );
    expect(await advanceInvoice("acc-1", "rsp-1", ctx)).toBe("emitting");
    expect(updateInvoice).not.toHaveBeenCalled();
  });
});
