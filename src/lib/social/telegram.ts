import { randomBytes } from "node:crypto";
import { AppError } from "../errors";
import { prisma } from "../prisma";
import { linkSocialAccount } from "./accounts";
import { getTelegramConfig, sanitizeRedirectPath, type TelegramConfig } from "./config";
import { fetchJson, sleep } from "./http";
import type { RequirementStatus, TelegramChatInfo } from "./types";

const LINK_TTL_MS = 10 * 60 * 1000;

type TelegramApiResponse<T> = {
  ok: boolean;
  result?: T;
  description?: string;
  error_code?: number;
};

type TelegramUser = {
  id: number;
  is_bot?: boolean;
  first_name?: string;
  last_name?: string;
  username?: string;
};

type TelegramChat = {
  id: number;
  type?: string;
  title?: string;
  username?: string;
  first_name?: string;
};

type TelegramUpdate = {
  update_id: number;
  message?: { chat: TelegramChat; from?: TelegramUser; text?: string };
  my_chat_member?: {
    chat: TelegramChat;
    from?: TelegramUser;
    new_chat_member?: { status?: string };
  };
};

async function callTelegram<T>(
  cfg: TelegramConfig,
  method: string,
  params: Record<string, unknown>,
  timeoutMs = 12_000,
): Promise<TelegramApiResponse<T>> {
  try {
    const res = await fetchJson(`${cfg.apiBase}/bot${cfg.token}/${method}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(params),
      timeoutMs,
    });
    const body = res.data as TelegramApiResponse<T> | null;
    if (!body || typeof body.ok !== "boolean") {
      return { ok: false, description: `Telegram API returned HTTP ${res.status}` };
    }
    return body;
  } catch (e) {
    return { ok: false, description: e instanceof Error ? e.message : "Telegram API unreachable" };
  }
}

type BotIdentity = { id: number; username: string };
const botIdentityCache = new Map<string, BotIdentity>();

export async function getTelegramBotIdentity(): Promise<BotIdentity | null> {
  const cfg = getTelegramConfig();
  if (!cfg) return null;
  const cached = botIdentityCache.get(cfg.token);
  if (cached) return cached;
  const res = await callTelegram<TelegramUser>(cfg, "getMe", {});
  if (!res.ok || !res.result?.username) return null;
  const identity = { id: res.result.id, username: res.result.username };
  botIdentityCache.set(cfg.token, identity);
  return identity;
}

/** Create a one-time Telegram deep-link token for the signed-in wallet. */
export async function createTelegramLinkToken(
  walletAddress: string,
  redirectTo?: string | null,
): Promise<{ token: string; url: string; expiresAt: string; botUsername: string }> {
  const cfg = getTelegramConfig();
  if (!cfg) {
    throw new AppError("PROVIDER_NOT_CONFIGURED", "Telegram is not configured on this deployment.", 400);
  }
  const bot = await getTelegramBotIdentity();
  if (!bot) {
    throw new AppError("SOCIAL_UNAVAILABLE", "The DropLink Telegram bot is unreachable right now. Please try again later.", 503);
  }
  // Opportunistic cleanup of expired tokens.
  await prisma.socialLinkToken.deleteMany({ where: { expiresAt: { lt: new Date() } } }).catch(() => undefined);
  const token = randomBytes(24).toString("base64url");
  const expiresAt = new Date(Date.now() + LINK_TTL_MS);
  await prisma.socialLinkToken.create({
    data: {
      token,
      provider: "TELEGRAM",
      walletAddress,
      redirectTo: sanitizeRedirectPath(redirectTo, "/dashboard"),
      expiresAt,
    },
  });
  return {
    token,
    url: `https://t.me/${bot.username}?start=${token}`,
    expiresAt: expiresAt.toISOString(),
    botUsername: bot.username,
  };
}

export async function getTelegramLinkStatus(
  walletAddress: string,
  token: string,
): Promise<{ linked: boolean; expired: boolean; pending: boolean }> {
  const row = await prisma.socialLinkToken.findUnique({ where: { token } });
  if (!row || row.provider !== "TELEGRAM" || row.walletAddress !== walletAddress) {
    throw new AppError("NOT_FOUND", "Telegram link request not found", 404);
  }
  const account = await prisma.socialAccount.findUnique({
    where: { walletAddress_provider: { walletAddress, provider: "TELEGRAM" } },
  });
  const expired = row.expiresAt.getTime() <= Date.now();
  const linked = row.consumedAt !== null && !!account;
  return { linked, expired: !linked && expired, pending: !linked && !expired };
}

async function sendBotMessage(cfg: TelegramConfig, chatId: number, text: string): Promise<void> {
  await callTelegram(cfg, "sendMessage", { chat_id: chatId, text, disable_web_page_preview: true }).catch(() => undefined);
}

/** Persist chat membership changes so creators can pick a chat where the bot is admin. */
async function handleMyChatMember(update: NonNullable<TelegramUpdate["my_chat_member"]>): Promise<void> {
  const chat = update.chat;
  const status = update.new_chat_member?.status ?? "";
  const botIsAdmin = status === "administrator" || status === "creator";
  const isMember = botIsAdmin || status === "member" || status === "restricted";
  const chatId = String(chat.id);
  if (!isMember) {
    await prisma.telegramChat.updateMany({ where: { chatId }, data: { botIsAdmin: false } }).catch(() => undefined);
    return;
  }
  const title = chat.title ?? (chat.username ? `@${chat.username}` : chat.first_name ?? chatId);
  await prisma.telegramChat.upsert({
    where: { chatId },
    create: { chatId, title, chatType: chat.type ?? null, botIsAdmin },
    update: { title, chatType: chat.type ?? null, botIsAdmin },
  });
}

/** Handle one Telegram update (message /start <token> or my_chat_member). Exported for tests. */
export async function processTelegramUpdate(update: TelegramUpdate, cfgOverride?: TelegramConfig): Promise<void> {
  const cfg = cfgOverride ?? getTelegramConfig();
  if (!cfg) return;

  if (update.my_chat_member) {
    await handleMyChatMember(update.my_chat_member);
    return;
  }

  const message = update.message;
  if (!message?.from || !message.chat) return;
  const text = message.text ?? "";
  if (!text.startsWith("/start")) return;
  const payload = text.slice("/start".length).trim();
  const reply = async (msg: string) => sendBotMessage(cfg, message.chat.id, msg);
  if (!payload) {
    await reply(
      "👋 This is the DropLink verification bot. To link your Telegram account, click “Connect Telegram” on the DropLink claim page and press Start from the button there.",
    );
    return;
  }

  const row = await prisma.socialLinkToken.findUnique({ where: { token: payload } });
  const now = Date.now();
  if (!row || row.provider !== "TELEGRAM" || row.consumedAt !== null || row.expiresAt.getTime() <= now) {
    await reply("⚠️ This DropLink link is invalid or has expired. Return to DropLink and click “Connect Telegram” again.");
    return;
  }

  const displayName = [message.from.first_name, message.from.last_name].filter(Boolean).join(" ") || message.from.username || "Telegram user";
  try {
    await linkSocialAccount({
      provider: "TELEGRAM",
      walletAddress: row.walletAddress,
      providerUserId: String(message.from.id),
      handle: message.from.username ?? null,
      displayName,
    });
  } catch (e) {
    const msg = e instanceof AppError ? e.message : "Could not link this Telegram account.";
    await reply(`⚠️ ${msg}`);
    return;
  }

  const consumed = await prisma.socialLinkToken.updateMany({
    where: { id: row.id, consumedAt: null },
    data: { consumedAt: new Date() },
  });
  if (consumed.count !== 1) {
    // Lost a race: another /start consumed this token first. The link above was still valid.
    await reply("✅ This Telegram account is already linked to DropLink.");
    return;
  }
  await reply("✅ Telegram linked to DropLink. Return to the DropLink page to verify your eligibility and claim.");
}

// ---------------------------------------------------------------------------
// Long polling worker
// ---------------------------------------------------------------------------

type PollerGlobal = typeof globalThis & { __droplinkTelegramPoller?: string };
const pollerGlobal = globalThis as PollerGlobal;

async function persistOffset(offset: number): Promise<void> {
  await prisma.telegramBotState.upsert({
    where: { id: "singleton" },
    create: { id: "singleton", updateOffset: BigInt(offset) },
    update: { updateOffset: BigInt(offset) },
  });
}

async function pollLoop(cfg: TelegramConfig): Promise<void> {
  let offset = 0;
  try {
    const state = await prisma.telegramBotState.findUnique({ where: { id: "singleton" } });
    if (state) offset = Number(state.updateOffset);
  } catch {
    // ignore; will initialize lazily
  }
  for (;;) {
    try {
      const res = await callTelegram<TelegramUpdate[]>(
        cfg,
        "getUpdates",
        { offset: offset > 0 ? offset : undefined, timeout: 25, allowed_updates: ["message", "my_chat_member"] },
        40_000,
      );
      if (res.ok && Array.isArray(res.result) && res.result.length > 0) {
        for (const update of res.result) {
          try {
            await processTelegramUpdate(update, cfg);
          } catch (e) {
            console.error("[droplink] telegram update failed:", e);
          }
          offset = Math.max(offset, update.update_id + 1);
        }
        await persistOffset(offset);
      } else if (!res.ok) {
        // Conflicting webhook / invalid token / network: back off to avoid hot looping.
        await sleep(5000);
      }
    } catch (e) {
      console.error("[droplink] telegram poll error:", e instanceof Error ? e.message : e);
      await sleep(5000);
    }
  }
}

/**
 * Starts the Telegram long-poll worker once per process (no public webhook/domain needed).
 * Safe to call from any route; does nothing when Telegram is not configured.
 */
export function ensureTelegramPoller(): void {
  const cfg = getTelegramConfig();
  if (!cfg) return;
  if (pollerGlobal.__droplinkTelegramPoller === cfg.token) return;
  pollerGlobal.__droplinkTelegramPoller = cfg.token;
  void pollLoop(cfg);
}

/** Reset the poller marker in tests. */
export function resetTelegramPollerForTests(): void {
  delete pollerGlobal.__droplinkTelegramPoller;
}

// ---------------------------------------------------------------------------
// Verification (used by eligibility engine)
// ---------------------------------------------------------------------------

export async function validateTelegramChat(chatId: string): Promise<TelegramChatInfo> {
  const cfg = getTelegramConfig();
  if (!cfg) throw new Error("Telegram is not configured");
  const bot = await getTelegramBotIdentity();
  if (!bot) throw new Error("The DropLink Telegram bot is unreachable. Check TELEGRAM_BOT_TOKEN.");
  const chatRes = await callTelegram<TelegramChat>(cfg, "getChat", { chat_id: chatId });
  if (!chatRes.ok || !chatRes.result) {
    throw new Error(chatRes.description ?? "Telegram chat not found");
  }
  const chat = chatRes.result;
  const memberRes = await callTelegram<{ status?: string }>(cfg, "getChatMember", {
    chat_id: chat.id,
    user_id: bot.id,
  });
  if (!memberRes.ok) {
    throw new Error(memberRes.description ?? "Could not check the bot's permissions in this chat");
  }
  const status = memberRes.result?.status ?? "";
  const botIsAdmin = status === "administrator" || status === "creator";
  if (!botIsAdmin) {
    throw new Error(`The DropLink bot (@${bot.username}) is not an administrator in this chat. Add it as an admin and try again.`);
  }
  const title = chat.title ?? (chat.username ? `@${chat.username}` : String(chat.id));
  const normalized = chat.username ? `@${chat.username}` : String(chat.id);
  return { chatId: normalized, title, chatType: chat.type ?? "channel", botIsAdmin };
}

export async function verifyTelegramMembership(
  walletAddress: string,
  config: { chatId: string; chatTitle?: string | null },
): Promise<{ status: RequirementStatus; reason: string; details?: Record<string, string | number | boolean | null> }> {
  const account = await prisma.socialAccount.findUnique({
    where: { walletAddress_provider: { walletAddress, provider: "TELEGRAM" } },
  });
  if (!account) {
    return { status: "action_required", reason: "Connect your Telegram account to verify membership." };
  }
  const cfg = getTelegramConfig();
  if (!cfg) {
    return { status: "unavailable", reason: "Telegram is not configured on this deployment." };
  }
  const res = await callTelegram<{ status?: string; is_member?: boolean }>(cfg, "getChatMember", {
    chat_id: config.chatId,
    user_id: Number(account.providerUserId),
  });
  const handle = account.handle ? `@${account.handle}` : account.displayName ?? "your Telegram account";
  if (res.ok && res.result) {
    const status = res.result.status ?? "";
    if (["creator", "administrator", "member"].includes(status) || (status === "restricted" && res.result.is_member)) {
      return {
        status: "eligible",
        reason: `Telegram membership verified for ${handle}.`,
        details: { handle: account.handle ?? null, chatId: config.chatId },
      };
    }
    return {
      status: "ineligible",
      reason: `Join the Telegram chat with ${handle}, then check again.`,
      details: { handle: account.handle ?? null, chatId: config.chatId },
    };
  }
  const description = (res.description ?? "").toLowerCase();
  if (description.includes("user not found") || description.includes("participant")) {
    return {
      status: "ineligible",
      reason: `Join the Telegram chat with ${handle}, then check again.`,
      details: { handle: account.handle ?? null, chatId: config.chatId },
    };
  }
  if (
    description.includes("chat not found") ||
    description.includes("chat_admin_required") ||
    description.includes("not enough rights") ||
    description.includes("member list is inaccessible") ||
    description.includes("bot was kicked") ||
    description.includes("bot is not a member")
  ) {
    return {
      status: "unavailable",
      reason: "Telegram verification isn't configured correctly for this chat (the DropLink bot must be an administrator).",
    };
  }
  return {
    status: "unavailable",
    reason: "Telegram verification is temporarily unavailable. Please try again shortly.",
    details: { apiError: res.description ?? null },
  };
}
