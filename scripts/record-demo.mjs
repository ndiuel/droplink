/**
 * Records the DropLink product demo video against the running app + live CKB/Fiber testnet.
 *
 * Prerequisites:
 *   - production app running at http://localhost:3000 (with NEXT_PUBLIC_ENABLE_TEST_WALLET=true)
 *   - Fiber Node B RPC at http://127.0.0.1:8237 (pays the funding invoice, creates claimant invoice)
 *   - the cWBTC/Spore holder test wallet (0x1111…1111) holds cWBTC on testnet (see docs/FIBER_NODE_SETUP.md)
 *   - narration audio already generated with scripts/make-demo-audio.ps1
 *
 * Output: docs/demo/raw.webm + docs/demo/timeline.json (used by scripts/build-demo-video.mjs)
 */
import { chromium } from "@playwright/test";
import { FiberSDK } from "@ckb-ccc/fiber";
import { ccc } from "@ckb-ccc/core";
import { PrismaClient } from "@prisma/client";
import fs from "node:fs";
import path from "node:path";

const BASE = process.env.DEMO_BASE_URL ?? "http://localhost:3000";
const NODE_B = process.env.FIBER_TEST_RPC_URL ?? "http://127.0.0.1:8237";
const KEY_CREATOR = "0x" + "a1".repeat(32);
const KEY_HOLDER = "0x" + "11".repeat(32);
const SHANNONS = 100_000_000n;

const root = process.cwd();
const demoDir = path.join(root, "docs", "demo");
const framesDir = path.join(demoDir, "frames");
fs.rmSync(framesDir, { recursive: true, force: true });
fs.rmSync(path.join(demoDir, "raw"), { recursive: true, force: true });
fs.mkdirSync(framesDir, { recursive: true });

const narration = JSON.parse(fs.readFileSync(path.join(demoDir, "narration.json"), "utf8"));
const durations = JSON.parse(fs.readFileSync(path.join(demoDir, "durations.json"), "utf8"));
const nodeB = new FiberSDK({ endpoint: NODE_B, timeout: 15_000 });
const prisma = new PrismaClient();

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function deriveAddress(key) {
  const client = new ccc.ClientPublicTestnet({ url: process.env.CKB_RPC_URL ?? "https://testnet.ckbapp.dev/" });
  return new ccc.SignerCkbPrivateKey(client, key).getRecommendedAddress();
}

async function payFromNodeB(invoiceAddress) {
  const submitted = await nodeB.sendPayment({ invoice: invoiceAddress });
  for (let i = 0; i < 40; i++) {
    const p = await nodeB.getPayment({ paymentHash: submitted.paymentHash });
    if (p.status === "Success") return;
    if (p.status === "Failed") throw new Error(`Node B payment failed: ${p.failedError}`);
    await sleep(1000);
  }
  throw new Error("Node B payment did not settle");
}

async function createNodeBInvoice(amount, description) {
  const { invoiceAddress, invoice } = await nodeB.newInvoice({
    amount,
    currency: "Fibt",
    paymentPreimage: "0x" + (await import("node:crypto")).randomBytes(32).toString("hex"),
    description,
    expiry: 900,
  });
  return { invoiceAddress, paymentHash: invoice.data.paymentHash };
}

const OVERLAY_CSS = `
#__demo_cursor { position: fixed; width: 18px; height: 18px; margin: -9px 0 0 -9px; border-radius: 50%;
  background: rgba(15,122,79,0.25); border: 2px solid #0f7a4f; box-shadow: 0 0 0 4px rgba(15,122,79,0.12);
  pointer-events: none; z-index: 2147483647; transition: transform 80ms ease, background 120ms ease; }
#__demo_caption { position: fixed; left: 50%; bottom: 22px; transform: translateX(-50%);
  max-width: calc(100vw - 48px); padding: 11px 20px; border-radius: 14px; background: rgba(11,27,43,0.94);
  color: #fff; font: 600 15px/1.35 "Plus Jakarta Sans", "Segoe UI", system-ui, sans-serif; letter-spacing: -0.01em;
  box-shadow: 0 14px 40px rgba(11,27,43,0.35); pointer-events: none; z-index: 2147483646; white-space: nowrap;
  overflow: hidden; text-overflow: ellipsis; }
#__demo_caption b { color: #7fe0b4; font-weight: 700; margin-right: 8px; }
`;

async function overlay(page, caption) {
  await page.evaluate(
    ({ css, caption }) => {
      if (!document.getElementById("__demo_style")) {
        const style = document.createElement("style");
        style.id = "__demo_style";
        style.textContent = css;
        document.head.appendChild(style);
      }
      if (!document.getElementById("__demo_cursor")) {
        const cursor = document.createElement("div");
        cursor.id = "__demo_cursor";
        cursor.style.left = "50%";
        cursor.style.top = "50%";
        document.body.appendChild(cursor);
        window.addEventListener("mousemove", (e) => {
          const c = document.getElementById("__demo_cursor");
          if (c) {
            c.style.left = e.clientX + "px";
            c.style.top = e.clientY + "px";
          }
        });
        window.addEventListener("mousedown", () => {
          const c = document.getElementById("__demo_cursor");
          if (c) c.style.transform = "scale(0.75)";
        });
        window.addEventListener("mouseup", () => {
          const c = document.getElementById("__demo_cursor");
          if (c) c.style.transform = "scale(1)";
        });
      }
      let cap = document.getElementById("__demo_caption");
      if (!cap) {
        cap = document.createElement("div");
        cap.id = "__demo_caption";
        document.body.appendChild(cap);
      }
      cap.innerHTML = `<b>DropLink</b>${caption.replace(/&/g, "&amp;").replace(/</g, "&lt;")}`;
    },
    { css: OVERLAY_CSS, caption },
  );
}

async function moveTo(page, locator) {
  await locator.scrollIntoViewIfNeeded().catch(() => undefined);
  const box = await locator.boundingBox().catch(() => null);
  if (box) await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 10 });
  await page.waitForTimeout(160);
}

async function click(page, locator) {
  await moveTo(page, locator);
  await locator.click();
}

async function typeInto(page, locator, text, delay = 14) {
  await moveTo(page, locator);
  await locator.click();
  await locator.fill("");
  await locator.pressSequentially(text, { delay });
}

async function main() {
  const holderAddress = await deriveAddress(KEY_HOLDER);
  const hostResolver = process.env.DEMO_HOST_RESOLVER?.trim();
  const browser = await chromium.launch({
    args: hostResolver ? [`--host-resolver-rules=${hostResolver}`] : [],
  });
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const page = await context.newPage();
  page.setDefaultTimeout(45_000);

  // Capture the screen with the Chrome DevTools Protocol screencast (frames on visual change),
  // which is assembled into a video by scripts/build-demo-video.mjs.
  const cdp = await context.newCDPSession(page);
  await cdp.send("Page.enable");
  const frames = [];
  let frameIndex = 0;
  let recording = true;
  cdp.on("Page.screencastFrame", (frame) => {
    if (!recording) return;
    const file = `frame-${String(frameIndex).padStart(5, "0")}.jpg`;
    fs.writeFileSync(path.join(framesDir, file), Buffer.from(frame.data, "base64"));
    frames.push({ file, epochMs: Date.now() });
    frameIndex += 1;
    cdp.send("Page.screencastFrameAck", { sessionId: frame.sessionId }).catch(() => undefined);
  });
  await cdp.send("Page.startScreencast", { format: "jpeg", quality: 88, maxWidth: 1280, maxHeight: 720, everyNthFrame: 1 });

  const t0 = Date.now();
  const timeline = [];

  async function scene(id, caption, fn, padMs = 900) {
    const seg = narration.find((s) => s.id === id);
    const startMs = Date.now() - t0;
    console.log(`[scene] ${id} @ ${(startMs / 1000).toFixed(1)}s — ${caption}`);
    await overlay(page, caption).catch(() => undefined);
    await fn({ startMs });
    const target = (durations[id] ?? 6000) + padMs;
    const elapsed = Date.now() - t0 - startMs;
    if (elapsed < target) await sleep(target - elapsed);
    timeline.push({
      id,
      startMs,
      startEpochMs: t0 + startMs,
      durationMs: durations[id] ?? 0,
      caption: seg?.caption ?? caption,
      audio: path.join("audio", `${id}.wav`),
    });
  }

  // --- Scene 0: Landing ---
  await page.goto(BASE, { waitUntil: "networkidle" });
  await overlay(page, narration[0].caption);
  await scene("s0-landing", narration[0].caption, async () => {
    await page.waitForTimeout(1400);
    await page.mouse.move(420, 280, { steps: 14 });
    await page.waitForTimeout(900);
    await page.mouse.wheel(0, 520);
    await page.waitForTimeout(2600);
    await page.mouse.wheel(0, 620);
    await page.waitForTimeout(2200);
    await page.mouse.wheel(0, -1400);
    await page.waitForTimeout(600);
  });

  // --- Scene 1: Creator wallet sign-in ---
  await page.goto(`${BASE}/dashboard/campaigns/new`, { waitUntil: "networkidle" });
  await pluginCaption(page, narration[1].caption);
  await scene("s1-signin", narration[1].caption, async () => {
    await page.waitForTimeout(900);
    await click(page, page.getByRole("button", { name: "Connect CKB wallet" }).first());
    const dialog = page.getByRole("dialog", { name: "Wallet and sign in" });
    await dialog.waitFor();
    await page.waitForTimeout(1500);
    await moveTo(page, dialog.getByTestId("test-wallet-key"));
    await dialog.getByTestId("test-wallet-key").fill(KEY_CREATOR);
    await page.waitForTimeout(700);
    await click(page, dialog.getByRole("button", { name: "Sign in", exact: true }));
    await dialog.waitFor({ state: "hidden" });
    await page.getByTestId("campaign-title").waitFor();
    await page.waitForTimeout(800);
    await overlay(page, narration[1].caption);
  });

  // --- Scene 2: Create campaign with token + allowlist requirements ---
  await overlay(page, narration[2].caption);
  const title = "CKB Builders Demo Drop";
  await scene("s2-create", narration[2].caption, async () => {
    await page.waitForTimeout(700);
    await typeInto(page, page.getByTestId("campaign-title"), title, 18);
    await typeInto(
      page,
      page.getByTestId("campaign-description"),
      "A reward for builders shipping on CKB and Fiber testnet. Hold cWBTC and claim while slots last.",
      8,
    );
    await typeInto(page, page.getByTestId("campaign-reward"), "2", 40);
    await typeInto(page, page.getByTestId("campaign-max-claimants"), "3", 40);
    await expectText(page, page.getByTestId("total-funding"), "6 CKB");
    await page.waitForTimeout(900);
    await page.mouse.wheel(0, 430);
    await page.waitForTimeout(700);
    await click(page, page.getByTestId("add-UDT_HOLD"));
    await page.getByTestId("requirement-UDT_HOLD").waitFor();
    await page.waitForTimeout(900);
    await typeInto(page, page.getByTestId("udt-min-amount"), "1", 60);
    await page.waitForTimeout(600);
    await click(page, page.getByTestId("add-ALLOWLIST"));
    await page.getByTestId("requirement-ALLOWLIST").waitFor();
    await page.waitForTimeout(700);
    await moveTo(page, page.getByTestId("allowlist-addresses"));
    await page.getByTestId("allowlist-addresses").fill(holderAddress);
    await page.waitForTimeout(1200);
    await page.mouse.wheel(0, 180);
    await page.waitForTimeout(1200);
    await page.mouse.wheel(0, -900);
    await page.waitForTimeout(800);
  });

  // --- Scene 3: Funding invoice + real Fiber payment ---
  await click(page, page.getByTestId("create-campaign-submit"));
  await page.waitForURL(/\/fund$/);
  const campaignId = page.url().match(/\/dashboard\/campaigns\/([^/]+)\/fund$/)[1];
  await page.getByTestId("funding-invoice").waitFor();
  await overlay(page, narration[3].caption);
  await scene("s3-fund", narration[3].caption, async () => {
    await page.waitForTimeout(2200);
    await moveTo(page, page.getByTestId("funding-invoice"));
    await page.waitForTimeout(1100);
    const invoice = (await page.getByTestId("funding-invoice").innerText()).trim();
    console.log("[demo] paying funding invoice from Node B…");
    await payFromNodeB(invoice);
    await overlay(page, narration[3].caption);
    const checkBtn = page.getByRole("button", { name: "Check status now" });
    if (await checkBtn.isVisible().catch(() => false)) {
      // Short timeout: the button is disabled while auto-polling, and the page
      // confirms funding on its own; never block the demo for 30s here.
      await checkBtn.click({ timeout: 2500 }).catch(() => undefined);
    }
    await page.getByRole("heading", { name: "Campaign funded" }).waitFor();
    await page.waitForTimeout(1600);
  });

  // --- Scene 4: Campaign detail + copy share link ---
  await click(page, page.getByRole("button", { name: "Open campaign" }));
  await page.waitForURL(new RegExp(`/dashboard/campaigns/${campaignId}$`));
  await page.getByTestId("share-url").waitFor();
  await overlay(page, narration[4].caption);
  let shareUrl = "";
  await scene("s4-detail", narration[4].caption, async () => {
    await page.waitForTimeout(1300);
    shareUrl = (await page.getByTestId("share-url").innerText()).trim();
    await click(page, page.getByRole("button", { name: "Copy link" }));
    await page.waitForTimeout(900);
    await page.mouse.wheel(0, 520);
    await page.waitForTimeout(1500);
    await page.mouse.wheel(0, -700);
    await page.waitForTimeout(700);
  });

  // --- Scene 5: Claimant opens the share link, signs in, passes both requirements, submits Fiber invoice ---
  await page.goto(`${BASE}/dashboard`, { waitUntil: "networkidle" });
  await overlay(page, "Switching to a second user (claimant)");
  await page.waitForTimeout(400);
  // Sign out creator: wallet chip in header.
  await click(page, page.locator("header button[title]").first());
  let dialog = page.getByRole("dialog", { name: "Wallet and sign in" });
  await dialog.waitFor();
  await page.waitForTimeout(500);
  await click(page, dialog.getByRole("button", { name: "Sign out" }));
  await page.waitForTimeout(600);
  await click(page, dialog.getByRole("button", { name: "Close", exact: true }));

  const localHttpShareUrl = BASE.startsWith("http://") && shareUrl.startsWith("https://")
    ? shareUrl.replace(/^https:/, "http:")
    : shareUrl;
  await page.goto(localHttpShareUrl, { waitUntil: "networkidle" });
  await overlay(page, narration[5].caption);
  await scene("s5-claim", narration[5].caption, async () => {
    await page.waitForTimeout(1200);
    await click(page, page.getByTestId("claim-connect-btn"));
    dialog = page.getByRole("dialog", { name: "Wallet and sign in" });
    await dialog.waitFor();
    await page.waitForTimeout(800);
    await moveTo(page, dialog.getByTestId("test-wallet-key"));
    await dialog.getByTestId("test-wallet-key").fill(KEY_HOLDER);
    await page.waitForTimeout(600);
    await click(page, dialog.getByRole("button", { name: "Sign in", exact: true }));
    await dialog.waitFor({ state: "hidden" });
    await page.getByTestId("eligibility-checklist").waitFor();
    await page.getByTestId("claim-form").waitFor({ timeout: 60_000 });
    await overlay(page, narration[5].caption);
    await page.waitForTimeout(1400);
    await page.mouse.wheel(0, 360);
    await page.waitForTimeout(1700);
    const inv = await createNodeBInvoice(BigInt(2) * SHANNONS, "DropLink demo claimant reward");
    await moveTo(page, page.getByTestId("claim-invoice"));
    await page.getByTestId("claim-invoice").fill(inv.invoiceAddress);
    await page.waitForTimeout(1200);
    await page.mouse.wheel(0, 220);
    await page.waitForTimeout(600);
    await click(page, page.getByTestId("claim-submit"));
    await page.getByTestId("claim-success").waitFor({ timeout: 60_000 });
    await overlay(page, "Reward sent — confirmed by the Fiber node");
    await page.waitForTimeout(2500);
    await page.mouse.wheel(0, -900);
    await page.waitForTimeout(900);
  });

  // --- Scene 6: Back to creator dashboard / ledger ---
  await page.goto(`${BASE}/dashboard`, { waitUntil: "networkidle" });
  await overlay(page, "Signing back in as the creator");
  await page.waitForTimeout(500);
  // Sign out the holder (dashboard header wallet chip).
  await click(page, page.locator("header button[title]").first());
  dialog = page.getByRole("dialog", { name: "Wallet and sign in" });
  await dialog.waitFor();
  await page.waitForTimeout(400);
  await click(page, dialog.getByRole("button", { name: "Sign out" }));
  await page.waitForTimeout(500);
  await click(page, dialog.getByRole("button", { name: "Close", exact: true }));
  await page.waitForTimeout(500);
  await click(page, page.getByRole("button", { name: "Connect CKB wallet" }).first());
  dialog = page.getByRole("dialog", { name: "Wallet and sign in" });
  await dialog.waitFor();
  await page.waitForTimeout(500);
  await moveTo(page, dialog.getByTestId("test-wallet-key"));
  await dialog.getByTestId("test-wallet-key").fill(KEY_CREATOR);
  await click(page, dialog.getByRole("button", { name: "Sign in", exact: true }));
  await dialog.waitFor({ state: "hidden" });
  await page.getByRole("heading", { name: "Dashboard", exact: true }).waitFor();

  await page.goto(`${BASE}/dashboard/campaigns/${campaignId}`, { waitUntil: "networkidle" });
  await overlay(page, narration[6].caption);
  await scene("s6-dashboard", narration[6].caption, async () => {
    await page.waitForTimeout(1500);
    await page.mouse.wheel(0, 330);
    await page.waitForTimeout(2300);
    await page.mouse.wheel(0, 420);
    await page.waitForTimeout(2300);
    await page.mouse.wheel(0, 420);
    await page.waitForTimeout(1800);
    await page.goto(`${BASE}/dashboard/transactions`, { waitUntil: "networkidle" });
    await overlay(page, narration[6].caption);
    await page.waitForTimeout(700);
    await page.mouse.wheel(0, 260);
    await page.waitForTimeout(2400);
    await page.mouse.wheel(0, 260);
    await page.waitForTimeout(1600);
  });

  // --- Scene 7: Outro on the landing page ---
  await page.goto(BASE, { waitUntil: "networkidle" });
  await overlay(page, narration[7].caption);
  await scene("s7-outro", narration[7].caption, async () => {
    await page.waitForTimeout(1500);
    await page.mouse.move(380, 250, { steps: 12 });
    await page.waitForTimeout(1800);
    await page.mouse.wheel(0, 320);
    await page.waitForTimeout(2200);
    await page.mouse.wheel(0, -400);
    await page.waitForTimeout(1200);
  });

  // Let the final frame settle and give the outro narration time to finish.
  await sleep(800);
  const endEpochMs = Date.now();
  recording = false;
  await cdp.send("Page.stopScreencast").catch(() => undefined);

  fs.writeFileSync(path.join(demoDir, "timeline.json"), JSON.stringify(timeline, null, 2));
  fs.writeFileSync(path.join(demoDir, "frames.json"), JSON.stringify({ endEpochMs, frames }, null, 2));
  const totalMs = endEpochMs - t0;
  console.log(`[demo] captured ${frames.length} frames, total ≈ ${(totalMs / 1000).toFixed(1)}s`);

  await context.close();
  await browser.close();
  await prisma.$disconnect();
  console.log("[demo] frames + timeline saved; run node scripts/build-demo-video.mjs");
}

async function expectText(page, locator, text) {
  for (let i = 0; i < 40; i++) {
    if ((await locator.innerText().catch(() => "")).includes(text)) return;
    await page.waitForTimeout(150);
  }
}

// Caption is re-applied after full page loads because navigation removes injected DOM nodes.
async function pluginCaption(page, caption) {
  await overlay(page, caption);
}

main().catch(async (e) => {
  console.error(e);
  await prisma.$disconnect().catch(() => undefined);
  process.exit(1);
});
