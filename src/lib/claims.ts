import type { Claim } from "@prisma/client";
import {
  EXPECTED_FIBER_CURRENCY,
  getPaymentPollTimeoutMs,
  getReconcileGraceMs,
} from "./config";
import { AppError, isPrismaUniqueError } from "./errors";
import {
  FiberNotFoundError,
  getFiberAdapter,
  getFiberErrorMessage,
  type FiberAdapter,
  type FiberPaymentView,
} from "./fiber/adapter";
import type { CkbAdapters } from "./ckb/eligibility";
import { evaluateEligibility, fromRequirementRows, isSocialRequirement } from "./eligibility/engine";
import type { SocialVerificationService } from "./social/types";
import { prisma } from "./prisma";
import { formatCkb } from "./money";
import { toClaimView, type ClaimView } from "./campaigns/service";

export type ClaimDeps = {
  fiber?: FiberAdapter;
  ckb?: Partial<CkbAdapters>;
  social?: SocialVerificationService;
  now?: () => Date;
  pollTimeoutMs?: number;
  pollIntervalMs?: number;
  graceMs?: number;
};

const ACTIVE_STATUSES = ["RESERVED", "PAYMENT_PENDING", "COMPLETED"] as const;

function fiberOf(deps?: ClaimDeps): FiberAdapter {
  return deps?.fiber ?? getFiberAdapter();
}
function clock(deps?: ClaimDeps): Date {
  return deps?.now ? deps.now() : new Date();
}
function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function loadClaimView(claimId: string): Promise<ClaimView> {
  const claim = await prisma.claim.findUniqueOrThrow({
    where: { id: claimId },
    include: { campaign: { select: { slug: true, title: true } }, payment: true },
  });
  return toClaimView(claim);
}

/** Thrown by Fiber when the payment request is locally invalid and no payment session exists. */
function isDefinitiveFiberRejection(message: string): boolean {
  return /InvalidParameter|Failed to validate|invoice is invalid|invoice is expired|invoice not found/i.test(message);
}

function mapReservationConflict(existingClaim: { id: string; status: string } | null): AppError {
  if (existingClaim) {
    return new AppError(
      "ALREADY_CLAIMED",
      "You already have a claim for this drop.",
      409,
      { claimId: existingClaim.id, status: existingClaim.status },
    );
  }
  return new AppError("CONFLICT", "This claim conflicts with an existing claim. Please try again.", 409);
}

/**
 * Submits a claim:
 *  1. Validates the campaign + supplied Fiber invoice (amount, asset, expiry).
 *  2. Verifies eligibility server-side (on-chain for token rules).
 *  3. Atomically reserves a slot under a campaign row lock.
 *  4. Starts the Fiber payout exactly once and waits briefly for the outcome.
 *  5. Leaves the claim PAYMENT_PENDING for reconciliation if the outcome is uncertain.
 */
export async function submitClaim(
  params: { slug: string; claimantAddress: string; invoiceAddress: string },
  deps?: ClaimDeps,
): Promise<ClaimView> {
  const fiber = fiberOf(deps);
  const now = clock(deps);
  const invoiceAddress = params.invoiceAddress.trim();

  if (!invoiceAddress || invoiceAddress.length < 10 || invoiceAddress.length > 4096) {
    throw new AppError("INVALID_INVOICE", "Enter a valid Fiber invoice for your reward.", 400);
  }

  const campaign = await prisma.campaign.findUnique({
    where: { slug: params.slug },
    include: { requirements: { orderBy: { createdAt: "asc" } } },
  });
  if (!campaign) throw new AppError("NOT_FOUND", "Campaign not found", 404);
  if (campaign.status !== "FUNDED") {
    throw new AppError("CAMPAIGN_NOT_FUNDED", "This campaign is not funded yet, so claims are not open.", 409);
  }
  if (campaign.expiresAt.getTime() <= now.getTime()) {
    throw new AppError("CAMPAIGN_EXPIRED", "This campaign has expired.", 409);
  }

  const existingActive = await prisma.claim.findFirst({
    where: { campaignId: campaign.id, claimantAddress: params.claimantAddress, status: { in: [...ACTIVE_STATUSES] } },
  });
  if (existingActive) {
    throw new AppError("ALREADY_CLAIMED", "You already have a claim for this drop.", 409, {
      claimId: existingActive.id,
      status: existingActive.status,
    });
  }

  // --- Invoice validation (server-side, through the official Fiber SDK) ---
  let invoice;
  try {
    invoice = await fiber.parseInvoice(invoiceAddress);
  } catch (e) {
    if (e instanceof AppError) throw e;
    throw new AppError(
      "INVALID_INVOICE",
      "This is not a valid Fiber invoice. Check that you pasted the complete invoice.",
      400,
      { cause: getFiberErrorMessage(e) },
    );
  }

  if (invoice.currency !== EXPECTED_FIBER_CURRENCY || invoice.hasUdt) {
    throw new AppError(
      "UNSUPPORTED_ASSET",
      "Only native CKB invoices on Fiber testnet (currency Fibt) are supported for this reward.",
      400,
      { currency: invoice.currency },
    );
  }
  if (invoice.amount === null) {
    throw new AppError("WRONG_AMOUNT", "Your invoice must specify the exact reward amount.", 400, {
      expected: campaign.rewardPerClaimant.toString(),
    });
  }
  if (invoice.amount !== campaign.rewardPerClaimant) {
    throw new AppError(
      "WRONG_AMOUNT",
      `This invoice is for ${formatCkb(invoice.amount)} but the reward is ${formatCkb(campaign.rewardPerClaimant)}. Create an invoice for exactly ${formatCkb(campaign.rewardPerClaimant)}.`,
      400,
      { expected: campaign.rewardPerClaimant.toString(), received: invoice.amount.toString() },
    );
  }
  if (invoice.expiresAtMs === undefined) {
    throw new AppError("INVALID_INVOICE", "Your Fiber invoice must include an expiry. Generate a new invoice.", 400);
  }
  if (invoice.expiresAtMs <= now.getTime()) {
    throw new AppError("INVOICE_EXPIRED", "This invoice has expired. Generate a new invoice and try again.", 400);
  }
  if (!/^0x[0-9a-fA-F]{64}$/.test(invoice.paymentHash)) {
    throw new AppError("INVALID_INVOICE", "The invoice has an invalid payment hash.", 400);
  }

  const paymentHash = invoice.paymentHash.toLowerCase();

  const invoiceUsed =
    (await prisma.claim.findUnique({ where: { paymentHash } })) ??
    (await prisma.payment.findUnique({ where: { paymentHash } }));
  if (invoiceUsed) {
    throw new AppError("INVOICE_ALREADY_USED", "This invoice has already been used. Generate a fresh invoice.", 409);
  }

  // --- Eligibility (server-side; never trusts client-supplied balances/links) ---
  const storedRequirements = fromRequirementRows(campaign.requirements);
  const eligibility = await evaluateEligibility({
    campaignId: campaign.id,
    claimantAddress: params.claimantAddress,
    requirements: storedRequirements,
    deps: { ckb: deps?.ckb, social: deps?.social },
  });
  if (!eligibility.eligible) {
    const failed = eligibility.requirements
      .filter((r) => !r.satisfied)
      .map((r) => ({
        type: r.type,
        label: r.label,
        status: r.status,
        reason: r.reason ?? "",
        ...(r.details ? { details: r.details } : {}),
      }));
    const unavailable = eligibility.requirements.find((r) => r.status === "unavailable");
    if (unavailable) {
      const social = eligibility.requirements.some((r) => r.status === "unavailable" && isSocialRequirement(r.type));
      throw new AppError(
        social ? "SOCIAL_UNAVAILABLE" : "CKB_UNAVAILABLE",
        unavailable.reason ?? "Eligibility verification is temporarily unavailable. Please try again.",
        503,
        { failed },
      );
    }
    const first = eligibility.requirements.find((r) => !r.satisfied);
    throw new AppError("NOT_ELIGIBLE", first?.reason ?? "You are not eligible for this drop.", 403, { failed });
  }

  // --- Atomic slot reservation ---
  let reserved: Claim;
  try {
    reserved = await prisma.$transaction(async (tx) => {
      // Serialize all reservations for this campaign.
      await tx.$queryRaw`SELECT id FROM "Campaign" WHERE id = ${campaign.id} FOR UPDATE`;
      const fresh = await tx.campaign.findUniqueOrThrow({ where: { id: campaign.id } });
      const txNow = clock(deps);

      if (fresh.status !== "FUNDED") {
        throw new AppError("CAMPAIGN_NOT_FUNDED", "This campaign is not funded yet.", 409);
      }
      if (fresh.expiresAt.getTime() <= txNow.getTime()) {
        throw new AppError("CAMPAIGN_EXPIRED", "This campaign has expired.", 409);
      }
      if (invoice.expiresAtMs === undefined || invoice.expiresAtMs <= txNow.getTime()) {
        throw new AppError("INVOICE_EXPIRED", "This invoice has expired. Generate a new invoice and try again.", 400);
      }

      const activeClaim = await tx.claim.findFirst({
        where: { campaignId: fresh.id, claimantAddress: params.claimantAddress, status: { in: [...ACTIVE_STATUSES] } },
        select: { id: true, status: true },
      });
      if (activeClaim) throw mapReservationConflict(activeClaim);

      const usedClaim = await tx.claim.findUnique({ where: { paymentHash }, select: { id: true } });
      if (usedClaim) {
        throw new AppError("INVOICE_ALREADY_USED", "This invoice has already been used. Generate a fresh invoice.", 409);
      }
      const usedPayment = await tx.payment.findUnique({ where: { paymentHash }, select: { id: true } });
      if (usedPayment) {
        throw new AppError("INVOICE_ALREADY_USED", "This invoice has already been used. Generate a fresh invoice.", 409);
      }

      const agg = await tx.claim.aggregate({
        where: { campaignId: fresh.id, status: { in: [...ACTIVE_STATUSES] } },
        _count: { _all: true },
        _sum: { amount: true },
      });
      const activeCount = agg._count._all;
      const committed = agg._sum.amount ?? 0n;

      if (activeCount >= fresh.maxClaimants) {
        throw new AppError("SLOT_UNAVAILABLE", "All slots for this drop have been claimed.", 409);
      }
      if (committed + fresh.rewardPerClaimant > fresh.totalFunding) {
        throw new AppError("INSUFFICIENT_FUNDS", "This campaign does not have enough available funds for another reward.", 409);
      }

      const created = await tx.claim.create({
        data: {
          campaignId: fresh.id,
          claimantAddress: params.claimantAddress,
          invoiceAddress,
          paymentHash,
          amount: fresh.rewardPerClaimant,
          status: "RESERVED",
        },
      });
      await tx.payment.create({
        data: {
          type: "REWARD_OUT",
          status: "PENDING",
          amount: fresh.rewardPerClaimant,
          asset: "CKB",
          campaignId: fresh.id,
          claimId: created.id,
          paymentHash,
          invoiceAddress,
          counterpartyAddress: params.claimantAddress,
          idempotencyKey: `reward:${created.id}`,
        },
      });
      return created;
    });
  } catch (e) {
    if (e instanceof AppError) throw e;
    if (isPrismaUniqueError(e)) {
      const existing = await prisma.claim.findFirst({
        where: { campaignId: campaign.id, claimantAddress: params.claimantAddress, status: { in: [...ACTIVE_STATUSES] } },
        select: { id: true, status: true },
      });
      if (existing) throw mapReservationConflict(existing);
      const usedInvoice =
        (await prisma.claim.findUnique({ where: { paymentHash }, select: { id: true } })) ??
        (await prisma.payment.findUnique({ where: { paymentHash }, select: { id: true } }));
      if (usedInvoice) {
        throw new AppError("INVOICE_ALREADY_USED", "This invoice has already been used. Generate a fresh invoice.", 409);
      }
      throw new AppError("CONFLICT", "Could not reserve a slot. Please try again.", 409);
    }
    throw e;
  }

  return executeClaimPayment(reserved.id, deps);
}

/**
 * Starts (or reconciles) the Fiber payout for a reserved claim. Never resends a
 * payment for a claim that is already PAYMENT_PENDING or completed.
 */
export async function executeClaimPayment(claimId: string, deps?: ClaimDeps): Promise<ClaimView> {
  const fiber = fiberOf(deps);
  const claim = await prisma.claim.findUnique({
    where: { id: claimId },
    include: { payment: true, campaign: true },
  });
  if (!claim) throw new AppError("NOT_FOUND", "Claim not found", 404);
  if (claim.status === "COMPLETED" || claim.status === "FAILED") return toClaimView(claim);
  if (claim.status === "PAYMENT_PENDING") {
    // Already handed to Fiber (or outcome uncertain): only reconcile, never resend.
    return reconcileClaim(claimId, deps);
  }

  // RESERVED -> PAYMENT_PENDING: only one caller wins the transition and sends the payment.
  const transitioned = await prisma.claim.updateMany({
    where: { id: claimId, status: "RESERVED" },
    data: { status: "PAYMENT_PENDING" },
  });
  if (transitioned.count === 0) {
    return reconcileClaim(claimId, deps);
  }

  let submitted: FiberPaymentView;
  try {
    submitted = await fiber.sendPayment(claim.invoiceAddress);
  } catch (e) {
    const message = getFiberErrorMessage(e);
    if (isDefinitiveFiberRejection(message)) {
      // The node rejected the request before creating a payment session.
      return finalizeClaimFailure(claimId, `Fiber rejected the payment: ${message}`, "Rejected");
    }
    // Uncertain outcome (timeout, dropped connection, 5xx...). Ask the node; never resend.
    return reconcileClaim(claimId, deps, `Payment outcome uncertain: ${message}`);
  }

  if (submitted.status === "Success") {
    return finalizeClaimSuccess(claimId, submitted);
  }
  if (submitted.status === "Failed") {
    return finalizeClaimFailure(claimId, submitted.failedError ?? "Fiber payment failed", "Failed", submitted.fee);
  }

  // Created / Inflight: poll the node for a final state within the request window.
  const final = await pollPayment(fiber, claim.paymentHash, deps);
  if (!final) {
    await prisma.payment.updateMany({
      where: { claimId, status: "PENDING" },
      data: { fiberStatus: submitted.status },
    });
    return loadClaimView(claimId);
  }
  if (final.status === "Success") return finalizeClaimSuccess(claimId, final);
  if (final.status === "Failed") {
    return finalizeClaimFailure(claimId, final.failedError ?? "Fiber payment failed", "Failed", final.fee);
  }
  await prisma.payment.updateMany({
    where: { claimId, status: "PENDING" },
    data: { fiberStatus: final.status },
  });
  return loadClaimView(claimId);
}

async function pollPayment(
  fiber: FiberAdapter,
  paymentHash: string,
  deps?: ClaimDeps,
): Promise<FiberPaymentView | null> {
  const timeoutMs = deps?.pollTimeoutMs ?? getPaymentPollTimeoutMs();
  const intervalMs = deps?.pollIntervalMs ?? 1000;
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      const p = await fiber.getPayment(paymentHash);
      if (p.status === "Success" || p.status === "Failed") return p;
    } catch {
      // Transient/node errors: keep polling until the deadline.
    }
    if (Date.now() >= deadline) return null;
    await sleep(intervalMs);
  }
}

/**
 * Reconciles a PAYMENT_PENDING claim against the Fiber node without ever
 * re-sending the payment. Handles Success, Failed, still in-flight, unknown
 * payment (after a grace period) and unreachable node (stays pending).
 */
export async function reconcileClaim(
  claimId: string,
  deps?: ClaimDeps,
  uncertainReason?: string,
): Promise<ClaimView> {
  const fiber = fiberOf(deps);
  const claim = await prisma.claim.findUnique({
    where: { id: claimId },
    include: { payment: true, campaign: { select: { slug: true, title: true } } },
  });
  if (!claim) throw new AppError("NOT_FOUND", "Claim not found", 404);
  if (claim.status === "COMPLETED" || claim.status === "FAILED" || claim.status === "RESERVED") {
    return toClaimView(claim);
  }

  let payment: FiberPaymentView;
  try {
    payment = await fiber.getPayment(claim.paymentHash);
  } catch (e) {
    if (e instanceof FiberNotFoundError) {
      const graceMs = deps?.graceMs ?? getReconcileGraceMs();
      const elapsed = clock(deps).getTime() - claim.updatedAt.getTime();
      if (elapsed >= graceMs) {
        return finalizeClaimFailure(
          claimId,
          "The Fiber node has no record of this payment, so it was not sent. You can try again with a new invoice.",
          "NotFound",
        );
      }
      // Within the grace window the payment may still be registering: stay pending.
      return loadClaimView(claimId);
    }
    // Node unreachable: keep the claim pending; caller can reconcile later.
    const message = getFiberErrorMessage(e);
    await prisma.payment.updateMany({
      where: { claimId, status: "PENDING" },
      data: { error: uncertainReason ?? `Awaiting reconciliation: ${message}` },
    });
    return loadClaimView(claimId);
  }

  if (payment.status === "Success") {
    return finalizeClaimSuccess(claimId, payment);
  }
  if (payment.status === "Failed") {
    return finalizeClaimFailure(claimId, payment.failedError ?? "Fiber payment failed", "Failed", payment.fee);
  }

  // Created / Inflight: still pending at the node.
  await prisma.payment.updateMany({
    where: { claimId, status: "PENDING" },
    data: { fiberStatus: payment.status, error: uncertainReason ?? null },
  });
  return loadClaimView(claimId);
}

async function finalizeClaimSuccess(claimId: string, payment: FiberPaymentView): Promise<ClaimView> {
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Claim" WHERE id = ${claimId} FOR UPDATE`;
    const claim = await tx.claim.findUnique({ where: { id: claimId } });
    if (!claim) return;
    if (claim.status === "COMPLETED") return;
    const now = new Date();
    await tx.payment.updateMany({
      where: { claimId },
      data: {
        status: "SUCCEEDED",
        fiberStatus: payment.status,
        fee: payment.fee,
        error: null,
        completedAt: now,
      },
    });
    await tx.claim.update({
      where: { id: claimId },
      data: { status: "COMPLETED", failureReason: null, completedAt: now },
    });
  });
  return loadClaimView(claimId);
}

async function finalizeClaimFailure(
  claimId: string,
  reason: string,
  fiberStatus: string,
  fee?: bigint,
): Promise<ClaimView> {
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Claim" WHERE id = ${claimId} FOR UPDATE`;
    const claim = await tx.claim.findUnique({ where: { id: claimId } });
    if (!claim) return;
    // Never downgrade a confirmed payment.
    if (claim.status === "COMPLETED") return;
    if (claim.status === "FAILED") return;
    await tx.payment.updateMany({
      where: { claimId, status: "PENDING" },
      data: {
        status: "FAILED",
        fiberStatus,
        error: reason,
        ...(fee !== undefined ? { fee } : {}),
      },
    });
    await tx.claim.updateMany({
      where: { id: claimId, status: { in: ["RESERVED", "PAYMENT_PENDING"] } },
      data: { status: "FAILED", failureReason: reason },
    });
  });
  return loadClaimView(claimId);
}

/** Claim status for the authenticated claimant (reconciles pending payments). */
export async function getClaimForClaimant(
  claimId: string,
  claimantAddress: string,
  deps?: ClaimDeps,
): Promise<ClaimView> {
  const claim = await prisma.claim.findUnique({ where: { id: claimId } });
  if (!claim) throw new AppError("NOT_FOUND", "Claim not found", 404);
  if (claim.claimantAddress !== claimantAddress) {
    throw new AppError("FORBIDDEN", "You do not have access to this claim", 403);
  }
  if (claim.status === "PAYMENT_PENDING") {
    return reconcileClaim(claimId, deps);
  }
  return loadClaimView(claimId);
}

/** Latest active/completed claim for a claimant on a campaign, else the latest failed one. */
export async function getClaimantCampaignClaim(
  slug: string,
  claimantAddress: string,
  deps?: ClaimDeps,
): Promise<ClaimView | null> {
  const campaign = await prisma.campaign.findUnique({ where: { slug }, select: { id: true } });
  if (!campaign) return null;
  const active = await prisma.claim.findFirst({
    where: { campaignId: campaign.id, claimantAddress, status: { in: [...ACTIVE_STATUSES] } },
    orderBy: { createdAt: "desc" },
  });
  const target =
    active ??
    (await prisma.claim.findFirst({
      where: { campaignId: campaign.id, claimantAddress, status: "FAILED" },
      orderBy: { createdAt: "desc" },
    }));
  if (!target) return null;
  if (target.status === "PAYMENT_PENDING") return reconcileClaim(target.id, deps);
  return loadClaimView(target.id);
}

/** Best-effort reconciliation of pending claims for a campaign (used by dashboard views). */
export async function reconcilePendingClaimsForCampaign(campaignId: string, deps?: ClaimDeps): Promise<void> {
  const pending = await prisma.claim.findMany({
    where: { campaignId, status: "PAYMENT_PENDING" },
    select: { id: true },
    take: 25,
  });
  for (const c of pending) {
    try {
      await reconcileClaim(c.id, deps);
    } catch (e) {
      console.error(`[droplink] reconcile failed for claim ${c.id}:`, e);
    }
  }
}

export { loadClaimView };
