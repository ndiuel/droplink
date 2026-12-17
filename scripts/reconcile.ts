/**
 * Operational reconciliation job for DropLink.
 *
 * - Reconciles PAYMENT_PENDING claims against the Fiber node (never resends payments).
 * - Re-checks pending campaign funding invoices against the Fiber node.
 *
 * Run manually (cron / task scheduler is fine for the MVP):
 *   npm run fiber:reconcile
 */
import { prisma } from "../src/lib/prisma";
import { reconcileClaim } from "../src/lib/claims";
import { verifyCampaignFunding } from "../src/lib/funding";

async function main() {
  const pendingClaims = await prisma.claim.findMany({
    where: { status: "PAYMENT_PENDING" },
    select: { id: true },
    orderBy: { createdAt: "asc" },
  });

  console.log(`Reconciling ${pendingClaims.length} pending claim(s)…`);
  for (const c of pendingClaims) {
    try {
      const view = await reconcileClaim(c.id);
      console.log(`  claim ${c.id}: ${view.status}${view.failureReason ? ` (${view.failureReason})` : ""}`);
    } catch (e) {
      console.error(`  claim ${c.id}: error — ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  const awaiting = await prisma.campaign.findMany({
    where: { status: "AWAITING_FUNDING", payments: { some: { type: "FUNDING_IN", status: "PENDING" } } },
    select: { id: true, creatorAddress: true, title: true },
  });

  console.log(`Verifying pending funding for ${awaiting.length} campaign(s)…`);
  for (const c of awaiting) {
    try {
      const res = await verifyCampaignFunding(c.id, c.creatorAddress);
      console.log(`  campaign ${c.id} (${c.title}): ${res.campaignStatus}`);
    } catch (e) {
      console.error(`  campaign ${c.id}: error — ${e instanceof Error ? e.message : String(e)}`);
    }
  }
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
