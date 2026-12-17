import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Logo } from "@/components/Brand";
import { ClaimPanel } from "@/components/ClaimPanel";
import { CampaignStatusPill } from "@/components/status";
import { RequirementList } from "@/components/requirements";
import { ClockIcon, ShieldIcon, UsersIcon } from "@/components/icons";
import { SlotProgress } from "@/components/ui";
import { getPublicCampaign } from "@/lib/campaigns/service";
import { isDemoModeEnabled } from "@/lib/config";
import { formatCkb } from "@/lib/money";
import { formatDateTime, timeUntil } from "@/lib/format";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  try {
    const { campaign } = await getPublicCampaign(slug);
    return {
      title: `${campaign.title} — claim ${formatCkb(BigInt(campaign.rewardPerClaimant))}`,
      description: campaign.description,
    };
  } catch {
    return { title: "Campaign not found" };
  }
}

export default async function PublicClaimPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { slug } = await params;
  const query = await searchParams;
  const socialNotice = query.social === "connected" ? "Your social account is connected. Eligibility has been re-checked." : null;
  const socialError = typeof query.social_error === "string" ? query.social_error : null;

  let data;
  try {
    data = await getPublicCampaign(slug);
  } catch {
    notFound();
  }
  const { campaign } = data;

  const notOpenMessage =
    campaign.displayStatus === "AWAITING_FUNDING"
      ? "This drop is not funded yet. Check back soon."
      : campaign.displayStatus === "COMPLETED"
        ? "All slots for this drop have been claimed."
        : campaign.displayStatus === "EXPIRED"
          ? "This drop has expired and no longer accepts claims."
          : campaign.claimable
            ? null
            : "This drop is not accepting claims right now.";

  return (
    <div className="flex min-h-screen flex-col bg-surface/50">
      <header className="border-b border-line bg-white">
        <div className="mx-auto flex h-[64px] w-full max-w-[860px] items-center justify-between gap-4 px-5 sm:px-7">
          <Logo size={32} />
          <Link href="/dashboard/campaigns/new" className="text-[13px] font-semibold text-ink-soft hover:text-ink">
            Create your own drop
          </Link>
        </div>
      </header>

      <main className="mx-auto w-full max-w-[760px] flex-1 px-4 py-6 sm:px-6 sm:py-10">
        {/* Campaign card */}
        <section className="card overflow-hidden" data-testid="campaign-card">
          <div className="p-5 sm:p-7">
            <div className="flex flex-wrap items-center gap-2">
              <CampaignStatusPill status={campaign.displayStatus} />
              <span className="text-[12.5px] font-medium text-muted">Fiber testnet · CKB rewards</span>
            </div>
            <h1 className="mt-3.5 text-balance text-[27px] leading-[1.12] font-extrabold tracking-[-0.03em] sm:text-[34px]" data-testid="campaign-title">
              {campaign.title}
            </h1>
            <p className="mt-2.5 max-w-[600px] text-pretty text-[15px] leading-relaxed text-ink-soft" data-testid="campaign-description">
              {campaign.description}
            </p>

            <div className="mt-6 grid gap-3 sm:grid-cols-[1.1fr_1fr]">
              <div className="rounded-[16px] border border-brand/20 bg-brand-tint p-4 sm:p-5">
                <div className="text-[12px] font-semibold tracking-wide text-brand-dark uppercase">Reward per claimant</div>
                <div className="mt-1.5 text-[36px] leading-none font-extrabold tracking-[-0.035em] text-ink" data-testid="reward-amount">
                  {formatCkb(BigInt(campaign.rewardPerClaimant))}
                </div>
                <div className="mt-2 text-[13px] text-brand-dark/80">Paid to your Fiber wallet once your claim is confirmed.</div>
              </div>
              <div className="rounded-[16px] border border-line bg-surface/60 p-4 sm:p-5">
                <div className="flex items-center justify-between gap-3">
                  <span className="inline-flex items-center gap-1.5 text-[12px] font-semibold tracking-wide text-muted uppercase">
                    <UsersIcon size={14} /> Slots
                  </span>
                  <span className="text-[13px] font-semibold text-ink" data-testid="slots-left">
                    {campaign.counts.remainingSlots} of {campaign.maxClaimants} left
                  </span>
                </div>
                <div className="mt-3.5">
                  <SlotProgress completed={campaign.counts.completed} pending={campaign.counts.pending} max={campaign.maxClaimants} />
                </div>
                <div className="mt-3 text-[12.5px] text-muted">
                  {campaign.counts.completed} claimed
                  {campaign.counts.pending > 0 ? ` · ${campaign.counts.pending} payment pending` : ""}
                </div>
              </div>
            </div>

            <dl className="mt-4 grid gap-3 sm:grid-cols-2">
              <div className="flex items-start gap-2.5 rounded-[14px] border border-line px-4 py-3">
                <ClockIcon size={17} className="mt-0.5 shrink-0 text-muted" />
                <div>
                  <dt className="text-[12px] font-semibold tracking-wide text-muted uppercase">Expires</dt>
                  <dd className="mt-0.5 text-[13.5px] font-semibold text-ink">
                    {formatDateTime(campaign.expiresAt)}
                    <span className="ml-1.5 font-medium text-muted">({timeUntil(campaign.expiresAt)})</span>
                  </dd>
                </div>
              </div>
              <div className="flex items-start gap-2.5 rounded-[14px] border border-line px-4 py-3">
                <UsersIcon size={17} className="mt-0.5 shrink-0 text-muted" />
                <div className="min-w-0">
                  <dt className="text-[12px] font-semibold tracking-wide text-muted uppercase">Eligibility</dt>
                  <dd className="mt-1.5" data-testid="campaign-eligibility">
                    <RequirementList
                      requirements={campaign.requirements}
                      emptyText="Anyone with a CKB wallet can claim."
                    />
                  </dd>
                </div>
              </div>
            </dl>
          </div>

          <div className="border-t border-line bg-surface/40 p-5 sm:p-7">
            <ClaimPanel
              slug={campaign.slug}
              reward={campaign.rewardPerClaimant}
              claimable={campaign.claimable}
              notOpenMessage={notOpenMessage}
              requirements={campaign.requirements}
              socialNotice={socialNotice}
              socialError={socialError}
              demoMode={isDemoModeEnabled()}
            />
          </div>
        </section>

        <div className="mt-5 flex items-start gap-2.5 rounded-[14px] border border-line bg-white px-4 py-3.5 text-[12.5px] leading-relaxed text-muted">
          <ShieldIcon size={16} className="mt-0.5 shrink-0 text-ink-soft" />
          <p>
            <span className="font-semibold text-ink-soft">How this works:</span> DropLink manages campaign funds during the
            campaign in this MVP. When your claim is confirmed, DropLink pays your Fiber invoice directly and records the
            payment reference. One claim per wallet address.
          </p>
        </div>
      </main>

      <footer className="border-t border-line bg-white py-5">
        <div className="mx-auto flex w-full max-w-[860px] flex-col items-center justify-between gap-2 px-5 text-[12.5px] text-muted sm:flex-row sm:px-7">
          <span>Powered by Fiber Network + CKB</span>
          <Link href="/" className="font-medium hover:text-ink">
            What is DropLink?
          </Link>
        </div>
      </footer>
    </div>
  );
}
