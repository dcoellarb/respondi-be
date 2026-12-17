const DEFAULT_GRAPH_VERSION = "v21.0";

function graphVersion(): string {
  return process.env.INSTAGRAM_GRAPH_API_VERSION?.trim() || DEFAULT_GRAPH_VERSION;
}

function graphUrl(path: string, query?: Record<string, string>): string {
  const base = `https://graph.facebook.com/${graphVersion()}${path}`;
  if (!query) return base;
  const params = new URLSearchParams(query);
  return `${base}?${params.toString()}`;
}

export class InstagramGraphError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
  ) {
    super(message);
    this.name = "InstagramGraphError";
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
    throw new InstagramGraphError(
      `Graph API error (${response.status}): ${message}`,
      response.status,
      code,
    );
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new InstagramGraphError("Graph API returned non-JSON response", 502);
  }
  return parsed as Record<string, unknown>;
}

/**
 * Fetches the Instagram Business Account linked to a Facebook Page.
 *
 * GET /{pageId}/page_backed_instagram_accounts?fields=id,username&access_token={pageAccessToken}
 *
 * Requires `pages_read_engagement` permission (approved via App Review).
 * Returns the IG user ID and username, or throws if the page has no linked
 * Instagram business account.
 */
export async function fetchInstagramBusinessAccount(input: {
  pageId: string;
  pageAccessToken: string;
}): Promise<{ igUserId: string; igUsername: string }> {
  const url = graphUrl(
    `/${encodeURIComponent(input.pageId)}/page_backed_instagram_accounts`,
    {
      fields: "id,username",
      access_token: input.pageAccessToken,
    },
  );
  const data = await readGraphJson(await fetch(url));

  const accounts = Array.isArray(data.data) ? data.data : [];
  const igAccount = accounts[0] as
    | { id?: string; username?: string }
    | undefined;

  if (!igAccount || typeof igAccount.id !== "string" || !igAccount.id) {
    throw new InstagramGraphError(
      "Could not discover the Instagram account for this page. This usually means the pages_read_engagement permission has not been approved yet, or the page does not have an Instagram Business account linked.",
      404,
      "IG_ACCOUNT_NOT_FOUND",
    );
  }

  return {
    igUserId: igAccount.id,
    igUsername: typeof igAccount.username === "string" ? igAccount.username : "",
  };
}
