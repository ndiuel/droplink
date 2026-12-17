import { z } from "zod";

/** Type script identifier for a CKB token / NFT / cell script. */
export type ScriptConfig = {
  codeHash: string;
  hashType: "type" | "data" | "data1" | "data2";
  args: string;
};

export const SCRIPT_HASH_TYPES = ["type", "data", "data1", "data2"] as const;

const hexEven = /^0x([0-9a-fA-F]{2})*$/;
const hex32 = /^0x[0-9a-fA-F]{64}$/;

export const scriptConfigSchema = z.object({
  codeHash: z.string().trim().regex(hex32, "Code hash must be 0x followed by 64 hex characters"),
  hashType: z.enum(SCRIPT_HASH_TYPES),
  args: z
    .string()
    .trim()
    .regex(hexEven, "Args must be 0x-prefixed hex bytes")
    .max(2048, "Args are too long"),
});

export const REQUIREMENT_TYPES = [
  "UDT_HOLD",
  "NFT_HOLD",
  "SPORE_HOLD",
  "ALLOWLIST",
  "DISCORD_MEMBER",
  "TELEGRAM_MEMBER",
  "X_FOLLOW",
  "X_ACCOUNT",
] as const;

export type RequirementType = (typeof REQUIREMENT_TYPES)[number];

// ---------------------------------------------------------------------------
// Stored requirement configs (validated, normalized; raw integer strings)
// ---------------------------------------------------------------------------

export type UdtHoldConfig = {
  tokenSymbol: string;
  tokenName?: string;
  decimals: number;
  /** Minimum balance in raw token base units (decimal integer string) */
  minAmount: string;
  typeScript: ScriptConfig;
};

export type NftHoldConfig = {
  typeScript: ScriptConfig;
  minCount: number;
};

export type SporeHoldConfig = {
  clusterId: string | null;
  minCount: number;
};

export type AllowlistConfig = {
  count: number;
};

export type DiscordMemberConfig = {
  guildId: string;
  roleId: string | null;
};

export type TelegramMemberConfig = {
  chatId: string;
  chatTitle?: string | null;
};

export type XFollowConfig = {
  targetHandle: string;
};

export type XAccountConfig = Record<string, never>;

export type StoredRequirement =
  | { type: "UDT_HOLD"; config: UdtHoldConfig }
  | { type: "NFT_HOLD"; config: NftHoldConfig }
  | { type: "SPORE_HOLD"; config: SporeHoldConfig }
  | { type: "ALLOWLIST"; config: AllowlistConfig }
  | { type: "DISCORD_MEMBER"; config: DiscordMemberConfig }
  | { type: "TELEGRAM_MEMBER"; config: TelegramMemberConfig }
  | { type: "X_FOLLOW"; config: XFollowConfig }
  | { type: "X_ACCOUNT"; config: XAccountConfig };

// ---------------------------------------------------------------------------
// Create-campaign input schemas
// ---------------------------------------------------------------------------

export const createRequirementSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("UDT_HOLD"),
    tokenSymbol: z
      .string()
      .trim()
      .min(1, "Token symbol is required")
      .max(16, "Token symbol is too long")
      .regex(/^[A-Za-z0-9._-]+$/, "Token symbol may contain letters, numbers, '.', '_' and '-'"),
    tokenName: z.string().trim().max(48, "Token name is too long").optional(),
    decimals: z.number().int("Decimals must be a whole number").min(0).max(18),
    minAmount: z.string().trim().min(1, "Minimum balance is required").max(40),
    typeScript: scriptConfigSchema,
  }),
  z.object({
    type: z.literal("NFT_HOLD"),
    minCount: z.number().int().min(1, "At least 1 NFT is required").max(100).optional(),
    typeScript: scriptConfigSchema,
  }),
  z.object({
    type: z.literal("SPORE_HOLD"),
    clusterId: z
      .string()
      .trim()
      .optional()
      .refine((v) => !v || hex32.test(v), "Cluster ID must be 0x followed by 64 hex characters"),
    minCount: z.number().int().min(1, "At least 1 Spore is required").max(100).optional(),
  }),
  z.object({
    type: z.literal("ALLOWLIST"),
    addresses: z
      .array(z.string().max(200))
      .min(1, "Add at least one wallet address to the allowlist")
      .max(6000, "Too many allowlist entries"),
  }),
  z.object({
    type: z.literal("DISCORD_MEMBER"),
    guildId: z
      .string()
      .trim()
      .regex(/^\d{5,25}$/, "Discord server ID must be a numeric ID (Developer Mode → Copy Server ID)"),
    roleId: z
      .string()
      .trim()
      .optional()
      .refine((v) => !v || /^\d{5,25}$/.test(v), "Role ID must be a numeric ID (or leave empty)"),
  }),
  z.object({
    type: z.literal("TELEGRAM_MEMBER"),
    chatId: z
      .string()
      .trim()
      .min(2, "Telegram chat is required")
      .max(80, "Telegram chat ID is too long")
      .refine(
        (v) => /^@[A-Za-z0-9_]{3,64}$/.test(v) || /^-\d{5,20}$/.test(v),
        "Enter a public @username or a numeric chat ID starting with -",
      ),
    chatTitle: z.string().trim().max(120).optional(),
  }),
  z.object({
    type: z.literal("X_FOLLOW"),
    targetHandle: z
      .string()
      .trim()
      .min(1, "X handle is required")
      .transform((v) => v.replace(/^@/, "").toLowerCase())
      .refine((v) => /^[a-z0-9_]{1,15}$/.test(v), "Enter a valid X handle (letters, numbers, underscore; max 15)"),
  }),
  z.object({
    type: z.literal("X_ACCOUNT"),
  }),
]);

export type CreateRequirementInput = z.infer<typeof createRequirementSchema>;

// ---------------------------------------------------------------------------
// Shared helpers (safe for client and server)
// ---------------------------------------------------------------------------

export function normalizeScript(script: ScriptConfig): ScriptConfig {
  return {
    codeHash: script.codeHash.toLowerCase(),
    hashType: script.hashType,
    args: script.args.toLowerCase(),
  };
}

export function scriptEquals(a: ScriptConfig, b: ScriptConfig): boolean {
  return (
    a.codeHash.toLowerCase() === b.codeHash.toLowerCase() &&
    a.hashType === b.hashType &&
    a.args.toLowerCase() === b.args.toLowerCase()
  );
}

export function parseAddressList(text: string): string[] {
  return text
    .split(/[\s,;]+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

/** Serialize a stored requirement for API/UI responses. */
export type RequirementView = StoredRequirement;
