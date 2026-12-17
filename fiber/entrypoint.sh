#!/usr/bin/env bash
# Entrypoint for the DropLink Fiber testnet node container (Render private service).
#
# Persistent state lives in DATA_DIR (/data):
#   ckb/key         node private key (encrypted by fnn on first start)
#   fiber/          node identity, channel store and backups
#   address.txt     testnet funding addresses derived at key creation
#   config.yml      generated from the bundled testnet template on each boot
set -euo pipefail

DATA_DIR="${DATA_DIR:-/data}"
CONFIG_TEMPLATE="${FIBER_CONFIG_TEMPLATE:-/opt/fiber/testnet-config.yml}"
CONFIG_FILE="$DATA_DIR/config.yml"
# fnn refuses to listen on a non-loopback RPC address without Biscuit auth, so its
# RPC stays on loopback (18227) inside the container. socat bridges Render's private
# service port ($PORT, default 8227) to that loopback RPC — reachable only from
# other Render services in the same private network, never from the public internet.
RPC_PUBLIC_PORT="${PORT:-8227}"
RPC_INTERNAL_PORT="${FIBER_RPC_INTERNAL_PORT:-18227}"
P2P_PORT="${FIBER_P2P_PORT:-8228}"
RPC_URL="http://127.0.0.1:${RPC_INTERNAL_PORT}"
RELAY_PUBKEY="${FIBER_RELAY_PUBKEY:-02b6d4e3ab86a2ca2fad6fae0ecb2e1e559e0b911939872a90abdda6d20302be71}"
RELAY_ADDRESS="${FIBER_RELAY_ADDRESS:-/dns4/bottle.fiber.channel/tcp/8119/p2p/QmXen3eUHhywmutEzydCsW4hXBoeVmdET2FJvMX69XJ1Eo}"

if [ -z "${FIBER_SECRET_KEY_PASSWORD:-}" ]; then
  echo "[fiber] ERROR: FIBER_SECRET_KEY_PASSWORD is required (it encrypts $DATA_DIR/ckb/key)." >&2
  exit 1
fi

mkdir -p "$DATA_DIR/ckb" "$DATA_DIR/fiber"

# Fresh config each boot; RPC stays loopback-only, bridged to the private port via socat.
cp "$CONFIG_TEMPLATE" "$CONFIG_FILE"
sed -i "s|listening_addr: \"127.0.0.1:8227\"|listening_addr: \"127.0.0.1:${RPC_INTERNAL_PORT}\"|" "$CONFIG_FILE"
sed -i "s|/ip4/0.0.0.0/tcp/8228|/ip4/0.0.0.0/tcp/${P2P_PORT}|" "$CONFIG_FILE"

# Create the node key on first boot (persistent disk keeps it afterwards).
if [ ! -s "$DATA_DIR/ckb/key" ]; then
  openssl rand -hex 32 | tr -d '\n' > "$DATA_DIR/ckb/key"
  chmod 600 "$DATA_DIR/ckb/key"
  echo "[fiber] Generated a new node key at $DATA_DIR/ckb/key (will be encrypted by fnn on this start)."
fi

# Derive the public testnet funding addresses while the key is still plaintext
# (after the first start fnn encrypts ckb/key, so we cache the addresses).
if [ ! -s "$DATA_DIR/address.txt" ] && command -v ckb-cli >/dev/null 2>&1; then
  if ckb-cli util key-info --privkey-path "$DATA_DIR/ckb/key" --output-format json > /tmp/keyinfo.json 2>/tmp/keyinfo.err; then
    grep -o '"testnet": "ckt1[^"]*"' /tmp/keyinfo.json | sed 's/.*"\(ckt1[^"]*\)"/\1/' | head -2 > "$DATA_DIR/address.txt" || true
  else
    echo "[fiber] WARN: ckb-cli could not inspect the key: $(tail -1 /tmp/keyinfo.err || true)" >&2
  fi
  rm -f /tmp/keyinfo.json /tmp/keyinfo.err
fi

if [ -s "$DATA_DIR/address.txt" ]; then
  ADDR_NEW="$(sed -n '1p' "$DATA_DIR/address.txt")"
  ADDR_OLD="$(sed -n '2p' "$DATA_DIR/address.txt")"
  echo "[fiber] ====================================================================="
  echo "[fiber] Fiber node testnet funding address: ${ADDR_NEW:-unknown}"
  if [ -n "${ADDR_OLD:-}" ]; then
    echo "[fiber] Legacy format (also accepted):    ${ADDR_OLD}"
  fi
  echo "[fiber] Fund with testnet CKB at https://faucet.nervos.org (>= 505 CKB; 1000+ recommended)."
  echo "[fiber] Once funded, this container automatically opens a 500 CKB channel to the public relay."
  echo "[fiber] ====================================================================="
else
  echo "[fiber] WARN: Could not derive the node address automatically. Check the logs above." >&2
fi

# Background helper: connect to the public relay and open one 500 CKB public channel once funded.
open_channel_when_funded() {
  local attempt=0
  sleep 20
  while true; do
    attempt=$((attempt + 1))
    if curl -fsS -m 8 -X POST -H 'Content-Type: application/json' \
        -d '{"jsonrpc":"2.0","id":1,"method":"list_channels","params":[{}]}' "$RPC_URL" 2>/dev/null | grep -q '"channel_id"'; then
      echo "[auto-channel] A channel already exists; nothing to do."
      return 0
    fi
    curl -sS -m 8 -X POST -H 'Content-Type: application/json' \
      -d "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"connect_peer\",\"params\":[{\"pubkey\":\"${RELAY_PUBKEY}\",\"address\":\"${RELAY_ADDRESS}\",\"save\":true}]}" \
      "$RPC_URL" >/dev/null 2>&1 || true
    sleep 2
    OUT="$(curl -sS -m 15 -X POST -H 'Content-Type: application/json' \
      -d "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"open_channel\",\"params\":[{\"pubkey\":\"${RELAY_PUBKEY}\",\"funding_amount\":\"0xba43b7400\",\"public\":true}]}" \
      "$RPC_URL" 2>&1 || true)"
    SNIPPET="$(printf '%s' "$OUT" | tr -d '\n' | cut -c1-240)"
    echo "[auto-channel] attempt ${attempt}: ${SNIPPET}"
    if printf '%s' "$OUT" | grep -q 'temporary_channel_id'; then
      echo "[auto-channel] Channel opening started (500 CKB to the public relay). It becomes ChannelReady after on-chain confirmation."
      return 0
    fi
    sleep 60
  done
}

if [ "${FIBER_AUTO_OPEN_CHANNEL:-true}" = "true" ]; then
  open_channel_when_funded &
fi

# Keep outbound traffic flowing so free/serverless hosts (e.g. Railway Free,
# which sleeps services after ~5-10 min without outbound traffic) keep the
# Fiber node awake and connected. Harmless on always-on hosts.
if [ -n "${FIBER_KEEPALIVE_URL:-}" ]; then
  (
    while true; do
      sleep 45
      curl -fsS -m 10 -o /dev/null "$FIBER_KEEPALIVE_URL" 2>/dev/null || true
    done
  ) &
  echo "[fiber] Outbound keep-alive enabled (${FIBER_KEEPALIVE_URL} every 45s)."
fi

# Public HTTP entrypoint: authenticated RPC proxy on $PORT. Falls back to a raw
# socat TCP bridge only if python3/proxy is unavailable.
if [ -f /opt/fiber/rpc-proxy.py ] && command -v python3 >/dev/null 2>&1; then
  PORT="$RPC_PUBLIC_PORT" \
  FIBER_AUTH_TOKEN="${FIBER_AUTH_TOKEN:-}" \
  FIBER_RPC_INTERNAL_URL="http://127.0.0.1:${RPC_INTERNAL_PORT}/" \
  python3 /opt/fiber/rpc-proxy.py &
  echo "[fiber] Serving HTTP RPC proxy on port ${RPC_PUBLIC_PORT} -> 127.0.0.1:${RPC_INTERNAL_PORT}."
elif command -v socat >/dev/null 2>&1; then
  socat "TCP-LISTEN:${RPC_PUBLIC_PORT},fork,reuseaddr" "TCP:127.0.0.1:${RPC_INTERNAL_PORT}" >/dev/null 2>&1 &
  echo "[fiber] Bridging private port ${RPC_PUBLIC_PORT} -> 127.0.0.1:${RPC_INTERNAL_PORT} (fnn RPC)."
else
  echo "[fiber] WARN: no RPC bridge available; the RPC is only reachable inside this container." >&2
fi

cd "$DATA_DIR"
exec fnn -c "$CONFIG_FILE" -d "$DATA_DIR"
