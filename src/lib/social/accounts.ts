import type { SocialAccount, SocialProvider } from "@prisma/client";
import { AppError } from "../errors";
import { prisma } from "../prisma";
import { encryptToken } from "./crypto";

const PROVIDER_LABEL: Record<SocialProvider, string> = {
  DISCORD: "Discord",
  TELEGRAM: "Telegram",
  X: "X",
};

export type LinkSocialAccountInput = {
  provider: SocialProvider;
  walletAddress: string;
  providerUserId: string;
  handle?: string | null;
  displayName?: string | null;
  accessToken?: string | null;
  refreshToken?: string | null;
  expiresAt?: Date | null;
  scopes?: string | null;
};

/**
 * Links a provider account to a wallet. Enforces:
 *  - one provider identity can only ever be linked to one wallet
 *  - one wallet has at most one account per provider (re-linking replaces it)
 * Tokens are encrypted at rest.
 */
export async function linkSocialAccount(input: LinkSocialAccountInput): Promise<SocialAccount> {
  const { provider, walletAddress, providerUserId } = input;

  const existingIdentity = await prisma.socialAccount.findUnique({
    where: { provider_providerUserId: { provider, providerUserId } },
  });
  if (existingIdentity && existingIdentity.walletAddress !== walletAddress) {
    throw new AppError(
      "CONFLICT",
      `This ${PROVIDER_LABEL[provider]} account is already linked to a different wallet. Disconnect it there first or use another account.`,
      409,
    );
  }

  const existingWallet = await prisma.socialAccount.findUnique({
    where: { walletAddress_provider: { walletAddress, provider } },
  });
  if (existingWallet && existingWallet.providerUserId !== providerUserId) {
    await prisma.socialAccount.delete({ where: { id: existingWallet.id } });
  }

  const fields = {
    handle: input.handle ?? null,
    displayName: input.displayName ?? null,
    accessTokenEnc: input.accessToken != null ? encryptToken(input.accessToken) : null,
    refreshTokenEnc: input.refreshToken != null ? encryptToken(input.refreshToken) : null,
    tokenExpiresAt: input.expiresAt ?? null,
    scopes: input.scopes ?? null,
  };

  return prisma.socialAccount.upsert({
    where: { walletAddress_provider: { walletAddress, provider } },
    create: { provider, walletAddress, providerUserId, ...fields },
    update: { providerUserId, ...fields, connectedAt: new Date() },
  });
}
