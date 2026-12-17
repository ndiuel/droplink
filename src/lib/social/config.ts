import { getAppUrl } from "../config";

export type ProviderAvailability = {
  discord: boolean;
  telegram: boolean;
  x: boolean;
  xFollow: boolean;
};

export type DiscordConfig = { clientId: string; clientSecret: string; redirectUri: string };
export type TelegramConfig = { token: string; apiBase: string };
export type XConfig = { clientId: string; clientSecret: string; redirectUri: string; followEnabled: boolean };

function env(name: string): string | undefined {
  const value = process.env[name];
  return value && value.trim().length > 0 ? value.trim() : undefined;
}

export function getDiscordConfig(): DiscordConfig | null {
  const clientId = env("DISCORD_CLIENT_ID");
  const clientSecret = env("DISCORD_CLIENT_SECRET");
  if (!clientId || !clientSecret) return null;
  return {
    clientId,
    clientSecret,
    redirectUri: env("DISCORD_REDIRECT_URI") ?? `${getAppUrl()}/api/social/discord/callback`,
  };
}

export function getTelegramConfig(): TelegramConfig | null {
  const token = env("TELEGRAM_BOT_TOKEN");
  if (!token) return null;
  return { token, apiBase: env("TELEGRAM_API_BASE") ?? "https://api.telegram.org" };
}

export function getXConfig(): XConfig | null {
  const clientId = env("X_CLIENT_ID");
  const clientSecret = env("X_CLIENT_SECRET");
  if (!clientId || !clientSecret) return null;
  return {
    clientId,
    clientSecret,
    redirectUri: env("X_REDIRECT_URI") ?? `${getAppUrl()}/api/social/x/callback`,
    followEnabled: env("X_ENABLE_FOLLOW_CHECK") === "true",
  };
}

export function getSocialAvailability(): ProviderAvailability {
  const x = getXConfig();
  return {
    discord: getDiscordConfig() !== null,
    telegram: getTelegramConfig() !== null,
    x: x !== null,
    xFollow: x !== null && x.followEnabled,
  };
}

/** Only allow relative in-app redirect targets (prevents open redirects). */
export function sanitizeRedirectPath(value: string | null | undefined, fallback = "/dashboard"): string {
  if (!value) return fallback;
  const trimmed = value.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//") || trimmed.includes("\\") || trimmed.length > 300) {
    return fallback;
  }
  return trimmed;
}
