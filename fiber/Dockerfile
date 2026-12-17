# DropLink Fiber testnet node (fnn v0.10.1) container.
# fnn's JSON-RPC stays on loopback (18227) because fnn refuses unauthenticated
# non-loopback binds; rpc-proxy.py serves /health and the secret-path JSON-RPC
# endpoint on $PORT (used by Render private networking or Railway's public
# HTTPS domain). P2P listens on 8228 (outbound connections to the relay).
FROM debian:bookworm-slim

ARG FNN_VERSION=0.10.1
ARG CKB_CLI_VERSION=1.12.0

RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates curl openssl libssl3 socat python3 \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /opt/fiber

RUN set -eux; \
  curl -fsSL -o /tmp/fnn.tar.gz "https://github.com/nervosnetwork/fiber/releases/download/v${FNN_VERSION}/fnn_v${FNN_VERSION}-x86_64-linux-portable.tar.gz"; \
  mkdir -p /tmp/fnn; \
  tar -xzf /tmp/fnn.tar.gz -C /tmp/fnn; \
  FNN_BIN="$(find /tmp/fnn -type f -name fnn | head -1)"; \
  FNN_CLI_BIN="$(find /tmp/fnn -type f -name fnn-cli | head -1)"; \
  TESTNET_CFG="$(find /tmp/fnn -type f -path '*testnet/config.yml' | head -1)"; \
  test -n "$FNN_BIN"; test -n "$FNN_CLI_BIN"; test -n "$TESTNET_CFG"; \
  cp "$FNN_BIN" /usr/local/bin/fnn; \
  cp "$FNN_CLI_BIN" /usr/local/bin/fnn-cli; \
  cp "$TESTNET_CFG" /opt/fiber/testnet-config.yml; \
  chmod +x /usr/local/bin/fnn /usr/local/bin/fnn-cli; \
  rm -rf /tmp/fnn /tmp/fnn.tar.gz; \
  curl -fsSL -o /tmp/ckb-cli.tar.gz "https://github.com/nervosnetwork/ckb-cli/releases/download/v${CKB_CLI_VERSION}/ckb-cli_v${CKB_CLI_VERSION}_x86_64-unknown-linux-gnu.tar.gz"; \
  mkdir -p /tmp/ckbcli; \
  tar -xzf /tmp/ckb-cli.tar.gz -C /tmp/ckbcli; \
  CKB_CLI_BIN="$(find /tmp/ckbcli -type f -name ckb-cli | head -1)"; \
  test -n "$CKB_CLI_BIN"; \
  cp "$CKB_CLI_BIN" /usr/local/bin/ckb-cli; \
  chmod +x /usr/local/bin/ckb-cli; \
  rm -rf /tmp/ckbcli /tmp/ckb-cli.tar.gz; \
  fnn --version; fnn-cli --version; ckb-cli --version | head -1

COPY entrypoint.sh /usr/local/bin/fiber-entrypoint.sh
COPY rpc-proxy.py /opt/fiber/rpc-proxy.py
RUN chmod +x /usr/local/bin/fiber-entrypoint.sh

ENV FNN_VERSION=${FNN_VERSION}
EXPOSE 8227 8228

ENTRYPOINT ["/usr/local/bin/fiber-entrypoint.sh"]
