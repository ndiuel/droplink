import type { Campaign, Payment } from "@prisma/client";
import { LIMITS } from "./config";
import { AppError } from "./errors";
import {
  FiberNotFoundError,
  getFiberAdapter,
  getFiberErrorMessage,
  type FiberAdapter,
} from "./fiber/adapter";
import { prisma } from "./prisma";
import { toFundingPaymentView, type FundingPaymentView } from "./campaigns/service";

export type FundingDeps = {
  fiber?: FiberAdapter;
  now?: () => Date;
};

function fiberAdapter(deps?: FundingDeps): FiberAdapter {
  return deps?.fiber ?? getFiberAdapter();
}

function clock(deps?: FundingDeps): Date {
  return deps?.now ? deps.now() : new Date();
}

function isPaidInvoiceStatus(status: string): boolean {
  // "Received" only happens for hold invoices; our funding invoices include a
  // preimage so they settle automatically and become "Paid".
  return status === "Paid" || status === "Received";
}

/** Marks a pending funding payment as succeeded and the campaign as funded. */
async function applyFundingPaid(paymentId: string, campaignId: string, fiberStatus: string): Promise<void> {
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Campaign" WHERE id = ${campaignId} FOR UPDATE`;
    const now = new Date();
    const updatedPayment = await tx.payment.updateMany({
      where: { id: paymentId, status: "PENDING" },
      data: { status: "SUCCEEDED", fiberStatus, completedAt: now },
    });
    if (updatedPayment.count === 0) return; // already processed
    await tx.campaign.updateMany({
      where: { id: campaignId, status: "AWAITING_FUNDING" },
      data: { status: "FUNDED", fundedAt: now },
    });
  });
}

async function applyFundingExpired(paymentId: string, fiberStatus: string, error?: string): Promise<void> {
  await prisma.payment.updateMany({
    where: { id: paymentId, status: "PENDING" },
    data: { status: "EXPIRED", fiberStatus, error: error ?? null },
  });
}

async function latestFundingPayment(campaignId: string): Promise<Payment | null> {
  return prisma.payment.findFirst({
    where: { campaignId, type: "FUNDING_IN" },
    orderBy: { createdAt: "desc" },
  });
}

/**
 * Evaluates a pending funding payment against the Fiber node and persists the result.
 * Returns the observed Fiber invoice status ("Paid" | "Open" | "Expired" | ...).
 */
async function evaluateFundingPayment(
  payment: Payment,
  campaign: Campaign,
  fiber: FiberAdapter,
): Promise<{ payment: Payment; funded: boolean }> {
  let status: string;
  try {
    const res = await fiber.getInvoiceStatus(payment.paymentHash);
    status = res.status;
  } catch (e) {
    if (e instanceof FiberNotFoundError) {
      await applyFundingExpired(payment.id, "NotFound", "Invoice was not found on the Fiber node");
      const updated = await prisma.payment.findUniqueOrThrow({ where: { id: payment.id } });
      return { payment: updated, funded: false };
    }
    throw new AppError(
      "FIBER_UNAVAILABLE",
      "The Fiber node is unreachable right now, so funding could not be verified. Please try again.",
      503,
      { cause: getFiberErrorMessage(e) },
    );
  }

  if (isPaidInvoiceStatus(status)) {
    await applyFundingPaid(payment.id, campaign.id, status);
    const updated = await prisma.payment.findUniqueOrThrow({ where: { id: payment.id } });
    return { payment: updated, funded: true };
  }

  if (status === "Expired" || status === "Cancelled") {
    await applyFundingExpired(payment.id, status, `Invoice ${status.toLowerCase()} before payment`);
    const updated = await prisma.payment.findUniqueOrThrow({ where: { id: payment.id } });
    return { payment: updated, funded: false };
  }

  // Still Open: persist the last observed node status.
  const updated = await prisma.payment.update({
    where: { id: payment.id },
    data: { fiberStatus: status },
  });
  return { payment: updated, funded: false };
}

/**
 * Returns a usable Fiber funding invoice for the campaign, creating one if needed.
 * Idempotent: repeated calls reuse the current open invoice.
 */
export async function ensureFundingInvoice(
  campaignId: string,
  creatorAddress: string,
  deps?: FundingDeps,
): Promise<{ funded: boolean; payment: FundingPaymentView | null; campaignStatus: Campaign["status"] }> {
  const fiber = fiberAdapter(deps);
  const now = clock(deps);

  const campaign = await prisma.campaign.findUnique({ where: { id: campaignId } });
  if (!campaign) throw new AppError("NOT_FOUND", "Campaign not found", 404);
  if (campaign.creatorAddress !== creatorAddress) {
    throw new AppError("FORBIDDEN", "You do not have access to this campaign", 403);
  }
  if (campaign.status === "FUNDED") {
    return { funded: true, payment: await latestFundingPayment(campaignId).then((p) => (p ? toFundingPaymentView(p) : null)), campaignStatus: "FUNDED" };
  }
  const msLeft = campaign.expiresAt.getTime() - now.getTime();
  if (msLeft <= 0) {
    throw new AppError("CAMPAIGN_EXPIRED", "This campaign has expired.", 409);
  }
  if (msLeft < LIMITS.fundingInvoiceMinSeconds * 1000) {
    throw new AppError("CAMPAIGN_EXPIRED", "This campaign expires too soon to fund. Create a new campaign.", 409);
  }

  // Reconcile existing pending invoices against the Fiber node before deciding
  // whether one can be reused (a payment may have landed or the invoice may have expired).
  const pending = await prisma.payment.findMany({
    where: { campaignId, type: "FUNDING_IN", status: "PENDING" },
    orderBy: { createdAt: "desc" },
  });
  let reusable: Payment | null = null;
  for (const p of pending) {
    const result = await evaluateFundingPayment(p, campaign, fiber);
    if (result.funded) {
      return { funded: true, payment: toFundingPaymentView(result.payment), campaignStatus: "FUNDED" };
    }
    if (
      !reusable &&
      result.payment.status === "PENDING" &&
      result.payment.expiresAt != null &&
      result.payment.expiresAt.getTime() > now.getTime() + 15_000
    ) {
      reusable = result.payment;
    }
  }
  if (reusable) {
    return { funded: false, payment: toFundingPaymentView(reusable), campaignStatus: campaign.status };
  }

  const expirySeconds = Math.max(
    LIMITS.fundingInvoiceMinSeconds,
    Math.min(LIMITS.fundingInvoiceMaxSeconds, Math.floor(msLeft / 1000)),
  );
  const description = `DropLink campaign: ${campaign.title}`.slice(0, 120);

  let invoice: { invoiceAddress: string; paymentHash: string; expiresAtMs: number };
  try {
    invoice = await fiber.createInvoice({
      amount: campaign.totalFunding,
      description,
      expirySeconds,
    });
  } catch (e) {
    throw new AppError(
      "FIBER_UNAVAILABLE",
      "Could not create a funding invoice on the Fiber node. Please try again.",
      503,
      { cause: getFiberErrorMessage(e) },
    );
  }

  // Persist under a campaign row lock so concurrent requests cannot create duplicate active invoices.
  const payment = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Campaign" WHERE id = ${campaignId} FOR UPDATE`;
    const fresh = await tx.campaign.findUniqueOrThrow({ where: { id: campaignId } });
    if (fresh.status === "FUNDED") {
      return tx.payment.findFirst({ where: { campaignId, type: "FUNDING_IN", status: "SUCCEEDED" } });
    }
    const existing = await tx.payment.findFirst({
      where: {
        campaignId,
        type: "FUNDING_IN",
        status: "PENDING",
        expiresAt: { gt: new Date(now.getTime() + 15_000) },
      },
      orderBy: { createdAt: "desc" },
    });
    if (existing) return existing;

    const count = await tx.payment.count({ where: { campaignId, type: "FUNDING_IN" } });
    return tx.payment.create({
      data: {
        type: "FUNDING_IN",
        status: "PENDING",
        amount: fresh.totalFunding,
        asset: "CKB",
        campaignId,
        paymentHash: invoice.paymentHash,
        invoiceAddress: invoice.invoiceAddress,
        counterpartyAddress: fresh.creatorAddress,
        idempotencyKey: `funding:${campaignId}:${count + 1}`,
        fiberStatus: "Open",
        expiresAt: new Date(invoice.expiresAtMs),
      },
    });
  });

  if (!payment) throw new AppError("INTERNAL_ERROR", "Could not persist the funding invoice", 500);
  const refreshed = await prisma.campaign.findUniqueOrThrow({ where: { id: campaignId } });
  return {
    funded: refreshed.status === "FUNDED",
    payment: toFundingPaymentView(payment),
    campaignStatus: refreshed.status,
  };
}

/**
 * Checks all pending funding invoices against the Fiber node and marks the
 * campaign as funded only when the node reports the invoice as paid.
 */
export async function verifyCampaignFunding(
  campaignId: string,
  creatorAddress: string,
  deps?: FundingDeps,
): Promise<{ funded: boolean; campaignStatus: Campaign["status"]; payment: FundingPaymentView | null }> {
  const fiber = fiberAdapter(deps);

  const campaign = await prisma.campaign.findUnique({ where: { id: campaignId } });
  if (!campaign) throw new AppError("NOT_FOUND", "Campaign not found", 404);
  if (campaign.creatorAddress !== creatorAddress) {
    throw new AppError("FORBIDDEN", "You do not have access to this campaign", 403);
  }

  const pending = await prisma.payment.findMany({
    where: { campaignId, type: "FUNDING_IN", status: "PENDING" },
    orderBy: { createdAt: "desc" },
  });

  let fundedPayment: Payment | null = null;
  for (const p of pending) {
    const result = await evaluateFundingPayment(p, campaign, fiber);
    if (result.funded) {
      fundedPayment = result.payment;
      break;
    }
  }

  const refreshed = await prisma.campaign.findUniqueOrThrow({ where: { id: campaignId } });
  const latest = fundedPayment ?? (await latestFundingPayment(campaignId));
  return {
    funded: refreshed.status === "FUNDED",
    campaignStatus: refreshed.status,
    payment: latest ? toFundingPaymentView(latest) : null,
  };
}
