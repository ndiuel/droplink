"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { useRouter } from "next/navigation";
import { ccc as connectorCcc, Connector } from "@ckb-ccc/connector-react";
import { ccc as coreCcc } from "@ckb-ccc/core";
import { apiFetch, ApiError } from "@/lib/client/api";
import { DEMO_TEST_PRIVATE_KEY } from "@/lib/demo-constants";
import { CheckIcon, CloseIcon, SparkIcon, SpinnerIcon, WalletIcon } from "@/components/icons";
import { Notice } from "@/components/ui";

// Borrowed testnet client for the connector and test-wallet signer.
const defaultTestnetClient = new coreCcc.ClientPublicTestnet({
  url: process.env.NEXT_PUBLIC_CKB_RPC_URL ?? "https://testnet.ckbapp.dev/",
});

/**
 * Guards against the CCC connector enumerating browser wallets before its client
 * is attached (which would throw inside browser-wallet signer factories).
 */
class GuardedSignersController extends connectorCcc.SignersController {
  override async addRealSigners(context: connectorCcc.SignersControllerRefreshContext): Promise<void> {
    if (!context.client) return;
    return super.addRealSigners(context);
  }
}

type CoreSigner = coreCcc.Signer;

type Connection = {
  wallet?: { name: string; icon?: string };
  signerInfo?: { signer: CoreSigner };
};

type OwnerLike<T> = {
  value: T;
  isValid?: boolean;
  dispose: () => Promise<void>;
};

/** Minimal structural type of the CCC connector connection event. */
type ConnectionEventLike = {
  stopPropagation: () => void;
  connectionOwner?: {
    isValid: boolean;
    map: (fn: (connection: Connection) => Connection) => OwnerLike<Connection>;
  };
};

const CCC_CONNECTOR_STYLE: CSSProperties = {
  zIndex: 999,
  "--background": "#fff",
  "--divider": "#eee",
  "--btn-primary": "#f8f8f8",
  "--btn-primary-hover": "#efeeee",
  "--btn-secondary": "#ddd",
  "--btn-secondary-hover": "#ccc",
  "--btn-color": "currentColor",
  "--btn-color-hover": "var(--btn-color)",
  "--icon-primary": "#1E1E1E",
  "--icon-secondary": "#666666",
  color: "#1e1e1e",
  "--tip-color": "#666",
  "--tip-color-hover": "var(--tip-color)",
} as CSSProperties;

type WalletAuthContextValue = {
  sessionAddress: string | null;
  sessionLoading: boolean;
  cccSigner: CoreSigner | undefined;
  activeSigner: CoreSigner | undefined;
  walletAddress: string | null;
  dialogOpen: boolean;
  openDialog: () => void;
  closeDialog: () => void;
  connectCcc: () => void;
  signInWithActive: () => Promise<void>;
  signInWithTestKey: (privateKey: string) => Promise<void>;
  signOut: () => Promise<void>;
  disconnectWallet: () => Promise<void>;
  signingIn: boolean;
  error: string | null;
  clearError: () => void;
  testMode: boolean;
};

const WalletAuthContext = createContext<WalletAuthContextValue | undefined>(undefined);

export function useWalletAuth(): WalletAuthContextValue {
  const ctx = useContext(WalletAuthContext);
  if (!ctx) throw new Error("useWalletAuth must be used inside WalletProviders");
  return ctx;
}

function errorText(e: unknown): string {
  if (e instanceof ApiError) return e.message;
  if (e instanceof Error) return e.message;
  return "Something went wrong while signing in.";
}

export function WalletProviders({ children }: { children: ReactNode }) {
  const router = useRouter();
  const testMode = process.env.NEXT_PUBLIC_ENABLE_TEST_WALLET === "true";

  const [sessionAddress, setSessionAddress] = useState<string | null>(null);
  const [sessionLoading, setSessionLoading] = useState(true);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [testSigner, setTestSigner] = useState<CoreSigner | undefined>();
  const [connection, setConnection] = useState<Connection | undefined>();
  const [walletAddress, setWalletAddress] = useState<string | null>(null);
  const [signingIn, setSigningIn] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [connectorMounted, setConnectorMounted] = useState(false);
  const [connectorVisible, setConnectorVisible] = useState(false);
  const connectionOwner = useRef<OwnerLike<Connection> | undefined>(undefined);

  const signersController = useMemo(() => new GuardedSignersController(), []);
  const cccSigner = connection?.signerInfo?.signer as CoreSigner | undefined;
  const activeSigner: CoreSigner | undefined = testSigner ?? cccSigner;

  // Restore session from the httpOnly cookie.
  useEffect(() => {
    let cancelled = false;
    apiFetch<{ address: string | null }>("/api/auth/me")
      .then((res) => {
        if (!cancelled) setSessionAddress(res.address);
      })
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) setSessionLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Dispose the CCC connection when the app unmounts.
  useEffect(
    () => () => {
      const owner = connectionOwner.current;
      connectionOwner.current = undefined;
      void owner?.dispose().catch(() => undefined);
    },
    [],
  );

  // Track the connected wallet address (CCC connector signer or test signer).
  useEffect(() => {
    let cancelled = false;
    if (!activeSigner) {
      const timer = setTimeout(() => {
        if (!cancelled) setWalletAddress(null);
      }, 0);
      return () => {
        cancelled = true;
        clearTimeout(timer);
      };
    }
    activeSigner
      .getRecommendedAddress()
      .then((addr) => {
        if (!cancelled) setWalletAddress(addr);
      })
      .catch(() => {
        if (!cancelled) setWalletAddress(null);
      });
    return () => {
      cancelled = true;
    };
  }, [activeSigner]);

  const onConnection = useCallback((rawEvent: unknown) => {
    const event = rawEvent as ConnectionEventLike;
    event.stopPropagation();
    if (event.connectionOwner && !event.connectionOwner.isValid) return;
    const owner = event.connectionOwner?.map((c) => c);
    const previous = connectionOwner.current;
    connectionOwner.current = owner;
    const next = owner?.value;
    setConnection(next);
    next?.signerInfo?.signer.onReplaced(() => {
      if (connectionOwner.current === owner) {
        connectionOwner.current = undefined;
        setConnection(undefined);
      }
      void owner?.dispose().catch(() => undefined);
    });
    if (previous) void previous.dispose().catch(() => undefined);
  }, []);

  const onConnectorClose = useCallback(() => {
    setConnectorVisible(false);
  }, []);

  const signInWithSigner = useCallback(
    async (signer: CoreSigner) => {
      const address = await signer.getRecommendedAddress();
      const nonce = await apiFetch<{ address: string; nonce: string; message: string }>("/api/auth/nonce", {
        method: "POST",
        body: { address },
      });
      const signature = await signer.signMessage(nonce.message);
      const verified = await apiFetch<{ address: string }>("/api/auth/verify", {
        method: "POST",
        body: {
          address: nonce.address,
          nonce: nonce.nonce,
          signature: {
            signature: signature.signature,
            identity: signature.identity,
            signType: signature.signType,
          },
        },
      });
      setSessionAddress(verified.address);
      setDialogOpen(false);
      setConnectorVisible(false);
      router.refresh();
    },
    [router],
  );

  const signInWithActive = useCallback(async () => {
    if (!activeSigner) {
      setError("Connect a wallet first.");
      return;
    }
    setSigningIn(true);
    setError(null);
    try {
      await signInWithSigner(activeSigner);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setSigningIn(false);
    }
  }, [activeSigner, signInWithSigner]);

  const signInWithTestKey = useCallback(
    async (privateKey: string) => {
      if (!testMode) {
        setError("Test wallet mode is disabled.");
        return;
      }
      const hex = privateKey.trim().replace(/^0x/i, "");
      if (!/^[0-9a-fA-F]{64}$/.test(hex)) {
        setError("Enter a 64-character hex testnet private key (with or without 0x).");
        return;
      }
      setSigningIn(true);
      setError(null);
      try {
        const signer = new coreCcc.SignerCkbPrivateKey(defaultTestnetClient, "0x" + hex);
        await signInWithSigner(signer);
        setTestSigner(signer);
      } catch (e) {
        setError(errorText(e));
      } finally {
        setSigningIn(false);
      }
    },
    [signInWithSigner, testMode],
  );

  const signOut = useCallback(async () => {
    try {
      await fetch("/api/auth/logout", { method: "POST" });
    } catch {
      // ignore network errors on logout
    }
    setSessionAddress(null);
    setTestSigner(undefined);
    setError(null);
    router.refresh();
  }, [router]);

  const disconnectWallet = useCallback(async () => {
    if (testSigner) {
      setTestSigner(undefined);
    } else {
      const owner = connectionOwner.current;
      connectionOwner.current = undefined;
      setConnection(undefined);
      void owner?.dispose().catch(() => undefined);
    }
    setWalletAddress(null);
  }, [testSigner]);

  const connectCcc = useCallback(() => {
    setError(null);
    // Mount the CCC connector only on demand (client-side), never during SSR/hydration.
    setConnectorMounted(true);
    setConnectorVisible(true);
  }, []);

  const value = useMemo<WalletAuthContextValue>(
    () => ({
      sessionAddress,
      sessionLoading,
      cccSigner,
      activeSigner,
      walletAddress,
      dialogOpen,
      openDialog: () => {
        setError(null);
        setDialogOpen(true);
      },
      closeDialog: () => {
        setDialogOpen(false);
        setConnectorVisible(false);
        setError(null);
      },
      connectCcc,
      signInWithActive,
      signInWithTestKey,
      signOut,
      disconnectWallet,
      signingIn,
      error,
      clearError: () => setError(null),
      testMode,
    }),
    [
      sessionAddress,
      sessionLoading,
      cccSigner,
      activeSigner,
      walletAddress,
      dialogOpen,
      connectCcc,
      signInWithActive,
      signInWithTestKey,
      signOut,
      disconnectWallet,
      signingIn,
      error,
      testMode,
    ],
  );

  return (
    <WalletAuthContext.Provider value={value}>
      {children}
      {connectorMounted ? (
        <Connector
          client={defaultTestnetClient as never}
          signersController={signersController as never}
          hideMark
          onClose={onConnectorClose as never}
          onConnection={onConnection as never}
          style={{
            ...CCC_CONNECTOR_STYLE,
            ...(connectorVisible ? {} : { display: "none" }),
          }}
        />
      ) : null}
      <WalletDialog />
    </WalletAuthContext.Provider>
  );
}

function WalletDialog() {
  const auth = useWalletAuth();
  const [testKey, setTestKey] = useState("");

  if (!auth.dialogOpen) return null;

  const hasWallet = !!auth.activeSigner && !!auth.walletAddress;

  return (
    <div className="fixed inset-0 z-[900] flex items-end justify-center p-4 sm:items-center" role="dialog" aria-modal="true" aria-label="Wallet and sign in">
      <button
        type="button"
        aria-label="Close wallet dialog"
        className="absolute inset-0 cursor-default bg-ink/45"
        onClick={auth.closeDialog}
      />
      <div className="relative w-full max-w-[460px] rounded-[22px] border border-line bg-white p-6 shadow-pop">
        <div className="mb-5 flex items-start justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 text-[17px] font-bold text-ink">
              <span className="flex h-8 w-8 items-center justify-center rounded-[10px] bg-surface text-ink">
                <WalletIcon size={17} />
              </span>
              {auth.sessionAddress ? "Wallet connected" : "Connect your CKB wallet"}
            </div>
            <p className="mt-1.5 text-[13.5px] leading-relaxed text-muted">
              {auth.sessionAddress
                ? "Your wallet is verified with a signed message. No transaction or fee is required."
                : "Sign a one-time message to prove your wallet address. DropLink never asks for your private key or seed phrase."}
            </p>
          </div>
          <button
            type="button"
            onClick={auth.closeDialog}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-muted transition-colors hover:bg-surface hover:text-ink"
            aria-label="Close"
          >
            <CloseIcon size={18} />
          </button>
        </div>

        {auth.sessionAddress ? (
          <div className="space-y-4">
            <div className="rounded-[14px] border border-brand/20 bg-brand-tint p-4">
              <div className="flex items-center gap-2 text-[13px] font-semibold text-brand-dark">
                <CheckIcon size={15} /> Signed in
              </div>
              <div className="mono mt-1.5 text-[13px] break-all text-ink">{auth.sessionAddress}</div>
            </div>
            <button type="button" className="btn btn-secondary w-full" onClick={() => void auth.signOut()}>
              Sign out
            </button>
          </div>
        ) : (
          <div className="space-y-4">
            {hasWallet ? (
              <div className="space-y-3">
                <div className="rounded-[14px] border border-line bg-surface p-4">
                  <div className="text-[12.5px] font-semibold tracking-wide text-muted uppercase">Wallet detected</div>
                  <div className="mono mt-1 text-[13px] break-all text-ink">{auth.walletAddress}</div>
                </div>
                <button
                  type="button"
                  className="btn btn-primary w-full"
                  onClick={() => void auth.signInWithActive()}
                  disabled={auth.signingIn}
                >
                  {auth.signingIn ? <SpinnerIcon size={16} /> : null}
                  {auth.signingIn ? "Waiting for signature…" : "Sign in to DropLink"}
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm w-full"
                  onClick={() => void auth.disconnectWallet()}
                  disabled={auth.signingIn}
                >
                  Use a different wallet
                </button>
              </div>
            ) : (
              <button type="button" className="btn btn-dark w-full" onClick={auth.connectCcc}>
                <WalletIcon size={17} />
                Connect CKB wallet
              </button>
            )}

            {auth.testMode && !hasWallet ? (
              <div className="border-t border-line pt-4">
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-[13px] font-semibold text-ink">Test wallet (local development)</span>
                  <span className="rounded-full bg-warning-soft px-2 py-0.5 text-[11px] font-semibold text-warning">TESTNET ONLY</span>
                </div>
                <p className="mb-2.5 text-[12.5px] leading-relaxed text-muted">
                  Sign in with a CKB testnet private key. The key stays in this browser tab and is used only to sign the login message.
                </p>
                <div className="flex flex-col gap-2 sm:flex-row">
                  <input
                    type="password"
                    value={testKey}
                    onChange={(e) => setTestKey(e.target.value)}
                    placeholder="64-char hex private key"
                    autoComplete="off"
                    spellCheck={false}
                    className="field-input mono h-11 text-[13px]"
                    aria-label="Test wallet private key"
                    data-testid="test-wallet-key"
                  />
                  <button
                    type="button"
                    className="btn btn-secondary shrink-0"
                    disabled={auth.signingIn || testKey.trim().length === 0}
                    onClick={() => void auth.signInWithTestKey(testKey)}
                  >
                    {auth.signingIn ? <SpinnerIcon size={16} /> : null}
                    Sign in
                  </button>
                </div>
                <button
                  type="button"
                  className="btn btn-accent mt-2.5 h-11 w-full text-[13.5px]"
                  disabled={auth.signingIn}
                  onClick={() => void auth.signInWithTestKey(DEMO_TEST_PRIVATE_KEY)}
                  data-testid="demo-key-signin"
                >
                  {auth.signingIn ? <SpinnerIcon size={16} /> : <SparkIcon size={15} />}
                  Sign in with demo testnet key
                </button>
                <p className="mt-1.5 text-[11.5px] leading-relaxed text-muted">
                  Public disposable testnet key used in the DropLink demo (holds testnet cWBTC and Spores). It only signs
                  the login message. Never use it for real funds.
                </p>
              </div>
            ) : null}

            {auth.error ? <Notice tone="danger">{auth.error}</Notice> : null}
          </div>
        )}
      </div>
    </div>
  );
}
