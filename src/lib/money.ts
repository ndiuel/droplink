const DECIMAL_RE = /^\d+(\.\d+)?$/;

/** Parse a positive decimal amount string into raw integer units. */
export function parseDecimalToUnits(input: string, decimals: number): bigint {
  const value = input.trim();
  if (!value) throw new Error("Amount is required");
  if (!DECIMAL_RE.test(value)) throw new Error("Enter a positive number");
  const [whole, frac = ""] = value.split(".");
  if (frac.length > decimals) {
    throw new Error(`Use at most ${decimals} decimal places`);
  }
  const padded = frac.padEnd(decimals, "0");
  return BigInt(whole) * 10n ** BigInt(decimals) + (padded ? BigInt(padded) : 0n);
}

export function formatUnits(units: bigint, decimals: number, maxDecimals = decimals): string {
  const negative = units < 0n;
  const abs = negative ? -units : units;
  const divisor = 10n ** BigInt(decimals);
  const whole = abs / divisor;
  const frac = (abs % divisor).toString().padStart(decimals, "0").slice(0, maxDecimals).replace(/0+$/, "");
  const wholeStr = whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${negative ? "-" : ""}${wholeStr}${frac ? `.${frac}` : ""}`;
}

/** 1 CKB = 100,000,000 shannons (8 decimals). */
export function parseCkbToShannons(input: string): bigint {
  return parseDecimalToUnits(input, 8);
}

export function formatCkb(shannons: bigint, options?: { unit?: boolean; maxDecimals?: number }): string {
  const text = formatUnits(shannons, 8, options?.maxDecimals ?? 8);
  return options?.unit === false ? text : `${text} CKB`;
}

export function formatTokenAmount(raw: bigint, decimals: number, symbol?: string): string {
  const text = formatUnits(raw, decimals, decimals);
  return symbol ? `${text} ${symbol}` : text;
}

export function parseTokenAmount(input: string, decimals: number): bigint {
  return parseDecimalToUnits(input, decimals);
}

/** Short display for addresses and payment hashes. */
export function shortRef(value: string, head = 8, tail = 6): string {
  if (value.length <= head + tail + 1) return value;
  return `${value.slice(0, head)}…${value.slice(-tail)}`;
}
