#!/usr/bin/env bash
# Entrypoint for the DropLink Fiber testnet node container.
#
# Persistent state lives in DATA_DIR (/data or a mounted volume):
#   ckb/key         node private key (encrypted by fnn on first start)
#   fiber/          node identity, channel store and backups
#   address.txt     testnet funding addresses derived at key creation
#   config.yml      generated from the bundled testnet template on each boot
#
# Optional demo wallet node (FIBER_ENABLE_DEMO_NODE=true):
#   demo/           second fnn node used by the "Try it live" flow
#                   (creates claimant invoices / pays funding invoices on testnet)
#   Both nodes keep RPC on loopback; rpc-proxy.py exposes /health plus one
#   secret RPC path per node on $PORT.
set -euo pipefail

DATA_DIR="${DATA_DIR:-/data}"
CONFIG_TEMPLATE="${FIBER_CONFIG_TEMPLATE:-/opt/fiber/testnet-config.yml}"
CONFIG_FILE="$DATA_DIR/config.yml"
RPC_PUBLIC_PORT="${PORT:-8227}"
RPC_INTERNAL_PORT="${FIBER_RPC_INTERNAL_PORT:-18227}"
P2P_PORT="${FIBER_P2P_PORT:-8228}"
RPC_URL="http://127.0.0.1:${RPC_INTERNAL_PORT}"
RELAY_PUBKEY="${FIBER_RELAY_PUBKEY:-02b6d4e3ab86a2ca2fad6fae0ecb2e1e559e0b911939872a90abdda6d20302be71}"
RELAY_ADDRESS="${FIBER_RELAY_ADDRESS:-/dns4/bottle.fiber.channel/tcp/8119/p2p/QmXen3eUHhywmutEzydCsW4hXBoeVmdET2FJvMX69XJ1Eo}"

DEMO_ENABLED="${FIBER_ENABLE_DEMO_NODE:-false}"
DEMO_DATA_DIR="${FIBER_DEMO_DATA_DIR:-$DATA_DIR/demo}"
DEMO_CONFIG_FILE="$DEMO_DATA_DIR/config.yml"
DEMO_RPC_INTERNAL_PORT="${FIBER_DEMO_RPC_INTERNAL_PORT:-18237}"
DEMO_P2P_PORT="${FIBER_DEMO_P2P_PORT:-8229}"
DEMO_RPC_URL="http://127.0.0.1:${DEMO_RPC_INTERNAL_PORT}"
DEMO_PW="${FIBER_DEMO_SECRET_KEY_PASSWORD:-${FIBER_SECRET_KEY_PASSWORD:-}}"

if [ -z "${FIBER_SECRET_KEY_PASSWORD:-}" ]; then
  echo "[fiber] ERROR: FIBER_SECRET_KEY_PASSWORD is required (it encrypts $DATA_DIR/ckb/key)." >&2
  exit 1
fi

# Derive the public testnet funding addresses while the key is still plaintext
# (after the first start fnn encrypts ckb/key, so we cache the addresses).
derive_addresses() {
  local dir="$1" label="$2" tmp_json="$3" tmp_err="$4"
  if [ ! -s "$dir/ckb/key" ]; then
    openssl rand -hex 32 | tr -d '\n' > "$dir/ckb/key"
    chmod 600 "$dir/ckb/key"
    echo "[$label] Generated a new node key at $dir/ckb/key (will be encrypted by fnn on this start)."
  fi
  if [ ! -s "$dir/address.txt" ] && command -v ckb-cli >/dev/null 2>&1; then
    if ckb-cli util key-info --privkey-path "$dir/ckb/key" --output-format json > "$tmp_json" 2>"$tmp_err"; then
      grep -o '"testnet": "ckt1[^"]*"' "$tmp_json" | sed 's/.*"\(ckt1[^"]*\)"/\1/' | head -2 > "$dir/address.txt" || true
    else
      echo "[$label] WARN: ckb-cli could not inspect the key: $(tail -1 "$tmp_err" || true)" >&2
    fi
    rm -f "$tmp_json" "$tmp_err"
  fi
  if [ -s "$dir/address.txt" ]; then
    local new_addr old_addr
    new_addr="$(sed -n '1p' "$dir/address.txt")"
    old_addr="$(sed -n '2p' "$dir/address.txt")"
    echo "[$label] ====================================================================="
    echo "[$label] Fiber node testnet funding address: ${new_addr:-unknown}"
    if [ -n "${old_addr:-}" ]; then
      echo "[$label] Legacy format (also accepted):    ${old_addr}"
    fi
    echo "[$label] Fund with testnet CKB at https://faucet.nervos.org (>= 505 CKB; 1000+ recommended)."
    echo "[$label] Once funded, this container automatically opens a 500 CKB channel to the public relay."
    echo "[$label] ====================================================================="
  else
    echo "[$label] WARN: Could not derive the node address automatically. Check the logs above." >&2
  fi
}

write_config() {
  local dst="$1" rpc_port="$2" p2p_port="$3"
  cp "$CONFIG_TEMPLATE" "$dst"
  sed -i "s|listening_addr: \"127.0.0.1:8227\"|listening_addr: \"127.0.0.1:${rpc_port}\"|" "$dst"
  sed -i "s|/ip4/0.0.0.0/tcp/8228|/ip4/0.0.0.0/tcp/${p2p_port}|" "$dst"
}

mkdir -p "$DATA_DIR/ckb" "$DATA_DIR/fiber"
write_config "$CONFIG_FILE" "$RPC_INTERNAL_PORT" "$P2P_PORT"
derive_addresses "$DATA_DIR" "fiber" /tmp/keyinfo.json /tmp/keyinfo.err

if [ "$DEMO_ENABLED" = "true" ]; then
  mkdir -p "$DEMO_DATA_DIR/ckb" "$DEMO_DATA_DIR/fiber"
  write_config "$DEMO_CONFIG_FILE" "$DEMO_RPC_INTERNAL_PORT" "$DEMO_P2P_PORT"
  derive_addresses "$DEMO_DATA_DIR" "fiber-demo" /tmp/keyinfo-demo.json /tmp/keyinfo-demo.err
fi

# Background helper: connect to the public relay and open one 500 CKB public channel once funded.
open_channel_when_funded() {
  local rpc="$1" label="$2" attempt=0
  sleep 20
  while true; do
    attempt=$((attempt + 1))
    if curl -fsS -m 8 -X POST -H 'Content-Type: application/json' \
        -d '{"jsonrpc":"2.0","id":1,"method":"list_channels","params":[{}]}' "$rpc" 2>/dev/null | grep -q '"channel_id"'; then
      echo "[$label] A channel already exists; nothing to do."
      return 0
    fi
    curl -sS -m 8 -X POST -H 'Content-Type: application/json' \
      -d "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"connect_peer\",\"params\":[{\"pubkey\":\"${RELAY_PUBKEY}\",\"address\":\"${RELAY_ADDRESS}\",\"save\":true}]}" \
      "$rpc" >/dev/null 2>&1 || true
    sleep 2
    OUT="$(curl -sS -m 15 -X POST -H 'Content-Type: application/json' \
      -d "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"open_channel\",\"params\":[{\"pubkey\":\"${RELAY_PUBKEY}\",\"funding_amount\":\"0xba43b7400\",\"public\":true}]}" \
      "$rpc" 2>&1 || true)"
    SNIPPET="$(printf '%s' "$OUT" | tr -d '\n' | cut -c1-240)"
    echo "[$label] attempt ${attempt}: ${SNIPPET}"
    if printf '%s' "$OUT" | grep -q 'temporary_channel_id'; then
      echo "[$label] Channel opening requested (500 CKB to the public relay). Waiting for the funding transaction to appear on-chain..."
      sleep 45
      continue
    fi
    sleep 60
  done
}

if [ "${FIBER_AUTO_OPEN_CHANNEL:-true}" = "true" ]; then
  open_channel_when_funded "$RPC_URL" "auto-channel" &
fi

# Keep outbound traffic flowing so free/serverless hosts (e.g. Railway Free,
# which sleeps services after ~5-10 min without outbound traffic) keep the
# Fiber nodes awake and connected. Harmless on always-on hosts.
if [ -n "${FIBER_KEEPALIVE_URL:-}" ]; then
  (
    while true; do
      sleep 45
      curl -fsS -m 10 -o /dev/null "$FIBER_KEEPALIVE_URL" 2>/dev/null || true
    done
  ) &
  echo "[fiber] Outbound keep-alive enabled (${FIBER_KEEPALIVE_URL} every 45s)."
fi

# Public HTTP entrypoint: authenticated RPC proxy on $PORT (main + optional demo node paths).
if [ -f /opt/fiber/rpc-proxy.py ] && command -v python3 >/dev/null 2>&1; then
  PORT="$RPC_PUBLIC_PORT" \
  FIBER_AUTH_TOKEN="${FIBER_AUTH_TOKEN:-}" \
  FIBER_DEMO_AUTH_TOKEN="${FIBER_DEMO_AUTH_TOKEN:-}" \
  FIBER_RPC_INTERNAL_URL="http://127.0.0.1:${RPC_INTERNAL_PORT}/" \
  FIBER_DEMO_RPC_URL="http://127.0.0.1:${DEMO_RPC_INTERNAL_PORT}/" \
  python3 /opt/fiber/rpc-proxy.py &
  echo "[fiber] Serving HTTP RPC proxy on port ${RPC_PUBLIC_PORT} -> 127.0.0.1:${RPC_INTERNAL_PORT}."
elif command -v socat >/dev/null 2>&1; then
  socat "TCP-LISTEN:${RPC_PUBLIC_PORT},fork,reuseaddr" "TCP:127.0.0.1:${RPC_INTERNAL_PORT}" >/dev/null 2>&1 &
  echo "[fiber] Bridging private port ${RPC_PUBLIC_PORT} -> 127.0.0.1:${RPC_INTERNAL_PORT} (fnn RPC)."
else
  echo "[fiber] WARN: no RPC bridge available; the RPC is only reachable inside this container." >&2
fi

if [ "$DEMO_ENABLED" = "true" ]; then
  (
    cd "$DEMO_DATA_DIR"
    FIBER_SECRET_KEY_PASSWORD="$DEMO_PW" exec fnn -c "$DEMO_CONFIG_FILE" -d "$DEMO_DATA_DIR"
  ) &
  echo "[fiber-demo] Demo wallet node starting (RPC 127.0.0.1:${DEMO_RPC_INTERNAL_PORT}, P2P ${DEMO_P2P_PORT})."
  if [ "${FIBER_AUTO_OPEN_CHANNEL:-true}" = "true" ]; then
    open_channel_when_funded "$DEMO_RPC_URL" "auto-channel-demo" &
  fi
fi

cd "$DATA_DIR"
exec fnn -c "$CONFIG_FILE" -d "$DATA_DIR"
