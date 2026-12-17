import type { SocialAccount } from "@prisma/client";
import type { DiscordMemberConfig, TelegramMemberConfig, XFollowConfig } from "../eligibility/config";
import { prisma } from "../prisma";
import { decryptToken, encryptToken } from "./crypto";
import { getDiscordConfig, getXConfig } from "./config";
import { fetchDiscordMember, refreshDiscordToken } from "./discord";
import { fetchXFollowing, lookupXUserId, refreshXToken } from "./x";
import { validateTelegramChat, verifyTelegramMembership } from "./telegram";
import type { SocialCheckOutcome, SocialVerificationService } from "./types";

const xUserIdCache = new Map<string, { id: string; expiresAt: number }>();

async function updateAccountTokens(
  account: SocialAccount,
  tokens: { accessToken: string; refreshToken: string | null; expiresAt: Date | null; scopes: string | null },
): Promise<void> {
  await prisma.socialAccount.update({
    where: { id: account.id },
    data: {
      accessTokenEnc: encryptToken(tokens.accessToken),
      refreshTokenEnc: tokens.refreshToken ? encryptToken(tokens.refreshToken) : account.refreshTokenEnc,
      tokenExpiresAt: tokens.expiresAt,
      scopes: tokens.scopes ?? account.scopes,
    },
  });
}

export class DefaultSocialService implements SocialVerificationService {
  async verifyDiscord(walletAddress: string, config: DiscordMemberConfig): Promise<SocialCheckOutcome> {
    const cfg = getDiscordConfig();
    if (!cfg) return { status: "unavailable", reason: "Discord is not configured on this deployment." };

    const account = await prisma.socialAccount.findUnique({
      where: { walletAddress_provider: { walletAddress, provider: "DISCORD" } },
    });
    if (!account) {
      return { status: "action_required", reason: "Connect your Discord account to verify server membership." };
    }
    if (!account.accessTokenEnc) {
      return { status: "action_required", reason: "Reconnect your Discord account." };
    }

    let accessToken = decryptToken(account.accessTokenEnc);
    let refreshed = false;
    const expiring = account.tokenExpiresAt && account.tokenExpiresAt.getTime() <= Date.now() + 60_000;

    const tryRefresh = async (): Promise<boolean> => {
      if (refreshed || !account.refreshTokenEnc) return false;
      refreshed = true;
      try {
        const tokens = await refreshDiscordToken(decryptToken(account.refreshTokenEnc), cfg);
        await updateAccountTokens(account, tokens);
        accessToken = tokens.accessToken;
        return true;
      } catch {
        return false;
      }
    };

    if (expiring) await tryRefresh();

    let lookup;
    try {
      lookup = await fetchDiscordMember(accessToken, config.guildId);
      if (lookup.httpStatus === 401 && (await tryRefresh())) {
        lookup = await fetchDiscordMember(accessToken, config.guildId);
      }
    } catch {
      return { status: "unavailable", reason: "Discord verification is temporarily unavailable. Please try again." };
    }

    if (lookup.httpStatus === 401 || lookup.httpStatus === 403) {
      if (lookup.httpStatus === 401) {
        return { status: "action_required", reason: "Reconnect your Discord account (the previous authorization expired or was revoked)." };
      }
      return { status: "unavailable", reason: "Discord verification is missing permission. The DropLink Discord app needs the guilds.members.read scope; reconnect your account." };
    }
    if (lookup.ok) {
      if (config.roleId && !lookup.roles.includes(config.roleId)) {
        return {
          status: "ineligible",
          reason: `Your Discord account is in the server but doesn't have the required role (${config.roleId}).`,
          details: { handle: account.handle ?? null, guildId: config.guildId },
        };
      }
      return {
        status: "eligible",
        reason: `Discord membership verified${account.handle ? ` for @${account.handle}` : ""}.`,
        details: { handle: account.handle ?? null, guildId: config.guildId },
      };
    }
    if (lookup.notMember) {
      return {
        status: "ineligible",
        reason: `Join Discord server ${config.guildId} with ${account.handle ? `@${account.handle}` : "your linked Discord account"}, then check again.`,
        details: { handle: account.handle ?? null, guildId: config.guildId },
      };
    }
    if (lookup.httpStatus === 429 || lookup.httpStatus >= 500) {
      return { status: "unavailable", reason: "Discord is rate limiting or temporarily unavailable. Please try again shortly." };
    }
    return { status: "unavailable", reason: "Discord verification failed. Check the server ID and try again." };
  }

  async verifyTelegram(walletAddress: string, config: TelegramMemberConfig): Promise<SocialCheckOutcome> {
    return verifyTelegramMembership(walletAddress, config);
  }

  async verifyXAccount(walletAddress: string): Promise<SocialCheckOutcome> {
    const cfg = getXConfig();
    if (!cfg) return { status: "unavailable", reason: "X is not configured on this deployment." };
    const account = await prisma.socialAccount.findUnique({
      where: { walletAddress_provider: { walletAddress, provider: "X" } },
    });
    if (!account) {
      return { status: "action_required", reason: "Connect your X account to verify it." };
    }
    return {
      status: "eligible",
      reason: `X account ${account.handle ? `@${account.handle}` : account.displayName ?? ""} is linked.`.replace("  ", " "),
      details: { handle: account.handle ?? null },
    };
  }

  async verifyXFollow(walletAddress: string, config: XFollowConfig): Promise<SocialCheckOutcome> {
    const cfg = getXConfig();
    if (!cfg) return { status: "unavailable", reason: "X is not configured on this deployment." };
    if (!cfg.followEnabled) {
      return {
        status: "unavailable",
        reason: "X follow verification is not enabled on this deployment (it requires X API access that allows reading following lists).",
      };
    }
    const account = await prisma.socialAccount.findUnique({
      where: { walletAddress_provider: { walletAddress, provider: "X" } },
    });
    if (!account) {
      return { status: "action_required", reason: "Connect your X account to verify who you follow." };
    }
    const scopes = (account.scopes ?? "").split(/\s+/);
    if (!scopes.includes("follows.read")) {
      return { status: "action_required", reason: "Reconnect your X account to grant follow verification access." };
    }
    if (!account.accessTokenEnc) {
      return { status: "action_required", reason: "Reconnect your X account." };
    }

    let accessToken = decryptToken(account.accessTokenEnc);
    let refreshed = false;
    const expiring = account.tokenExpiresAt && account.tokenExpiresAt.getTime() <= Date.now() + 60_000;

    const tryRefresh = async (): Promise<boolean> => {
      if (refreshed || !account.refreshTokenEnc) return false;
      refreshed = true;
      try {
        const tokens = await refreshXToken(decryptToken(account.refreshTokenEnc), cfg);
        await updateAccountTokens(account, tokens);
        accessToken = tokens.accessToken;
        return true;
      } catch {
        return false;
      }
    };

    if (expiring) await tryRefresh();

    const targetHandle = config.targetHandle.toLowerCase();
    let target = xUserIdCache.get(targetHandle);
    if (!target || target.expiresAt <= Date.now()) {
      try {
        const lookup = await lookupXUserId(targetHandle, accessToken);
        if (!lookup.ok || !lookup.data) {
          if (lookup.status === 401 && (await tryRefresh())) {
            return this.verifyXFollow(walletAddress, config);
          }
          if (lookup.status === 404) {
            return { status: "unavailable", reason: `The X account @${config.targetHandle} could not be found. The campaign's X handle may be misconfigured.` };
          }
          return {
            status: "unavailable",
            reason: "X verification is unavailable or rate limited. Please try again later.",
            details: { apiStatus: lookup.status },
          };
        }
        target = { id: lookup.data.id, expiresAt: Date.now() + 60 * 60 * 1000 };
        xUserIdCache.set(targetHandle, target);
      } catch {
        return { status: "unavailable", reason: "X verification is temporarily unavailable. Please try again." };
      }
    }

    let following;
    try {
      following = await fetchXFollowing(account.providerUserId, accessToken);
      if (!following.ok && following.status === 401 && (await tryRefresh())) {
        return this.verifyXFollow(walletAddress, config);
      }
    } catch {
      return { status: "unavailable", reason: "X verification is temporarily unavailable. Please try again." };
    }

    if (!following.ok) {
      if (following.status === 401) {
        return { status: "action_required", reason: "Reconnect your X account (the previous authorization expired or was revoked)." };
      }
      if (following.rateLimited) {
        return { status: "unavailable", reason: "X rate limit reached. Please try again later." };
      }
      if (following.status === 403) {
        return {
          status: "unavailable",
          reason: "X API access does not allow reading following lists for this app (API access tier limit).",
          details: { apiStatus: 403 },
        };
      }
      return {
        status: "unavailable",
        reason: "X follow verification is temporarily unavailable. Please try again later.",
        details: { apiStatus: following.status },
      };
    }

    if (following.ids.includes(target.id)) {
      return {
        status: "eligible",
        reason: `@${account.handle ?? "your X account"} follows @${config.targetHandle}.`,
        details: { handle: account.handle ?? null, targetHandle: config.targetHandle },
      };
    }
    return {
      status: "ineligible",
      reason: `Follow @${config.targetHandle} from ${account.handle ? `@${account.handle}` : "your linked X account"}, then check again.`,
      details: { handle: account.handle ?? null, targetHandle: config.targetHandle },
    };
  }

  async validateTelegramChat(chatId: string) {
    return validateTelegramChat(chatId);
  }
}

let defaultService: SocialVerificationService | undefined;

export function getSocialService(): SocialVerificationService {
  if (!defaultService) defaultService = new DefaultSocialService();
  return defaultService;
}

export function setSocialServiceForTests(service: SocialVerificationService | undefined): void {
  defaultService = service;
}

export function clearXUserIdCacheForTests(): void {
  xUserIdCache.clear();
}
