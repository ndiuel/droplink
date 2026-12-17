import { fail, ok } from "@/lib/api";
import { requireSessionAddress } from "@/lib/auth/session";
import { verifyCampaignFunding } from "@/lib/funding";

export async function POST(_req: Request, ctx: { params: Promise<{ campaign: string }> }) {
  try {
    const address = await requireSessionAddress();
    const { campaign: campaignId } = await ctx.params;
    const result = await verifyCampaignFunding(campaignId, address);
    return ok(result);
  } catch (e) {
    return fail(e);
  }
}
