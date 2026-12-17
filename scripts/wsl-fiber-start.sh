#!/usr/bin/env bash
# Starts both local Fiber testnet nodes in the background (idempotent).
# Node A (DropLink):           ~/.fiber           RPC http://127.0.0.1:8227
# Node B (test creator/claim): ~/fiber-claimant   RPC http://127.0.0.1:8237
set -euo pipefail

start_node() {
  local dir="$1" rpc="$2" name="$3"
  if curl -s -m 3 -X POST -H 'Content-Type: application/json' \
      -d '{"id":1,"jsonrpc":"2.0","method":"node_info","params":[]}' \
      "$rpc" | grep -q '"result"'; then
    echo "$name already running at $rpc"
    return 0
  fi
  (
    set -a
    # shellcheck disable=SC1091
    . "$dir/node.env"
    set +a
    cd "$dir"
    RUST_LOG=info setsid nohup ./fnn -c config.yml -d . >> "$dir/node.log" 2>&1 < /dev/null &
  )
  for _ in $(seq 1 30); do
    sleep 1
    if curl -s -m 3 -X POST -H 'Content-Type: application/json' \
        -d '{"id":1,"jsonrpc":"2.0","method":"node_info","params":[]}' \
        "$rpc" | grep -q '"result"'; then
      echo "$name started at $rpc"
      return 0
    fi
  done
  echo "$name FAILED to start; last log lines:" >&2
  tail -n 30 "$dir/node.log" >&2
  return 1
}

start_node "$HOME/.fiber" "http://127.0.0.1:8227" "Node A"
start_node "$HOME/fiber-claimant" "http://127.0.0.1:8237" "Node B"
