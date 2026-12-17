import { randomBytes } from "node:crypto";
import { FiberSDK, type CkbInvoice, type PaymentSessionStatus } from "@ckb-ccc/fiber";
import { EXPECTED_FIBER_CURRENCY, getFiberDemoRpcUrl, getFiberRpcUrl, getFiberTimeoutMs } from "../config";

export type FiberInvoiceView = {
  invoiceAddress: string;
  paymentHash: string;
  currency: string;
  /** Amount in shannons (null when the invoice has no amount) */
  amount: bigint | null;
  /** True when the invoice pays a UDT instead of native CKB */
  hasUdt: boolean;
  description?: string;
  /** Invoice creation time (ms since epoch), as encoded in the invoice */
  timestampMs: number;
  /** Relative expiry in seconds (undefined when the invoice carries none) */
  expirySeconds?: number;
  /** Absolute expiry (ms since epoch) */
  expiresAtMs?: number;
};

export type FiberPaymentView = {
  paymentHash: string;
  status: PaymentSessionStatus;
  fee: bigint;
  failedError?: string;
};

export type FiberNodeInfoView = {
  version: string;
  pubkey: string;
  peersCount: number;
  channelCount: number;
  pendingChannelCount: number;
};

/** Raised when the Fiber node has no invoice/payment session for a hash. */
export class FiberNotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FiberNotFoundError";
  }
}

export interface FiberAdapter {
  getNodeInfo(): Promise<FiberNodeInfoView>;
  createInvoice(params: {
    amount: bigint;
    description: string;
    expirySeconds: number;
  }): Promise<{ invoiceAddress: string; paymentHash: string; expiresAtMs: number }>;
  parseInvoice(invoiceAddress: string): Promise<FiberInvoiceView>;
  getInvoiceStatus(paymentHash: string): Promise<{ status: string }>;
  sendPayment(invoiceAddress: string): Promise<FiberPaymentView>;
  getPayment(paymentHash: string): Promise<FiberPaymentView>;
}

function isNotFoundMessage(message: string): boolean {
  return /not found/i.test(message);
}

function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** Extract a readable value from Fiber's string-like hex fields and attribute list. */
function normalizeInvoice(invoiceAddress: string, invoice: CkbInvoice): FiberInvoiceView {
  let description: string | undefined;
  let expirySeconds: number | undefined;
  let hasUdt = false;

  for (const attr of invoice.data.attrs) {
    if ("description" in attr) description = attr.description;
    if ("expiryTime" in attr) expirySeconds = Number(BigInt(attr.expiryTime));
    if ("udtScript" in attr) hasUdt = true;
  }

  const timestampMs = Number(BigInt(invoice.data.timestamp));
  const expiresAtMs =
    expirySeconds !== undefined && Number.isFinite(expirySeconds)
      ? timestampMs + expirySeconds * 1000
      : undefined;

  return {
    invoiceAddress,
    paymentHash: invoice.data.paymentHash,
    currency: invoice.currency,
    amount: invoice.amount ? BigInt(invoice.amount) : null,
    hasUdt,
    description,
    timestampMs,
    expirySeconds,
    expiresAtMs,
  };
}

function normalizePayment(p: {
  paymentHash: string;
  status: PaymentSessionStatus;
  fee?: string;
  failedError?: string;
}): FiberPaymentView {
  return {
    paymentHash: p.paymentHash,
    status: p.status,
    fee: p.fee ? BigInt(p.fee) : 0n,
    failedError: p.failedError,
  };
}

/**
 * Official-SDK-backed Fiber adapter. Wraps @ckb-ccc/fiber's FiberSDK (Fiber v0.10.1 RPC).
 * The RPC endpoint is server-only; it is never sent to the browser.
 */
export class FiberSdkAdapter implements FiberAdapter {
  private readonly sdk: FiberSDK;

  constructor(params?: { endpoint?: string; timeoutMs?: number }) {
    this.sdk = new FiberSDK({
      endpoint: params?.endpoint ?? getFiberRpcUrl(),
      timeout: params?.timeoutMs ?? getFiberTimeoutMs(),
    });
  }

  async getNodeInfo(): Promise<FiberNodeInfoView> {
    const info = await this.sdk.getNodeInfo();
    return {
      version: info.version,
      pubkey: info.pubkey,
      peersCount: Number(BigInt(info.peersCount)),
      channelCount: Number(BigInt(info.channelCount)),
      pendingChannelCount: Number(BigInt(info.pendingChannelCount)),
    };
  }

  async createInvoice(params: {
    amount: bigint;
    description: string;
    expirySeconds: number;
  }): Promise<{ invoiceAddress: string; paymentHash: string; expiresAtMs: number }> {
    const preimage = "0x" + randomBytes(32).toString("hex");
    const result = await this.sdk.newInvoice({
      amount: params.amount,
      currency: EXPECTED_FIBER_CURRENCY,
      paymentPreimage: preimage,
      description: params.description,
      expiry: params.expirySeconds,
    });
    const view = normalizeInvoice(result.invoiceAddress, result.invoice);
    return {
      invoiceAddress: result.invoiceAddress,
      paymentHash: view.paymentHash,
      expiresAtMs: view.expiresAtMs ?? Date.now() + params.expirySeconds * 1000,
    };
  }

  async parseInvoice(invoiceAddress: string): Promise<FiberInvoiceView> {
    const invoice = await this.sdk.parseInvoice({ invoice: invoiceAddress });
    return normalizeInvoice(invoiceAddress, invoice);
  }

  async getInvoiceStatus(paymentHash: string): Promise<{ status: string }> {
    try {
      const res = await this.sdk.getInvoice({ paymentHash });
      return { status: res.status };
    } catch (e) {
      const msg = errorMessage(e);
      if (isNotFoundMessage(msg)) throw new FiberNotFoundError(msg);
      throw e;
    }
  }

  async sendPayment(invoiceAddress: string): Promise<FiberPaymentView> {
    const res = await this.sdk.sendPayment({ invoice: invoiceAddress });
    return normalizePayment(res);
  }

  async getPayment(paymentHash: string): Promise<FiberPaymentView> {
    try {
      const res = await this.sdk.getPayment({ paymentHash });
      return normalizePayment(res);
    } catch (e) {
      const msg = errorMessage(e);
      if (isNotFoundMessage(msg)) throw new FiberNotFoundError(msg);
      throw e;
    }
  }
}

let defaultAdapter: FiberAdapter | undefined;

export function getFiberAdapter(): FiberAdapter {
  if (!defaultAdapter) defaultAdapter = new FiberSdkAdapter();
  return defaultAdapter;
}

let defaultDemoAdapter: FiberAdapter | undefined;

/** Second testnet node used by the demo wallet ("Try it live") — server-side only. */
export function getDemoFiberAdapter(): FiberAdapter {
  if (!defaultDemoAdapter) {
    const endpoint = getFiberDemoRpcUrl();
    if (!endpoint) throw new Error("FIBER_DEMO_RPC_URL is not configured");
    defaultDemoAdapter = new FiberSdkAdapter({ endpoint });
  }
  return defaultDemoAdapter;
}

/** Replace the adapter in tests. Pass undefined to reset to the real SDK adapter. */
export function setFiberAdapterForTests(adapter: FiberAdapter | undefined): void {
  defaultAdapter = adapter;
}

/** Replace the demo adapter in tests. Pass undefined to reset to the real SDK adapter. */
export function setDemoFiberAdapterForTests(adapter: FiberAdapter | undefined): void {
  defaultDemoAdapter = adapter;
}

export function getFiberErrorMessage(e: unknown): string {
  return errorMessage(e);
}
