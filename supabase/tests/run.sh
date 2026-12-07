#!/usr/bin/env bash
# Applies every migration to a throwaway database and runs the SQL tests.
# Usage: PGHOST=... PGUSER=... PGPASSWORD=... ./supabase/tests/run.sh
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
db="fwos_test_$$"
psql -v ON_ERROR_STOP=1 -q -d postgres -c "create database $db"
trap 'psql -q -d postgres -c "drop database if exists $db" >/dev/null' EXIT
export PGDATABASE="$db"
psql -v ON_ERROR_STOP=1 -q -f "$here/00_stub.sql"
for m in "$here"/../migrations/*.sql; do echo "applying $(basename "$m")"; psql -v ON_ERROR_STOP=1 -q -f "$m"; done
# every test runs, and one that fails fails the run (before, only a failure of the last test did)
failed=0
for t in "$here"/[1-9]*.test.sql; do
  echo "running $(basename "$t")"
  if psql -v ON_ERROR_STOP=1 -q -t -A -o /dev/null -f "$t"; then echo "  passed"; else echo "  FAILED"; failed=$((failed + 1)); fi
done
if [ "$failed" -gt 0 ]; then echo "$failed SQL test file(s) failed"; exit 1; fi
