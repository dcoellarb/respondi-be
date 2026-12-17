const DEFAULT_GRAPH_VERSION = "v21.0";

function graphVersion(): string {
  return process.env.MESSENGER_GRAPH_API_VERSION?.trim() || DEFAULT_GRAPH_VERSION;
}

function graphUrl(path: string, query?: Record<string, string>): string {
  const base = `https://graph.facebook.com/${graphVersion()}${path}`;
  if (!query) return base;
  const params = new URLSearchParams(query);
  return `${base}?${params.toString()}`;
}

export class MessengerGraphError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
  ) {
    super(message);
    this.name = "MessengerGraphError";
  }
}

async function readGraphJson(response: Response): Promise<Record<string, unknown>> {
  const text = await response.text();
  let parsed: unknown;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = null;
  }
  if (!response.ok) {
    const errorObj =
      parsed && typeof parsed === "object" && !Array.isArray(parsed)
        ? (parsed as { error?: { message?: string; code?: number } }).error
        : undefined;
    const message = errorObj?.message ?? text.slice(0, 500) ?? response.statusText;
    const code = errorObj?.code ? String(errorObj.code) : undefined;
    throw new MessengerGraphError(
      `Graph API error (${response.status}): ${message}`,
      response.status,
      code,
    );
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new MessengerGraphError("Graph API returned non-JSON response", 502);
  }
  return parsed as Record<string, unknown>;
}

/**
 * Finds a page in a list of Graph API page objects by ID.
 */
function findPageById(
  pages: unknown[],
  pageId: string,
): { id: string; name?: string; access_token?: string } | undefined {
  return pages.find(
    (p: unknown) =>
      p !== null && typeof p === "object" && String((p as Record<string, unknown>).id) === pageId,
  ) as { id: string; name?: string; access_token?: string } | undefined;
}

/**
 * Gets the Page Access Token and page name for a specific page.
 *
 * First tries `GET /me/accounts` (pages the user is a direct admin of).
 * If the page is not found (common when managed through a Business Portfolio),
 * falls back to `GET /me/businesses` → `GET /{businessId}/owned_pages` to
 * find pages owned by the user's Business Portfolios.
 *
 * Requires `pages_show_list`; the Business Portfolio fallback also needs
 * `business_management`.
 */
export async function fetchPageAccessToken(input: {
  pageId: string;
  userAccessToken: string;
}): Promise<{ pageAccessToken: string; pageName: string }> {
  // 1. Try direct pages first (GET /me/accounts)
  const meUrl = graphUrl("/me/accounts", {
    fields: "id,name,access_token",
    access_token: input.userAccessToken,
  });
  const meData = await readGraphJson(await fetch(meUrl));
  const directPages = Array.isArray(meData.data) ? meData.data : [];
  let page = findPageById(directPages, input.pageId);

  // 2. If not found, check Business Portfolio pages
  if (!page) {
    page = await fetchPageFromBusinessPortfolios(input.userAccessToken, input.pageId);
  }

  if (!page) {
    throw new MessengerGraphError(
      "Page not found. Ensure the user is an admin of this page and granted pages_show_list permission.",
      404,
      "PAGE_NOT_FOUND",
    );
  }

  const pageAccessToken = typeof page.access_token === "string" ? page.access_token : "";
  const pageName = typeof page.name === "string" ? page.name : "";

  if (!pageAccessToken) {
    throw new MessengerGraphError(
      "Could not obtain Page Access Token. Ensure the user has pages_messaging permission on this page.",
      403,
      "PAGE_TOKEN_MISSING",
    );
  }

  return { pageAccessToken, pageName };
}

/**
 * Lists all pages the user can access, combining direct pages and
 * Business Portfolio-owned pages.  Returns `{ id, name }` only
 * (no access tokens — those are fetched separately on connect).
 */
export async function listAllPages(
  userAccessToken: string,
): Promise<{ id: string; name: string }[]> {
  // 1. Direct pages
  const meUrl = graphUrl("/me/accounts", {
    fields: "id,name",
    access_token: userAccessToken,
  });
  const meData = await readGraphJson(await fetch(meUrl));
  const directPages = Array.isArray(meData.data) ? meData.data : [];

  const seen = new Set<string>();
  const result: { id: string; name: string }[] = [];
  for (const p of directPages) {
    const pg = p as Record<string, unknown>;
    const id = String(pg.id ?? "");
    if (id && !seen.has(id)) {
      seen.add(id);
      result.push({ id, name: String(pg.name ?? "") });
    }
  }

  // 2. Business Portfolio pages
  const bizPages = await fetchAllBusinessPortfolioPages(userAccessToken);
  for (const bp of bizPages) {
    if (!seen.has(bp.id)) {
      seen.add(bp.id);
      result.push({ id: bp.id, name: bp.name });
    }
  }
  return result;
}

/**
 * Searches all Business Portfolios the user has access to for a specific page.
 */
async function fetchPageFromBusinessPortfolios(
  userAccessToken: string,
  pageId: string,
): Promise<{ id: string; name?: string; access_token?: string } | undefined> {
  let businessIds: string[];
  try {
    businessIds = await fetchBusinessIds(userAccessToken);
  } catch {
    // business_management not granted or no businesses — that's fine
    return undefined;
  }

  for (const bizId of businessIds) {
    try {
      const url = graphUrl(`/${encodeURIComponent(bizId)}/owned_pages`, {
        fields: "id,name,access_token",
        access_token: userAccessToken,
      });
      const data = await readGraphJson(await fetch(url));
      const pages = Array.isArray(data.data) ? data.data : [];
      const page = findPageById(pages, pageId);
      if (page) return page;
    } catch {
      // Skip businesses that error (permissions, etc.)
    }
  }
  return undefined;
}

/**
 * Fetches all pages from all Business Portfolios (id + name only).
 */
async function fetchAllBusinessPortfolioPages(
  userAccessToken: string,
): Promise<{ id: string; name: string }[]> {
  let businessIds: string[];
  try {
    businessIds = await fetchBusinessIds(userAccessToken);
  } catch {
    return [];
  }

  const result: { id: string; name: string }[] = [];
  for (const bizId of businessIds) {
    try {
      const url = graphUrl(`/${encodeURIComponent(bizId)}/owned_pages`, {
        fields: "id,name",
        access_token: userAccessToken,
      });
      const data = await readGraphJson(await fetch(url));
      const pages = Array.isArray(data.data) ? data.data : [];
      for (const p of pages) {
        const pg = p as Record<string, unknown>;
        result.push({ id: String(pg.id ?? ""), name: String(pg.name ?? "") });
      }
    } catch {
      // Skip businesses that error
    }
  }
  return result;
}

/**
 * Returns the IDs of all Business Portfolios the user has access to.
 */
async function fetchBusinessIds(userAccessToken: string): Promise<string[]> {
  const url = graphUrl("/me/businesses", {
    fields: "id",
    access_token: userAccessToken,
  });
  const data = await readGraphJson(await fetch(url));
  const businesses = Array.isArray(data.data) ? data.data : [];
  return businesses
    .map((b: unknown) =>
      b !== null && typeof b === "object" ? String((b as Record<string, unknown>).id ?? "") : "",
    )
    .filter((id: string) => id.length > 0);
}

/**
 * Subscribes a Facebook Page to our app's webhook for messaging events.
 *
 * POST /{pageId}/subscribed_apps?subscribed_fields=messages&access_token={pageAccessToken}
 */
export async function subscribePageToApp(input: {
  pageId: string;
  pageAccessToken: string;
}): Promise<void> {
  const url = graphUrl(
    `/${encodeURIComponent(input.pageId)}/subscribed_apps`,
    {
      subscribed_fields: "messages",
      access_token: input.pageAccessToken,
    },
  );
  const data = await readGraphJson(
    await fetch(url, { method: "POST" }),
  );
  if (data.success !== true) {
    throw new MessengerGraphError(
      "Failed to subscribe page to app webhooks",
      502,
      "SUBSCRIBE_FAILED",
    );
  }
}
