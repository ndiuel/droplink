# DropLink Hosted Deployment Runbook

**Live URL:** <https://droplink-web.onrender.com>

The hosted demo runs entirely on free tiers with **no dependency on a local laptop**, using two providers' free allowances:

| Component | Provider / service | Cost | Persistence |
| --- | --- | --- | --- |
| Web app (`droplink-web`) | Render **Free** web service, oregon, Node 22.16.0 | $0 | Ephemeral; rebuilt from GitHub `main` (trigger via Render dashboard/API; connect the Render GitHub integration for push-triggered auto-deploy) |
| Database | Isolated `droplink` schema in the workspace's existing Render free PostgreSQL (`coinleague-db`) | $0 | Render PostgreSQL (free instance expires 2027-01-13) |
| Fiber testnet node + demo wallet (`fiber`) | Railway **Free** project `droplink`, Docker service from `fiber/` running two `fnn` nodes (main + demo wallet) | $0 (uses part of Railway's $5/month free usage allowance) | Railway volume `fiber-volume`, 0.5 GB mounted at `/data` (main node + `/data/demo`) |

> **Fiber version / network:** `fnn` v0.10.1 on CKB **testnet**, currency `Fibt`. Both nodes have a **ChannelReady 500 CKB channel** to the public `bottle` relay. Testnet only — do not use with real funds.
>
> **Try it live:** <https://droplink-web.onrender.com/demo> — a pre-funded demo drop plus one-click demo test key, demo claimant invoice, and demo-wallet funding (real CKB/Fiber testnet payments).

---

## 1. Overview

```
Browser → https://droplink-web.onrender.com   (Render Free, Next.js App Router)
              │
              ├── PostgreSQL: coinleague-db → schema "droplink"
              │     (Prisma migrations create/own only the droplink schema)
              │
              ├── HTTPS POST https://fiber-production-96eafe31.up.railway.app/<FIBER_AUTH_TOKEN>
              │         → fiber/rpc-proxy.py → 127.0.0.1:18227 (main fnn, loopback only)
              │               └── fnn (Railway Free, /data)
              │                     ↕ 500 CKB channel
              │                   bottle public relay ↕ claimant / creator Fiber wallets
              │
              └── HTTPS POST https://fiber-production-96eafe31.up.railway.app/demo-<FIBER_DEMO_AUTH_TOKEN>
                        → fiber/rpc-proxy.py → 127.0.0.1:18237 (demo wallet fnn, loopback only)
                              └── fnn (Railway Free, /data/demo)
                                    ↕ 500 CKB channel
                                  bottle public relay ↕ main DropLink node
```

- The browser never talks to either Fiber node.
- The Fiber RPC is **not** exposed without the secret path tokens. `fiber/rpc-proxy.py` answers only:
  - `GET /health` → `200 ok` (host health check / keep-alive only; no node details)
  - `POST /<FIBER_AUTH_TOKEN>` → forwards the JSON-RPC body to the main node on loopback `18227`
  - `POST /demo-<FIBER_DEMO_AUTH_TOKEN>` → forwards to the demo wallet node on loopback `18237`
  - everything else → `404`
  - Routine access logs are suppressed so tokens never appear in logs.
- The Railway container makes an outbound request to `https://droplink-web.onrender.com/api/live` every 45 s (`FIBER_KEEPALIVE_URL`). That single keep-alive keeps **both** free services awake: Railway Free sleeps services after ~5–10 min without outbound traffic, and Render Free spins down web services after 15 min without inbound traffic.

### Why two providers?

- Render requires a payment method for private services with disks and for any paid database; the workspace's single free PostgreSQL slot was already used by `coinleague-db`. Creating DropLink's own Render DB/service failed with `402 Payment information is required`.
- Railway Free requires **no credit card**, gives a persistent 0.5 GB volume and $5/month of usage (plus a new-account trial), which is enough for the Fiber node (~155 MB RAM, ~75 MB state).
- Splitting web (Render Free) + Fiber node (Railway Free) + DB schema (existing Render free Postgres) keeps the whole hosted demo at **$0/month** with no laptop dependency.
- The optional all-Render paid Blueprint is still in `render.yaml` / [`RENDER_DEPLOY.md`](RENDER_DEPLOY.md) for a single-provider production setup.

---

## 2. Current hosted configuration

### Render web service (`droplink-web`)

- Dashboard: service `droplink-web`, id `srv-dci2r2flot8c73ds1rpg`, region `oregon`, plan `free`
- URL: `https://droplink-web.onrender.com`
- Repo/branch: `https://github.com/ndiuel/droplink.git` / `main` (`autoDeployTrigger: commit` is set; because this service was created through the Render API without the Render GitHub App connection, deploys are triggered through the Render API/dashboard rather than a GitHub webhook — connect the GitHub integration in Render if you want push-triggered auto-deploys)
- Build command: `npm ci && npm run build`
- Start command: `npx prisma migrate deploy && npm run start`
- Health check path: `/api/live` (always-200 liveness; `/api/health` reports DB + Fiber readiness)

| Env var | Value (secrets not shown) |
| --- | --- |
| `NODE_VERSION` | `22.16.0` |
| `DATABASE_URL` | Render internal connection string of `coinleague-db` with `?schema=droplink` |
| `AUTH_SECRET` | generated by Render |
| `CKB_RPC_URL` / `NEXT_PUBLIC_CKB_RPC_URL` | `https://testnet.ckbapp.dev/` |
| `FIBER_RPC_URL` | `https://fiber-production-96eafe31.up.railway.app/<FIBER_AUTH_TOKEN>` (server-side only) |
| `FIBER_RPC_TIMEOUT_MS` | `20000` |
| `FIBER_PAYMENT_POLL_TIMEOUT_MS` | `30000` |
| `FIBER_PAYMENT_RECONCILE_GRACE_MS` | `60000` |
| `ENABLE_TEST_WALLET` | `true` — **hosted testnet demo only** |
| `NEXT_PUBLIC_ENABLE_TEST_WALLET` | `true` — baked into the hosted build; **hosted testnet demo only** |
| `ENABLE_DEMO_MODE` | `true` — enables "Try it live" demo endpoints and UI |
| `FIBER_DEMO_RPC_URL` | `https://fiber-production-96eafe31.up.railway.app/demo-<FIBER_DEMO_AUTH_TOKEN>` (server-side only) |

`APP_URL` is intentionally unset so `getAppUrl()` uses Render's automatic `RENDER_EXTERNAL_URL` (`https://droplink-web.onrender.com`) for share links and OAuth redirects. `NEXT_PUBLIC_*` variables are baked at build time; changing them requires a redeploy/rebuild.

### Database

- Existing Render PostgreSQL `coinleague-db` (internal host only; not exposed to the public internet from the web service).
- DropLink uses schema **`droplink`** via `?schema=droplink`; Prisma creates the schema on first `migrate deploy` and stores all DropLink tables/enums inside it. CoinLeague's `public` schema is not modified.
- Limitation: `coinleague-db` is a Render **free** database (created 2026-12-14, expires **2027-01-13**). For a longer-lived deployment, create a dedicated PostgreSQL (Render paid plan, Neon/Supabase free, etc.) and change `DATABASE_URL`, then re-run migrations.

### Railway Fiber service (`droplink` / `fiber`)

- Project: `droplink` (id `5f24245f-53cb-491c-9864-e11c2a4a3c89`), service `fiber` (id `cd350af9-2701-4b6b-906a-385018f08288`), region `ams`
- Volume: `fiber-volume` (id `2ec0b70f-3998-4d2a-aec3-bab3871155f6`), 0.5 GB (500 MB), mounted at `/data`
- Public domain: `https://fiber-production-96eafe31.up.railway.app` (only `/health`, `/<FIBER_AUTH_TOKEN>` and `/demo-<FIBER_DEMO_AUTH_TOKEN>` respond)

**Main DropLink node**

- Node pubkey: `030b0d817e3f9b587703a94045f923af6c34041afeb1f6983a7e85c3676bdf81f5`
- Testnet funding address: `ckt1qzda0cr08m85hc8jlnfp3zer7xulejywt49kt2rr0vthywaa50xwsqgk7fyhrxz4y3rrp4kxn4nqznzxuxpkdzq4v0syz` (legacy: `ckt1qyqpdujfwxv92fzxxrtvd8txq9xydcvrv6yqz34xn3`)
- Funding: 10,000 testnet CKB requested from `faucet-api.nervos.org`; the entrypoint automatically opened one 500 CKB public channel to `bottle` (`ChannelReady`).

**Demo wallet node** (`/data/demo`, loopback RPC `18237`, P2P `8229`)

- Node pubkey: `036f3517642496fa43f0b30375071d5240fe02a351c69ed7d7d42a86ab143cd3ab`
- Testnet funding address: `ckt1qzda0cr08m85hc8jlnfp3zer7xulejywt49kt2rr0vthywaa50xwsqwnasu7qs6pl7al9c2ttv60mamvjg4nd6s0gw92w` (legacy: `ckt1qyqd8mpeupp5rlam7ts5kke5lhmkey3txm4qya35r7`)
- Funding: 10,000 testnet CKB from the faucet API; 500 CKB `ChannelReady` channel to `bottle`.
- Used only by `src/lib/demo.ts` via the server-side `FIBER_DEMO_RPC_URL`:
  - `POST /api/campaigns/[slug]/demo-invoice` (signed-in claimant) creates a real invoice on the demo node for the campaign's exact stored reward (≤100 CKB).
  - `POST /api/campaigns/[id]/demo-fund` (campaign creator) has the demo node pay the campaign's own open funding invoice (≤100 CKB), then verifies the payment on the main node through the normal `verifyCampaignFunding` path.
  - No arbitrary client-supplied amounts or invoices are paid; the demo node only pays DropLink's own funding invoice for the creator's campaign.
- The hosted `/demo` page automatically lists the newest funded campaign whose title starts with `Try It Live` (or `DEMO_CAMPAIGN_SLUG` if set) and shows the public demo test key (`0x` + 11×32; testnet only) used for one-click sign-in.

| Railway variable | Purpose |
| --- | --- |
| `FIBER_SECRET_KEY_PASSWORD` | Encrypts `/data/ckb/key` on first main `fnn` start — **back this up; the node key cannot be recovered without it** |
| `FIBER_AUTH_TOKEN` | Secret path token for the main node in `rpc-proxy.py` (also embedded in Render's `FIBER_RPC_URL`) |
| `FIBER_ENABLE_DEMO_NODE` | `true` — starts the second demo-wallet `fnn` node in the same container |
| `FIBER_DEMO_SECRET_KEY_PASSWORD` | Encrypts `/data/demo/ckb/key` on first demo `fnn` start — back this up too |
| `FIBER_DEMO_AUTH_TOKEN` | Secret path token for the demo node (`/demo-<token>`), also embedded in Render's `FIBER_DEMO_RPC_URL` |
| `FIBER_AUTO_OPEN_CHANNEL` | `true` — automatically opens a 500 CKB channel to `bottle` for each funded node (retries until the funding tx appears on-chain) |
| `FIBER_RELAY_PUBKEY` | `02b6d4e3ab86a2ca2fad6fae0ecb2e1e559e0b911939872a90abdda6d20302be71` (`bottle`) |
| `FIBER_RELAY_ADDRESS` | `/dns4/bottle.fiber.channel/tcp/8119/p2p/QmXen3eUHhywmutEzydCsW4hXBoeVmdET2FJvMX69XJ1Eo` |
| `FIBER_KEEPALIVE_URL` | `https://droplink-web.onrender.com/api/live` — curled every 45 s to keep Railway + Render awake |

`PORT` is injected by Railway (currently `8080`); the container listens on `$PORT` with the proxy and runs the main `fnn` RPC on loopback `127.0.0.1:18227` / P2P `8228`, and the demo `fnn` RPC on loopback `127.0.0.1:18237` / P2P `8229`.

Never commit any of these values to the repository. They live in Render/Railway environment variables and the local secrets folder used during setup.

---

## 3. Verification

```powershell
# Health (DB + Fiber readiness)
curl.exe -s https://droplink-web.onrender.com/api/health
# {"ok":true,"db":true,"fiber":{"ok":true,"version":"0.10.1","channels":1}}

# Liveness
curl.exe -s https://droplink-web.onrender.com/api/live
# {"ok":true,"service":"droplink"}

# Railway Fiber proxy health (public, no secrets)
curl.exe -s https://fiber-production-96eafe31.up.railway.app/health
# ok

# Railway secret-path RPC check (token read locally, not echoed)
node -e "const fs=require('fs');const t=fs.readFileSync('C:/Users/USER/.config/openchamber/secrets/droplink-fiber-rpc-token','utf8').trim();fetch('https://fiber-production-96eafe31.up.railway.app/'+t,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'list_channels',params:[{}]})}).then(r=>r.json()).then(j=>console.log(j.result.channels.map(c=>c.state)))"
# [ { state_name: 'ChannelReady' } ]
```

On **2026-12-17** the complete creator → funding invoice → Node B payment → campaign funded → public share link → claimant sign-in → cWBTC + allowlist eligibility → claimant invoice → Fiber payout → creator ledger journey was executed **against the hosted URL** by `scripts/record-demo.mjs` with `DEMO_BASE_URL=https://droplink-web.onrender.com`. The resulting narrated video is `docs/demo/droplink-demo.mp4` (145.1 s) and all screenshots in `docs/screenshots/` were recaptured against the hosted app. See [`TEST_RESULTS.md`](TEST_RESULTS.md).

**Try it live (`/demo`) verification — 2026-12-18 UTC:** created a campaign via the "Holder perk" template, paid its funding invoice with the demo wallet (`POST .../demo-fund`), signed in on the public claim page with the demo test key, generated a claimant invoice with `POST .../demo-invoice`, and claimed 2 CKB → **Reward sent** with a real Fiber payment reference and routing fee. The current live demo campaign is `https://droplink-web.onrender.com/c/AJxnZFbVxg` (25 slots × 2 CKB, cWBTC-gated) and `/demo` always selects the newest funded campaign whose title starts with `Try It Live` (or `DEMO_CAMPAIGN_SLUG` when configured).

---

## 4. Operations

### Redeploy the web app

- Push to `main` on GitHub (`https://github.com/ndiuel/droplink.git`), then trigger a deploy via the Render dashboard or the Render API:
  ```powershell
  # From the repo root; reads the Render API key from the local secrets file without printing it
  node -e "const fs=require('fs');const k=fs.readFileSync('C:/Users/USER/.config/openchamber/secrets/fd8d7313a6ced03c79b09d5a0b88fcce','utf8').trim();fetch('https://api.render.com/v1/services/srv-dci2r2flot8c73ds1rpg/deploys',{method:'POST',headers:{Authorization:'Bearer '+k,'Content-Type':'application/json'},body:JSON.stringify({commitId:require('child_process').execSync('git rev-parse HEAD',{encoding:'utf8'}).trim()})}).then(r=>r.text()).then(console.log)"
  ```
- Database migrations run automatically on start via `npx prisma migrate deploy` (idempotent).

### Redeploy / update the Railway Fiber container

The Railway CLI is installed locally and logged in to the user's account. From the repository root:

```powershell
# Deploy only the fiber/ directory as the archive root (Dockerfile + rpc-proxy.py + railway.json)
railway up fiber --path-as-root --detach --json
```

or from a shell already inside `fiber/` (linked to project `droplink` / service `fiber`):

```powershell
railway status --json
railway logs -n 100
railway variable set FIBER_KEEPALIVE_URL=https://droplink-web.onrender.com/api/live
```

- The `/data` volume survives redeploys/restarts; the main node keeps the same key, address, channel and balance. The demo wallet lives under `/data/demo`.
- Changing a Railway variable triggers a redeploy of the service.
- **Do not delete `fiber-volume`** — it stores `/data/ckb/key`, `/data/fiber/` and `/data/demo/` (keys + channel state). Back them up (and `FIBER_SECRET_KEY_PASSWORD` / `FIBER_DEMO_SECRET_KEY_PASSWORD`) before destructive changes.

### Monitoring free-tier usage

```powershell
railway usage --json
```

Railway Free includes $5/month of usage (new accounts also get a 30-day trial with a one-time $5 grant; services do not sleep during the trial). The Fiber node currently uses ~155 MB RAM and ~75 MB of its 500 MB volume; expected usage is roughly $1–3/month. If the allowance is exhausted, services stop until the next billing cycle (volumes/data are kept) — the app reports `FIBER_UNAVAILABLE` rather than faking payouts.

Render Free shares 750 instance hours/month per workspace across free web services and spins down after 15 min without inbound traffic; the Railway keep-alive ping keeps `droplink-web` warm while the Fiber node is running. For a permanent production deployment, move to paid plans and a dedicated database, and disable the test wallet.

### Cleanup / teardown

- Render: delete `droplink-web` (service `srv-dci2r2flot8c73ds1rpg`). The `droplink` schema can be dropped independently from `coinleague-db` without touching CoinLeague's `public` schema.
- Railway: delete the `droplink` project (removes service `fiber` and volume `fiber-volume`).

---

## 5. Reproducing the deployment from scratch (free tier)

1. **Railway account** (no card): sign up at <https://railway.com>, then authenticate the CLI with `railway login` or `railway login --browserless`.
2. From the repo root:
   ```powershell
   railway init --name droplink
   railway add --service fiber
   railway service link fiber
   railway volume add --mount-path /data
   ```
   Set the variables from the table above (`railway variable set KEY=value`; use `--stdin` for `FIBER_SECRET_KEY_PASSWORD` / `FIBER_AUTH_TOKEN` / `FIBER_DEMO_SECRET_KEY_PASSWORD` / `FIBER_DEMO_AUTH_TOKEN` so secrets do not appear in shell history/process args), then deploy:
   ```powershell
   railway up fiber --path-as-root --detach --json
   railway domain --json
   ```
3. Wait for the deploy logs to print `[fiber] Fiber node testnet funding address: ckt1...` and (when demo mode is enabled) `[fiber-demo] Fiber node testnet funding address: ckt1...`, then fund each address with ≥505 CKB testnet CKB (10,000 CKB via the faucet API as documented in [`FIBER_NODE_SETUP.md`](FIBER_NODE_SETUP.md)). The container automatically opens a 500 CKB channel to `bottle` for each funded node and becomes `ChannelReady` after confirmation.
4. **Render web service** using `droplink-web` (free plan, Node 22.16.0, build/start commands above) with `DATABASE_URL` pointing at your PostgreSQL + `?schema=droplink`, `FIBER_RPC_URL` pointing at `https://<railway-domain>/<FIBER_AUTH_TOKEN>`, plus `ENABLE_DEMO_MODE=true` and `FIBER_DEMO_RPC_URL=https://<railway-domain>/demo-<FIBER_DEMO_AUTH_TOKEN>` for the Try it live demo. Set both test-wallet variables to `true` only for a testnet demo.
5. Update `FIBER_KEEPALIVE_URL` on Railway to `https://<render-service>.onrender.com/api/live` and redeploy so the keep-alive loop keeps both free services awake.
6. Confirm `GET https://<render-service>.onrender.com/api/health` returns `ok: true`, `db: true`, `fiber.ok: true`, `channels: 1`.
7. Re-record the demo against the hosted URL:
   ```powershell
   $env:DEMO_BASE_URL='https://<render-service>.onrender.com'
   $env:FIBER_TEST_RPC_URL='http://127.0.0.1:8237'   # Node B from FIBER_NODE_SETUP.md, recording only
   node scripts/record-demo.mjs
   node scripts/build-demo-video.mjs
   ```

---

### Hosted availability note (2026-12-18)

Render's free-tier web services experienced an incident on 2026-12-18 (17:31–21:48 UTC). After recovery, the hosted app was verified from an external fetch: `/api/live` → `{"ok":true,"service":"droplink"}` and `/api/health` → `{"ok":true,"db":true,"fiber":{"ok":true,"version":"0.10.1","channels":1}}`. Some ISPs block Render domains; a VPN was needed locally to open the URL. For production/judging reliability, move off Render Free to an always-on paid plan.

---

## 6. Honest disclosure for judges

- **Working:** hosted web UI, wallet sign-in, campaign creation (including the Social giveaway / Holder perk / Hackathon templates), real Fiber testnet funding invoices, server-side CKB eligibility checks (cWBTC / any UDT, Spore, allowlists), real Fiber payouts with confirmation/reconciliation, ledger, the hosted "Try it live" demo wallet flow (`/demo`), and hosted end-to-end demo video. No mocked payment flows in the product journey.
- **Testnet + test-wallet demo mode:** the hosted demo is on CKB/Fiber **testnet** and intentionally enables the test-wallet private-key sign-in (labeled TESTNET ONLY) plus the shared demo wallet so judges can reproduce the flow with disposable testnet keys; it is not a production wallet flow. The demo wallet is a real second testnet Fiber node with a 500 CKB channel pre-funded from the faucet; payments are real on testnet but have no real value, and the demo drop/demo wallet may be reset. Social provider checks are implemented and mocked-API tested only (free credentials not supplied; X follow/account rule appears when X is configured).
- **Free-tier architecture:** web on Render Free, Fiber node on Railway Free with a 0.5 GB volume, and DB in an isolated schema on the workspace's existing free Render Postgres (expires 2027-01-13). A production version needs paid/dedicated hosting, a dedicated DB, test wallet disabled, and mainnet/escrow work described in [`SUBMISSION.md`](SUBMISSION.md) and [`BUSINESS_CASE.md`](BUSINESS_CASE.md).
