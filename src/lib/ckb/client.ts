import { ccc } from "@ckb-ccc/core";
import { getCkbRpcUrl } from "../config";
import { AppError } from "../errors";

let cachedClient: ccc.ClientPublicTestnet | undefined;

/** Server-side CCC client for CKB testnet (HTTP JSON-RPC, no WebSocket). */
export function getCkbClient(): ccc.ClientPublicTestnet {
  if (!cachedClient) {
    cachedClient = new ccc.ClientPublicTestnet({ url: getCkbRpcUrl() });
  }
  return cachedClient;
}

export type ParsedAddress = {
  /** Canonical address string (chosen by the server, independent of input format) */
  address: string;
  script: ccc.Script;
  scriptHash: string;
};

/**
 * Parses a CKB testnet address and returns its canonical form + lock script.
 * Throws AppError(400) for malformed or non-testnet addresses.
 */
export async function parseCkbAddress(address: string): Promise<ParsedAddress> {
  const client = getCkbClient();
  const trimmed = address.trim();
  if (!trimmed || trimmed.length > 200) {
    throw new AppError("BAD_REQUEST", "Invalid CKB address", 400);
  }
  let parsed: ccc.Address;
  try {
    parsed = await ccc.Address.fromString(trimmed, client);
  } catch {
    throw new AppError("BAD_REQUEST", "Invalid CKB testnet address", 400);
  }
  if (parsed.prefix !== "ckt") {
    throw new AppError("BAD_REQUEST", "Only CKB testnet addresses (ckt1...) are supported", 400);
  }
  return {
    address: ccc.Address.fromScript(parsed.script, client).toString(),
    script: parsed.script,
    scriptHash: parsed.script.hash(),
  };
}
