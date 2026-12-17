import Link from "next/link";
import { Logo } from "./Brand";

export function SiteFooter() {
  return (
    <footer className="mt-20 border-t border-line bg-surface/60">
      <div className="container-page flex flex-col gap-6 py-10 sm:flex-row sm:items-start sm:justify-between">
        <div className="max-w-sm">
          <Logo />
          <p className="mt-3 text-[13.5px] leading-relaxed text-muted">
            Programmable CKB reward distribution powered by Fiber Network. Create a funded drop, share one link, and let
            Fiber pay every claimant.
          </p>
        </div>
        <div className="flex flex-col gap-2 text-[13.5px] sm:items-end">
          <div className="flex items-center gap-4">
            <Link href="/" className="font-medium text-ink-soft hover:text-ink">
              Home
            </Link>
            <Link href="/demo" className="font-semibold text-accent-dark hover:text-ink">
              Try it live
            </Link>
            <Link href="/dashboard" className="font-medium text-ink-soft hover:text-ink">
              Dashboard
            </Link>
            <Link href="/dashboard/campaigns/new" className="font-medium text-ink-soft hover:text-ink">
              Create a Drop
            </Link>
          </div>
          <p className="text-[12.5px] leading-relaxed text-muted sm:text-right">
            Fiber testnet MVP. DropLink manages campaign funds on behalf of creators.
            <br className="hidden sm:block" /> Not trustless escrow.
          </p>
        </div>
      </div>
    </footer>
  );
}
