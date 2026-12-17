#!/usr/bin/env bash
# Connects both local Fiber nodes to the public testnet relay "bottle" and
# opens one 500 CKB public channel each (idempotent-ish: skips if a channel exists).
set -euo pipefail

CLI="$HOME/.fiber/fnn-cli"
RELAY_PUBKEY="02b6d4e3ab86a2ca2fad6fae0ecb2e1e559e0b911939872a90abdda6d20302be71"
RELAY_ADDR="/dns4/bottle.fiber.channel/tcp/8119/p2p/QmXen3eUHhywmutEzydCsW4hXBoeVmdET2FJvMX69XJ1Eo"

open_for() {
  local name="$1" rpc="$2"
  echo "=== $name ($rpc) ==="
  "$CLI" --url "$rpc" peer connect_peer --pubkey "$RELAY_PUBKEY" --address "$RELAY_ADDR" --save true || true
  local count
  count="$("$CLI" --url "$rpc" channel list_channels -o json 2>/dev/null | grep -c '"channel_id"' || true)"
  if [ "${count:-0}" -eq 0 ]; then
    "$CLI" --url "$rpc" channel open_channel \
      --pubkey "$RELAY_PUBKEY" \
      --funding-amount 50000000000 \
      --public true || true
  else
    echo "channel already exists ($count)"
  fi
  "$CLI" --url "$rpc" channel list_channels -o json || true
}

open_for "Node A" "http://127.0.0.1:8227"
open_for "Node B" "http://127.0.0.1:8237"
