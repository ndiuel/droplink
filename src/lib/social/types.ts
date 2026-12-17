import type { DiscordMemberConfig, TelegramMemberConfig, XFollowConfig } from "../eligibility/config";

export type RequirementStatus = "eligible" | "ineligible" | "action_required" | "unavailable";

/** Outcome of one social verification attempt. */
export type SocialCheckOutcome = {
  status: RequirementStatus;
  reason: string;
  details?: Record<string, string | number | boolean | null>;
};

export type TelegramChatInfo = {
  chatId: string;
  title: string;
  chatType: string;
  botIsAdmin: boolean;
};

/** Injectable social verification backend (mocked in tests). */
export interface SocialVerificationService {
  verifyDiscord(walletAddress: string, config: DiscordMemberConfig): Promise<SocialCheckOutcome>;
  verifyTelegram(walletAddress: string, config: TelegramMemberConfig): Promise<SocialCheckOutcome>;
  verifyXAccount(walletAddress: string): Promise<SocialCheckOutcome>;
  verifyXFollow(walletAddress: string, config: XFollowConfig): Promise<SocialCheckOutcome>;
  validateTelegramChat(chatId: string): Promise<TelegramChatInfo>;
}

export type SocialProfile = {
  providerUserId: string;
  handle: string | null;
  displayName: string | null;
  accessToken: string;
  refreshToken: string | null;
  expiresAt: Date | null;
  scopes: string | null;
};
