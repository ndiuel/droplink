-- A claimant may hold at most one active or completed claim per campaign.
-- Failed claims release the slot, so the same address may retry with a new invoice.
CREATE UNIQUE INDEX "Claim_active_campaign_claimant_key" ON "Claim" ("campaignId", "claimantAddress") WHERE "status" IN ('RESERVED', 'PAYMENT_PENDING', 'COMPLETED');
