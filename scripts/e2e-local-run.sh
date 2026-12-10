#!/usr/bin/env bash
# Orchestratore E2E locale: `npm run test:e2e:local [-- <argomenti playwright>]`.
# 1) avvia lo stack Supabase locale (idempotente) 2) lo riporta a stato noto (db reset con le migration
# del repo; nessun seed extra: menu e stato servizio arrivano dalle migration; se una spec avra' bisogno
# di dati, vanno inventati e SOLO locali) 3) verifica l'isolamento dalla produzione 4) lancia playwright.
# Lo stack resta attivo a fine run (per fermarlo: scripts/e2e-local-stack.sh stop).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
PROD_REF="pcrqfdzipotprqtuemso"

scripts/e2e-local-stack.sh start
scripts/e2e-local-stack.sh reset
eval "$(scripts/e2e-local-stack.sh env)"

# Isolamento: URL locale, nessun riferimento alla produzione nelle env del processo.
case "${VITE_SUPABASE_URL:-}" in
  http://127.0.0.1:*|http://localhost:*) ;;
  *) echo "E2E_ISOLAMENTO_FALLITO: VITE_SUPABASE_URL non locale (${VITE_SUPABASE_URL:-vuota})" >&2; exit 3;;
esac
if env | grep -q "$PROD_REF"; then
  echo "E2E_ISOLAMENTO_FALLITO: riferimento alla produzione ($PROD_REF) nelle variabili d'ambiente" >&2
  exit 3
fi
echo "Isolamento OK: Supabase = ${VITE_SUPABASE_URL}"

exec npx playwright test "$@"
