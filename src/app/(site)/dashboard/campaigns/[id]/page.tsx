import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ConnectPanel } from "@/components/ConnectPanel";
import { ArrowUpRightIcon } from "@/components/icons";
import { CampaignStatusPill, ClaimStatusPill, PaymentStatusPill } from "@/components/status";
import { RequirementList } from "@/components/requirements";
import { CopyButton, Notice, Pill, SlotProgress } from "@/components/ui";
import { getSessionAddress } from "@/lib/auth/session";
import { getCreatorCampaignDetail } from "@/lib/campaigns/service";
import { reconcilePendingClaimsForCampaign } from "@/lib/claims";
import { formatCkb, shortRef } from "@/lib/money";
import { formatDateTime, timeUntil } from "@/lib/format";

export const metadata: Metadata = { title: "Campaign details" };
export const dynamic = "force-dynamic";

export default async function CampaignDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const address = await getSessionAddress();
  if (!address) {
    return (
      <div className="container-page">
        <ConnectPanel title="Connect your wallet to view this campaign" />
      </div>
    );
  }

  const { id } = await params;
  let detail;
  try {
    // Best-effort reconciliation of pending payments before rendering.
    await reconcilePendingClaimsForCampaign(id);
    detail = await getCreatorCampaignDetail(id, address);
  } catch {
    notFound();
  }
  const { campaign, claims, payments } = detail;
  const fundingPayment = payments.find((p) => p.type === "FUNDING_IN" && p.status === "SUCCEEDED") ?? campaign.latestFundingPayment;

  return (
      <div className="container-page py-8 sm:py-11">
        <Link href="/dashboard" className="text-[13.5px] font-semibold text-muted hover:text-ink">
          ← Back to dashboard
        </Link>

        <div className="mt-4 flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-3">
              <h1 className="text-[28px] leading-tight font-extrabold tracking-[-0.03em] break-words sm:text-[34px]">{campaign.title}</h1>
              <span data-testid="campaign-status">
                <CampaignStatusPill status={campaign.displayStatus} />
              </span>
            </div>
            <p className="mt-2 max-w-[640px] text-[15px] leading-relaxed text-muted">{campaign.description}</p>
            <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1.5 text-[13px] text-muted">
              <span>
                Created {formatDateTime(campaign.createdAt)}
              </span>
              <span>
                {campaign.isExpired ? "Expired" : "Expires"} {formatDateTime(campaign.expiresAt)}
                {!campaign.isExpired ? ` · ${timeUntil(campaign.expiresAt)}` : ""}
              </span>
            </div>
          </div>
          <div className="flex shrink-0 flex-wrap gap-2">
            {campaign.displayStatus === "AWAITING_FUNDING" ? (
              <Link href={`/dashboard/campaigns/${campaign.id}/fund`} className="btn btn-primary">
                Complete funding
              </Link>
            ) : null}
          </div>
        </div>

        <div className="mt-7 grid gap-5 lg:grid-cols-[minmax(0,1fr)_340px] lg:items-start">
          <div className="space-y-5">
            {/* Share link */}
            <section className="card-flat p-5">
              <div className="text-[12.5px] font-semibold tracking-wide text-muted uppercase">Shareable claim link</div>
              <div className="mt-2.5 flex flex-col gap-2.5 sm:flex-row sm:items-center">
                <div
                  className="mono min-w-0 flex-1 truncate rounded-[11px] border border-line bg-surface px-3.5 py-2.5 text-[13px] text-ink"
                  title={campaign.shareUrl}
                  data-testid="share-url"
                >
                  {campaign.shareUrl}
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <CopyButton value={campaign.shareUrl} label="Copy link" copiedLabel="Link copied" className="flex-1 sm:flex-none" />
                  <Link
                    href={`/c/${campaign.slug}`}
                    target="_blank"
                    rel="noreferrer"
                    className="btn btn-secondary btn-sm"
                    title="Open public claim page"
                  >
                    <ArrowUpRightIcon size={15} />
                    <span className="hidden sm:inline">Open</span>
                  </Link>
                </div>
              </div>
              {campaign.displayStatus === "AWAITING_FUNDING" ? (
                <p className="mt-2.5 text-[12.5px] text-muted">The link starts accepting claims as soon as the campaign is funded.</p>
              ) : null}
            </section>

            {/* Progress */}
            <section className="card-flat p-5 sm:p-6">
              <div className="flex flex-wrap items-end justify-between gap-4">
                <div>
                  <h2 className="text-[15px] font-bold">Claims progress</h2>
                  <div className="mt-1.5 flex items-baseline gap-2">
                    <span className="text-[32px] leading-none font-extrabold tracking-[-0.03em]" data-testid="completed-count">
                      {campaign.counts.completed}
                    </span>
                    <span className="text-[17px] font-semibold text-muted">of {campaign.maxClaimants} claimed</span>
                  </div>
                </div>
                <Pill tone={campaign.counts.remainingSlots === 0 ? "neutral" : "success"} dot={false}>
                  {campaign.counts.remainingSlots} {campaign.counts.remainingSlots === 1 ? "slot" : "slots"} remaining
                </Pill>
              </div>
              <div className="mt-5">
                <SlotProgress completed={campaign.counts.completed} pending={campaign.counts.pending} max={campaign.maxClaimants} />
              </div>
              <div className="mt-2.5 flex flex-wrap gap-x-5 gap-y-1 text-[12px] text-muted">
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full bg-brand" /> Completed
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full bg-warning/70" /> Pending
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full bg-surface-2 ring-1 ring-line-strong" /> Open
                </span>
              </div>

              <dl className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div className="rounded-[12px] border border-line px-3.5 py-3">
                  <dt className="text-[12px] font-medium text-muted">Remaining reward pool</dt>
                  <dd className="mt-1 text-[17px] font-bold tracking-[-0.02em]" data-testid="remaining-pool">
                    {formatCkb(BigInt(campaign.amounts.remainingPool))}
                  </dd>
                </div>
                <div className="rounded-[12px] border border-line px-3.5 py-3">
                  <dt className="text-[12px] font-medium text-muted">Distributed</dt>
                  <dd className="mt-1 text-[17px] font-bold tracking-[-0.02em]" data-testid="distributed-amount">
                    {formatCkb(BigInt(campaign.amounts.distributed))}
                  </dd>
                </div>
                <div className="rounded-[12px] border border-line px-3.5 py-3">
                  <dt className="text-[12px] font-medium text-muted">Pending rewards</dt>
                  <dd className="mt-1 text-[17px] font-bold tracking-[-0.02em]">{formatCkb(BigInt(campaign.amounts.reserved))}</dd>
                </div>
                <div className="rounded-[12px] border border-line px-3.5 py-3">
                  <dt className="text-[12px] font-medium text-muted">Reward per claimant</dt>
                  <dd className="mt-1 text-[17px] font-bold tracking-[-0.02em]">{formatCkb(BigInt(campaign.rewardPerClaimant))}</dd>
                </div>
              </dl>
            </section>

            {/* Claims */}
            <section className="card-flat overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-4">
                <h2 className="text-[15px] font-bold">Claims</h2>
                <div className="flex flex-wrap gap-2 text-[12px]">
                  <Pill tone="success" dot={false}>
                    {campaign.counts.completed} successful
                  </Pill>
                  <Pill tone="warning" dot={false}>
                    {campaign.counts.pending} pending
                  </Pill>
                  <Pill tone={campaign.counts.failed > 0 ? "danger" : "neutral"} dot={false}>
                    {campaign.counts.failed} failed
                  </Pill>
                </div>
              </div>

              {claims.length === 0 ? (
                <div className="px-5 py-10 text-center">
                  <div className="text-[15px] font-semibold">No claims yet</div>
                  <p className="mx-auto mt-1 max-w-[380px] text-[13.5px] leading-relaxed text-muted">
                    Share the claim link to start receiving claims. Every successful and failed payout will appear here with
                    its Fiber payment reference.
                  </p>
                </div>
              ) : (
                <ul className="divide-y divide-line">
                  {claims.map((claim) => (
                    <li key={claim.id} className="px-5 py-4" data-testid={`claim-row-${claim.id}`}>
                      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-start sm:justify-between">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-[15px] font-bold">{formatCkb(BigInt(claim.amount))}</span>
                            <ClaimStatusPill status={claim.status} />
                          </div>
                          <div className="mono mt-1.5 text-[12.5px] break-all text-ink-soft" title={claim.claimantAddress}>
                            {shortRef(claim.claimantAddress, 14, 10)}
                          </div>
                          <div className="mt-1 text-[12.5px] text-muted">
                            {formatDateTime(claim.createdAt)}
                            {claim.completedAt ? ` · Completed ${formatDateTime(claim.completedAt)}` : ""}
                            {claim.payment?.fee ? ` · Fee ${formatCkb(BigInt(claim.payment.fee))}` : ""}
                          </div>
                          {claim.failureReason ? (
                            <div className="mt-2">
                              <Notice tone="danger">{claim.failureReason}</Notice>
                            </div>
                          ) : null}
                        </div>
                        <div className="flex shrink-0 items-center gap-2 sm:flex-col sm:items-end">
                          <span className="text-[11.5px] font-semibold tracking-wide text-muted uppercase">Payment ref</span>
                          <div className="flex items-center gap-1.5">
                            <span className="mono text-[12px] text-ink-soft" title={claim.paymentHash}>
                              {shortRef(claim.paymentHash, 10, 8)}
                            </span>
                            <CopyButton value={claim.paymentHash} iconOnly label="Copy payment reference" />
                          </div>
                        </div>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>

          {/* Sidebar */}
          <aside className="space-y-4">
            <section className="card-flat p-5">
              <div className="flex items-center justify-between gap-3">
                <h2 className="text-[15px] font-bold">Funding status</h2>
                <Pill tone={campaign.status === "FUNDED" ? "success" : "warning"}>
                  {campaign.status === "FUNDED" ? "Funded" : "Awaiting funding"}
                </Pill>
              </div>
              <dl className="mt-4 space-y-3 text-[13.5px]">
                <div className="flex justify-between gap-3">
                  <dt className="text-muted">Total pool</dt>
                  <dd className="font-semibold">{formatCkb(BigInt(campaign.totalFunding))}</dd>
                </div>
                <div className="flex justify-between gap-3">
                  <dt className="text-muted">Funded</dt>
                  <dd className="font-semibold">
                    {formatCkb(BigInt(campaign.status === "FUNDED" ? campaign.totalFunding : "0"))}
                  </dd>
                </div>
                <div className="flex justify-between gap-3">
                  <dt className="text-muted">Funded at</dt>
                  <dd className="text-right font-medium">{campaign.fundedAt ? formatDateTime(campaign.fundedAt) : "—"}</dd>
                </div>
                {fundingPayment ? (
                  <div className="border-t border-line pt-3">
                    <dt className="text-[12px] font-semibold tracking-wide text-muted uppercase">Funding payment reference</dt>
                    <dd className="mt-1.5 flex items-center justify-between gap-2">
                      <span className="mono truncate text-[12px] text-ink-soft" title={fundingPayment.paymentHash}>
                        {shortRef(fundingPayment.paymentHash, 12, 10)}
                      </span>
                      <CopyButton value={fundingPayment.paymentHash} iconOnly label="Copy funding reference" />
                    </dd>
                  </div>
                ) : null}
              </dl>
              {campaign.status === "AWAITING_FUNDING" ? (
                <Link href={`/dashboard/campaigns/${campaign.id}/fund`} className="btn btn-primary mt-4 w-full">
                  {fundingPayment && fundingPayment.status === "PENDING" ? "Continue funding" : "Fund campaign"}
                </Link>
              ) : null}
              <p className="mt-4 border-t border-line pt-3 text-[12px] leading-relaxed text-muted">
                DropLink manages campaign funds during the campaign in this MVP. Not trustless escrow.
              </p>
            </section>

            <section className="card-flat p-5">
              <h2 className="text-[15px] font-bold">Eligibility</h2>
              <div className="mt-3" data-testid="campaign-requirements">
                <RequirementList requirements={campaign.requirements} />
              </div>
              <p className="mt-3 border-t border-line pt-3 text-[12px] leading-relaxed text-muted">
                Checked automatically when a claimant signs in. All listed requirements must be met.
              </p>
            </section>

            <section className="card-flat p-5">
              <div className="flex items-center justify-between gap-3">
                <h2 className="text-[15px] font-bold">Payment ledger</h2>
                <Link href="/dashboard/transactions" className="text-[12.5px] font-semibold text-brand hover:text-brand-dark">
                  All transactions
                </Link>
              </div>
              {payments.length === 0 ? (
                <p className="mt-2.5 text-[13px] text-muted">No payment records yet.</p>
              ) : (
                <ul className="mt-3 space-y-3">
                  {payments.slice(0, 8).map((p) => (
                    <li key={p.id} className="flex items-start justify-between gap-3 border-b border-line pb-3 last:border-b-0 last:pb-0">
                      <div className="min-w-0">
                        <div className="text-[13px] font-semibold">
                          {p.type === "FUNDING_IN" ? "Campaign funding" : "Claimant reward"}
                        </div>
                        <div className="mono mt-0.5 truncate text-[11.5px] text-muted" title={p.paymentHash}>
                          {shortRef(p.paymentHash, 10, 6)}
                        </div>
                      </div>
                      <div className="shrink-0 text-right">
                        <div className="text-[13px] font-semibold">{formatCkb(BigInt(p.amount))}</div>
                        <div className="mt-1">
                          <PaymentStatusPill type={p.type} status={p.status} />
                        </div>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </aside>
        </div>
      </div>
  );
}
