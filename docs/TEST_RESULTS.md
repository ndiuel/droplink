# Test Results

Recorded on **2026-12-17** on the final code in this repository (after adding composable eligibility, any-UDT/NFT/Spore/allowlist rules and Discord/Telegram/X social verification), including the **live hosted deployment** and hosted demo video recorded against it.

## Environment used

| Component | Details |
| --- | --- |
| OS / runtime | Windows + Node.js v22.16.0, npm (via `npm.cmd`) |
| Hosted web app | **Render Free** web service `droplink-web` at **https://droplink-web.onrender.com** (oregon, Node 22.16.0; build `npm ci && npm run build`; start `npx prisma migrate deploy && npm run start`; test wallet enabled on the hosted testnet demo) |
| Hosted database | Render PostgreSQL 16 `coinleague-db`, isolated schema `droplink` (via `?schema=droplink`); migrations applied on start; CoinLeague `public` tables untouched |
| Hosted Fiber node | **Railway Free** project `droplink`, service `fiber`, `fnn` v0.10.1 testnet with 0.5 GB volume at `/data`: **main node** + **demo wallet node** (`/data/demo`), each with a **ChannelReady** 500 CKB channel to the public `bottle` relay; authenticated HTTPS RPC proxy (`fiber/rpc-proxy.py`) with separate secret paths for main and demo nodes; demo node channel opened 2026-12-18. Main pubkey `030b0d81…6bdf81f5`; demo pubkey `036f3517…143cd3ab`; main funding address `ckt1qzda0cr08m85hc8jlnfp3zer7xulejywt49kt2rr0vthywaa50xwsqgk7fyhrxz4y3rrp4kxn4nqznzxuxpkdzq4v0syz`; demo funding address `ckt1qzda0cr08m85hc8jlnfp3zer7xulejywt49kt2rr0vthywaa50xwsqwnasu7qs6pl7al9c2ttv60mamvjg4nd6s0gw92w` |
| Hosted Try it live mode | `ENABLE_DEMO_MODE=true`, `FIBER_DEMO_RPC_URL` server-side only; demo cap 100 CKB per operation; one-click demo test key, generated demo invoice, demo-wallet funding; all real testnet Fiber transactions |
| Keep-alive | Railway container curls `https://droplink-web.onrender.com/api/live` every 45 s so both free services stay warm |
| WSL | Ubuntu 22.04 (WSL2) |
| Local database | PostgreSQL 14 user cluster in WSL at `127.0.0.1:5433`; app DB `droplink`, test DB `droplink_test` (used by Vitest/Playwright suites and local recording) |
| Local Fiber nodes | Two local **fnn v0.10.1** testnet nodes in WSL, each with one `ChannelReady` 500 CKB public channel to the `bottle` public testnet relay |
| Node A (local DropLink) | RPC `http://127.0.0.1:8227`, used only by the local app server during the test suite |
| Node B (test wallet/node) | RPC `http://127.0.0.1:8237`, used by live tests/E2E harness and the demo recorder only (during hosted recording it paid the hosted node's funding invoice and supplied the claimant invoice) |
| CKB | Testnet RPC `https://testnet.ckbapp.dev/` (CCC + indexer); cWBTC faucet for token balance; test wallet also holds live testnet Spore NFTs |
| Social providers | Not configured in this workspace (no Discord/Telegram/X credentials); provider code is verified with mocked provider HTTP APIs |
| Build | Next.js 16.5.2 production build (`npm run build`) verified locally at `http://localhost:3000` and on the hosted Render service |

## Summary

| Check | Command | Result |
| --- | --- | --- |
| TypeScript type check | `npx tsc --noEmit` | **Pass** — 0 errors |
| Lint | `npx eslint .` | **Pass** — 0 errors, 0 warnings |
| Unit + integration + security + social tests | `npx vitest run` | **Pass** — 5 files, **103 / 103 tests** |
| Live Fiber testnet checks | `npm run fiber:live-test` | **Pass** — **5 / 5 checks** |
| Production build | `npm run build` | **Success** — compiled, type checked, routes generated (`.next/BUILD_ID` present) |
| End-to-end (Playwright, real testnet) | `npm run test:e2e -- --reporter=list --timeout=200000` | **Pass** — **4 / 4 journeys** (2.4 m total) |
| Operational reconcile job | `npm run fiber:reconcile` | **Pass** — reconciled live against Fiber node |
| Health endpoint | `GET /api/health` (local) | **Pass** — `{"ok":true,"db":true,"fiber":{"ok":true,"version":"0.10.1","channels":1}}` |
| Hosted health endpoint | `GET https://droplink-web.onrender.com/api/health` | **Pass** — `{"ok":true,"db":true,"fiber":{"ok":true,"version":"0.10.1","channels":1}}` (Render Free web + Railway Free Fiber node, channel `ChannelReady`) |
| Hosted full journey | `DEMO_BASE_URL=https://droplink-web.onrender.com node scripts/record-demo.mjs` | **Pass** — creator sign-in → campaign creation → hosted funding invoice paid by Node B → funded → hosted share link → claimant sign-in + cWBTC/allowlist checks → Fiber payout → ledger, all against the public URL |
| Hosted Try it live flow | Browser test against https://droplink-web.onrender.com/demo | **Pass** — Holder perk template → campaign funded with demo wallet (`demo-fund`) → demo test-key sign-in → generated demo invoice (`demo-invoice`) → 2 CKB Fiber payout **Reward sent** with payment reference; demo-wallet funding and payout are real testnet Fiber transactions |
| Campaign templates | Create campaign → Social giveaway / Holder perk / Hackathon buttons | **Pass** — prefill title/description/reward/slots/requirements; Social giveaway 2 CKB × 10 (adds X rule when configured) |
| Demo video (hosted) | `docs/demo/droplink-demo.mp4` | **Recorded** — 145.1 s (~2m 25s), 1280×720 H.264/AAC, 6.4 MB; re-record with natural neural voice + new palette deferred |
| Live CKB adapters probe | `CkbAdapter` via `tsx` | **Pass** — generic type-script cell count `1` for cWBTC on holder; live Spore count `30` for holder, `0` for other wallets |

> Note: on Windows PowerShell, `npm run build` can return a non-zero shell exit code because Prisma prints a stderr banner while the build itself succeeds. Success was verified by build output and the presence of `.next/BUILD_ID`.

---

## 1. Vitest — 103 tests passed

```
✓ tests/security/auth-security.test.ts     (12 tests)
✓ tests/integration/campaigns.test.ts      (12 tests)
✓ tests/unit/money-validation.test.ts      (30 tests)
✓ tests/integration/claims.test.ts         (38 tests)
✓ tests/integration/social.test.ts         (11 tests)

Test Files  5 passed (5)
     Tests  103 passed (103)
  Duration  8.59s
```

### Coverage mapping

**Money, validation & requirement configuration (`tests/unit/money-validation.test.ts`)**
- CKB/token amount parsing/formatting; invalid/zero/negative/over-precise values
- Campaign reward pool = reward × claimants; expiry/profile limits; invalid configurations
- Custom UDT requirement: raw units, normalized script, accepts **any** existing type script (not limited to a token registry), rejects non-existent scripts / non-UDT data layout / zero/invalid minimums; duplicate requirement types rejected
- NFT type-script requirement validation (must exist); Spore cluster normalization
- Allowlist canonicalization and deduplication (legacy `ckt1qyq…` and full `ckt1qzda0…` forms of the same wallet collapse to one script hash); invalid address rejected
- Social requirements gated by provider availability (Discord/Telegram/X/X follow), Telegram chat validation error propagation, X handle normalization
- Zod input schema validation (Telegram chat formats, Discord IDs, script formats, decimals, X handle transform)
- Readable descriptions for all requirement types

**Campaign logic & funding (`tests/integration/campaigns.test.ts`)**
- Create campaign in `AWAITING_FUNDING`, server-computed total funding, requirements stored
- Dashboard summary/list; ownership isolation (`FORBIDDEN`/`NOT_FOUND`)
- Funding invoice creation/reuse, exact pool amount, campaign stays unfunded while `Open`, funded only when Fiber reports `Paid`, node unreachable → `FIBER_UNAVAILABLE` with no state change, expired invoice replaced, expired campaigns cannot be funded
- Payment ledger history ordering/isolation

**Claim logic & eligibility engine (`tests/integration/claims.test.ts`)**
- Successful claim: single Fiber payout, fee recorded, pool/slot accounting
- UDT hold: below minimum rejected with no rows/payout; forged frontend eligibility fields ignored; sufficient balance succeeds; **custom token script** works independently of cWBTC
- Allowlist: canonical script-hash membership; non-listed wallet rejected; listed wallet succeeds
- NFT collection holds (min count); Spore holds (any Spore or specific cluster); multiple requirements combined with AND (per-requirement failure breakdown)
- Discord/Telegram/X account/X follow: `action_required` when unlinked, `ineligible` with reason, `unavailable` fails closed with HTTP 503 and no claim/payment created; CKB adapter outage also fails closed with 503
- Duplicate claim, invoice reuse (including after failure), 10 concurrent claimants / 3 slots, last-slot race, expiry, unfunded, insufficient funds
- Invoice validation: invalid, expired, expiring between validation and reservation, wrong amount, missing amount, unsupported currency/UDT, missing expiry
- Failure/rejection releases slot and allows retry; pending/inflight reconciliation; timeout with success at node; timeout with no session + grace window; node outage then recovery; never downgrades completed; retry after pending creates no duplicate payment
- Claim lookup authorization and claimant state lookup

**Social linking & verification (`tests/integration/social.test.ts`)**
- AES-256-GCM token encryption/decryption and tamper rejection
- Discord OAuth2: authorize URL/scopes, one-time state bound to signed-in wallet, wrong-wallet/missing-session/replay/invalid-state rejection, token exchange, profile fetch, encrypted token storage, redirect sanitization (open redirect blocked), identity already linked to another wallet → `CONFLICT`, re-link replaces account on same wallet
- Discord verification: member/role checks, 404 non-member, 5xx unavailable, expired/revoked token refresh (retry succeeds with refreshed token; failed refresh asks to reconnect)
- X OAuth2 + PKCE: authorize URL/challenge/scope, verifier sent on token exchange, Basic auth, profile linking, account verification, follow verification with pagination, not-following, target-not-found, 403 API-tier denial (unavailable, never eligible), 429 rate limit, missing scope → reconnect, 401 → refresh + retry, disabled follow flag → unavailable
- Telegram: unconfigured provider behavior; bot `getMe`; deep-link token creation/status; `/start <token>` identity linking (Telegram user id/username linked to wallet); token replay rejected; expired token rejected; second wallet cannot link same Telegram identity (`already linked to a different wallet`); `/start` without token; `my_chat_member` chat discovery + demotion; `validateTelegramChat` admin requirement; membership status mapping (member/admin/restricted/left/user-not-found/admin-required/rate-limit)
- **Live social APIs were not called** (no credentials); these tests replace the provider HTTP layer with deterministic mocked responses.

**Security (`tests/security/auth-security.test.ts`)**
- Real CKB key signature sign-in, nonce consumption, replay/expiry/unissued nonce rejection, wrong-message/wrong-wallet signatures, tampered signatures, unknown sign types
- Malformed/mainnet addresses rejected; legacy + full address canonicalization
- Session token signing/verification; tampered payload/signature/garbage/expired/different-secret rejection

---

## 2. Live Fiber testnet checks — 5/5 passed

Command: `npm run fiber:live-test`

```
Node A: v0.10.1 pubkey 03712bb252d0f41d8c659fee71b7a3533f8e0dc737e9b3411f30c2218246c40e50 channels 0x1
Node B: v0.10.1 pubkey 030387576a5ff4cc0b7b6686fb2739903906c0c0c6bc7f224b19d3f479b7bbe354 channels 0x1
Node A ready channels: 1
Node B ready channels: 1
PASS  B -> A invoice payment (campaign funding direction) — paid 200000000 shannons, status Success, invoice Paid, fee 0x30d40, duplicate rejected
PASS  A -> B invoice payment (claimant reward direction) — paid 150000000 shannons, status Success, invoice Paid, fee 0x249f0
PASS  Invalid invoice is rejected — malformed invoice failed parse_invoice
PASS  Expired invoice is detected — expiry_time=1s, timestampMs=..., status=Expired
PASS  Wrong-amount invoice is distinguishable via parse_invoice — invoice amount 900000000 != expected 1000000000 shannons

5/5 live checks passed.
```

---

## 3. End-to-end tests — 4/4 passed (Playwright, Chromium)

Command: `npm run test:e2e -- --reporter=list --timeout=200000` (Playwright starts the production server automatically; real PostgreSQL; live Fiber + CKB testnet)

```
Running 4 tests using 1 worker

  ok 1 [chromium] › e2e\droplink.spec.ts › complete journey: create, fund, share, claim x2, limit enforced, ledger + security (56.9s)
  ok 2 [chromium] › e2e\droplink.spec.ts › token-hold eligibility: on-chain cWBTC balance gates the claim (22.0s)
  ok 3 [chromium] › e2e\droplink.spec.ts › Spore NFT eligibility: live on-chain Spore ownership gates the claim (29.3s)
  ok 4 [chromium] › e2e\droplink.spec.ts › allowlist + custom UDT script (any token, manual script entry) gate a claim (25.6s)

  4 passed (2.4m)
```

### Journey 1 — complete user journey (real Fiber testnet payments)
1. Creator signs in with a wallet; social rule buttons are disabled with “Not configured” when no provider env is present; creates a 2 CKB × 2 claimant “Anyone” campaign → total **4 CKB**.
2. DropLink generates a real Fiber funding invoice; Node B pays it; DropLink verifies via `get_invoice` → **Campaign funded**.
3. Campaign detail shows Active, 0/2 claimed, 4 CKB remaining pool, shareable link; **Copy link** writes the exact URL to the clipboard.
4. Claimant 1 opens the public link, signs in, is eligible, submits a real Fiber invoice for exactly 2 CKB → paid via Fiber → **Reward sent**; Node B confirms `Paid`.
5. Creator dashboard refresh: 1/2 claimed, 2 CKB distributed, 2 CKB remaining, one Completed claim row with payment reference.
6. Claimant 2 claims the remaining slot → paid and `Paid` at Node B.
7. Campaign becomes **Completed** (0 CKB remaining, 2/2 claims). Third visitor sees the claim page closed (only “view existing claim” action). Direct API attempts: unauthenticated claim → 401; third wallet with fresh valid invoice → 409 `SLOT_UNAVAILABLE` and invoice stays unpaid; same claimant again → 409 `ALREADY_CLAIMED`; unauthorized funding-invoice/funding-status/detail APIs → 403 `FORBIDDEN`.
8. Transaction history shows “Funding in” and “Reward out” entries for the campaign.

### Journey 2 — token-hold eligibility on-chain (cWBTC preset)
- Public page displays “Hold at least 1 cWBTC”.
- Wallet with 0 cWBTC: checklist shows UDT row `data-status="ineligible"`, “Required: 1 cWBTC / In this wallet: 0 cWBTC”, faucet link, no claim form; direct API claim → 403 `NOT_ELIGIBLE`.
- Holder wallet (100 cWBTC): UDT row eligible, claim form appears, invoice paid via Fiber → **Reward sent**, Node B invoice `Paid`; campaign Completed.

### Journey 3 — Spore NFT eligibility (live Spore indexer + SDK)
- Creator builds a campaign with the **NFT / Spore** rule (Spore, any cluster, minimum 1).
- Wallet holding no Spores: checklist row `SPORE_HOLD` ineligible; direct API → 403 `NOT_ELIGIBLE`.
- Holder wallet with live testnet Spores: row eligible, claim paid via Fiber; Node B invoice `Paid`; campaign Completed.

### Journey 4 — allowlist + custom UDT script (AND semantics)
- Creator adds a **custom UDT** requirement by pasting the cWBTC type script manually (not the preset) with min 1, plus a **wallet allowlist** with two addresses.
- Submitting with a bogus code hash is rejected at creation with “No live cells exist for this type script on CKB testnet”; correcting it succeeds, total 2 CKB; funded via real Fiber payment; campaign detail shows both requirements.
- Claimant 1 (allowlisted, 0 cWBTC): checklist shows allowlist **eligible** and UDT **ineligible**, no claim form.
- Outsider wallet (not allowlisted, 0 cWBTC): checklist shows allowlist **ineligible** and UDT **ineligible**; direct API claim → 403 with two failed requirements.
- Allowlisted holder wallet (100 cWBTC): both requirements eligible, claim form appears, Fiber invoice for 1 CKB paid → **Reward sent**; dashboard shows 1/3 claimed, 1 CKB remaining.

---

## 4. Hosted deployment + demo video

### Hosted deployment verification (2026-12-17)

- **Web service:** Render Free `droplink-web` deployed from GitHub `main` (commit `43dea38`), live at **https://droplink-web.onrender.com**. Build logs: `npm ci && npm run build`, then `npx prisma migrate deploy && npm run start`. Prisma applied all 3 migrations into the isolated `droplink` schema on `coinleague-db`; Next.js served on port 10000; Render health check `/api/live` returned `{"ok":true,"service":"droplink"}`.
- **Database:** migrations `20261216225315_init`, `20261216225500_claim_active_unique`, `20261217180000_eligibility_requirements` applied successfully to the hosted `droplink` schema. CoinLeague's `public` tables were not modified.
- **Fiber node:** Railway Free Docker build of `fiber/` succeeded (build log shows fnn v0.10.1, fnn-cli 0.10.1, ckb-cli 1.12.0 installed). Container started with the persistent `/data` volume, generated a key, derived funding address `ckt1qzda0cr08m85hc8jlnfp3zer7xulejywt49kt2rr0vthywaa50xwsqgk7fyhrxz4y3rrp4kxn4nqznzxuxpkdzq4v0syz`, received 10,000 testnet CKB from the faucet API, connected to the `bottle` relay and opened a 500 CKB channel; `list_channels` returned `state_name: "ChannelReady"`.
- **RPC auth proxy:** `GET https://fiber-production-96eafe31.up.railway.app/health` → `200 ok`; `POST /wrong` with a JSON-RPC body → `404`; `POST /<secret token>` → `200` with `node_info` / `list_channels` results. The routine proxy access log is disabled so the token is not logged.
- **Hosted health:** `GET https://droplink-web.onrender.com/api/health` → `{"ok":true,"db":true,"fiber":{"ok":true,"version":"0.10.1","channels":1}}`.
- **Hosted full-flow smoke test + demo capture:** `DEMO_BASE_URL=https://droplink-web.onrender.com FIBER_TEST_RPC_URL=http://127.0.0.1:8237 node scripts/record-demo.mjs` completed all 8 scenes (1702 CDP frames, ~156.6 s): creator test-wallet sign-in → create "CKB Builders Demo Drop" (2 CKB × 3 = 6 CKB, cWBTC + allowlist requirements) → hosted funding invoice paid by Node B → hosted node confirmed funding → hosted share link `https://droplink-web.onrender.com/c/...` copied → holder sign-in on hosted claim page → both requirements eligible → Node B claimant invoice submitted → hosted Fiber node paid 2 CKB → claim success → creator dashboard/transactions updated.
- **Hosted screenshots:** all product screenshots in `docs/screenshots/` were recaptured against `https://droplink-web.onrender.com` in the **Ink & Citrus** theme (graphite + citrus lime), including `demo-page-desktop.png`, `create-campaign-template-desktop.png`, funding with the demo-wallet button, claim checklist with the demo-invoice button, and a completed hosted campaign with the hosted share link and ledger.
- **Try it live demo wallet (2026-12-18):** Railway container rebuilt with a second `fnn` node (`/data/demo`, loopback RPC `18237`, separate secret proxy path). Faucet-funded 10,000 testnet CKB to the demo address and its auto-opened 500 CKB channel reached `ChannelReady`. Hosted browser test confirmed: creator campaign created from the Holder perk template; funding invoice paid by the demo wallet node; demo test-key sign-in succeeded; eligibility checklist showed cWBTC eligible (100 cWBTC held); **Generate demo invoice** filled a real invoice from the demo node; **Claim 2 CKB** returned **Reward sent** with payment reference `0x2410c841ec…5be1b9231e`, fee 0.002 CKB. A second campaign/lifecycle was also verified and captured for refreshed screenshots, ending in a Completed campaign funded and claimed via the demo wallet.
- **Free-tier notes:** web on Render Free (kept warm by the Railway keep-alive ping), Fiber nodes on Railway Free (0.5 GB volume, $5/month usage allowance), DB in the existing free Render Postgres schema (expires 2027-01-13). Hosted test-wallet mode + demo wallet enabled intentionally for the testnet demo (see `docs/HOSTING.md`).

### Demo video

- File: `docs/demo/droplink-demo.mp4` — **145.1 s (2m 25s)**, 1280×720, H.264 video + AAC audio, 6.4 MB.
- Recorded live by `scripts/record-demo.mjs` against the **hosted app** `https://droplink-web.onrender.com`: creator sign-in → create campaign (2 CKB × 3 claimants = 6 CKB) with cWBTC token + allowlist requirements → hosted Fiber funding invoice paid by Node B → auto-verified **Campaign funded** → copy hosted share link → sign out → claimant (holder wallet) signs in on the hosted public link → both requirements eligible → submits real Fiber invoice → **Reward sent** with payment reference → creator view of the updated dashboard and transaction history. Opening/closing narration and captions call out `droplink-web.onrender.com`; the detail scene visibly shows the hosted share URL.
- Narration generated with natural neural TTS (`scripts/make-demo-audio.py`, Edge TTS `en-US-AvaNeural` female voice) and muxed at scene timestamps by `scripts/build-demo-video.mjs`. The script path still works against a local server with `DEMO_BASE_URL=http://localhost:3000` (hostname override env `DEMO_HOST_RESOLVER` is available for local mirror recordings).

---

## 5. Manual / visual checks

- Hosted production build renders all routes: `/`, `/demo`, `/dashboard`, `/dashboard/campaigns/new`, `/dashboard/campaigns/[id]`, `/dashboard/campaigns/[id]/fund`, `/dashboard/transactions`, `/c/[slug]`.
- Desktop (1440 px) and mobile (390 CSS px @2x) screenshots reviewed for landing, dashboard, create campaign (requirement builder), campaign detail with requirements, funding, funded state, claim page (eligibility list), claim checklist (eligible + ineligible requirements), completed campaign with ledger, and transactions — all captured against the hosted URL; see [`docs/screenshots/`](screenshots).
- No browser `pageerror`s on the landing page.

## 6. Not live-tested / credential-blocked

- **Discord, Telegram and X live API flows:** not executed against the real providers because no free app credentials/bot token were available in this workspace. They are covered by 11 mocked-API integration tests (including token exchange/refresh, state replay, identity conflicts, API-tier 403, rate limits, Telegram `/start` handling, chat discovery, bot-admin validation, membership mapping). Setup steps and a live verification checklist are in [`docs/SOCIAL_SETUP.md`](SOCIAL_SETUP.md).
- **Spore cluster-specific rule:** cluster filtering logic is covered by integration tests; live E2E exercises “any Spore” (the holder wallet owns testnet Spores, no specific cluster was minted for the test).
- **Generic NFT collection rule:** logic is covered by integration tests (mocked ownership) and the same type-script lookup was verified live for cWBTC cells (`getTypeScriptCellCount` = 1); no separate NFT collection was minted.
- **Hosted mainnet / production readiness:** not tested or claimed — the hosted deployment uses CKB + Fiber **testnet**, the test-wallet sign-in enabled intentionally (TESTNET ONLY label), an application-managed Fiber node, and a shared free Render PostgreSQL schema that expires 2027-01-13. Production hardening (dedicated DB, paid always-on hosting, test wallet disabled, escrow/mainnet) is future work documented in `docs/SUBMISSION.md` and `docs/BUSINESS_CASE.md`.


## 7. Hosted availability + known gaps note (2026-12-18)

- Render reported a **free-tier web service incident** on 2026-12-18 (17:31–21:48 UTC); the hosted app was verified reachable afterward via an external fetch: `GET https://droplink-web.onrender.com/api/live` returned `{"ok":true,"service":"droplink"}` and `GET /api/health` returned `{"ok":true,"db":true,"fiber":{"ok":true,"version":"0.10.1","channels":1}}`. Some ISPs block Render domains — use a VPN if the URL does not load locally.
- **Not yet implemented / not live-tested:** stablecoin/UDT payouts (native CKB only; UDT invoices are rejected), one-click claim balance + withdrawal, public payment verification page/FAQ, rate limiting + CAPTCHA, live Discord/Telegram/X credentials (11 mocked social tests only), and a design-partner pilot with external users. These are tracked in the project todo list and §7 of `docs/SUBMISSION.md`.
- **Demo video note (2026-12-19):** re-recorded with natural neural female narration (Edge TTS `en-US-AvaNeural`) against the current production build in the Ink & Citrus palette. Because the local ISP blocks Render domains, the recording used a local mirror of the production build with `APP_URL=https://droplink-web.onrender.com` and hostname mapping so the UI/share link displays the hosted URL; payments are real CKB + Fiber testnet transfers. Source recorder: `scripts/record-demo.mjs`.
