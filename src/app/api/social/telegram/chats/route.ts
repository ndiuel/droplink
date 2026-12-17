import { fail, ok } from "@/lib/api";
import { requireSessionAddress } from "@/lib/auth/session";
import { prisma } from "@/lib/prisma";
import { ensureTelegramPoller } from "@/lib/social/telegram";

export async function GET() {
  try {
    await requireSessionAddress();
    ensureTelegramPoller();
    const chats = await prisma.telegramChat.findMany({
      where: { botIsAdmin: true },
      orderBy: { updatedAt: "desc" },
      take: 50,
      select: { chatId: true, title: true, chatType: true, updatedAt: true },
    });
    return ok({ chats });
  } catch (e) {
    return fail(e);
  }
}
