#!/usr/bin/env bash
# Generates node keys + configs for two local Fiber testnet nodes in WSL.
# Node A (DropLink):          ~/.fiber            RPC 8227 / P2P 8228
# Node B (test creator/claim): ~/fiber-claimant   RPC 8237 / P2P 8238
set -euo pipefail

CKB_CLI="$HOME/.local/bin/ckb-cli"
FNN_SRC="$HOME/.fiber"

new_key() {
  local dir="$1"
  mkdir -p "$dir/ckb"
  if [ ! -s "$dir/ckb/key" ]; then
    openssl rand -hex 32 | tr -d '\n' > "$dir/ckb/key"
    chmod 600 "$dir/ckb/key"
  fi
  if [ ! -s "$dir/node.env" ]; then
    local pw
    pw="$(openssl rand -base64 24 | tr -d '\n/=+')"
    printf "FIBER_SECRET_KEY_PASSWORD='%s'\n" "$pw" > "$dir/node.env"
    chmod 600 "$dir/node.env"
  fi
}

# Node A: binaries + testnet config already installed by the official installer
new_key "$FNN_SRC"

# Node B: separate dir + separate key + shifted ports
mkdir -p "$HOME/fiber-claimant/ckb"
cp "$FNN_SRC/fnn" "$FNN_SRC/fnn-cli" "$HOME/fiber-claimant/"
cp "$FNN_SRC/config/testnet/config.yml" "$HOME/fiber-claimant/config.yml"
sed -i 's|/ip4/0.0.0.0/tcp/8228|/ip4/0.0.0.0/tcp/8238|' "$HOME/fiber-claimant/config.yml"
sed -i 's|127.0.0.1:8227|127.0.0.1:8237|' "$HOME/fiber-claimant/config.yml"
new_key "$HOME/fiber-claimant"

for pair in "A:$FNN_SRC" "B:$HOME/fiber-claimant"; do
  label="${pair%%:*}"
  dir="${pair#*:}"
  info="$("$CKB_CLI" util key-info --privkey-path "$dir/ckb/key" --output-format json 2>/dev/null | sed -n '/^{/,$p')"
  testnet="$(printf '%s' "$info" | grep -o '"testnet": "ckt1[^"]*"' | head -1 | sed 's/.*"\(ckt1[^"]*\)"/\1/')"
  short="$(printf '%s' "$info" | grep -A3 '"address(deprecated)"' | grep -o '"testnet": "ckt1[^"]*"' | sed 's/.*"\(ckt1[^"]*\)"/\1/')"
  lock_arg="$(printf '%s' "$info" | grep -o '"lock_arg": "0x[^"]*"' | sed 's/.*"\(0x[^"]*\)"/\1/')"
  echo "NODE $label"
  echo "  dir:            $dir"
  echo "  address:        $testnet"
  echo "  faucet address: $short"
  echo "  lock_arg:       $lock_arg"
done
