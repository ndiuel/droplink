import { ccc } from "@ckb-ccc/core";
import { findSpores } from "@ckb-ccc/spore";
import type { ScriptConfig } from "../eligibility/config";
import { getCkbClient, parseCkbAddress } from "./client";

/** Minimum cell data length for a UDT amount (u128 little-endian). */
const UDT_AMOUNT_BYTES = 16;

/**
 * Parse the UDT amount stored in the first 16 bytes of a cell's data (u128 LE),
 * which is the xUDT / sUDT balance layout.
 */
export function parseUdtAmount(outputData: string): bigint {
  const hex = outputData.startsWith("0x") ? outputData.slice(2) : outputData;
  if (hex.length < UDT_AMOUNT_BYTES * 2) return 0n;
  const bytes = hex.slice(0, UDT_AMOUNT_BYTES * 2).match(/.{2}/g) ?? [];
  let value = 0n;
  for (let i = UDT_AMOUNT_BYTES - 1; i >= 0; i--) {
    value = (value << 8n) | BigInt(parseInt(bytes[i], 16));
  }
  return value;
}

export function scriptConfigToCcc(script: ScriptConfig): ccc.Script {
  return ccc.Script.from({
    codeHash: script.codeHash,
    hashType: script.hashType,
    args: script.args,
  });
}

export type UdtBalance = { balance: bigint; cells: number };
export type AssetInspection = { exists: boolean; sampleDataBytes: number | null };

/** On-chain CKB verification operations (injectable for tests). */
export interface CkbAdapters {
  /** Sum live UDT cells (xUDT/sUDT layout) owned by the address for a type script. */
  getUdtBalance(address: string, typeScript: ScriptConfig): Promise<UdtBalance>;
  /** Count live cells owned by the address whose type script exactly matches. */
  getTypeScriptCellCount(address: string, typeScript: ScriptConfig): Promise<number>;
  /** Count Spore NFTs owned by the address (optionally only those in a cluster). */
  getSporeCount(address: string, clusterId: string | null): Promise<number>;
  /** Check whether any live cell of a type script exists on-chain and inspect its data size. */
  inspectTypeScript(typeScript: ScriptConfig): Promise<AssetInspection>;
}

/**
 * Real on-chain verification via the CKB indexer (through CCC) and the official
 * Spore SDK. Frontend input is never trusted for balances or ownership.
 */
export class CkbAdapter implements CkbAdapters {
  async getUdtBalance(address: string, typeScript: ScriptConfig): Promise<UdtBalance> {
    const client = getCkbClient();
    const { script: lockScript } = await parseCkbAddress(address);
    const filterType = scriptConfigToCcc(typeScript);

    let balance = 0n;
    let cells = 0;
    // findCellsByLock pages through ALL matching live cells (limit = page size).
    for await (const cell of client.findCellsByLock(lockScript, filterType, true, "asc", 100)) {
      cells += 1;
      balance += parseUdtAmount(cell.outputData);
    }
    return { balance, cells };
  }

  async getTypeScriptCellCount(address: string, typeScript: ScriptConfig): Promise<number> {
    const client = getCkbClient();
    const { script: lockScript } = await parseCkbAddress(address);
    const filterType = scriptConfigToCcc(typeScript);
    let count = 0;
    for await (const _cell of client.findCellsByLock(lockScript, filterType, false, "asc", 100)) {
      void _cell;
      count += 1;
      if (count >= 100) break;
    }
    return count;
  }

  async getSporeCount(address: string, clusterId: string | null): Promise<number> {
    const client = getCkbClient();
    const { script: lockScript } = await parseCkbAddress(address);
    let count = 0;
    // @ckb-ccc/spore ships its own @ckb-ccc/core typings; the runtime client is an
    // instance of the same CCC client API, so bridge the types at this boundary.
    for await (const _spore of findSpores({
      client: client as never,
      lock: lockScript as never,
      ...(clusterId ? { clusterId } : {}),
    })) {
      void _spore;
      count += 1;
      if (count >= 100) break;
    }
    return count;
  }

  async inspectTypeScript(typeScript: ScriptConfig): Promise<AssetInspection> {
    const client = getCkbClient();
    const script = scriptConfigToCcc(typeScript);
    const cell = await client.findSingletonCellByType(script, true);
    if (!cell) return { exists: false, sampleDataBytes: null };
    const dataHex = cell.outputData.startsWith("0x") ? cell.outputData.slice(2) : cell.outputData;
    return { exists: true, sampleDataBytes: Math.floor(dataHex.length / 2) };
  }
}

let defaultAdapters: CkbAdapters | undefined;
export function getCkbAdapters(): CkbAdapters {
  if (!defaultAdapters) defaultAdapters = new CkbAdapter();
  return defaultAdapters;
}

function mergeWithBase(base: CkbAdapters, overrides?: Partial<CkbAdapters>): CkbAdapters {
  if (!overrides) return base;
  return {
    getUdtBalance: overrides.getUdtBalance ? overrides.getUdtBalance.bind(overrides) : base.getUdtBalance.bind(base),
    getTypeScriptCellCount: overrides.getTypeScriptCellCount
      ? overrides.getTypeScriptCellCount.bind(overrides)
      : base.getTypeScriptCellCount.bind(base),
    getSporeCount: overrides.getSporeCount ? overrides.getSporeCount.bind(overrides) : base.getSporeCount.bind(base),
    inspectTypeScript: overrides.inspectTypeScript
      ? overrides.inspectTypeScript.bind(overrides)
      : base.inspectTypeScript.bind(base),
  };
}

/** Merge optional adapter overrides (e.g. test doubles) with the default CKB adapters. */
export function resolveCkbAdapters(overrides?: Partial<CkbAdapters>): CkbAdapters {
  return mergeWithBase(getCkbAdapters(), overrides);
}

/** Replace CKB adapters in tests. Pass a partial object; unspecified methods use the real adapter. */
export function setCkbAdaptersForTests(overrides: Partial<CkbAdapters> | undefined): void {
  defaultAdapters = overrides ? mergeWithBase(new CkbAdapter(), overrides) : undefined;
}
