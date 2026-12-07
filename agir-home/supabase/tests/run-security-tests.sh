#!/usr/bin/env bash
# Builds a throwaway LOCAL PostgreSQL database from the production baseline + R1 migrations and runs the
# security tests at the database boundary. Never touches Supabase.
#   usage: supabase/tests/run-security-tests.sh            (needs a local PostgreSQL 15+ and psql)
#   env:   PGDB (default agir_security_test), PSQL (default "psql"), PGUSER etc. as usual
set -euo pipefail
cd "$(dirname "$0")/.."
DB=${PGDB:-agir_security_test}
PSQL=${PSQL:-psql}
dropdb --if-exists "$DB" >/dev/null 2>&1 || true
createdb "$DB"
run() { "$PSQL" -X -q -v ON_ERROR_STOP=1 -d "$DB" -f "$1" >/dev/null; }
run baseline/00_supabase_stubs.sql
run baseline/01_production_2026-12-07.sql
for m in migrations/20261208100000_r1_security_foundation.sql migrations/20261208100100_r1_security_enforcement.sql; do run "$m"; done
"$PSQL" -X -v ON_ERROR_STOP=1 -d "$DB" -f tests/security.sql
