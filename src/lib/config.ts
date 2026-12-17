/**
 * Server-side configuration. Reads environment variables lazily so that the
 * module can be imported by tests that set env vars at runtime.
 */

export const SHANNONS_PER_CKB = 100_000_000n;

export const LIMITS = {
  /** Minimum reward per claimant: 0.01 CKB */
  minRewardShannons: 1_000_000n,
  /** Maximum reward per claimant: 1,000,000 CKB */
  maxRewardShannons: 100_000_000_000_000n,
  maxClaimants: 10_000,
  /** Minimum campaign lifetime buffer after creation: 5 minutes */
  minExpiryMs: 5 * 60 * 1000,
  maxExpiryMs: 365 * 24 * 60 * 60 * 1000,
  /** Fiber funding invoice lifetime bounds (seconds) */
  fundingInvoiceMinSeconds: 60,
  fundingInvoiceMaxSeconds: 30 * 60,
} as const;

export function getAuthSecret(): string {
  const secret = process.env.AUTH_SECRET;
  if (!secret || secret.length < 16) {
    throw new Error("AUTH_SECRET is not configured (need a long random string)");
  }
  return secret;
}

/**
 * Public origin of the app, resolved at runtime (server-side) so that hosted
 * platforms can inject their URL without rebuilding:
 *   1. APP_URL (explicit override, e.g. custom domain)
 *   2. RENDER_EXTERNAL_URL (set automatically by Render web services)
 *   3. NEXT_PUBLIC_APP_URL (local development / build-time default)
 */
export function getAppUrl(): string {
  const explicit = process.env.APP_URL?.trim();
  if (explicit) return explicit.replace(/\/$/, "");
  const renderUrl = process.env.RENDER_EXTERNAL_URL?.trim();
  if (renderUrl) return renderUrl.replace(/\/$/, "");
  return (process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000").replace(/\/$/, "");
}

export function getCkbRpcUrl(): string {
  return process.env.CKB_RPC_URL ?? "https://testnet.ckbapp.dev/";
}

export function getFiberRpcUrl(): string {
  return process.env.FIBER_RPC_URL ?? "http://127.0.0.1:8227";
}

/** Optional second testnet node used only by the hosted "Try it live" demo flow. */
export function getFiberDemoRpcUrl(): string | undefined {
  const url = process.env.FIBER_DEMO_RPC_URL?.trim();
  return url || undefined;
}

export function isDemoModeEnabled(): boolean {
  return process.env.ENABLE_DEMO_MODE === "true" && Boolean(getFiberDemoRpcUrl());
}

export function getFiberTimeoutMs(): number {
  return Number(process.env.FIBER_RPC_TIMEOUT_MS ?? 15000);
}

export function getPaymentPollTimeoutMs(): number {
  return Number(process.env.FIBER_PAYMENT_POLL_TIMEOUT_MS ?? 20000);
}

export function getReconcileGraceMs(): number {
  return Number(process.env.FIBER_PAYMENT_RECONCILE_GRACE_MS ?? 60000);
}

export function isTestWalletEnabled(): boolean {
  return process.env.ENABLE_TEST_WALLET === "true";
}

export type CkbNetwork = "testnet";
export function getCkbNetwork(): CkbNetwork {
  return "testnet";
}

export const EXPECTED_FIBER_CURRENCY = "Fibt" as const;
