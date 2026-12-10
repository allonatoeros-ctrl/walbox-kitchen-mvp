#!/usr/bin/env bash
# Scenari runtime della migration 20261210120000_kitchen_menu_price_promo_vigilia_v1 (prezzo promo Box Cotechino) su un DB
# Postgres LOCALE gia' migrato con TUTTE le migration (tests/db/apply-migrations.sh).
#  - S0-S7: vigilia_promo_v1.sql in BEGIN ... ROLLBACK (nessuna traccia nel DB).
#  - S8 rollback: crea due DB usa e getta: <db>_pre (tutte le migration TRANNE la nuova = riferimento) e <db>_rb (clone di <db>);
#    sul clone applica il file di rollback e confronta le funzioni con il riferimento (prosrc, definizione completa, ACL).
# Uso: PGHOST=/percorso/socket PGPORT=54329 tests/db/vigilia-promo/run-vigilia-promo-sql.sh [nome_db]
# Mai remoto: stesse guardie di run-kitchen-payments-sql.sh.
set -uo pipefail
DB="${1:-walbox_vigilia_test}"
: "${PGHOST:=/tmp}" ; : "${PGPORT:=54329}" ; : "${PGUSER:=postgres}"
case "$PGHOST" in /*|127.0.0.1|localhost) ;; *) echo "rifiuto: PGHOST non locale ($PGHOST)" >&2; exit 2;; esac
[ -z "${PGHOSTADDR:-}${PGSERVICE:-}${PGSERVICEFILE:-}" ] || { echo "rifiuto: PGHOSTADDR/PGSERVICE impostati" >&2; exit 2; }
case "$DB" in ''|*[!A-Za-z0-9_]*) echo "rifiuto: nome DB non semplice ($DB)" >&2; exit 2;; esac
export PGHOST PGPORT PGUSER
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../../.." && pwd)"
KP="$HERE/../kitchen-payments"
NEW="20261210120000_kitchen_menu_price_promo_vigilia_v1"
fail=0
q() { PGOPTIONS="-c client_min_messages=warning" psql -qX "$@"; }

q -v ON_ERROR_STOP=1 -d "$DB" -f "$KP/00_fc_test_base.sql" >/dev/null || exit 1
q -v ON_ERROR_STOP=1 -d "$DB" -f "$KP/00_kp_helpers.sql" >/dev/null || exit 1

# --- S0-S7 ---
out=$( { echo 'BEGIN;'; cat "$HERE/vigilia_promo_v1.sql"; echo 'ROLLBACK;'; } | psql -qX -v ON_ERROR_STOP=1 -d "$DB" 2>&1 ); rc=$?
echo "$out" | grep -E '^(NOTICE|psql|ERROR|DETAIL|CONTEXT)|PASS|EVID' | sed -E 's/^psql:[^ ]+ //'
[ $rc -eq 0 ] && echo "OK vigilia_promo_v1.sql (S0-S7)" || { echo "FAIL vigilia_promo_v1.sql"; fail=1; }

# --- S8 rollback ---
PRE="${DB}_pre"; RB="${DB}_rb"
q -d postgres -c "DROP DATABASE IF EXISTS $PRE WITH (FORCE)" -c "DROP DATABASE IF EXISTS $RB WITH (FORCE)" >/dev/null
q -d postgres -c "CREATE DATABASE $PRE" >/dev/null && q -v ON_ERROR_STOP=1 -d "$PRE" -f "$ROOT/tests/db/supabase-shim.sql" >/dev/null 2>&1 || { echo "FAIL S8 setup $PRE"; exit 1; }
for f in "$ROOT"/supabase/migrations/*.sql; do
  case "$f" in *"$NEW"*) continue;; esac
  sed -E 's/^\s*CREATE EXTENSION IF NOT EXISTS (pg_net|pg_cron)[^;]*;//I' "$f" \
    | q -v ON_ERROR_STOP=1 -d "$PRE" --single-transaction -f - >/dev/null 2>/dev/null || { echo "FAIL S8 setup $PRE: $(basename "$f")"; exit 1; }
done
q -d postgres -c "CREATE DATABASE $RB TEMPLATE $DB" >/dev/null 2>&1 || { echo "FAIL S8 setup $RB (clone: nessuna connessione aperta su $DB?)"; exit 1; }
psql -qX -v ON_ERROR_STOP=1 -v phase=pre  -d "$RB" -f "$HERE/vigilia_promo_rollback_v1.sql" 2>&1 | grep -E 'EVID|PASS|ERROR' | sed -E 's/^psql:[^ ]+ //'
[ "${PIPESTATUS[0]}" -eq 0 ] || { echo "FAIL S8 pre"; fail=1; }
q -v ON_ERROR_STOP=1 -d "$RB" -f "$ROOT/supabase/rollback/${NEW}_rollback.sql" >/dev/null 2>&1 || { echo "FAIL S8 rollback file non applicato"; fail=1; }
psql -qX -v ON_ERROR_STOP=1 -v phase=post -d "$RB" -f "$HERE/vigilia_promo_rollback_v1.sql" 2>&1 | grep -E 'EVID|PASS|ERROR' | sed -E 's/^psql:[^ ]+ //'
[ "${PIPESTATUS[0]}" -eq 0 ] || { echo "FAIL S8 post"; fail=1; }
# confronto funzioni con il riferimento (migration senza la nuova): sorgente, definizione completa, ACL
CMP="SELECT p.oid::regprocedure::text || ' src=' || md5(p.prosrc) || ' def=' || md5(pg_get_functiondef(p.oid)) || ' acl=' || coalesce(p.proacl::text, '-')
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public' AND p.proname LIKE 'kitchen_customer_create_order%' ORDER BY 1"
a=$(q -At -d "$PRE" -c "$CMP"); b=$(q -At -d "$RB" -c "$CMP")
if [ -n "$a" ] && [ "$a" = "$b" ]; then echo "PASS S8 confronto: $(echo "$a" | wc -l | tr -d ' ') funzioni create_order* identiche al riferimento senza la migration (sorgente, definizione, ACL)";
else echo "FAIL S8 confronto funzioni"; diff <(echo "$a") <(echo "$b") | head; fail=1; fi
q -d postgres -c "DROP DATABASE IF EXISTS $PRE WITH (FORCE)" -c "DROP DATABASE IF EXISTS $RB WITH (FORCE)" >/dev/null

[ $fail -eq 0 ] && echo "OK vigilia-promo (S0-S8)" || echo "FAIL vigilia-promo"
exit $fail
