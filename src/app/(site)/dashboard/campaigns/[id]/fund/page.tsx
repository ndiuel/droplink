import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import Link from "next/link";
import { ConnectPanel } from "@/components/ConnectPanel";
import { FundingPanel } from "@/components/FundingPanel";
import { getSessionAddress } from "@/lib/auth/session";
import { requireOwnedCampaign } from "@/lib/campaigns/service";
import { isDemoModeEnabled } from "@/lib/config";
import { fromRequirementRows } from "@/lib/eligibility/engine";
import { prisma } from "@/lib/prisma";

export const metadata: Metadata = { title: "Fund campaign" };
export const dynamic = "force-dynamic";

export default async function FundCampaignPage({ params }: { params: Promise<{ id: string }> }) {
  const address = await getSessionAddress();
  if (!address) {
    return (
      <div className="container-page">
        <ConnectPanel
          title="Connect your wallet to fund this campaign"
          description="Sign in with the wallet that created this campaign to generate its funding invoice."
        />
      </div>
    );
  }

  const { id } = await params;
  let campaign;
  try {
    campaign = await requireOwnedCampaign(id, address);
  } catch {
    notFound();
  }

  if (campaign.status === "FUNDED") {
    redirect(`/dashboard/campaigns/${id}`);
  }

  return (
    <div className="container-page py-8 sm:py-11">
      <div className="mb-6">
        <Link href={`/dashboard/campaigns/${id}`} className="text-[13.5px] font-semibold text-muted hover:text-ink">
          ← Back to campaign
        </Link>
        <h1 className="mt-2 text-[30px] leading-tight font-extrabold tracking-[-0.03em] sm:text-[36px]">Fund your campaign</h1>
        <p className="mt-1.5 max-w-[580px] text-[15px] leading-relaxed text-muted">
          Pay the funding invoice below with Fiber. Once DropLink&apos;s node confirms the payment, your drop goes live and the
          claim link starts working.
        </p>
      </div>

      <FundingPanel
        campaignId={campaign.id}
        title={campaign.title}
        rewardPerClaimant={campaign.rewardPerClaimant.toString()}
        maxClaimants={campaign.maxClaimants}
        totalFunding={campaign.totalFunding.toString()}
        expiresAt={campaign.expiresAt.toISOString()}
        demoMode={isDemoModeEnabled()}
        requirements={fromRequirementRows(
          await prisma.campaignRequirement.findMany({
            where: { campaignId: campaign.id },
            orderBy: { createdAt: "asc" },
          }),
        )}
      />
    </div>
  );
}
