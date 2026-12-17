import { z } from "zod";
import { fail, ok, parseBody } from "@/lib/api";
import { requireSessionAddress } from "@/lib/auth/session";
import { getClaimantCampaignClaim, submitClaim } from "@/lib/claims";

const claimSchema = z.object({
  invoice: z.string().trim().min(10, "Paste your Fiber invoice").max(4096, "Invoice is too long"),
});

export async function GET(_req: Request, ctx: { params: Promise<{ campaign: string }> }) {
  try {
    const address = await requireSessionAddress();
    const { campaign: slug } = await ctx.params;
    const claim = await getClaimantCampaignClaim(slug, address);
    return ok({ claim });
  } catch (e) {
    return fail(e);
  }
}

export async function POST(req: Request, ctx: { params: Promise<{ campaign: string }> }) {
  try {
    const address = await requireSessionAddress();
    const { campaign: slug } = await ctx.params;
    const body = await parseBody(req, claimSchema);
    const claim = await submitClaim({ slug, claimantAddress: address, invoiceAddress: body.invoice });
    return ok({ claim }, claim.status === "PAYMENT_PENDING" ? 202 : 200);
  } catch (e) {
    return fail(e);
  }
}
