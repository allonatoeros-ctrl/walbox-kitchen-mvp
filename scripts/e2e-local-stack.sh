#!/usr/bin/env bash
# Stack Supabase LOCALE riutilizzabile per la suite E2E standard (tests/e2e/).
# Cartella di lavoro stabile FUORI dal repo ($HOME/.walbox-e2e-local), project_id dedicato, nessun `link`.
# supabase/config.toml del repo NON viene modificato: si patcha solo la copia di lavoro.
# Uso: scripts/e2e-local-stack.sh start|stop|reset|env|status
#   start  avvia lo stack (idempotente: se gia' attivo non fa nulla oltre a risincronizzare migrations/config)
#   stop   ferma lo stack e cancella i volumi del progetto locale (immagini Docker intatte)
#   reset  risincronizza le migrations dal repo e ricrea il DB locale (stato noto)
#   env    stampa le export di VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY locali:  eval "$(scripts/e2e-local-stack.sh env)"
#   status stato dello stack (exit 0 se attivo, 1 se fermo)
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
WORK="${E2E_LOCAL_WORKDIR:-$HOME/.walbox-e2e-local}"
PROJECT_ID="walbox-e2e-local"
SB_VERSION="3.6.0"
EXCLUDE="studio,imgproxy,vector,logflare,mailpit,edge-runtime"
SB=(npx --yes "supabase@${SB_VERSION}")

sync_workdir() {
  mkdir -p "$WORK/supabase/migrations"
  rsync -a --delete "$ROOT/supabase/migrations/" "$WORK/supabase/migrations/"
  sed -e 's/^enable_anonymous_sign_ins = false/enable_anonymous_sign_ins = true/' \
      -e '/^\[db.seed\]/,/^\[/ s/^enabled = true/enabled = false/' \
      -e "s/^project_id = .*/project_id = \"${PROJECT_ID}\"/" \
      "$ROOT/supabase/config.toml" > "$WORK/supabase/config.toml"
  grep -q '^enable_anonymous_sign_ins = true' "$WORK/supabase/config.toml" || { echo "patch anon FALLITO" >&2; exit 2; }
  grep -q "^project_id = \"${PROJECT_ID}\"" "$WORK/supabase/config.toml" || { echo "patch project_id FALLITO" >&2; exit 2; }
}

is_running() { (cd "$WORK" 2>/dev/null && "${SB[@]}" status >/dev/null 2>&1); }

cmd="${1:-}"
case "$cmd" in
  start)
    sync_workdir
    if is_running; then echo "stack gia' attivo (per applicare migrations nuove: reset)" >&2
    else (cd "$WORK" && "${SB[@]}" start -x "$EXCLUDE"); fi
    ;;
  stop)
    [ -d "$WORK/supabase" ] || { echo "nessuno stack da fermare" >&2; exit 0; }
    (cd "$WORK" && "${SB[@]}" stop --no-backup) || true
    ;;
  reset)
    sync_workdir
    is_running || (cd "$WORK" && "${SB[@]}" start -x "$EXCLUDE")
    (cd "$WORK" && "${SB[@]}" db reset)
    ;;
  env)
    [ -d "$WORK/supabase" ] || { echo "stack non inizializzato: lancia start" >&2; exit 1; }
    out="$(cd "$WORK" && "${SB[@]}" status -o env 2>/dev/null)" || { echo "stack non attivo: lancia start" >&2; exit 1; }
    api="$(printf '%s\n' "$out" | sed -n 's/^API_URL="\{0,1\}\([^"]*\)"\{0,1\}$/\1/p')"
    anon="$(printf '%s\n' "$out" | sed -n 's/^ANON_KEY="\{0,1\}\([^"]*\)"\{0,1\}$/\1/p')"
    [ -n "$api" ] && [ -n "$anon" ] || { echo "API_URL/ANON_KEY non trovati" >&2; exit 1; }
    case "$api" in http://127.0.0.1:*|http://localhost:*) ;; *) echo "URL non locale: $api" >&2; exit 1;; esac
    echo "export VITE_SUPABASE_URL=$api"
    echo "export VITE_SUPABASE_ANON_KEY=$anon"
    ;;
  status)
    if is_running; then echo "attivo ($WORK)"; else echo "fermo"; exit 1; fi
    ;;
  *) echo "uso: $0 start|stop|reset|env|status" >&2; exit 64;;
esac
