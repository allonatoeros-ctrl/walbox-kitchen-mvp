#!/usr/bin/env bash
# Scenari runtime S4a (RPC di pagamento server-only, ruoli reali) su un DB Postgres LOCALE gia' migrato con TUTTE le migration
# (tests/db/apply-migrations.sh). Tutto in BEGIN ... ROLLBACK: nessuna traccia nel DB.
# Uso: PGHOST=/percorso/socket PGPORT=54329 tests/db/s4a/run-s4a-sql.sh [nome_db]
# Mai remoto: stesse guardie di apply-migrations.sh.
set -uo pipefail
DB="${1:-walbox_s4a}"
: "${PGHOST:=/tmp}" ; : "${PGPORT:=54329}" ; : "${PGUSER:=postgres}"
case "$PGHOST" in /*|127.0.0.1|localhost) ;; *) echo "rifiuto: PGHOST non locale ($PGHOST)" >&2; exit 2;; esac
[ -z "${PGHOSTADDR:-}${PGSERVICE:-}${PGSERVICEFILE:-}" ] || { echo "rifiuto: PGHOSTADDR/PGSERVICE impostati" >&2; exit 2; }
case "$DB" in ''|*[!A-Za-z0-9_]*) echo "rifiuto: nome DB non semplice ($DB)" >&2; exit 2;; esac
export PGHOST PGPORT PGUSER
HERE="$(cd "$(dirname "$0")" && pwd)"
KP="$HERE/../kitchen-payments"
q() { PGOPTIONS="-c client_min_messages=notice" psql -qX "$@"; }
q -v ON_ERROR_STOP=1 -d "$DB" -f "$KP/00_fc_test_base.sql" >/dev/null || exit 1
out=$( { echo 'BEGIN;'; cat "$HERE/s4a_v1.sql"; echo 'ROLLBACK;'; } | q -v ON_ERROR_STOP=1 -d "$DB" 2>&1 ); rc=$?
echo "$out" | grep -E 'PASS|ERROR|ERRORE|psql' | sed -E 's/^psql:[^ ]+ //'
[ $rc -eq 0 ] && echo "OK s4a_v1.sql" || { echo "FAIL s4a_v1.sql"; exit 1; }
