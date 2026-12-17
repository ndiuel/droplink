import { fail, ok } from "@/lib/api";
import { requireSessionAddress } from "@/lib/auth/session";
import { createDemoClaimInvoice } from "@/lib/demo";

export async function POST(_req: Request, ctx: { params: Promise<{ campaign: string }> }) {
  try {
    const address = await requireSessionAddress();
    const { campaign: slug } = await ctx.params;
    const result = await createDemoClaimInvoice({ slug, claimantAddress: address });
    return ok(result);
  } catch (e) {
    return fail(e);
  }
}
