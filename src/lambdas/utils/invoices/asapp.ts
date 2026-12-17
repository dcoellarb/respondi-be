import {
  GetSecretValueCommand,
  SecretsManagerClient,
} from "@aws-sdk/client-secrets-manager";

/**
 * Asapp electronic invoicing API (SRI Ecuador). See docs/facturacionElectronica.
 * Creation is async: POST returns 202 with ids, then the status is polled.
 */

export type AsappAmbiente = "pruebas" | "produccion";

/** Fixed per deployment (Lambda environment). */
export interface AsappConfig {
  establecimiento: string;
  puntoEmision: string;
  secretName: string;
}

/**
 * Connection settings, read from the Asapp secret so test vs. production mode
 * is switched in Secrets Manager, not in code:
 * { "apiKey": "asapp_...", "baseUrl": "https://electronic-api-dev.asapp.com.ec", "ambiente": "pruebas" }
 */
export interface AsappSettings {
  apiKey: string;
  baseUrl: string;
  ambiente: AsappAmbiente;
}

// Fallback only: every secret sets baseUrl explicitly. Development and staging use the
// test host; the production secret points to https://electronic-api.asapp.com.ec with
// ambiente "produccion" and needs the production apiKey (Asapp prod portal, with the
// signing certificate uploaded there and the starting secuencial agreed with Asapp).
export const DEFAULT_ASAPP_BASE_URL = "https://electronic-api-dev.asapp.com.ec";
export const DEFAULT_ASAPP_AMBIENTE: AsappAmbiente = "pruebas";

export function asappConfig(): AsappConfig {
  const required = (name: string): string => {
    const value = process.env[name]?.trim();
    if (!value) throw new Error(`${name} is not configured`);
    return value;
  };
  return {
    establecimiento: required("ASAPP_ESTABLECIMIENTO"),
    puntoEmision: required("ASAPP_PUNTO_EMISION"),
    secretName: required("ASAPP_SECRET_NAME"),
  };
}

let secretsClient: SecretsManagerClient | undefined;
let cachedSettings: AsappSettings | undefined;

export function resetAsappSecretCache(): void {
  cachedSettings = undefined;
  secretsClient = undefined;
}

/** Parses the secret JSON. Returns null while apiKey is missing or the REPLACE_ME placeholder. */
export function parseAsappSettings(secretString: string | undefined): AsappSettings | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(secretString ?? "");
  } catch {
    throw new Error("Asapp secret must be JSON");
  }
  const record =
    parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  const text = (key: string): string =>
    typeof record[key] === "string" ? (record[key] as string).trim() : "";

  const apiKey = text("apiKey");
  if (!apiKey || apiKey === "REPLACE_ME") return null;
  const ambiente = text("ambiente") || DEFAULT_ASAPP_AMBIENTE;
  if (ambiente !== "pruebas" && ambiente !== "produccion") {
    throw new Error(`Asapp secret ambiente must be pruebas or produccion, got ${ambiente}`);
  }
  return {
    apiKey,
    baseUrl: (text("baseUrl") || DEFAULT_ASAPP_BASE_URL).replace(/\/+$/, ""),
    ambiente,
  };
}

/** Returns the connection settings, or null while the API key is not configured. */
export async function getAsappSettings(secretName: string): Promise<AsappSettings | null> {
  if (cachedSettings) return cachedSettings;
  if (!secretsClient) secretsClient = new SecretsManagerClient({});
  const result = await secretsClient.send(new GetSecretValueCommand({ SecretId: secretName }));
  const settings = parseAsappSettings(result.SecretString);
  if (settings) cachedSettings = settings;
  return settings;
}

// ── Requests ──────────────────────────────────────────────────────────

export interface AsappFacturaV2 {
  tipo: "factura";
  ambiente: AsappAmbiente;
  establecimiento: string;
  puntoEmision: string;
  fecha: string;
  cliente: { identificacion: string; nombre: string; email?: string; direccion?: string };
  items: Array<{
    codigo?: string;
    descripcion: string;
    cantidad: number;
    precioUnitario: number;
    iva: "15" | "0" | "5" | "exento" | "no_objeto";
    descuento?: number;
  }>;
  pagos: Array<{ metodo: string; total: number }>;
  infoAdicional?: Array<{ nombre: string; valor: string }>;
}

export interface AsappCreateResponse {
  comprobanteId: number | null;
  claveAcceso: string | null;
  numeroComprobante: string | null;
  estado: string;
  error: string | null;
  errorCode: string | null;
}

export interface AsappEstado {
  comprobanteId: number;
  estadoWorkflow: string;
  estadoGeneral: "EnProceso" | "Finalizado" | "RequiereAccion" | "Anulado" | string;
  numeroAutorizacion: string | null;
  fechaAutorizacion: string | null;
  motivoRechazo: string | null;
}

export interface AsappConsultaSri {
  estadoSri: string | null;
  estadoAnterior: string | null;
  estadoNuevo: string | null;
  actualizado: boolean;
  numeroAutorizacion: string | null;
  fechaAutorizacion: string | null;
}

/**
 * Outcome of an HTTP call. `kind: "unknown"` means we cannot tell whether
 * Asapp acted on the request (network error, timeout, 5xx).
 */
export type AsappResult<T> =
  | { kind: "ok"; status: number; body: T }
  | { kind: "rejected"; status: number; body: Record<string, unknown> | null }
  | { kind: "unknown"; status: number | null; message: string };

const TIMEOUT_MS = 15_000;

async function call<T>(
  settings: AsappSettings,
  method: "GET" | "POST",
  path: string,
  body?: unknown,
): Promise<AsappResult<T>> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(`${settings.baseUrl}${path}`, {
      method,
      headers: {
        "X-Api-Key": settings.apiKey,
        Accept: "application/json",
        ...(body !== undefined && { "Content-Type": "application/json" }),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
    const text = await response.text();
    let parsed: unknown = null;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      parsed = null;
    }
    const record =
      parsed && typeof parsed === "object" && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : null;
    if (response.status >= 500) {
      return { kind: "unknown", status: response.status, message: text.slice(0, 500) };
    }
    if (response.ok) {
      if (!record) {
        return { kind: "unknown", status: response.status, message: "Non-JSON success body" };
      }
      return { kind: "ok", status: response.status, body: record as T };
    }
    return { kind: "rejected", status: response.status, body: record };
  } catch (error) {
    const message =
      error instanceof Error && error.name === "AbortError"
        ? "Request timed out"
        : error instanceof Error
          ? error.message
          : String(error);
    return { kind: "unknown", status: null, message };
  } finally {
    clearTimeout(timer);
  }
}

export function createFactura(
  settings: AsappSettings,
  request: AsappFacturaV2,
): Promise<AsappResult<AsappCreateResponse>> {
  return call(settings, "POST", "/api/v2/api/comprobantes", request);
}

export function getEstado(
  settings: AsappSettings,
  comprobanteId: number,
): Promise<AsappResult<AsappEstado>> {
  return call(settings, "GET", `/api/v1/comprobantes/${comprobanteId}/estado`);
}

export function consultarSri(
  settings: AsappSettings,
  comprobanteId: number,
): Promise<AsappResult<AsappConsultaSri>> {
  return call(settings, "POST", `/api/v1/comprobantes/${comprobanteId}/consultar-sri`);
}

/** ISO 8601 timestamp in Ecuador time (UTC-5, no DST), e.g. 2026-07-08T10:30:00-05:00. */
export function ecuadorTimestamp(now = new Date()): string {
  const shifted = new Date(now.getTime() - 5 * 60 * 60 * 1000);
  return `${shifted.toISOString().slice(0, 19)}-05:00`;
}
