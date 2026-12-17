import type { Metadata } from "next";
import Link from "next/link";
import { ConnectPanel } from "@/components/ConnectPanel";
import { PaymentStatusPill } from "@/components/status";
import { CopyButton } from "@/components/ui";
import { getSessionAddress } from "@/lib/auth/session";
import { listCreatorPayments } from "@/lib/campaigns/service";
import { formatCkb, shortRef } from "@/lib/money";
import { formatDateTime } from "@/lib/format";

export const metadata: Metadata = { title: "Transactions" };
export const dynamic = "force-dynamic";

export default async function TransactionsPage() {
  const address = await getSessionAddress();
  if (!address) {
    return (
      <div className="container-page">
        <ConnectPanel title="Connect your wallet to view transactions" />
      </div>
    );
  }

  const payments = await listCreatorPayments(address);

  return (
    <div className="container-page py-8 sm:py-11">
      <div className="max-w-[620px]">
        <h1 className="text-[30px] leading-tight font-extrabold tracking-[-0.03em] sm:text-[36px]">Transactions</h1>
        <p className="mt-1.5 text-[15px] leading-relaxed text-muted">
          Every incoming campaign funding payment and outgoing claimant reward, with its Fiber payment reference.
        </p>
      </div>

      <section className="mt-7">
        {payments.length === 0 ? (
          <div className="card-flat px-6 py-14 text-center">
            <h2 className="text-[18px] font-bold">No transactions yet</h2>
            <p className="mx-auto mt-2 max-w-[400px] text-[14.5px] leading-relaxed text-muted">
              Fund a campaign and its incoming payment will show up here, followed by each reward paid to a claimant.
            </p>
            <Link href="/dashboard/campaigns/new" className="btn btn-primary mt-5">
              Create a Drop
            </Link>
          </div>
        ) : (
          <>
            {/* Desktop table */}
            <div className="card-flat hidden overflow-hidden lg:block">
              <table className="w-full text-left text-[13.5px]">
                <thead>
                  <tr className="border-b border-line bg-surface/60 text-[12px] font-semibold tracking-wide text-muted uppercase">
                    <th className="px-5 py-3.5 font-semibold">Date</th>
                    <th className="px-4 py-3.5 font-semibold">Type</th>
                    <th className="px-4 py-3.5 font-semibold">Campaign</th>
                    <th className="px-4 py-3.5 font-semibold">Amount</th>
                    <th className="px-4 py-3.5 font-semibold">Status</th>
                    <th className="px-5 py-3.5 font-semibold">Payment reference</th>
                  </tr>
                </thead>
                <tbody>
                  {payments.map((p) => (
                    <tr key={p.id} className="border-b border-line last:border-b-0" data-testid={`payment-row-${p.id}`}>
                      <td className="px-5 py-4 align-middle whitespace-nowrap text-muted">{formatDateTime(p.createdAt)}</td>
                      <td className="px-4 py-4 align-middle">
                        <span className="font-semibold">{p.type === "FUNDING_IN" ? "Funding in" : "Reward out"}</span>
                        {p.counterpartyAddress ? (
                          <div className="mono mt-0.5 text-[11.5px] text-muted" title={p.counterpartyAddress}>
                            {p.type === "FUNDING_IN" ? "from " : "to "}
                            {shortRef(p.counterpartyAddress, 8, 6)}
                          </div>
                        ) : null}
                      </td>
                      <td className="max-w-[200px] px-4 py-4 align-middle">
                        <Link href={`/dashboard/campaigns/${p.campaignId}`} className="block truncate font-semibold text-ink hover:text-brand">
                          {p.campaignTitle}
                        </Link>
                      </td>
                      <td className="px-4 py-4 align-middle font-semibold whitespace-nowrap">{formatCkb(BigInt(p.amount))}</td>
                      <td className="px-4 py-4 align-middle">
                        <PaymentStatusPill type={p.type} status={p.status} />
                        {p.error && p.status !== "SUCCEEDED" ? (
                          <div className="mt-1 max-w-[180px] truncate text-[11.5px] text-muted" title={p.error}>
                            {p.error}
                          </div>
                        ) : null}
                      </td>
                      <td className="px-5 py-4 align-middle">
                        <div className="flex items-center gap-1.5">
                          <span className="mono text-[12px] text-ink-soft" title={p.paymentHash}>
                            {shortRef(p.paymentHash, 10, 8)}
                          </span>
                          <CopyButton value={p.paymentHash} iconOnly label="Copy payment reference" />
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Mobile / tablet cards */}
            <div className="space-y-3 lg:hidden">
              {payments.map((p) => (
                <article key={p.id} className="card-flat p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-[14.5px] font-bold">{p.type === "FUNDING_IN" ? "Funding in" : "Reward out"}</div>
                      <Link href={`/dashboard/campaigns/${p.campaignId}`} className="mt-0.5 block truncate text-[13px] text-muted hover:text-ink">
                        {p.campaignTitle}
                      </Link>
                    </div>
                    <div className="shrink-0 text-right">
                      <div className="text-[15px] font-bold">{formatCkb(BigInt(p.amount))}</div>
                      <div className="mt-1">
                        <PaymentStatusPill type={p.type} status={p.status} />
                      </div>
                    </div>
                  </div>
                  {p.error && p.status !== "SUCCEEDED" ? (
                    <p className="mt-2 rounded-[10px] bg-danger-soft px-2.5 py-1.5 text-[12px] leading-relaxed text-danger">{p.error}</p>
                  ) : null}
                  <div className="mt-3 flex items-center justify-between gap-3 border-t border-line pt-3">
                    <div>
                      <div className="text-[11.5px] text-muted">{formatDateTime(p.createdAt)}</div>
                      <div className="mono mt-0.5 text-[11.5px] text-ink-soft" title={p.paymentHash}>
                        {shortRef(p.paymentHash, 10, 8)}
                      </div>
                    </div>
                    <CopyButton value={p.paymentHash} iconOnly label="Copy payment reference" />
                  </div>
                </article>
              ))}
            </div>
          </>
        )}
      </section>
    </div>
  );
}
