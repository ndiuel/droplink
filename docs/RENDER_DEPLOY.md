# Deploying DropLink on Render

This repository is prepared for Render with:

- **`render.yaml`** — Render Blueprint for the web app, a PostgreSQL database, and a private Fiber testnet node container.
- **`fiber/Dockerfile` + `fiber/entrypoint.sh`** — Fiber node v0.10.1 image (persistent disk, loopback RPC bridged to Render's private port with `socat`, first-boot key generation + address derivation, automatic 500 CKB channel opening once funded).
- **`/api/live`** — always-200 liveness endpoint used as the Render health check; `/api/health` still reports database + Fiber readiness.

> **Not yet deployed from this workspace.** A Render deployment needs (1) your Render account/API key, (2) a Git repository Render can pull (GitHub/GitLab — push this folder), and (3) testnet CKB from the faucet for the new Fiber node after its first boot.

---

## What Render will create

| Resource | Type | Purpose | Notes |
| --- | --- | --- | --- |
| `droplink-web` | Web Service (Node) | Next.js app | Build `npm ci && npm run build`; start `npx prisma migrate deploy && npm run start`; health check `/api/live`; free plan can spin down when idle — use Starter for an always-on demo |
| `droplink-db` | PostgreSQL | App database | `DATABASE_URL` injected automatically; free plan availability/expiry depends on Render's current offering |
| `droplink-fiber` | Private Service (Docker) | Fiber testnet node (`fnn` v0.10.1) | Private network only (not public), 1 GB persistent disk at `/data`; requires a paid instance type on most Render accounts (`plan: starter` in the blueprint) |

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
- **Fiber RPC is not public.** `fnn` refuses unauthenticated non-loopback binds, so the container keeps RPC on `127.0.0.1:18227` and `socat` exposes it only on Render's private service port (`$PORT`, default 8227).
- **Fiber node key generation:** on first boot the key is written to `/data/ckb/key` and derived addresses are cached in `/data/address.txt`; `fnn` encrypts the key on that same first start. Keep the service stable while funding/channel opening completes.
- **Cold starts / downtime** of the Fiber service delay funding verification and claim reconciliations; the app reports `FIBER_UNAVAILABLE` (503) and keeps pending claims pending until the node recovers — no blind resends.
- **Migrations** run on every web start via `npx prisma migrate deploy` (idempotent).
- **HTTPS & cookies:** Render serves HTTPS, so session cookies are `Secure`. Do not set `ALLOW_INSECURE_COOKIES` on Render.
- **Test wallet stays disabled** in the Render blueprint (`ENABLE_TEST_WALLET=false`, `NEXT_PUBLIC_ENABLE_TEST_WALLET=false`); creators/claimants use real CCC-compatible CKB wallets.
- **Mainnet / production:** this blueprint runs CKB **testnet** with the MVP's application-managed funds. See README "Known limitations" before handling real value.

---

## Deploying via the Render API with an API key

When you provide a Render API key and a Git repo URL containing this project, the deployment can also be driven through the Render API (or the Blueprint dashboard flow above). Required inputs:

1. **Render API key** (`rkey_…`) — keep it secret, never commit it.
2. **Git repository URL** (GitHub/GitLab) with this folder pushed (Render deploys from Git; `render.yaml` should be at the repo root).
3. **`FIBER_SECRET_KEY_PASSWORD`** for the Fiber node container (or generated during setup and stored securely).
4. Optionally the Render **owner/workspace ID** if the account belongs to multiple workspaces.

The Blueprint dashboard flow (`New + → Blueprint`) is the least error-prone path because Render validates `render.yaml` against your account's available plans and regions before creating anything.
