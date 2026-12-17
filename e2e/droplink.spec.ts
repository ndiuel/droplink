import { randomBytes } from "node:crypto";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { FiberSDK } from "@ckb-ccc/fiber";
import { ccc } from "@ckb-ccc/core";

/**
 * End-to-end test against the real DropLink server, real PostgreSQL database,
 * and the two live Fiber testnet nodes (Node A = DropLink, Node B = test wallet/node).
 *
 * The test harness uses Node B's Fiber RPC only to simulate actions that happen in
 * a creator's / claimant's own wallet: paying the funding invoice and creating a
 * claimant invoice for the exact reward. DropLink itself only talks to Node A.
 */

const BASE_URL = process.env.E2E_BASE_URL ?? "http://localhost:3000";
const NODE_B_URL = process.env.FIBER_TEST_RPC_URL ?? "http://127.0.0.1:8237";
const SHANNONS = 100_000_000n;

// Testnet-only throwaway private keys used by the local "test wallet" signer.
const KEY_CREATOR = "0x" + "a1".repeat(32);
const KEY_CLAIMANT_1 = "0x" + "b1".repeat(32);
const KEY_CLAIMANT_2 = "0x" + "b2".repeat(32);
const KEY_CLAIMANT_3 = "0x" + "b3".repeat(32);
const KEY_NON_HOLDER = "0x" + "c1".repeat(32);
// This testnet key holds 100 cWBTC claimed from https://faucet-cwbtc.ckb.dev
const KEY_CWBTC_HOLDER = "0x" + "11".repeat(32);

const nodeB = new FiberSDK({ endpoint: NODE_B_URL, timeout: 15_000 });

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function payInvoiceFromNodeB(invoiceAddress: string): Promise<string> {
  const submitted = await nodeB.sendPayment({ invoice: invoiceAddress });
  for (let i = 0; i < 40; i++) {
    const p = await nodeB.getPayment({ paymentHash: submitted.paymentHash });
    if (p.status === "Success") return submitted.paymentHash;
    if (p.status === "Failed") throw new Error(`Funding payment from Node B failed: ${p.failedError ?? "unknown"}`);
    await sleep(1000);
  }
  throw new Error("Funding payment from Node B did not settle in time");
}

async function createNodeBInvoice(amountShannons: bigint, description: string) {
  const { invoiceAddress, invoice } = await nodeB.newInvoice({
    amount: amountShannons,
    currency: "Fibt",
    paymentPreimage: "0x" + randomBytes(32).toString("hex"),
    description,
    expiry: 900,
  });
  return { invoiceAddress, paymentHash: invoice.data.paymentHash };
}

async function connectTestWallet(page: Page, privateKey: string, opts?: { claimPage?: boolean }) {
  if (opts?.claimPage) {
    await page.getByTestId("claim-connect-btn").click();
  } else {
    // Header "Sign in" opens the wallet dialog (or the ConnectPanel button does).
    const headerSignIn = page.getByRole("button", { name: "Sign in", exact: true }).first();
    if (await headerSignIn.isVisible().catch(() => false)) {
      await headerSignIn.click();
    } else {
      await page.getByRole("button", { name: "Connect CKB wallet" }).first().click();
    }
  }
  const dialog = page.getByRole("dialog", { name: "Wallet and sign in" });
  await expect(dialog).toBeVisible();
  await dialog.getByTestId("test-wallet-key").fill(privateKey);
  await dialog.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(dialog).toBeHidden({ timeout: 30_000 });
}

/** Derive the canonical testnet address for a test private key (used for allowlists). */
async function addressForKey(privateKey: string): Promise<string> {
  const client = new ccc.ClientPublicTestnet({ url: process.env.CKB_RPC_URL ?? "https://testnet.ckbapp.dev/" });
  const signer = new ccc.SignerCkbPrivateKey(client, privateKey);
  return signer.getRecommendedAddress();
}

async function newPage(context: BrowserContext): Promise<Page> {
  const page = await context.newPage();
  page.on("pageerror", (err) => console.log("[pageerror]", err.stack ?? err.message));
  return page;
}

/** Waits for the funding page to confirm payment (auto-polling or manual check). */
async function waitForFunded(page: Page) {
  const checkBtn = page.getByRole("button", { name: "Check status now" });
  if (await checkBtn.isVisible().catch(() => false)) {
    await checkBtn.click({ timeout: 3000 }).catch(() => undefined);
  }
  await expect(page.getByRole("heading", { name: "Campaign funded" })).toBeVisible({ timeout: 30_000 });
}

test.describe.configure({ mode: "serial" });

test("complete journey: create, fund, share, claim x2, limit enforced, ledger + security", async ({ browser }) => {
  const runId = Date.now().toString(36);
  const title = `E2E Early Supporter Drop ${runId}`;
  const rewardCkb = "2";
  const maxClaimants = 2;
  const rewardShannons = BigInt(rewardCkb) * SHANNONS;

  // --- 1. Creator connects wallet and creates a campaign ---
  const creatorCtx = await browser.newContext({ baseURL: BASE_URL });
  await creatorCtx.grantPermissions(["clipboard-read", "clipboard-write"]);
  const creatorPage = await newPage(creatorCtx);

  await creatorPage.goto("/dashboard/campaigns/new");
  await expect(creatorPage.getByRole("heading", { name: "Connect your wallet to create a campaign" })).toBeVisible();
  await connectTestWallet(creatorPage, KEY_CREATOR);

  await expect(creatorPage.getByTestId("campaign-title")).toBeVisible();
  // Social rules are honestly gated when no provider credentials are configured.
  await expect(creatorPage.getByTestId("add-DISCORD_MEMBER")).toBeDisabled();
  await expect(creatorPage.getByTestId("add-TELEGRAM_MEMBER")).toBeDisabled();
  await expect(creatorPage.getByTestId("add-X_ACCOUNT")).toBeDisabled();
  await expect(creatorPage.getByTestId("add-X_FOLLOW")).toBeDisabled();
  await expect(creatorPage.getByTestId("add-ALLOWLIST")).toBeEnabled();
  await creatorPage.getByTestId("campaign-title").fill(title);
  await creatorPage.getByTestId("campaign-description").fill("A testnet reward drop for the people who try our beta early.");
  await creatorPage.getByTestId("campaign-reward").fill(rewardCkb);
  await creatorPage.getByTestId("campaign-max-claimants").fill(String(maxClaimants));
  await expect(creatorPage.getByTestId("total-funding")).toHaveText("4 CKB");
  await creatorPage.getByTestId("create-campaign-submit").click();

  await creatorPage.waitForURL(/\/dashboard\/campaigns\/[^/]+\/fund$/);
  const campaignId = creatorPage.url().match(/\/dashboard\/campaigns\/([^/]+)\/fund$/)![1];

  // --- 2. Funding page generates a real Fiber invoice; harness pays it via Node B ---
  await expect(creatorPage.getByTestId("funding-invoice")).toBeVisible({ timeout: 30_000 });
  await expect(creatorPage.getByTestId("funding-amount")).toHaveText("4 CKB");
  const fundingInvoice = (await creatorPage.getByTestId("funding-invoice").innerText()).trim();
  expect(fundingInvoice.length).toBeGreaterThan(20);

  await payInvoiceFromNodeB(fundingInvoice);
  await waitForFunded(creatorPage);
  await creatorPage.getByRole("button", { name: "Open campaign" }).click();
  await creatorPage.waitForURL(new RegExp(`/dashboard/campaigns/${campaignId}$`));

  // --- 3. Campaign detail shows live state and a copyable share link ---
  const shareUrl = (await creatorPage.getByTestId("share-url").innerText()).trim();
  expect(shareUrl).toMatch(new RegExp(`^${BASE_URL.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/c/[A-Za-z0-9_-]+$`));
  const slug = shareUrl.split("/c/")[1];
  await expect(creatorPage.getByTestId("campaign-status")).toContainText("Active");
  await expect(creatorPage.getByTestId("completed-count")).toHaveText("0");
  await expect(creatorPage.getByTestId("remaining-pool")).toHaveText("4 CKB");
  await expect(creatorPage.getByTestId("distributed-amount")).toHaveText("0 CKB");

  await creatorPage.getByRole("button", { name: "Copy link" }).click();
  await expect.poll(() => creatorPage.evaluate(() => navigator.clipboard.readText())).toBe(shareUrl);

  // --- 4. Claimant 1 opens the public link, signs in, passes eligibility, submits a Fiber invoice ---
  const c1Ctx = await browser.newContext({ baseURL: BASE_URL });
  const c1Page = await newPage(c1Ctx);
  await c1Page.goto(`/c/${slug}`);
  await expect(c1Page.getByTestId("campaign-title")).toHaveText(title);
  await expect(c1Page.getByTestId("reward-amount")).toHaveText("2 CKB");
  await expect(c1Page.getByTestId("slots-left")).toHaveText("2 of 2 left");

  await connectTestWallet(c1Page, KEY_CLAIMANT_1, { claimPage: true });
  await expect(c1Page.getByTestId("claim-form")).toBeVisible({ timeout: 30_000 });
  await expect(c1Page.getByTestId("claim-form")).toContainText("Eligible to claim");

  const inv1 = await createNodeBInvoice(rewardShannons, "E2E claimant 1 reward");
  await c1Page.getByTestId("claim-invoice").fill(inv1.invoiceAddress);
  await c1Page.getByTestId("claim-submit").click();
  await expect(c1Page.getByTestId("claim-success")).toBeVisible({ timeout: 60_000 });
  await expect(c1Page.getByTestId("claim-success")).toContainText("Reward sent");
  await expect(c1Page.getByTestId("claim-success")).toContainText("2 CKB");

  // Confirm at Node B that the claimant's invoice really was paid on Fiber testnet.
  const inv1Status = await nodeB.getInvoice({ paymentHash: inv1.paymentHash });
  expect(inv1Status.status).toBe("Paid");

  // --- 5. Dashboard updates after the first claim ---
  await creatorPage.reload();
  await expect(creatorPage.getByTestId("completed-count")).toHaveText("1");
  await expect(creatorPage.getByTestId("remaining-pool")).toHaveText("2 CKB");
  await expect(creatorPage.getByTestId("distributed-amount")).toHaveText("2 CKB");
  await expect(creatorPage.getByTestId("campaign-status")).toContainText("Active");
  await expect(creatorPage.locator("[data-testid^='claim-row-']")).toHaveCount(1);
  await expect(creatorPage.locator("[data-testid^='claim-row-']").first()).toContainText("Completed");

  // --- 6. Second claimant can claim the remaining slot ---
  const c2Ctx = await browser.newContext({ baseURL: BASE_URL });
  const c2Page = await newPage(c2Ctx);
  await c2Page.goto(`/c/${slug}`);
  await expect(c2Page.getByTestId("slots-left")).toHaveText("1 of 2 left");
  await connectTestWallet(c2Page, KEY_CLAIMANT_2, { claimPage: true });
  await expect(c2Page.getByTestId("claim-form")).toBeVisible({ timeout: 30_000 });
  const inv2 = await createNodeBInvoice(rewardShannons, "E2E claimant 2 reward");
  await c2Page.getByTestId("claim-invoice").fill(inv2.invoiceAddress);
  await c2Page.getByTestId("claim-submit").click();
  await expect(c2Page.getByTestId("claim-success")).toBeVisible({ timeout: 60_000 });
  const inv2Status = await nodeB.getInvoice({ paymentHash: inv2.paymentHash });
  expect(inv2Status.status).toBe("Paid");

  // Same claimant cannot claim a second time (direct API call, bypassing the UI).
  const invDup = await createNodeBInvoice(rewardShannons, "E2E duplicate claim");
  const dupRes = await c2Ctx.request.post(`/api/campaigns/${slug}/claims`, {
    data: { invoice: invDup.invoiceAddress },
  });
  expect(dupRes.status()).toBe(409);
  expect((await dupRes.json()).error.code).toBe("ALREADY_CLAIMED");

  // --- 7. Campaign completes and no additional claimant can claim ---
  await creatorPage.reload();
  await expect(creatorPage.getByTestId("completed-count")).toHaveText("2");
  await expect(creatorPage.getByTestId("remaining-pool")).toHaveText("0 CKB");
  await expect(creatorPage.getByTestId("distributed-amount")).toHaveText("4 CKB");
  await expect(creatorPage.getByTestId("campaign-status")).toContainText("Completed");
  await expect(creatorPage.locator("[data-testid^='claim-row-']")).toHaveCount(2);

  const c3Ctx = await browser.newContext({ baseURL: BASE_URL });
  const c3Page = await newPage(c3Ctx);
  await c3Page.goto(`/c/${slug}`);
  await expect(c3Page.getByTestId("campaign-card")).toContainText("Completed");
  // Claims are closed for a third visitor: closed notice and no claim form (only "view existing claim" is offered).
  await expect(c3Page.getByTestId("claim-closed")).toBeVisible();
  await expect(c3Page.getByTestId("claim-form")).toHaveCount(0);

  // Direct API bypass without a session: rejected.
  const anon = await browser.newContext({ baseURL: BASE_URL });
  const anonRes = await anon.request.post(`/api/campaigns/${slug}/claims`, {
    data: { invoice: invDup.invoiceAddress },
  });
  expect(anonRes.status()).toBe(401);
  expect((await anonRes.json()).error.code).toBe("UNAUTHORIZED");

  // Direct API bypass with a valid signed-in session for a third wallet: rejected because the drop is full.
  await c3Page.goto("/dashboard");
  await connectTestWallet(c3Page, KEY_CLAIMANT_3);
  await expect(c3Page.getByRole("heading", { name: "Dashboard", exact: true })).toBeVisible();
  const inv3 = await createNodeBInvoice(rewardShannons, "E2E claimant 3 attempt");
  const c3Res = await c3Ctx.request.post(`/api/campaigns/${slug}/claims`, {
    data: { invoice: inv3.invoiceAddress },
  });
  expect(c3Res.status()).toBe(409);
  expect((await c3Res.json()).error.code).toBe("SLOT_UNAVAILABLE");
  // The rejected invoice must never be paid.
  expect((await nodeB.getInvoice({ paymentHash: inv3.paymentHash })).status).toBe("Open");

  // --- 8. Unauthorized modifications & data isolation via direct API calls ---
  const c1FundingAttempt = await c1Ctx.request.post(`/api/campaigns/${campaignId}/funding-invoice`);
  expect(c1FundingAttempt.status()).toBe(403);
  expect((await c1FundingAttempt.json()).error.code).toBe("FORBIDDEN");
  const c1FundingStatus = await c1Ctx.request.post(`/api/campaigns/${campaignId}/funding-status`);
  expect(c1FundingStatus.status()).toBe(403);
  const c1DetailAttempt = await c1Ctx.request.get(`/api/campaigns/${campaignId}`);
  expect(c1DetailAttempt.status()).toBe(403);

  // Wrong-amount / malformed invoice attempts are rejected server-side with no state change.
  const badAmount = await c3Ctx.request.post(`/api/campaigns/${slug}/claims`, { data: { invoice: "fibt1garbage" } });
  expect([400, 409]).toContain(badAmount.status());

  // --- 9. Transaction history shows funding in + reward outs with references ---
  await creatorPage.goto("/dashboard/transactions");
  await expect(creatorPage.getByRole("heading", { name: "Transactions" })).toBeVisible();
  const ledgerText = await creatorPage.locator("section").innerText();
  expect(ledgerText).toContain("Funding in");
  expect(ledgerText).toContain("Reward out");
  expect(ledgerText).toContain(title);

  await creatorCtx.close();
  await c1Ctx.close();
  await c2Ctx.close();
  await c3Ctx.close();
  await anon.close();
});

test("token-hold eligibility: on-chain cWBTC balance gates the claim", async ({ browser }) => {
  test.setTimeout(300_000);
  const runId = Date.now().toString(36);
  const title = `E2E cWBTC Holders Drop ${runId}`;
  const rewardCkb = "1";
  const rewardShannons = BigInt(rewardCkb) * SHANNONS;

  // Creator makes a token-gated campaign (1 slot, hold >= 1 cWBTC).
  const creatorCtx = await browser.newContext({ baseURL: BASE_URL });
  const creatorPage = await newPage(creatorCtx);
  await creatorPage.goto("/dashboard/campaigns/new");
  await connectTestWallet(creatorPage, KEY_CREATOR);
  await expect(creatorPage.getByTestId("campaign-title")).toBeVisible();

  await creatorPage.getByTestId("campaign-title").fill(title);
  await creatorPage.getByTestId("campaign-description").fill("Only wallets holding at least 1 cWBTC on testnet can claim this drop.");
  await creatorPage.getByTestId("campaign-reward").fill(rewardCkb);
  await creatorPage.getByTestId("campaign-max-claimants").fill("1");
  await creatorPage.getByTestId("add-UDT_HOLD").click();
  await expect(creatorPage.getByTestId("requirement-UDT_HOLD")).toBeVisible();
  await creatorPage.getByTestId("udt-min-amount").fill("1");
  await expect(creatorPage.getByTestId("total-funding")).toHaveText("1 CKB");
  await creatorPage.getByTestId("create-campaign-submit").click();

  await creatorPage.waitForURL(/\/dashboard\/campaigns\/[^/]+\/fund$/);
  const campaignId = creatorPage.url().match(/\/dashboard\/campaigns\/([^/]+)\/fund$/)![1];
  await expect(creatorPage.getByTestId("funding-invoice")).toBeVisible({ timeout: 30_000 });
  const fundingInvoice = (await creatorPage.getByTestId("funding-invoice").innerText()).trim();
  await payInvoiceFromNodeB(fundingInvoice);
  await waitForFunded(creatorPage);
  await creatorPage.getByRole("button", { name: "Open campaign" }).click();
  await creatorPage.waitForURL(new RegExp(`/dashboard/campaigns/${campaignId}$`));
  const shareUrl = (await creatorPage.getByTestId("share-url").innerText()).trim();
  const slug = shareUrl.split("/c/")[1];

  // The public page displays the requirement and on-chain balance details for a wallet with 0 cWBTC.
  const nonHolderCtx = await browser.newContext({ baseURL: BASE_URL });
  const nonHolderPage = await newPage(nonHolderCtx);
  await nonHolderPage.goto(`/c/${slug}`);
  await expect(nonHolderPage.getByTestId("campaign-eligibility")).toContainText("Hold at least 1 cWBTC");
  await connectTestWallet(nonHolderPage, KEY_NON_HOLDER, { claimPage: true });
  await expect(nonHolderPage.getByTestId("eligibility-checklist")).toBeVisible({ timeout: 40_000 });
  const tokenRow = nonHolderPage.getByTestId("elig-UDT_HOLD");
  await expect(tokenRow).toHaveAttribute("data-status", "ineligible");
  await expect(tokenRow).toContainText("Not met");
  await expect(tokenRow).toContainText("Required: 1 cWBTC");
  await expect(tokenRow).toContainText("In this wallet: 0 cWBTC");
  await expect(nonHolderPage.getByTestId("claim-form")).toHaveCount(0);

  // Direct API claim from the non-holder wallet is rejected server-side too.
  const blockedInvoice = await createNodeBInvoice(rewardShannons, "E2E blocked claim");
  const blockedRes = await nonHolderCtx.request.post(`/api/campaigns/${slug}/claims`, {
    data: { invoice: blockedInvoice.invoiceAddress },
  });
  expect(blockedRes.status()).toBe(403);
  expect((await blockedRes.json()).error.code).toBe("NOT_ELIGIBLE");

  // The wallet that holds 100 cWBTC passes the on-chain check and gets paid through Fiber.
  const holderCtx = await browser.newContext({ baseURL: BASE_URL });
  const holderPage = await newPage(holderCtx);
  await holderPage.goto(`/c/${slug}`);
  await connectTestWallet(holderPage, KEY_CWBTC_HOLDER, { claimPage: true });
  await expect(holderPage.getByTestId("claim-form")).toBeVisible({ timeout: 40_000 });
  await expect(holderPage.getByTestId("elig-UDT_HOLD")).toHaveAttribute("data-status", "eligible");
  await expect(holderPage.getByTestId("claim-form")).toContainText("100 cWBTC");
  const inv = await createNodeBInvoice(rewardShannons, "E2E cWBTC holder reward");
  await holderPage.getByTestId("claim-invoice").fill(inv.invoiceAddress);
  await holderPage.getByTestId("claim-submit").click();
  await expect(holderPage.getByTestId("claim-success")).toBeVisible({ timeout: 60_000 });
  expect((await nodeB.getInvoice({ paymentHash: inv.paymentHash })).status).toBe("Paid");

  await creatorPage.reload();
  await expect(creatorPage.getByTestId("completed-count")).toHaveText("1");
  await expect(creatorPage.getByTestId("campaign-status")).toContainText("Completed");

  await creatorCtx.close();
  await nonHolderCtx.close();
  await holderCtx.close();
});

test("Spore NFT eligibility: live on-chain Spore ownership gates the claim", async ({ browser }) => {
  test.setTimeout(300_000);
  const title = `E2E Spore Holders Drop ${Date.now().toString(36)}`;
  const rewardShannons = BigInt(SHANNONS);

  const creatorCtx = await browser.newContext({ baseURL: BASE_URL });
  const creatorPage = await newPage(creatorCtx);
  await creatorPage.goto("/dashboard/campaigns/new");
  await connectTestWallet(creatorPage, KEY_CREATOR);
  await expect(creatorPage.getByTestId("campaign-title")).toBeVisible();

  await creatorPage.getByTestId("campaign-title").fill(title);
  await creatorPage.getByTestId("campaign-description").fill("Only wallets holding at least one Spore NFT on CKB testnet can claim this drop.");
  await creatorPage.getByTestId("campaign-reward").fill("1");
  await creatorPage.getByTestId("campaign-max-claimants").fill("1");
  await creatorPage.getByTestId("add-NFT").click();
  await expect(creatorPage.getByTestId("spore-cluster-id")).toBeVisible();
  await expect(creatorPage.getByTestId("total-funding")).toHaveText("1 CKB");
  await creatorPage.getByTestId("create-campaign-submit").click();

  await creatorPage.waitForURL(/\/dashboard\/campaigns\/[^/]+\/fund$/);
  const campaignId = creatorPage.url().match(/\/dashboard\/campaigns\/([^/]+)\/fund$/)![1];
  await expect(creatorPage.getByTestId("funding-invoice")).toBeVisible({ timeout: 30_000 });
  const fundingInvoice = (await creatorPage.getByTestId("funding-invoice").innerText()).trim();
  await payInvoiceFromNodeB(fundingInvoice);
  await waitForFunded(creatorPage);
  await creatorPage.getByRole("button", { name: "Open campaign" }).click();
  await creatorPage.waitForURL(new RegExp(`/dashboard/campaigns/${campaignId}$`));
  const shareUrl = (await creatorPage.getByTestId("share-url").innerText()).trim();
  const slug = shareUrl.split("/c/")[1];
  await expect(creatorPage.getByTestId("campaign-requirements")).toContainText("Hold at least 1 Spore NFT");

  // Wallet with no Spores is rejected by the live Spore indexer query.
  const nonHolderCtx = await browser.newContext({ baseURL: BASE_URL });
  const nonHolderPage = await newPage(nonHolderCtx);
  await nonHolderPage.goto(`/c/${slug}`);
  await expect(nonHolderPage.getByTestId("campaign-eligibility")).toContainText("Spore NFT");
  await connectTestWallet(nonHolderPage, KEY_CLAIMANT_1, { claimPage: true });
  await expect(nonHolderPage.getByTestId("eligibility-checklist")).toBeVisible({ timeout: 45_000 });
  await expect(nonHolderPage.getByTestId("elig-SPORE_HOLD")).toHaveAttribute("data-status", "ineligible");
  await expect(nonHolderPage.getByTestId("claim-form")).toHaveCount(0);
  const blockedInvoice = await createNodeBInvoice(rewardShannons, "E2E non-spore claim");
  const blockedRes = await nonHolderCtx.request.post(`/api/campaigns/${slug}/claims`, {
    data: { invoice: blockedInvoice.invoiceAddress },
  });
  expect(blockedRes.status()).toBe(403);
  expect((await blockedRes.json()).error.code).toBe("NOT_ELIGIBLE");

  // The known testnet holder wallet owns Spore NFTs, passes, and gets paid through Fiber.
  const holderCtx = await browser.newContext({ baseURL: BASE_URL });
  const holderPage = await newPage(holderCtx);
  await holderPage.goto(`/c/${slug}`);
  await connectTestWallet(holderPage, KEY_CWBTC_HOLDER, { claimPage: true });
  await expect(holderPage.getByTestId("claim-form")).toBeVisible({ timeout: 45_000 });
  await expect(holderPage.getByTestId("elig-SPORE_HOLD")).toHaveAttribute("data-status", "eligible");
  const inv = await createNodeBInvoice(rewardShannons, "E2E spore holder reward");
  await holderPage.getByTestId("claim-invoice").fill(inv.invoiceAddress);
  await holderPage.getByTestId("claim-submit").click();
  await expect(holderPage.getByTestId("claim-success")).toBeVisible({ timeout: 60_000 });
  expect((await nodeB.getInvoice({ paymentHash: inv.paymentHash })).status).toBe("Paid");

  await creatorPage.reload();
  await expect(creatorPage.getByTestId("completed-count")).toHaveText("1");
  await expect(creatorPage.getByTestId("campaign-status")).toContainText("Completed");

  await creatorCtx.close();
  await nonHolderCtx.close();
  await holderCtx.close();
});

test("allowlist + custom UDT script (any token, manual script entry) gate a claim", async ({ browser }) => {
  test.setTimeout(300_000);
  const runId = Date.now().toString(36);
  const title = `E2E Allowlist x Custom UDT ${runId}`;
  const rewardShannons = BigInt(SHANNONS);
  const claimant1Address = await addressForKey(KEY_CLAIMANT_1);
  const holderAddress = await addressForKey(KEY_CWBTC_HOLDER);

  // Creator builds a 2-slot campaign requiring BOTH an allowlist entry AND >= 1 cWBTC (entered as a custom UDT script).
  const creatorCtx = await browser.newContext({ baseURL: BASE_URL });
  const creatorPage = await newPage(creatorCtx);
  await creatorPage.goto("/dashboard/campaigns/new");
  await connectTestWallet(creatorPage, KEY_CREATOR);
  await expect(creatorPage.getByTestId("campaign-title")).toBeVisible();

  await creatorPage.getByTestId("campaign-title").fill(title);
  await creatorPage.getByTestId("campaign-description").fill("Only allowlisted wallets that also hold at least 1 cWBTC can claim.");
  await creatorPage.getByTestId("campaign-reward").fill("1");
  await creatorPage.getByTestId("campaign-max-claimants").fill("2");

  // Requirement 1: custom UDT type script (cWBTC entered manually, not via the preset select).
  await creatorPage.getByTestId("add-UDT_HOLD").click();
  await creatorPage.getByTestId("udt-token-mode").selectOption("__custom__");
  await creatorPage.getByTestId("udt-symbol").fill("cWBTC");
  await creatorPage.getByLabel("Code hash").fill("0x25c29dc317811a6f6f3985a7a9ebc4838bd388d19d0feeecf0bcd60f6c0975bb");
  await creatorPage
    .getByLabel("Args")
    .fill("0x9a1086531ed6dc69e0bd44cef5278e03faf3015b31aff60b08fb87663ce8507100000000");
  await creatorPage.getByTestId("udt-min-amount").fill("1");

  // Requirement 2: wallet allowlist (claimant 1 without cWBTC, and the cWBTC holder).
  await creatorPage.getByTestId("add-ALLOWLIST").click();
  await creatorPage
    .getByTestId("allowlist-addresses")
    .fill(`${claimant1Address}\n${holderAddress}`);
  await expect(creatorPage.getByTestId("requirement-ALLOWLIST")).toContainText("2 addresses");
  await expect(creatorPage.getByTestId("total-funding")).toHaveText("2 CKB");

  // Validation rejects a bogus custom script before creating anything.
  await creatorPage.getByLabel("Code hash").fill("0x" + "00".repeat(32));
  await creatorPage.getByTestId("create-campaign-submit").click();
  await expect(creatorPage.getByTestId("create-error")).toContainText(/No live cells exist/, { timeout: 30_000 });
  await creatorPage.getByLabel("Code hash").fill("0x25c29dc317811a6f6f3985a7a9ebc4838bd388d19d0feeecf0bcd60f6c0975bb");
  await creatorPage.getByTestId("create-campaign-submit").click();

  await creatorPage.waitForURL(/\/dashboard\/campaigns\/[^/]+\/fund$/);
  const campaignId = creatorPage.url().match(/\/dashboard\/campaigns\/([^/]+)\/fund$/)![1];
  await expect(creatorPage.getByTestId("funding-invoice")).toBeVisible({ timeout: 30_000 });
  const fundingInvoice = (await creatorPage.getByTestId("funding-invoice").innerText()).trim();
  await payInvoiceFromNodeB(fundingInvoice);
  await waitForFunded(creatorPage);
  await creatorPage.getByRole("button", { name: "Open campaign" }).click();
  await creatorPage.waitForURL(new RegExp(`/dashboard/campaigns/${campaignId}$`));
  const shareUrl = (await creatorPage.getByTestId("share-url").innerText()).trim();
  const slug = shareUrl.split("/c/")[1];
  await expect(creatorPage.getByTestId("campaign-requirements")).toContainText("Hold at least 1 cWBTC");
  await expect(creatorPage.getByTestId("campaign-requirements")).toContainText("allowlist (2 addresses)");

  // Claimant 1 is allowlisted but holds 0 cWBTC: allowlist passes, token requirement fails, form stays hidden.
  const c1Ctx = await browser.newContext({ baseURL: BASE_URL });
  const c1Page = await newPage(c1Ctx);
  await c1Page.goto(`/c/${slug}`);
  await expect(c1Page.getByTestId("campaign-eligibility")).toContainText("Hold at least 1 cWBTC");
  await expect(c1Page.getByTestId("campaign-eligibility")).toContainText("allowlist (2 addresses)");
  await connectTestWallet(c1Page, KEY_CLAIMANT_1, { claimPage: true });
  await expect(c1Page.getByTestId("eligibility-checklist")).toBeVisible({ timeout: 40_000 });
  await expect(c1Page.getByTestId("elig-ALLOWLIST")).toHaveAttribute("data-status", "eligible");
  await expect(c1Page.getByTestId("elig-UDT_HOLD")).toHaveAttribute("data-status", "ineligible");
  await expect(c1Page.getByTestId("claim-form")).toHaveCount(0);

  // A wallet that is not on the allowlist sees the allowlist requirement fail.
  const outsiderCtx = await browser.newContext({ baseURL: BASE_URL });
  const outsiderPage = await newPage(outsiderCtx);
  await outsiderPage.goto(`/c/${slug}`);
  await connectTestWallet(outsiderPage, KEY_CLAIMANT_3, { claimPage: true });
  await expect(outsiderPage.getByTestId("eligibility-checklist")).toBeVisible({ timeout: 40_000 });
  await expect(outsiderPage.getByTestId("elig-ALLOWLIST")).toHaveAttribute("data-status", "ineligible");
  await expect(outsiderPage.getByTestId("elig-UDT_HOLD")).toHaveAttribute("data-status", "ineligible");
  const outsideInvoice = await createNodeBInvoice(rewardShannons, "E2E outsider claim");
  const outsideRes = await outsiderCtx.request.post(`/api/campaigns/${slug}/claims`, {
    data: { invoice: outsideInvoice.invoiceAddress },
  });
  expect(outsideRes.status()).toBe(403);
  const outsideErr = await outsideRes.json();
  expect(outsideErr.error.code).toBe("NOT_ELIGIBLE");
  expect(outsideErr.error.details.failed.length).toBe(2);

  // The allowlisted wallet holding 100 cWBTC passes both requirements and gets paid through Fiber.
  const holderCtx = await browser.newContext({ baseURL: BASE_URL });
  const holderPage = await newPage(holderCtx);
  await holderPage.goto(`/c/${slug}`);
  await connectTestWallet(holderPage, KEY_CWBTC_HOLDER, { claimPage: true });
  await expect(holderPage.getByTestId("claim-form")).toBeVisible({ timeout: 40_000 });
  await expect(holderPage.getByTestId("elig-ALLOWLIST")).toHaveAttribute("data-status", "eligible");
  await expect(holderPage.getByTestId("elig-UDT_HOLD")).toHaveAttribute("data-status", "eligible");
  const inv = await createNodeBInvoice(rewardShannons, "E2E allowlist+custom-UDT reward");
  await holderPage.getByTestId("claim-invoice").fill(inv.invoiceAddress);
  await holderPage.getByTestId("claim-submit").click();
  await expect(holderPage.getByTestId("claim-success")).toBeVisible({ timeout: 60_000 });
  expect((await nodeB.getInvoice({ paymentHash: inv.paymentHash })).status).toBe("Paid");

  await creatorPage.reload();
  await expect(creatorPage.getByTestId("completed-count")).toHaveText("1");
  await expect(creatorPage.getByTestId("remaining-pool")).toHaveText("1 CKB");

  await creatorCtx.close();
  await c1Ctx.close();
  await outsiderCtx.close();
  await holderCtx.close();
});
