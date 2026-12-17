"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Logo } from "./Brand";
import { PlusIcon, WalletIcon } from "./icons";
import { useWalletAuth } from "./wallet/WalletProviders";
import { shortRef } from "@/lib/money";

export function SiteHeader() {
  const pathname = usePathname();
  const { sessionAddress, sessionLoading, openDialog } = useWalletAuth();
  const isLanding = pathname === "/";
  const onNewCampaign = pathname === "/dashboard/campaigns/new";

  return (
    <header className="sticky top-0 z-40 border-b border-line/80 bg-white">
      <div className="container-page flex h-[68px] items-center justify-between gap-4">
        <div className="flex min-w-0 items-center gap-8">
          <Logo />
          <nav className="hidden items-center gap-7 md:flex" aria-label="Primary">
            {isLanding ? (
              <>
                <Link href="/demo" className="text-[14px] font-semibold text-accent-dark transition-colors hover:text-ink">
                  Try it live
                </Link>
                <a href="#use-cases" className="text-[14px] font-medium text-ink-soft transition-colors hover:text-ink">
                  Use cases
                </a>
                <a href="#how-it-works" className="text-[14px] font-medium text-ink-soft transition-colors hover:text-ink">
                  How it works
                </a>
                <a href="#fiber-ckb" className="text-[14px] font-medium text-ink-soft transition-colors hover:text-ink">
                  Fiber + CKB
                </a>
                {sessionAddress ? (
                  <Link href="/dashboard" className="text-[14px] font-medium text-ink-soft transition-colors hover:text-ink">
                    Dashboard
                  </Link>
                ) : null}
              </>
            ) : sessionAddress ? (
              <>
                <Link
                  href="/dashboard"
                  className={`text-[14px] font-medium transition-colors hover:text-ink ${pathname === "/dashboard" ? "text-ink" : "text-ink-soft"}`}
                >
                  Dashboard
                </Link>
                <Link
                  href="/dashboard/transactions"
                  className={`text-[14px] font-medium transition-colors hover:text-ink ${pathname.startsWith("/dashboard/transactions") ? "text-ink" : "text-ink-soft"}`}
                >
                  Transactions
                </Link>
              </>
            ) : (
              <>
                <Link href="/#how-it-works" className="text-[14px] font-medium text-ink-soft transition-colors hover:text-ink">
                  How it works
                </Link>
                <Link href="/#use-cases" className="text-[14px] font-medium text-ink-soft transition-colors hover:text-ink">
                  Use cases
                </Link>
                <Link href="/#fiber-ckb" className="text-[14px] font-medium text-ink-soft transition-colors hover:text-ink">
                  Fiber + CKB
                </Link>
                <Link href="/demo" className="text-[14px] font-semibold text-accent-dark transition-colors hover:text-ink">
                  Try it live
                </Link>
              </>
            )}
          </nav>
        </div>

        <div className="flex shrink-0 items-center gap-2 sm:gap-2.5">
          {sessionLoading ? (
            <span className="hidden h-9 w-28 rounded-full bg-surface sm:block" aria-hidden="true" />
          ) : sessionAddress ? (
            <button
              type="button"
              onClick={openDialog}
              className="inline-flex h-10 items-center gap-2 rounded-full border border-line bg-white px-3 text-[13px] font-semibold text-ink transition-colors hover:bg-surface"
              title={sessionAddress}
            >
              <span className="h-2 w-2 rounded-full bg-brand" />
              <span className="mono hidden sm:inline">{shortRef(sessionAddress, 6, 5)}</span>
              <span className="sm:hidden">Wallet</span>
            </button>
          ) : (
            <button type="button" onClick={openDialog} className="btn btn-secondary btn-sm h-10 px-3.5">
              <WalletIcon size={16} />
              Sign in
            </button>
          )}

          {!onNewCampaign ? (
            <Link href={sessionAddress ? "/dashboard/campaigns/new" : "/dashboard/campaigns/new"} className="btn btn-primary btn-sm hidden h-10 px-4 sm:inline-flex">
              <PlusIcon size={16} />
              Create a Drop
            </Link>
          ) : null}
        </div>
      </div>
    </header>
  );
}
