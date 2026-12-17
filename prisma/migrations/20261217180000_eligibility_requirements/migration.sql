-- CreateEnum
CREATE TYPE "RequirementType" AS ENUM ('UDT_HOLD', 'NFT_HOLD', 'SPORE_HOLD', 'ALLOWLIST', 'DISCORD_MEMBER', 'TELEGRAM_MEMBER', 'X_FOLLOW', 'X_ACCOUNT');

-- CreateEnum
CREATE TYPE "SocialProvider" AS ENUM ('DISCORD', 'TELEGRAM', 'X');

-- CreateTable
CREATE TABLE "CampaignRequirement" (
    "id" TEXT NOT NULL,
    "campaignId" TEXT NOT NULL,
    "type" "RequirementType" NOT NULL,
    "config" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CampaignRequirement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CampaignAllowlistEntry" (
    "id" TEXT NOT NULL,
    "campaignId" TEXT NOT NULL,
    "addressHash" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CampaignAllowlistEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SocialAccount" (
    "id" TEXT NOT NULL,
    "provider" "SocialProvider" NOT NULL,
    "providerUserId" TEXT NOT NULL,
    "handle" TEXT,
    "displayName" TEXT,
    "walletAddress" TEXT NOT NULL,
    "accessTokenEnc" TEXT,
    "refreshTokenEnc" TEXT,
    "tokenExpiresAt" TIMESTAMP(3),
    "scopes" TEXT,
    "connectedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SocialAccount_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SocialLinkToken" (
    "id" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    "provider" "SocialProvider" NOT NULL,
    "walletAddress" TEXT NOT NULL,
    "redirectTo" TEXT,
    "codeVerifier" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "consumedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SocialLinkToken_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TelegramBotState" (
    "id" TEXT NOT NULL DEFAULT 'singleton',
    "updateOffset" BIGINT NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TelegramBotState_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TelegramChat" (
    "id" TEXT NOT NULL,
    "chatId" TEXT NOT NULL,
    "title" TEXT,
    "chatType" TEXT,
    "botIsAdmin" BOOLEAN NOT NULL DEFAULT false,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TelegramChat_pkey" PRIMARY KEY ("id")
);

-- Migrate existing token-hold campaigns (only cWBTC was supported before this migration)
INSERT INTO "CampaignRequirement" ("id", "campaignId", "type", "config", "createdAt")
SELECT
    'req_' || replace(gen_random_uuid()::text, '-', ''),
    c."id",
    'UDT_HOLD'::"RequirementType",
    jsonb_build_object(
        'tokenSymbol', COALESCE(c."eligibilityTokenSymbol", 'cWBTC'),
        'tokenName', 'Wrapped BTC (test token)',
        'decimals', 8,
        'minAmount', COALESCE(c."eligibilityMinAmount", 0)::text,
        'typeScript', jsonb_build_object(
            'codeHash', '0x25c29dc317811a6f6f3985a7a9ebc4838bd388d19d0feeecf0bcd60f6c0975bb',
            'hashType', 'type',
            'args', '0x9a1086531ed6dc69e0bd44cef5278e03faf3015b31aff60b08fb87663ce8507100000000'
        )
    ),
    CURRENT_TIMESTAMP
FROM "Campaign" c
WHERE c."eligibilityType" = 'TOKEN_HOLD';

-- AlterTable
ALTER TABLE "Campaign" DROP COLUMN "eligibilityMinAmount",
DROP COLUMN "eligibilityTokenSymbol",
DROP COLUMN "eligibilityType";

-- DropEnum
DROP TYPE "EligibilityType";

-- CreateIndex
CREATE INDEX "CampaignRequirement_campaignId_idx" ON "CampaignRequirement"("campaignId");

-- CreateIndex
CREATE UNIQUE INDEX "CampaignRequirement_campaignId_type_key" ON "CampaignRequirement"("campaignId", "type");

-- CreateIndex
CREATE INDEX "CampaignAllowlistEntry_campaignId_idx" ON "CampaignAllowlistEntry"("campaignId");

-- CreateIndex
CREATE UNIQUE INDEX "CampaignAllowlistEntry_campaignId_addressHash_key" ON "CampaignAllowlistEntry"("campaignId", "addressHash");

-- CreateIndex
CREATE INDEX "SocialAccount_walletAddress_idx" ON "SocialAccount"("walletAddress");

-- CreateIndex
CREATE UNIQUE INDEX "SocialAccount_provider_providerUserId_key" ON "SocialAccount"("provider", "providerUserId");

-- CreateIndex
CREATE UNIQUE INDEX "SocialAccount_walletAddress_provider_key" ON "SocialAccount"("walletAddress", "provider");

-- CreateIndex
CREATE UNIQUE INDEX "SocialLinkToken_token_key" ON "SocialLinkToken"("token");

-- CreateIndex
CREATE INDEX "SocialLinkToken_walletAddress_idx" ON "SocialLinkToken"("walletAddress");

-- CreateIndex
CREATE INDEX "SocialLinkToken_expiresAt_idx" ON "SocialLinkToken"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "TelegramChat_chatId_key" ON "TelegramChat"("chatId");

-- AddForeignKey
ALTER TABLE "CampaignRequirement" ADD CONSTRAINT "CampaignRequirement_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "Campaign"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CampaignAllowlistEntry" ADD CONSTRAINT "CampaignAllowlistEntry_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "Campaign"("id") ON DELETE CASCADE ON UPDATE CASCADE;
