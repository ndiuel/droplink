#!/usr/bin/env python3
"""Tiny authenticated HTTP bridge for the loopback-only fnn JSON-RPC server.

The Fiber node keeps its RPC bound to 127.0.0.1 (fnn refuses unauthenticated
non-loopback binds). Hosts such as Railway expose a single public HTTP port via
$PORT. This proxy listens on $PORT and:

  * answers GET /health with 200 (host health checks / keep-alive warmers);
  * forwards POST /<FIBER_AUTH_TOKEN> to the local main fnn RPC root;
  * when FIBER_DEMO_AUTH_TOKEN is set, forwards POST /demo-<token> to the
    optional demo-wallet fnn RPC (FIBER_DEMO_RPC_URL on 127.0.0.1);
  * returns 404 for every other path so the RPCs are not publicly discoverable.

If FIBER_AUTH_TOKEN is unset (e.g. Render private networking), POST / is
forwarded instead. Only the JSON-RPC body is proxied; no secrets are logged.
"""

from __future__ import annotations

import hmac
import os
import sys
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

LISTEN_PORT = int(os.environ.get("PORT", "8227"))
UPSTREAM = os.environ.get("FIBER_RPC_INTERNAL_URL", "http://127.0.0.1:18227/")
TOKEN = os.environ.get("FIBER_AUTH_TOKEN", "").strip()
AUTH_PATH = f"/{TOKEN}" if TOKEN else "/"
DEMO_TOKEN = os.environ.get("FIBER_DEMO_AUTH_TOKEN", "").strip()
DEMO_AUTH_PATH = f"/demo-{DEMO_TOKEN}" if DEMO_TOKEN else ""
DEMO_UPSTREAM = os.environ.get("FIBER_DEMO_RPC_URL", "http://127.0.0.1:18237/")
MAX_BODY_BYTES = 2_000_000


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server_version = "DropLinkFiberBridge"

    def log_message(self, fmt, *args):  # noqa: A003 - stdlib API
        # Suppress routine access logs: the request line would contain the
        # secret path token. Startup/error diagnostics are handled explicitly.
        return

    def _send(self, status: int, body: bytes = b"", content_type: str = "text/plain; charset=utf-8") -> None:
        self.close_connection = True
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("Connection", "close")
        self.end_headers()
        if body:
            self.wfile.write(body)

    def do_GET(self):  # noqa: N802 - stdlib API
        path = self.path.split("?", 1)[0]
        if path in ("/health", "/healthz"):
            self._send(200, b"ok\n")
        else:
            self._send(404, b"not found\n")

    def do_HEAD(self):  # noqa: N802 - stdlib API
        path = self.path.split("?", 1)[0]
        self.close_connection = True
        self.send_response(200 if path in ("/health", "/healthz") else 404)
        self.send_header("Content-Length", "0")
        self.send_header("Connection", "close")
        self.end_headers()

    def do_POST(self):  # noqa: N802 - stdlib API
        path = self.path.split("?", 1)[0]
        upstream = None
        if hmac.compare_digest(path, AUTH_PATH):
            upstream = UPSTREAM
        elif DEMO_AUTH_PATH and hmac.compare_digest(path, DEMO_AUTH_PATH):
            upstream = DEMO_UPSTREAM
        if upstream is None:
            self._send(404, b"not found\n")
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            length = 0
        if length <= 0 or length > MAX_BODY_BYTES:
            self._send(413, b"invalid body size\n")
            return
        body = self.rfile.read(length)
        req = urllib.request.Request(
            upstream,
            data=body,
            method="POST",
            headers={"Content-Type": "application/json"},
        )
        # Ignore any HTTP(S)_PROXY environment variables; always talk to the
        # local loopback Fiber RPC directly.
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        try:
            with opener.open(req, timeout=60) as resp:
                data = resp.read()
                ctype = resp.headers.get("Content-Type", "application/json")
                self._send(resp.status, data, ctype)
        except urllib.error.HTTPError as exc:
            data = exc.read()
            ctype = exc.headers.get("Content-Type", "application/json") if exc.headers else "application/json"
            self._send(exc.code, data, ctype)
        except Exception:  # noqa: BLE001 - return JSON-RPC error rather than HTML
            self._send(
                502,
                b'{"jsonrpc":"2.0","id":null,"error":{"code":-32000,"message":"Fiber RPC bridge unavailable"}}',
                "application/json",
            )


def main() -> None:
    server = ThreadingHTTPServer(("0.0.0.0", LISTEN_PORT), Handler)
    auth_label = "secret path" if TOKEN else "open root (private network)"
    demo_label = " + demo secret path" if DEMO_TOKEN else ""
    sys.stderr.write(
        f"[rpc-proxy] listening on 0.0.0.0:{LISTEN_PORT} -> {UPSTREAM} ({auth_label}{demo_label})\n"
    )
    sys.stderr.flush()
    server.serve_forever()


if __name__ == "__main__":
    main()
