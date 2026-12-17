import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/prisma";
import { AppError } from "@/lib/errors";
import { linkSocialAccount } from "@/lib/social/accounts";
import { decryptToken, encryptToken } from "@/lib/social/crypto";
import { DefaultSocialService, clearXUserIdCacheForTests } from "@/lib/social/service";
import { createOAuthConnectUrl, handleOAuthCallback } from "@/lib/social/oauth";
import {
  createTelegramLinkToken,
  getTelegramLinkStatus,
  processTelegramUpdate,
  validateTelegramChat,
  verifyTelegramMembership,
} from "@/lib/social/telegram";
import { addressForKey, resetDb } from "../helpers";

const ENV_KEYS = [
  "APP_URL",
  "NEXT_PUBLIC_APP_URL",
  "DISCORD_CLIENT_ID",
  "DISCORD_CLIENT_SECRET",
  "DISCORD_REDIRECT_URI",
  "X_CLIENT_ID",
  "X_CLIENT_SECRET",
  "X_REDIRECT_URI",
  "X_ENABLE_FOLLOW_CHECK",
  "TELEGRAM_BOT_TOKEN",
  "TELEGRAM_API_BASE",
] as const;

let savedEnv: Record<string, string | undefined> = {};

function setEnv(values: Partial<Record<(typeof ENV_KEYS)[number], string>>) {
  for (const key of ENV_KEYS) delete process.env[key];
  process.env.NEXT_PUBLIC_APP_URL = "http://localhost:3000";
  Object.assign(process.env, values);
}

type MockRoute = { status: number; body: unknown };
type MockHandler = (url: string, init?: RequestInit) => MockRoute | undefined;

function mockFetch(handler: MockHandler) {
  const fn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const res = handler(url, init);
    if (!res) throw new Error(`Unexpected fetch: ${url}`);
    return new Response(JSON.stringify(res.body), { status: res.status, headers: { "content-type": "application/json" } });
  });
  vi.stubGlobal("fetch", fn);
  return fn;
}

async function expectAppError(promise: Promise<unknown>, code: string, status?: number): Promise<AppError> {
  try {
    await promise;
  } catch (e) {
    expect(e).toBeInstanceOf(AppError);
    const err = e as AppError;
    expect(err.code).toBe(code);
    if (status !== undefined) expect(err.status).toBe(status);
    return err;
  }
  throw new Error(`Expected AppError(${code}) but resolved`);
}

function bodyText(init?: RequestInit): string {
  const body = init?.body;
  if (typeof body === "string") return body;
  if (body instanceof URLSearchParams) return body.toString();
  return "";
}

const DISCORD_ENV = {
  DISCORD_CLIENT_ID: "discord-client",
  DISCORD_CLIENT_SECRET: "discord-secret",
  DISCORD_REDIRECT_URI: "http://localhost:3000/api/social/discord/callback",
};
const X_ENV = {
  X_CLIENT_ID: "x-client",
  X_CLIENT_SECRET: "x-secret",
  X_REDIRECT_URI: "http://localhost:3000/api/social/x/callback",
  X_ENABLE_FOLLOW_CHECK: "true",
};


describe("social token encryption", () => {
  it("encrypts and decrypts tokens with AES-256-GCM and rejects tampering", () => {
    const enc = encryptToken("super-secret-access-token");
    expect(enc).not.toContain("super-secret");
    expect(enc.startsWith("v1.")).toBe(true);
    expect(decryptToken(enc)).toBe("super-secret-access-token");
    const parts = enc.split(".");
    parts[3] = "A" + parts[3].slice(1);
    expect(() => decryptToken(parts.join("."))).toThrow();
    expect(encryptToken("same")).not.toBe(encryptToken("same"));
  });
});

describe("OAuth account linking & verification", () => {
  let wallet1: string;
  let wallet2: string;

  beforeEach(async () => {
    savedEnv = {};
    for (const key of ENV_KEYS) savedEnv[key] = process.env[key];
    await resetDb();
    setEnv({ ...DISCORD_ENV, ...X_ENV });
    wallet1 = await addressForKey(201);
    wallet2 = await addressForKey(202);
    clearXUserIdCacheForTests();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    for (const key of ENV_KEYS) {
      if (savedEnv[key] === undefined) delete process.env[key];
      else process.env[key] = savedEnv[key];
    }
  });

  it("completes the Discord OAuth flow, encrypts tokens, and rejects replay / wrong wallet / invalid state", async () => {
    const url = await createOAuthConnectUrl("DISCORD", wallet1, "/c/abc?x=1");
    const authUrl = new URL(url);
    expect(authUrl.origin + authUrl.pathname).toBe("https://discord.com/oauth2/authorize");
    expect(authUrl.searchParams.get("scope")).toBe("identify guilds.members.read");
    const state = authUrl.searchParams.get("state")!;
    expect(state.length).toBeGreaterThan(20);

    // Wrong signed-in wallet cannot complete someone else's link.
    await expectAppError(handleOAuthCallback("DISCORD", { code: "code1", state }, wallet2), "UNAUTHORIZED", 401);
    await expectAppError(handleOAuthCallback("DISCORD", { code: "code1", state }, null), "UNAUTHORIZED", 401);

    const fetchMock = mockFetch((u, init) => {
      if (u === "https://discord.com/api/v10/oauth2/token") {
        expect(bodyText(init)).toContain("code=code1");
        expect(bodyText(init)).toContain("client_secret=discord-secret");
        return {
          status: 200,
          body: { access_token: "disc-access-1", refresh_token: "disc-refresh-1", expires_in: 604800, scope: "identify guilds.members.read", token_type: "Bearer" },
        };
      }
      if (u === "https://discord.com/api/v10/users/@me") {
        expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer disc-access-1");
        return { status: 200, body: { id: "d-100", username: "alice", global_name: "Alice" } };
      }
      return undefined;
    });

    const result = await handleOAuthCallback("DISCORD", { code: "code1", state }, wallet1);
    expect(result.redirectTo).toBe("/c/abc?x=1");
    expect(result.account.provider).toBe("DISCORD");
    expect(result.account.providerUserId).toBe("d-100");
    expect(result.account.handle).toBe("alice");
    const stored = await prisma.socialAccount.findUniqueOrThrow({ where: { id: result.account.id } });
    expect(stored.accessTokenEnc).not.toContain("disc-access-1");
    expect(stored.accessTokenEnc).not.toBeNull();
    expect(decryptToken(stored.accessTokenEnc!)).toBe("disc-access-1");
    expect(decryptToken(stored.refreshTokenEnc!)).toBe("disc-refresh-1");
    expect(stored.scopes).toBe("identify guilds.members.read");
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // State replay is rejected and does not call the provider again.
    await expectAppError(handleOAuthCallback("DISCORD", { code: "code1", state }, wallet1), "INVALID_STATE", 400);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    // Provider errors and missing params.
    await expectAppError(handleOAuthCallback("DISCORD", { error: "access_denied", state }, wallet1), "BAD_REQUEST", 400);
    await expectAppError(handleOAuthCallback("DISCORD", { state }, wallet1), "BAD_REQUEST", 400);
    await expectAppError(handleOAuthCallback("DISCORD", { code: "x", state: "unknown-state" }, wallet1), "INVALID_STATE", 400);
  });

  it("sanitizes redirect targets and prevents one provider identity from linking to two wallets", async () => {
    mockFetch((u) => {
      if (u.endsWith("/oauth2/token")) return { status: 200, body: { access_token: "t", refresh_token: "r", expires_in: 3600, scope: "identify guilds.members.read" } };
      if (u.endsWith("/users/@me")) return { status: 200, body: { id: "d-200", username: "bob" } };
      return undefined;
    });
    const url1 = await createOAuthConnectUrl("DISCORD", wallet1, "https://evil.example/phish");
    const state1 = new URL(url1).searchParams.get("state")!;
    const first = await handleOAuthCallback("DISCORD", { code: "c", state: state1 }, wallet1);
    expect(first.redirectTo).toBe("/dashboard"); // open redirect removed

    const url2 = await createOAuthConnectUrl("DISCORD", wallet2, "//evil.example");
    const state2 = new URL(url2).searchParams.get("state")!;
    const err = await expectAppError(handleOAuthCallback("DISCORD", { code: "c", state: state2 }, wallet2), "CONFLICT", 409);
    expect(err.message).toMatch(/already linked to a different wallet/);
    expect(await prisma.socialAccount.count()).toBe(1);
  });

  it("replaces the wallet's previous account when re-linking a different identity", async () => {
    let identity = "d-1";
    mockFetch((u) => {
      if (u.endsWith("/oauth2/token")) return { status: 200, body: { access_token: "t", refresh_token: "r", expires_in: 3600, scope: "identify guilds.members.read" } };
      if (u.endsWith("/users/@me")) return { status: 200, body: { id: identity, username: `user-${identity}` } };
      return undefined;
    });
    const s1 = new URL(await createOAuthConnectUrl("DISCORD", wallet1, "/dashboard")).searchParams.get("state")!;
    await handleOAuthCallback("DISCORD", { code: "c", state: s1 }, wallet1);
    identity = "d-2";
    const s2 = new URL(await createOAuthConnectUrl("DISCORD", wallet1, "/dashboard")).searchParams.get("state")!;
    await handleOAuthCallback("DISCORD", { code: "c", state: s2 }, wallet1);
    const accounts = await prisma.socialAccount.findMany({ where: { walletAddress: wallet1, provider: "DISCORD" } });
    expect(accounts).toHaveLength(1);
    expect(accounts[0].providerUserId).toBe("d-2");
  });

  it("verifies Discord membership and roles, refreshing expired/revoked tokens", async () => {
    const service = new DefaultSocialService();
    const config = { guildId: "111111111111111111", roleId: null as string | null };
    expect((await service.verifyDiscord(wallet1, config)).status).toBe("action_required");

    const account = await linkSocialAccount({
      provider: "DISCORD",
      walletAddress: wallet1,
      providerUserId: "d-300",
      handle: "carol",
      accessToken: "old-token",
      refreshToken: "refresh-1",
      expiresAt: new Date(Date.now() + 3600_000),
      scopes: "identify guilds.members.read",
    });

    let memberResponse: MockRoute = { status: 200, body: { roles: [] } };
    const fetchMock = mockFetch((u, init) => {
      if (u === "https://discord.com/api/v10/oauth2/token") {
        expect(bodyText(init)).toContain("grant_type=refresh_token");
        return { status: 200, body: { access_token: "new-token", refresh_token: "refresh-2", expires_in: 3600, scope: "identify guilds.members.read" } };
      }
      if (u.startsWith("https://discord.com/api/v10/users/@me/guilds/")) return memberResponse;
      return undefined;
    });

    expect((await service.verifyDiscord(wallet1, config)).status).toBe("eligible");

    await linkSocialAccount({ provider: "DISCORD", walletAddress: wallet1, providerUserId: "d-300", handle: "carol", accessToken: "old-token", refreshToken: "refresh-1", expiresAt: new Date(Date.now() + 3600_000) });
    memberResponse = { status: 200, body: { roles: ["other"] } };
    const roleCheck = await service.verifyDiscord(wallet1, { guildId: config.guildId, roleId: "777777777777777777" });
    expect(roleCheck.status).toBe("ineligible");
    expect(roleCheck.reason).toMatch(/doesn't have the required role/);

    memberResponse = { status: 200, body: { roles: ["777777777777777777"] } };
    expect((await service.verifyDiscord(wallet1, { guildId: config.guildId, roleId: "777777777777777777" })).status).toBe("eligible");

    memberResponse = { status: 404, body: { message: "Unknown Member" } };
    const notMember = await service.verifyDiscord(wallet1, config);
    expect(notMember.status).toBe("ineligible");
    expect(notMember.reason).toMatch(/Join Discord server/);

    memberResponse = { status: 500, body: { message: "server error" } };
    expect((await service.verifyDiscord(wallet1, config)).status).toBe("unavailable");

    // 401 triggers a token refresh and a retry with the new token.
    let calls = 0;
    let lastAuth = "";
    mockFetch((u, init) => {
      if (u === "https://discord.com/api/v10/oauth2/token") {
        return { status: 200, body: { access_token: "refreshed-token", refresh_token: "refresh-3", expires_in: 3600, scope: "identify guilds.members.read" } };
      }
      if (u.startsWith("https://discord.com/api/v10/users/@me/guilds/")) {
        calls += 1;
        lastAuth = new Headers(init?.headers).get("Authorization") ?? "";
        return calls === 1 ? { status: 401, body: { message: "401: Unauthorized" } } : { status: 200, body: { roles: [] } };
      }
      return undefined;
    });
    await prisma.socialAccount.update({ where: { id: account.id }, data: { accessTokenEnc: encryptToken("revoked-token") } });
    const retried = await service.verifyDiscord(wallet1, config);
    expect(retried.status).toBe("eligible");
    expect(lastAuth).toBe("Bearer refreshed-token");
    expect(fetchMock).toHaveBeenCalled();

    // Refresh failing on 401 asks the user to reconnect.
    mockFetch((u) => {
      if (u === "https://discord.com/api/v10/oauth2/token") return { status: 400, body: { error: "invalid_grant" } };
      if (u.startsWith("https://discord.com/api/v10/users/@me/guilds/")) return { status: 401, body: { message: "401: Unauthorized" } };
      return undefined;
    });
    const reconnect = await service.verifyDiscord(wallet1, config);
    expect(reconnect.status).toBe("action_required");
    expect(reconnect.reason).toMatch(/Reconnect your Discord/);
  });

  it("completes the X OAuth2 PKCE flow and verifies linked account / follow status", async () => {
    const url = await createOAuthConnectUrl("X", wallet1, "/c/xyz");
    const authUrl = new URL(url);
    expect(authUrl.origin + authUrl.pathname).toBe("https://x.com/i/oauth2/authorize");
    expect(authUrl.searchParams.get("code_challenge_method")).toBe("S256");
    expect(authUrl.searchParams.get("scope")).toBe("users.read follows.read offline.access");
    const state = authUrl.searchParams.get("state")!;
    const challenge = authUrl.searchParams.get("code_challenge")!;
    expect(challenge.length).toBeGreaterThan(20);
    const row = await prisma.socialLinkToken.findUniqueOrThrow({ where: { token: state } });
    expect(row.codeVerifier).toBeTruthy();

    const fetchMock = mockFetch((u, init) => {
      if (u === "https://api.twitter.com/2/oauth2/token") {
        const body = bodyText(init);
        expect(body).toContain("grant_type=authorization_code");
        expect(body).toContain(`code_verifier=${row.codeVerifier}`);
        expect(new Headers(init?.headers).get("Authorization")).toMatch(/^Basic /);
        return { status: 200, body: { access_token: "x-access", refresh_token: "x-refresh", expires_in: 7200, scope: "users.read follows.read offline.access" } };
      }
      if (u.startsWith("https://api.twitter.com/2/users/me")) {
        expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer x-access");
        return { status: 200, body: { data: { id: "x-42", username: "bob", name: "Bob" } } };
      }
      return undefined;
    });
    const linked = await handleOAuthCallback("X", { code: "xcode", state }, wallet1);
    expect(linked.redirectTo).toBe("/c/xyz");
    expect(linked.account.provider).toBe("X");
    expect(linked.account.handle).toBe("bob");
    expect(decryptToken(linked.account.accessTokenEnc!)).toBe("x-access");
    expect(fetchMock).toHaveBeenCalledTimes(2);

    const service = new DefaultSocialService();
    expect((await service.verifyXAccount(wallet1)).status).toBe("eligible");
    expect((await service.verifyXAccount(wallet2)).status).toBe("action_required");

    // Follow verification with pagination and target lookup.
    let followingPages: Record<string, MockRoute> = {
      "": { status: 200, body: { data: [{ id: "u-1" }], meta: { next_token: "p2" } } },
      "?pagination_token=p2": { status: 200, body: { data: [{ id: "u-2" }, { id: "target-9" }] } },
    };
    let targetResponse: MockRoute = { status: 200, body: { data: { id: "target-9", username: "droplink" } } };
    let followingStatusOverride: MockRoute | null = null;
    const xFetch = mockFetch((u) => {
      if (u.startsWith("https://api.twitter.com/2/users/by/username/droplink")) return targetResponse;
      if (u.startsWith("https://api.twitter.com/2/users/x-42/following")) {
        if (followingStatusOverride) return followingStatusOverride;
        const q = u.includes("?") ? u.slice(u.indexOf("?")) : "";
        const page = new URLSearchParams(q).get("pagination_token");
        return followingPages[page ? `?pagination_token=${page}` : ""] ?? { status: 200, body: { data: [] } };
      }
      return undefined;
    });
    const follow = await service.verifyXFollow(wallet1, { targetHandle: "droplink" });
    expect(follow.status).toBe("eligible");
    expect(follow.reason).toMatch(/follows @droplink/);

    // Missing follow -> ineligible.
    followingPages = { "": { status: 200, body: { data: [{ id: "u-1" }] } } };
    const notFollowing = await service.verifyXFollow(wallet1, { targetHandle: "droplink" });
    expect(notFollowing.status).toBe("ineligible");

    // 403 (API tier) / 429 -> unavailable with clear reason.
    followingStatusOverride = { status: 403, body: { title: "Client Forbidden", detail: "client-not-enrolled" } };
    const forbidden = await service.verifyXFollow(wallet1, { targetHandle: "droplink" });
    expect(forbidden.status).toBe("unavailable");
    expect(forbidden.reason).toMatch(/API access/);
    followingStatusOverride = { status: 429, body: { title: "Too Many Requests" } };
    expect((await service.verifyXFollow(wallet1, { targetHandle: "droplink" })).status).toBe("unavailable");

    // Unknown target account.
    followingStatusOverride = null;
    clearXUserIdCacheForTests();
    targetResponse = { status: 404, body: { errors: [{ detail: "Could not find user" }] } };
    const unknown = await service.verifyXFollow(wallet1, { targetHandle: "droplink" });
    expect(unknown.status).toBe("unavailable");
    expect(unknown.reason).toMatch(/could not be found/);

    // Missing follows.read scope asks to reconnect.
    targetResponse = { status: 200, body: { data: { id: "target-9", username: "droplink" } } };
    await prisma.socialAccount.update({ where: { id: linked.account.id }, data: { scopes: "users.read offline.access" } });
    const noScope = await service.verifyXFollow(wallet1, { targetHandle: "droplink" });
    expect(noScope.status).toBe("action_required");
    expect(noScope.reason).toMatch(/Reconnect your X/);

    // 401 -> refresh token and retry.
    await prisma.socialAccount.update({ where: { id: linked.account.id }, data: { scopes: "users.read follows.read offline.access", accessTokenEnc: encryptToken("expired-x"), refreshTokenEnc: encryptToken("x-refresh-2"), tokenExpiresAt: new Date(Date.now() + 3600_000) } });
    let followCalls = 0;
    let lastAuth = "";
    clearXUserIdCacheForTests();
    mockFetch((u, init) => {
      if (u === "https://api.twitter.com/2/oauth2/token") {
        const body = bodyText(init);
        expect(body).toContain("grant_type=refresh_token");
        return { status: 200, body: { access_token: "fresh-x", refresh_token: "x-refresh-3", expires_in: 7200, scope: "users.read follows.read offline.access" } };
      }
      if (u.startsWith("https://api.twitter.com/2/users/by/username/")) return { status: 200, body: { data: { id: "target-9", username: "droplink" } } };
      if (u.includes("/following")) {
        followCalls += 1;
        lastAuth = new Headers(init?.headers).get("Authorization") ?? "";
        return followCalls === 1 ? { status: 401, body: { title: "Unauthorized" } } : { status: 200, body: { data: [{ id: "target-9" }] } };
      }
      return undefined;
    });
    const refreshed = await service.verifyXFollow(wallet1, { targetHandle: "droplink" });
    expect(refreshed.status).toBe("eligible");
    expect(lastAuth).toBe("Bearer fresh-x");
    expect(xFetch).toHaveBeenCalled();

    // Disabled follow check -> unavailable, never silently eligible.
    setEnv({ ...X_ENV, X_ENABLE_FOLLOW_CHECK: "false" });
    const disabled = await service.verifyXFollow(wallet1, { targetHandle: "droplink" });
    expect(disabled.status).toBe("unavailable");
    expect(disabled.reason).toMatch(/not enabled/);
  });
});

describe("Telegram bot linking & membership", () => {
  let wallet1: string;
  let wallet2: string;

  beforeEach(async () => {
    savedEnv = {};
    for (const key of ENV_KEYS) savedEnv[key] = process.env[key];
    await resetDb();
    wallet1 = await addressForKey(211);
    wallet2 = await addressForKey(212);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    for (const key of ENV_KEYS) {
      if (savedEnv[key] === undefined) delete process.env[key];
      else process.env[key] = savedEnv[key];
    }
  });

  it("is unavailable when no bot token is configured", async () => {
    setEnv({});
    await expectAppError(createTelegramLinkToken(wallet1), "PROVIDER_NOT_CONFIGURED", 400);
    const res = await verifyTelegramMembership(wallet1, { chatId: "@chan" });
    expect(res.status).toBe("action_required");
  });

  it("creates a deep link, links the Telegram user on /start, and prevents replay or identity theft", async () => {
    setEnv({ TELEGRAM_BOT_TOKEN: "123:TEST_LINK" });
    const sent: { chat_id: number; text: string }[] = [];
    const fetchMock = mockFetch((u, init) => {
      if (u.endsWith("/getMe")) return { status: 200, body: { ok: true, result: { id: 999, username: "droplink_bot" } } };
      if (u.endsWith("/sendMessage")) {
        sent.push(JSON.parse(bodyText(init)));
        return { status: 200, body: { ok: true, result: {} } };
      }
      return undefined;
    });

    const link = await createTelegramLinkToken(wallet1, "/c/slug");
    expect(link.url).toBe(`https://t.me/droplink_bot?start=${link.token}`);
    expect(link.botUsername).toBe("droplink_bot");
    expect(await getTelegramLinkStatus(wallet1, link.token)).toEqual({ linked: false, expired: false, pending: true });
    await expectAppError(getTelegramLinkStatus(wallet2, link.token), "NOT_FOUND", 404);

    // Simulated /start from Telegram user 555.
    await processTelegramUpdate({
      update_id: 1,
      message: {
        chat: { id: 555, type: "private" },
        from: { id: 555, username: "tg_alice", first_name: "Alice" },
        text: `/start ${link.token}`,
      },
    });
    const account = await prisma.socialAccount.findUniqueOrThrow({
      where: { walletAddress_provider: { walletAddress: wallet1, provider: "TELEGRAM" } },
    });
    expect(account.providerUserId).toBe("555");
    expect(account.handle).toBe("tg_alice");
    expect(account.accessTokenEnc).toBeNull();
    expect(await getTelegramLinkStatus(wallet1, link.token)).toMatchObject({ linked: true, pending: false });
    expect(sent.at(-1)?.chat_id).toBe(555);
    expect(sent.at(-1)?.text).toMatch(/Telegram linked to DropLink/);

    // Replaying the same token from another Telegram user does nothing.
    await processTelegramUpdate({
      update_id: 2,
      message: { chat: { id: 556, type: "private" }, from: { id: 556, username: "tg_mallory" }, text: `/start ${link.token}` },
    });
    expect(await prisma.socialAccount.count()).toBe(1);
    expect(sent.at(-1)?.text).toMatch(/invalid or has expired/);

    // A second wallet cannot link the same Telegram identity.
    const link2 = await createTelegramLinkToken(wallet2, "/c/slug");
    await processTelegramUpdate({
      update_id: 3,
      message: { chat: { id: 555, type: "private" }, from: { id: 555, username: "tg_alice" }, text: `/start ${link2.token}` },
    });
    expect(await prisma.socialAccount.count()).toBe(1);
    expect(sent.at(-1)?.text).toMatch(/already linked to a different wallet/);
    expect((await getTelegramLinkStatus(wallet2, link2.token)).linked).toBe(false);

    // Expired tokens are rejected.
    const link3 = await createTelegramLinkToken(wallet2, "/c/slug");
    await prisma.socialLinkToken.update({ where: { token: link3.token }, data: { expiresAt: new Date(Date.now() - 1000) } });
    await processTelegramUpdate({
      update_id: 4,
      message: { chat: { id: 557, type: "private" }, from: { id: 557, username: "tg_bob" }, text: `/start ${link3.token}` },
    });
    expect(sent.at(-1)?.text).toMatch(/invalid or has expired/);
    expect(await prisma.socialAccount.count()).toBe(1);

    // /start without a payload and unrelated messages are ignored gracefully.
    await processTelegramUpdate({
      update_id: 5,
      message: { chat: { id: 558, type: "private" }, from: { id: 558 }, text: "/start" },
    });
    expect(sent.at(-1)?.text).toMatch(/verification bot/);
    await processTelegramUpdate({ update_id: 6, message: { chat: { id: 558 }, from: { id: 558 }, text: "hello" } });
    expect(fetchMock).toHaveBeenCalled();
  });

  it("tracks chats where the bot is admin via my_chat_member updates and validates chats", async () => {
    setEnv({ TELEGRAM_BOT_TOKEN: "123:TEST_CHATS" });
    mockFetch((u, init) => {
      if (u.endsWith("/getMe")) return { status: 200, body: { ok: true, result: { id: 999, username: "droplink_bot" } } };
      if (u.endsWith("/getChat")) {
        const body = JSON.parse(bodyText(init));
        if (body.chat_id === "@mychannel") return { status: 200, body: { ok: true, result: { id: -1001234567890, type: "channel", title: "My Channel", username: "mychannel" } } };
        return { status: 400, body: { ok: false, description: "Bad Request: chat not found" } };
      }
      if (u.endsWith("/getChatMember")) {
        const body = JSON.parse(bodyText(init));
        if (body.user_id === 999) return { status: 200, body: { ok: true, result: { status: "administrator" } } };
        return { status: 200, body: { ok: true, result: { status: "member" } } };
      }
      return undefined;
    });

    await processTelegramUpdate({
      update_id: 10,
      my_chat_member: {
        chat: { id: -1001234567890, type: "channel", title: "My Channel", username: "mychannel" },
        new_chat_member: { status: "administrator" },
      },
    });
    const chat = await prisma.telegramChat.findUniqueOrThrow({ where: { chatId: "-1001234567890" } });
    expect(chat.title).toBe("My Channel");
    expect(chat.botIsAdmin).toBe(true);

    const info = await validateTelegramChat("@mychannel");
    expect(info).toEqual({ chatId: "@mychannel", title: "My Channel", chatType: "channel", botIsAdmin: true });
    await expect(validateTelegramChat("@unknown_channel")).rejects.toThrow(/chat not found/);

    // Bot demoted/removed -> marked not admin.
    await processTelegramUpdate({
      update_id: 11,
      my_chat_member: { chat: { id: -1001234567890, type: "channel", title: "My Channel" }, new_chat_member: { status: "left" } },
    });
    expect((await prisma.telegramChat.findUniqueOrThrow({ where: { chatId: "-1001234567890" } })).botIsAdmin).toBe(false);
  });

  it("rejects campaign chats where the bot is not an administrator", async () => {
    setEnv({ TELEGRAM_BOT_TOKEN: "123:TEST_NOADMIN" });
    let botMemberStatus = "member";
    mockFetch((u) => {
      if (u.endsWith("/getMe")) return { status: 200, body: { ok: true, result: { id: 999, username: "droplink_bot" } } };
      if (u.endsWith("/getChat")) return { status: 200, body: { ok: true, result: { id: -100999, type: "supergroup", title: "Group" } } };
      if (u.endsWith("/getChatMember")) return { status: 200, body: { ok: true, result: { status: botMemberStatus } } };
      return undefined;
    });
    await expect(validateTelegramChat("-100999")).rejects.toThrow(/not an administrator/);
    botMemberStatus = "administrator";
    expect((await validateTelegramChat("-100999")).chatId).toBe("-100999");
  });

  it("verifies Telegram membership statuses and maps bot configuration errors", async () => {
    setEnv({ TELEGRAM_BOT_TOKEN: "123:TEST_MEMBER" });
    await linkSocialAccount({ provider: "TELEGRAM", walletAddress: wallet1, providerUserId: "555", handle: "tg_alice" });

    let apiResponse: MockRoute = { status: 200, body: { ok: true, result: { status: "member" } } };
    const fetchMock = mockFetch((u, init) => {
      if (u.endsWith("/getChatMember")) {
        const body = JSON.parse(bodyText(init));
        expect(body.chat_id).toBe("@chan");
        expect(body.user_id).toBe(555);
        return apiResponse;
      }
      return undefined;
    });

    expect((await verifyTelegramMembership(wallet1, { chatId: "@chan" })).status).toBe("eligible");
    apiResponse = { status: 200, body: { ok: true, result: { status: "administrator" } } };
    expect((await verifyTelegramMembership(wallet1, { chatId: "@chan" })).status).toBe("eligible");
    apiResponse = { status: 200, body: { ok: true, result: { status: "left" } } };
    const left = await verifyTelegramMembership(wallet1, { chatId: "@chan" });
    expect(left.status).toBe("ineligible");
    expect(left.reason).toMatch(/Join the Telegram chat/);
    apiResponse = { status: 200, body: { ok: true, result: { status: "restricted", is_member: true } } };
    expect((await verifyTelegramMembership(wallet1, { chatId: "@chan" })).status).toBe("eligible");
    apiResponse = { status: 400, body: { ok: false, description: "Bad Request: user not found" } };
    expect((await verifyTelegramMembership(wallet1, { chatId: "@chan" })).status).toBe("ineligible");
    apiResponse = { status: 400, body: { ok: false, description: "Bad Request: CHAT_ADMIN_REQUIRED" } };
    const configIssue = await verifyTelegramMembership(wallet1, { chatId: "@chan" });
    expect(configIssue.status).toBe("unavailable");
    expect(configIssue.reason).toMatch(/must be an administrator/);
    apiResponse = { status: 429, body: { ok: false, description: "Too Many Requests: retry after 5" } };
    expect((await verifyTelegramMembership(wallet1, { chatId: "@chan" })).status).toBe("unavailable");
    expect(fetchMock).toHaveBeenCalled();

    // No linked Telegram account -> action required.
    const noAccount = await verifyTelegramMembership(wallet2, { chatId: "@chan" });
    expect(noAccount.status).toBe("action_required");
  });
});
