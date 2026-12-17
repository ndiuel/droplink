import { randomBytes } from "node:crypto";
import { ccc } from "@ckb-ccc/core";
import type { Campaign, PaymentStatus, Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import {
  FiberNotFoundError,
  type FiberAdapter,
  type FiberInvoiceView,
  type FiberNodeInfoView,
  type FiberPaymentView,
} from "@/lib/fiber/adapter";
import { getCkbClient } from "@/lib/ckb/client";
import type { AssetInspection, CkbAdapters } from "@/lib/ckb/eligibility";
import type { ScriptConfig, StoredRequirement } from "@/lib/eligibility/config";
import type { RequirementStatus, SocialCheckOutcome, SocialVerificationService, TelegramChatInfo } from "@/lib/social/types";
import { SHANNONS_PER_CKB } from "@/lib/config";

export async function resetDb(): Promise<void> {
  await prisma.payment.deleteMany();
  await prisma.claim.deleteMany();
  await prisma.campaignAllowlistEntry.deleteMany();
  await prisma.campaignRequirement.deleteMany();
  await prisma.campaign.deleteMany();
  await prisma.authNonce.deleteMany();
  await prisma.socialAccount.deleteMany();
  await prisma.socialLinkToken.deleteMany();
  await prisma.telegramChat.deleteMany();
  await prisma.telegramBotState.deleteMany();
}

export function ckb(amount: number | bigint): bigint {
  if (typeof amount === "bigint") return amount * SHANNONS_PER_CKB;
  const [whole, frac = ""] = amount.toString().split(".");
  const fracPadded = (frac + "00000000").slice(0, 8);
  return BigInt(whole) * SHANNONS_PER_CKB + BigInt(fracPadded);
}

export function testPrivateKey(index: number): string {
  return "0x" + index.toString(16).padStart(64, "0");
}

/** Derives the canonical testnet address for a deterministic test key (no network access needed). */
export async function addressForKey(index: number): Promise<string> {
  const signer = new ccc.SignerCkbPrivateKey(getCkbClient(), testPrivateKey(index));
  return signer.getRecommendedAddress();
}

export const TEST_CREATOR_KEY = testPrivateKey(101);
export const TEST_OTHER_KEY = testPrivateKey(102);

export const CWBTC_SCRIPT: ScriptConfig = {
  codeHash: "0x25c29dc317811a6f6f3985a7a9ebc4838bd388d19d0feeecf0bcd60f6c0975bb",
  hashType: "type",
  args: "0x9a1086531ed6dc69e0bd44cef5278e03faf3015b31aff60b08fb87663ce8507100000000",
};

export function udtRequirement(minRaw: bigint | string, opts?: Partial<{ tokenSymbol: string; decimals: number; typeScript: ScriptConfig }>): StoredRequirement {
  return {
    type: "UDT_HOLD",
    config: {
      tokenSymbol: opts?.tokenSymbol ?? "cWBTC",
      tokenName: "Wrapped BTC (test token)",
      decimals: opts?.decimals ?? 8,
      minAmount: BigInt(minRaw).toString(),
      typeScript: opts?.typeScript ?? CWBTC_SCRIPT,
    },
  };
}

function scriptKey(script: ScriptConfig): string {
  return `${script.codeHash.toLowerCase()}|${script.hashType}|${script.args.toLowerCase()}`;
}

/** Deterministic in-memory CKB ownership fake used for unit/integration tests. */
export class MockCkbAdapters implements CkbAdapters {
  udtBalances = new Map<string, bigint>();
  nftCounts = new Map<string, number>();
  sporeCounts = new Map<string, number>();
  inspection = new Map<string, AssetInspection>();
  failWith: Error | null = null;

  setUdtBalance(address: string, script: ScriptConfig, balance: bigint): void {
    this.udtBalances.set(`${address}|${scriptKey(script)}`, balance);
  }
  setNftCount(address: string, script: ScriptConfig, count: number): void {
    this.nftCounts.set(`${address}|${scriptKey(script)}`, count);
  }
  setSporeCount(address: string, clusterId: string | null, count: number): void {
    this.sporeCounts.set(`${address.toLowerCase()}|${(clusterId ?? "any").toLowerCase()}`, count);
  }
  setInspection(script: ScriptConfig, result: AssetInspection): void {
    this.inspection.set(scriptKey(script), result);
  }

  async getUdtBalance(address: string, typeScript: ScriptConfig) {
    if (this.failWith) throw this.failWith;
    const balance = this.udtBalances.get(`${address}|${scriptKey(typeScript)}`) ?? 0n;
    return { balance, cells: balance > 0n ? 1 : 0 };
  }
  async getTypeScriptCellCount(address: string, typeScript: ScriptConfig) {
    if (this.failWith) throw this.failWith;
    return this.nftCounts.get(`${address}|${scriptKey(typeScript)}`) ?? 0;
  }
  async getSporeCount(address: string, clusterId: string | null) {
    if (this.failWith) throw this.failWith;
    return this.sporeCounts.get(`${address.toLowerCase()}|${(clusterId ?? "any").toLowerCase()}`) ?? 0;
  }
  async inspectTypeScript(typeScript: ScriptConfig) {
    if (this.failWith) throw this.failWith;
    return this.inspection.get(scriptKey(typeScript)) ?? { exists: true, sampleDataBytes: 64 };
  }
}

/** In-memory social verification service for tests. */
export class MockSocialService implements SocialVerificationService {
  discord = new Map<string, SocialCheckOutcome>();
  telegram = new Map<string, SocialCheckOutcome>();
  xAccount = new Map<string, SocialCheckOutcome>();
  xFollow = new Map<string, SocialCheckOutcome>();
  telegramChats = new Map<string, TelegramChatInfo>();
  telegramChatError: Error | null = null;

  defaultDiscord: SocialCheckOutcome = {
    status: "action_required",
    reason: "Connect your Discord account to verify server membership.",
  };
  defaultTelegram: SocialCheckOutcome = {
    status: "action_required",
    reason: "Connect your Telegram account to verify membership.",
  };
  defaultXAccount: SocialCheckOutcome = { status: "action_required", reason: "Connect your X account to verify it." };
  defaultXFollow: SocialCheckOutcome = {
    status: "action_required",
    reason: "Connect your X account to verify who you follow.",
  };

  async verifyDiscord(walletAddress: string): Promise<SocialCheckOutcome> {
    return this.discord.get(walletAddress) ?? this.defaultDiscord;
  }
  async verifyTelegram(walletAddress: string): Promise<SocialCheckOutcome> {
    return this.telegram.get(walletAddress) ?? this.defaultTelegram;
  }
  async verifyXAccount(walletAddress: string): Promise<SocialCheckOutcome> {
    return this.xAccount.get(walletAddress) ?? this.defaultXAccount;
  }
  async verifyXFollow(walletAddress: string): Promise<SocialCheckOutcome> {
    return this.xFollow.get(walletAddress) ?? this.defaultXFollow;
  }
  async validateTelegramChat(chatId: string): Promise<TelegramChatInfo> {
    if (this.telegramChatError) throw this.telegramChatError;
    return (
      this.telegramChats.get(chatId) ?? {
        chatId,
        title: "Test Channel",
        chatType: "channel",
        botIsAdmin: true,
      }
    );
  }
}

export type MockInvoiceOptions = {
  amount: bigint;
  paymentHash?: string;
  currency?: string;
  hasUdt?: boolean;
  /** ms from now until expiry (can be negative for an already expired invoice) */
  expiresInMs?: number;
  description?: string;
};

export type SendBehavior = "Success" | "Failed" | "Inflight" | "Created" | "Timeout" | "RejectInvalid";

/**
 * Deterministic in-memory Fiber node fake used for unit/integration tests.
 * Real testnet behavior is exercised by scripts/live-fiber-test.ts and the E2E suite.
 */
export class MockFiberAdapter implements FiberAdapter {
  invoices = new Map<string, FiberInvoiceView>();
  invoiceStatus = new Map<string, string>();
  createdInvoices: { invoiceAddress: string; paymentHash: string; amount: bigint; description: string; expirySeconds: number }[] = [];
  sendCalls: string[] = [];
  paymentStates = new Map<string, FiberPaymentView["status"]>();
  paymentFailedErrors = new Map<string, string>();
  fee = 150_000n;
  sendBehavior: SendBehavior = "Success";
  sendFailureMessage = "no route found";
  timeoutMessage = "Request timeout";
  nodeAvailable = true;
  createInvoiceError: Error | null = null;
  getPaymentError: Error | null = null;
  private seq = 0;

  private assertAvailable(): void {
    if (!this.nodeAvailable) throw new Error("connect ECONNREFUSED 127.0.0.1:8227");
  }

  async getNodeInfo(): Promise<FiberNodeInfoView> {
    this.assertAvailable();
    return { version: "0.10.1-test", pubkey: "0x02mock", peersCount: 1, channelCount: 1, pendingChannelCount: 0 };
  }

  makeInvoice(opts: MockInvoiceOptions): { invoiceAddress: string; paymentHash: string; view: FiberInvoiceView } {
    const paymentHash = (opts.paymentHash ?? "0x" + randomBytes(32).toString("hex")).toLowerCase();
    const invoiceAddress = `fibt1mock${paymentHash.slice(2, 26)}${(++this.seq).toString(36)}`;
    const timestampMs = Date.now();
    const expiresInMs = opts.expiresInMs ?? 15 * 60 * 1000;
    const view: FiberInvoiceView = {
      invoiceAddress,
      paymentHash,
      currency: opts.currency ?? "Fibt",
      amount: opts.amount,
      hasUdt: opts.hasUdt ?? false,
      description: opts.description ?? "mock invoice",
      timestampMs,
      expirySeconds: Math.floor(expiresInMs / 1000),
      expiresAtMs: timestampMs + expiresInMs,
    };
    this.invoices.set(invoiceAddress, view);
    this.invoiceStatus.set(paymentHash, expiresInMs <= 0 ? "Expired" : "Open");
    return { invoiceAddress, paymentHash, view };
  }

  async createInvoice(params: { amount: bigint; description: string; expirySeconds: number }) {
    this.assertAvailable();
    if (this.createInvoiceError) throw this.createInvoiceError;
    const { invoiceAddress, paymentHash } = this.makeInvoice({
      amount: params.amount,
      expiresInMs: params.expirySeconds * 1000,
      description: params.description,
    });
    this.createdInvoices.push({
      invoiceAddress,
      paymentHash,
      amount: params.amount,
      description: params.description,
      expirySeconds: params.expirySeconds,
    });
    return { invoiceAddress, paymentHash, expiresAtMs: Date.now() + params.expirySeconds * 1000 };
  }

  async parseInvoice(invoiceAddress: string): Promise<FiberInvoiceView> {
    this.assertAvailable();
    const view = this.invoices.get(invoiceAddress);
    if (!view) throw new Error('InvalidParameter: Failed to validate payment request: "invoice is invalid"');
    return view;
  }

  async getInvoiceStatus(paymentHash: string): Promise<{ status: string }> {
    this.assertAvailable();
    const status = this.invoiceStatus.get(paymentHash);
    if (status === undefined) throw new FiberNotFoundError(`invoice not found: ${paymentHash}`);
    return { status };
  }

  async sendPayment(invoiceAddress: string): Promise<FiberPaymentView> {
    this.assertAvailable();
    this.sendCalls.push(invoiceAddress);
    if (this.sendBehavior === "Timeout") throw new Error(this.timeoutMessage);
    if (this.sendBehavior === "RejectInvalid") {
      throw new Error('InvalidParameter: Failed to validate payment request: "invoice is invalid"');
    }
    const view = this.invoices.get(invoiceAddress);
    if (!view) throw new Error('InvalidParameter: Failed to validate payment request: "invoice is invalid"');
    const status = this.sendBehavior;
    this.paymentStates.set(view.paymentHash, status);
    if (status === "Failed") this.paymentFailedErrors.set(view.paymentHash, this.sendFailureMessage);
    return {
      paymentHash: view.paymentHash,
      status,
      fee: status === "Success" ? this.fee : 0n,
      failedError: status === "Failed" ? this.sendFailureMessage : undefined,
    };
  }

  async getPayment(paymentHash: string): Promise<FiberPaymentView> {
    this.assertAvailable();
    if (this.getPaymentError) throw this.getPaymentError;
    const status = this.paymentStates.get(paymentHash);
    if (status === undefined) {
      throw new FiberNotFoundError(`InvalidParameter: Payment session not found: ${paymentHash}`);
    }
    return {
      paymentHash,
      status,
      fee: status === "Success" ? this.fee : 0n,
      failedError: status === "Failed" ? (this.paymentFailedErrors.get(paymentHash) ?? "payment failed") : undefined,
    };
  }

  setPaymentStatus(paymentHash: string, status: FiberPaymentView["status"], failedError?: string): void {
    this.paymentStates.set(paymentHash, status);
    if (failedError) this.paymentFailedErrors.set(paymentHash, failedError);
  }

  markInvoicePaid(paymentHash: string): void {
    this.invoiceStatus.set(paymentHash, "Paid");
  }
}

let slugCounter = 0;
export function uniqueSlug(prefix = "test"): string {
  slugCounter += 1;
  return `${prefix}-${Date.now().toString(36)}-${slugCounter}-${randomBytes(2).toString("hex")}`;
}

export type SeedCampaignInput = Partial<Omit<Campaign, "id" | "slug" | "createdAt" | "updatedAt">> & {
  creatorAddress: string;
  requirements?: StoredRequirement[];
  allowlistHashes?: string[];
};

export async function seedCampaign(overrides: SeedCampaignInput): Promise<Campaign> {
  const rewardPerClaimant = overrides.rewardPerClaimant ?? ckb(2);
  const maxClaimants = overrides.maxClaimants ?? 3;
  const now = Date.now();
  const status = overrides.status ?? "FUNDED";
  const data: Prisma.CampaignUncheckedCreateInput = {
    slug: uniqueSlug(),
    creatorAddress: overrides.creatorAddress,
    title: overrides.title ?? "Test Drop",
    description: overrides.description ?? "A test reward campaign for DropLink.",
    rewardPerClaimant,
    maxClaimants,
    totalFunding: overrides.totalFunding ?? rewardPerClaimant * BigInt(maxClaimants),
    expiresAt: overrides.expiresAt ?? new Date(now + 60 * 60 * 1000),
    status,
    fundedAt: overrides.fundedAt !== undefined ? overrides.fundedAt : status === "FUNDED" ? new Date() : null,
  };
  const campaign = await prisma.campaign.create({ data });
  for (const requirement of overrides.requirements ?? []) {
    await prisma.campaignRequirement.create({
      data: {
        campaignId: campaign.id,
        type: requirement.type,
        config: requirement.config as Prisma.InputJsonValue,
      },
    });
  }
  if (overrides.allowlistHashes && overrides.allowlistHashes.length > 0) {
    await prisma.campaignAllowlistEntry.createMany({
      data: overrides.allowlistHashes.map((addressHash) => ({ campaignId: campaign.id, addressHash })),
    });
  }
  return campaign;
}

export const PAYMENT_ACTIVE_STATUSES = ["RESERVED", "PAYMENT_PENDING", "COMPLETED"] as const;

export function expectedPaymentStatus(status: "PENDING" | "SUCCEEDED" | "FAILED" | "EXPIRED"): PaymentStatus {
  return status;
}

export type { RequirementStatus };
