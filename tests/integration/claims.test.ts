import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { AppError } from "@/lib/errors";
import { getPublicCampaign } from "@/lib/campaigns/service";
import { parseCkbAddress } from "@/lib/ckb/client";
import {
  getClaimForClaimant,
  getClaimantCampaignClaim,
  reconcileClaim,
  submitClaim,
  type ClaimDeps,
} from "@/lib/claims";
import type { StoredRequirement } from "@/lib/eligibility/config";
import {
  CWBTC_SCRIPT,
  MockCkbAdapters,
  MockFiberAdapter,
  MockSocialService,
  addressForKey,
  ckb,
  resetDb,
  seedCampaign,
  udtRequirement,
  type SeedCampaignInput,
} from "../helpers";

async function expectAppError(promise: Promise<unknown>, code: string): Promise<AppError> {
  try {
    await promise;
  } catch (e) {
    expect(e).toBeInstanceOf(AppError);
    const err = e as AppError;
    expect(err.code).toBe(code);
    return err;
  }
  throw new Error(`Expected AppError(${code}) but resolved`);
}

const FAST = { pollIntervalMs: 5, pollTimeoutMs: 40, graceMs: 0 } as const;
const TEST_SCRIPT = { codeHash: "0x" + "ab".repeat(32), hashType: "type" as const, args: "0x" + "cd".repeat(20) };
const NFT_SCRIPT = { codeHash: "0x" + "ef".repeat(32), hashType: "data1" as const, args: "0x1234" };
const CLUSTER_ID = "0x" + "77".repeat(32);

describe("claim management & payment execution", () => {
  const claimants: string[] = [];
  let creator: string;
  let fiber: MockFiberAdapter;
  let ckbAdapters: MockCkbAdapters;
  let social: MockSocialService;

  beforeAll(async () => {
    for (let i = 1; i <= 12; i++) claimants.push(await addressForKey(i));
    creator = await addressForKey(100);
  });

  beforeEach(async () => {
    await resetDb();
    fiber = new MockFiberAdapter();
    ckbAdapters = new MockCkbAdapters();
    social = new MockSocialService();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  function deps(overrides: Partial<ClaimDeps> = {}): ClaimDeps {
    return { fiber, ckb: ckbAdapters, social, ...FAST, ...overrides };
  }

  async function fundedCampaign(overrides: Partial<SeedCampaignInput> = {}) {
    return seedCampaign({
      creatorAddress: creator,
      rewardPerClaimant: ckb(2),
      maxClaimants: 3,
      status: "FUNDED",
      ...overrides,
    });
  }

  function invoice(amount: bigint, opts?: Partial<Parameters<MockFiberAdapter["makeInvoice"]>[0]>) {
    return fiber.makeInvoice({ amount, ...opts });
  }

  async function claimAs(index: number, slug: string, inv: { invoiceAddress: string }) {
    return submitClaim({ slug, claimantAddress: claimants[index], invoiceAddress: inv.invoiceAddress }, deps());
  }

  it("completes a successful claim and pays the exact invoice through Fiber exactly once", async () => {
    const campaign = await fundedCampaign();
    const inv = invoice(ckb(2));

    const claim = await submitClaim(
      { slug: campaign.slug, claimantAddress: claimants[0], invoiceAddress: inv.invoiceAddress },
      deps(),
    );

    expect(claim.status).toBe("COMPLETED");
    expect(claim.amount).toBe(ckb(2).toString());
    expect(claim.completedAt).not.toBeNull();
    expect(claim.paymentHash).toBe(inv.paymentHash);
    expect(claim.payment?.status).toBe("SUCCEEDED");
    expect(claim.payment?.fiberStatus).toBe("Success");
    expect(claim.payment?.fee).toBe(fiber.fee.toString());
    expect(fiber.sendCalls).toEqual([inv.invoiceAddress]);

    const pub = await getPublicCampaign(campaign.slug);
    expect(pub.campaign.counts.completed).toBe(1);
    expect(pub.campaign.counts.pending).toBe(0);
    expect(pub.campaign.counts.remainingSlots).toBe(2);
    expect(pub.campaign.amounts.distributed).toBe(ckb(2).toString());
    expect(pub.campaign.amounts.remainingPool).toBe(ckb(4).toString());
  });

  // -------------------------------------------------------------------------
  // Eligibility requirements
  // -------------------------------------------------------------------------

  describe("eligibility requirements", () => {
    it("rejects a claimant who fails UDT token-hold eligibility and writes no claim or payment", async () => {
      const campaign = await fundedCampaign({ requirements: [udtRequirement(100_000_000n)] });
      ckbAdapters.setUdtBalance(claimants[0], CWBTC_SCRIPT, 50_000_000n); // 0.5 cWBTC — not enough
      const inv = invoice(ckb(2));

      const err = await expectAppError(
        submitClaim({ slug: campaign.slug, claimantAddress: claimants[0], invoiceAddress: inv.invoiceAddress }, deps()),
        "NOT_ELIGIBLE",
      );
      expect(err.status).toBe(403);
      const failed = err.details?.failed as { type: string; status: string; reason: string }[];
      expect(failed[0]).toMatchObject({ type: "UDT_HOLD", status: "ineligible" });
      expect(await prisma.claim.count()).toBe(0);
      expect(await prisma.payment.count()).toBe(0);
      expect(fiber.sendCalls).toHaveLength(0);
    });

    it("ignores forged frontend eligibility fields and still enforces on-chain balance", async () => {
      const campaign = await fundedCampaign({ requirements: [udtRequirement(100_000_000n)] });
      ckbAdapters.setUdtBalance(claimants[0], CWBTC_SCRIPT, 0n);
      const inv = invoice(ckb(2));

      const forged = {
        slug: campaign.slug,
        claimantAddress: claimants[0],
        invoiceAddress: inv.invoiceAddress,
        eligibility: { eligible: true, balance: "999999999999", tokenSymbol: "cWBTC" },
        requirements: [{ type: "UDT_HOLD", eligible: true, observed: "999999999999" }],
        isEligible: true,
      } as unknown as Parameters<typeof submitClaim>[0];

      await expectAppError(submitClaim(forged, deps()), "NOT_ELIGIBLE");
      expect(await prisma.claim.count()).toBe(0);
    });

    it("accepts a UDT-hold claimant whose on-chain balance meets the minimum", async () => {
      const campaign = await fundedCampaign({ requirements: [udtRequirement(100_000_000n)] });
      ckbAdapters.setUdtBalance(claimants[0], CWBTC_SCRIPT, 100_000_000n);
      const claim = await claimAs(0, campaign.slug, invoice(ckb(2)));
      expect(claim.status).toBe("COMPLETED");
    });

    it("works for ANY token type script (custom UDT, no hardcoded token registry)", async () => {
      const campaign = await fundedCampaign({
        requirements: [udtRequirement(5_000n, { tokenSymbol: "MYT", decimals: 4, typeScript: TEST_SCRIPT })],
      });
      ckbAdapters.setUdtBalance(claimants[0], CWBTC_SCRIPT, 10n ** 18n); // wrong token does not count
      await expectAppError(claimAs(0, campaign.slug, invoice(ckb(2))), "NOT_ELIGIBLE");

      ckbAdapters.setUdtBalance(claimants[0], TEST_SCRIPT, 5_000n);
      const claim = await claimAs(0, campaign.slug, invoice(ckb(2)));
      expect(claim.status).toBe("COMPLETED");
    });

    it("enforces wallet allowlists using canonical lock script hashes", async () => {
      const parsed = await parseCkbAddress(claimants[0]);
      const campaign = await fundedCampaign({
        requirements: [{ type: "ALLOWLIST", config: { count: 1 } }],
        allowlistHashes: [parsed.scriptHash],
      });
      // Also add an unrelated allowed address.
      await prisma.campaignAllowlistEntry.create({
        data: { campaignId: campaign.id, addressHash: "0x" + "99".repeat(32) },
      });

      await expectAppError(claimAs(1, campaign.slug, invoice(ckb(2))), "NOT_ELIGIBLE");
      const claim = await claimAs(0, campaign.slug, invoice(ckb(2)));
      expect(claim.status).toBe("COMPLETED");
    });

    it("enforces NFT collection holds (exact type script, minimum count)", async () => {
      const campaign = await fundedCampaign({
        requirements: [{ type: "NFT_HOLD", config: { typeScript: NFT_SCRIPT, minCount: 2 } }],
      });
      ckbAdapters.setNftCount(claimants[0], NFT_SCRIPT, 1);
      const err = await expectAppError(claimAs(0, campaign.slug, invoice(ckb(2))), "NOT_ELIGIBLE");
      const failed = err.details?.failed as { details?: { observed: number; required: number } }[];
      expect(failed[0].details).toMatchObject({ observed: 1, required: 2 });

      ckbAdapters.setNftCount(claimants[0], NFT_SCRIPT, 2);
      expect((await claimAs(0, campaign.slug, invoice(ckb(2)))).status).toBe("COMPLETED");
    });

    it("enforces Spore NFT holds (any Spore or a specific cluster)", async () => {
      const anySpore = await fundedCampaign({
        requirements: [{ type: "SPORE_HOLD", config: { clusterId: null, minCount: 1 } }],
      });
      await expectAppError(claimAs(0, anySpore.slug, invoice(ckb(2))), "NOT_ELIGIBLE");
      ckbAdapters.setSporeCount(claimants[0], null, 1);
      expect((await claimAs(0, anySpore.slug, invoice(ckb(2)))).status).toBe("COMPLETED");

      const clustered = await fundedCampaign({
        requirements: [{ type: "SPORE_HOLD", config: { clusterId: CLUSTER_ID, minCount: 1 } }],
      });
      ckbAdapters.setSporeCount(claimants[1], "0x" + "88".repeat(32), 3); // other cluster
      await expectAppError(claimAs(1, clustered.slug, invoice(ckb(2))), "NOT_ELIGIBLE");
      ckbAdapters.setSporeCount(claimants[1], CLUSTER_ID, 1);
      expect((await claimAs(1, clustered.slug, invoice(ckb(2)))).status).toBe("COMPLETED");
    });

    it("combines multiple requirements with AND semantics", async () => {
      const parsed = await parseCkbAddress(claimants[0]);
      const requirements: StoredRequirement[] = [
        udtRequirement(100_000_000n),
        { type: "ALLOWLIST", config: { count: 1 } },
        { type: "DISCORD_MEMBER", config: { guildId: "123456789012345678", roleId: null } },
      ];
      const campaign = await fundedCampaign({
        requirements,
        allowlistHashes: [parsed.scriptHash, (await parseCkbAddress(claimants[2])).scriptHash],
      });
      // 1. Everything passes for claimant 0.
      ckbAdapters.setUdtBalance(claimants[0], CWBTC_SCRIPT, 100_000_000n);
      social.discord.set(claimants[0], { status: "eligible", reason: "Discord membership verified." });
      expect((await claimAs(0, campaign.slug, invoice(ckb(2)))).status).toBe("COMPLETED");

      // 2. Claimant 1 is not on the allowlist → fails even with token + discord.
      ckbAdapters.setUdtBalance(claimants[1], CWBTC_SCRIPT, 100_000_000n);
      social.discord.set(claimants[1], { status: "eligible", reason: "Discord membership verified." });
      const notAllowed = await expectAppError(claimAs(1, campaign.slug, invoice(ckb(2))), "NOT_ELIGIBLE");
      const failed1 = notAllowed.details?.failed as { type: string }[];
      expect(failed1.map((f) => f.type)).toEqual(["ALLOWLIST"]);

      // 3. Claimant 2 is allowlisted but has no token and no Discord link → two failures reported.
      social.discord.delete(claimants[2]);
      const multiFail = await expectAppError(claimAs(2, campaign.slug, invoice(ckb(2))), "NOT_ELIGIBLE");
      const failed2 = multiFail.details?.failed as { type: string; status: string }[];
      expect(failed2.map((f) => f.type).sort()).toEqual(["DISCORD_MEMBER", "UDT_HOLD"]);
      expect(failed2.find((f) => f.type === "DISCORD_MEMBER")?.status).toBe("action_required");
    });

    it("returns action_required for unlinked social accounts and completes when verified", async () => {
      const campaign = await fundedCampaign({
        requirements: [{ type: "DISCORD_MEMBER", config: { guildId: "123456789012345678", roleId: "999999999999999999" } }],
      });
      const err = await expectAppError(claimAs(0, campaign.slug, invoice(ckb(2))), "NOT_ELIGIBLE");
      const failed = err.details?.failed as { status: string; reason: string }[];
      expect(failed[0].status).toBe("action_required");
      expect(failed[0].reason).toMatch(/Connect your Discord/);

      social.discord.set(claimants[0], { status: "ineligible", reason: "Missing required role." });
      await expectAppError(claimAs(0, campaign.slug, invoice(ckb(2))), "NOT_ELIGIBLE");

      social.discord.set(claimants[0], { status: "eligible", reason: "Discord membership verified." });
      expect((await claimAs(0, campaign.slug, invoice(ckb(2)))).status).toBe("COMPLETED");
    });

    it("fails closed with 503 when a social or CKB check is unavailable", async () => {
      const discordCampaign = await fundedCampaign({
        requirements: [{ type: "DISCORD_MEMBER", config: { guildId: "123456789012345678", roleId: null } }],
      });
      social.discord.set(claimants[0], { status: "unavailable", reason: "Discord verification is temporarily unavailable." });
      await expectAppError(claimAs(0, discordCampaign.slug, invoice(ckb(2))), "SOCIAL_UNAVAILABLE");
      expect(await prisma.claim.count()).toBe(0);
      expect(fiber.sendCalls).toHaveLength(0);

      const tokenCampaign = await fundedCampaign({ requirements: [udtRequirement(1n)] });
      ckbAdapters.failWith = new Error("indexer down");
      const err = await expectAppError(claimAs(0, tokenCampaign.slug, invoice(ckb(2))), "CKB_UNAVAILABLE");
      expect(err.status).toBe(503);
      expect(await prisma.claim.count()).toBe(0);
      expect(fiber.sendCalls).toHaveLength(0);
    });

    it("supports X account and X follow requirements", async () => {
      const xAccount = await fundedCampaign({ requirements: [{ type: "X_ACCOUNT", config: {} }] });
      await expectAppError(claimAs(0, xAccount.slug, invoice(ckb(2))), "NOT_ELIGIBLE");
      social.xAccount.set(claimants[0], { status: "eligible", reason: "X account @alice is linked." });
      expect((await claimAs(0, xAccount.slug, invoice(ckb(2)))).status).toBe("COMPLETED");

      const xFollow = await fundedCampaign({
        requirements: [{ type: "X_FOLLOW", config: { targetHandle: "droplink" } }],
      });
      social.xFollow.set(claimants[1], { status: "ineligible", reason: "Follow @droplink from your linked account." });
      await expectAppError(claimAs(1, xFollow.slug, invoice(ckb(2))), "NOT_ELIGIBLE");
      social.xFollow.set(claimants[1], { status: "unavailable", reason: "X API access does not allow reading following lists." });
      await expectAppError(claimAs(1, xFollow.slug, invoice(ckb(2))), "SOCIAL_UNAVAILABLE");
      social.xFollow.set(claimants[1], { status: "eligible", reason: "@bob follows @droplink." });
      expect((await claimAs(1, xFollow.slug, invoice(ckb(2)))).status).toBe("COMPLETED");
    });

    it("supports Telegram membership requirements", async () => {
      const campaign = await fundedCampaign({
        requirements: [{ type: "TELEGRAM_MEMBER", config: { chatId: "@dropchannel", chatTitle: "Drop Channel" } }],
      });
      await expectAppError(claimAs(0, campaign.slug, invoice(ckb(2))), "NOT_ELIGIBLE");
      social.telegram.set(claimants[0], { status: "eligible", reason: "Telegram membership verified." });
      expect((await claimAs(0, campaign.slug, invoice(ckb(2)))).status).toBe("COMPLETED");
    });
  });

  // -------------------------------------------------------------------------
  // Duplicates & concurrency
  // -------------------------------------------------------------------------

  it("prevents the same wallet from claiming twice (duplicate claim)", async () => {
    const campaign = await fundedCampaign();
    const first = invoice(ckb(2));
    const second = invoice(ckb(2));
    const claim = await claimAs(0, campaign.slug, first);
    expect(claim.status).toBe("COMPLETED");

    const err = await expectAppError(claimAs(0, campaign.slug, second), "ALREADY_CLAIMED");
    expect(err.details?.claimId).toBe(claim.id);
    expect(await prisma.claim.count()).toBe(1);
    expect(fiber.sendCalls).toHaveLength(1);
    expect(fiber.paymentStates.has(second.paymentHash)).toBe(false);
  });

  it("prevents the same Fiber invoice from being used twice (even across wallets)", async () => {
    const campaign = await fundedCampaign();
    const inv = invoice(ckb(2));
    await claimAs(0, campaign.slug, inv);

    await expectAppError(claimAs(1, campaign.slug, inv), "INVOICE_ALREADY_USED");
    expect(await prisma.claim.count()).toBe(1);
    expect(fiber.sendCalls).toHaveLength(1);
  });

  it("handles concurrent claims without oversubscribing (10 claimants, 3 slots)", async () => {
    const campaign = await fundedCampaign({ maxClaimants: 3 });
    const jobs = claimants.slice(0, 10).map((claimant) => {
      const inv = invoice(ckb(2));
      return submitClaim({ slug: campaign.slug, claimantAddress: claimant, invoiceAddress: inv.invoiceAddress }, deps());
    });
    const results = await Promise.allSettled(jobs);
    const fulfilled = results.filter((r) => r.status === "fulfilled");
    const rejected = results.filter((r): r is PromiseRejectedResult => r.status === "rejected");

    expect(fulfilled).toHaveLength(3);
    expect(rejected).toHaveLength(7);
    for (const r of rejected) {
      expect(r.reason).toBeInstanceOf(AppError);
      expect((r.reason as AppError).code).toBe("SLOT_UNAVAILABLE");
    }
    const claims = await prisma.claim.findMany({ where: { campaignId: campaign.id } });
    expect(claims).toHaveLength(3);
    expect(claims.every((c) => c.status === "COMPLETED")).toBe(true);
    expect(fiber.sendCalls).toHaveLength(3);

    const pub = await getPublicCampaign(campaign.slug);
    expect(pub.campaign.counts.remainingSlots).toBe(0);
    expect(pub.campaign.displayStatus).toBe("COMPLETED");
    expect(pub.campaign.claimable).toBe(false);
    expect(BigInt(pub.campaign.amounts.distributed)).toBe(ckb(6));
  });

  it("gives the last available slot to exactly one of two concurrent claimants", async () => {
    const campaign = await fundedCampaign({ maxClaimants: 1 });
    const invA = invoice(ckb(2));
    const invB = invoice(ckb(2));
    const results = await Promise.allSettled([
      submitClaim({ slug: campaign.slug, claimantAddress: claimants[0], invoiceAddress: invA.invoiceAddress }, deps()),
      submitClaim({ slug: campaign.slug, claimantAddress: claimants[1], invoiceAddress: invB.invoiceAddress }, deps()),
    ]);
    const ok = results.filter((r) => r.status === "fulfilled");
    const failed = results.filter((r): r is PromiseRejectedResult => r.status === "rejected");
    expect(ok).toHaveLength(1);
    expect(failed).toHaveLength(1);
    expect((failed[0].reason as AppError).code).toBe("SLOT_UNAVAILABLE");
    expect(fiber.sendCalls).toHaveLength(1);
  });

  it("rejects claims after the campaign expires", async () => {
    const campaign = await fundedCampaign({ expiresAt: new Date(Date.now() - 1000) });
    await expectAppError(claimAs(0, campaign.slug, invoice(ckb(2))), "CAMPAIGN_EXPIRED");
    expect(await prisma.claim.count()).toBe(0);
    expect(fiber.sendCalls).toHaveLength(0);
  });

  it("rejects claims on campaigns that are not funded yet", async () => {
    const campaign = await seedCampaign({ creatorAddress: creator, status: "AWAITING_FUNDING", fundedAt: null });
    await expectAppError(claimAs(0, campaign.slug, invoice(ckb(2))), "CAMPAIGN_NOT_FUNDED");
  });

  it("rejects claims when the campaign does not have enough available funds", async () => {
    const campaign = await fundedCampaign({ maxClaimants: 2, totalFunding: ckb(2) });
    expect((await claimAs(0, campaign.slug, invoice(ckb(2)))).status).toBe("COMPLETED");
    await expectAppError(claimAs(1, campaign.slug, invoice(ckb(2))), "INSUFFICIENT_FUNDS");
    expect(fiber.sendCalls).toHaveLength(1);
  });

  // -------------------------------------------------------------------------
  // Invoice validation
  // -------------------------------------------------------------------------

  describe("invoice validation", () => {
    it("rejects a malformed / invalid invoice", async () => {
      const campaign = await fundedCampaign();
      await expectAppError(
        submitClaim({ slug: campaign.slug, claimantAddress: claimants[0], invoiceAddress: "fibt1-not-a-real-invoice" }, deps()),
        "INVALID_INVOICE",
      );
      expect(await prisma.claim.count()).toBe(0);
      expect(fiber.sendCalls).toHaveLength(0);
    });

    it("rejects an expired invoice", async () => {
      const campaign = await fundedCampaign();
      const inv = invoice(ckb(2), { expiresInMs: -5000 });
      const err = await expectAppError(claimAs(0, campaign.slug, inv), "INVOICE_EXPIRED");
      expect(err.status).toBe(400);
      expect(fiber.sendCalls).toHaveLength(0);
    });

    it("rejects an invoice whose expiry passes between validation and reservation", async () => {
      const campaign = await fundedCampaign();
      const inv = invoice(ckb(2));
      let tick = 0;
      const now = () => new Date(Date.now() + (tick++ === 0 ? 0 : 20 * 60 * 1000));
      await expectAppError(
        submitClaim({ slug: campaign.slug, claimantAddress: claimants[0], invoiceAddress: inv.invoiceAddress }, deps({ now })),
        "INVOICE_EXPIRED",
      );
      expect(await prisma.claim.count()).toBe(0);
      expect(fiber.sendCalls).toHaveLength(0);
    });

    it("rejects an invoice for the wrong amount", async () => {
      const campaign = await fundedCampaign();
      const inv = invoice(ckb(1));
      const err = await expectAppError(claimAs(0, campaign.slug, inv), "WRONG_AMOUNT");
      expect(err.details).toMatchObject({ expected: ckb(2).toString(), received: ckb(1).toString() });
      expect(fiber.sendCalls).toHaveLength(0);
    });

    it("rejects an invoice with no amount", async () => {
      const campaign = await fundedCampaign();
      const inv = invoice(ckb(2));
      inv.view.amount = null;
      await expectAppError(claimAs(0, campaign.slug, inv), "WRONG_AMOUNT");
    });

    it("rejects invoices for an unsupported asset (wrong currency or UDT)", async () => {
      const campaign = await fundedCampaign();
      await expectAppError(claimAs(0, campaign.slug, invoice(ckb(2), { currency: "Fibb" })), "UNSUPPORTED_ASSET");
      await expectAppError(claimAs(0, campaign.slug, invoice(ckb(2), { hasUdt: true })), "UNSUPPORTED_ASSET");
      expect(fiber.sendCalls).toHaveLength(0);
    });

    it("rejects an invoice without an expiry", async () => {
      const campaign = await fundedCampaign();
      const inv = invoice(ckb(2));
      inv.view.expiresAtMs = undefined;
      inv.view.expirySeconds = undefined;
      await expectAppError(claimAs(0, campaign.slug, inv), "INVALID_INVOICE");
    });

    it("rejects an invoice already used by a failed claim", async () => {
      const campaign = await fundedCampaign({ maxClaimants: 1 });
      fiber.sendBehavior = "Failed";
      const inv = invoice(ckb(2));
      const failed = await claimAs(0, campaign.slug, inv);
      expect(failed.status).toBe("FAILED");
      fiber.sendBehavior = "Success";
      await expectAppError(claimAs(1, campaign.slug, inv), "INVOICE_ALREADY_USED");
    });
  });

  // -------------------------------------------------------------------------
  // Payment failures, pending states and reconciliation
  // -------------------------------------------------------------------------

  describe("payment failures, pending states and reconciliation", () => {
    it("releases the slot when Fiber reports a failed payment, and the claimant can retry with a new invoice", async () => {
      const campaign = await fundedCampaign({ maxClaimants: 1 });
      fiber.sendBehavior = "Failed";
      const failed = await claimAs(0, campaign.slug, invoice(ckb(2)));
      expect(failed.status).toBe("FAILED");
      expect(failed.failureReason).toBe("no route found");
      expect(failed.payment?.status).toBe("FAILED");
      expect(failed.completedAt).toBeNull();

      let pub = await getPublicCampaign(campaign.slug);
      expect(pub.campaign.counts.remainingSlots).toBe(1);
      expect(pub.campaign.claimable).toBe(true);

      fiber.sendBehavior = "Success";
      const retried = await claimAs(0, campaign.slug, invoice(ckb(2)));
      expect(retried.status).toBe("COMPLETED");
      pub = await getPublicCampaign(campaign.slug);
      expect(pub.campaign.counts.remainingSlots).toBe(0);
      expect(pub.campaign.counts.failed).toBe(1);
      expect(pub.campaign.counts.completed).toBe(1);
      expect(pub.campaign.amounts.distributed).toBe(ckb(2).toString());
    });

    it("releases the slot when Fiber definitively rejects the payment request", async () => {
      const campaign = await fundedCampaign({ maxClaimants: 1 });
      fiber.sendBehavior = "RejectInvalid";
      const claim = await claimAs(0, campaign.slug, invoice(ckb(2)));
      expect(claim.status).toBe("FAILED");
      expect(claim.payment?.fiberStatus).toBe("Rejected");
      expect(claim.failureReason).toMatch(/Fiber rejected the payment/);
      const pub = await getPublicCampaign(campaign.slug);
      expect(pub.campaign.counts.remainingSlots).toBe(1);
    });

    it("keeps a claim pending while Fiber is Inflight and completes it after reconciliation without resending", async () => {
      const campaign = await fundedCampaign({ maxClaimants: 1 });
      fiber.sendBehavior = "Inflight";
      const inv = invoice(ckb(2));
      const pending = await submitClaim(
        { slug: campaign.slug, claimantAddress: claimants[0], invoiceAddress: inv.invoiceAddress },
        deps({ pollTimeoutMs: 15 }),
      );
      expect(pending.status).toBe("PAYMENT_PENDING");
      expect(pending.payment?.status).toBe("PENDING");
      expect(pending.payment?.fiberStatus).toBe("Inflight");
      expect(fiber.sendCalls).toHaveLength(1);

      let pub = await getPublicCampaign(campaign.slug);
      expect(pub.campaign.counts.pending).toBe(1);
      expect(pub.campaign.counts.completed).toBe(0);
      expect(pub.campaign.counts.remainingSlots).toBe(0);
      expect(pub.campaign.amounts.reserved).toBe(ckb(2).toString());
      expect(pub.campaign.amounts.remainingPool).toBe("0");

      const still = await reconcileClaim(pending.id, deps());
      expect(still.status).toBe("PAYMENT_PENDING");
      expect(fiber.sendCalls).toHaveLength(1);

      fiber.setPaymentStatus(inv.paymentHash, "Success");
      const done = await getClaimForClaimant(pending.id, claimants[0], deps());
      expect(done.status).toBe("COMPLETED");
      expect(done.payment?.status).toBe("SUCCEEDED");
      expect(fiber.sendCalls).toHaveLength(1);

      pub = await getPublicCampaign(campaign.slug);
      expect(pub.campaign.counts.completed).toBe(1);
      expect(pub.campaign.amounts.distributed).toBe(ckb(2).toString());
      expect(pub.campaign.amounts.remainingPool).toBe("0");
    });

    it("reconciles an uncertain send_payment timeout: success at node is adopted without resending", async () => {
      const campaign = await fundedCampaign({ maxClaimants: 1 });
      fiber.sendBehavior = "Timeout";
      const inv = invoice(ckb(2));
      fiber.paymentStates.set(inv.paymentHash, "Success");
      const claim = await claimAs(0, campaign.slug, inv);
      expect(claim.status).toBe("COMPLETED");
      expect(claim.payment?.status).toBe("SUCCEEDED");
      expect(fiber.sendCalls).toHaveLength(1);
    });

    it("keeps an uncertain timeout pending while the node has no record, then fails + releases after the grace window", async () => {
      const campaign = await fundedCampaign({ maxClaimants: 1 });
      fiber.sendBehavior = "Timeout";
      const inv = invoice(ckb(2));
      const pending = await submitClaim(
        { slug: campaign.slug, claimantAddress: claimants[0], invoiceAddress: inv.invoiceAddress },
        deps({ graceMs: 60_000 }),
      );
      expect(pending.status).toBe("PAYMENT_PENDING");
      expect(pending.payment?.status).toBe("PENDING");
      expect(fiber.sendCalls).toHaveLength(1);

      const stillPending = await reconcileClaim(pending.id, deps({ graceMs: 60_000 }));
      expect(stillPending.status).toBe("PAYMENT_PENDING");
      expect(fiber.sendCalls).toHaveLength(1);

      const expired = await reconcileClaim(pending.id, deps({ graceMs: 0 }));
      expect(expired.status).toBe("FAILED");
      expect(expired.payment?.fiberStatus).toBe("NotFound");
      expect(fiber.sendCalls).toHaveLength(1);

      const pub = await getPublicCampaign(campaign.slug);
      expect(pub.campaign.counts.remainingSlots).toBe(1);
      expect(pub.campaign.claimable).toBe(true);
    });

    it("keeps a pending claim untouched while the Fiber node is unreachable, then completes on recovery", async () => {
      const campaign = await fundedCampaign({ maxClaimants: 1 });
      fiber.sendBehavior = "Inflight";
      const inv = invoice(ckb(2));
      const pending = await submitClaim(
        { slug: campaign.slug, claimantAddress: claimants[0], invoiceAddress: inv.invoiceAddress },
        deps({ pollTimeoutMs: 10 }),
      );
      expect(pending.status).toBe("PAYMENT_PENDING");

      fiber.nodeAvailable = false;
      const duringOutage = await reconcileClaim(pending.id, deps());
      expect(duringOutage.status).toBe("PAYMENT_PENDING");
      expect(duringOutage.payment?.status).toBe("PENDING");
      expect(fiber.sendCalls).toHaveLength(1);

      fiber.nodeAvailable = true;
      fiber.setPaymentStatus(inv.paymentHash, "Failed", "temporary channel failure");
      const failed = await reconcileClaim(pending.id, deps());
      expect(failed.status).toBe("FAILED");
      expect(failed.failureReason).toBe("temporary channel failure");
      expect(fiber.sendCalls).toHaveLength(1);

      const pub = await getPublicCampaign(campaign.slug);
      expect(pub.campaign.counts.remainingSlots).toBe(1);
    });

    it("never downgrades a completed claim during reconciliation", async () => {
      const campaign = await fundedCampaign({ maxClaimants: 1 });
      const inv = invoice(ckb(2));
      const done = await claimAs(0, campaign.slug, inv);
      expect(done.status).toBe("COMPLETED");
      fiber.setPaymentStatus(inv.paymentHash, "Failed", "late failure");
      const again = await reconcileClaim(done.id, deps());
      expect(again.status).toBe("COMPLETED");
      expect(again.payment?.status).toBe("SUCCEEDED");
    });

    it("does not create a duplicate payment when submit is retried after a pending result", async () => {
      const campaign = await fundedCampaign({ maxClaimants: 2 });
      fiber.sendBehavior = "Inflight";
      const first = await submitClaim(
        { slug: campaign.slug, claimantAddress: claimants[0], invoiceAddress: invoice(ckb(2)).invoiceAddress },
        deps({ pollTimeoutMs: 10 }),
      );
      expect(first.status).toBe("PAYMENT_PENDING");

      const err = await expectAppError(claimAs(0, campaign.slug, invoice(ckb(2))), "ALREADY_CLAIMED");
      expect(err.details?.claimId).toBe(first.id);
      expect(fiber.sendCalls).toHaveLength(1);
      expect(await prisma.payment.count()).toBe(1);
    });
  });

  // -------------------------------------------------------------------------
  // Authorization & claim lookup
  // -------------------------------------------------------------------------

  describe("authorization & claim lookup", () => {
    it("only lets the claimant read their own claim status", async () => {
      const campaign = await fundedCampaign();
      const claim = await claimAs(0, campaign.slug, invoice(ckb(2)));
      await expectAppError(getClaimForClaimant(claim.id, claimants[1], deps()), "FORBIDDEN");
      await expectAppError(getClaimForClaimant("missing", claimants[0], deps()), "NOT_FOUND");
      const mine = await getClaimForClaimant(claim.id, claimants[0], deps());
      expect(mine.id).toBe(claim.id);
    });

    it("returns the claimant's latest claim for a campaign (active first, else failed)", async () => {
      const campaign = await fundedCampaign({ maxClaimants: 1 });
      expect(await getClaimantCampaignClaim(campaign.slug, claimants[0], deps())).toBeNull();
      fiber.sendBehavior = "Failed";
      const failed = await claimAs(0, campaign.slug, invoice(ckb(2)));
      const latest = await getClaimantCampaignClaim(campaign.slug, claimants[0], deps());
      expect(latest?.id).toBe(failed.id);
      expect(latest?.status).toBe("FAILED");
    });
  });
});
