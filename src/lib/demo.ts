import { AppError } from "./errors";
import { SHANNONS_PER_CKB, getFiberDemoRpcUrl, isDemoModeEnabled } from "./config";
import { getDemoFiberAdapter, getFiberErrorMessage } from "./fiber/adapter";
import { ensureFundingInvoice, verifyCampaignFunding } from "./funding";
import { formatCkb } from "./money";
import { prisma } from "./prisma";

/** Maximum CKB amount the shared demo wallet will fund or pay per operation. */
export const DEMO_MAX_SHANNONS = 100n * SHANNONS_PER_CKB;
/** Demo claimant invoices are short-lived so unused ones expire. */
export const DEMO_INVOICE_EXPIRY_SECONDS = 15 * 60;

const ACTIVE_CLAIM_STATUSES = ["RESERVED", "PAYMENT_PENDING", "COMPLETED"] as const;

function requireDemoEnabled(): void {
  if (!isDemoModeEnabled() || !getFiberDemoRpcUrl()) {
    throw new AppError("DEMO_DISABLED", "Try-it-live demo mode is not enabled on this deployment.", 404);
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Creates a real Fiber invoice on the pre-funded demo wallet node for the exact
 * reward of a funded campaign. The invoice is then submitted through the normal
 * claim flow, where DropLink's main node validates it and sends a real testnet
 * Fiber payment.
 */
export async function createDemoClaimInvoice(params: {
  slug: string;
  claimantAddress: string;
}): Promise<{ invoiceAddress: string; paymentHash: string; expiresAtMs: number; amount: string }> {
  requireDemoEnabled();

  const campaign = await prisma.campaign.findUnique({
    where: { slug: params.slug },
    select: { id: true, title: true, status: true, expiresAt: true, rewardPerClaimant: true },
  });
  if (!campaign) throw new AppError("NOT_FOUND", "Campaign not found", 404);
  if (campaign.status !== "FUNDED") {
    throw new AppError("CAMPAIGN_NOT_FUNDED", "This campaign is not funded yet, so claims are not open.", 409);
  }
  if (campaign.expiresAt.getTime() <= Date.now()) {
    throw new AppError("CAMPAIGN_EXPIRED", "This campaign has expired.", 409);
  }
  if (campaign.rewardPerClaimant > DEMO_MAX_SHANNONS) {
    throw new AppError(
      "DEMO_LIMIT",
      `The demo wallet can pay rewards up to ${formatCkb(DEMO_MAX_SHANNONS)}. Use your own Fiber wallet for larger rewards.`,
      400,
    );
  }

  const existing = await prisma.claim.findFirst({
    where: {
      campaignId: campaign.id,
      claimantAddress: params.claimantAddress,
      status: { in: [...ACTIVE_CLAIM_STATUSES] },
    },
    select: { id: true, status: true },
  });
  if (existing) {
    throw new AppError("ALREADY_CLAIMED", "You already have a claim for this drop.", 409, {
      claimId: existing.id,
      status: existing.status,
    });
  }

  let invoice: { invoiceAddress: string; paymentHash: string; expiresAtMs: number };
  try {
    invoice = await getDemoFiberAdapter().createInvoice({
      amount: campaign.rewardPerClaimant,
      description: `DropLink demo invoice: ${campaign.title}`.slice(0, 120),
      expirySeconds: DEMO_INVOICE_EXPIRY_SECONDS,
    });
  } catch (e) {
    throw new AppError(
      "DEMO_UNAVAILABLE",
      "The demo wallet node is unavailable right now. Create an invoice with your own Fiber wallet instead.",
      503,
      { cause: getFiberErrorMessage(e) },
    );
  }

  return {
    invoiceAddress: invoice.invoiceAddress,
    paymentHash: invoice.paymentHash,
    expiresAtMs: invoice.expiresAtMs,
    amount: campaign.rewardPerClaimant.toString(),
  };
}

/**
 * Pays a campaign's own open funding invoice from the shared demo wallet node,
 * then verifies the funding payment on DropLink's main node through the normal
 * funding status path. Only the campaign creator can trigger this, and the
 * amount is always the campaign's stored totalFunding (never client-supplied).
 */
export async function payCampaignFundingWithDemoWallet(params: {
  campaignId: string;
  creatorAddress: string;
}): Promise<{
  funded: boolean;
  campaignStatus: "AWAITING_FUNDING" | "FUNDED";
  payment: Awaited<ReturnType<typeof verifyCampaignFunding>>["payment"];
  demoPaymentHash: string | null;
}> {
  requireDemoEnabled();

  const campaign = await prisma.campaign.findUnique({ where: { id: params.campaignId } });
  if (!campaign) throw new AppError("NOT_FOUND", "Campaign not found", 404);
  if (campaign.creatorAddress !== params.creatorAddress) {
    throw new AppError("FORBIDDEN", "You do not have access to this campaign", 403);
  }

  if (campaign.status === "FUNDED") {
    const verified = await verifyCampaignFunding(campaign.id, params.creatorAddress);
    return { ...verified, demoPaymentHash: null };
  }
  if (campaign.totalFunding > DEMO_MAX_SHANNONS) {
    throw new AppError(
      "DEMO_LIMIT",
      `The demo wallet can fund pools up to ${formatCkb(DEMO_MAX_SHANNONS)}. Use your own Fiber wallet for larger campaigns.`,
      400,
    );
  }
  if (campaign.expiresAt.getTime() <= Date.now()) {
    throw new AppError("CAMPAIGN_EXPIRED", "This campaign has expired.", 409);
  }

  const ensured = await ensureFundingInvoice(campaign.id, params.creatorAddress);
  if (ensured.funded) {
    return { ...ensured, demoPaymentHash: null };
  }
  const payment = ensured.payment;
  if (!payment || payment.status !== "PENDING") {
    throw new AppError("INTERNAL_ERROR", "Could not get an open funding invoice. Refresh the page and try again.", 500);
  }
  if (payment.expiresAt && new Date(payment.expiresAt).getTime() <= Date.now() + 1000) {
    throw new AppError("INVOICE_EXPIRED", "The funding invoice expired. Get a new invoice and try again.", 409);
  }

  const demo = getDemoFiberAdapter();
  const expectedAmount = BigInt(payment.amount);
  let demoPaymentHash: string | null = null;
  let paymentError: unknown = null;

  try {
    // Validate the invoice on the demo node before sending (correct amount/asset/not expired).
    const parsed = await demo.parseInvoice(payment.invoiceAddress);
    if (parsed.amount === null || parsed.amount !== expectedAmount) {
      throw new Error("Funding invoice amount does not match the campaign pool");
    }
    const submitted = await demo.sendPayment(payment.invoiceAddress);
    demoPaymentHash = submitted.paymentHash;
    if (submitted.status === "Failed") {
      throw new Error(submitted.failedError ?? "Demo wallet payment failed");
    }
    if (submitted.status !== "Success") {
      for (let i = 0; i < 25; i++) {
        const state = await demo.getPayment(submitted.paymentHash);
        if (state.status === "Success") break;
        if (state.status === "Failed") throw new Error(state.failedError ?? "Demo wallet payment failed");
        await sleep(700);
      }
    }
  } catch (e) {
    paymentError = e;
  }

  // Confirm the payment from DropLink's main node (the source of truth for funding).
  for (let i = 0; i < 25; i++) {
    const verified = await verifyCampaignFunding(campaign.id, params.creatorAddress);
    if (verified.funded) return { ...verified, demoPaymentHash };
    if (paymentError) break;
    await sleep(800);
  }

  if (paymentError) {
    // Re-check once: a duplicate click could hit an invoice already paid by the first request.
    const verified = await verifyCampaignFunding(campaign.id, params.creatorAddress);
    if (verified.funded) return { ...verified, demoPaymentHash };
    throw new AppError(
      "DEMO_PAYMENT_FAILED",
      `The demo wallet could not pay the funding invoice: ${getFiberErrorMessage(paymentError)}`,
      502,
    );
  }

  const latest = await verifyCampaignFunding(campaign.id, params.creatorAddress);
  return { ...latest, demoPaymentHash };
}
