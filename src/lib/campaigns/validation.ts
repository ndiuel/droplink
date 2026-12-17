import { z } from "zod";
import { LIMITS } from "../config";
import { AppError } from "../errors";
import { parseCkbToShannons, parseTokenAmount, shortRef } from "../money";
import { parseCkbAddress } from "../ckb/client";
import { resolveCkbAdapters, type CkbAdapters } from "../ckb/eligibility";
import { getSocialAvailability, type ProviderAvailability } from "../social/config";
import { getSocialService } from "../social/service";
import type { SocialVerificationService } from "../social/types";
import {
  createRequirementSchema,
  normalizeScript,
  type CreateRequirementInput,
  type ScriptConfig,
  type StoredRequirement,
} from "../eligibility/config";

export const createCampaignSchema = z.object({
  title: z.string().trim().min(3, "Title must be at least 3 characters").max(80, "Title must be at most 80 characters"),
  description: z
    .string()
    .trim()
    .min(8, "Description must be at least 8 characters")
    .max(280, "Description must be at most 280 characters"),
  rewardCkb: z.string().trim().min(1, "Reward per claimant is required"),
  maxClaimants: z
    .number({ message: "Maximum claimants must be a number" })
    .int("Maximum claimants must be a whole number")
    .min(1, "At least 1 claimant is required")
    .max(LIMITS.maxClaimants, `At most ${LIMITS.maxClaimants} claimants are allowed`),
  expiresAt: z.string().min(1, "Expiration date is required"),
  requirements: z
    .array(createRequirementSchema)
    .max(6, "At most 6 eligibility requirements are supported")
    .optional()
    .default([]),
});

export type CreateCampaignRequest = z.infer<typeof createCampaignSchema>;

export type CampaignInput = {
  title: string;
  description: string;
  rewardPerClaimant: bigint;
  maxClaimants: number;
  totalFunding: bigint;
  expiresAt: Date;
  requirements: StoredRequirement[];
  allowlistHashes: string[];
};

export type CampaignValidationDeps = {
  ckb?: Partial<CkbAdapters>;
  social?: SocialVerificationService;
  availability?: ProviderAvailability;
};

/** Upper bound on a campaign's total pool: 10,000,000 CKB. */
const MAX_TOTAL_FUNDING = 10_000_000n * 100_000_000n;
const MAX_ALLOWLIST_ENTRIES = 5000;

function validationError(message: string, field = "requirements"): AppError {
  return new AppError("VALIDATION_ERROR", message, 400, { field });
}

async function buildUdtRequirement(
  req: Extract<CreateRequirementInput, { type: "UDT_HOLD" }>,
  ckb: CkbAdapters,
): Promise<StoredRequirement> {
  let raw: bigint;
  try {
    raw = parseTokenAmount(req.minAmount, req.decimals);
  } catch (e) {
    throw validationError(e instanceof Error ? e.message : "Invalid minimum token balance");
  }
  if (raw <= 0n) throw validationError("Minimum token balance must be greater than zero");
  const typeScript = normalizeScript(req.typeScript);

  let inspection;
  try {
    inspection = await ckb.inspectTypeScript(typeScript);
  } catch (e) {
    console.error("[droplink] type script inspection failed:", e);
    throw new AppError("CKB_UNAVAILABLE", "Could not check this token's type script on CKB right now. Please try again.", 503);
  }
  if (!inspection.exists) {
    throw validationError("No live cells exist for this type script on CKB testnet. Check the code hash, hash type and args.");
  }
  if (inspection.sampleDataBytes !== null && inspection.sampleDataBytes < 16) {
    throw validationError(
      "This type script doesn't look like a standard UDT (cell data is shorter than 16 bytes). Use the NFT / asset rule for non-fungible cells.",
    );
  }

  return {
    type: "UDT_HOLD",
    config: {
      tokenSymbol: req.tokenSymbol,
      ...(req.tokenName ? { tokenName: req.tokenName } : {}),
      decimals: req.decimals,
      minAmount: raw.toString(),
      typeScript,
    },
  };
}

async function buildNftRequirement(
  req: Extract<CreateRequirementInput, { type: "NFT_HOLD" }>,
  ckb: CkbAdapters,
): Promise<StoredRequirement> {
  const typeScript = normalizeScript(req.typeScript);
  let inspection;
  try {
    inspection = await ckb.inspectTypeScript(typeScript);
  } catch (e) {
    console.error("[droplink] NFT type script inspection failed:", e);
    throw new AppError("CKB_UNAVAILABLE", "Could not check this collection's type script on CKB right now. Please try again.", 503);
  }
  if (!inspection.exists) {
    throw validationError("No live cells exist for this NFT / asset type script on CKB testnet. Check the code hash, hash type and args.");
  }
  return { type: "NFT_HOLD", config: { typeScript, minCount: req.minCount ?? 1 } };
}

async function buildAllowlistRequirement(
  req: Extract<CreateRequirementInput, { type: "ALLOWLIST" }>,
): Promise<{ requirement: StoredRequirement; hashes: string[] }> {
  const tokens = req.addresses
    .flatMap((entry) => entry.split(/[\s,;]+/))
    .map((s) => s.trim())
    .filter(Boolean);
  if (tokens.length === 0) throw validationError("Add at least one wallet address to the allowlist");

  const hashes = new Set<string>();
  for (const token of tokens) {
    try {
      const parsed = await parseCkbAddress(token);
      hashes.add(parsed.scriptHash);
    } catch {
      throw validationError(`Not a valid CKB testnet address: ${shortRef(token, 14, 8)}`);
    }
    if (hashes.size > MAX_ALLOWLIST_ENTRIES) {
      throw validationError(`Allowlists can contain at most ${MAX_ALLOWLIST_ENTRIES} unique addresses`);
    }
  }
  return {
    requirement: { type: "ALLOWLIST", config: { count: hashes.size } },
    hashes: [...hashes],
  };
}

/**
 * Validates and normalizes campaign creation input. The total funding is always
 * computed server-side from reward × max claimants; eligibility requirements are
 * validated against CKB, configured providers and the allowlist.
 */
export async function validateCampaignInput(
  req: CreateCampaignRequest,
  now: Date = new Date(),
  deps?: CampaignValidationDeps,
): Promise<CampaignInput> {
  const title = req.title.trim();
  if (title.length < 3 || title.length > 80) {
    throw new AppError("VALIDATION_ERROR", "Title must be between 3 and 80 characters", 400, { field: "title" });
  }
  const description = req.description.trim();
  if (description.length < 8 || description.length > 280) {
    throw new AppError("VALIDATION_ERROR", "Description must be between 8 and 280 characters", 400, {
      field: "description",
    });
  }
  if (!Number.isInteger(req.maxClaimants) || req.maxClaimants < 1 || req.maxClaimants > LIMITS.maxClaimants) {
    throw new AppError(
      "VALIDATION_ERROR",
      `Maximum claimants must be a whole number between 1 and ${LIMITS.maxClaimants}`,
      400,
      { field: "maxClaimants" },
    );
  }

  let rewardPerClaimant: bigint;
  try {
    rewardPerClaimant = parseCkbToShannons(req.rewardCkb);
  } catch (e) {
    throw new AppError("VALIDATION_ERROR", e instanceof Error ? e.message : "Invalid reward amount", 400, {
      field: "rewardCkb",
    });
  }
  if (rewardPerClaimant <= 0n) {
    throw new AppError("VALIDATION_ERROR", "Reward per claimant must be greater than zero", 400, {
      field: "rewardCkb",
    });
  }
  if (rewardPerClaimant < LIMITS.minRewardShannons) {
    throw new AppError("VALIDATION_ERROR", "Reward per claimant must be at least 0.01 CKB", 400, {
      field: "rewardCkb",
    });
  }
  if (rewardPerClaimant > LIMITS.maxRewardShannons) {
    throw new AppError("VALIDATION_ERROR", "Reward per claimant is too large", 400, { field: "rewardCkb" });
  }

  const totalFunding = rewardPerClaimant * BigInt(req.maxClaimants);
  if (totalFunding > MAX_TOTAL_FUNDING) {
    throw new AppError("VALIDATION_ERROR", "Total reward pool is too large (max 10,000,000 CKB)", 400, {
      field: "rewardCkb",
    });
  }

  const expiresAt = new Date(req.expiresAt);
  if (Number.isNaN(expiresAt.getTime())) {
    throw new AppError("VALIDATION_ERROR", "Expiration date is invalid", 400, { field: "expiresAt" });
  }
  const delta = expiresAt.getTime() - now.getTime();
  if (delta < LIMITS.minExpiryMs) {
    throw new AppError("VALIDATION_ERROR", "Expiration must be at least 5 minutes in the future", 400, {
      field: "expiresAt",
    });
  }
  if (delta > LIMITS.maxExpiryMs) {
    throw new AppError("VALIDATION_ERROR", "Expiration must be within 365 days", 400, { field: "expiresAt" });
  }

  const ckb = resolveCkbAdapters(deps?.ckb);
  const social = deps?.social ?? getSocialService();
  const availability = deps?.availability ?? getSocialAvailability();

  const requirements: StoredRequirement[] = [];
  let allowlistHashes: string[] = [];
  const seenTypes = new Set<string>();

  for (const raw of req.requirements ?? []) {
    if (seenTypes.has(raw.type)) {
      throw validationError("Each type of eligibility requirement can only be added once.");
    }
    seenTypes.add(raw.type);

    switch (raw.type) {
      case "UDT_HOLD":
        requirements.push(await buildUdtRequirement(raw, ckb));
        break;
      case "NFT_HOLD":
        requirements.push(await buildNftRequirement(raw, ckb));
        break;
      case "SPORE_HOLD":
        requirements.push({
          type: "SPORE_HOLD",
          config: {
            clusterId: raw.clusterId ? raw.clusterId.toLowerCase() : null,
            minCount: raw.minCount ?? 1,
          },
        });
        break;
      case "ALLOWLIST": {
        const built = await buildAllowlistRequirement(raw);
        requirements.push(built.requirement);
        allowlistHashes = built.hashes;
        break;
      }
      case "DISCORD_MEMBER":
        if (!availability.discord) {
          throw validationError("Discord eligibility is not configured on this deployment.");
        }
        requirements.push({
          type: "DISCORD_MEMBER",
          config: { guildId: raw.guildId, roleId: raw.roleId || null },
        });
        break;
      case "TELEGRAM_MEMBER": {
        if (!availability.telegram) {
          throw validationError("Telegram eligibility is not configured on this deployment.");
        }
        let info;
        try {
          info = await social.validateTelegramChat(raw.chatId);
        } catch (e) {
          throw validationError(
            `Telegram: ${e instanceof Error ? e.message : "could not verify the chat"}. Make sure the DropLink bot is an administrator in the chat.`,
          );
        }
        if (!info.botIsAdmin) {
          throw validationError("The DropLink Telegram bot must be an administrator in the selected chat.");
        }
        requirements.push({
          type: "TELEGRAM_MEMBER",
          config: { chatId: info.chatId, chatTitle: info.title },
        });
        break;
      }
      case "X_ACCOUNT":
        if (!availability.x) throw validationError("X eligibility is not configured on this deployment.");
        requirements.push({ type: "X_ACCOUNT", config: {} });
        break;
      case "X_FOLLOW":
        if (!availability.x) throw validationError("X eligibility is not configured on this deployment.");
        if (!availability.xFollow) {
          throw validationError(
            "X follow verification is not enabled on this deployment (it needs X API access that allows reading following lists).",
          );
        }
        {
          const targetHandle = raw.targetHandle.trim().replace(/^@/, "").toLowerCase();
          if (!/^[a-z0-9_]{1,15}$/.test(targetHandle)) {
            throw validationError("Enter a valid X handle (letters, numbers, underscore; max 15).");
          }
          requirements.push({ type: "X_FOLLOW", config: { targetHandle } });
        }
        break;
    }
  }

  return {
    title,
    description,
    rewardPerClaimant,
    maxClaimants: req.maxClaimants,
    totalFunding,
    expiresAt,
    requirements,
    allowlistHashes,
  };
}

export function scriptSummary(script: ScriptConfig): string {
  return `${shortRef(script.codeHash, 8, 6)} (${script.hashType})`;
}
