"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ApiError, apiFetch } from "@/lib/client/api";
import { useWalletAuth } from "@/components/wallet/WalletProviders";
import { formatCkb, formatTokenAmount, shortRef } from "@/lib/money";
import { formatDateTime } from "@/lib/format";
import type { StoredRequirement } from "@/lib/eligibility/config";
import { describeRequirement } from "@/lib/eligibility/describe";
import type { RequirementStatus } from "@/lib/social/types";
import {
  AlertIcon,
  CheckIcon,
  ClockIcon,
  InfoIcon,
  SparkIcon,
  SpinnerIcon,
  WalletIcon,
} from "@/components/icons";
import { CopyButton, Notice, Pill } from "@/components/ui";

type ClaimView = {
  id: string;
  status: "RESERVED" | "PAYMENT_PENDING" | "COMPLETED" | "FAILED";
  amount: string;
  paymentHash: string;
  failureReason: string | null;
  completedAt: string | null;
  createdAt: string;
  payment?: { fee: string | null; status: string; fiberStatus: string | null } | null;
};

type RequirementEvaluation = {
  type: string;
  label: string;
  status: RequirementStatus;
  satisfied: boolean;
  reason?: string;
  details?: Record<string, string | number | boolean | null>;
};

type EligibilityResponse = {
  eligibility: { eligible: boolean; requirements: RequirementEvaluation[] };
  existingClaim: { id: string; status: string } | null;
  campaign: { claimable: boolean; displayStatus: string; remainingSlots: number; slug: string };
};

type TelegramLink = {
  token: string;
  url: string;
  expiresAt: string;
  botUsername: string;
  state: "pending" | "expired";
};

const POLL_MS = 2500;
const ACTIVE_CLAIM_STATUSES = new Set(["COMPLETED", "PAYMENT_PENDING", "RESERVED"]);

function providerFromRequirement(type: string): "discord" | "x" | null {
  if (type === "DISCORD_MEMBER") return "discord";
  if (type === "X_FOLLOW" || type === "X_ACCOUNT") return "x";
  return null;
}

function providerLabel(type: string): string {
  if (type === "DISCORD_MEMBER") return "Discord";
  if (type === "X_FOLLOW" || type === "X_ACCOUNT") return "X";
  return "";
}

function RequirementDetails({ evaluation }: { evaluation: RequirementEvaluation }) {
  const d = evaluation.details;
  if (!d) return null;
  if (evaluation.type === "UDT_HOLD" && d.required != null && d.observed != null && typeof d.decimals === "number") {
    const decimals = Number(d.decimals);
    const symbol = typeof d.tokenSymbol === "string" ? d.tokenSymbol : "";
    let required = String(d.required);
    let observed = String(d.observed);
    try {
      required = formatTokenAmount(BigInt(String(d.required)), decimals);
      observed = formatTokenAmount(BigInt(String(d.observed)), decimals);
    } catch {
      // keep raw
    }
    return (
      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[12.5px] text-muted">
        <span>
          Required: <span className="font-semibold text-ink-soft">{required} {symbol}</span>
        </span>
        <span>
          In this wallet: <span className="font-semibold text-ink-soft">{observed} {symbol}</span>
        </span>
        {symbol === "cWBTC" ? (
          <a href="https://faucet-cwbtc.ckb.dev/" target="_blank" rel="noreferrer" className="link">
            Get testnet cWBTC
          </a>
        ) : null}
      </div>
    );
  }
  if ((evaluation.type === "NFT_HOLD" || evaluation.type === "SPORE_HOLD") && d.required != null && d.observed != null) {
    return (
      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[12.5px] text-muted">
        <span>
          Required: <span className="font-semibold text-ink-soft">{String(d.required)}</span>
        </span>
        <span>
          In this wallet: <span className="font-semibold text-ink-soft">{String(d.observed)}</span>
        </span>
      </div>
    );
  }
  return null;
}

export function ClaimPanel({
  slug,
  reward,
  claimable,
  notOpenMessage,
  requirements,
  socialNotice,
  socialError,
  demoMode = false,
}: {
  slug: string;
  reward: string;
  claimable: boolean;
  notOpenMessage: string | null;
  requirements: StoredRequirement[];
  socialNotice?: string | null;
  socialError?: string | null;
  demoMode?: boolean;
}) {
  const router = useRouter();
  const { sessionAddress, sessionLoading, openDialog } = useWalletAuth();

  const [claim, setClaim] = useState<ClaimView | null>(null);
  const [elig, setElig] = useState<EligibilityResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [eligLoading, setEligLoading] = useState(false);
  const [eligError, setEligError] = useState<string | null>(null);
  const [invoice, setInvoice] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [demoInvoiceBusy, setDemoInvoiceBusy] = useState(false);
  const [demoInvoiceError, setDemoInvoiceError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [telegramLink, setTelegramLink] = useState<TelegramLink | null>(null);
  const [telegramBusy, setTelegramBusy] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);

  const rewardDisplay = formatCkb(BigInt(reward));

  const runEligibilityCheck = useCallback(async () => {
    setEligLoading(true);
    setEligError(null);
    try {
      const e = await apiFetch<EligibilityResponse>(`/api/campaigns/${slug}/eligibility`, { method: "POST" });
      setElig(e);
      if (e.existingClaim && ACTIVE_CLAIM_STATUSES.has(e.existingClaim.status) && !claim) {
        try {
          const existing = await apiFetch<{ claim: ClaimView }>(`/api/claims/${e.existingClaim.id}`);
          setClaim(existing.claim);
        } catch {
          // ignore; checklist still shows
        }
      }
      return e;
    } catch (err) {
      setEligError(err instanceof ApiError ? err.message : "Could not check eligibility right now.");
      return null;
    } finally {
      setEligLoading(false);
    }
  }, [slug, claim]);

  // Load the claimant's existing claim + eligibility whenever the signed-in wallet changes.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      // Let the effect commit before updating state (also avoids cascading renders on wallet switch).
      await Promise.resolve();
      if (cancelled) return;
      if (!sessionAddress) {
        setClaim(null);
        setElig(null);
        setLoadError(null);
        setEligError(null);
        setSubmitError(null);
        setActionError(null);
        setTelegramLink(null);
        setLoading(false);
        return;
      }
      setLoading(true);
      setLoadError(null);
      setEligError(null);
      setSubmitError(null);
      setActionError(null);
      setElig(null);
      try {
        const existing = await apiFetch<{ claim: ClaimView | null }>(`/api/campaigns/${slug}/claims`);
        if (cancelled) return;
        setClaim(existing.claim);
        const isFinalOrPending = existing.claim && ACTIVE_CLAIM_STATUSES.has(existing.claim.status);
        if (!isFinalOrPending && claimable) {
          setEligLoading(true);
          try {
            const e = await apiFetch<EligibilityResponse>(`/api/campaigns/${slug}/eligibility`, { method: "POST" });
            if (!cancelled) setElig(e);
          } catch (err) {
            if (!cancelled) setEligError(err instanceof ApiError ? err.message : "Could not check eligibility right now.");
          } finally {
            if (!cancelled) setEligLoading(false);
          }
        }
      } catch (err) {
        if (!cancelled) setLoadError(err instanceof ApiError ? err.message : "Could not load your claim status.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [sessionAddress, slug, claimable, refreshKey]);

  const claimId = claim?.id;
  const claimStatus = claim?.status;

  // Poll pending claims until the Fiber node gives a final answer.
  useEffect(() => {
    if (!claimId || (claimStatus !== "PAYMENT_PENDING" && claimStatus !== "RESERVED")) return;
    let cancelled = false;
    const tick = async () => {
      try {
        const res = await apiFetch<{ claim: ClaimView }>(`/api/claims/${claimId}`);
        if (cancelled) return;
        setClaim((prev) => {
          if (!prev || prev.id !== res.claim.id) return res.claim;
          if (prev.status === res.claim.status && prev.payment?.fiberStatus === res.claim.payment?.fiberStatus) return prev;
          return res.claim;
        });
        if (res.claim.status === "COMPLETED") router.refresh();
      } catch {
        // Transient errors: keep polling. The server reconciles with the Fiber node.
      }
    };
    const timer = setInterval(() => void tick(), POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [claimId, claimStatus, router]);

  // Poll Telegram deep-link status while waiting for the user to press Start in the bot.
  useEffect(() => {
    if (!telegramLink || telegramLink.state !== "pending") return;
    let cancelled = false;
    const token = telegramLink.token;
    const check = async () => {
      try {
        const res = await apiFetch<{ linked: boolean; expired: boolean; pending: boolean }>(`/api/social/telegram/link/${token}`);
        if (cancelled) return;
        if (res.linked) {
          setTelegramLink(null);
          await runEligibilityCheck();
        } else if (res.expired) {
          setTelegramLink((prev) => (prev && prev.token === token ? { ...prev, state: "expired" } : prev));
        }
      } catch {
        // keep polling
      }
    };
    const timer = setInterval(() => void check(), 2000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [telegramLink, runEligibilityCheck]);

  const recheckEligibility = useCallback(() => {
    setActionError(null);
    void runEligibilityCheck();
  }, [runEligibilityCheck]);

  async function connectTelegram() {
    setTelegramBusy(true);
    setActionError(null);
    try {
      const res = await apiFetch<{ token: string; url: string; expiresAt: string; botUsername: string }>(
        "/api/social/telegram/link",
        { method: "POST", body: { redirect: `/c/${slug}` } },
      );
      setTelegramLink({ ...res, state: "pending" });
      window.open(res.url, "_blank", "noopener,noreferrer");
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : "Could not start Telegram verification.");
    } finally {
      setTelegramBusy(false);
    }
  }

  async function generateDemoInvoice() {
    setDemoInvoiceBusy(true);
    setDemoInvoiceError(null);
    try {
      const res = await apiFetch<{ invoiceAddress: string; paymentHash: string; expiresAtMs: number; amount: string }>(
        `/api/campaigns/${slug}/demo-invoice`,
        { method: "POST" },
      );
      setInvoice(res.invoiceAddress);
      setSubmitError(null);
    } catch (err) {
      setDemoInvoiceError(
        err instanceof ApiError ? err.message : "Could not create a demo invoice. Try again or use your own Fiber wallet.",
      );
    } finally {
      setDemoInvoiceBusy(false);
    }
  }

  async function submitClaim(e: React.FormEvent) {
    e.preventDefault();
    const value = invoice.trim();
    if (!value) {
      setSubmitError("Paste your Fiber invoice first.");
      return;
    }
    setSubmitting(true);
    setSubmitError(null);
    try {
      const res = await apiFetch<{ claim: ClaimView }>(`/api/campaigns/${slug}/claims`, {
        method: "POST",
        body: { invoice: value },
      });
      setClaim(res.claim);
      setInvoice("");
      if (res.claim.status === "COMPLETED") router.refresh();
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.code === "ALREADY_CLAIMED" && typeof err.details?.claimId === "string") {
          try {
            const existing = await apiFetch<{ claim: ClaimView }>(`/api/claims/${err.details.claimId}`);
            setClaim(existing.claim);
          } catch {
            // fall through to show message
          }
          setSubmitError(null);
        } else {
          setSubmitError(err.message);
          if (
            err.code === "NOT_ELIGIBLE" ||
            err.code === "SOCIAL_UNAVAILABLE" ||
            err.code === "CKB_UNAVAILABLE"
          ) {
            void runEligibilityCheck();
          }
          if (err.code === "SLOT_UNAVAILABLE" || err.code === "CAMPAIGN_EXPIRED" || err.code === "INSUFFICIENT_FUNDS") {
            router.refresh();
          }
        }
      } else {
        setSubmitError("Could not submit your claim. Please try again.");
      }
    } finally {
      setSubmitting(false);
    }
  }

  // --- Social redirect notices (shown in every state) ---
  const socialNotices = (
    <>
      {socialError ? (
        <div className="mb-4" data-testid="social-error">
          <Notice tone="danger" title="Social connection failed">
            {socialError}
          </Notice>
        </div>
      ) : null}
      {socialNotice ? (
        <div className="mb-4" data-testid="social-notice">
          <Notice tone="success">{socialNotice}</Notice>
        </div>
      ) : null}
    </>
  );

  // --- Completed ---
  if (claim?.status === "COMPLETED") {
    return (
      <div data-testid="claim-success">
        <div className="flex items-start gap-4">
          <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-brand-soft text-brand-dark">
            <CheckIcon size={24} />
          </span>
          <div className="min-w-0">
            <h2 className="text-[21px] font-extrabold tracking-[-0.02em]">Reward sent</h2>
            <p className="mt-1 text-[14.5px] leading-relaxed text-ink-soft">
              <span className="font-semibold text-ink">{formatCkb(BigInt(claim.amount))}</span> was paid to your Fiber invoice.
              The payment was confirmed by DropLink&apos;s Fiber node.
            </p>
          </div>
        </div>
        <dl className="mt-5 space-y-3 rounded-[14px] border border-line bg-white p-4 text-[13px]">
          <div className="flex items-center justify-between gap-3">
            <dt className="text-muted">Payment reference</dt>
            <dd className="flex items-center gap-1.5">
              <span className="mono text-[12px] text-ink" title={claim.paymentHash}>
                {shortRef(claim.paymentHash, 12, 10)}
              </span>
              <CopyButton value={claim.paymentHash} iconOnly label="Copy payment reference" />
            </dd>
          </div>
          {claim.completedAt ? (
            <div className="flex items-center justify-between gap-3">
              <dt className="text-muted">Confirmed</dt>
              <dd className="font-medium text-ink">{formatDateTime(claim.completedAt)}</dd>
            </div>
          ) : null}
          {claim.payment?.fee ? (
            <div className="flex items-center justify-between gap-3">
              <dt className="text-muted">Routing fee</dt>
              <dd className="font-medium text-ink">{formatCkb(BigInt(claim.payment.fee))}</dd>
            </div>
          ) : null}
        </dl>
        <p className="mt-3.5 text-[12.5px] leading-relaxed text-muted">
          Keep the payment reference for your records. Each wallet address can claim once per drop.
        </p>
      </div>
    );
  }

  // --- Pending ---
  if (claim && (claim.status === "PAYMENT_PENDING" || claim.status === "RESERVED")) {
    return (
      <div data-testid="claim-pending">
        <div className="flex items-start gap-4">
          <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-warning-soft text-warning">
            <SpinnerIcon size={24} />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-[21px] font-extrabold tracking-[-0.02em]">Payment in progress</h2>
              <Pill tone="warning">Payment pending</Pill>
            </div>
            <p className="mt-1 text-[14.5px] leading-relaxed text-ink-soft">
              Your slot is reserved. DropLink is sending <span className="font-semibold text-ink">{rewardDisplay}</span> to your
              Fiber invoice and waiting for the node to confirm.
            </p>
          </div>
        </div>
        <div className="mt-5 flex items-center justify-between gap-3 rounded-[14px] border border-line bg-white px-4 py-3">
          <div className="min-w-0">
            <div className="text-[11.5px] font-semibold tracking-wide text-muted uppercase">Payment reference</div>
            <div className="mono mt-0.5 truncate text-[12.5px] text-ink" title={claim.paymentHash}>
              {shortRef(claim.paymentHash, 14, 12)}
            </div>
          </div>
          <CopyButton value={claim.paymentHash} iconOnly label="Copy payment reference" />
        </div>
        <div className="mt-4">
          <Notice tone="warning" title="This page updates automatically">
            Do not submit another claim or invoice. If the outcome is uncertain, DropLink checks the Fiber node and
            reconciles the payment — it never blindly resends a payment.
          </Notice>
        </div>
        <p className="mt-3 inline-flex items-center gap-1.5 text-[12.5px] text-muted">
          <ClockIcon size={14} />
          Checking payment status…
        </p>
      </div>
    );
  }

  // --- Not signed in / loading session ---
  if (sessionLoading) {
    return (
      <div className="flex items-center gap-2.5 py-4 text-[14px] text-muted">
        <SpinnerIcon size={17} className="text-brand" />
        Checking your wallet…
      </div>
    );
  }

  if (!sessionAddress) {
    if (!claimable) {
      return (
        <div data-testid="claim-closed">
          {socialNotices}
          <Notice tone="neutral" title="Claims are not open">
            {notOpenMessage ?? "This drop is not accepting claims right now."}
          </Notice>
          <button
            type="button"
            onClick={openDialog}
            className="btn btn-secondary btn-sm mt-4"
            data-testid="claim-view-existing-btn"
          >
            <WalletIcon size={15} />
            Already claimed? Connect wallet to view your claim
          </button>
        </div>
      );
    }
    return (
      <div>
        {socialNotices}
        <h2 className="text-[19px] font-bold tracking-[-0.02em]">Claim this reward</h2>
        <ol className="mt-3.5 space-y-3">
          <li className="flex gap-3">
            <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-line bg-white text-[12px] font-bold text-ink-soft">
              1
            </span>
            <div>
              <div className="text-[14px] font-semibold text-ink">Connect your CKB wallet</div>
              <div className="mt-0.5 text-[13px] leading-relaxed text-muted">
                Sign a free message to prove your address. One claim per wallet.
              </div>
            </div>
          </li>
          <li className="flex gap-3">
            <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-line bg-white text-[12px] font-bold text-ink-soft">
              2
            </span>
            <div className="min-w-0">
              <div className="text-[14px] font-semibold text-ink">
                {requirements.length === 0 ? "Eligibility is automatic" : "Meet the eligibility requirements"}
              </div>
              {requirements.length === 0 ? (
                <div className="mt-0.5 text-[13px] leading-relaxed text-muted">
                  Anyone with a CKB wallet can claim while slots last.
                </div>
              ) : (
                <ul className="mt-1.5 space-y-1.5">
                  {requirements.map((req, i) => (
                    <li key={i} className="flex items-start gap-2 text-[13px] leading-snug text-muted">
                      <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-brand" />
                      <span>{describeRequirement(req)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </li>
          <li className="flex gap-3">
            <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-line bg-white text-[12px] font-bold text-ink-soft">
              3
            </span>
            <div>
              <div className="text-[14px] font-semibold text-ink">Submit your Fiber invoice</div>
              <div className="mt-0.5 text-[13px] leading-relaxed text-muted">
                Create an invoice for exactly {rewardDisplay} and get paid through Fiber.
              </div>
            </div>
          </li>
        </ol>
        <button
          type="button"
          onClick={openDialog}
          className="btn btn-primary mt-5 h-12 w-full text-[15px]"
          data-testid="claim-connect-btn"
        >
          <WalletIcon size={18} />
          Connect wallet to claim
        </button>
        <p className="mt-3 text-center text-[12.5px] text-muted">No transaction or fee is needed to sign in.</p>
      </div>
    );
  }

  // --- Signed in, no active/completed claim ---
  const serverClosed = elig && !elig.campaign.claimable;
  const evaluations = elig?.eligibility.requirements ?? [];
  const allEligible = !!elig && elig.eligibility.eligible;

  const statusStyles: Record<RequirementStatus, { box: string; icon: string; label: string }> = {
    eligible: { box: "border-brand/20 bg-brand-tint/60", icon: "bg-brand-soft text-brand-dark", label: "Eligible" },
    ineligible: { box: "border-danger/20 bg-white", icon: "bg-danger-soft text-danger", label: "Not met" },
    action_required: { box: "border-warning/25 bg-warning-soft/50", icon: "bg-warning-soft text-warning", label: "Action needed" },
    unavailable: { box: "border-warning/25 bg-white", icon: "bg-warning-soft text-warning", label: "Unavailable" },
  };

  return (
    <div>
      {socialNotices}

      {claim?.status === "FAILED" ? (
        <div className="mb-4" data-testid="claim-failed">
          <Notice tone="danger" title="Your previous claim attempt failed">
            {claim.failureReason ?? "The Fiber payment did not complete."} No CKB was sent and your slot was released — you can
            try again with a new invoice.
          </Notice>
        </div>
      ) : null}

      {loadError ? (
        <div className="space-y-3">
          <Notice tone="danger" title="Could not load your claim status">
            {loadError}
          </Notice>
          <button type="button" className="btn btn-secondary" onClick={() => setRefreshKey((k) => k + 1)}>
            Try again
          </button>
        </div>
      ) : loading && !elig ? (
        <div className="flex items-center gap-2.5 py-3 text-[14px] text-muted">
          <SpinnerIcon size={17} className="text-brand" />
          Checking your wallet and eligibility…
        </div>
      ) : !claimable || serverClosed ? (
        <div data-testid="claim-closed">
          <Notice tone="neutral" title="Claims are not open">
            {notOpenMessage ?? "All slots for this drop have been claimed."}
          </Notice>
        </div>
      ) : eligError && !elig ? (
        <div className="space-y-3">
          <Notice tone="warning" title="Eligibility check unavailable">
            {eligError}
          </Notice>
          <button type="button" className="btn btn-secondary" onClick={recheckEligibility} disabled={eligLoading}>
            {eligLoading ? <SpinnerIcon size={15} /> : null}
            Check again
          </button>
        </div>
      ) : !elig ? (
        <div className="flex items-center gap-2.5 py-3 text-[14px] text-muted">
          <SpinnerIcon size={17} className="text-brand" />
          Checking eligibility…
        </div>
      ) : (
        <div data-testid={allEligible ? "claim-form" : "claim-requirements"}>
          {/* Requirement checklist */}
          {evaluations.length > 0 ? (
            <div className="space-y-2.5" data-testid="eligibility-checklist">
              {evaluations.map((ev, i) => {
                const styles = statusStyles[ev.status];
                const provider = providerFromRequirement(ev.type);
                const showConnect = ev.status === "action_required" && provider !== null;
                const reconnect = /reconnect/i.test(ev.reason ?? "");
                const isTelegram = ev.type === "TELEGRAM_MEMBER";
                return (
                  <div
                    key={`${ev.type}-${i}`}
                    className={`rounded-[14px] border p-3.5 ${styles.box}`}
                    data-testid={`elig-${ev.type}`}
                    data-status={ev.status}
                  >
                    <div className="flex items-start gap-3">
                      <span className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full ${styles.icon}`}>
                        {ev.status === "eligible" ? (
                          <CheckIcon size={15} />
                        ) : ev.status === "action_required" ? (
                          <WalletIcon size={14} />
                        ) : (
                          <AlertIcon size={15} />
                        )}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                          <span className="text-[13.5px] font-bold text-ink">{ev.label}</span>
                          <span className="text-[11.5px] font-semibold tracking-wide text-muted uppercase">{styles.label}</span>
                        </div>
                        {ev.reason ? <p className="mt-1 text-[13px] leading-relaxed text-ink-soft">{ev.reason}</p> : null}
                        <RequirementDetails evaluation={ev} />

                        {showConnect && provider ? (
                          <div className="mt-2.5">
                            <a
                              href={`/api/social/${provider}/connect?redirect=${encodeURIComponent(`/c/${slug}`)}`}
                              className="btn btn-primary btn-sm"
                              data-testid={`connect-${provider}`}
                            >
                              {reconnect ? "Reconnect" : "Connect"} {providerLabel(ev.type)}
                            </a>
                          </div>
                        ) : null}

                        {isTelegram && ev.status === "action_required" ? (
                          <div className="mt-2.5 space-y-2.5">
                            <button
                              type="button"
                              className="btn btn-primary btn-sm"
                              onClick={() => void connectTelegram()}
                              disabled={telegramBusy}
                              data-testid="connect-telegram"
                            >
                              {telegramBusy ? <SpinnerIcon size={14} /> : null}
                              Connect Telegram
                            </button>
                            {telegramLink ? (
                              <div className="rounded-[12px] border border-line bg-white p-3 text-[12.5px] leading-relaxed text-ink-soft">
                                {telegramLink.state === "pending" ? (
                                  <>
                                    <div className="font-semibold text-ink">
                                      Open Telegram and press Start in @{telegramLink.botUsername}
                                    </div>
                                    <p className="mt-0.5">
                                      Waiting for confirmation…{" "}
                                      <a href={telegramLink.url} target="_blank" rel="noreferrer" className="link">
                                        Open @{telegramLink.botUsername}
                                      </a>
                                    </p>
                                  </>
                                ) : (
                                  <>
                                    <div className="font-semibold text-ink">This Telegram link expired</div>
                                    <p className="mt-0.5">Press “Connect Telegram” again to get a fresh link.</p>
                                  </>
                                )}
                              </div>
                            ) : null}
                          </div>
                        ) : null}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : null}

          {actionError ? (
            <div className="mt-3.5">
              <Notice tone="danger">{actionError}</Notice>
            </div>
          ) : null}

          {!allEligible ? (
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <button type="button" className="btn btn-secondary" onClick={recheckEligibility} disabled={eligLoading} data-testid="recheck-eligibility">
                {eligLoading ? <SpinnerIcon size={15} /> : null}
                Check again
              </button>
              <button
                type="button"
                className="text-[13px] font-semibold text-muted hover:text-ink"
                onClick={openDialog}
              >
                Use a different wallet
              </button>
              <span className="inline-flex items-center gap-1.5 text-[12px] text-muted">
                <InfoIcon size={13} />
                Checked automatically against CKB and connected accounts
              </span>
            </div>
          ) : (
            <>
              {evaluations.length === 0 ? (
                <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-[14px] border border-brand/20 bg-brand-tint px-4 py-3">
                  <div className="flex items-center gap-2.5">
                    <span className="flex h-6 w-6 items-center justify-center rounded-full bg-brand text-white">
                      <CheckIcon size={13} />
                    </span>
                    <div>
                      <div className="text-[13.5px] font-bold text-brand-dark">Eligible to claim</div>
                      <div className="text-[12.5px] text-brand-dark/80">Any CKB wallet can claim this drop.</div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={openDialog}
                    className="text-[12.5px] font-semibold text-brand-dark underline decoration-brand/30 underline-offset-4 hover:decoration-brand"
                  >
                    {shortRef(sessionAddress, 8, 6)} · Switch
                  </button>
                </div>
              ) : (
                <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-[14px] border border-line bg-surface/60 px-4 py-3">
                  <div>
                    <div className="text-[13.5px] font-bold text-ink">All requirements met</div>
                    <div className="text-[12.5px] text-muted">You&apos;re eligible to claim this drop.</div>
                  </div>
                  <button
                    type="button"
                    onClick={openDialog}
                    className="text-[12.5px] font-semibold text-brand-dark underline decoration-brand/30 underline-offset-4 hover:decoration-brand"
                  >
                    {shortRef(sessionAddress, 8, 6)} · Switch
                  </button>
                </div>
              )}

              <form onSubmit={submitClaim} className="mt-5" noValidate>
                {demoMode ? (
                  <div className="mb-4 rounded-[14px] border border-accent/35 bg-accent-tint px-4 py-3.5" data-testid="demo-claim-box">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 text-[13.5px] font-bold text-ink">
                          <SparkIcon size={15} className="text-accent-dark" />
                          Try it live — no Fiber wallet handy?
                        </div>
                        <div className="mt-0.5 text-[12.5px] leading-relaxed text-muted">
                          Generate a real testnet invoice for {rewardDisplay} from DropLink&apos;s pre-funded demo wallet.
                        </div>
                      </div>
                      <button
                        type="button"
                        className="btn btn-accent btn-sm shrink-0"
                        onClick={() => void generateDemoInvoice()}
                        disabled={demoInvoiceBusy || submitting}
                        data-testid="demo-invoice-btn"
                      >
                        {demoInvoiceBusy ? <SpinnerIcon size={14} /> : <SparkIcon size={14} />}
                        {demoInvoiceBusy ? "Creating invoice…" : invoice.trim() ? "New demo invoice" : "Generate demo invoice"}
                      </button>
                    </div>
                    {demoInvoiceError ? (
                      <div className="mt-2 text-[12.5px] text-danger" data-testid="demo-invoice-error">
                        {demoInvoiceError}
                      </div>
                    ) : null}
                  </div>
                ) : null}
                <label htmlFor="claim-invoice" className="label">
                  Your Fiber invoice for {rewardDisplay}
                </label>
                <textarea
                  id="claim-invoice"
                  name="invoice"
                  rows={3}
                  value={invoice}
                  onChange={(e) => setInvoice(e.target.value)}
                  placeholder="fibt1..."
                  spellCheck={false}
                  autoComplete="off"
                  className="field-textarea mono min-h-[96px] text-[12.5px] leading-relaxed"
                  data-testid="claim-invoice"
                  disabled={submitting}
                />
                <p className="hint mt-2">
                  {demoMode
                    ? `Press “Generate demo invoice” above, or create a new invoice in your own Fiber wallet for exactly ${rewardDisplay} on CKB testnet.`
                    : `In your Fiber wallet or node, create a new invoice for exactly`}{" "}
                  {!demoMode ? <span className="font-semibold text-ink">{rewardDisplay}</span> : null}
                  {!demoMode ? " on CKB testnet, then paste it here." : ""} The invoice must be unused and not expired, and can only be
                  paid once.
                </p>

                {submitError ? (
                  <div className="mt-3.5" data-testid="claim-error">
                    <Notice tone="danger">{submitError}</Notice>
                  </div>
                ) : null}

                <button
                  type="submit"
                  className="btn btn-primary mt-4 h-12 w-full text-[15px]"
                  disabled={submitting || invoice.trim().length === 0}
                  data-testid="claim-submit"
                >
                  {submitting ? <SpinnerIcon size={17} /> : null}
                  {submitting ? "Sending payment through Fiber…" : `Claim ${rewardDisplay}`}
                </button>
                <p className="mt-3 text-center text-[12.5px] leading-relaxed text-muted">
                  DropLink validates the invoice, reserves one slot and sends the payment through Fiber. Success is shown only
                  after the Fiber node confirms it.
                </p>
              </form>
            </>
          )}
        </div>
      )}
    </div>
  );
}
