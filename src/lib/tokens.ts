/**
 * Curated registry of CKB tokens that can back an eligibility rule.
 * Only tokens listed here are implemented and verifiable on-chain.
 */

export type TokenScript = {
  codeHash: string;
  hashType: "type" | "data" | "data1" | "data2";
  args: string;
};

export type TokenDef = {
  symbol: string;
  name: string;
  decimals: number;
  network: "testnet";
  typeScript: TokenScript;
  faucetUrl: string;
  description: string;
};

const TESTNET_TOKENS: TokenDef[] = [
  {
    symbol: "cWBTC",
    name: "Wrapped BTC (test token)",
    decimals: 8,
    network: "testnet",
    typeScript: {
      codeHash: "0x25c29dc317811a6f6f3985a7a9ebc4838bd388d19d0feeecf0bcd60f6c0975bb",
      hashType: "type",
      args: "0x9a1086531ed6dc69e0bd44cef5278e03faf3015b31aff60b08fb87663ce8507100000000",
    },
    faucetUrl: "https://faucet-cwbtc.ckb.dev/",
    description: "CKB testnet UDT with 8 decimals. Free from the cWBTC testnet faucet.",
  },
];

export function listSupportedTokens(): TokenDef[] {
  return TESTNET_TOKENS;
}

export function getToken(symbol: string | null | undefined): TokenDef | undefined {
  if (!symbol) return undefined;
  return TESTNET_TOKENS.find((t) => t.symbol === symbol);
}
