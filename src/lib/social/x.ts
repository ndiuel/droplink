import { createHash, randomBytes } from "node:crypto";
import type { XConfig } from "./config";
import { errorDescription, fetchJson } from "./http";
import type { SocialProfile } from "./types";

const API = "https://api.twitter.com/2";
const AUTH = "https://x.com/i/oauth2/authorize";

export function createPkcePair(): { verifier: string; challenge: string } {
  const verifier = randomBytes(48).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  return { verifier, challenge };
}

export function xScopes(config: XConfig): string {
  return config.followEnabled ? "users.read follows.read offline.access" : "users.read offline.access";
}

export function buildXAuthorizeUrl(state: string, codeChallenge: string, config: XConfig): string {
  const params = new URLSearchParams({
    response_type: "code",
    client_id: config.clientId,
    redirect_uri: config.redirectUri,
    scope: xScopes(config),
    state,
    code_challenge: codeChallenge,
    code_challenge_method: "S256",
  });
  return `${AUTH}?${params.toString()}`;
}

type XTokenResponse = {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  scope?: string;
  token_type?: string;
};

function basicAuth(config: XConfig): string {
  return "Basic " + Buffer.from(`${config.clientId}:${config.clientSecret}`, "utf8").toString("base64");
}

export async function exchangeXCode(code: string, codeVerifier: string, config: XConfig): Promise<SocialProfile> {
  const tokenRes = await fetchJson(`${API}/oauth2/token`, {
    method: "POST",
    headers: {
      Authorization: basicAuth(config),
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: config.redirectUri,
      code_verifier: codeVerifier,
    }).toString(),
  });
  const token = tokenRes.data as XTokenResponse | null;
  if (!tokenRes.ok || !token?.access_token) {
    throw new Error(errorDescription(tokenRes.data, "X token exchange failed"));
  }
  const meRes = await fetchJson(`${API}/users/me?user.fields=username,name`, {
    headers: { Authorization: `Bearer ${token.access_token}` },
  });
  const me = (meRes.data as { data?: { id?: string; username?: string; name?: string } } | null)?.data;
  if (!meRes.ok || !me?.id) {
    throw new Error(errorDescription(meRes.data, "Could not load the X profile"));
  }
  return {
    providerUserId: me.id,
    handle: me.username ?? null,
    displayName: me.name ?? me.username ?? null,
    accessToken: token.access_token,
    refreshToken: token.refresh_token ?? null,
    expiresAt: token.expires_in ? new Date(Date.now() + token.expires_in * 1000) : null,
    scopes: token.scope ?? xScopes(config),
  };
}

export type RefreshedXTokens = {
  accessToken: string;
  refreshToken: string | null;
  expiresAt: Date | null;
  scopes: string | null;
};

export async function refreshXToken(refreshToken: string, config: XConfig): Promise<RefreshedXTokens> {
  const res = await fetchJson(`${API}/oauth2/token`, {
    method: "POST",
    headers: {
      Authorization: basicAuth(config),
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: refreshToken,
    }).toString(),
  });
  const token = res.data as XTokenResponse | null;
  if (!res.ok || !token?.access_token) {
    throw new Error(errorDescription(res.data, "X token refresh failed"));
  }
  return {
    accessToken: token.access_token,
    refreshToken: token.refresh_token ?? null,
    expiresAt: token.expires_in ? new Date(Date.now() + token.expires_in * 1000) : null,
    scopes: token.scope ?? null,
  };
}

export type XLookupResult<T> = { ok: boolean; status: number; data: T | null; error?: string };

export async function lookupXUserId(handle: string, accessToken: string): Promise<XLookupResult<{ id: string; username: string }>> {
  const res = await fetchJson(`${API}/users/by/username/${encodeURIComponent(handle)}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  const data = (res.data as { data?: { id: string; username: string } } | null)?.data ?? null;
  return { ok: res.ok && !!data, status: res.status, data, error: res.ok ? undefined : errorDescription(res.data, `X API returned ${res.status}`) };
}

export type XFollowingResult = { ok: boolean; status: number; ids: string[]; error?: string; rateLimited?: boolean };

/** Fetch up to `maxPages` pages of the user's following list. */
export async function fetchXFollowing(
  userId: string,
  accessToken: string,
  maxPages = 5,
): Promise<XFollowingResult> {
  const ids: string[] = [];
  let nextToken: string | undefined;
  for (let page = 0; page < maxPages; page++) {
    const params = new URLSearchParams({ max_results: "1000", "user.fields": "username" });
    if (nextToken) params.set("pagination_token", nextToken);
    const res = await fetchJson(`${API}/users/${encodeURIComponent(userId)}/following?${params.toString()}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        ids,
        rateLimited: res.status === 429,
        error: errorDescription(res.data, `X API returned ${res.status}`),
      };
    }
    const body = res.data as {
      data?: { id: string }[];
      meta?: { next_token?: string };
    } | null;
    for (const user of body?.data ?? []) ids.push(user.id);
    nextToken = body?.meta?.next_token;
    if (!nextToken) break;
  }
  return { ok: true, status: 200, ids };
}
