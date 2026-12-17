import Link from "next/link";
import { headers } from "next/headers";
import { DistributionMotif } from "@/components/Brand";
import { getAppUrl } from "@/lib/config";
import {
  ArrowRightIcon,
  CheckIcon,
  ClockIcon,
  ShieldIcon,
  SparkIcon,
  UsersIcon,
  WalletIcon,
} from "@/components/icons";
import { Pill, SlotProgress } from "@/components/ui";

const steps = [
  {
    n: "01",
    title: "Create and fund",
    body: "Set the reward per claimant, how many can claim and when the drop expires. DropLink calculates the exact pool and gives you one Fiber invoice to fund it.",
  },
  {
    n: "02",
    title: "Share one link",
    body: "Send the campaign URL anywhere. Visitors see the reward, remaining slots and claim rules up front — then connect a CKB wallet to prove who they are.",
  },
  {
    n: "03",
    title: "Fiber pays each claimant",
    body: "Eligibility is checked on-chain. Each claimant submits a Fiber invoice for the exact reward. DropLink pays it and only marks the claim complete when the node confirms success.",
  },
];

const rules = [
  "One claim per wallet address, enforced in the database",
  "Slots reserved atomically — concurrent claims can never oversubscribe a drop",
  "Every invoice is checked for amount, asset and expiry before a payout",
  "Uncertain payments are reconciled with the Fiber node, never blindly resent",
];

export default async function LandingPage() {
  const requestHeaders = await headers();
  const forwardedHost = requestHeaders.get("x-forwarded-host")?.split(",")[0]?.trim();
  const host = forwardedHost || requestHeaders.get("host")?.trim();
  const forwardedProto = requestHeaders.get("x-forwarded-proto")?.split(",")[0]?.trim();
  const proto = forwardedProto || (host?.startsWith("localhost") || host?.startsWith("127.0.0.1") ? "http" : "https");
  const baseUrl = (host ? `${proto}://${host}` : getAppUrl()).replace(/\/$/, "");
  const sampleClaimUrl = `${baseUrl}/c/early-drop`;

  return (
    <>
      {/* Hero */}
      <section className="relative overflow-hidden border-b border-line">
        <div
          className="pointer-events-none absolute inset-x-0 top-0 h-[420px] opacity-[0.55]"
          style={{
            backgroundImage: "radial-gradient(#dfe7e2 1px, transparent 1px)",
            backgroundSize: "22px 22px",
            maskImage: "linear-gradient(to bottom, black, transparent)",
            WebkitMaskImage: "linear-gradient(to bottom, black, transparent)",
          }}
          aria-hidden="true"
        />
        <div className="container-page relative grid items-center gap-12 py-14 sm:py-20 lg:grid-cols-[1.04fr_0.96fr] lg:gap-14 lg:py-24">
          <div>
            <span className="eyebrow rounded-full border border-brand/15 bg-brand-tint px-3 py-1.5">
              <SparkIcon size={14} />
              Reward distribution on Fiber Network + CKB
            </span>
            <h1 className="mt-5 text-balance text-[40px] leading-[1.04] font-extrabold tracking-[-0.035em] sm:text-[52px] lg:text-[58px]">
              Create. Fund.
              <br />
              Share. <span className="text-brand">Distribute.</span>
            </h1>
            <p className="mt-5 max-w-[510px] text-pretty text-[17px] leading-relaxed text-ink-soft">
              DropLink turns a CKB reward pool into one shareable link. Fiber payments handle every payout, so each
              claimant gets the exact reward sent straight to their wallet.
            </p>
            <div className="mt-7 flex flex-col gap-3 sm:flex-row sm:items-center">
              <Link href="/dashboard/campaigns/new" className="btn btn-primary h-12 px-5 text-[15px]">
                Create a Drop
                <ArrowRightIcon size={17} />
              </Link>
              <a href="#how-it-works" className="btn btn-secondary h-12 px-5 text-[15px]">
                See how it works
              </a>
            </div>
            <div className="mt-8 flex flex-wrap gap-x-6 gap-y-2.5 text-[13.5px] font-medium text-ink-soft">
              {["Automated eligibility", "Exact-amount Fiber invoices", "One claim per wallet"].map((item) => (
                <span key={item} className="inline-flex items-center gap-1.5">
                  <CheckIcon size={15} className="text-brand" />
                  {item}
                </span>
              ))}
            </div>
          </div>

          {/* Compact example campaign */}
          <div className="relative mx-auto w-full max-w-[460px] lg:mx-0 lg:justify-self-end">
            <DistributionMotif className="absolute -top-14 -right-12 hidden w-[300px] text-brand/60 sm:block" />
            <div className="card relative z-10 p-5 sm:p-6">
              <div className="flex items-center justify-between gap-3">
                <Pill tone="neutral" dot={false}>
                  Example campaign
                </Pill>
                <Pill tone="success">Active</Pill>
              </div>
              <h2 className="mt-4 text-[22px] font-bold leading-snug tracking-[-0.02em]">Early Supporter Drop</h2>
              <p className="mt-1.5 text-[14px] leading-relaxed text-muted">
                A thank-you reward for the first people who try our testnet beta.
              </p>

              <div className="mt-5 rounded-[14px] border border-line bg-surface/70 p-4">
                <div className="flex items-end justify-between gap-4">
                  <div>
                    <div className="text-[12px] font-semibold tracking-wide text-muted uppercase">Reward per claimant</div>
                    <div className="mt-1 text-[30px] leading-none font-extrabold tracking-[-0.03em]">
                      25 <span className="text-[17px] font-bold text-ink-soft">CKB</span>
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="text-[12px] font-semibold tracking-wide text-muted uppercase">Pool</div>
                    <div className="mt-1 text-[16px] font-bold">250 CKB</div>
                  </div>
                </div>
                <div className="mt-4">
                  <div className="mb-2 flex items-center justify-between text-[13px]">
                    <span className="font-semibold text-ink">7 of 10 claimed</span>
                    <span className="text-muted">3 slots left</span>
                  </div>
                  <SlotProgress completed={7} max={10} />
                </div>
              </div>

              <dl className="mt-4 grid grid-cols-2 gap-3 text-[13px]">
                <div className="flex items-start gap-2.5 rounded-[12px] border border-line px-3 py-2.5">
                  <ClockIcon size={16} className="mt-0.5 shrink-0 text-muted" />
                  <div>
                    <dt className="text-muted">Expires</dt>
                    <dd className="font-semibold text-ink">in 6 days</dd>
                  </div>
                </div>
                <div className="flex items-start gap-2.5 rounded-[12px] border border-line px-3 py-2.5">
                  <UsersIcon size={16} className="mt-0.5 shrink-0 text-muted" />
                  <div>
                    <dt className="text-muted">Eligibility</dt>
                    <dd className="font-semibold text-ink">Anyone</dd>
                  </div>
                </div>
              </dl>

              <div className="mt-4 rounded-[12px] bg-ink px-4 py-3 text-white">
                <div className="text-[11px] font-semibold tracking-wide text-white/60 uppercase">Sample claim link</div>
                <div className="mono mt-1 break-all text-[12.5px] leading-snug text-white/90">{sampleClaimUrl}</div>
              </div>
              <p className="mt-3 text-center text-[12px] text-faint">Illustrative preview — not a live campaign</p>
            </div>
          </div>
        </div>
      </section>

      {/* How it works */}
      <section id="how-it-works" className="scroll-mt-20 py-16 sm:py-24">
        <div className="container-page">
          <div className="max-w-[620px]">
            <span className="eyebrow">How it works</span>
            <h2 className="mt-3 text-balance text-[30px] leading-[1.12] font-extrabold tracking-[-0.03em] sm:text-[38px]">
              From reward pool to paid claimants in three steps.
            </h2>
            <p className="mt-3.5 text-[16px] leading-relaxed text-ink-soft">
              No spreadsheets, no manual transfers and no screenshot approvals. Just a funded pool, a link and automated
              payouts.
            </p>
          </div>
          <div className="mt-10 grid gap-5 md:grid-cols-3">
            {steps.map((step) => (
              <article key={step.n} className="card-flat flex flex-col p-6">
                <div className="flex items-center justify-between">
                  <span className="mono text-[13px] font-semibold text-brand">{step.n}</span>
                  <span className="h-px w-14 bg-line" aria-hidden="true" />
                </div>
                <h3 className="mt-5 text-[19px] font-bold tracking-[-0.02em]">{step.title}</h3>
                <p className="mt-2 text-[14.5px] leading-relaxed text-muted">{step.body}</p>
              </article>
            ))}
          </div>
        </div>
      </section>

      {/* Fiber + CKB */}
      <section id="fiber-ckb" className="scroll-mt-20 border-y border-line bg-surface/60 py-16 sm:py-24">
        <div className="container-page grid gap-10 lg:grid-cols-[1fr_0.92fr] lg:items-center">
          <div>
            <span className="eyebrow">Fiber + CKB</span>
            <h2 className="mt-3 text-balance text-[30px] leading-[1.12] font-extrabold tracking-[-0.03em] sm:text-[38px]">
              Real payments, not points.
            </h2>
            <p className="mt-4 max-w-[520px] text-[16px] leading-relaxed text-ink-soft">
              Fiber is CKB&apos;s payment channel network. Payments settle off-chain in seconds, which makes small,
              frequent reward payouts practical. CKB&apos;s on-chain data does the verification work.
            </p>
            <ul className="mt-6 space-y-3">
              {rules.map((rule) => (
                <li key={rule} className="flex items-start gap-2.5 text-[14.5px] leading-relaxed text-ink-soft">
                  <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-brand-soft text-brand">
                    <CheckIcon size={12} />
                  </span>
                  {rule}
                </li>
              ))}
            </ul>
            <div className="mt-7 flex flex-wrap gap-2">
              <Pill tone="neutral" dot={false}>
                Fiber testnet · Currency Fibt
              </Pill>
              <Pill tone="neutral" dot={false}>
                CKB lock script verification
              </Pill>
            </div>
          </div>

          <div className="card p-6 sm:p-7">
            <div className="flex items-center gap-3">
              <span className="flex h-10 w-10 items-center justify-center rounded-[12px] bg-brand-soft text-brand-dark">
                <ShieldIcon size={20} />
              </span>
              <div>
                <h3 className="text-[17px] font-bold">How funds move in this MVP</h3>
                <p className="text-[13px] text-muted">Simple, transparent and verifiable on Fiber.</p>
              </div>
            </div>
            <ol className="mt-5 space-y-4">
              {[
                ["Creator funds the pool", "One Fiber payment to DropLink's receiving node, for the full pool amount."],
                ["DropLink verifies the payment", "The campaign goes live only after the Fiber node reports the invoice as paid."],
                ["Claimant submits an invoice", "Each claimant provides their own Fiber invoice for the exact reward amount."],
                ["Fiber pays the claimant", "DropLink sends the payment and records every payment hash."],
              ].map(([title, body], i) => (
                <li key={title} className="flex gap-3.5">
                  <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-line bg-surface text-[12px] font-bold text-ink-soft">
                    {i + 1}
                  </span>
                  <div>
                    <div className="text-[14.5px] font-semibold text-ink">{title}</div>
                    <div className="mt-0.5 text-[13.5px] leading-relaxed text-muted">{body}</div>
                  </div>
                </li>
              ))}
            </ol>
            <div className="mt-6 rounded-[14px] border border-warning/20 bg-warning-soft px-4 py-3 text-[13px] leading-relaxed text-warning">
              <span className="font-semibold">Application-managed funds.</span> DropLink manages campaign funds during the
              campaign in this MVP. It is not trustless escrow.
            </div>
          </div>
        </div>
      </section>

      {/* CTA */}
      <section className="py-16 sm:py-20">
        <div className="container-page">
          <div className="relative overflow-hidden rounded-[24px] bg-ink px-6 py-10 text-white sm:px-12 sm:py-14">
            <DistributionMotif className="pointer-events-none absolute -right-10 -bottom-10 hidden w-[360px] text-brand/70 sm:block" />
            <div className="relative max-w-[540px]">
              <span className="inline-flex items-center gap-2 text-[13px] font-semibold text-[#7fe0b4]">
                <WalletIcon size={15} />
                Start on CKB testnet
              </span>
              <h2 className="mt-3 text-balance text-[30px] leading-[1.12] font-extrabold tracking-[-0.03em] text-white sm:text-[38px]">
                Ready to run your first drop?
              </h2>
              <p className="mt-3 text-[15.5px] leading-relaxed text-white/70">
                Creating a campaign is free. You only fund the reward pool once you are happy with the details.
              </p>
              <Link
                href="/dashboard/campaigns/new"
                className="btn mt-7 h-12 bg-white px-5 text-[15px] text-ink hover:bg-brand-soft"
              >
                Create a Drop
                <ArrowRightIcon size={17} />
              </Link>
            </div>
          </div>
        </div>
      </section>
    </>
  );
}
