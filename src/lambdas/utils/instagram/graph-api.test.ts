import {
  fetchInstagramBusinessAccount,
  InstagramGraphError,
} from "./graph-api";

describe("fetchInstagramBusinessAccount", () => {
  const fetchMock = jest.fn();

  beforeEach(() => {
    fetchMock.mockReset();
    global.fetch = fetchMock as unknown as typeof fetch;
  });

  function respond(body: unknown, status = 200) {
    fetchMock.mockResolvedValue({
      ok: status >= 200 && status < 300,
      status,
      json: async () => body,
      text: async () => JSON.stringify(body),
    });
  }

  it("reads the Page's instagram_business_account", async () => {
    respond({
      id: "111222333",
      instagram_business_account: { id: "17841400123456789", username: "circuitfit" },
    });

    await expect(
      fetchInstagramBusinessAccount({ pageId: "111222333", pageAccessToken: "tok" }),
    ).resolves.toEqual({ igUserId: "17841400123456789", igUsername: "circuitfit" });

    const url = new URL(fetchMock.mock.calls[0][0]);
    expect(url.pathname).toMatch(/\/111222333$/);
    expect(url.searchParams.get("fields")).toBe("instagram_business_account{id,username}");
    expect(url.searchParams.get("access_token")).toBe("tok");
  });

  it("throws IG_NOT_FOUND when the Page has no linked Instagram account", async () => {
    respond({ id: "111222333" });

    const error = await fetchInstagramBusinessAccount({
      pageId: "111222333",
      pageAccessToken: "tok",
    }).catch((e) => e);

    expect(error).toBeInstanceOf(InstagramGraphError);
    expect(error.status).toBe(404);
    expect(error.code).toBe("IG_NOT_FOUND");
  });
});
