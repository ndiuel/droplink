# DropLink — Business Case & Go-to-Market

*Create. Fund. Share. Distribute.*

> **One-line pitch:** DropLink is the simplest way for CKB and Fiber communities to pay many people small rewards — fund one pool, share one link, let automated eligibility decide who qualifies, and let Fiber pay each claimant in seconds with a verifiable payment reference.
>
> **Status honesty:** DropLink is a working testnet MVP (CKB testnet + Fiber testnet), hosted live at **https://droplink-web.onrender.com** (Render Free web + Railway Free Fiber node), with a hosted **Try it live** demo at **https://droplink-web.onrender.com/demo** and a narrated 2m 25s demo video recorded against the hosted app. The product, payouts, eligibility engine, dashboard and ledger are built and tested end-to-end on real testnet payments. Revenue, design partners and mainnet/escrow features are future work, described below as a plan — not as traction.

---

## 1. The problem

Communities and ecosystems constantly need to pay **many people small amounts**:

- a testnet project rewards 100 beta testers with 5 CKB each;
- an NFT collection gives holders a 2 CKB perk;
- a hackathon organizer pays 50 finishers a fixed reward;
- a DAO sends micro-grants to 20 approved contributors;
- a creator runs a social giveaway — for example “2 CKB to 10 winners on X” — and wants to pay the first 10 eligible claimers (or a selected winner allowlist) without collecting wallet addresses, chasing screenshots, or sending transfers one by one;
- a creator rewards followers who joined a channel and followed an account.

Today this is done with spreadsheets, screenshots and manual transfers, or with generic quest/airdrop tools that don't fit CKB and Fiber. The operator has to collect addresses, check eligibility by hand, chase people, send dozens of transactions one by one (each with fees and delay), and maintain a messy record of who was paid.

For **CKB/Fiber communities** the gap is sharper: there is no native, link-first reward distribution product that checks on-chain assets (any UDT, Spore NFTs) and social membership, then pushes CKB rewards over Fiber to each claimant's own invoice.

## 2. The solution

DropLink turns a reward pool into a **single shareable claim link** for social giveaways, holder perks, hackathon rewards or community micro-grants:

1. **Create & fund:** the creator sets reward per claimant, max claimants, expiry and any combination of eligibility rules. DropLink computes the pool and generates a **single-use Fiber invoice** for exactly that amount. The campaign activates only after DropLink's Fiber node confirms the payment.
2. **Share one link:** claimants open the public page, sign in with a CKB wallet, and see a live eligibility checklist.
3. **Eligibility:** every rule is verified server-side — on-chain token balances (any custom UDT type script), Spore/generic NFTs, wallet allowlists, Discord/Telegram/X membership or follow. No screenshots, no manual approval. For a typical social giveaway, the creator picks the **Social giveaway template** (2 CKB × 10 winners), shares one link, and the first 10 eligible wallets claim — optionally gating with an X follow/account rule or a winner allowlist.
4. **Fiber payout:** the claimant supplies their own Fiber invoice for the exact reward. DropLink validates amount, asset, expiry and reuse, atomically reserves one slot, pays through Fiber, and marks the claim complete only after the node confirms success. Failures release the slot; uncertain outcomes are reconciled, never blindly resent.
5. **Verifiable ledger:** every funding payment and reward payout is stored with its Fiber payment hash, amount, fee and status — visible to the creator in real time.

**Why this is different from just sending tokens:** DropLink owns the hard operational parts — eligibility verification, slot competition, invoice validation, idempotency, payout confirmation and reconciliation — behind a link a non-technical community manager can share in seconds.

## 3. Why Fiber and CKB — and why now

- **Fiber makes small payouts viable.** Fiber is CKB's payment-channel network. Off-chain payments settle in seconds at near-zero routing cost (observed on testnet during our tests: ~0.0015–0.002 CKB per reward payout). Paying 100 claimants 2 CKB each on-chain would mean 100 transactions, cell management, fees and confirmation delays; over Fiber it is one funding payment in and fast invoice-based payouts out.
- **Invoices are the right primitive for rewards.** A Fiber invoice commits to exact amount, asset, payee and expiry. The creator pays one DropLink invoice to fund the pool; each claimant supplies their own invoice and is paid directly — no address collection, no private-key custody of claimant funds, no gas for claimants.
- **CKB provides unusually rich, cheap verification data.** The cell model and indexer let DropLink verify *any* standard UDT by type script, Spore NFTs (including by cluster), generic collection type scripts, and allowlisted lock-script hashes — not just a hardcoded token list.
- **Timing:** Fiber testnet v0.10.x now has invoices, payments, public relays and an active builder program; CCC provides wallet connectors and CKB primitives; the CKB ecosystem has a dense set of hackathons, quests (CKBoost) and communities that need exactly this distribution workflow. Fiber's roadmap toward stablecoins/RGB++ assets and hosted LSPs expands the same product to multi-asset payouts.

## 4. Beachhead audience

**Start narrow:** CKB/Fiber ecosystem projects and communities running testnet incentives, holder perks, hackathons/quests and contributor micro-rewards.

Why this beachhead:
- They already hold CKB, UDTs and Spore NFTs — the assets DropLink verifies.
- They are concentrated in accessible channels (Nervos Talk, CKB/Fiber Discord & Telegram, Build on CKB, hackathons such as CKBoost, the Fiber Spark Program) and are used to testnet CKB.
- They have an immediate, recurring need: reward testers, holders, event participants and contributors with small amounts of CKB.
- Public ecosystem activity shows a real base to start from: the previous Fiber infrastructure hackathon drew roughly 100 participants and 66 submissions; the current product hackathon adds more builders and projects — each is a potential campaign creator or design partner.
- Fiber DevRel and ecosystem partners are motivated to see real user-facing Fiber products succeed, which helps distribution and credibility.

**Buyers/users inside a target community:**
- *Economic buyer / champion:* community lead, DevRel/marketing lead, hackathon/ecosystem program manager, DAO steward.
- *Operator:* community manager or growth contributor who creates the campaign and shares the link.
- *End user:* community member/claimant who wants a fast, fair, low-friction reward.

**Expansion audiences (later):** other CKB communities and DAOs, creator/KOL communities, wallet and quest platforms that want a CKB payout rail via API, and eventually non-CKB communities as Fiber adds stablecoin/RGB++ payout assets.

## 5. Value proposition

| Stakeholder | Value |
| --- | --- |
| **Creator / community operator** | One funded invoice, one shareable link, hard cap on spend (reward × slots), automatic expiry, no address collection or manual approvals, live ledger with payment references |
| **Claimant** | No wallet address to hand over, no gas, no account signup — sign a free message, pass automatic checks, submit a Fiber invoice, get paid in seconds |
| **Ecosystem (CKB / Fiber)** | Real end-to-end Fiber payment volumes, transparent on-chain/Fiber verification, lower friction for community incentives and a reusable payout primitive for wallets/dApps |
| **Partners (quest platforms, wallets)** | Ready-made CKB/Fiber payout rails via API instead of building invoice handling, eligibility checks and reconciliation themselves |

## 6. Competitive landscape and differentiation

| Alternative | What it does | Where DropLink differs |
| --- | --- | --- |
| **Manual transfers / spreadsheets** | Collect addresses, send individually | One link, automated eligibility, instant payouts, ledger; no address collection |
| **Fiber Link** (fiberlink.me) | Forum tipping (Discourse), creator dashboard, CKB withdrawal | Tipping is many optional payers → one creator, variable amounts. DropLink is one creator-funded fixed pool → many eligible claimants with a public claim link, max slots, expiry, multi-rule eligibility, per-claimant invoice payouts and confirmation/reconciliation |
| **FiberPass** (Spark Program) | Spending permissions / magic-link payouts to known recipients | Known-recipient B2B disbursements; DropLink is a public claim experience with eligibility gating, slot competition and invoice-per-claimant settlement |
| **ShareCut** (Spark Program) | Automatic referral payouts tied to merchant sales | Merchant referral commissions; DropLink is general-purpose community reward distribution |
| **fiber-paylink** | Payment links for micro-sellers | Merchant checkout (buyer → seller), opposite flow |
| **FiberTap** | One-line website tipping | Incoming creator tips, not campaign pools with eligibility |
| **Galxe / Zealy / Layer3 etc.** | EVM-centric quest/loyalty campaigns, points/XP, often manual or gas-bound payouts | CKB/Fiber-native: no gas for claimants, custom UDT/Spore/allowlist rules, invoice-based instant CKB payouts with payment references; can later be a payout rail for them |
| **Batch senders / Merkle airdrops / Disperse-style tools** | Send to known addresses or let addresses claim against a Merkle root | No upfront address list or claim contract; social + on-chain eligibility combined; single-use invoice payouts over Fiber; simple consumer link UX |

**Defensibility / moat:**
1. **Payout reliability engineering** — atomic slot reservation, one-claim-per-wallet constraints, invoice validation, idempotency, failure release and reconciliation against the Fiber node are non-trivial and already tested.
2. **Unified eligibility engine across CKB and social data** — any UDT, NFTs, allowlists and social accounts with AND semantics, verified server-side.
3. **Fiber-native integration depth** — official SDK invoice/payment lifecycle and a deployable node setup (local, Railway Free container with persistent volume/authenticated proxy, and optional Render container).
4. **Ecosystem position** — first-mover in the CKB/Fiber reward-campaign niche; can become the payout API/wallet-embedded rail as Fiber asset support grows.
5. **Brand/UX** — designed for non-technical community operators and mobile claimants, not node operators.

## 7. Business model

The MVP is free during testnet/beta. Planned monetization keeps small community drops free and charges where value/volume is created:

1. **Creator/community SaaS subscription (primary early revenue)**
   - Free: limited active campaigns / monthly payout volume, DropLink branding.
   - Pro (~$19–49/month equivalent, priced later in local currency/CKB): more campaigns, scheduled/evergreen campaigns, custom branding, webhook/API access, CSV export, priority reconciliation, multiple team members.
2. **Managed-pool fee (after escrow/mainnet readiness)**
   - A small platform fee on funded pools (for example 1–2%, with a minimum and cap) only when real-value payouts are enabled; free for testnet and small community drops. Fee only on successful funding.
3. **API / white-label usage (later)**
   - Usage-based pricing for wallets, quest platforms and DAOs embedding DropLink payout links or calling the payout API (per campaign or per payout volume), plus white-label options.
4. **Optional add-ons (later)**
   - Premium eligibility/integrations, priority support, sponsored campaign placement, cross-asset payouts.

**Illustrative unit economics (testnet-calibrated, to validate on mainnet):**
- Observed Fiber routing cost per reward payout in testing: ~0.0015–0.002 CKB (negligible relative to a 1–10 CKB reward).
- Primary variable costs are hosting (web + PostgreSQL + Fiber node with persistent disk), RPC calls and support time; Fiber is dramatically cheaper than per-recipient on-chain transfers.
- A design-partner example (hypothetical): a community running a 10,000 CKB monthly rewards budget at a 1% managed-pool fee generates 100 CKB/month in revenue plus SaaS subscription; hosting for that campaign is a small fixed cost. At scale, SaaS + API revenue provides predictable margin while the fee aligns with payout volume.
- We will instrument cost per funded campaign and support minutes per campaign during the design-partner phase before fixing pricing.

## 8. Go-to-market strategy

**Phase 0 — Now to 3 months: design partners on testnet**
- Recruit 3–5 CKB/Fiber projects and community leads (hackathon teams, NFT/Spore communities, testnet incentive programs) as design partners.
- White-glove onboarding: set up their campaign, help fund from the faucet, publish their claim link, review the flow with them.
- Produce case studies with real payment references and creator quotes.
- Be present where CKB/Fiber builders are: Build on CKB Telegram, Nervos Talk, CKB/Fiber Discord, CKBoost quests, hackathons, Spark Program and DevRel channels.
- Content: 60–90 second demo clips, a full walkthrough, “how to run a testnet incentive with DropLink” guides.

**Phase 1 — 3 to 6 months: self-serve public beta**
- Open self-serve campaign creation with real CCC wallet auth and the hosted Fiber node.
- Launch the referral loop built into the product: every claim page has “Create your own drop”.
- Partner with quest/hackathon organizers and wallet teams for co-marketing and embedded links.
- Introduce the free tier + Pro subscription.

**Phase 2 — 6 to 12 months: mainnet, API, ecosystem integrations**
- Launch mainnet readiness (escrow/non-custodial funding, audits, stablecoin/RGB++ payout assets) and paid plans.
- Ship public API + webhooks + SDK; integrate with wallets, quest platforms and DAOs as their CKB payout rail.
- Target regional/community ambassadors and larger ecosystem campaigns; explore sponsored campaigns.

**Acquisition channels & tactics:**
- Ecosystem partnerships and co-hosted campaigns with CKB/Fiber teams and hackathon/quest programs.
- Founder/operator-led community engagement (Telegram/Discord/X/Talk), demo videos, tutorials, live walkthroughs.
- Product-led viral loop: campaign pages are public and shared in communities; “Create your own drop” CTA converts claimants/observers into creators.
- Developer funnel: open docs/API, starter templates, example campaigns, bounty integrations.

## 9. Validation plan & metrics (next 90 days)

**North Star:** CKB successfully distributed through completed claims per month.

**Targets to validate (hypotheses, not claims):**
- 10+ real campaigns created by design partners; 80% funding conversion after campaign creation.
- 100+ verified claimants paid over Fiber; ≥ 90% claim completion once eligible.
- Median time from link open to payout < 2 minutes.
- 3+ creators run a second campaign within 60 days (repeat usage).
- At least 2 ecosystem partners integrate a DropLink link into a program or quest.

**Metrics to instrument:** campaign creation → funded rate, link open → wallet sign-in → eligible → invoice submitted → paid funnel, drop-off per eligibility requirement, payment failure/reconciliation rate, support time per campaign, time-to-first-campaign, repeat creator rate, NPS/feedback.

## 10. Risks & mitigations

| Risk | Mitigation |
| --- | --- |
| **Custody/trust:** MVP funds are managed by DropLink | Clearly disclosed everywhere; start with testnet/small community amounts; roadmap escrow/non-custodial funding and refunds for unclaimed pools; publish ledger references; consider limits and multi-sig/transparency reports as value grows |
| **Mainnet readiness / Fiber maturity** | Testnet-first; monitor Fiber upgrades; run dual relays and reconciliation job; keep official SDK usage; deploy isolated Fiber node; staging rehearsal before mainnet |
| **Payout liquidity/failures** | Maintain healthy channel balances; reconcile pending payments; release slots on failure; alert on low liquidity; retry only after node confirmation |
| **Competition (quest platforms, tipping tools)** | Focus on CKB/Fiber-native wedge and payout reliability; integrate rather than fight (API/white-label rail); move fast in ecosystem where no direct equivalent exists |
| **Low perceived differentiation vs tipping/payment tools** | Clear product job: funded reward campaigns with automated eligibility and claim links; case studies showing time saved and payment references |
| **Social provider limits / sybil** | Providers gated by credentials and fail closed; one social account can link to only one wallet; allowlists/on-chain rules for stronger sybil resistance; document limits |
| **Regulatory / consumer protection** | Testnet MVP; no KYC/fiat; legal review and clear terms before mainnet/high-value campaigns; token-gated community rewards are low-risk first step |
| **Team capacity** | Recruit complementary growth/design partner support; prioritize core flows and reliability over feature breadth; use hackathon/incubation support |

## 11. Team

- **Team name:** `[Team name — to be filled]`
- **Members:** `[Name — role]` …
- **Advisors sought:** CKB/Fiber ecosystem operator, community-growth mentor, fintech/compliance advisor.

*(The project was built as a new, from-scratch MVP during the hackathon period; team details are intentionally left for the team to complete.)*

## 12. Elevator pitches

- **10 seconds:** “DropLink turns a funded CKB reward pool into one link — automated eligibility, instant Fiber payouts, verifiable payment references.”
- **30 seconds:** “Communities waste hours collecting addresses, checking screenshots and sending tiny transactions to reward people. DropLink lets a creator fund one pool, share one link, verify any token/NFT/allowlist/social rule automatically, and pay every claimant through Fiber in seconds. It's live on CKB and Fiber testnet today.”
- **60 seconds:** “CKB and Fiber communities constantly run testnet incentives, holder perks, hackathons and contributor rewards. Today that means spreadsheets, screenshots and manual transfers. DropLink replaces all of it with one public claim link. The creator picks a reward, max slots, expiry and rules — hold any UDT, a Spore NFT, be on an allowlist, join Discord or Telegram, follow on X. They fund the exact pool with a single Fiber invoice. Claimants sign in with a CKB wallet, pass the automated checklist, submit their own Fiber invoice for the exact reward, and get paid in seconds. DropLink reserves slots atomically, validates every invoice, and only marks a claim complete after Fiber confirms it. We start with CKB/Fiber ecosystem projects — where the assets, wallets and demand already exist — then become the payout link and API for wallets, quest platforms and DAOs. DropLink: create, fund, share, distribute.”
