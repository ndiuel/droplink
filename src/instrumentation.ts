export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if (!process.env.TELEGRAM_BOT_TOKEN) return;
  try {
    const { ensureTelegramPoller } = await import("./lib/social/telegram");
    ensureTelegramPoller();
  } catch (e) {
    console.error("[droplink] failed to start Telegram poller:", e);
  }
}
