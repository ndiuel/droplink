import { fail, ok } from "@/lib/api";
import { requireSessionAddress } from "@/lib/auth/session";
import { getTelegramLinkStatus } from "@/lib/social/telegram";

export async function GET(_req: Request, ctx: { params: Promise<{ token: string }> }) {
  try {
    const address = await requireSessionAddress();
    const { token } = await ctx.params;
    const status = await getTelegramLinkStatus(address, token);
    return ok(status);
  } catch (e) {
    return fail(e);
  }
}
