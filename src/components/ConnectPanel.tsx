"use client";

import { WalletIcon } from "./icons";
import { useWalletAuth } from "./wallet/WalletProviders";

export function ConnectPanel({
  title = "Connect your wallet to continue",
  description = "Sign in with a CKB wallet to create campaigns, manage funding and track payouts. Signing is free and only proves you own the address.",
}: {
  title?: string;
  description?: string;
}) {
  const { openDialog, sessionLoading } = useWalletAuth();

  return (
    <div className="mx-auto flex max-w-[520px] flex-col items-center px-2 py-14 text-center sm:py-20">
      <div className="mb-5 flex h-14 w-14 items-center justify-center rounded-[18px] border border-line bg-surface text-ink">
        <WalletIcon size={24} />
      </div>
      <h1 className="text-[26px] font-bold leading-tight sm:text-[30px]">{title}</h1>
      <p className="mt-2.5 max-w-[430px] text-[15px] leading-relaxed text-muted">{description}</p>
      <button
        type="button"
        onClick={openDialog}
        disabled={sessionLoading}
        className="btn btn-primary mt-6 h-12 px-6 text-[15px]"
      >
        <WalletIcon size={18} />
        Connect CKB wallet
      </button>
      <p className="mt-4 text-[13px] text-muted">Testnet only · Works with CCC-compatible CKB wallets</p>
    </div>
  );
}
