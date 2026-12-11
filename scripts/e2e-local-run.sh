#!/usr/bin/env bash
# Orchestratore E2E locale: `npm run test:e2e:local [-- <argomenti playwright per la suite standard>]`.
# Fasi (ognuna col proprio controllo di isolamento dalla produzione; un fallimento NON nasconde le altre):
#   1. suite standard (bypass auth, playwright.config.js) su stack locale riportato a stato noto (db reset)
#   2. reset -> utenti di test locali (scripts/e2e-local-users.mjs) -> F-SEC-2 SENZA bypass (playwright.fsec2.config.js),
#      con le due sessioni storageState: 0 skip richiesti
#   3. gate notifiche (playwright.notif.config.js, VAPID finta)
# Exit finale != 0 se una qualsiasi fase fallisce (o se lo stack non parte). Gli argomenti vanno SOLO alla fase 1.
# Lo stack resta attivo a fine run (per fermarlo: scripts/e2e-local-stack.sh stop).
# Nessuna cancellazione di file: le sessioni di test stanno in una cartella `mktemp -d` fuori dal repo (valide solo
# sullo stack locale, che il prossimo reset invalida).
set -uo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
GUARD=(node scripts/e2e-local-guard.mjs)

rc_std=skip; rc_sec=skip; rc_notif=skip

# Isolamento: URL locale (parsing, non glob) + nessun riferimento alla produzione nelle env del processo.
isolation_ok() {
  "${GUARD[@]}" url "${VITE_SUPABASE_URL:-}" && "${GUARD[@]}" env \
    && echo "Isolamento OK ($1): Supabase = ${VITE_SUPABASE_URL}" \
    || { echo "E2E_ISOLAMENTO_FALLITO ($1)" >&2; return 3; }
}

load_env() {
  unset VITE_SUPABASE_URL VITE_SUPABASE_ANON_KEY VITE_E2E_BYPASS_STAFF_AUTH FSEC2_STORAGE_STATE FSEC2_NONSTAFF_STORAGE_STATE
  eval "$(scripts/e2e-local-stack.sh env)" || return $?
}

# reset + env + isolamento: 0 se la fase puo' partire.
prepare() {
  scripts/e2e-local-stack.sh reset || { echo "BLOCKED ($1): reset dello stack fallito" >&2; return 4; }
  load_env || { echo "BLOCKED ($1): env dello stack non disponibili" >&2; return 4; }
  isolation_ok "$1"
}

if ! scripts/e2e-local-stack.sh start; then
  echo "BLOCKED: stack Supabase locale non avviabile (OrbStack/Docker acceso? immagini presenti?)" >&2
  exit 4
fi

echo "=== FASE 1/3: suite standard ==="
if prepare "standard"; then
  npx playwright test "$@"; rc_std=$?
else
  rc_std=$?
fi

echo "=== FASE 2/3: F-SEC-2 (guard staff reale, senza bypass) ==="
if prepare "fsec2"; then
  AUTH_DIR="$(mktemp -d "${TMPDIR:-/tmp}/walbox-e2e-auth.XXXXXX")"
  if users_out="$(node scripts/e2e-local-users.mjs "$AUTH_DIR")"; then
    export FSEC2_STORAGE_STATE="$(printf '%s\n' "$users_out" | sed -n 's/^FSEC2_STORAGE_STATE=//p')"
    export FSEC2_NONSTAFF_STORAGE_STATE="$(printf '%s\n' "$users_out" | sed -n 's/^FSEC2_NONSTAFF_STORAGE_STATE=//p')"
    echo "storageState: $FSEC2_STORAGE_STATE | $FSEC2_NONSTAFF_STORAGE_STATE"
    PLAYWRIGHT_JSON_OUTPUT_NAME="$AUTH_DIR/fsec2-report.json" \
      npx playwright test -c playwright.fsec2.config.js --reporter=list,json; rc_sec=$?
    # 0 skip: i test che dipendono dalle sessioni non devono essere saltati.
    skipped="$(node -e 'try{const s=require(process.argv[1]).stats;console.log(s.skipped)}catch{console.log("?")}' "$AUTH_DIR/fsec2-report.json")"
    if [ "$rc_sec" -eq 0 ] && [ "$skipped" != "0" ]; then
      echo "F-SEC-2: $skipped test saltati (attesi 0): fase considerata FALLITA" >&2
      rc_sec=5
    fi
  else
    echo "BLOCKED (fsec2): creazione utenti locali fallita" >&2
    rc_sec=4
  fi
  unset FSEC2_STORAGE_STATE FSEC2_NONSTAFF_STORAGE_STATE
else
  rc_sec=$?
fi

echo "=== FASE 3/3: gate notifiche ==="
if load_env && isolation_ok "notif"; then
  npx playwright test -c playwright.notif.config.js; rc_notif=$?
else
  rc_notif=$?
fi

echo "=== RIEPILOGO E2E locale: standard=$rc_std fsec2=$rc_sec notif=$rc_notif (0 = ok) ==="
if [ "$rc_std" = 0 ] && [ "$rc_sec" = 0 ] && [ "$rc_notif" = 0 ]; then exit 0; fi
exit 1
