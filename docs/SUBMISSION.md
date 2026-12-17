# DropLink — Hackathon Submission Package

> Items in `[brackets]` need the team's final details before submission (team identity, hosted URL, video link). Everything technical in this document reflects what is actually implemented and tested in this repository.

---

## 1. Project summary

**DropLink** — *Create. Fund. Share. Distribute.*

DropLink is a consumer-facing reward distribution platform on **Nervos CKB** and **Fiber Network**. It turns a funded CKB reward pool into one shareable link. Creators configure a reward per claimant, a maximum number of claimants, an expiry and optional on-chain eligibility; DropLink generates a single-use Fiber invoice for the exact pool, verifies payment on its Fiber node, and then pays each eligible claimant through Fiber as they submit their own invoices.

**Problem:** distributing small CKB rewards today means collecting addresses, manually sending transactions, paying fees per transfer, and chasing screenshots for eligibility. That is slow, error-prone, and hard to verify.

**Solution:** DropLink automates the whole loop — funding verification, on-chain eligibility checks, invoice validation, atomic slot reservation, Fiber payouts, and a payment ledger with references. The defining feature is that **Fiber performs the actual distribution**; CKB supplies the asset and on-chain verification data.

**What is implemented (CKB + Fiber testnet):**
- Wallet sign-in with real signature verification (CCC connector; test wallet for local/E2E only)
- Campaign creation with server-computed total funding and expiry/limit validation
- **Composable eligibility requirements (AND)**: any CKB token (UDT) via preset or any custom xUDT/sUDT type script, Spore NFTs (any or cluster) and generic NFT/asset type scripts, wallet allowlists (hashed, canonicalized), Discord member/role, Telegram channel/group membership, linked X account, and X follow
- Funding via a single-use Fiber invoice on DropLink's node, with real `get_invoice` verification
- Public claim link: wallet sign-in → per-requirement eligibility checklist with social connect/link actions → claimant Fiber invoice → Fiber payout with confirmation
- Concurrency-safe slot reservation, duplicate-claim / invoice-reuse prevention, failure slot release, and reconciliation of uncertain payments without blind resends
- Creator dashboard, campaign detail with references, transaction ledger, responsive mobile-first claim page
- 103 automated tests + 5 live Fiber checks + 4 full Playwright journeys on real testnet payments — plus a narrated 2m16s demo video

**What is intentionally not built:** swaps, AI features, analytics, chat, admin features, likes/retweets. Unsupported/unconfigured rules are shown as unavailable rather than as fake controls. Social providers (Discord, Telegram, X) are fully coded against free APIs and covered by mocked-API tests, but live provider checks require free app credentials/bot token (see `docs/SOCIAL_SETUP.md`).

**Important honesty note:** DropLink's MVP is **application-managed**, not trustless escrow. The creator pays the pool to DropLink's receiving node and DropLink distributes it. This is disclosed on the landing page, funding page, campaign detail, claim page and README.

---

## 2. Target audience, market research, product–market fit and user acquisition

> Full investor-style analysis: [`docs/BUSINESS_CASE.md`](BUSINESS_CASE.md).

**One-line pitch:** DropLink is the simplest way for CKB and Fiber communities to pay many people small rewards — fund one pool, share one link, let automated eligibility decide who qualifies, and let Fiber pay each claimant in seconds with a verifiable payment reference.

### Beachhead audience

**CKB/Fiber ecosystem projects and communities** running testnet incentives, token/Spore holder perks, hackathons/quests and contributor micro-rewards.

- They already hold CKB, UDTs and Spore NFTs — the assets DropLink verifies automatically.
- They are concentrated in accessible channels (Nervos Talk, CKB/Fiber Discord & Telegram, Build on CKB, CKBoost, Fiber Spark Program) and already use testnet CKB.
- They have an immediate recurring need: reward testers, holders, event participants and contributors with small amounts of CKB.
- Ecosystem activity is real: the previous Fiber infrastructure hackathon drew ~100 participants and 66 submissions; the current product hackathon adds more builders — each is a potential campaign creator or design partner.

**Economic buyer:** community/DevRel/marketing lead, hackathon or ecosystem program manager, DAO steward. **Operator:** community manager creating campaigns. **End user:** community member claiming a fast, fair, low-friction reward.

**Expansion:** other CKB communities and DAOs, creators/KOLs, then wallets, quest platforms and dApps that embed DropLink as a CKB/Fiber payout rail via API. Fiber's expansion to stablecoin/RGB++ assets broadens the same product to multi-asset payouts.

### Market research (qualitative, from the build)

- **Quest/loyalty platforms** (Galxe, Zealy, Layer3, QuestN…) prove demand for link-based campaigns and automated rules, but are EVM-centric, often point-based/manual for payouts, and require gas on the payout chain.
- **On-chain distribution tools** (batch senders, Disperse-style tools, Merkle airdrops) require known addresses or claim contracts and pay per-recipient on-chain costs; they do not verify social/on-chain eligibility mixes or provide a consumer claim-link experience.
- **Fiber-ecosystem neighbours** validate the rail but do different jobs: **Fiber Link** is Discourse tipping + creator withdrawal dashboard (many optional payers → one creator, variable amounts); **FiberPass** is known-recipient B2B disbursement via magic links; **ShareCut** is merchant referral commissions; **fiber-paylink** is merchant checkout; **FiberTap** is website tipping. None is a public claim-link campaign with a funded pool, automated multi-rule eligibility, slot caps and per-claimant invoice payouts.
- **Gap:** no native, link-first reward distribution product for CKB/Fiber communities. DropLink's wedge is payout reliability + unified eligibility + consumer UX.

### Value proposition

| Stakeholder | Value |
| --- | --- |
| Creator / community operator | One funded invoice, one shareable link, hard budget cap (reward × slots), automatic expiry, no address collection or manual approvals, live ledger with Fiber payment references |
| Claimant | No address to hand over, no gas, no signup — sign a free message, pass automatic checks, submit a Fiber invoice, get paid in seconds |
| Ecosystem (CKB/Fiber) | Real end-to-end Fiber payment usage, transparent verification and a reusable payout primitive for wallets/dApps |

### Product–market fit

**North Star metric:** CKB successfully distributed through completed claims per month.

**What we already know from building/testing on real testnet:** funding payment → campaign activation works with real Fiber invoices; eligible claimants receive exact rewards over Fiber with confirmation; full creator→claim flow takes minutes; payout routing cost is ~0.0015–0.002 CKB (negligible for small rewards); eligibility checks work across any UDT type script, Spore NFTs, allowlists and social accounts; edge cases (wrong amount, expired/reused invoice, concurrent last-slot races, payment failure/pending/timeout) are handled safely.

**What must be validated with users (30/60/90-day targets, hypotheses not claims):**
- 10+ real design-partner campaigns; ≥ 80% funding conversion after campaign creation.
- 100+ verified claimants paid over Fiber; ≥ 90% claim completion once eligible.
- Median link-open → payout < 2 minutes.
- 3+ creators run a second campaign within 60 days.
- 2+ ecosystem partners embed a DropLink link/API in a program or quest.

### Business model (planned; free during testnet/beta)

1. **Creator/community SaaS** — free tier (limited active campaigns/volume, DropLink branding); Pro (~$19–49/month equivalent) for more campaigns, custom branding, API/webhooks, exports, priority reconciliation.
2. **Managed-pool fee after escrow/mainnet** — small fee (e.g., 1–2%, min/max) on funded pools when real-value payouts are enabled; never on testnet.
3. **API / white-label** — usage-based pricing for wallets, quest platforms and DAOs embedding DropLink payouts.
4. Primary costs are hosting (web + Postgres + Fiber node with persistent disk), RPC and support; Fiber makes per-payout marginal cost negligible. Full unit-economics framework in [`docs/BUSINESS_CASE.md`](BUSINESS_CASE.md).

### User acquisition strategy

1. **Ecosystem-first pilots:** recruit 3–5 CKB/Fiber projects/communities as design partners; white-glove setup; publish case studies with real payment references.
2. **Be where builders are:** Build on CKB Telegram, Nervos Talk, CKB/Fiber Discord/X, CKBoost quests, hackathons, Spark Program and DevRel channels; share short demo clips and a “run a testnet incentive with DropLink” guide.
3. **Product-led loop:** every public claim page carries “Create your own drop”; creators naturally share campaign links with their communities (claimants become the next creators).
4. **Co-marketing/partnerships:** hackathon/quest organizers, wallet teams and DAO tooling; offer DropLink as the CKB/Fiber payout rail.
5. **Developer funnel (later):** public API, webhooks, SDK, templates and integration bounties.

**Funnel metrics:** campaign creation → funded rate; link open → sign-in → eligible → invoice submitted → paid; drop-off per eligibility requirement; failure/reconciliation rate; repeat creator rate; support time per campaign.

---

## 3. Team name and members

- **Team name:** `[Team name — to be filled]`
- **Members:** `[Name — role]`, `[Name — role]`, `[Name — role]`

> These are intentionally left as placeholders; the build did not invent team identities.

---

## 4. Hosted product interface

- **Hosted URL:** `[Public URL — to be filled after deployment]`
- **Current status:** Not publicly deployed from this workspace — no hosting credentials were available, and a hosted instance needs a server-side Fiber testnet node with an open channel (the app's RPC must never be exposed to the browser). The production build (`npm run build && npm run start`) runs locally and the complete Playwright journey passes against it.
- **How to host:** See the Deployment section in [`README.md`](../README.md). In short: managed PostgreSQL (`prisma migrate deploy`), an app host with the env vars from `.env.example`, a privately reachable Fiber v0.10.1 node with channel liquidity, `NEXT_PUBLIC_APP_URL` set to the public HTTPS origin, and `ENABLE_TEST_WALLET=false`.
- **Live local interface:** `http://localhost:3000` while the server and WSL nodes are running.

Product screenshots: [`docs/screenshots/`](screenshots) — landing, dashboard, create campaign, funding, funded state, active campaign, completed campaign with claims/ledger, claim page (desktop + mobile), transactions.

---

## 5. Video demonstration

- **Recorded demo (local file):** [`docs/demo/droplink-demo.mp4`](demo/droplink-demo.mp4) — 2m 16s, 1280×720 H.264/AAC, narrated, step captions, recorded against the running production app with real CKB + Fiber testnet payments.
- **Recording pipeline (reproducible):** `docs/demo/narration.json` → `scripts/make-demo-audio.ps1` (free Windows TTS) → `scripts/record-demo.mjs` (Playwright + CDP screencast of a real creator→fund→claim→ledger journey with cWBTC + allowlist requirements) → `scripts/build-demo-video.mjs` (ffmpeg mix/mux).
- **Public video URL:** `[YouTube/Loom upload URL — to be filled after upload]`
- The script below describes the walkthrough covered by the recording and can be reused for a live presentation.

### Shot-by-shot demo script

| Time | Scene | What to show / say |
| --- | --- | --- |
| 0:00–0:20 | Landing page (`/`) | "DropLink turns a CKB reward pool into one shareable link. Create, fund, share, distribute." Point out the tagline CTA, example campaign card and the plain-language note that DropLink manages funds in this MVP. |
| 0:20–0:40 | Wallet sign-in | Click **Sign in**, choose **Connect CKB wallet** (CCC connector with JoyID/OKX/UniSat etc.) or, in local test mode, show the test-wallet sign-in. Mention: sign a free message, no transaction, server verifies the signature and issues an httpOnly session. |
| 0:40–1:20 | Create campaign (`/dashboard/campaigns/new`) | Title "CKB Builders Drop", description, reward 5 CKB, max 5 claimants → total funding automatically reads **25 CKB**. Show eligibility options: Anyone / Hold a CKB token (cWBTC, minimum balance) and the note that other rule types are not available yet. Submit. |
| 1:20–1:55 | Funding page | Show the exact amount due (25 CKB), the single-use Fiber invoice, and expiry. Pay it from a Fiber wallet/node (cut to terminal or second node paying `send_payment`). The page auto-verifies with the Fiber node and switches to **Campaign funded**. |
| 1:55–2:10 | Campaign detail | Show the copyable share link (Copy link), status Active, 0 of 5 claimed, remaining pool 25 CKB, funding payment reference, and the "application-managed funds" disclosure. |
| 2:10–2:55 | Public claim page (`/c/<slug>`) — phone or mobile viewport | Open the link as a second user. Connect a different wallet. Show automatic eligibility ("Eligible to claim"). In a Fiber wallet create an invoice for exactly 5 CKB, paste it, press **Claim 5 CKB**. Show "Payment in progress" while DropLink reserves a slot and pays; then **Reward sent** with the Fiber payment reference. Emphasize: success is shown only after the Fiber node reports `Success`. |
| 2:55–3:20 | Dashboard updates | Back on the creator dashboard: claim count 1 of 5, distributed 5 CKB, remaining pool 20 CKB, claim row with Completed status and payment reference (fee shown), funding reference. Fill the remaining slots quickly or show a campaign created with 2 slots: at the limit the status becomes **Completed** and the public page closes claims. |
| 3:20–3:40 | Security & reliability highlights | Briefly show: `ALREADY_CLAIMED` / `SLOT_UNAVAILABLE` on direct API calls, transaction ledger page, cWBTC eligibility test (wallet with 0 cWBTC rejected, holder passes), and test results summary (70 Vitest tests, 5 live Fiber checks, 2 Playwright journeys). |
| 3:40–4:00 | Technical close | "Fiber powers funding verification and claimant payouts through the official @ckb-ccc/fiber SDK. CKB indexer data verifies token eligibility. Next: escrow/non-custodial funding, mainnet readiness, UDT rewards, and an API for wallets." |

---

## 6. Technical breakdown (including how DropLink uses Fiber)

### Stack and modules

- **Next.js 16 + TypeScript + React 19 + Tailwind CSS v4**, Plus Jakarta Sans via `next/font/google`
- **PostgreSQL + Prisma 6** (migrations in `prisma/migrations/`)
- **`@ckb-ccc/fiber`** (`0.0.0-canary-20260505020844`) — official Fiber JS SDK wrapping Fiber node v0.10.1 JSON-RPC; verified installed methods: `getNodeInfo`, `newInvoice`, `parseInvoice`, `getInvoice`, `sendPayment`, `getPayment`, `listChannels`, etc.
- **`@ckb-ccc/core`** — CKB client, address/Script parsing, signature verification, `SignerCkbPrivateKey` for the local test wallet
- **`@ckb-ccc/connector-react`** — CCC Connector web component for real wallet connections (mounted lazily on first use)

Module boundaries:

| Module | Files | Responsibility |
| --- | --- | --- |
| Campaign management | `src/lib/campaigns/{validation,service}.ts` | Validation, total funding, requirements creation, views/DTOs, dashboard stats, ownership checks |
| Funding & accounting | `src/lib/funding.ts` | Funding invoice creation/reuse, Fiber `get_invoice` verification, campaign activation |
| Eligibility engine | `src/lib/eligibility/{config,describe,engine}.ts` | Requirement schemas/types, human summaries, AND evaluation with per-requirement statuses (eligible / ineligible / action_required / unavailable) |
| CKB verification adapters | `src/lib/ckb/{client,eligibility}.ts` | Address canonicalization, UDT balance sums via CKB indexer, Spore ownership via `@ckb-ccc/spore`, exact type-script cell counts, type-script existence/layout inspection |
| Social verification | `src/lib/social/*` | Discord OAuth2 + member/role API, X OAuth2 PKCE + following API, Telegram bot long-polling + deep-link linking + `getChatMember`, AES-256-GCM token encryption, account linking constraints |
| Claim management | `src/lib/claims.ts` | Invoice validation, server-side eligibility, atomic slot reservation, payout execution, reconciliation |
| Fiber payment adapter | `src/lib/fiber/adapter.ts` | Typed wrapper over `FiberSDK`, invoice/status normalization, not-found classification |
| Wallet integration | `src/components/wallet/WalletProviders.tsx`, `src/lib/auth/*` | CCC connector + test signer, nonce/signature login, HMAC cookie sessions |

### Fiber usage detail

**Incoming (funding):** `new_invoice` on DropLink's node for `totalFunding = rewardPerClaimant × maxClaimants` with currency `Fibt` and a server-generated preimage (so payment settles automatically). Polling calls `get_invoice`; the campaign flips to `FUNDED` only on `Paid`/`Received`. Each funding invoice is a `Payment (FUNDING_IN)` row with an idempotency key; expired invoices are replaced, paid ones are never re-created.

**Outgoing (claim payout):** the claimant supplies an invoice; DropLink calls `parse_invoice` and enforces: valid invoice, currency `Fibt`, no UDT script, amount == exact reward, expiry attribute present and in the future (Fiber invoice `timestamp` is in milliseconds and `expiry_time` in seconds), and an unused payment hash. DropLink then calls `send_payment` **once** and polls `get_payment` until `Success`/`Failed`. `Success` is required before a claim shows **Completed**.

**Safety properties:**
- Slot reservation runs in a PostgreSQL transaction with `SELECT … FOR UPDATE` on the campaign row; active claims (`RESERVED`, `PAYMENT_PENDING`, `COMPLETED`) are counted under the lock. Concurrent claims cannot exceed `maxClaimants` or available funds.
- Partial unique index `Claim_active_campaign_claimant_key` on `("campaignId","claimantAddress") WHERE status IN ('RESERVED','PAYMENT_PENDING','COMPLETED')` prevents double claims while letting a failed claim retry.
- `Claim.paymentHash`, `Payment.paymentHash`, `Payment.idempotencyKey`, `Payment.claimId` are unique — the same invoice or payout cannot be recorded twice.
- `RESERVED → PAYMENT_PENDING` is a conditional update; only one request sends the payment. A retry or concurrent call sees `PAYMENT_PENDING` and reconciles instead of resending.
- Failed payments/rejections release the slot because only active/completed claims count toward limits and the pool.
- Timeouts/uncertain errors: reconcile via `get_payment`; unknown sessions stay pending until a grace window (`FIBER_PAYMENT_RECONCILE_GRACE_MS`), then fail and release the slot. An unreachable node leaves the claim pending and surfaces a retryable warning.
- Reconciled by the claim-status endpoint polled by the page and by `npm run fiber:reconcile`.

**Eligibility verification:** campaigns store a list of requirements (`CampaignRequirement`, AND semantics). For every claim DropLink evaluates each requirement server-side:

- **UDT_HOLD (any token):** the requirement stores the token's full type script, decimals, symbol and raw minimum. At creation DropLink verifies with the CKB indexer that live cells exist and that cell data follows the standard xUDT/sUDT layout (≥16 bytes). At claim time CCC pages all live cells owned by the claimant's lock script filtered by that type script and sums the u128 LE amount from the first 16 bytes. No hardcoded token allowlist.
- **SPORE_HOLD / NFT_HOLD:** Spore V2 ownership via the official `@ckb-ccc/spore` `findSpores` (optionally filtered by cluster ID), or exact type-script cell count for any collection/asset.
- **ALLOWLIST:** creator addresses are canonicalized with CCC to lock script hashes (legacy and full address formats map to the same hash) and stored hashed; lookup is by the session wallet's script hash.
- **Social rules:** Discord OAuth2 (`identify guilds.members.read`) + `/users/@me/guilds/{guild}/member` (roles checked); Telegram bot deep-link `/start <one-time-token>` via long polling (`getUpdates`, no public webhook needed) + `getChatMember`; X OAuth2 Authorization Code + PKCE and following-list lookup (`follows.read`, subject to API tier). OAuth tokens are encrypted at rest with AES-256-GCM; link state is one-time, 10-minute, wallet-bound and redirect-sanitized. One provider account can link to only one wallet, preventing reuse across wallets.

If any check is unavailable (CKB indexer down, social provider error/API denial) the claim fails closed with 503 and creates no claim/payment; ineligible/action-required requirements return 403 with a per-requirement breakdown. The claim page renders a live checklist and connect buttons (Discord/X OAuth redirect, Telegram deep link with polling).

**Auth & security:** one-time nonce (5 min TTL) + CCC `Signer.verifyMessage` / `Signer.fromSignature`; derived signer addresses are compared to the claimed address by script hash (accepts legacy and full address formats). Session cookie is HMAC-SHA256 signed, httpOnly, SameSite=Lax, 7 days, constant-time verification. All financial endpoints authenticate the session server-side and check campaign ownership; claim lookup only returns the caller's claim. Fiber RPC endpoint and node credentials exist only on the server. Test-wallet mode is gated off by default.

### Data model (Prisma)

- `Campaign`: slug, creatorAddress, title, description, rewardPerClaimant (BigInt shannons), maxClaimants, totalFunding, expiresAt, status (`AWAITING_FUNDING`/`FUNDED`), fundedAt
- `CampaignRequirement`: campaignId, type (`UDT_HOLD`, `NFT_HOLD`, `SPORE_HOLD`, `ALLOWLIST`, `DISCORD_MEMBER`, `TELEGRAM_MEMBER`, `X_FOLLOW`, `X_ACCOUNT`), config JSON, unique (campaignId, type)
- `CampaignAllowlistEntry`: campaignId, addressHash (unique per campaign)
- `SocialAccount`: provider, providerUserId, handle, walletAddress, encrypted access/refresh tokens, expiry, scopes; unique (provider, providerUserId) and (walletAddress, provider)
- `SocialLinkToken`: one-time state/token, provider, walletAddress, redirectTo, PKCE verifier, expiresAt, consumedAt
- `TelegramBotState`: long-poll update offset; `TelegramChat`: detected chats where the bot is admin
- `Claim`: campaignId, claimantAddress, invoiceAddress, paymentHash (unique), amount, status (`RESERVED`/`PAYMENT_PENDING`/`COMPLETED`/`FAILED`), failureReason, completedAt
- `Payment`: type (`FUNDING_IN`/`REWARD_OUT`), status (`PENDING`/`SUCCEEDED`/`FAILED`/`EXPIRED`), amount, asset, campaignId, claimId (unique), paymentHash (unique), invoiceAddress, counterpartyAddress, idempotencyKey (unique), fiberStatus, error, fee, expiresAt, completedAt
- `AuthNonce`: address, nonce (unique), expiresAt

### Test coverage summary

- **Vitest (103 tests):** amount/validation unit tests; campaign creation, authorization, funding lifecycle; claim success, every requirement type (UDT preset + custom script, allowlist, NFT, Spore any/cluster, Discord, Telegram, X account, X follow, multi-requirement AND, unavailable checks failing closed), forged eligibility data, duplicate claims, invoice reuse, concurrency (10 claimants / 3 slots), last-slot race, expiry, insufficient funds, invoice validation (invalid, expired, wrong amount, unsupported asset, no expiry), failure slot release, pending + reconciliation, timeout reconciliation, node outage, no-resend guarantees, ownership; wallet sign-in security; social OAuth state/wrong-wallet/replay/redirect sanitization, token encryption, Discord membership/roles/refresh, X PKCE/follow/pagination/tier-403/refresh, Telegram deep-link `/start` linking/replay/expiry/identity theft, `my_chat_member` chat discovery, bot-admin validation, membership status mapping.
- **Live Fiber test (`npm run fiber:live-test`, 5 checks):** real testnet payments both directions between Node A and Node B, invalid invoice rejection, expired invoice detection, wrong-amount detection, duplicate payment rejection.
- **Playwright E2E (4 journeys, real testnet):** full creator → funding → copy link → claimant 1 → dashboard update → claimant 2 → limit enforced → third wallet & API bypass rejected → transaction history; cWBTC token-hold campaign with non-holder rejected and holder paid; Spore NFT campaign with live Spore indexer query; allowlist + custom UDT type-script campaign with multi-requirement checklist and a bogus script rejected at creation.
- **Demo video:** `docs/demo/droplink-demo.mp4` recorded by `scripts/record-demo.mjs` performing a real testnet creator → fund → claimant journey with cWBTC + allowlist requirements.

Full outputs: [`docs/TEST_RESULTS.md`](TEST_RESULTS.md).

---

## 7. Future roadmap and go-to-market strategy

> Expanded business case, competition, unit economics, risks and 90-day validation plan: [`docs/BUSINESS_CASE.md`](BUSINESS_CASE.md).

### Roadmap

| Phase | Focus | Key items |
| --- | --- | --- |
| **Now — testnet MVP** | Validate the core loop | Working DropLink build: CKB testnet + Fiber testnet, application-managed funding, composable eligibility (any UDT via type script, Spore & generic NFTs, allowlists, Discord/Telegram/X with free APIs), dashboard/ledger, 103 automated tests + 4 live E2E journeys, narrated demo video |
| **Next 1–3 months** | Design partners & trust | 3–5 design-partner campaigns with real payment references; hosted public demo (Render blueprint ready); live social provider credentials; non-custodial/escrow funding design + refunds for unclaimed pools; wallet-signed campaign edits/cancel; rate limiting/audit logging; cron reconciliation |
| **3–6 months** | Mainnet & self-serve beta | Mainnet currency/node/script readiness and audit; UDT/stablecoin reward payouts (RUSD/RGB++); self-serve onboarding; free + Pro plans; public API/webhooks/SDK for wallets and quest platforms; CSV export |
| **6–12 months** | Scale & ecosystem | Spark/incubation support; white-label payout rail integrations; multi-node payout liquidity + monitoring; hosted LSP integration for wallets without channels; regional/community expansion; sponsored campaigns and deeper analytics for operators |

### Go-to-market

- **Phase 1 (testnet/beta, now):** design partners in CKB/Fiber ecosystem; free during beta; hands-on onboarding; case studies with real Fiber references; hackathon/quest co-marketing; short demo videos + full walkthrough.
- **Phase 2 (mainnet launch):** lead with escrow/non-custodial funding as the trust feature; target CKB token communities, Spore/NFT projects, DAOs and quest platforms; launch free tier + Pro subscription; API waitlist.
- **Phase 3 (growth):** API/white-label integrations with wallets, quest platforms and DAOs; partner co-marketing with Fiber infrastructure; paid tiers for SaaS/API while keeping small community drops free.
- **Positioning:** “The payout link for CKB communities and Fiber builders” — one funded pool, one link, automated eligibility, Fiber-speed payouts with verifiable references. Not just a giveaway tool: programmable reward distribution for communities, DAOs, hackathons and apps.
- **Acquisition channels:** founder/operator-led community engagement, public claim-page viral loop (“Create your own drop”), ecosystem partnership campaigns, demo content, docs/templates and developer integrations.

## 8. AI allowance claim

If the hackathon requires disclosure of AI tooling, use/adapt the following:

> **AI assistance disclosure.** DropLink was built with the assistance of AI coding tools (an agentic coding assistant used for research, code generation, test authoring and documentation drafting) under the team's direction and review. All requirements, architecture decisions, product design choices, on-chain/Fiber integration verification, test execution on CKB/Fiber testnet, and final code review were validated by the team. No AI-generated output was accepted without running the automated test suite, live Fiber testnet checks, and the end-to-end journey against the running application.

*(Adjust wording to match the team's actual use and the hackathon's AI allowance rules.)*

---

## 9. Deliverables checklist

| Deliverable | Status / location |
| --- | --- |
| Project summary | This document §1, [`README.md`](../README.md) |
| Target audience, market research, PMF, acquisition | This document §2 |
| Team name and members | §3 — **placeholder, to be filled** |
| Hosted product interface | §4 — **not publicly hosted in this workspace**; local production app verified; deployment guide in README |
| Video demonstration | [`docs/demo/droplink-demo.mp4`](demo/droplink-demo.mp4) (2m16s, narrated) + script in §5; public upload URL placeholder |
| Social provider setup | [`docs/SOCIAL_SETUP.md`](SOCIAL_SETUP.md) |
| Technical breakdown incl. Fiber usage | §6 + README + source code |
| Future roadmap & GTM | §7 |
| AI allowance claim | §8 |
| Source code | Repository root |
| Database schema & migrations | `prisma/schema.prisma`, `prisma/migrations/` |
| `.env.example` | Repository root |
| README with setup, Fiber node config, demo walkthrough, limitations | [`README.md`](../README.md), [`docs/FIBER_NODE_SETUP.md`](FIBER_NODE_SETUP.md) |
| Test results | [`docs/TEST_RESULTS.md`](TEST_RESULTS.md) |
| Screenshots | [`docs/screenshots/`](screenshots) |
| Demo video assets | [`docs/demo/`](demo) (narration script, audio, timeline, recorder scripts) |
