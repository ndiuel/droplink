import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { ccc } from "@ckb-ccc/core";
import { prisma } from "@/lib/prisma";
import { AppError } from "@/lib/errors";
import { getCkbClient } from "@/lib/ckb/client";
import {
  buildSignInMessage,
  createSignInNonce,
  verifySignIn,
  type SignerSignature,
} from "@/lib/auth/signin";
import {
  SESSION_MAX_AGE_SECONDS,
  signSessionToken,
  verifySessionToken,
} from "@/lib/auth/session";
import { resetDb, testPrivateKey } from "../helpers";

async function expectAppError(promise: Promise<unknown>, code: string, status?: number): Promise<AppError> {
  try {
    await promise;
  } catch (e) {
    expect(e).toBeInstanceOf(AppError);
    const err = e as AppError;
    expect(err.code).toBe(code);
    if (status !== undefined) expect(err.status).toBe(status);
    return err;
  }
  throw new Error(`Expected AppError(${code}) but resolved`);
}

async function signerFor(index: number) {
  return new ccc.SignerCkbPrivateKey(getCkbClient(), testPrivateKey(index));
}

async function signMessage(index: number, message: string): Promise<SignerSignature> {
  const signer = await signerFor(index);
  const sig = await signer.signMessage(message);
  return { signature: sig.signature, identity: sig.identity, signType: sig.signType };
}

describe("wallet authentication security", () => {
  beforeEach(async () => {
    await resetDb();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("creates a one-time nonce and verifies a real CKB wallet signature", async () => {
    const signer = await signerFor(7);
    const address = await signer.getRecommendedAddress();
    const nonce = await createSignInNonce(address);
    expect(nonce.message).toContain(`Address: ${nonce.address}`);
    expect(nonce.message).toContain(`Nonce: ${nonce.nonce}`);

    const signature = await signMessage(7, nonce.message);
    const verified = await verifySignIn({ address, nonce: nonce.nonce, signature });
    expect(verified.address).toBe(nonce.address);
    expect(await prisma.authNonce.count()).toBe(0); // consumed
  });

  it("rejects nonce replay", async () => {
    const signer = await signerFor(7);
    const address = await signer.getRecommendedAddress();
    const nonce = await createSignInNonce(address);
    const signature = await signMessage(7, nonce.message);
    await verifySignIn({ address, nonce: nonce.nonce, signature });

    await expectAppError(verifySignIn({ address, nonce: nonce.nonce, signature }), "UNAUTHORIZED", 401);
  });

  it("rejects an expired nonce", async () => {
    const signer = await signerFor(8);
    const address = await signer.getRecommendedAddress();
    const nonce = await createSignInNonce(address);
    await prisma.authNonce.update({ where: { nonce: nonce.nonce }, data: { expiresAt: new Date(Date.now() - 1000) } });
    const signature = await signMessage(8, nonce.message);
    await expectAppError(verifySignIn({ address, nonce: nonce.nonce, signature }), "UNAUTHORIZED", 401);
  });

  it("rejects a nonce that was never issued", async () => {
    const signer = await signerFor(8);
    const address = await signer.getRecommendedAddress();
    const signature = await signMessage(8, buildSignInMessage(address, "attacker-nonce"));
    await expectAppError(verifySignIn({ address, nonce: "attacker-nonce", signature }), "UNAUTHORIZED", 401);
  });

  it("rejects a signature for a different message (replay of another login message)", async () => {
    const signer = await signerFor(9);
    const address = await signer.getRecommendedAddress();
    const nonce = await createSignInNonce(address);
    const otherNonce = await createSignInNonce(address);
    const signatureForOther = await signMessage(9, otherNonce.message);
    await expectAppError(verifySignIn({ address, nonce: nonce.nonce, signature: signatureForOther }), "UNAUTHORIZED", 401);
  });

  it("rejects a valid signature from wallet A when claiming to be wallet B", async () => {
    const signerA = await signerFor(10);
    const signerB = await signerFor(11);
    const addressA = await signerA.getRecommendedAddress();
    const addressB = await signerB.getRecommendedAddress();
    const nonceB = await createSignInNonce(addressB);
    // Attacker signs the exact message for address B using their own key A.
    const sigA = await signMessage(10, nonceB.message);
    await expectAppError(verifySignIn({ address: addressB, nonce: nonceB.nonce, signature: sigA }), "UNAUTHORIZED", 401);
    // Sanity check: address A cannot consume B's nonce either.
    await expectAppError(verifySignIn({ address: addressA, nonce: nonceB.nonce, signature: sigA }), "UNAUTHORIZED", 401);
  });

  it("rejects tampered signature bytes and unknown sign types", async () => {
    const signer = await signerFor(12);
    const address = await signer.getRecommendedAddress();
    const nonce = await createSignInNonce(address);
    const good = await signMessage(12, nonce.message);
    // Tamper with the r value (the trailing recovery byte is not part of ECDSA verification).
    const raw = good.signature.replace(/^0x/, "");
    const tamperedRaw = (raw[0] === "0" ? "1" : "0") + raw.slice(1);
    const tampered = { ...good, signature: "0x" + tamperedRaw };
    expect(tampered.signature).not.toBe(good.signature);
    await expectAppError(verifySignIn({ address, nonce: nonce.nonce, signature: tampered }), "UNAUTHORIZED", 401);
    await expectAppError(
      verifySignIn({ address, nonce: nonce.nonce, signature: { ...good, signType: "Unknown" } }),
      "UNAUTHORIZED",
      401,
    );
  });

  it("rejects malformed and non-testnet addresses", async () => {
    await expectAppError(createSignInNonce("not-an-address"), "BAD_REQUEST", 400);
    const signer = await signerFor(13);
    const mainnet = await signer.getRecommendedAddressObj();
    // Build a mainnet-prefixed address to confirm only testnet addresses are accepted.
    const mainnetAddress = new ccc.Address(mainnet.script, "ckb").toString();
    await expectAppError(createSignInNonce(mainnetAddress), "BAD_REQUEST", 400);
    await expectAppError(
      verifySignIn({ address: "bad", nonce: "x", signature: { signature: "0x", identity: "0x", signType: "CkbSecp256k1" } }),
      "BAD_REQUEST",
      400,
    );
  });

  it("accepts both legacy (ckt1qyq...) and full (ckt1qzda...) address formats for the same wallet", async () => {
    const signer = await signerFor(14);
    const full = await signer.getRecommendedAddress();
    const parsed = await ccc.Address.fromString(full, getCkbClient());
    const legacy = new ccc.Address(parsed.script, "ckt").toString();
    // createSignInNonce canonicalizes both forms to the same address.
    const n1 = await createSignInNonce(full);
    const n2 = await createSignInNonce(legacy);
    expect(n1.address).toBe(n2.address);
    expect(n2.message).toContain(n1.address);
  });
});

describe("session cookie tokens", () => {
  it("signs and verifies a session token", () => {
    const token = signSessionToken("ckt1qtestaddress");
    const payload = verifySessionToken(token);
    expect(payload?.sub).toBe("ckt1qtestaddress");
    expect(payload!.exp - payload!.iat).toBe(SESSION_MAX_AGE_SECONDS);
  });

  it("rejects tampered payloads, tampered signatures, garbage and expired tokens", () => {
    const token = signSessionToken("ckt1qtestaddress");
    const [body, sig] = token.split(".");
    const forgedBody = Buffer.from(JSON.stringify({ sub: "ckt1qattacker", iat: 1, exp: 9999999999 })).toString("base64url");
    expect(verifySessionToken(`${forgedBody}.${sig}`)).toBeNull();
    expect(verifySessionToken(`${body}.${sig.slice(0, -2)}xx`)).toBeNull();
    expect(verifySessionToken("garbage")).toBeNull();
    expect(verifySessionToken("")).toBeNull();
    expect(verifySessionToken(undefined)).toBeNull();
    const expired = signSessionToken("ckt1qtestaddress", Date.now() - (SESSION_MAX_AGE_SECONDS + 10) * 1000);
    expect(verifySessionToken(expired)).toBeNull();
    // Sanity: body was not accidentally equal to the forged body
    expect(forgedBody).not.toBe(body);
  });

  it("rejects tokens signed with a different secret", () => {
    const token = signSessionToken("ckt1qtestaddress");
    const original = process.env.AUTH_SECRET;
    process.env.AUTH_SECRET = "a-completely-different-secret-0123456789";
    try {
      expect(verifySessionToken(token)).toBeNull();
    } finally {
      process.env.AUTH_SECRET = original;
    }
  });
});
