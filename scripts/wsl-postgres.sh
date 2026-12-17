#!/usr/bin/env bash
# Starts a user-owned PostgreSQL 14 cluster for DropLink inside WSL on port 5433.
# Usage: bash scripts/wsl-postgres.sh
set -euo pipefail

PGBIN=/usr/lib/postgresql/14/bin
PGDATA="${DROPLINK_PGDATA:-$HOME/droplink-pg}"
PGPORT="${DROPLINK_PGPORT:-5433}"
PGUSER="${DROPLINK_PGUSER:-droplink}"
PGDB="${DROPLINK_PGDB:-droplink}"

if [ ! -f "$PGDATA/PG_VERSION" ]; then
  "$PGBIN/initdb" -D "$PGDATA" -U "$PGUSER" --auth=trust --encoding=UTF8 --locale=C.UTF-8 >/tmp/droplink-initdb.log 2>&1 || {
    tail -20 /tmp/droplink-initdb.log
    exit 1
  }
fi

if ! "$PGBIN/pg_ctl" -D "$PGDATA" status >/dev/null 2>&1; then
  "$PGBIN/pg_ctl" -D "$PGDATA" -l "$PGDATA/server.log" -o "-p $PGPORT -k /tmp -h 127.0.0.1" start
fi

for i in 1 2 3 4 5 6 7 8 9 10; do
  if "$PGBIN/pg_isready" -h 127.0.0.1 -p "$PGPORT" >/dev/null 2>&1; then break; fi
  sleep 0.5
done

"$PGBIN/pg_isready" -h 127.0.0.1 -p "$PGPORT"

if ! "$PGBIN/psql" -h 127.0.0.1 -p "$PGPORT" -U "$PGUSER" -d postgres -tAc "SELECT 1 FROM pg_database WHERE datname='$PGDB'" | grep -q 1; then
  "$PGBIN/createdb" -h 127.0.0.1 -p "$PGPORT" -U "$PGUSER" "$PGDB"
fi

"$PGBIN/psql" -h 127.0.0.1 -p "$PGPORT" -U "$PGUSER" -d "$PGDB" -tAc "select current_database() || ' / ' || current_user;"
