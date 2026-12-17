import type { DiscordConfig } from "./config";
import { errorDescription, fetchJson } from "./http";
import type { SocialProfile } from "./types";

const API = "https://discord.com/api/v10";

export function buildDiscordAuthorizeUrl(state: string, config: DiscordConfig): string {
  const params = new URLSearchParams({
    client_id: config.clientId,
    redirect_uri: config.redirectUri,
    response_type: "code",
    scope: "identify guilds.members.read",
    state,
  });
  return `https://discord.com/oauth2/authorize?${params.toString()}`;
}

type DiscordTokenResponse = {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  scope?: string;
  token_type?: string;
};

export async function exchangeDiscordCode(code: string, config: DiscordConfig): Promise<SocialProfile> {
  const tokenRes = await fetchJson(`${API}/oauth2/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: config.clientId,
      client_secret: config.clientSecret,
      grant_type: "authorization_code",
      code,
      redirect_uri: config.redirectUri,
    }).toString(),
  });
  const token = tokenRes.data as DiscordTokenResponse | null;
  if (!tokenRes.ok || !token?.access_token) {
    throw new Error(errorDescription(tokenRes.data, "Discord token exchange failed"));
  }
  const meRes = await fetchJson(`${API}/users/@me`, {
    headers: { Authorization: `Bearer ${token.access_token}` },
  });
  const me = meRes.data as { id?: string; username?: string; global_name?: string | null } | null;
  if (!meRes.ok || !me?.id) {
    throw new Error(errorDescription(meRes.data, "Could not load the Discord profile"));
  }
  return {
    providerUserId: me.id,
    handle: me.username ?? null,
    displayName: me.global_name ?? me.username ?? null,
    accessToken: token.access_token,
    refreshToken: token.refresh_token ?? null,
    expiresAt: token.expires_in ? new Date(Date.now() + token.expires_in * 1000) : null,
    scopes: token.scope ?? null,
  };
}

export type RefreshedTokens = {
  accessToken: string;
  refreshToken: string | null;
  expiresAt: Date | null;
  scopes: string | null;
};

export async function refreshDiscordToken(refreshToken: string, config: DiscordConfig): Promise<RefreshedTokens> {
  const res = await fetchJson(`${API}/oauth2/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: config.clientId,
      client_secret: config.clientSecret,
      grant_type: "refresh_token",
      refresh_token: refreshToken,
    }).toString(),
  });
  const token = res.data as DiscordTokenResponse | null;
  if (!res.ok || !token?.access_token) {
    throw new Error(errorDescription(res.data, "Discord token refresh failed"));
  }
  return {
    accessToken: token.access_token,
    refreshToken: token.refresh_token ?? refreshToken,
    expiresAt: token.expires_in ? new Date(Date.now() + token.expires_in * 1000) : null,
    scopes: token.scope ?? null,
  };
}

export type DiscordMemberLookup = {
  httpStatus: number;
  ok: boolean;
  notMember: boolean;
  roles: string[];
  error?: string;
};

/** GET /users/@me/guilds/{guild.id}/member with the user's OAuth token. */
export async function fetchDiscordMember(
  accessToken: string,
  guildId: string,
): Promise<DiscordMemberLookup> {
  const res = await fetchJson(`${API}/users/@me/guilds/${encodeURIComponent(guildId)}/member`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (res.ok) {
    const member = res.data as { roles?: string[] } | null;
    return { httpStatus: res.status, ok: true, notMember: false, roles: member?.roles ?? [] };
  }
  return {
    httpStatus: res.status,
    ok: false,
    notMember: res.status === 404,
    roles: [],
    error: errorDescription(res.data, `Discord API returned ${res.status}`),
  };
}
