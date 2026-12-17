-- CreateEnum
CREATE TYPE "EligibilityType" AS ENUM ('ANYONE', 'TOKEN_HOLD');

-- CreateEnum
CREATE TYPE "CampaignStatus" AS ENUM ('AWAITING_FUNDING', 'FUNDED');

-- CreateEnum
CREATE TYPE "PaymentType" AS ENUM ('FUNDING_IN', 'REWARD_OUT');

-- CreateEnum
CREATE TYPE "PaymentStatus" AS ENUM ('PENDING', 'SUCCEEDED', 'FAILED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "ClaimStatus" AS ENUM ('RESERVED', 'PAYMENT_PENDING', 'COMPLETED', 'FAILED');

-- CreateTable
CREATE TABLE "AuthNonce" (
    "id" TEXT NOT NULL,
    "address" TEXT NOT NULL,
    "nonce" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AuthNonce_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Campaign" (
    "id" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "creatorAddress" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "rewardPerClaimant" BIGINT NOT NULL,
    "maxClaimants" INTEGER NOT NULL,
    "totalFunding" BIGINT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "eligibilityType" "EligibilityType" NOT NULL DEFAULT 'ANYONE',
    "eligibilityTokenSymbol" TEXT,
    "eligibilityMinAmount" BIGINT,
    "status" "CampaignStatus" NOT NULL DEFAULT 'AWAITING_FUNDING',
    "fundedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Campaign_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Claim" (
    "id" TEXT NOT NULL,
    "campaignId" TEXT NOT NULL,
    "claimantAddress" TEXT NOT NULL,
    "invoiceAddress" TEXT NOT NULL,
    "paymentHash" TEXT NOT NULL,
    "amount" BIGINT NOT NULL,
    "status" "ClaimStatus" NOT NULL DEFAULT 'RESERVED',
    "failureReason" TEXT,
    "completedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Claim_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Payment" (
    "id" TEXT NOT NULL,
    "type" "PaymentType" NOT NULL,
    "status" "PaymentStatus" NOT NULL DEFAULT 'PENDING',
    "amount" BIGINT NOT NULL,
    "asset" TEXT NOT NULL DEFAULT 'CKB',
    "campaignId" TEXT NOT NULL,
    "claimId" TEXT,
    "paymentHash" TEXT NOT NULL,
    "invoiceAddress" TEXT NOT NULL,
    "counterpartyAddress" TEXT,
    "idempotencyKey" TEXT NOT NULL,
    "fiberStatus" TEXT,
    "error" TEXT,
    "fee" BIGINT,
    "expiresAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Payment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "AuthNonce_nonce_key" ON "AuthNonce"("nonce");

-- CreateIndex
CREATE INDEX "AuthNonce_address_idx" ON "AuthNonce"("address");

-- CreateIndex
CREATE UNIQUE INDEX "Campaign_slug_key" ON "Campaign"("slug");

-- CreateIndex
CREATE INDEX "Campaign_creatorAddress_idx" ON "Campaign"("creatorAddress");

-- CreateIndex
CREATE INDEX "Campaign_creatorAddress_createdAt_idx" ON "Campaign"("creatorAddress", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "Claim_paymentHash_key" ON "Claim"("paymentHash");

-- CreateIndex
CREATE INDEX "Claim_campaignId_status_idx" ON "Claim"("campaignId", "status");

-- CreateIndex
CREATE INDEX "Claim_claimantAddress_idx" ON "Claim"("claimantAddress");

-- CreateIndex
CREATE INDEX "Claim_createdAt_idx" ON "Claim"("createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "Payment_claimId_key" ON "Payment"("claimId");

-- CreateIndex
CREATE UNIQUE INDEX "Payment_paymentHash_key" ON "Payment"("paymentHash");

-- CreateIndex
CREATE UNIQUE INDEX "Payment_idempotencyKey_key" ON "Payment"("idempotencyKey");

-- CreateIndex
CREATE INDEX "Payment_campaignId_type_idx" ON "Payment"("campaignId", "type");

-- CreateIndex
CREATE INDEX "Payment_campaignId_status_idx" ON "Payment"("campaignId", "status");

-- CreateIndex
CREATE INDEX "Payment_status_idx" ON "Payment"("status");

-- AddForeignKey
ALTER TABLE "Claim" ADD CONSTRAINT "Claim_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "Campaign"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "Campaign"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_claimId_fkey" FOREIGN KEY ("claimId") REFERENCES "Claim"("id") ON DELETE SET NULL ON UPDATE CASCADE;
