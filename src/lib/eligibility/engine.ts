import type { RequirementType as PrismaRequirementType } from "@prisma/client";
import { parseCkbAddress } from "../ckb/client";
import { resolveCkbAdapters, type CkbAdapters } from "../ckb/eligibility";
import { prisma } from "../prisma";
import { getSocialService } from "../social/service";
import type { RequirementStatus, SocialVerificationService } from "../social/types";
import type { StoredRequirement } from "./config";
import { describeRequirement } from "./describe";

export type RequirementEvaluation = {
  type: StoredRequirement["type"];
  label: string;
  status: RequirementStatus;
  satisfied: boolean;
  reason?: string;
  details?: Record<string, string | number | boolean | null>;
};

export type EligibilityResult = {
  eligible: boolean;
  requirements: RequirementEvaluation[];
};

export type EligibilityDeps = {
  ckb?: Partial<CkbAdapters>;
  social?: SocialVerificationService;
};

const SOCIAL_TYPES = new Set(["DISCORD_MEMBER", "TELEGRAM_MEMBER", "X_FOLLOW", "X_ACCOUNT"]);

export function isSocialRequirement(type: StoredRequirement["type"]): boolean {
  return SOCIAL_TYPES.has(type);
}

/** Convert DB rows (type + JSON config) into StoredRequirement objects. */
export function fromRequirementRows(
  rows: { type: PrismaRequirementType; config: unknown }[],
): StoredRequirement[] {
  return rows.map((row) => ({ type: row.type, config: row.config }) as StoredRequirement);
}

function outcome(
  req: StoredRequirement,
  status: RequirementStatus,
  reason?: string,
  details?: RequirementEvaluation["details"],
): RequirementEvaluation {
  let label: string = req.type;
  try {
    label = describeRequirement(req);
  } catch {
    // keep type as label
  }
  return {
    type: req.type,
    label,
    status,
    satisfied: status === "eligible",
    ...(reason ? { reason } : {}),
    ...(details ? { details } : {}),
  };
}

async function evaluateOne(
  campaignId: string,
  claimantAddress: string,
  req: StoredRequirement,
  ckb: CkbAdapters,
  social: SocialVerificationService,
): Promise<RequirementEvaluation> {
  switch (req.type) {
    case "UDT_HOLD": {
      try {
        const { balance } = await ckb.getUdtBalance(claimantAddress, req.config.typeScript);
        const required = BigInt(req.config.minAmount);
        const details = {
          required: req.config.minAmount,
          observed: balance.toString(),
          decimals: req.config.decimals,
          tokenSymbol: req.config.tokenSymbol,
        };
        if (balance >= required) {
          return outcome(req, "eligible", `Balance meets the minimum (${req.config.tokenSymbol}).`, details);
        }
        return outcome(
          req,
          "ineligible",
          `This wallet doesn't hold enough ${req.config.tokenSymbol} for this drop.`,
          details,
        );
      } catch (e) {
        console.error("[droplink] UDT eligibility query failed:", e);
        return outcome(req, "unavailable", "Could not verify token ownership on CKB right now. Please try again shortly.");
      }
    }
    case "NFT_HOLD": {
      try {
        const count = await ckb.getTypeScriptCellCount(claimantAddress, req.config.typeScript);
        const details = { required: req.config.minCount, observed: count };
        if (count >= req.config.minCount) {
          return outcome(req, "eligible", "Required NFT found in this wallet.", details);
        }
        return outcome(req, "ineligible", "This wallet doesn't hold an NFT from the required collection.", details);
      } catch (e) {
        console.error("[droplink] NFT eligibility query failed:", e);
        return outcome(req, "unavailable", "Could not verify NFT ownership on CKB right now. Please try again shortly.");
      }
    }
    case "SPORE_HOLD": {
      try {
        const count = await ckb.getSporeCount(claimantAddress, req.config.clusterId);
        const details = { required: req.config.minCount, observed: count };
        if (count >= req.config.minCount) {
          return outcome(req, "eligible", "Required Spore NFT found in this wallet.", details);
        }
        return outcome(
          req,
          "ineligible",
          req.config.clusterId
            ? "This wallet doesn't hold a Spore from the required cluster."
            : "This wallet doesn't hold a Spore NFT.",
          details,
        );
      } catch (e) {
        console.error("[droplink] Spore eligibility query failed:", e);
        return outcome(req, "unavailable", "Could not verify Spore ownership on CKB right now. Please try again shortly.");
      }
    }
    case "ALLOWLIST": {
      try {
        const parsed = await parseCkbAddress(claimantAddress);
        const entry = await prisma.campaignAllowlistEntry.findUnique({
          where: { campaignId_addressHash: { campaignId, addressHash: parsed.scriptHash } },
          select: { id: true },
        });
        if (entry) return outcome(req, "eligible", "This wallet is on the allowlist.");
        return outcome(req, "ineligible", "This wallet is not on the allowlist for this drop.");
      } catch (e) {
        console.error("[droplink] allowlist eligibility query failed:", e);
        return outcome(req, "unavailable", "Could not verify the allowlist right now. Please try again shortly.");
      }
    }
    case "DISCORD_MEMBER": {
      try {
        const res = await social.verifyDiscord(claimantAddress, req.config);
        return outcome(req, res.status, res.reason, res.details);
      } catch (e) {
        console.error("[droplink] Discord verification failed:", e);
        return outcome(req, "unavailable", "Discord verification is temporarily unavailable. Please try again.");
      }
    }
    case "TELEGRAM_MEMBER": {
      try {
        const res = await social.verifyTelegram(claimantAddress, req.config);
        return outcome(req, res.status, res.reason, res.details);
      } catch (e) {
        console.error("[droplink] Telegram verification failed:", e);
        return outcome(req, "unavailable", "Telegram verification is temporarily unavailable. Please try again.");
      }
    }
    case "X_FOLLOW": {
      try {
        const res = await social.verifyXFollow(claimantAddress, req.config);
        return outcome(req, res.status, res.reason, res.details);
      } catch (e) {
        console.error("[droplink] X follow verification failed:", e);
        return outcome(req, "unavailable", "X verification is temporarily unavailable. Please try again.");
      }
    }
    case "X_ACCOUNT": {
      try {
        const res = await social.verifyXAccount(claimantAddress);
        return outcome(req, res.status, res.reason, res.details);
      } catch (e) {
        console.error("[droplink] X account verification failed:", e);
        return outcome(req, "unavailable", "X verification is temporarily unavailable. Please try again.");
      }
    }
  }
}

/**
 * Evaluates all requirements for a claimant (AND semantics). An empty list
 * means anyone can claim. Never trusts frontend-supplied eligibility data.
 */
export async function evaluateEligibility(params: {
  campaignId: string;
  claimantAddress: string;
  requirements: StoredRequirement[];
  deps?: EligibilityDeps;
}): Promise<EligibilityResult> {
  const { campaignId, claimantAddress, requirements } = params;
  if (requirements.length === 0) {
    return { eligible: true, requirements: [] };
  }
  const ckb = resolveCkbAdapters(params.deps?.ckb);
  const social = params.deps?.social ?? getSocialService();

  const results: RequirementEvaluation[] = [];
  for (const req of requirements) {
    results.push(await evaluateOne(campaignId, claimantAddress, req, ckb, social));
  }
  return {
    eligible: results.every((r) => r.satisfied),
    requirements: results,
  };
}
