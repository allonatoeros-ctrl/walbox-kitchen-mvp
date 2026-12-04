#!/usr/bin/env bash
# Scenari runtime della migration 20261204120000_kitchen_natale_scorte_guard_v1 (guardia scorte panettoni) su un DB Postgres LOCALE già migrato
# (tests/db/apply-migrations.sh). Carica gli helper fc_test/kp_test di tests/db/kitchen-payments (non duplicati),
# poi esegue natale_scorte_guard_v1.sql in BEGIN ... ROLLBACK (nessuna traccia nel DB).
# Uso: PGHOST=/tmp PGPORT=54329 tests/db/natale-pacco/run-natale-scorte-guard-sql.sh [nome_db]
# Mai remoto: stesse guardie di run-kitchen-payments-sql.sh.
set -uo pipefail
DB="${1:-walbox_natale_test}"
: "${PGHOST:=/tmp}" ; : "${PGPORT:=54329}" ; : "${PGUSER:=postgres}"
case "$PGHOST" in /*|127.0.0.1|localhost) ;; *) echo "rifiuto: PGHOST non locale ($PGHOST)" >&2; exit 2;; esac
[ -z "${PGHOSTADDR:-}${PGSERVICE:-}${PGSERVICEFILE:-}" ] || { echo "rifiuto: PGHOSTADDR/PGSERVICE impostati" >&2; exit 2; }
case "$DB" in ''|*[!A-Za-z0-9_]*) echo "rifiuto: nome DB non semplice ($DB)" >&2; exit 2;; esac
export PGHOST PGPORT PGUSER
HERE="$(cd "$(dirname "$0")" && pwd)"
KP="$HERE/../kitchen-payments"
PGOPTIONS="-c client_min_messages=warning" psql -qX -v ON_ERROR_STOP=1 -d "$DB" -f "$KP/00_fc_test_base.sql" >/dev/null || exit 1
PGOPTIONS="-c client_min_messages=warning" psql -qX -v ON_ERROR_STOP=1 -d "$DB" -f "$KP/00_kp_helpers.sql" >/dev/null || exit 1
out=$( { echo 'BEGIN;'; cat "$HERE/natale_scorte_guard_v1.sql"; echo 'ROLLBACK;'; } | psql -qX -v ON_ERROR_STOP=1 -d "$DB" 2>&1 ); rc=$?
echo "$out" | grep -E '^(NOTICE|psql|ERROR|DETAIL|CONTEXT)|PASS|EVID' | sed -E 's/^psql:[^ ]+ //'
[ $rc -eq 0 ] && echo "OK natale_scorte_guard_v1.sql" || echo "FAIL natale_scorte_guard_v1.sql"
exit $rc
