import { fail, ok } from "@/lib/api";
import { requireSessionAddress } from "@/lib/auth/session";
import { getPublicCampaign } from "@/lib/campaigns/service";
import { prisma } from "@/lib/prisma";
import { evaluateEligibility, fromRequirementRows } from "@/lib/eligibility/engine";

export async function POST(_req: Request, ctx: { params: Promise<{ campaign: string }> }) {
  try {
    const address = await requireSessionAddress();
    const { campaign: slug } = await ctx.params;
    const { campaign } = await getPublicCampaign(slug);
    const row = await prisma.campaign.findUniqueOrThrow({
      where: { slug },
      include: { requirements: { orderBy: { createdAt: "asc" } } },
    });

    const eligibility = await evaluateEligibility({
      campaignId: row.id,
      claimantAddress: address,
      requirements: fromRequirementRows(row.requirements),
    });

    const existingActive = await prisma.claim.findFirst({
      where: {
        campaignId: row.id,
        claimantAddress: address,
        status: { in: ["RESERVED", "PAYMENT_PENDING", "COMPLETED"] },
      },
      select: { id: true, status: true },
    });

    return ok({
      eligibility,
      existingClaim: existingActive,
      campaign: {
        claimable: campaign.claimable,
        displayStatus: campaign.displayStatus,
        remainingSlots: campaign.counts.remainingSlots,
        slug: campaign.slug,
      },
    });
  } catch (e) {
    return fail(e);
  }
}
