import { fail, ok } from "@/lib/api";
import { requireSessionAddress } from "@/lib/auth/session";
import { payCampaignFundingWithDemoWallet } from "@/lib/demo";

export async function POST(_req: Request, ctx: { params: Promise<{ campaign: string }> }) {
  try {
    const address = await requireSessionAddress();
    const { campaign: campaignId } = await ctx.params;
    const result = await payCampaignFundingWithDemoWallet({ campaignId, creatorAddress: address });
    return ok(result);
  } catch (e) {
    return fail(e);
  }
}
