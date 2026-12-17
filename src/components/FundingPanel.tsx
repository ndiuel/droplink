"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ApiError, apiFetch } from "@/lib/client/api";
import { formatCkb } from "@/lib/money";
import { formatDateTime, timeUntil } from "@/lib/format";
import { CheckIcon, ClockIcon, ShieldIcon, SparkIcon, SpinnerIcon } from "@/components/icons";
import { RequirementList } from "@/components/requirements";
import { CopyButton, Notice, Pill } from "@/components/ui";
import type { StoredRequirement } from "@/lib/eligibility/config";

type FundingPayment = {
  id: string;
  status: "PENDING" | "SUCCEEDED" | "FAILED" | "EXPIRED";
  fiberStatus: string | null;
  amount: string;
  invoiceAddress: string;
  paymentHash: string;
  expiresAt: string | null;
  createdAt: string;
  completedAt: string | null;
};

type InvoiceResponse = {
  funded: boolean;
  payment: FundingPayment | null;
  campaignStatus: "AWAITING_FUNDING" | "FUNDED";
};

type StatusResponse = {
  funded: boolean;
  campaignStatus: "AWAITING_FUNDING" | "FUNDED";
  payment: FundingPayment | null;
  demoPaymentHash?: string | null;
};

const POLL_MS = 3000;

export function FundingPanel({
  campaignId,
  title,
  rewardPerClaimant,
  maxClaimants,
  totalFunding,
  expiresAt,
  requirements,
  demoMode = false,
}: {
  campaignId: string;
  title: string;
  rewardPerClaimant: string;
  maxClaimants: number;
  totalFunding: string;
  expiresAt: string;
  requirements: StoredRequirement[];
  demoMode?: boolean;
}) {
  const router = useRouter();
  const [invoice, setInvoice] = useState<FundingPayment | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [funded, setFunded] = useState(false);
  const [checking, setChecking] = useState(false);
  const [pollNote, setPollNote] = useState<string | null>(null);
  const [demoPaying, setDemoPaying] = useState(false);
  const [demoError, setDemoError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const fundedRef = useRef(false);

  const requestNewInvoice = useCallback(() => {
    setLoading(true);
    setError(null);
    setPollNote(null);
    setReloadKey((k) => k + 1);
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await apiFetch<InvoiceResponse>(`/api/campaigns/${campaignId}/funding-invoice`, { method: "POST" });
        if (cancelled) return;
        if (res.funded) {
          fundedRef.current = true;
          setFunded(true);
        }
        setInvoice(res.payment);
      } catch (e) {
        if (!cancelled) {
          setError(e instanceof ApiError ? e.message : "Could not create a funding invoice. Please try again.");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [campaignId, reloadKey]);

  const checkStatus = useCallback(async () => {
    if (fundedRef.current) return;
    try {
      const res = await apiFetch<StatusResponse>(`/api/campaigns/${campaignId}/funding-status`, { method: "POST" });
      if (res.payment) setInvoice(res.payment);
      setPollNote(null);
      if (res.funded) {
        fundedRef.current = true;
        setFunded(true);
      }
    } catch (e) {
      if (e instanceof ApiError && e.code === "FIBER_UNAVAILABLE") {
        setPollNote("The Fiber node is unreachable right now. We'll keep checking automatically.");
      } else if (e instanceof ApiError && e.status === 401) {
        setPollNote("Your session expired. Sign in again to keep checking funding status.");
      } else {
        setPollNote("Could not check funding status. Retrying…");
      }
    }
  }, [campaignId]);

  useEffect(() => {
    if (loading || funded || !invoice) return;
    const timer = setInterval(() => {
      void checkStatus();
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [loading, funded, invoice, checkStatus]);

  async function manualCheck() {
    setChecking(true);
    await checkStatus();
    setChecking(false);
  }

  async function payWithDemoWallet() {
    setDemoPaying(true);
    setDemoError(null);
    setPollNote(null);
    try {
      const res = await apiFetch<StatusResponse>(`/api/campaigns/${campaignId}/demo-fund`, { method: "POST" });
      if (res.payment) setInvoice(res.payment);
      if (res.funded) {
        fundedRef.current = true;
        setFunded(true);
      } else {
        setPollNote("Demo wallet payment sent — waiting for DropLink's Fiber node to confirm.");
      }
    } catch (e) {
      setDemoError(
        e instanceof ApiError ? e.message : "The demo wallet could not pay this invoice. Try again or pay it from your own wallet.",
      );
    } finally {
      setDemoPaying(false);
    }
  }

  if (funded) {
    return (
      <div className="mx-auto max-w-[600px]">
        <div className="card p-7 text-center sm:p-9">
          <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-brand-soft text-brand-dark">
            <CheckIcon size={30} />
          </div>
          <h2 className="mt-4 text-[24px] font-extrabold tracking-[-0.02em]">Campaign funded</h2>
          <p className="mx-auto mt-2 max-w-[420px] text-[15px] leading-relaxed text-muted">
            DropLink verified your Fiber payment of <span className="font-semibold text-ink">{formatCkb(BigInt(totalFunding))}</span>.
            Your drop is now live — share the claim link with your audience.
          </p>
          <div className="mt-6 flex flex-col justify-center gap-3 sm:flex-row">
            <button type="button" className="btn btn-primary h-12 px-5" onClick={() => router.push(`/dashboard/campaigns/${campaignId}`)}>
              Open campaign
            </button>
            <button type="button" className="btn btn-secondary h-12 px-5" onClick={() => router.refresh()}>
              Refresh dashboard
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_330px] lg:items-start">
      <div className="card p-5 sm:p-7">
        {loading ? (
          <div className="flex flex-col items-center justify-center gap-3 py-16 text-center">
            <SpinnerIcon size={24} className="text-brand" />
            <div className="text-[15px] font-semibold">Generating your funding invoice…</div>
            <div className="text-[13px] text-muted">This asks the DropLink Fiber node for a single-use invoice.</div>
          </div>
        ) : error && !invoice ? (
          <div className="space-y-4">
            <Notice tone="warning" title="Funding invoice unavailable">
              {error}
            </Notice>
            <button type="button" className="btn btn-primary" onClick={requestNewInvoice}>
              Try again
            </button>
          </div>
        ) : invoice ? (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="text-[12.5px] font-semibold tracking-wide text-muted uppercase">Amount due</div>
                <div className="mt-1 text-[34px] leading-none font-extrabold tracking-[-0.03em]" data-testid="funding-amount">
                  {formatCkb(BigInt(invoice.amount))}
                </div>
              </div>
              <Pill tone="warning">Awaiting funding</Pill>
            </div>

            <div className="mt-6">
              <div className="mb-2 flex items-center justify-between gap-3">
                <label htmlFor="funding-invoice" className="text-[14px] font-semibold text-ink">
                  Fiber funding invoice
                </label>
                <CopyButton value={invoice.invoiceAddress} label="Copy invoice" copiedLabel="Invoice copied" />
              </div>
              <div
                id="funding-invoice"
                data-testid="funding-invoice"
                className="mono scroll-thin max-h-[132px] overflow-y-auto rounded-[12px] border border-line bg-surface px-3.5 py-3 text-[12.5px] leading-relaxed break-all text-ink-soft"
              >
                {invoice.invoiceAddress}
              </div>
              <div className="mt-2.5 flex flex-wrap items-center gap-x-5 gap-y-1.5 text-[12.5px] text-muted">
                <span className="inline-flex items-center gap-1.5">
                  <ClockIcon size={14} />
                  {invoice.expiresAt
                    ? `Invoice ${invoice.fiberStatus === "Expired" ? "expired" : `expires ${formatDateTime(invoice.expiresAt)} (${timeUntil(invoice.expiresAt)})`}`
                    : "Invoice expiry unavailable"}
                </span>
                <span>
                  Payment hash: <span className="mono">{invoice.paymentHash.slice(0, 10)}…{invoice.paymentHash.slice(-6)}</span>
                </span>
              </div>
            </div>

            {demoMode ? (
              <div className="mt-6 rounded-[14px] border border-accent/35 bg-accent-tint p-4 sm:p-5" data-testid="demo-fund-box">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 text-[14px] font-bold text-ink">
                      <SparkIcon size={15} className="text-accent-dark" />
                      Try it live — pay with the demo wallet
                    </div>
                    <p className="mt-0.5 max-w-[430px] text-[13px] leading-relaxed text-muted">
                      Use DropLink&apos;s shared pre-funded CKB testnet wallet to pay this invoice. Real Fiber payment on
                      testnet; not real money.
                    </p>
                  </div>
                  <button
                    type="button"
                    className="btn btn-accent btn-sm shrink-0"
                    onClick={() => void payWithDemoWallet()}
                    disabled={
                      demoPaying ||
                      checking ||
                      invoice.status === "EXPIRED" ||
                      invoice.fiberStatus === "Expired" ||
                      invoice.fiberStatus === "Cancelled"
                    }
                    data-testid="demo-fund-btn"
                  >
                    {demoPaying ? <SpinnerIcon size={14} /> : <SparkIcon size={14} />}
                    {demoPaying ? "Paying via demo wallet…" : `Pay ${formatCkb(BigInt(invoice.amount))} with demo wallet`}
                  </button>
                </div>
                {demoError ? (
                  <div className="mt-2.5" data-testid="demo-fund-error">
                    <Notice tone="danger">{demoError}</Notice>
                  </div>
                ) : null}
              </div>
            ) : null}

            <div className="mt-6 rounded-[14px] border border-line bg-surface/60 p-4 sm:p-5">
              <h2 className="text-[14.5px] font-bold text-ink">How to complete funding</h2>
              <ol className="mt-3 space-y-2.5 text-[13.5px] leading-relaxed text-ink-soft">
                <li className="flex gap-2.5">
                  <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-ink text-[11px] font-bold text-white">1</span>
                  <span>
                    Open a Fiber-compatible wallet or node on <span className="font-semibold">CKB testnet</span> with enough CKB
                    channel balance.
                  </span>
                </li>
                <li className="flex gap-2.5">
                  <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-ink text-[11px] font-bold text-white">2</span>
                  <span>
                    Pay the invoice above for exactly{" "}
                    <span className="font-semibold text-ink">{formatCkb(BigInt(invoice.amount))}</span>. It is a one-time
                    invoice for this campaign only.
                  </span>
                </li>
                <li className="flex gap-2.5">
                  <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-ink text-[11px] font-bold text-white">3</span>
                  <span>
                    Keep this page open. DropLink checks the invoice with its Fiber node every few seconds and activates your
                    campaign as soon as the payment is confirmed.
                  </span>
                </li>
              </ol>
            </div>

            {pollNote ? (
              <div className="mt-4">
                <Notice tone="warning">{pollNote}</Notice>
              </div>
            ) : null}

            <div className="mt-5 flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="inline-flex items-center gap-2 text-[13px] text-muted">
                <span className="relative flex h-2 w-2">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-brand/50" />
                  <span className="relative inline-flex h-2 w-2 rounded-full bg-brand" />
                </span>
                Checking for payment automatically…
              </div>
              <div className="flex flex-wrap gap-2">
                {invoice.status === "EXPIRED" || invoice.fiberStatus === "Expired" || invoice.fiberStatus === "Cancelled" ? (
                  <button type="button" className="btn btn-secondary btn-sm" onClick={requestNewInvoice} disabled={loading}>
                    Get a new invoice
                  </button>
                ) : null}
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => void manualCheck()} disabled={checking}>
                  {checking ? <SpinnerIcon size={15} /> : null}
                  Check status now
                </button>
              </div>
            </div>
          </>
        ) : null}
      </div>

      <aside className="space-y-4">
        <div className="card-flat p-5">
          <h2 className="text-[15px] font-bold">Funding breakdown</h2>
          <dl className="mt-3.5 space-y-2.5 text-[13.5px]">
            <div className="flex justify-between gap-3">
              <dt className="text-muted">Campaign</dt>
              <dd className="max-w-[190px] truncate text-right font-semibold" title={title}>
                {title}
              </dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-muted">Reward per claimant</dt>
              <dd className="font-semibold">{formatCkb(BigInt(rewardPerClaimant))}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-muted">Slots</dt>
              <dd className="font-semibold">{maxClaimants}</dd>
            </div>
            <div className="flex justify-between gap-3 border-t border-line pt-2.5">
              <dt className="font-semibold text-ink">Total pool</dt>
              <dd className="font-bold text-ink">{formatCkb(BigInt(totalFunding))}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-muted">Campaign expires</dt>
              <dd className="text-right font-medium">{formatDateTime(expiresAt)}</dd>
            </div>
          </dl>
          <div className="mt-4 border-t border-line pt-3.5">
            <div className="mb-2 text-[12px] font-semibold tracking-wide text-muted uppercase">Claim requirements</div>
            <RequirementList requirements={requirements} />
          </div>
        </div>
        <div className="rounded-[14px] border border-warning/20 bg-warning-soft px-4 py-3 text-[12.5px] leading-relaxed text-warning">
          <span className="inline-flex items-center gap-1.5 font-semibold">
            <ShieldIcon size={14} /> Application-managed funds
          </span>
          <p className="mt-1">
            DropLink receives and manages the pool during the campaign in this MVP. It is not trustless escrow.
          </p>
        </div>
      </aside>
    </div>
  );
}
