import { fail, ok } from "@/lib/api";
import { requireSessionAddress } from "@/lib/auth/session";
import { getClaimForClaimant } from "@/lib/claims";

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const address = await requireSessionAddress();
    const { id } = await ctx.params;
    const claim = await getClaimForClaimant(id, address);
    return ok({ claim });
  } catch (e) {
    return fail(e);
  }
}
