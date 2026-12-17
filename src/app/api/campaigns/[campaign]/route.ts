import { fail, ok } from "@/lib/api";
import { requireSessionAddress } from "@/lib/auth/session";
import { getCreatorCampaignDetail, requireOwnedCampaign } from "@/lib/campaigns/service";
import { reconcilePendingClaimsForCampaign } from "@/lib/claims";

export async function GET(_req: Request, ctx: { params: Promise<{ campaign: string }> }) {
  try {
    const address = await requireSessionAddress();
    const { campaign: campaignId } = await ctx.params;
    await requireOwnedCampaign(campaignId, address);
    await reconcilePendingClaimsForCampaign(campaignId);
    const detail = await getCreatorCampaignDetail(campaignId, address);
    return ok(detail);
  } catch (e) {
    return fail(e);
  }
}
