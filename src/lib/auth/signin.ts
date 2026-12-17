import { randomBytes } from "node:crypto";
import { ccc } from "@ckb-ccc/core";
import { AppError } from "../errors";
import { prisma } from "../prisma";
import { getCkbClient, parseCkbAddress } from "../ckb/client";

export const NONCE_TTL_MS = 5 * 60 * 1000;

export type SignerSignature = {
  signature: string;
  identity: string;
  signType: string;
};

export const SUPPORTED_SIGN_TYPES = [
  "CkbSecp256k1",
  "JoyId",
  "EvmPersonal",
  "BtcEcdsa",
  "NostrEvent",
  "DogeEcdsa",
] as const;

/** Deterministic sign-in message bound to the canonical address and a one-time nonce. */
export function buildSignInMessage(canonicalAddress: string, nonce: string): string {
  return [
    "DropLink wants you to sign in with your CKB wallet.",
    "",
    `Address: ${canonicalAddress}`,
    `Nonce: ${nonce}`,
    "",
    "This request will not trigger a blockchain transaction or cost any fees.",
  ].join("\n");
}

export async function createSignInNonce(rawAddress: string): Promise<{
  address: string;
  nonce: string;
  message: string;
  expiresAt: string;
}> {
  const parsed = await parseCkbAddress(rawAddress);
  const nonce = randomBytes(16).toString("hex");
  const expiresAt = new Date(Date.now() + NONCE_TTL_MS);
  // Opportunistic cleanup of expired nonces.
  await prisma.authNonce.deleteMany({ where: { expiresAt: { lt: new Date() } } }).catch(() => undefined);
  await prisma.authNonce.create({
    data: { address: parsed.address, nonce, expiresAt },
  });
  return {
    address: parsed.address,
    nonce,
    message: buildSignInMessage(parsed.address, nonce),
    expiresAt: expiresAt.toISOString(),
  };
}

export async function verifySignIn(params: {
  address: string;
  nonce: string;
  signature: SignerSignature;
}): Promise<{ address: string }> {
  let parsed;
  try {
    parsed = await parseCkbAddress(params.address);
  } catch {
    throw new AppError("BAD_REQUEST", "Invalid CKB address", 400);
  }

  const stored = await prisma.authNonce.findUnique({ where: { nonce: params.nonce } });
  if (!stored || stored.address !== parsed.address || stored.expiresAt.getTime() <= Date.now()) {
    throw new AppError("UNAUTHORIZED", "Sign-in request expired or unknown. Please try again.", 401);
  }

  const message = buildSignInMessage(parsed.address, stored.nonce);
  const client = getCkbClient();
  let signature: ccc.Signature;
  try {
    signature = new ccc.Signature(
      params.signature.signature,
      params.signature.identity,
      params.signature.signType as ccc.SignerSignType,
    );
  } catch {
    throw new AppError("UNAUTHORIZED", "Invalid signature format", 401);
  }

  let valid = false;
  try {
    valid = await ccc.Signer.verifyMessage(message, signature);
  } catch {
    valid = false;
  }
  if (!valid) {
    throw new AppError("UNAUTHORIZED", "Signature verification failed", 401);
  }

  // Ensure the signature was produced by the wallet that owns the claimed address.
  let signer: ccc.Signer | undefined;
  try {
    signer = await ccc.Signer.fromSignature(client, signature, message);
  } catch {
    signer = undefined;
  }
  if (!signer) {
    throw new AppError("UNAUTHORIZED", "Could not derive a signer from the signature", 401);
  }

  let matches = false;
  try {
    const addresses = await signer.getAddresses();
    for (const address of addresses) {
      try {
        const candidate = await ccc.Address.fromString(address, client);
        if (candidate.script.hash() === parsed.scriptHash) {
          matches = true;
          break;
        }
      } catch {
        // ignore unparseable derived address
      }
    }
  } catch {
    matches = false;
  }
  if (!matches) {
    throw new AppError("UNAUTHORIZED", "Signature does not match the claimed wallet address", 401);
  }

  // One-time nonce: consume it atomically.
  const consumed = await prisma.authNonce.deleteMany({ where: { nonce: stored.nonce } });
  if (consumed.count !== 1) {
    throw new AppError("UNAUTHORIZED", "Sign-in request was already used", 401);
  }

  return { address: parsed.address };
}
