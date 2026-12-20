import { buildBatchBody, captureServerEvents } from "./client";
import { parseAnalyticsSecret, resetAnalyticsConfigCache } from "./config";
import { businessEvent, deterministicUuid } from "./events";

const send = jest.fn();
jest.mock("@aws-sdk/client-secrets-manager", () => ({
  SecretsManagerClient: jest.fn(() => ({ send })),
  GetSecretValueCommand: jest.fn((input) => ({ input })),
}));

const fetchMock = jest.fn();
global.fetch = fetchMock as unknown as typeof fetch;

const event = businessEvent("sub-1", "payment_approved", { amount: 19, empty: undefined });

describe("analytics client", () => {
  const env = process.env;

  beforeEach(() => {
    process.env = { ...env };
    resetAnalyticsConfigCache();
    send.mockReset();
    fetchMock.mockReset();
  });

  afterAll(() => {
    process.env = env;
  });

  it("builds a PostHog batch body without undefined properties", () => {
    const body = buildBatchBody("phc_key", [event]);
    expect(body).toEqual({
      api_key: "phc_key",
      batch: [
        {
          event: "payment_approved",
          distinct_id: "sub-1",
          properties: {
            amount: 19,
            source: "backend",
            $groups: { business: "sub-1" },
          },
        },
      ],
    });
    expect(buildBatchBody("k", [event], true)).toMatchObject({ historical_migration: true });
  });

  it("sends nothing when analytics is disabled", async () => {
    process.env.ANALYTICS_ENABLED = "false";
    process.env.POSTHOG_SECRET_NAME = "s";
    await expect(captureServerEvents([event])).resolves.toBe(false);
    expect(send).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sends nothing while the secret is a placeholder", async () => {
    process.env.ANALYTICS_ENABLED = "true";
    process.env.POSTHOG_SECRET_NAME = "s";
    send.mockResolvedValue({ SecretString: JSON.stringify({ projectKey: "REPLACE_ME" }) });
    await expect(captureServerEvents([event])).resolves.toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("picks up a key set after a placeholder was read, within minutes", async () => {
    process.env.ANALYTICS_ENABLED = "true";
    process.env.POSTHOG_SECRET_NAME = "s";
    const now = jest.spyOn(Date, "now").mockReturnValue(1_000_000);
    send.mockResolvedValue({ SecretString: JSON.stringify({ projectKey: "REPLACE_ME" }) });
    await expect(captureServerEvents([event])).resolves.toBe(false);

    send.mockResolvedValue({ SecretString: JSON.stringify({ projectKey: "phc_real" }) });
    fetchMock.mockResolvedValue({ ok: true, status: 200 });
    now.mockReturnValue(1_000_000 + 60_000); // 1 min later: still waiting
    await expect(captureServerEvents([event])).resolves.toBe(false);
    expect(send).toHaveBeenCalledTimes(1);

    now.mockReturnValue(1_000_000 + 6 * 60_000); // 6 min later: re-read
    await expect(captureServerEvents([event])).resolves.toBe(true);
    expect(send).toHaveBeenCalledTimes(2);
    now.mockRestore();
  });

  it("posts to the batch endpoint when enabled", async () => {
    process.env.ANALYTICS_ENABLED = "true";
    process.env.POSTHOG_SECRET_NAME = "s";
    send.mockResolvedValue({
      SecretString: JSON.stringify({ projectKey: "phc_real", host: "https://us.i.posthog.com/" }),
    });
    fetchMock.mockResolvedValue({ ok: true, status: 200 });

    await expect(captureServerEvents([event])).resolves.toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://us.i.posthog.com/batch/");
    expect(JSON.parse(init.body).api_key).toBe("phc_real");
  });

  it("never throws when PostHog fails", async () => {
    process.env.ANALYTICS_ENABLED = "true";
    process.env.POSTHOG_SECRET_NAME = "s";
    send.mockResolvedValue({ SecretString: JSON.stringify({ projectKey: "phc_real" }) });
    fetchMock.mockRejectedValue(new Error("network down"));
    await expect(captureServerEvents([event])).resolves.toBe(false);

    fetchMock.mockResolvedValue({ ok: false, status: 500 });
    await expect(captureServerEvents([event])).resolves.toBe(false);
  });

  it("never throws when the secret cannot be read", async () => {
    process.env.ANALYTICS_ENABLED = "true";
    process.env.POSTHOG_SECRET_NAME = "s";
    send.mockRejectedValue(new Error("AccessDenied"));
    await expect(captureServerEvents([event])).resolves.toBe(false);
  });
});

describe("parseAnalyticsSecret", () => {
  it("defaults the host and rejects placeholders or bad JSON", () => {
    expect(parseAnalyticsSecret(JSON.stringify({ projectKey: "phc_x" }))).toEqual({
      projectKey: "phc_x",
      host: "https://us.i.posthog.com",
    });
    expect(parseAnalyticsSecret(JSON.stringify({ projectKey: "REPLACE_ME" }))).toBeNull();
    expect(parseAnalyticsSecret("not json")).toBeNull();
    expect(parseAnalyticsSecret(undefined)).toBeNull();
  });
});

describe("deterministicUuid", () => {
  it("is stable and UUID-shaped", () => {
    const a = deterministicUuid("evt-1:payment_approved");
    expect(a).toBe(deterministicUuid("evt-1:payment_approved"));
    expect(a).not.toBe(deterministicUuid("evt-2:payment_approved"));
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });
});
