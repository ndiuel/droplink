# Deploying DropLink on Render

> **Live deployment (2026-12-17):** <https://droplink-web.onrender.com> — **not** created from this paid Blueprint. The live zero-cost deployment uses Render **Free** for `droplink-web`, an isolated `droplink` schema in the workspace's existing free Render PostgreSQL (`coinleague-db`), and a **Railway Free** Fiber node with a persistent volume and authenticated RPC proxy. Render requires a payment method for a private Fiber service with a disk and for a dedicated database. Full live runbook: [`HOSTING.md`](HOSTING.md).

This repository is prepared for Render with:

- **`render.yaml`** — optional all-Render Blueprint for the web app, a PostgreSQL database, and a private Fiber testnet node container (requires a paid plan / payment method on file).
- **`fiber/Dockerfile` + `fiber/entrypoint.sh` + `fiber/rpc-proxy.py`** — Fiber node v0.10.1 image (persistent disk, loopback RPC, authenticated HTTP proxy on `$PORT`, first-boot key generation + address derivation, automatic 500 CKB channel opening once funded).
- **`/api/live`** — always-200 liveness endpoint used as the Render health check; `/api/health` still reports database + Fiber readiness.

> **Plan note:** the managed Render plans below (private service with disk, paid Postgres) need a payment method on file. For the zero-cost hackathon deployment, see [`HOSTING.md`](HOSTING.md) (Render Free web + Railway Free Fiber node + shared free DB schema).

---

## What Render will create

| Resource | Type | Purpose | Notes |
| --- | --- | --- | --- |
| `droplink-web` | Web Service (Node) | Next.js app | Build `npm ci && npm run build`; start `npx prisma migrate deploy && npm run start`; health check `/api/live`; the live deployment uses the **free** plan with keep-alive |
| `droplink-db` | PostgreSQL | App database | `DATABASE_URL` injected automatically; the Blueprint uses paid `basic_256mb` because Render allows one active free database per workspace |
| `droplink-fiber` | Private Service (Docker) | Fiber testnet node (`fnn` v0.10.1) | Private network only (not public), 1 GB persistent disk at `/data`; requires a paid instance type (`0.5c-512mb`) and a payment method |

All three are placed in `oregon` so the web app reaches the Fiber node at `http://droplink-fiber:8227` over Render's private network. Change the region in all three places if you prefer another region.

---

## Option A — Blueprint deploy (recommended)

1. **Push this folder to a Git repository** (GitHub or GitLab). The repo root must contain `render.yaml`. This workspace already initializes a standalone git repo with an initial commit — create an empty GitHub repo and push:
   ```bash
   git remote add origin https://github.com/<you>/droplink.git
   git push -u origin main
   ```
2. In Render: **New + → Blueprint**, select the repository. Render reads `render.yaml`.
3. When prompted, fill the secrets marked `sync: false`:
   - **`FIBER_SECRET_KEY_PASSWORD`** (required for `droplink-fiber`): a strong password that encrypts the node's `ckb/key`. Save it in a password manager — the node key cannot be recovered without it.
   - **`APP_URL`** (optional): leave empty to use Render's automatic `RENDER_EXTERNAL_URL` (`https://<service>.onrender.com`); set it if you attach a custom domain (no trailing slash).
4. Click **Apply**. Render creates the database, private Fiber service and web service, builds the app (running `prisma generate && next build`), runs migrations on first start, and marks the web service live once `/api/live` responds.
5. **If Render rejects a plan name** (plans change over time), edit `plan:` in `render.yaml` or adjust in the dashboard:
   - Private service with disk: choose an available paid plan (e.g. Starter).
   - Web service: `free` works for a demo (cold starts after idle); choose Starter for always-on.
   - Database: choose the free/basic plan available to your account.

### First boot: fund the new Fiber node (required once)

The app will deploy healthy even before Fiber is ready (health check is `/api/live`), but funding and claims need a ready Fiber channel:

1. Open the **`droplink-fiber`** service logs in Render. On first boot the entrypoint creates `/data/ckb/key`, prints the node's **testnet funding address** (`ckt1qzda…`, plus a legacy `ckt1qyq…` form), and starts `fnn`:
   ```
   [fiber] Fiber node testnet funding address: ckt1qzda0…
   ```
   The address is also stored on the persistent disk in `/data/address.txt` and printed on every restart.
2. Fund that address with testnet CKB from <https://faucet.nervos.org> — at least **505 CKB** (500 CKB channel funds include the 100 CKB V2 reserve; ~1,000+ CKB recommended for fees/headroom).
3. The container's background helper retries every ~60 s. Once the faucet transaction confirms, it connects to the public `bottle` testnet relay and calls `open_channel` for **500 CKB**; logs show:
   ```
   [auto-channel] Channel opening started (500 CKB to the public relay)…
   ```
   Wait for on-chain confirmation (a few minutes).
4. Verify from your machine:
   ```bash
   curl https://<your-app>.onrender.com/api/health
   # {"ok":true,"db":true,"fiber":{"ok":true,"version":"0.10.1","channels":1}}
   ```
   `ok: true` requires both PostgreSQL and the Fiber node (`node_info` + at least one channel). If Fiber shows an error, check `droplink-fiber` logs (RPC bridge, channel state) and `FIBER_RPC_URL` (`http://droplink-fiber:8227`).
5. Run a quick smoke test on the deployed app: sign in with a real CCC-compatible CKB wallet, create a small campaign, fund its invoice from a testnet Fiber wallet/node, and claim with a second wallet.

> `FIBER_AUTO_OPEN_CHANNEL=false` disables the automatic channel opener if you prefer to open channels manually. The relay is configurable with `FIBER_RELAY_PUBKEY` / `FIBER_RELAY_ADDRESS` (defaults to `bottle`; `bracer` is the backup relay).
>
> The private Fiber service does not run `fiber:reconcile` on a schedule; pending claims are reconciled whenever the claim page polls `/api/claims/:id`. To reconcile proactively, add a Render Cron Job running `npm run fiber:reconcile` with the same `DATABASE_URL` and `FIBER_RPC_URL` env vars (note that a cron job cannot reach a private service unless it is in the same private network/account/region — it can be added to `render.yaml` as a `cron` service).

---

## Option B — Manual setup in the Render dashboard

If you prefer not to use the Blueprint:

1. **PostgreSQL:** New → PostgreSQL, name `droplink-db`, region `oregon` (or your chosen region), copy the **Internal Database URL**.
2. **Private Fiber service:** New → Private Service → Docker:
   - Repository: your DropLink repo; Dockerfile path `fiber/Dockerfile`; Docker context `fiber`.
   - Region: same as the database/web service.
   - Disk: add a disk named `fiber-data`, mount path `/data`, 1 GB.
   - Env vars: `PORT=8227`, `FIBER_SECRET_KEY_PASSWORD=<strong password>`, `FIBER_AUTO_OPEN_CHANNEL=true` (optionally `FIBER_RELAY_PUBKEY`, `FIBER_RELAY_ADDRESS`).
   - Deploy, then follow "First boot: fund the new Fiber node" above.
3. **Web service:** New → Web Service → connect the repo:
   - Runtime Node, build command `npm ci && npm run build`, start command `npx prisma migrate deploy && npm run start`, health check path `/api/live`.
   - Env vars:
     | Key | Value |
     | --- | --- |
     | `DATABASE_URL` | Internal Database URL from step 1 (append `?schema=public` if not present — Prisma accepts either) |
     | `AUTH_SECRET` | long random string (`node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`) |
     | `APP_URL` | optional — `https://<your-service>.onrender.com` or custom domain |
     | `CKB_RPC_URL` | `https://testnet.ckbapp.dev/` |
     | `NEXT_PUBLIC_CKB_RPC_URL` | `https://testnet.ckbapp.dev/` |
     | `FIBER_RPC_URL` | `http://droplink-fiber:8227` (service name must match your private service) |
     | `FIBER_RPC_TIMEOUT_MS` | `15000` |
     | `FIBER_PAYMENT_POLL_TIMEOUT_MS` | `20000` |
     | `FIBER_PAYMENT_RECONCILE_GRACE_MS` | `60000` |
     | `ENABLE_TEST_WALLET` | `false` |
     | `NEXT_PUBLIC_ENABLE_TEST_WALLET` | `false` |
   - Optional social providers: add keys from [`SOCIAL_SETUP.md`](SOCIAL_SETUP.md). Set their redirect URIs to `https://<your-app>/api/social/<provider>/callback`.

---

## Optional: social providers on Render

Add any of these to `droplink-web` env vars (see [`SOCIAL_SETUP.md`](SOCIAL_SETUP.md)):

- `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET`, and redirect URI `https://<your-app>/api/social/discord/callback`
- `TELEGRAM_BOT_TOKEN` (long polling works from Render with no public webhook; only outbound HTTPS to `api.telegram.org`)
- `X_CLIENT_ID`, `X_CLIENT_SECRET`, (optional) `X_ENABLE_FOLLOW_CHECK`; redirect URI `https://<your-app>/api/social/x/callback`

Saving env vars in Render triggers a redeploy; `NEXT_PUBLIC_*` variables (`NEXT_PUBLIC_CKB_RPC_URL`, `NEXT_PUBLIC_ENABLE_TEST_WALLET`) are baked at build time, so keep them set before the build runs.

---

## Render caveats & operational notes

- **Free web services spin down** after inactivity and cold-start on the next request (the first request can take tens of seconds). Use a paid instance for a live demo/judging window.
- **Persistent disk:** the Fiber node's key, channel store and config live in `/data`. Do not delete the disk or run two instances against it. Back up `/data` (or at least `ckb/key` + `fiber/store`) and store `FIBER_SECRET_KEY_PASSWORD` separately.
- **Fiber RPC is not public.** `fnn` keeps RPC on `127.0.0.1:18227`; `fiber/rpc-proxy.py` serves `/health` and forwards only `POST /<FIBER_AUTH_TOKEN>` to loopback. Set `FIBER_AUTH_TOKEN` when using a public HTTP port (Railway) and leave it unset/private on Render private networking. Never expose an unauthenticated RPC.
- **Fiber node key generation:** on first boot the key is written to `/data/ckb/key` and derived addresses are cached in `/data/address.txt`; `fnn` encrypts the key on that same first start. Keep the service stable while funding/channel opening completes.
- **Cold starts / downtime** of the Fiber service delay funding verification and claim reconciliations; the app reports `FIBER_UNAVAILABLE` (503) and keeps pending claims pending until the node recovers — no blind resends.
- **Migrations** run on every web start via `npx prisma migrate deploy` (idempotent).
- **HTTPS & cookies:** Render serves HTTPS, so session cookies are `Secure`. Do not set `ALLOW_INSECURE_COOKIES` on Render.
- **Test wallet:** the Blueprint and the live hosted **testnet** demo set `ENABLE_TEST_WALLET=true` and `NEXT_PUBLIC_ENABLE_TEST_WALLET=true` so reviewers can replay the recorded flow with a disposable testnet key (labeled TESTNET ONLY). **Set both to `false` for production/mainnet.**
- **Mainnet / production:** this blueprint runs CKB **testnet** with the MVP's application-managed funds. See README "Known limitations" before handling real value.

---

## Live deployment used the Render API + Railway CLI

The live testnet deployment was created programmatically:

1. **Render web service** `droplink-web` (free plan, oregon, Node 22.16.0) via the Render API, with `DATABASE_URL` pointing at the internal `coinleague-db` connection string plus `?schema=droplink`, and `FIBER_RPC_URL` pointing at the Railway proxy URL. No paid Render resources were created (paying for a dedicated DB/private Fiber service failed with `402 Payment information is required` without a card).
2. **Railway Fiber node** (`fiber` service + 0.5 GB volume at `/data`) via the Railway CLI, built from `fiber/` with `fiber/railway.json`, `FIBER_AUTH_TOKEN` and `FIBER_KEEPALIVE_URL` set in Railway variables; node address funded from the testnet faucet; 500 CKB channel opened automatically to `bottle`.

Exact commands, variable names, verification and caveats are in [`HOSTING.md`](HOSTING.md). The Blueprint dashboard flow (`New + → Blueprint`) remains the simplest single-provider deployment once a paid Render plan/payment method is available.
