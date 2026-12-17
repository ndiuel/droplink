import { randomBytes } from "node:crypto";
import type { SocialAccount } from "@prisma/client";
import { AppError } from "../errors";
import { prisma } from "../prisma";
import { linkSocialAccount } from "./accounts";
import { getDiscordConfig, getXConfig, sanitizeRedirectPath } from "./config";
import { buildDiscordAuthorizeUrl, exchangeDiscordCode } from "./discord";
import { buildXAuthorizeUrl, createPkcePair, exchangeXCode } from "./x";

const LINK_TTL_MS = 10 * 60 * 1000;

export type OAuthProvider = "DISCORD" | "X";

/** Creates a one-time state token and returns the provider authorization URL. */
export async function createOAuthConnectUrl(
  provider: OAuthProvider,
  walletAddress: string,
  redirectTo?: string | null,
): Promise<string> {
  const state = randomBytes(24).toString("base64url");
  const expiresAt = new Date(Date.now() + LINK_TTL_MS);
  const safeRedirect = sanitizeRedirectPath(redirectTo, "/dashboard");
  let codeVerifier: string | null = null;
  let url: string;

  if (provider === "DISCORD") {
    const cfg = getDiscordConfig();
    if (!cfg) throw new AppError("PROVIDER_NOT_CONFIGURED", "Discord is not configured on this deployment.", 400);
    url = buildDiscordAuthorizeUrl(state, cfg);
  } else {
    const cfg = getXConfig();
    if (!cfg) throw new AppError("PROVIDER_NOT_CONFIGURED", "X is not configured on this deployment.", 400);
    const pkce = createPkcePair();
    codeVerifier = pkce.verifier;
    url = buildXAuthorizeUrl(state, pkce.challenge, cfg);
  }

  await prisma.socialLinkToken.deleteMany({ where: { expiresAt: { lt: new Date() } } }).catch(() => undefined);
  await prisma.socialLinkToken.create({
    data: {
      token: state,
      provider,
      walletAddress,
      redirectTo: safeRedirect,
      codeVerifier,
      expiresAt,
    },
  });
  return url;
}

/**
 * Completes an OAuth2 callback: validates the one-time state against the
 * signed-in wallet, exchanges the code, verifies the provider profile, links
 * the account to the wallet and returns the in-app path to redirect to.
 */
export async function handleOAuthCallback(
  provider: OAuthProvider,
  params: { code?: string | null; state?: string | null; error?: string | null },
  sessionAddress: string | null,
): Promise<{ redirectTo: string; account: SocialAccount }> {
  const label = provider === "DISCORD" ? "Discord" : "X";
  if (params.error) {
    throw new AppError("BAD_REQUEST", `${label} connection was cancelled or denied (${params.error}).`, 400);
  }
  if (!params.code || !params.state) {
    throw new AppError("BAD_REQUEST", "Missing OAuth code or state.", 400);
  }
  if (!sessionAddress) {
    throw new AppError("UNAUTHORIZED", "Your wallet session expired. Sign in again and retry connecting your account.", 401);
  }

  const row = await prisma.socialLinkToken.findUnique({ where: { token: params.state } });
  const now = Date.now();
  if (
    !row ||
    row.provider !== provider ||
    row.consumedAt !== null ||
    row.expiresAt.getTime() <= now
  ) {
    throw new AppError("INVALID_STATE", "This connection request is invalid or has expired. Go back to DropLink and try again.", 400);
  }
  if (row.walletAddress !== sessionAddress) {
    throw new AppError("UNAUTHORIZED", "This connection request belongs to a different wallet. Sign in with the wallet that started it and try again.", 401);
  }

  // Consume the state before doing network calls so it cannot be replayed.
  const consumed = await prisma.socialLinkToken.updateMany({
    where: { id: row.id, consumedAt: null },
    data: { consumedAt: new Date() },
  });
  if (consumed.count !== 1) {
    throw new AppError("INVALID_STATE", "This connection request was already used. Go back to DropLink and try again.", 400);
  }

  let account: SocialAccount;
  try {
    if (provider === "DISCORD") {
      const cfg = getDiscordConfig();
      if (!cfg) throw new AppError("PROVIDER_NOT_CONFIGURED", "Discord is not configured on this deployment.", 400);
      const profile = await exchangeDiscordCode(params.code, cfg);
      account = await linkSocialAccount({
        provider: "DISCORD",
        walletAddress: row.walletAddress,
        providerUserId: profile.providerUserId,
        handle: profile.handle,
        displayName: profile.displayName,
        accessToken: profile.accessToken,
        refreshToken: profile.refreshToken,
        expiresAt: profile.expiresAt,
        scopes: profile.scopes,
      });
    } else {
      const cfg = getXConfig();
      if (!cfg) throw new AppError("PROVIDER_NOT_CONFIGURED", "X is not configured on this deployment.", 400);
      if (!row.codeVerifier) throw new AppError("INVALID_STATE", "Missing PKCE verifier. Please try connecting again.", 400);
      const profile = await exchangeXCode(params.code, row.codeVerifier, cfg);
      account = await linkSocialAccount({
        provider: "X",
        walletAddress: row.walletAddress,
        providerUserId: profile.providerUserId,
        handle: profile.handle,
        displayName: profile.displayName,
        accessToken: profile.accessToken,
        refreshToken: profile.refreshToken,
        expiresAt: profile.expiresAt,
        scopes: profile.scopes,
      });
    }
  } catch (e) {
    if (e instanceof AppError) throw e;
    throw new AppError(
      "SOCIAL_UNAVAILABLE",
      `Could not connect ${label}: ${e instanceof Error ? e.message : "provider error"}`,
      502,
    );
  }

  const redirectTo = sanitizeRedirectPath(row.redirectTo, "/dashboard");
  return { redirectTo, account };
}
