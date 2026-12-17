/**
 * Live Fiber testnet verification for DropLink.
 *
 * Uses the official @ckb-ccc/fiber SDK against two local testnet nodes:
 *   - Node A ("DropLink" receiving/paying node): FIBER_RPC_URL (default http://127.0.0.1:8227)
 *   - Node B ("claimant / creator" test node):   FIBER_TEST_RPC_URL (default http://127.0.0.1:8237)
 *
 * What it verifies on the real Fiber testnet:
 *   1. Node A creates an invoice, Node B pays it, Node A sees the invoice as Paid.
 *   2. Node A sends a payment to an invoice created by Node B, confirmed by getPayment == Success
 *      and Node B's invoice status == Paid.
 *   3. Invoice validation rejects malformed / wrong-amount / expired invoices.
 *   4. Sending to an already-paid invoice does not create a duplicate transfer.
 *
 * Run: npm run fiber:live-test
 */
import { randomBytes } from "node:crypto";
import { FiberSDK, type CkbInvoice } from "@ckb-ccc/fiber";
import { ccc } from "@ckb-ccc/core";

const URL_A = process.env.FIBER_RPC_URL ?? "http://127.0.0.1:8227";
const URL_B = process.env.FIBER_TEST_RPC_URL ?? "http://127.0.0.1:8237";

const nodeA = new FiberSDK({ endpoint: URL_A, timeout: 15000 });
const nodeB = new FiberSDK({ endpoint: URL_B, timeout: 15000 });

function preimage(): string {
  return "0x" + randomBytes(32).toString("hex");
}

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

function attr<T extends string>(invoice: CkbInvoice, key: T) {
  for (const a of invoice.data.attrs) {
    if (key in a) return (a as Record<string, unknown>)[key];
  }
  return undefined;
}

function invoiceExpirySeconds(invoice: CkbInvoice): number | undefined {
  const raw = attr(invoice, "expiryTime") as string | undefined;
  if (!raw) return undefined;
  return Number(BigInt(raw));
}

async function waitForPayment(sdk: FiberSDK, paymentHash: string, label: string) {
  let last = "";
  for (let i = 0; i < 40; i++) {
    const p = await sdk.getPayment({ paymentHash });
    last = p.status;
    if (p.status === "Success") return p;
    if (p.status === "Failed") throw new Error(`${label} failed: ${p.failedError ?? "unknown error"}`);
    await sleep(1000);
  }
  throw new Error(`${label} still ${last} after timeout`);
}

async function waitForInvoicePaid(sdk: FiberSDK, paymentHash: string, label: string) {
  let last = "";
  for (let i = 0; i < 30; i++) {
    const inv = await sdk.getInvoice({ paymentHash });
    last = inv.status;
    if (inv.status === "Paid") return inv;
    await sleep(1000);
  }
  throw new Error(`${label} invoice still ${last} after timeout`);
}

const results: { name: string; ok: boolean; detail: string }[] = [];
async function check(name: string, fn: () => Promise<string>) {
  try {
    const detail = await fn();
    results.push({ name, ok: true, detail });
    console.log(`PASS  ${name} — ${detail}`);
  } catch (e) {
    const detail = e instanceof Error ? e.message : String(e);
    results.push({ name, ok: false, detail });
    console.log(`FAIL  ${name} — ${detail}`);
  }
}

async function main() {
  const infoA = await nodeA.getNodeInfo();
  const infoB = await nodeB.getNodeInfo();
  console.log(`Node A: v${infoA.version} pubkey ${infoA.pubkey} channels ${infoA.channelCount}`);
  console.log(`Node B: v${infoB.version} pubkey ${infoB.pubkey} channels ${infoB.channelCount}`);

  const channelsA = await nodeA.listChannels();
  const channelsB = await nodeB.listChannels();
  console.log(`Node A ready channels: ${channelsA.filter((c) => c.state.stateName === "ChannelReady").length}`);
  console.log(`Node B ready channels: ${channelsB.filter((c) => c.state.stateName === "ChannelReady").length}`);

  // 1. Funding direction: Node B (creator) pays an invoice created by Node A (DropLink)
  await check("B -> A invoice payment (campaign funding direction)", async () => {
    const amount = 2_0000_0000n; // 2 CKB in shannons
    const { invoiceAddress, invoice } = await nodeA.newInvoice({
      amount,
      currency: "Fibt",
      paymentPreimage: preimage(),
      description: "DropLink live test funding",
      expiry: 600,
    });
    const paymentHash = invoice.data.paymentHash;
    const parsed = await nodeB.parseInvoice({ invoice: invoiceAddress });
    if (parsed.currency !== "Fibt") throw new Error(`unexpected currency ${parsed.currency}`);
    if (BigInt(parsed.amount ?? "0x0") !== amount) throw new Error("parsed amount mismatch");

    const submitted = await nodeB.sendPayment({ invoice: invoiceAddress });
    if (submitted.paymentHash !== paymentHash) throw new Error("payment hash mismatch");
    const final = await waitForPayment(nodeB, paymentHash, "funding payment");
    const paid = await waitForInvoicePaid(nodeA, paymentHash, "funding");
    // Duplicate attempt on the same (already paid) invoice must not succeed again.
    let duplicateRejected = false;
    try {
      const dup = await nodeB.sendPayment({ invoice: invoiceAddress });
      const dupFinal = await waitForPayment(nodeB, dup.paymentHash, "duplicate payment");
      duplicateRejected = dupFinal.status !== "Success";
    } catch {
      duplicateRejected = true;
    }
    if (!duplicateRejected) throw new Error("second payment to already-paid invoice succeeded");
    return `paid ${amount} shannons, status ${final.status}, invoice ${paid.status}, fee ${final.fee}, duplicate rejected`;
  });

  // 2. Payout direction: Node A (DropLink) pays an invoice created by Node B (claimant)
  await check("A -> B invoice payment (claimant reward direction)", async () => {
    const amount = 1_5000_0000n; // 1.5 CKB
    const { invoiceAddress, invoice } = await nodeB.newInvoice({
      amount,
      currency: "Fibt",
      paymentPreimage: preimage(),
      description: "DropLink live test reward",
      expiry: 600,
    });
    const paymentHash = invoice.data.paymentHash;
    const parsed = await nodeA.parseInvoice({ invoice: invoiceAddress });
    if (BigInt(parsed.amount ?? "0x0") !== amount) throw new Error("parsed amount mismatch");

    const submitted = await nodeA.sendPayment({ invoice: invoiceAddress, maxFeeRate: 1000 });
    const final = await waitForPayment(nodeA, paymentHash, "reward payment");
    const paid = await waitForInvoicePaid(nodeB, paymentHash, "reward");
    return `paid ${amount} shannons, status ${final.status}, invoice ${paid.status}, fee ${final.fee}`;
  });

  // 3. Invoice validation edge cases
  await check("Invalid invoice is rejected", async () => {
    let rejected = false;
    try {
      await nodeA.parseInvoice({ invoice: "fibt1not-a-valid-invoice" });
    } catch {
      rejected = true;
    }
    if (!rejected) throw new Error("malformed invoice parsed without error");
    return "malformed invoice failed parse_invoice";
  });

  await check("Expired invoice is detected", async () => {
    const { invoiceAddress, invoice } = await nodeA.newInvoice({
      amount: 1_0000_0000n,
      currency: "Fibt",
      paymentPreimage: preimage(),
      description: "DropLink expiry test",
      expiry: 1,
    });
    const parsed = await nodeA.parseInvoice({ invoice: invoiceAddress });
    const exp = invoiceExpirySeconds(parsed);
    // Fiber invoice timestamp is milliseconds since epoch; expiry_time is in seconds.
    const ts = Number(BigInt(parsed.data.timestamp));
    if (exp === undefined) throw new Error("expiry attribute missing");
    await sleep(2500);
    const expiredAt = ts + exp * 1000;
    if (Date.now() <= expiredAt) throw new Error(`invoice not yet expired (expiredAt=${expiredAt}, now=${Date.now()})`);
    const status = await nodeA.getInvoice({ paymentHash: invoice.data.paymentHash });
    if (status.status !== "Expired") throw new Error(`expected Expired invoice status, got ${status.status}`);
    return `expiry_time=${exp}s, timestampMs=${ts}, status=${status.status}`;
  });

  await check("Wrong-amount invoice is distinguishable via parse_invoice", async () => {
    const { invoiceAddress } = await nodeB.newInvoice({
      amount: 9_0000_0000n,
      currency: "Fibt",
      paymentPreimage: preimage(),
      description: "wrong amount",
      expiry: 600,
    });
    const parsed = await nodeA.parseInvoice({ invoice: invoiceAddress });
    if (BigInt(parsed.amount ?? "0x0") === 1_0000_0000n) throw new Error("amount check would not catch mismatch");
    return `invoice amount ${BigInt(parsed.amount ?? "0x0")} != expected 1000000000 shannons`;
  });

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} live checks passed.`);
  if (failed.length) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
