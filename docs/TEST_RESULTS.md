# Test Results

Recorded on **2026-12-17** on the final code in this repository (after adding composable eligibility, any-UDT/NFT/Spore/allowlist rules and Discord/Telegram/X social verification).

## Environment used

| Component | Details |
| --- | --- |
| OS / runtime | Windows + Node.js v22.16.0, npm (via `npm.cmd`) |
| WSL | Ubuntu 22.04 (WSL2) |
| Database | PostgreSQL 14 user cluster in WSL at `127.0.0.1:5433`; app DB `droplink`, test DB `droplink_test` |
| Fiber nodes | Two local **fnn v0.10.1** testnet nodes in WSL, each with one `ChannelReady` 500 CKB public channel to the `bottle` public testnet relay |
| Node A (DropLink) | RPC `http://127.0.0.1:8227`, used only by the app server |
| Node B (test wallet/node) | RPC `http://127.0.0.1:8237`, used by live tests/E2E harness/demo recorder only |
| CKB | Testnet RPC `https://testnet.ckbapp.dev/` (CCC + indexer); cWBTC faucet for token balance; test wallet also holds live testnet Spore NFTs |
| Social providers | Not configured in this workspace (no Discord/Telegram/X credentials); provider code is verified with mocked provider HTTP APIs |
| Build | Next.js 16.5.2 production build (`npm run build`), served on `http://localhost:3000` |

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
| Health endpoint | `GET /api/health` | **Pass** — `{"ok":true,"db":true,"fiber":{"ok":true,"version":"0.10.1","channels":1}}` |
| Demo video | `docs/demo/droplink-demo.mp4` | **Recorded** — 136.5 s, 1280×720 H.264/AAC, real testnet flow |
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

## 4. Demo video

- File: `docs/demo/droplink-demo.mp4` — 136.5 s, 1280×720, H.264 video + AAC audio, 5.5 MB.
- Recorded live by `scripts/record-demo.mjs` against the running production build: creator sign-in → create campaign (2 CKB × 3 claimants = 6 CKB) with cWBTC token + allowlist requirements → real Fiber funding invoice paid by Node B → auto-verified **Campaign funded** → copy share link → sign out → claimant (holder wallet) signs in on the public link → both requirements eligible → submits real Fiber invoice → **Reward sent** with payment reference → creator view of the updated ledger and transaction history.
- Narration generated with free Windows SAPI TTS (`scripts/make-demo-audio.ps1`) and muxed at scene timestamps by `scripts/build-demo-video.mjs`.

---

## 5. Manual / visual checks

- Production build renders all routes: `/`, `/dashboard`, `/dashboard/campaigns/new`, `/dashboard/campaigns/[id]`, `/dashboard/campaigns/[id]/fund`, `/dashboard/transactions`, `/c/[slug]`.
- Desktop (1440 px) and mobile (390 px) screenshots reviewed for landing, dashboard, create campaign (requirement builder), campaign detail with requirements, funding, claim page (eligibility list), claim checklist (eligible + ineligible requirements), and transactions — see [`docs/screenshots/`](screenshots).
- No browser `pageerror`s on the landing page.

## 6. Not live-tested / credential-blocked

- **Discord, Telegram and X live API flows:** not executed against the real providers because no free app credentials/bot token were available in this workspace. They are covered by 11 mocked-API integration tests (including token exchange/refresh, state replay, identity conflicts, API-tier 403, rate limits, Telegram `/start` handling, chat discovery, bot-admin validation, membership mapping). Setup steps and a live verification checklist are in [`docs/SOCIAL_SETUP.md`](SOCIAL_SETUP.md).
- **Spore cluster-specific rule:** cluster filtering logic is covered by integration tests; live E2E exercises “any Spore” (the holder wallet owns testnet Spores, no specific cluster was minted for the test).
- **Generic NFT collection rule:** logic is covered by integration tests (mocked ownership) and the same type-script lookup was verified live for cWBTC cells (`getTypeScriptCellCount` = 1); no separate NFT collection was minted.
