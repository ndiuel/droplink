import type { Metadata } from "next";
import Link from "next/link";
import { ConnectPanel } from "@/components/ConnectPanel";
import { ArrowRightIcon, PlusIcon } from "@/components/icons";
import { CampaignStatusPill } from "@/components/status";
import { summarizeRequirements } from "@/components/requirements";
import { CopyButton, SlotProgress } from "@/components/ui";
import { getSessionAddress } from "@/lib/auth/session";
import { getCreatorSummary, listCreatorCampaigns } from "@/lib/campaigns/service";
import { formatCkb } from "@/lib/money";
import { formatDateShort, timeUntil } from "@/lib/format";

export const metadata: Metadata = { title: "Dashboard" };
export const dynamic = "force-dynamic";

export default async function DashboardPage() {
  const address = await getSessionAddress();
  if (!address) {
    return (
      <div className="container-page">
        <ConnectPanel title="Connect your wallet to open your dashboard" />
      </div>
    );
  }

  const [campaigns, summary] = await Promise.all([
    listCreatorCampaigns(address),
    getCreatorSummary(address),
  ]);

  const stats = [
    { label: "Total campaigns", value: String(summary.totalCampaigns) },
    { label: "Active campaigns", value: String(summary.activeCampaigns) },
    { label: "Completed campaigns", value: String(summary.completedCampaigns) },
    { label: "Total rewards distributed", value: formatCkb(BigInt(summary.totalDistributed)), wide: true },
  ];

  return (
    <div className="container-page py-8 sm:py-11">
      <div className="flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-[30px] leading-tight font-extrabold tracking-[-0.03em] sm:text-[36px]">Dashboard</h1>
          <p className="mt-1.5 text-[15px] text-muted">Your reward drops, funding and payouts at a glance.</p>
        </div>
        <Link href="/dashboard/campaigns/new" className="btn btn-primary h-11 self-start px-4.5 sm:self-auto">
          <PlusIcon size={17} />
          Create campaign
        </Link>
      </div>

      {/* Stats */}
      <div className="mt-7 grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        {stats.map((stat) => (
          <div key={stat.label} className="card-flat p-4 sm:p-5">
            <div className="text-[12.5px] leading-snug font-semibold text-muted">{stat.label}</div>
            <div className={`mt-2 font-extrabold tracking-[-0.03em] text-ink ${stat.wide ? "text-[22px] sm:text-[26px]" : "text-[28px] sm:text-[32px]"}`}>
              {stat.value}
            </div>
          </div>
        ))}
      </div>

      {/* Campaign list */}
      <section className="mt-9">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-[19px] font-bold tracking-[-0.02em]">Your campaigns</h2>
          {campaigns.length > 0 ? (
            <span className="text-[13px] font-medium text-muted">
              {campaigns.length} {campaigns.length === 1 ? "campaign" : "campaigns"}
            </span>
          ) : null}
        </div>

        {campaigns.length === 0 ? (
          <div className="card-flat flex flex-col items-center px-6 py-14 text-center">
            <div className="flex h-14 w-14 items-center justify-center rounded-[18px] bg-brand-soft text-brand-dark">
              <PlusIcon size={24} />
            </div>
            <h3 className="mt-4 text-[20px] font-bold">Create your first drop</h3>
            <p className="mt-2 max-w-[400px] text-[14.5px] leading-relaxed text-muted">
              Set a reward per claimant and a maximum number of slots. DropLink calculates the pool and gives you a single
              Fiber invoice to fund it.
            </p>
            <Link href="/dashboard/campaigns/new" className="btn btn-primary mt-6 px-5">
              <PlusIcon size={17} />
              Create a Drop
            </Link>
          </div>
        ) : (
          <>
            {/* Desktop table */}
            <div className="card-flat hidden overflow-hidden md:block">
              <table className="w-full text-left text-[14px]">
                <thead>
                  <tr className="border-b border-line bg-surface/60 text-[12.5px] font-semibold tracking-wide text-muted uppercase">
                    <th className="px-5 py-3.5 font-semibold">Campaign</th>
                    <th className="px-4 py-3.5 font-semibold">Reward</th>
                    <th className="px-4 py-3.5 font-semibold">Claims</th>
                    <th className="px-4 py-3.5 font-semibold">Status</th>
                    <th className="px-4 py-3.5 font-semibold">Expiry</th>
                    <th className="px-5 py-3.5 text-right font-semibold">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {campaigns.map((c) => (
                    <tr key={c.id} className="border-b border-line last:border-b-0">
                      <td className="max-w-[280px] px-5 py-4 align-middle">
                        <Link href={`/dashboard/campaigns/${c.id}`} className="block truncate font-semibold text-ink hover:text-brand">
                          {c.title}
                        </Link>
                        <div className="mt-0.5 truncate text-[12.5px] text-muted">{summarizeRequirements(c.requirements)}</div>
                      </td>
                      <td className="px-4 py-4 align-middle font-semibold whitespace-nowrap">{formatCkb(BigInt(c.rewardPerClaimant))}</td>
                      <td className="px-4 py-4 align-middle">
                        <div className="font-semibold whitespace-nowrap">
                          {c.counts.completed} / {c.maxClaimants}
                        </div>
                        <div className="mt-1.5 w-24">
                          <SlotProgress completed={c.counts.completed} pending={c.counts.pending} max={c.maxClaimants} size="sm" />
                        </div>
                      </td>
                      <td className="px-4 py-4 align-middle">
                        <CampaignStatusPill status={c.displayStatus} />
                      </td>
                      <td className="px-4 py-4 align-middle whitespace-nowrap">
                        <div className="font-medium">{formatDateShort(c.expiresAt)}</div>
                        <div className="text-[12.5px] text-muted">{c.isExpired ? "Ended" : timeUntil(c.expiresAt)}</div>
                      </td>
                      <td className="px-5 py-4 align-middle">
                        <div className="flex items-center justify-end gap-2">
                          {c.displayStatus === "AWAITING_FUNDING" ? (
                            <Link href={`/dashboard/campaigns/${c.id}/fund`} className="btn btn-primary btn-sm">
                              Fund
                            </Link>
                          ) : null}
                          <CopyButton value={c.shareUrl} label="Copy link" copiedLabel="Copied" iconOnly />
                          <Link
                            href={`/dashboard/campaigns/${c.id}`}
                            className="inline-flex h-9 w-9 items-center justify-center rounded-[9px] border border-line bg-white text-ink-soft transition-colors hover:bg-surface"
                            aria-label={`Open ${c.title}`}
                            title="Open campaign"
                          >
                            <ArrowRightIcon size={16} />
                          </Link>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Mobile cards */}
            <div className="space-y-3 md:hidden">
              {campaigns.map((c) => (
                <article key={c.id} className="card-flat p-4">
                  <div className="flex items-start justify-between gap-3">
                    <Link href={`/dashboard/campaigns/${c.id}`} className="text-[16px] leading-snug font-bold text-ink">
                      {c.title}
                    </Link>
                    <CampaignStatusPill status={c.displayStatus} />
                  </div>
                  <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[13.5px] text-ink-soft">
                    <span className="font-semibold">{formatCkb(BigInt(c.rewardPerClaimant))} each</span>
                    <span className="text-muted">
                      {c.counts.completed} / {c.maxClaimants} claimed
                    </span>
                  </div>
                  <div className="mt-2.5">
                    <SlotProgress completed={c.counts.completed} pending={c.counts.pending} max={c.maxClaimants} size="sm" />
                  </div>
                  <div className="mt-3 flex items-center justify-between gap-3 border-t border-line pt-3">
                    <span className="text-[12.5px] text-muted">
                      {c.isExpired ? "Expired" : `Expires ${formatDateShort(c.expiresAt)} · ${timeUntil(c.expiresAt)}`}
                    </span>
                    <div className="flex items-center gap-2">
                      {c.displayStatus === "AWAITING_FUNDING" ? (
                        <Link href={`/dashboard/campaigns/${c.id}/fund`} className="btn btn-primary btn-sm">
                          Fund
                        </Link>
                      ) : null}
                      <CopyButton value={c.shareUrl} label="Copy link" copiedLabel="Copied" iconOnly />
                      <Link
                        href={`/dashboard/campaigns/${c.id}`}
                        className="inline-flex h-9 w-9 items-center justify-center rounded-[9px] border border-line bg-white text-ink-soft"
                        aria-label={`Open ${c.title}`}
                      >
                        <ArrowRightIcon size={16} />
                      </Link>
                    </div>
                  </div>
                </article>
              ))}
            </div>
          </>
        )}
      </section>
    </div>
  );
}
