# DropLink

**Create. Fund. Share. Distribute.**

DropLink is a consumer-facing reward distribution platform built on **Nervos CKB** and **Fiber Network**. Anyone can create a funded CKB reward campaign, share one public link, and let Fiber pay each eligible claimant directly to their own Fiber invoice.

> **Testnet MVP.** DropLink uses an application-managed funding model: the creator pays one Fiber invoice for the whole pool to DropLink's receiving node, and DropLink distributes individual rewards through Fiber. It is **not trustless escrow** and this is disclosed in the product UI.

![DropLink landing page](docs/screenshots/landing-desktop.png)

**Demo video:** [`docs/demo/droplink-demo.mp4`](docs/demo/droplink-demo.mp4) (2m 16s, narrated, recorded against the real app + CKB/Fiber testnet; script in `scripts/record-demo.mjs`, narration in `docs/demo/narration.json`).

More screenshots (campaign detail and requirements, funding, claim checklist on desktop/mobile, dashboard, transactions) are in [`docs/screenshots/`](docs/screenshots).

---

## What works

| Area | Status |
| --- | --- |
| CKB wallet sign-in (CCC connector + message signature verification) | Working on CKB testnet |
| Create campaign (title, description, reward, slots, expiry, eligibility) | Working, server-computed total |
| Funding via Fiber invoice on DropLink's node + real payment verification | Working on Fiber testnet |
| Public claim link, one claim per wallet, atomic slot reservation | Working (PostgreSQL row locks + constraints) |
| Claimant Fiber invoice validation (amount, asset, expiry, reuse) | Working, via `@ckb-ccc/fiber` `parse_invoice` |
| Reward payout through Fiber with confirmation before "Completed" | Working on Fiber testnet (Node A → public relay → Node B) |
| Payment failure → slot release; pending/timeout → reconcile, never blind resend | Working, covered by tests |
| Eligibility builder: combine multiple requirements with AND semantics | Working |
| Hold any CKB token (UDT): presets + **any custom xUDT/sUDT type script** (no hardcoded token allowlist) | Working, verified on-chain via CKB indexer + CCC; live-tested with preset and custom script entry |
| Hold NFT: **Spore** (any Spore or cluster) and **generic collection / asset type script** | Spore (any) live-tested on CKB testnet; cluster + generic NFT covered by integration tests |
| Wallet allowlist (pasted addresses, canonicalized and stored as hashes) | Working, live-tested end-to-end |
| Social eligibility: Discord member/role, Telegram channel/group member, X account linked, X follow | Implemented with free APIs (no paid services); gated by provider env credentials; covered by mocked provider tests — see [`docs/SOCIAL_SETUP.md`](docs/SOCIAL_SETUP.md) |
| Creator dashboard, campaign detail, payment references, copy link | Working |
| Transaction history (incoming funding, outgoing rewards) | Working |
| Unit, integration, security, live Fiber, and Playwright E2E tests | Run and passing — see [`docs/TEST_RESULTS.md`](docs/TEST_RESULTS.md) |
| Social features with live credentials in this workspace | **Not live-tested** (no Discord/Telegram/X app credentials were provided); flows are unit/integration-tested with mocked APIs and become available when env credentials are added |
| Analytics, social feeds, swaps, AI features | **Not implemented** (out of scope) |
| Publicly hosted deployment | **Not hosted in this workspace** — needs a hosting account + reachable Fiber node; deployment steps below |

---

## Architecture

```
┌────────────────────────────── Browser (Next.js client) ──────────────────────────────┐
│  Landing · Dashboard · Create campaign · Funding · Claim page · Transactions        │
│  CCC wallet connector (real wallets) + test-wallet signer (local/testnet only)      │
│  Never talks to the Fiber node. Never sees Fiber credentials.                       │
└───────────────────────────────────────┬──────────────────────────────────────────────┘
                                        │ same-origin /api (httpOnly session cookie)
┌───────────────────────────────────────▼──────────────────────────────────────────────┐
│                           Next.js server (App Router, TS)                            │
│  Auth (nonce + signature verification via CCC)   Campaign service   Claim service    │
│  Funding service            Fiber adapter (@ckb-ccc/fiber FiberSDK)                  │
│  CKB eligibility adapter (CCC ClientPublicTestnet + CKB indexer)                     │
└───────────────┬──────────────────────────────────┬───────────────────────────────────┘
                │ Prisma                           │ JSON-RPC (server-side only)
┌───────────────▼────────────────┐    ┌────────────▼───────────────────────────────────┐
│ PostgreSQL                     │    │ DropLink Fiber testnet node (fnn v0.10.1)       │
│ Campaigns, Claims, Payments,   │    │ RPC 127.0.0.1:8227 · channel to public relay    │
│ AuthNonce + locks/uniques      │    │            │ multi-hop Fiber payments           │
└────────────────────────────────┘    │      public relay (bottle / bracer)            │
                                      │            │                                   │
                                      │   Claimant / creator Fiber wallets & nodes     │
                                      └────────────────────────────────────────────────┘
```

### Repository layout

```
prisma/
  schema.prisma                     # Campaign, Claim, Payment, AuthNonce + enums
  migrations/                       # SQL migrations incl. partial unique index for active claims
scripts/
  live-fiber-test.ts                # Real Fiber testnet checks against Node A and Node B
  reconcile.ts                      # Operations job: reconcile pending claims/funding with Fiber
  wsl-postgres.sh                   # Starts a user-owned PostgreSQL 14 cluster in WSL (port 5433)
  wsl-fiber-keys.sh                 # Generates two local Fiber node keys/configs + passwords
  wsl-fiber-start.sh                # Starts Node A (8227) and Node B (8237) in the background
  wsl-fiber-open-channels.sh        # Connects both nodes to bottle and opens 500 CKB channels
src/
  app/
    (site)/                         # Landing, dashboard, create, funding, detail, transactions
    c/[slug]/                       # Public claim page
    api/                            # Auth, campaigns, funding, eligibility, claims, health
  components/                       # UI primitives, wallet/auth provider, forms, ClaimPanel, FundingPanel
  lib/
    fiber/adapter.ts                # Official @ckb-ccc/fiber FiberSDK wrapper + error classification
    ckb/eligibility.ts              # On-chain adapters: UDT balances, Spore, type-script cells, script inspection
    ckb/client.ts                   # CKB testnet CCC client + address canonicalization
    eligibility/config.ts           # Requirement schemas/types + shared helpers (client-safe)
    eligibility/describe.ts         # Human-readable requirement summaries
    eligibility/engine.ts           # Server-side evaluation of all requirements (AND) per claimant
    social/                         # Discord/X OAuth2 + PKCE, Telegram bot polling + Bot API, token encryption
    campaigns/                      # Validation + campaign views/services
    claims.ts                       # Claim validation, reservation, execution, reconciliation
    funding.ts                      # Funding invoice lifecycle + payment verification
    auth/                           # Sign-in nonce/signature verification + HMAC session cookie
    tokens.ts                       # Preset token metadata for the campaign builder (custom UDTs also supported)
tests/
  unit/ integration/ security/      # Vitest suites against a dedicated PostgreSQL test DB
e2e/droplink.spec.ts                # Playwright journeys against the real app + live Fiber/CKB testnet
scripts/record-demo.mjs             # Records the narrated demo video (CDP screencast + real testnet flow)
scripts/build-demo-video.mjs        # Assembles frames + narration audio into docs/demo/droplink-demo.mp4
scripts/make-demo-audio.ps1         # Generates narration WAVs via Windows SAPI TTS
docs/                               # Setup, social setup, submission package, test results, screenshots, demo video
```

---

## Tech stack

- **Next.js 16** (App Router) + **React 19** + **TypeScript**
- **Tailwind CSS v4**, **Plus Jakarta Sans** via `next/font/google`
- **PostgreSQL** + **Prisma ORM 6** (migrations included)
- **CCC** — `@ckb-ccc/core`, `@ckb-ccc/connector-react`
- **Fiber** — official `@ckb-ccc/fiber` (`0.0.0-canary-20260505020844`, Fiber node v0.10.1)
- **Vitest**, **Playwright**

---

## Quick start

### Prerequisites

- Node.js 22+
- PostgreSQL 14+ (the local setup below uses Postgres inside WSL2 Ubuntu)
- A Fiber testnet node (`fnn` v0.10.1) reachable from the Next.js server — see [`docs/FIBER_NODE_SETUP.md`](docs/FIBER_NODE_SETUP.md)

### 1. Configure environment

```bash
cp .env.example .env
# edit .env: set AUTH_SECRET, DATABASE_URL, FIBER_RPC_URL, NEXT_PUBLIC_APP_URL
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

### 2. Start PostgreSQL

Any PostgreSQL works. On this Windows machine a user-owned cluster runs in WSL on `127.0.0.1:5433`:

```powershell
wsl -d Ubuntu-22.04 -- bash /mnt/c/Users/USER/projects/droplink/scripts/wsl-postgres.sh
```

`DATABASE_URL="postgresql://droplink@127.0.0.1:5433/droplink?schema=public"`

### 3. Install, migrate, run

```bash
npm install
npx prisma migrate deploy
npx prisma generate
npm run dev          # http://localhost:3000
# or production:
npm run build && npm run start
```

### 4. Fiber testnet node

Follow [`docs/FIBER_NODE_SETUP.md`](docs/FIBER_NODE_SETUP.md). The short version (already automated for WSL in `scripts/`):

```powershell
# install fnn v0.10.1 + ckb-cli (official installer bootstrap)
wsl -d Ubuntu-22.04 -- bash -lc "curl -sSfL https://raw.githubusercontent.com/nervosnetwork/fiber/v0.10.1/tools/install/install.sh | INSTALL_REF=v0.10.1 FNN_VERSION=0.10.1 bash"
# create keys/configs for Node A (DropLink) and Node B (test creator/claimant)
wsl -d Ubuntu-22.04 -- bash /mnt/c/Users/USER/projects/droplink/scripts/wsl-fiber-keys.sh
# fund both printed testnet addresses at https://faucet.nervos.org (>= 505 CKB each)
wsl -d Ubuntu-22.04 -- bash /mnt/c/Users/USER/projects/droplink/scripts/wsl-fiber-start.sh
wsl -d Ubuntu-22.04 -- bash /mnt/c/Users/USER/projects/droplink/scripts/wsl-fiber-open-channels.sh
```

Verify:

```powershell
curl http://localhost:3000/api/health
# {"ok":true,"db":true,"fiber":{"ok":true,"version":"0.10.1","channels":1}}
```

---

## Environment variables

| Variable | Required | Purpose |
| --- | --- | --- |
| `DATABASE_URL` | yes | PostgreSQL connection string |
| `AUTH_SECRET` | yes | HMAC secret for httpOnly session cookies (32+ random bytes) |
| `NEXT_PUBLIC_APP_URL` | yes | Public origin used in shareable claim links (e.g. `https://droplink.example`) |
| `FIBER_RPC_URL` | yes | DropLink node JSON-RPC, server-side only (`http://127.0.0.1:8227`) |
| `FIBER_RPC_TIMEOUT_MS` | no | Per-request Fiber timeout (default 15000) |
| `FIBER_PAYMENT_POLL_TIMEOUT_MS` | no | How long a claim request polls Fiber before returning `PAYMENT_PENDING` (default 20000) |
| `FIBER_PAYMENT_RECONCILE_GRACE_MS` | no | Grace window before an unknown payment session counts as failed (default 60000) |
| `CKB_RPC_URL` | no | CKB testnet RPC for CCC eligibility checks (default `https://testnet.ckbapp.dev/`) |
| `NEXT_PUBLIC_CKB_RPC_URL` | no | CKB RPC used by the browser CCC client (default `https://testnet.ckbapp.dev/`) |
| `ENABLE_TEST_WALLET` / `NEXT_PUBLIC_ENABLE_TEST_WALLET` | no | Enables the local private-key test wallet in the UI. **Keep `false` in production.** |
| `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET`, `DISCORD_REDIRECT_URI` | no | Enable Discord membership/role eligibility (free OAuth2 app, no bot needed) |
| `TELEGRAM_BOT_TOKEN` | no | Enable Telegram membership eligibility + deep-link account linking (free @BotFather bot, long polling, no public webhook needed) |
| `X_CLIENT_ID`, `X_CLIENT_SECRET`, `X_REDIRECT_URI` | no | Enable X account linking eligibility (OAuth2 + PKCE) |
| `X_ENABLE_FOLLOW_CHECK` | no | Set `true` only if your X API app can read following lists; enables the X follow rule |
| `FIBER_TEST_RPC_URL` | tests only | Node B RPC used by `scripts/live-fiber-test.ts`, E2E and the demo recorder (never used by app routes) |

Social providers are optional and free; when their env vars are missing, the corresponding rules are disabled in the UI (“Not configured”). Full setup instructions: [`docs/SOCIAL_SETUP.md`](docs/SOCIAL_SETUP.md).

Secrets (`AUTH_SECRET`, database URL, Fiber node RPC, node key password) live only in `.env` / node env files and are never exposed to the browser. The frontend never controls the Fiber node.

---

## How DropLink uses Fiber

All Fiber calls go through `src/lib/fiber/adapter.ts`, which wraps the official `@ckb-ccc/fiber` `FiberSDK` (typed camelCase client for Fiber node v0.10.1 JSON-RPC). No RPC methods or formats are invented.

### 1. Campaign funding (incoming payment)

1. Creator saves a campaign → status `AWAITING_FUNDING`.
2. Funding page calls `POST /api/campaigns/:id/funding-invoice`. DropLink creates a **single-use** invoice on its own node with `new_invoice` for the exact pool (`reward × maxClaimants`, currency `Fibt`), stores it on a `Payment` row (`type=FUNDING_IN`, `status=PENDING`, idempotency key `funding:<campaignId>:<n>`), and returns the invoice. Repeated calls reuse the open invoice.
3. Creator pays that invoice from their own Fiber wallet/node.
4. The page polls `POST /api/campaigns/:id/funding-status`, which calls `get_invoice` on the node. The campaign becomes `FUNDED` (and the payment `SUCCEEDED`) **only** when Fiber reports `Paid`/`Received`. Until then it stays awaiting funding. An `Expired`/`Cancelled` invoice is marked `EXPIRED` and replaced on the next request.

### 2. Claim payout (outgoing payment)

1. Claimant signs in with a CKB wallet and opens the campaign link.
2. `POST /api/campaigns/:slug/eligibility` runs the campaign's rule server-side: for `TOKEN_HOLD`, DropLink reads the claimant's live token cells from the CKB indexer via CCC and sums the UDT amounts — client-supplied balances are ignored.
3. Claimant pastes a Fiber invoice for **exactly** the reward amount. `POST /api/campaigns/:slug/claims`:
   - parses the invoice on the node (`parse_invoice`) and rejects invalid, expired, wrong-amount, non-`Fibt`, UDT, or already-used invoices;
   - re-checks eligibility and campaign state;
   - reserves a slot in a PostgreSQL transaction holding a `FOR UPDATE` lock on the campaign row, counting active claims (`RESERVED`, `PAYMENT_PENDING`, `COMPLETED`) and checking remaining funds; a partial unique index guarantees one active/completed claim per wallet per campaign and unique payment hashes guarantee an invoice is never used twice;
   - creates `Claim (RESERVED)` and `Payment (REWARD_OUT, PENDING)`.
4. The claim transitions `RESERVED → PAYMENT_PENDING` with a conditional update so only one caller can start the payout. DropLink calls `send_payment` once and polls `get_payment` until `Success` or `Failed` (or the request window ends).
   - `Success` → claim `COMPLETED`, payment `SUCCEEDED` (fee recorded).
   - `Failed` / definitive node rejection → claim `FAILED`, payment `FAILED`; the slot is released because only `RESERVED`/`PAYMENT_PENDING`/`COMPLETED` claims count.
   - `Created`/`Inflight` at timeout or an uncertain RPC error → claim stays `PAYMENT_PENDING`. `GET /api/claims/:id` (polled by the claim page) and `npm run fiber:reconcile` reconcile against `get_payment`; **the payment is never resent**. An unknown payment session is only treated as failed after `FIBER_PAYMENT_RECONCILE_GRACE_MS`. An unreachable node leaves the claim pending.
5. The UI shows “Reward sent” only for `COMPLETED` claims, which requires a `Success` from Fiber.

### Payment / claim states

- Campaign: `AWAITING_FUNDING` → `FUNDED`; UI display adds `ACTIVE`, `COMPLETED`, `EXPIRED`.
- Claim: `RESERVED`, `PAYMENT_PENDING` (Payment pending), `COMPLETED`, `FAILED`.
- Payment: `PENDING` (Awaiting funding / Payment pending), `SUCCEEDED` (Funded / Completed), `FAILED`, `EXPIRED`.

### Ledger

Every incoming funding payment and outgoing reward is a `Payment` row with amount, asset, Fiber payment hash, invoice, counterparty address, raw Fiber status, fee, error and timestamps. Shown on the campaign detail page and `/dashboard/transactions`.

---

## Eligibility

Campaigns have a list of **requirements** (stored in `CampaignRequirement`), evaluated with **AND** semantics. No requirements = “Anyone can claim”. The create form lets creators add up to 6 conditions (each type once), and the claim page shows a live per-requirement checklist.

| Rule type | What is verified | How |
| --- | --- | --- |
| **Token balance** (`UDT_HOLD`) | Wallet holds ≥ minimum of any standard xUDT/sUDT | Creator picks a verified preset (cWBTC) **or enters any custom type script + symbol + decimals**. On save, DropLink checks the type script has live cells and a standard UDT data layout; at claim time it sums the first 16 bytes (u128 LE) of all live token cells owned by the claimant's lock script via the CKB indexer. Not tied to a hardcoded token list. |
| **NFT / Spore** (`SPORE_HOLD`, `NFT_HOLD`) | Wallet holds Spore NFTs (any, or from a specific cluster ID) or ≥ N cells with an exact collection/asset type script | Spore V2 via the official `@ckb-ccc/spore` SDK (`findSpores` with lock + optional cluster filter); generic collections via CKB indexer type filter. Requires the collection script to exist on CKB testnet when created. |
| **Wallet allowlist** (`ALLOWLIST`) | Claimant wallet is on the list | Creator pastes addresses (line/comma separated); server canonicalizes each with CCC (legacy + full formats map to the same wallet) and stores only the **lock script hash** in `CampaignAllowlistEntry`. Up to 5,000 unique addresses. |
| **Discord member** (`DISCORD_MEMBER`) | Claimant's linked Discord account is in the server (and has a role, if required) | OAuth2 `identify guilds.members.read` + `GET /users/@me/guilds/{guild}/member`. No bot required. |
| **Telegram member** (`TELEGRAM_MEMBER`) | Claimant's linked Telegram account is a member/admin of the channel/group | Bot `/start <one-time-token>` deep link via long polling (`getUpdates`, no public webhook) + `getChatMember`. The DropLink bot must be an admin in the chat (validated on save via `getChat` + `getChatMember`). |
| **X account** (`X_ACCOUNT`) | Wallet has a linked X account | OAuth2 Authorization Code + PKCE (`users.read`). |
| **X follow** (`X_FOLLOW`) | Linked X account follows `@handle` | `follows.read` + `GET /2/users/:id/following`. Only selectable when `X_ENABLE_FOLLOW_CHECK=true`; X API tier may deny following reads, in which case the requirement reports “unavailable” and never passes silently. |

Enforcement and safety:

- All checks run **server-side** for every claim attempt using the stored campaign config and the session wallet — never frontend data. Extra fields like `eligibility: {eligible:true}` are stripped/ignored.
- If any check is **unavailable** (CKB indexer down, provider outage/denied API), the claim fails closed with HTTP 503 and no claim/payment row is created; the slot is not consumed.
- Social accounts are linked to wallets with one-time state/token binding, 10-minute expiry, relative-only redirects, encrypted OAuth tokens (AES-256-GCM), and uniqueness: **one provider account → one wallet**, **one wallet → one account per provider**. A Discord/Telegram/X account that is already linked to another wallet is rejected, which prevents reusing one social identity across multiple claimant wallets.
- Telegram chat discovery (`my_chat_member`) populates a picker of chats where the bot is admin; manual `@username` or numeric ID entry is always available.
- Not implemented and not offered in the UI: off-chain proofs, manual approvals/screenshots, other social actions (likes/retweets). Unconfigured social providers show “Not configured” and cannot be selected.

See [`docs/SOCIAL_SETUP.md`](docs/SOCIAL_SETUP.md) for free provider setup.

---

## Wallet authentication

- Real wallets: **CCC connector** (`@ckb-ccc/connector-react`) supports CCC-compatible CKB wallets (JoyID, OKX, UniSat, UTXO Global, etc. on testnet). The connector is mounted lazily on first use.
- Flow: request nonce → wallet signs a deterministic message (`signMessage`) → server verifies with CCC (`Signer.verifyMessage` + `Signer.fromSignature`) and checks the signer controls the claimed address → one-time nonce consumed → httpOnly, SameSite=Lax, HMAC-signed session cookie (7 days).
- **Test wallet** (`ENABLE_TEST_WALLET=true` + `NEXT_PUBLIC_ENABLE_TEST_WALLET=true`): paste a disposable CKB testnet private key to sign the same login message locally. Used by the E2E tests; disabled by default in `.env.example` and must stay disabled in production.
- Claimants use the same wallet sign-in so eligibility and "one claim per wallet" are tied to a verified address.

---

## Testing

See [`docs/TEST_RESULTS.md`](docs/TEST_RESULTS.md) for the latest recorded results.

```bash
npm run typecheck        # tsc --noEmit
npm run lint             # eslint .
npm test                 # Vitest: unit, integration, security (needs droplink_test DB)
npm run fiber:live-test  # Real Fiber testnet checks (Node A + Node B)
npm run test:e2e         # Playwright: full journey + cWBTC eligibility (needs built app, DB, both nodes)
npm run build            # Production build
npm run fiber:reconcile  # Optional ops job: reconcile pending payments with Fiber
```

Test database setup (once, with the WSL cluster running):

```powershell
wsl -d Ubuntu-22.04 -- /usr/lib/postgresql/14/bin/createdb -h 127.0.0.1 -p 5433 -U droplink droplink_test
$env:DATABASE_URL='postgresql://droplink@127.0.0.1:5433/droplink_test?schema=public'; npx prisma migrate deploy
```

The token/NFT E2E journeys expect the test wallet `0x1111?1111` to hold cWBTC and at least one Spore NFT on testnet: claim 100 cWBTC once from <https://faucet-cwbtc.ckb.dev/> for address `ckt1qzda0cr08m85hc8jlnfp3zer7xulejywt49kt2rr0vthywaa50xwsq0efx5ueqldalx4sr4n7rem4cv8cngq3kcyk4ydl` (this well-known test key also holds testnet Spore NFTs used by the Spore journey). Social checks are covered with mocked provider APIs in `tests/integration/social.test.ts`; see [`docs/SOCIAL_SETUP.md`](docs/SOCIAL_SETUP.md) for enabling live providers.

---

## Demo walkthrough

A concise script for showing DropLink end-to-end on testnet:

1. **Open the landing page** (`/`) — note the Create a Drop CTA and the plain-language disclosure that DropLink manages funds in the MVP.
2. **Connect a creator wallet** — Sign in → “Connect CKB wallet” (real wallet) or paste a disposable testnet key in test-wallet mode → sign the message.
3. **Create a campaign** (`/dashboard/campaigns/new`) — e.g. reward `2 CKB`, max `3` claimants, total `6 CKB`. Under **Eligibility requirements**, add e.g. **Token balance** (cWBTC preset or a custom UDT type script, minimum `1`) and/or **Wallet allowlist** (paste addresses), Spore/NFT, or social rules when providers are configured. Multiple requirements are AND-ed and shown in the summary.
4. **Fund the campaign** — the funding page shows the single-use Fiber invoice for exactly `6 CKB`. Pay it from a Fiber wallet/node (or in the automated demo, Node B pays it via `send_payment`). The page auto-verifies with `get_invoice` and switches to **Campaign funded**.
5. **Copy the claim link** from the campaign detail page (Copy link).
6. **Claim as a second user** — open `/c/<slug>` in a fresh browser profile, connect a different wallet; the requirement checklist shows each rule as Eligible / Not met / Action needed (Connect Discord/X/Telegram) / Unavailable. Once all pass, paste a Fiber invoice for exactly the reward amount (created by that user's Fiber wallet/node) and press Claim. The UI shows **Payment in progress** if needed and then **Reward sent** with the Fiber payment reference once the node confirms `Success`.
7. **Watch the dashboard update** — campaign detail now shows `1 / 3` claimed, distributed and remaining pool updated, the completed claim with payment reference, and the funding payment reference.
8. **Fill the remaining slots** (repeat step 6) — at the limit the campaign shows **Completed**, the public page closes claims, and direct API calls are rejected with `SLOT_UNAVAILABLE`. A second claim by the same wallet is rejected with `ALREADY_CLAIMED`.
9. **Transactions** (`/dashboard/transactions`) shows the incoming funding and outgoing rewards with Fiber payment references.

Other demo variants: cWBTC-gated campaign (0-balance wallet sees “Not met” with required vs in-wallet balance and faucet link, holder claims); allowlist + custom UDT entry (non-allowlisted wallet sees both requirements fail, allowlisted holder passes); Spore NFT campaign (non-holder rejected, Spore holder claims). The recorded video walks through the cWBTC + allowlist variant.

---

## Deployment

DropLink is a standard Next.js app plus PostgreSQL plus a server-side Fiber node RPC.

1. **Database:** provision managed PostgreSQL; run `npx prisma migrate deploy` with `DATABASE_URL` set.
2. **Fiber node:** run `fnn` v0.10.1 on a host reachable from the app server (private network / loopback), keep its RPC bound to `127.0.0.1` (or behind an authenticated proxy), keep a funded channel with usable outbound liquidity and testnet CKB, and back up `ckb/key` + `fiber/` + `FIBER_SECRET_KEY_PASSWORD`. Do not expose the RPC publicly.
3. **App host (e.g. Vercel or a Node server):** set the environment variables from `.env.example` (`AUTH_SECRET`, `DATABASE_URL`, `FIBER_RPC_URL`, `NEXT_PUBLIC_APP_URL` = public HTTPS origin, `CKB_RPC_URL`; keep `ENABLE_TEST_WALLET=false` and `NEXT_PUBLIC_ENABLE_TEST_WALLET=false`). Build with `npm run build`, start with `npm run start`.
4. **Reconciliation:** schedule `npm run fiber:reconcile` (e.g. every minute) or rely on claim-status polling. Both reconcile, neither resends payments blindly.
5. **Share links:** `NEXT_PUBLIC_APP_URL` must be the public origin so copied links and QR/share destinations are correct.

**Hosted interface status:** this workspace did not have hosting credentials or a publicly reachable Fiber node, so a public URL was not deployed. The production build runs locally at `http://localhost:3000` and passed the full E2E suite there.

### Render deployment (prepared)

A complete Render Blueprint is included:

- **`render.yaml`** — creates three resources in one region:
  - `droplink-web` (Node web service): `npm ci && npm run build`, start `npx prisma migrate deploy && npm run start`, health check `/api/live` (liveness; `/api/health` reports DB + Fiber readiness), Postgres wired via `DATABASE_URL`, `AUTH_SECRET` generated by Render.
  - `droplink-fiber` (private Docker service from `fiber/Dockerfile`): runs `fnn` v0.10.1 on testnet, persistent 1 GB disk at `/data`, RPC bridged from Render's private port to loopback via `socat` (never publicly exposed), generates a node key on first boot, prints its testnet funding address in the logs, and automatically opens a 500 CKB channel to the public `bottle` relay once funded from the faucet.
  - `droplink-db` (Render PostgreSQL).
- **`src/app/api/live/route.ts`** — always-200 liveness probe for Render health checks.
- **`getAppUrl()`** now resolves `APP_URL` → `RENDER_EXTERNAL_URL` → `NEXT_PUBLIC_APP_URL`, so share links and OAuth callbacks work on Render without rebuilding.

Step-by-step guide (including first-boot faucet funding, plans/caveats and manual setup without the Blueprint): [`docs/RENDER_DEPLOY.md`](docs/RENDER_DEPLOY.md).

---

## Known limitations (MVP)

- **Application-managed funds, not trustless escrow.** The creator pays the pool to DropLink's node; DropLink's node sends rewards. There is no on-chain escrow contract, no refund flow for unclaimed funds after expiry, and no creator withdrawal UI yet.
- **CKB testnet only** (`Fibt` invoices, CKB testnet addresses, cWBTC testnet, testnet Spore scripts). Mainnet support needs a mainnet Fiber node, currency/config update, and mainnet script/token verification.
- **Native CKB rewards only.** UDT invoices are rejected with `UNSUPPORTED_ASSET` even though any UDT can gate eligibility.
- **UDT rule assumes the standard xUDT/sUDT amount layout** (first 16 bytes of cell data as u128 LE). Custom token scripts are validated for this layout at creation; non-standard assets should use the generic NFT / asset type-script rule instead. Symbol and decimals for custom UDTs are creator-supplied display metadata (CKB has no on-chain decimals/symbol); the type script is what is verified.
- **Spore cluster gating** and generic NFT collection gating are covered by integration tests with mocked ownership data; live E2E verifies “hold any Spore” on testnet (using the test wallet that owns testnet Spores). Live testing a specific cluster requires minting/owning a Spore in that cluster.
- **Social eligibility code is not live-tested in this workspace** because no Discord/Telegram/X app credentials or public deployment were provided. All provider flows are implemented and exercised against mocked provider APIs (OAuth exchange/refresh, states, roles, membership, follow, rate limits, API-tier denial, Telegram `/start`). Add free credentials per [`docs/SOCIAL_SETUP.md`](docs/SOCIAL_SETUP.md) to enable them; the create form disables unconfigured providers.
- **X follow verification depends on X API access tier** (`follows.read` / following lookup). Free X apps may be denied; the rule then reports “unavailable” and is disabled unless `X_ENABLE_FOLLOW_CHECK=true`.
- **Telegram bot worker uses long polling** and assumes a single app instance; multi-instance deployments would need a webhook or a dedicated worker. Telegram live testing additionally needs a bot token and a test channel/group where the bot is an administrator (no public URL required).
- **Social uniqueness is per linked account**, not per person: someone controlling multiple Discord/Telegram/X accounts can still claim once per wallet. One social account cannot be linked to multiple wallets and each wallet can claim once.
- **Single receiving/sending Fiber node.** No node failover or multi-node liquidity management; if the node is unreachable, funding verification returns a clear 503 and pending payments stay pending until reconciliation.
- **Fiber RPC is unauthenticated on localhost.** It must be kept private; the official SDK client used here has no bearer-token option, so deployment requires network isolation for the RPC port.
- **Partial-payout edge case:** a payment that Fiber reports as `Failed` after the client-side timeout is still reconciled from `get_payment`; an unknown session is only failed after the grace window. If a node loses its payment database, reconciliation cannot recover history — node backups are required.
- **One claim per wallet address**, not per person. Sybil resistance beyond wallet ownership is out of scope (no CAPTCHA, phone, or social verification).
- **No admin panel, no campaign editing/cancelling, no charts/analytics.** Campaign fields are immutable after creation.
- **`npm run build` on Windows PowerShell** may return exit code 1 because of a stderr banner from Prisma; the build itself succeeds (verify `BUILD_ID` in `.next/`).
- **E2E relies on two local Fiber nodes + cWBTC faucet state**; the cWBTC holder test key must hold testnet cWBTC.

---

## Documentation

- [`docs/FIBER_NODE_SETUP.md`](docs/FIBER_NODE_SETUP.md) — exact Fiber testnet node install, funding, channel, credentials instructions
- [`docs/SOCIAL_SETUP.md`](docs/SOCIAL_SETUP.md) — free setup for Discord, Telegram and X eligibility (env vars, verification flows, security notes, live test checklist)
- [`docs/RENDER_DEPLOY.md`](docs/RENDER_DEPLOY.md) — Render Blueprint deployment guide (web + PostgreSQL + private Fiber node container, first-boot faucet funding, caveats)
- [`docs/SUBMISSION.md`](docs/SUBMISSION.md) — hackathon submission package (summary, market, team, video script, technical breakdown, roadmap, GTM, AI allowance)
- [`docs/TEST_RESULTS.md`](docs/TEST_RESULTS.md) — recorded test runs
- [`docs/demo/droplink-demo.mp4`](docs/demo/droplink-demo.mp4) — narrated demo video (2m 16s) + `docs/demo/narration.json`, `timeline.json`, `audio/`
- [`docs/screenshots/`](docs/screenshots) — product screenshots (desktop + mobile)
