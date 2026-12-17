# Fiber Testnet Node Setup

DropLink uses a **dedicated Fiber testnet node** (Node A) for its funding invoices, invoice validation, and reward payouts. A second local node (Node B) is used for live tests and demos as the creator/claimant wallet so that two independent Fiber nodes exchange real payments through the public testnet relays.

Tested configuration:

- Fiber node **v0.10.1** (`fnn`, `fnn-cli`) on CKB **testnet**
- `ckb-cli` 1.12.0 (only needed to derive addresses / create keys manually)
- WSL2 Ubuntu 22.04 (scripts under `scripts/` automate the WSL path)
- CKB RPC: `https://testnet.ckbapp.dev/` (bundled in the v0.10.1 testnet config)
- Public relay: `bottle` (backup: `bracer`)
  - `bottle` pubkey `02b6d4e3ab86a2ca2fad6fae0ecb2e1e559e0b911939872a90abdda6d20302be71`
  - `bottle` address `/dns4/bottle.fiber.channel/tcp/8119/p2p/QmXen3eUHhywmutEzydCsW4hXBoeVmdET2FJvMX69XJ1Eo`
  - `bracer` pubkey `0291a6576bd5a94bd74b27080a48340875338fff9f6d6361fe6b8db8d0d1912fcc`
  - `bracer` address `/dns4/bracer.fiber.channel/tcp/8119/p2p/QmbKyzq9qUmymW2Gi8Zq7kKVpPiNA1XUJ6uMvsUC4F3p89`

> Public testnet resources can change. The pubkeys/addresses above are from the Fiber docs "Network Resources" page checked during this build (v0.10.1).

---

## 1. Install the Fiber node software

### Option A — WSL / Linux (used here)

```bash
curl -sSfL https://raw.githubusercontent.com/nervosnetwork/fiber/v0.10.1/tools/install/install.sh \
  | INSTALL_REF=v0.10.1 FNN_VERSION=0.10.1 bash
```

This installs:

- `~/.fiber/fnn`, `~/.fiber/fnn-cli`, `~/.fiber/config/{testnet,mainnet}/config.yml`, `~/.fiber/config.yml` (testnet)
- `ckb-cli` (v1.12.0) to `~/.local/bin/ckb-cli`

The guided interactive installer (`~/.fiber/tools/install/install.sh ~/.fiber testnet`) can also create your CKB account and `start-node.sh`, but it is not required — the DropLink scripts create keys and start scripts directly.

### Option B — Windows PowerShell

```powershell
$env:INSTALL_REF = "v0.10.1"
$env:FNN_VERSION = "0.10.1"
$env:NETWORK = "testnet"
$env:INSTALL_DIR = "$HOME\.fiber"
irm https://raw.githubusercontent.com/nervosnetwork/fiber/v0.10.1/tools/install/install.ps1 | iex
```

### Option C — Docker / manual

See the Fiber docs: <https://fiber.world/docs/quick-start/run-a-node>. The manual steps are: download the portable archive for your platform from the v0.10.1 GitHub release, copy `fnn`, `fnn-cli`, and `config/testnet/config.yml` into a node directory, create `ckb/key` containing a raw 64-character hex secp256k1 private key (no `0x`), then start with `FIBER_SECRET_KEY_PASSWORD=... ./fnn -c config.yml -d .`.

---

## 2. Create node keys and configurations (Node A + Node B)

On WSL with the binaries already installed:

```powershell
wsl -d Ubuntu-22.04 -- bash /mnt/c/Users/USER/projects/droplink/scripts/wsl-fiber-keys.sh
```

The script:

- **Node A (DropLink)**: uses `~/.fiber` (RPC `127.0.0.1:8227`, P2P `8228`), creates `~/.fiber/ckb/key` if missing and `~/.fiber/node.env` with a random `FIBER_SECRET_KEY_PASSWORD`.
- **Node B (test creator/claimant)**: creates `~/fiber-claimant` with copies of `fnn`/`fnn-cli`, a fresh testnet `config.yml` with RPC `127.0.0.1:8237` and P2P `8238`, its own `ckb/key`, and `~/fiber-claimant/node.env`.
- Prints both nodes' **testnet address (`ckt1...`)**, legacy faucet address, and lock arg.

The `node.env` files contain the password that encrypts each node's `ckb/key` on first start. Back them up and never commit/share them.

Manual key creation (alternative):

```bash
mkdir -p ~/.fiber/ckb ~/fiber-claimant/ckb
openssl rand -hex 32 | tr -d '\n' > ~/.fiber/ckb/key
openssl rand -hex 32 | tr -d '\n' > ~/fiber-claimant/ckb/key
chmod 600 ~/.fiber/ckb/key ~/fiber-claimant/ckb/key
# Node B config port changes
cp ~/.fiber/fnn ~/.fiber/fnn-cli ~/fiber-claimant/
cp ~/.fiber/config/testnet/config.yml ~/fiber-claimant/config.yml
sed -i 's|/ip4/0.0.0.0/tcp/8228|/ip4/0.0.0.0/tcp/8238|' ~/fiber-claimant/config.yml
sed -i 's|127.0.0.1:8227|127.0.0.1:8237|' ~/fiber-claimant/config.yml
# Derive the funding address for a key:
~/.local/bin/ckb-cli util key-info --privkey-path ~/.fiber/ckb/key --output-format json
```

---

## 3. Fund the nodes with testnet CKB

Open <https://faucet.nervos.org> (Nervos Pudge Faucet) and request testnet CKB for **each** node's `ckt1...` address printed by the key script.

- Minimum per node: **~505 CKB** (one 500 CKB channel includes a 100 CKB V2 reserve, leaving 400 CKB spendable, plus funding transaction fees).
- Recommended: **1,000+ CKB per node**.
- Wait for the faucet transaction to confirm (check <https://explorer.nervos.org/aggron>).

The faucet API used during setup was `POST https://faucet-api.nervos.org/claim_events` with `{"claim_event":{"address_hash":"<address>","amount":"10000"}}` (10,000 CKB per claim, max 300,000 CKB per address per calendar month). Use the website if the API changes.

---

## 4. Start the nodes

```powershell
wsl -d Ubuntu-22.04 -- bash /mnt/c/Users/USER/projects/droplink/scripts/wsl-fiber-start.sh
```

This sources each node's `node.env` (sets `FIBER_SECRET_KEY_PASSWORD`), starts `fnn` in the background with logs in `~/.fiber/node.log` and `~/fiber-claimant/node.log`, and waits until `node_info` responds on `127.0.0.1:8227` and `127.0.0.1:8237`.

Manual start (equivalent):

```bash
cd ~/.fiber && FIBER_SECRET_KEY_PASSWORD='<from node.env>' RUST_LOG=info ./fnn -c config.yml -d .
cd ~/fiber-claimant && FIBER_SECRET_KEY_PASSWORD='<from node.env>' RUST_LOG=info ./fnn -c config.yml -d .
```

> The first start encrypts `ckb/key`. The same `FIBER_SECRET_KEY_PASSWORD` is required on every restart; losing it loses the node key. FNN must never run twice against the same data directory.

Verify from Windows (the Next.js app connects over WSL2 localhost forwarding):

```powershell
curl http://127.0.0.1:8227/ -H "Content-Type: application/json" -d '{"jsonrpc":"2.0","id":1,"method":"node_info","params":[]}'
curl http://127.0.0.1:3000/api/health
```

---

## 5. Open payment channels to a public relay

```powershell
wsl -d Ubuntu-22.04 -- bash /mnt/c/Users/USER/projects/droplink/scripts/wsl-fiber-open-channels.sh
```

For each node it:

1. Connects to `bottle` (`connect_peer` with pubkey + address, `save: true`). If the peer's `Init` message has not arrived yet, retry after a few seconds — the script skips channels that already exist.
2. Opens one **public channel with 500 CKB** (`--funding-amount 50000000000 --public true`).
3. Prints `channel list_channels`.

Wait until `state_name` is `ChannelReady` (testnet confirmation can take a few minutes):

```powershell
wsl -d Ubuntu-22.04 -- /home/ndiuel/.fiber/fnn-cli channel list_channels -o json
wsl -d Ubuntu-22.04 -- /home/ndiuel/.fiber/fnn-cli --url http://127.0.0.1:8237 channel list_channels -o json
```

Healthy channels show `"state_name": "ChannelReady"`, `"local_balance": "0x9502f9000"` (400 CKB spendable), and `"remote_balance": "0x37e11d600"` (150 CKB from the relay for small test payments).

Both nodes connect to the same relay, producing the route `Node A → bottle → Node B` (and the reverse) used for funding and reward payments.

---

## 6. Credentials: what is where

| Item | Location | Needed by app? |
| --- | --- | --- |
| `FIBER_SECRET_KEY_PASSWORD` (Node A/B) | `~/.fiber/node.env`, `~/fiber-claimant/node.env` (chmod 600) | No — node startup only |
| Node private key | `~/.fiber/ckb/key`, `~/fiber-claimant/ckb/key` (encrypted by FNN after first start) | No — never copy or commit |
| Node testnet address / pubkey | Public (`ckb-cli util key-info`, `fnn-cli info`) | No |
| Node A RPC endpoint | `.env`: `FIBER_RPC_URL=http://127.0.0.1:8227` | Yes, server-side only |
| Node B RPC endpoint | Test scripts only: `FIBER_TEST_RPC_URL=http://127.0.0.1:8237` | Tests only |
| cWBTC faucet test wallet key (E2E) | `e2e/droplink.spec.ts` test key `0x1111…1111` (testnet only) | No |

The RPC port binds to `127.0.0.1` by default and is unauthenticated. Keep it on loopback or a private network; never expose `8227`/`8237` publicly.

---

## 7. Add cWBTC for on-chain eligibility tests

1. Use the test wallet key `0x1111111111111111111111111111111111111111111111111111111111111111` (testnet-only; used by Playwright) → address `ckt1qzda0cr08m85hc8jlnfp3zer7xulejywt49kt2rr0vthywaa50xwsq0efx5ueqldalx4sr4n7rem4cv8cngq3kcyk4ydl`.
2. Request 100 cWBTC at <https://faucet-cwbtc.ckb.dev/> (API: `POST https://faucet-cwbtc.ckb.dev/api/claims` with `{"address":"ckt1..."}`; poll `GET /api/claims/<id>` until `confirmed`).
3. Verify on-chain with DropLink's own adapter (`src/lib/ckb/eligibility.ts`): the balance should sum to `10000000000` raw units (100 cWBTC, 8 decimals).

If you use a different holder key in E2E, update `KEY_CWBTC_HOLDER` in `e2e/droplink.spec.ts` and fund that key's address instead.

---

## 8. Quick verification with the live test

```powershell
npm run fiber:live-test
```

Expected result: 5/5 checks pass — Node B → Node A funding payment, Node A → Node B reward payment, invalid invoice rejection, expired invoice detection (timestamp is milliseconds, `expiry_time` is seconds), wrong-amount detection, and rejection of a duplicate payment to an already-paid invoice.

---

## 9. Run the automated end-to-end test

```powershell
# production build must be running at http://localhost:3000 with DB + Node A + Node B ready
npm run test:e2e
```

The E2E harness talks to Node B directly through the official SDK to pay DropLink's funding invoice and to create claimant invoices — actions a creator/claimant's own Fiber wallet would perform. DropLink's application routes only ever talk to Node A.

---

## 10. Troubleshooting

| Symptom | Fix |
| --- | --- |
| `Peer ...'s feature not found, waiting for peer to send Init message` on `open_channel` | The peer connection was still handshaking. Wait a few seconds and re-run `scripts/wsl-fiber-open-channels.sh`. |
| `open_channel` fails with insufficient capacity | Node wallet needs ≥ 505 CKB on-chain (500 channel + fees). Request more from the faucet. |
| Channel stuck in pending states | Wait for on-chain confirmation; check `fnn-cli channel list_channels --only-pending true` and the node log `~/.fiber/node.log`. |
| `Could not find a production build in the '.next' directory` | Run `npm run build` before `npm run start`. |
| Windows cannot reach `127.0.0.1:8227` | Confirm the node is running (`wsl ... fnn-cli info`), and that WSL2 localhost forwarding is enabled. |
| Fiber RPC returns 503 from `fnn-cli` | Exclude loopback from proxies: `export NO_PROXY=127.0.0.1,localhost`. |
| Need to stop nodes | `wsl -d Ubuntu-22.04 -- pkill -f './fnn -c config.yml'` (or Ctrl+C in foreground terminals). |
| Need to stop PostgreSQL | `wsl -d Ubuntu-22.04 -- /usr/lib/postgresql/14/bin/pg_ctl -D /home/ndiuel/droplink-pg stop` |
