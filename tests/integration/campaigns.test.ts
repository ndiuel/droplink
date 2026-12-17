import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { AppError } from "@/lib/errors";
import {
  createCampaign,
  getCreatorCampaignDetail,
  getCreatorSummary,
  getPublicCampaign,
  listCreatorCampaigns,
  listCreatorPayments,
  requireOwnedCampaign,
} from "@/lib/campaigns/service";
import { ensureFundingInvoice, verifyCampaignFunding } from "@/lib/funding";
import { MockFiberAdapter, addressForKey, ckb, resetDb, seedCampaign } from "../helpers";

const FUTURE = () => new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

async function expectAppError(promise: Promise<unknown>, code: string): Promise<AppError> {
  try {
    await promise;
  } catch (e) {
    expect(e).toBeInstanceOf(AppError);
    expect((e as AppError).code).toBe(code);
    return e as AppError;
  }
  throw new Error(`Expected AppError(${code}) but resolved`);
}

describe("campaign management & funding", () => {
  let creator: string;
  let other: string;

  beforeEach(async () => {
    await resetDb();
    creator = await addressForKey(1);
    other = await addressForKey(2);
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("creates a campaign in AWAITING_FUNDING with server-computed total funding", async () => {
    const view = await createCampaign(creator, {
      title: "Launch Drop",
      description: "Rewards for the first supporters of our launch.",
      rewardCkb: "12.5",
      maxClaimants: 8,
      expiresAt: FUTURE(),
      requirements: [],
    });
    expect(view.status).toBe("AWAITING_FUNDING");
    expect(view.displayStatus).toBe("AWAITING_FUNDING");
    expect(view.rewardPerClaimant).toBe(ckb(12.5).toString());
    expect(view.totalFunding).toBe((ckb(12.5) * 8n).toString());
    expect(view.claimable).toBe(false);
    expect(view.counts.remainingSlots).toBe(8);
    expect(view.shareUrl).toBe(`http://localhost:3000/c/${view.slug}`);
    expect(view.creatorAddress).toBe(creator);
  });

  it("lists only the creator's campaigns and computes the dashboard summary", async () => {
    const a = await createCampaign(creator, {
      title: "Drop A",
      description: "First campaign for the creator.",
      rewardCkb: "2",
      maxClaimants: 2,
      expiresAt: FUTURE(),
      requirements: [],
    });
    const b = await createCampaign(creator, {
      title: "Drop B",
      description: "Second campaign for the creator.",
      rewardCkb: "1",
      maxClaimants: 1,
      expiresAt: FUTURE(),
      requirements: [],
    });
    await createCampaign(other, {
      title: "Other Drop",
      description: "Belongs to someone else entirely.",
      rewardCkb: "5",
      maxClaimants: 5,
      expiresAt: FUTURE(),
      requirements: [],
    });
    // Mark A funded and completed (1 completed claim), B expired.
    await prisma.campaign.update({ where: { id: a.id }, data: { status: "FUNDED", fundedAt: new Date() } });
    await prisma.campaign.update({ where: { id: b.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    await prisma.claim.create({
      data: {
        campaignId: a.id,
        claimantAddress: await addressForKey(5),
        invoiceAddress: "fibt1inv",
        paymentHash: "0x" + "ab".repeat(32),
        amount: ckb(2),
        status: "COMPLETED",
        completedAt: new Date(),
      },
    });

    const mine = await listCreatorCampaigns(creator);
    expect(mine.map((c) => c.title).sort()).toEqual(["Drop A", "Drop B"]);

    const summary = await getCreatorSummary(creator);
    expect(summary.totalCampaigns).toBe(2);
    expect(summary.activeCampaigns).toBe(1); // Drop A still has 1 open slot
    expect(summary.completedCampaigns).toBe(0);
    expect(summary.expiredCampaigns).toBe(1); // Drop B expired before funding
    expect(summary.totalDistributed).toBe(ckb(2).toString());
  });

  it("forbids reading or modifying another creator's campaign", async () => {
    const campaign = await seedCampaign({ creatorAddress: creator, status: "AWAITING_FUNDING", fundedAt: null });
    await expectAppError(getCreatorCampaignDetail(campaign.id, other), "FORBIDDEN");
    await expectAppError(requireOwnedCampaign(campaign.id, other), "FORBIDDEN");
    await expectAppError(ensureFundingInvoice(campaign.id, other, { fiber: new MockFiberAdapter() }), "FORBIDDEN");
    await expectAppError(verifyCampaignFunding(campaign.id, other, { fiber: new MockFiberAdapter() }), "FORBIDDEN");
  });

  it("returns NOT_FOUND for unknown campaigns", async () => {
    await expectAppError(getCreatorCampaignDetail("missing-id", creator), "NOT_FOUND");
    await expectAppError(getPublicCampaign("missing-slug"), "NOT_FOUND");
    await expectAppError(ensureFundingInvoice("missing-id", creator, { fiber: new MockFiberAdapter() }), "NOT_FOUND");
  });

  describe("funding invoice & verification", () => {
    async function newAwaitingCampaign() {
      const campaign = await seedCampaign({
        creatorAddress: creator,
        status: "AWAITING_FUNDING",
        fundedAt: null,
        rewardPerClaimant: ckb(5),
        maxClaimants: 4,
      });
      return campaign;
    }

    it("creates a single-use Fiber funding invoice for the exact pool and reuses it idempotently", async () => {
      const campaign = await newAwaitingCampaign();
      const fiber = new MockFiberAdapter();
      const first = await ensureFundingInvoice(campaign.id, creator, { fiber });
      expect(first.funded).toBe(false);
      expect(first.payment).not.toBeNull();
      expect(first.payment!.amount).toBe(ckb(20).toString());
      expect(first.payment!.status).toBe("PENDING");
      expect(fiber.createdInvoices).toHaveLength(1);
      expect(fiber.createdInvoices[0].amount).toBe(ckb(20));
      expect(fiber.createdInvoices[0].expirySeconds).toBeGreaterThanOrEqual(60);
      expect(fiber.createdInvoices[0].expirySeconds).toBeLessThanOrEqual(1800);

      const second = await ensureFundingInvoice(campaign.id, creator, { fiber });
      expect(second.payment!.id).toBe(first.payment!.id);
      expect(second.payment!.invoiceAddress).toBe(first.payment!.invoiceAddress);
      expect(fiber.createdInvoices).toHaveLength(1); // no duplicate invoice

      const stored = await prisma.payment.findMany({ where: { campaignId: campaign.id } });
      expect(stored).toHaveLength(1);
      expect(stored[0].idempotencyKey).toBe(`funding:${campaign.id}:1`);
    });

    it("keeps the campaign awaiting funding while the invoice is still Open", async () => {
      const campaign = await newAwaitingCampaign();
      const fiber = new MockFiberAdapter();
      const { payment } = await ensureFundingInvoice(campaign.id, creator, { fiber });
      const result = await verifyCampaignFunding(campaign.id, creator, { fiber });
      expect(result.funded).toBe(false);
      expect(result.campaignStatus).toBe("AWAITING_FUNDING");
      expect(result.payment!.status).toBe("PENDING");
      const fresh = await prisma.campaign.findUniqueOrThrow({ where: { id: campaign.id } });
      expect(fresh.status).toBe("AWAITING_FUNDING");
      expect(fresh.fundedAt).toBeNull();
      expect(payment!.paymentHash).toBe(fiber.createdInvoices[0].paymentHash);
    });

    it("marks the campaign funded only after the Fiber node reports the invoice as Paid", async () => {
      const campaign = await newAwaitingCampaign();
      const fiber = new MockFiberAdapter();
      const { payment } = await ensureFundingInvoice(campaign.id, creator, { fiber });
      fiber.markInvoicePaid(payment!.paymentHash);

      const result = await verifyCampaignFunding(campaign.id, creator, { fiber });
      expect(result.funded).toBe(true);
      expect(result.campaignStatus).toBe("FUNDED");
      expect(result.payment!.status).toBe("SUCCEEDED");

      const fresh = await prisma.campaign.findUniqueOrThrow({ where: { id: campaign.id } });
      expect(fresh.status).toBe("FUNDED");
      expect(fresh.fundedAt).not.toBeNull();

      // Once funded, invoice generation returns the funded state instead of a new invoice.
      const again = await ensureFundingInvoice(campaign.id, creator, { fiber });
      expect(again.funded).toBe(true);
      expect(fiber.createdInvoices).toHaveLength(1);

      // Public view is now claimable.
      const pub = await getPublicCampaign(fresh.slug);
      expect(pub.campaign.displayStatus).toBe("ACTIVE");
      expect(pub.campaign.claimable).toBe(true);
      expect(pub.campaign.amounts.remainingPool).toBe(ckb(20).toString());
    });

    it("does not mark funded when the Fiber node is unreachable", async () => {
      const campaign = await newAwaitingCampaign();
      const fiber = new MockFiberAdapter();
      await ensureFundingInvoice(campaign.id, creator, { fiber });
      fiber.nodeAvailable = false;
      await expectAppError(verifyCampaignFunding(campaign.id, creator, { fiber }), "FIBER_UNAVAILABLE");
      const fresh = await prisma.campaign.findUniqueOrThrow({ where: { id: campaign.id } });
      expect(fresh.status).toBe("AWAITING_FUNDING");
      const pay = await prisma.payment.findFirstOrThrow({ where: { campaignId: campaign.id } });
      expect(pay.status).toBe("PENDING");
    });

    it("replaces an expired funding invoice with a fresh one", async () => {
      const campaign = await newAwaitingCampaign();
      const fiber = new MockFiberAdapter();
      const first = await ensureFundingInvoice(campaign.id, creator, { fiber });
      fiber.invoiceStatus.set(first.payment!.paymentHash, "Expired");

      const second = await ensureFundingInvoice(campaign.id, creator, { fiber });
      expect(second.payment!.status).toBe("PENDING");
      expect(second.payment!.invoiceAddress).not.toBe(first.payment!.invoiceAddress);
      expect(fiber.createdInvoices).toHaveLength(2);
      const old = await prisma.payment.findUniqueOrThrow({ where: { id: first.payment!.id } });
      expect(old.status).toBe("EXPIRED");
    });

    it("rejects funding invoices for expired campaigns", async () => {
      const campaign = await seedCampaign({
        creatorAddress: creator,
        status: "AWAITING_FUNDING",
        fundedAt: null,
        expiresAt: new Date(Date.now() - 60_000),
      });
      const fiber = new MockFiberAdapter();
      await expectAppError(ensureFundingInvoice(campaign.id, creator, { fiber }), "CAMPAIGN_EXPIRED");
      expect(fiber.createdInvoices).toHaveLength(0);
    });

    it("reports FIBER_UNAVAILABLE when the node is down during invoice creation", async () => {
      const campaign = await newAwaitingCampaign();
      const fiber = new MockFiberAdapter();
      fiber.nodeAvailable = false;
      await expectAppError(ensureFundingInvoice(campaign.id, creator, { fiber }), "FIBER_UNAVAILABLE");
      expect(await prisma.payment.count({ where: { campaignId: campaign.id } })).toBe(0);
    });
  });

  it("returns payment records for the transaction history in reverse chronological order", async () => {
    const campaign = await seedCampaign({ creatorAddress: creator, status: "FUNDED" });
    await prisma.payment.create({
      data: {
        type: "FUNDING_IN",
        status: "SUCCEEDED",
        amount: ckb(6),
        campaignId: campaign.id,
        paymentHash: "0x" + "11".repeat(32),
        invoiceAddress: "fibt1funding",
        counterpartyAddress: creator,
        idempotencyKey: `funding:${campaign.id}:1`,
        completedAt: new Date(Date.now() - 5000),
      },
    });
    await prisma.payment.create({
      data: {
        type: "REWARD_OUT",
        status: "SUCCEEDED",
        amount: ckb(2),
        campaignId: campaign.id,
        paymentHash: "0x" + "22".repeat(32),
        invoiceAddress: "fibt1reward",
        counterpartyAddress: await addressForKey(9),
        idempotencyKey: `reward:seed-${campaign.id}`,
        completedAt: new Date(),
      },
    });
    await seedCampaign({ creatorAddress: other, status: "FUNDED" }); // other creator's data must not leak
    const payments = await listCreatorPayments(creator);
    expect(payments).toHaveLength(2);
    expect(payments[0].type).toBe("REWARD_OUT");
    expect(payments[0].campaignTitle).toBe(campaign.title);
    expect(payments[1].type).toBe("FUNDING_IN");
  });
});
