import { randomBytes } from "node:crypto";
import type { Campaign, Claim, Payment } from "@prisma/client";
import { AppError, isPrismaUniqueError } from "../errors";
import { getAppUrl } from "../config";
import { prisma } from "../prisma";
import { fromRequirementRows } from "../eligibility/engine";
import type { StoredRequirement } from "../eligibility/config";
import {
  validateCampaignInput,
  type CreateCampaignRequest,
  type CampaignInput,
  type CampaignValidationDeps,
} from "./validation";

export type DisplayCampaignStatus = "AWAITING_FUNDING" | "ACTIVE" | "COMPLETED" | "EXPIRED";

export type FundingPaymentView = {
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

export type CampaignView = {
  id: string;
  slug: string;
  creatorAddress: string;
  title: string;
  description: string;
  rewardPerClaimant: string;
  maxClaimants: number;
  totalFunding: string;
  expiresAt: string;
  createdAt: string;
  status: "AWAITING_FUNDING" | "FUNDED";
  displayStatus: DisplayCampaignStatus;
  fundedAt: string | null;
  /** All requirements must pass (AND). Empty array = anyone can claim. */
  requirements: StoredRequirement[];
  isExpired: boolean;
  claimable: boolean;
  counts: {
    completed: number;
    pending: number;
    failed: number;
    active: number;
    remainingSlots: number;
  };
  amounts: {
    distributed: string;
    reserved: string;
    remainingPool: string;
  };
  shareUrl: string;
  latestFundingPayment?: FundingPaymentView | null;
};

export type ClaimView = {
  id: string;
  campaignId: string;
  campaignSlug: string;
  campaignTitle: string;
  claimantAddress: string;
  invoiceAddress: string;
  paymentHash: string;
  amount: string;
  status: "RESERVED" | "PAYMENT_PENDING" | "COMPLETED" | "FAILED";
  failureReason: string | null;
  completedAt: string | null;
  createdAt: string;
  payment?: {
    id: string;
    status: "PENDING" | "SUCCEEDED" | "FAILED" | "EXPIRED";
    fiberStatus: string | null;
    fee: string | null;
    error: string | null;
    paymentHash: string;
    createdAt: string;
    completedAt: string | null;
  } | null;
};

export type PaymentView = {
  id: string;
  type: "FUNDING_IN" | "REWARD_OUT";
  status: "PENDING" | "SUCCEEDED" | "FAILED" | "EXPIRED";
  amount: string;
  asset: string;
  campaignId: string;
  campaignTitle: string;
  campaignSlug: string;
  claimId: string | null;
  paymentHash: string;
  invoiceAddress: string;
  counterpartyAddress: string | null;
  fiberStatus: string | null;
  error: string | null;
  fee: string | null;
  completedAt: string | null;
  createdAt: string;
};

const ACTIVE_CLAIM_STATUSES = ["RESERVED", "PAYMENT_PENDING", "COMPLETED"] as const;

function sumAmounts(claims: Pick<Claim, "amount" | "status">[]): { distributed: bigint; reserved: bigint } {
  let distributed = 0n;
  let reserved = 0n;
  for (const c of claims) {
    if (c.status === "COMPLETED") distributed += c.amount;
    else if (c.status === "RESERVED" || c.status === "PAYMENT_PENDING") reserved += c.amount;
  }
  return { distributed, reserved };
}

export function toFundingPaymentView(p: Payment): FundingPaymentView {
  return {
    id: p.id,
    status: p.status,
    fiberStatus: p.fiberStatus,
    amount: p.amount.toString(),
    invoiceAddress: p.invoiceAddress,
    paymentHash: p.paymentHash,
    expiresAt: p.expiresAt ? p.expiresAt.toISOString() : null,
    createdAt: p.createdAt.toISOString(),
    completedAt: p.completedAt ? p.completedAt.toISOString() : null,
  };
}

export function toPaymentView(p: Payment & { campaign?: Pick<Campaign, "title" | "slug"> | null }): PaymentView {
  return {
    id: p.id,
    type: p.type,
    status: p.status,
    amount: p.amount.toString(),
    asset: p.asset,
    campaignId: p.campaignId,
    campaignTitle: p.campaign?.title ?? "",
    campaignSlug: p.campaign?.slug ?? "",
    claimId: p.claimId,
    paymentHash: p.paymentHash,
    invoiceAddress: p.invoiceAddress,
    counterpartyAddress: p.counterpartyAddress,
    fiberStatus: p.fiberStatus,
    error: p.error,
    fee: p.fee != null ? p.fee.toString() : null,
    completedAt: p.completedAt ? p.completedAt.toISOString() : null,
    createdAt: p.createdAt.toISOString(),
  };
}

export function toClaimView(claim: Claim & { campaign?: Pick<Campaign, "slug" | "title"> | null; payment?: Payment | null }): ClaimView {
  return {
    id: claim.id,
    campaignId: claim.campaignId,
    campaignSlug: claim.campaign?.slug ?? "",
    campaignTitle: claim.campaign?.title ?? "",
    claimantAddress: claim.claimantAddress,
    invoiceAddress: claim.invoiceAddress,
    paymentHash: claim.paymentHash,
    amount: claim.amount.toString(),
    status: claim.status,
    failureReason: claim.failureReason,
    completedAt: claim.completedAt ? claim.completedAt.toISOString() : null,
    createdAt: claim.createdAt.toISOString(),
    payment: claim.payment
      ? {
          id: claim.payment.id,
          status: claim.payment.status,
          fiberStatus: claim.payment.fiberStatus,
          fee: claim.payment.fee != null ? claim.payment.fee.toString() : null,
          error: claim.payment.error,
          paymentHash: claim.payment.paymentHash,
          createdAt: claim.payment.createdAt.toISOString(),
          completedAt: claim.payment.completedAt ? claim.payment.completedAt.toISOString() : null,
        }
      : null,
  };
}

export function toCampaignView(
  campaign: Campaign,
  claims: Pick<Claim, "amount" | "status">[],
  requirements: StoredRequirement[],
  options?: { latestFundingPayment?: Payment | null; now?: Date; includeFunding?: boolean },
): CampaignView {
  const now = options?.now ?? new Date();
  const completed = claims.filter((c) => c.status === "COMPLETED").length;
  const pending = claims.filter((c) => c.status === "RESERVED" || c.status === "PAYMENT_PENDING").length;
  const failed = claims.filter((c) => c.status === "FAILED").length;
  const active = completed + pending;
  const remainingSlots = Math.max(0, campaign.maxClaimants - active);
  const { distributed, reserved } = sumAmounts(claims);
  const remainingPool = campaign.totalFunding - distributed - reserved;
  const isExpired = campaign.expiresAt.getTime() <= now.getTime();

  let displayStatus: DisplayCampaignStatus;
  if (campaign.status === "AWAITING_FUNDING") {
    displayStatus = isExpired ? "EXPIRED" : "AWAITING_FUNDING";
  } else if (completed >= campaign.maxClaimants) {
    displayStatus = "COMPLETED";
  } else if (isExpired) {
    displayStatus = "EXPIRED";
  } else {
    displayStatus = "ACTIVE";
  }
  const claimable =
    campaign.status === "FUNDED" &&
    displayStatus === "ACTIVE" &&
    remainingSlots > 0 &&
    remainingPool >= campaign.rewardPerClaimant;

  const view: CampaignView = {
    id: campaign.id,
    slug: campaign.slug,
    creatorAddress: campaign.creatorAddress,
    title: campaign.title,
    description: campaign.description,
    rewardPerClaimant: campaign.rewardPerClaimant.toString(),
    maxClaimants: campaign.maxClaimants,
    totalFunding: campaign.totalFunding.toString(),
    expiresAt: campaign.expiresAt.toISOString(),
    createdAt: campaign.createdAt.toISOString(),
    status: campaign.status,
    displayStatus,
    fundedAt: campaign.fundedAt ? campaign.fundedAt.toISOString() : null,
    requirements,
    isExpired,
    claimable,
    counts: {
      completed,
      pending,
      failed,
      active,
      remainingSlots,
    },
    amounts: {
      distributed: distributed.toString(),
      reserved: reserved.toString(),
      remainingPool: (remainingPool > 0n ? remainingPool : 0n).toString(),
    },
    shareUrl: `${getAppUrl()}/c/${campaign.slug}`,
  };
  if (options?.includeFunding) {
    view.latestFundingPayment = options.latestFundingPayment ? toFundingPaymentView(options.latestFundingPayment) : null;
  }
  return view;
}

function generateSlug(): string {
  return randomBytes(7).toString("base64url").replace(/[-_]/g, "x");
}

export async function createCampaign(
  creatorAddress: string,
  req: CreateCampaignRequest,
  deps?: CampaignValidationDeps,
): Promise<CampaignView> {
  const input: CampaignInput = await validateCampaignInput(req, new Date(), deps);
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const campaign = await prisma.$transaction(async (tx) => {
        const created = await tx.campaign.create({
          data: {
            slug: generateSlug(),
            creatorAddress,
            title: input.title,
            description: input.description,
            rewardPerClaimant: input.rewardPerClaimant,
            maxClaimants: input.maxClaimants,
            totalFunding: input.totalFunding,
            expiresAt: input.expiresAt,
            status: "AWAITING_FUNDING",
          },
        });
        for (const requirement of input.requirements) {
          await tx.campaignRequirement.create({
            data: {
              campaignId: created.id,
              type: requirement.type,
              config: requirement.config,
            },
          });
        }
        if (input.allowlistHashes.length > 0) {
          await tx.campaignAllowlistEntry.createMany({
            data: input.allowlistHashes.map((addressHash) => ({ campaignId: created.id, addressHash })),
          });
        }
        return created;
      });
      return toCampaignView(campaign, [], input.requirements, { includeFunding: true, latestFundingPayment: null });
    } catch (e) {
      if (isPrismaUniqueError(e) && attempt < 4) continue;
      throw e;
    }
  }
  throw new AppError("INTERNAL_ERROR", "Could not create campaign", 500);
}

export async function listCreatorCampaigns(creatorAddress: string): Promise<CampaignView[]> {
  const campaigns = await prisma.campaign.findMany({
    where: { creatorAddress },
    include: {
      claims: { select: { amount: true, status: true } },
      requirements: { orderBy: { createdAt: "asc" } },
    },
    orderBy: { createdAt: "desc" },
  });
  return campaigns.map((c) => toCampaignView(c, c.claims, fromRequirementRows(c.requirements)));
}

export async function getCreatorSummary(creatorAddress: string): Promise<{
  totalCampaigns: number;
  activeCampaigns: number;
  completedCampaigns: number;
  totalDistributed: string;
  awaitingFunding: number;
  expiredCampaigns: number;
}> {
  const campaigns = await prisma.campaign.findMany({
    where: { creatorAddress },
    include: {
      claims: { select: { amount: true, status: true } },
      requirements: { orderBy: { createdAt: "asc" } },
    },
  });
  let active = 0;
  let completed = 0;
  let awaiting = 0;
  let expired = 0;
  let distributed = 0n;
  for (const c of campaigns) {
    const view = toCampaignView(c, c.claims, fromRequirementRows(c.requirements));
    if (view.displayStatus === "ACTIVE") active++;
    else if (view.displayStatus === "COMPLETED") completed++;
    else if (view.displayStatus === "EXPIRED") expired++;
    else awaiting++;
    distributed += BigInt(view.amounts.distributed);
  }
  return {
    totalCampaigns: campaigns.length,
    activeCampaigns: active,
    completedCampaigns: completed,
    totalDistributed: distributed.toString(),
    awaitingFunding: awaiting,
    expiredCampaigns: expired,
  };
}

export async function getCreatorCampaignDetail(id: string, creatorAddress: string): Promise<{
  campaign: CampaignView;
  claims: ClaimView[];
  payments: PaymentView[];
}> {
  const campaign = await prisma.campaign.findUnique({
    where: { id },
    include: {
      claims: {
        orderBy: { createdAt: "desc" },
        include: { payment: true, campaign: { select: { slug: true, title: true } } },
      },
      payments: { orderBy: { createdAt: "desc" } },
      requirements: { orderBy: { createdAt: "asc" } },
    },
  });
  if (!campaign) throw new AppError("NOT_FOUND", "Campaign not found", 404);
  if (campaign.creatorAddress !== creatorAddress) {
    throw new AppError("FORBIDDEN", "You do not have access to this campaign", 403);
  }
  const fundingPayments = campaign.payments.filter((p) => p.type === "FUNDING_IN");
  const latestFunding = fundingPayments[0] ?? null;
  const view = toCampaignView(campaign, campaign.claims, fromRequirementRows(campaign.requirements), {
    latestFundingPayment: latestFunding,
    includeFunding: true,
  });
  return {
    campaign: view,
    claims: campaign.claims.map((c) => toClaimView(c)),
    payments: campaign.payments.map((p) => toPaymentView({ ...p, campaign: { title: campaign.title, slug: campaign.slug } })),
  };
}

export async function getPublicCampaign(slug: string): Promise<{
  campaign: CampaignView;
  alreadyClaimed?: { status: ClaimView["status"]; claimId: string; amount: string } | null;
}> {
  const campaign = await prisma.campaign.findUnique({
    where: { slug },
    include: {
      claims: { select: { amount: true, status: true } },
      requirements: { orderBy: { createdAt: "asc" } },
    },
  });
  if (!campaign) throw new AppError("NOT_FOUND", "Campaign not found", 404);
  return { campaign: toCampaignView(campaign, campaign.claims, fromRequirementRows(campaign.requirements)) };
}

export async function listCreatorPayments(creatorAddress: string): Promise<PaymentView[]> {
  const payments = await prisma.payment.findMany({
    where: { campaign: { creatorAddress } },
    include: { campaign: { select: { title: true, slug: true } } },
    orderBy: { createdAt: "desc" },
    take: 500,
  });
  return payments.map((p) => toPaymentView({ ...p, campaign: p.campaign }));
}

export async function requireOwnedCampaign(campaignId: string, creatorAddress: string): Promise<Campaign> {
  const campaign = await prisma.campaign.findUnique({ where: { id: campaignId } });
  if (!campaign) throw new AppError("NOT_FOUND", "Campaign not found", 404);
  if (campaign.creatorAddress !== creatorAddress) {
    throw new AppError("FORBIDDEN", "You do not have access to this campaign", 403);
  }
  return campaign;
}

export { ACTIVE_CLAIM_STATUSES };
