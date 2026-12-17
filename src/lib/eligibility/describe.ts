import { formatTokenAmount, shortRef } from "../money";
import type { StoredRequirement } from "./config";

/** Human-readable summary of a stored eligibility requirement. */
export function describeRequirement(req: StoredRequirement): string {
  switch (req.type) {
    case "UDT_HOLD": {
      const { tokenSymbol, minAmount, decimals } = req.config;
      let formatted = minAmount;
      try {
        formatted = formatTokenAmount(BigInt(minAmount), decimals);
      } catch {
        // keep raw value
      }
      return `Hold at least ${formatted} ${tokenSymbol}`;
    }
    case "NFT_HOLD": {
      const n = req.config.minCount;
      return `Hold at least ${n} NFT${n === 1 ? "" : "s"} from collection ${shortRef(req.config.typeScript.codeHash, 8, 6)}`;
    }
    case "SPORE_HOLD": {
      const n = req.config.minCount;
      const base = `Hold at least ${n} Spore NFT${n === 1 ? "" : "s"}`;
      return req.config.clusterId ? `${base} in cluster ${shortRef(req.config.clusterId, 8, 6)}` : base;
    }
    case "ALLOWLIST":
      return `Wallet is on the allowlist (${req.config.count} address${req.config.count === 1 ? "" : "es"})`;
    case "DISCORD_MEMBER":
      return req.config.roleId
        ? `Be a member of Discord server ${req.config.guildId} with role ${req.config.roleId}`
        : `Be a member of Discord server ${req.config.guildId}`;
    case "TELEGRAM_MEMBER":
      return req.config.chatTitle
        ? `Join Telegram ${req.config.chatTitle} (${req.config.chatId})`
        : `Join Telegram ${req.config.chatId}`;
    case "X_FOLLOW":
      return `Follow @${req.config.targetHandle} on X`;
    case "X_ACCOUNT":
      return "Link an X account";
  }
}

export function describeRequirements(reqs: StoredRequirement[]): string[] {
  return reqs.map(describeRequirement);
}
