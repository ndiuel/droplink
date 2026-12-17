import { z } from "zod";
import { fail, ok, parseBody } from "@/lib/api";
import { requireSessionAddress } from "@/lib/auth/session";
import { createTelegramLinkToken, ensureTelegramPoller } from "@/lib/social/telegram";

const schema = z.object({ redirect: z.string().max(300).optional() }).optional();

export async function POST(req: Request) {
  try {
    const address = await requireSessionAddress();
    const body = await parseBody(req, schema);
    ensureTelegramPoller();
    const result = await createTelegramLinkToken(address, body?.redirect);
    return ok(result);
  } catch (e) {
    return fail(e);
  }
}
