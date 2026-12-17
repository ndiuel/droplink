import type { Metadata } from "next";
import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { getPublicCampaign } from "@/lib/campaigns/service";
import { getAppUrl, isDemoModeEnabled } from "@/lib/config";
import { DEMO_TEST_PRIVATE_KEY } from "@/lib/demo-constants";
import { formatCkb } from "@/lib/money";
import { ArrowRightIcon, CheckIcon, ShieldIcon, SparkIcon, WalletIcon } from "@/components/icons";
import { CopyButton, Notice, Pill } from "@/components/ui";

export const metadata: Metadata = { title: "Try it live" };
export const dynamic = "force-dynamic";

const steps = [
  {
    n: "1",
    title: "Open the live demo drop",
    body: "This is a real funded campaign on CKB + Fiber testnet. Open the public claim link — no install and no Fiber node needed.",
  },
  {
    n: "2",
    title: "Sign in with the demo test key",
    body: "Click “Connect wallet to claim”, then press “Sign in with demo testnet key”. The public disposable key only signs a login message.",
  },
  {
    n: "3",
    title: "Generate a demo invoice and claim",
    body: "Press “Generate demo invoice”, then “Claim 2 CKB”. DropLink validates it, reserves a slot and sends a real Fiber testnet payment.",
  },
];

export default async function DemoPage() {
  const demoMode = isDemoModeEnabled();
  const configuredSlug = process.env.DEMO_CAMPAIGN_SLUG?.trim();
  const campaignRow = await prisma.campaign.findFirst({
    where: configuredSlug
      ? { slug: configuredSlug, status: "FUNDED" }
      : { status: "FUNDED", title: { startsWith: "Try It Live" }, expiresAt: { gt: new Date() } },
    orderBy: { createdAt: "desc" },
    select: { slug: true, expiresAt: true },
  });

  let demo = null as Awaited<ReturnType<typeof getPublicCampaign>>["campaign"] | null;
  if (campaignRow) {
    try {
      const res = await getPublicCampaign(campaignRow.slug);
      if (res.campaign.displayStatus === "ACTIVE") demo = res.campaign;
    } catch {
      demo = null;
    }
  }

  const demoUrl = demo ? `${getAppUrl()}/c/${demo.slug}` : null;

  return (
    <>
      <section className="relative overflow-hidden border-b border-line">
        <div
          className="pointer-events-none absolute inset-x-0 top-0 h-[360px] opacity-60"
          style={{
            backgroundImage:
              "radial-gradient(circle at 82% 12%, rgba(255,107,61,0.22), transparent 34%), radial-gradient(circle at 62% 0%, rgba(67,56,202,0.16), transparent 38%)",
          }}
          aria-hidden="true"
        />
        <div className="container-page relative py-12 sm:py-16">
          <div className="max-w-[760px]">
            <span className="inline-flex items-center gap-2 rounded-full bg-accent px-3 py-1.5 text-[12.5px] font-bold text-ink">
              <SparkIcon size={14} />
              Try it live · CKB + Fiber testnet
            </span>
            <h1 className="mt-5 text-balance text-[36px] leading-[1.06] font-extrabold tracking-[-0.035em] sm:text-[48px]">
              Claim real testnet CKB in <span className="text-brand">under a minute</span>.
            </h1>
            <p className="mt-4 max-w-[640px] text-[16.5px] leading-relaxed text-ink-soft">
              No wallet extension, no Fiber node, no signup. Use the hosted demo drop below with a disposable test key and
              a pre-funded demo wallet. Every payment is a real CKB + Fiber <strong className="font-semibold text-ink">testnet</strong>{" "}
              payment — not real money.
            </p>
            <div className="mt-7 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
              {demoMode && demoUrl && demo ? (
                <Link href={`/c/${demo.slug}`} className="btn btn-accent h-12 px-5 text-[15px]" data-testid="demo-open-campaign">
                  Open the live demo drop
                  <ArrowRightIcon size={17} />
                </Link>
              ) : (
                <Link href="/dashboard/campaigns/new" className="btn btn-accent h-12 px-5 text-[15px]">
                  Create a demo campaign
                  <ArrowRightIcon size={17} />
                </Link>
              )}
              <Link href="/dashboard/campaigns/new" className="btn btn-secondary h-12 px-5 text-[15px]">
                Create your own drop
              </Link>
            </div>
            {demoMode && demoUrl ? (
              <div className="mt-4 flex flex-wrap items-center gap-2.5 text-[12.5px] text-muted">
                <span className="font-semibold text-ink-soft">Live demo link:</span>
                <span className="mono break-all text-ink-soft">{demoUrl}</span>
                <CopyButton value={demoUrl} label="Copy link" copiedLabel="Copied" />
              </div>
            ) : null}
          </div>
        </div>
      </section>

      <section className="container-page py-10 sm:py-14">
        {!demoMode ? (
          <div className="mb-6">
            <Notice tone="warning" title="Demo wallet mode is not enabled on this deployment">
              Set <span className="mono">ENABLE_DEMO_MODE=true</span> and <span className="mono">FIBER_DEMO_RPC_URL</span> on
              the server to enable one-click demo invoices and demo-wallet funding. You can still create a campaign and pay
              its funding invoice from any Fiber testnet wallet.
            </Notice>
          </div>
        ) : null}

        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_330px] lg:items-start">
          <div className="space-y-6">
            {demo ? (
              <div className="card p-5 sm:p-6" data-testid="demo-campaign-card">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <Pill tone="success">Live demo drop</Pill>
                    <span className="text-[12.5px] text-muted">Fiber testnet · CKB rewards</span>
                  </div>
                  <span className="text-[13px] font-semibold text-ink">
                    {demo.counts.remainingSlots} of {demo.maxClaimants} slots left
                  </span>
                </div>
                <h2 className="mt-3 text-[24px] font-extrabold tracking-[-0.02em]">{demo.title}</h2>
                <p className="mt-1.5 max-w-[560px] text-[14.5px] leading-relaxed text-ink-soft">{demo.description}</p>
                <div className="mt-5 grid gap-3 sm:grid-cols-3">
                  <div className="rounded-[14px] border border-accent/30 bg-accent-tint px-4 py-3">
                    <div className="text-[11.5px] font-semibold tracking-wide text-muted uppercase">Reward</div>
                    <div className="mt-1 text-[22px] font-extrabold tracking-[-0.03em]">{formatCkb(BigInt(demo.rewardPerClaimant))}</div>
                  </div>
                  <div className="rounded-[14px] border border-line bg-surface/60 px-4 py-3">
                    <div className="text-[11.5px] font-semibold tracking-wide text-muted uppercase">Claimed</div>
                    <div className="mt-1 text-[22px] font-extrabold tracking-[-0.03em]">
                      {demo.counts.completed}
                      <span className="text-[14px] font-semibold text-muted"> / {demo.maxClaimants}</span>
                    </div>
                  </div>
                  <div className="rounded-[14px] border border-line bg-surface/60 px-4 py-3">
                    <div className="text-[11.5px] font-semibold tracking-wide text-muted uppercase">Pool left</div>
                    <div className="mt-1 text-[22px] font-extrabold tracking-[-0.03em]">{formatCkb(BigInt(demo.amounts.remainingPool))}</div>
                  </div>
                </div>
                <div className="mt-5 flex flex-wrap items-center gap-3">
                  <Link href={`/c/${demo.slug}`} className="btn btn-primary h-12 px-5 text-[15px]" data-testid="demo-open-campaign-2">
                    Open claim page
                    <ArrowRightIcon size={17} />
                  </Link>
                  <span className="text-[12.5px] text-muted">
                    Requires: {demo.requirements.length === 0 ? "any CKB wallet" : "the demo key below meets every rule"}
                  </span>
                </div>
              </div>
            ) : (
              <div className="card p-5 sm:p-6">
                <div className="flex items-start gap-3">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[12px] bg-accent-soft text-accent-dark">
                    <SparkIcon size={19} />
                  </span>
                  <div>
                    <h2 className="text-[18px] font-bold">No live demo drop is seeded yet</h2>
                    <p className="mt-1 text-[14px] leading-relaxed text-muted">
                      Create a campaign with any title, then pay it with the demo wallet on the funding page. Add an
                      allowlist or token rule so judges see the live eligibility checklist. A funded campaign whose title
                      starts with “Try It Live” appears here automatically.
                    </p>
                    <Link href="/dashboard/campaigns/new" className="btn btn-primary btn-sm mt-3">
                      Create a campaign
                      <ArrowRightIcon size={15} />
                    </Link>
                  </div>
                </div>
              </div>
            )}

            <div className="grid gap-4 sm:grid-cols-3">
              {steps.map((step) => (
                <div key={step.n} className="card-flat p-5">
                  <span className="flex h-8 w-8 items-center justify-center rounded-full bg-ink text-[12.5px] font-extrabold text-white">
                    {step.n}
                  </span>
                  <h3 className="mt-3.5 text-[15.5px] font-bold tracking-[-0.01em]">{step.title}</h3>
                  <p className="mt-1.5 text-[13px] leading-relaxed text-muted">{step.body}</p>
                </div>
              ))}
            </div>

            <div className="card p-5 sm:p-6">
              <div className="flex items-start gap-3">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[12px] bg-brand-soft text-brand-dark">
                  <WalletIcon size={19} />
                </span>
                <div className="min-w-0">
                  <h2 className="text-[17px] font-bold">Run the creator side too</h2>
                  <p className="mt-1 max-w-[600px] text-[14px] leading-relaxed text-muted">
                    Sign in, create a campaign, then press <span className="font-semibold text-ink">“Pay with demo wallet”</span>{" "}
                    on the funding page. The demo wallet pays the campaign&apos;s real Fiber funding invoice on testnet (up to 100
                    CKB per campaign). Then share the claim link and claim it as a second wallet.
                  </p>
                  <div className="mt-3 flex flex-wrap items-center gap-3">
                    <Link href="/dashboard/campaigns/new" className="btn btn-accent btn-sm">
                      Create your own drop
                      <ArrowRightIcon size={15} />
                    </Link>
                    <span className="text-[12.5px] text-muted">Try the “Social giveaway” template — 2 CKB × 10 claimants.</span>
                  </div>
                </div>
              </div>
            </div>
          </div>

          <aside className="space-y-4">
            <div className="card p-5">
              <div className="text-[12px] font-semibold tracking-wide text-muted uppercase">Demo test key</div>
              <p className="mt-1.5 text-[13px] leading-relaxed text-ink-soft">
                Public disposable CKB testnet key used by the demo. In the sign-in dialog, press{" "}
                <span className="font-semibold text-ink">“Sign in with demo testnet key”</span>.
              </p>
              <div className="mono mt-3 max-h-[74px] overflow-y-auto rounded-[10px] border border-line bg-surface px-3 py-2 text-[11px] leading-relaxed break-all text-ink-soft">
                {DEMO_TEST_PRIVATE_KEY}
              </div>
              <div className="mt-2.5">
                <CopyButton value={DEMO_TEST_PRIVATE_KEY} label="Copy demo test key" copiedLabel="Demo key copied" />
              </div>
              <p className="mt-2 text-[11.5px] leading-relaxed text-muted">
                Testnet only — never use this key for real funds. It holds testnet cWBTC and Spores.
              </p>
            </div>

            <div className="rounded-[14px] border border-warning/20 bg-warning-soft px-4 py-3 text-[12.5px] leading-relaxed text-warning">
              <span className="inline-flex items-center gap-1.5 font-semibold">
                <ShieldIcon size={14} /> What is real vs demo
              </span>
              <ul className="mt-2 space-y-1.5">
                <li className="flex gap-1.5">
                  <CheckIcon size={13} className="mt-0.5 shrink-0" />
                  Real CKB + Fiber testnet funding and payout transactions with payment references.
                </li>
                <li className="flex gap-1.5">
                  <CheckIcon size={13} className="mt-0.5 shrink-0" />
                  The demo wallet is a second Fiber testnet node run by DropLink, pre-funded with testnet CKB.
                </li>
                <li className="flex gap-1.5">
                  <CheckIcon size={13} className="mt-0.5 shrink-0" />
                  No real money, no mainnet, and the demo drop/demo wallet may be reset.
                </li>
              </ul>
            </div>
          </aside>
        </div>
      </section>
    </>
  );
}
