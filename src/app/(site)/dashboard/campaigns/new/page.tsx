import type { Metadata } from "next";
import { ConnectPanel } from "@/components/ConnectPanel";
import { CreateCampaignForm } from "@/components/CreateCampaignForm";
import { getSessionAddress } from "@/lib/auth/session";
import { listSupportedTokens } from "@/lib/tokens";
import { defaultCampaignExpiryLocal } from "@/lib/format";
import { getSocialAvailability } from "@/lib/social/config";
import { getTelegramBotIdentity } from "@/lib/social/telegram";
import { prisma } from "@/lib/prisma";

export const metadata: Metadata = { title: "Create campaign" };
export const dynamic = "force-dynamic";

export default async function NewCampaignPage() {
  const address = await getSessionAddress();
  if (!address) {
    return (
      <div className="container-page">
        <ConnectPanel
          title="Connect your wallet to create a campaign"
          description="Sign in with your CKB wallet first. Your campaign will be linked to this address so only you can manage its funding."
        />
      </div>
    );
  }

  const availability = getSocialAvailability();
  let telegramBotUsername: string | null = null;
  let telegramChats: { chatId: string; title: string | null; chatType: string | null }[] = [];
  if (availability.telegram) {
    try {
      const bot = await getTelegramBotIdentity();
      telegramBotUsername = bot?.username ?? null;
      if (!telegramBotUsername) availability.telegram = false;
    } catch {
      availability.telegram = false;
    }
    if (telegramBotUsername) {
      telegramChats = await prisma.telegramChat.findMany({
        where: { botIsAdmin: true },
        orderBy: { updatedAt: "desc" },
        take: 25,
        select: { chatId: true, title: true, chatType: true },
      });
    }
  }

  const tokens = listSupportedTokens().map((t) => ({
    symbol: t.symbol,
    name: t.name,
    decimals: t.decimals,
    typeScript: t.typeScript,
    faucetUrl: t.faucetUrl,
    description: t.description,
  }));
  const defaultExpiry = defaultCampaignExpiryLocal(7);

  return (
    <div className="container-page py-8 sm:py-11">
      <div className="max-w-[620px]">
        <h1 className="text-[30px] leading-tight font-extrabold tracking-[-0.03em] sm:text-[36px]">Create a campaign</h1>
        <p className="mt-1.5 text-[15px] leading-relaxed text-muted">
          Define the reward, slots and rules. You&apos;ll fund the pool in the next step with a single Fiber payment.
        </p>
      </div>
      <div className="mt-7">
        <CreateCampaignForm
          tokens={tokens}
          availability={availability}
          telegramBotUsername={telegramBotUsername}
          telegramChats={telegramChats}
          defaultExpiry={defaultExpiry}
        />
      </div>
    </div>
  );
}
