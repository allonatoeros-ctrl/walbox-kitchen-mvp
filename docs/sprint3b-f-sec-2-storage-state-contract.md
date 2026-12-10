# F-SEC-2 — Storage State Contract (Kitchen staff guard)

Fonte: `ai-ops/reports/kitchen-staff-auth-stable-gate-audit.md` (2026-09-09, VERDICT
READY_TO_STANDARDIZE). Questo doc fissa il contratto operativo per far girare la suite F-SEC-2
(`tests/e2e/f-sec-2-kitchen-guard.spec.js`) in modo deterministico, senza mai mettere credenziali
o sessioni nel repo.

## Utenti di test (solo stack locale)

L'harness gira SOLO contro lo stack Supabase locale (`scripts/e2e-local-stack.sh`), mai contro la
produzione e mai con account reali (**`staff87` non va usato**: nessuna credenziale reale in test).

- Gli utenti li crea `scripts/e2e-local-users.mjs` via admin API GoTrue locale: uno staff (riga in
  `kitchen_staff_members`, `venue_id='walrus-main'`, `role='staff'`) e uno non-staff, email
  `@example.test` inventate, email confermata.
- Password casuali, usate solo per il login e mai salvate. Service role letta da
  `supabase status -o env` dello stack locale, mai stampata né salvata.
- Gli utenti spariscono a ogni `db reset` / `stop` dello stack: vanno ricreati a ogni run (lo fa il comando).

## Due harness separati, non intercambiabili

- `playwright.config.js` (suite principale, `npm run test:e2e`): inietta
  `VITE_E2E_BYPASS_STAFF_AUTH=true` e **esclude** `f-sec-2-kitchen-guard.spec.js` via
  `testIgnore`. Non esegue mai il guard reale — per design, non è il suo scopo.
- `playwright.fsec2.config.js`: **unico harness F-SEC-2**, nessun bypass auth, `testMatch`
  limitato allo stesso spec file. Porta dedicata (5194) per non collidere con un dev server
  già in esecuzione sotto il config principale (5174).

Esecuzione: un solo comando, che lancia suite standard, F-SEC-2 e gate notifiche
(vedi `scripts/e2e-local-run.sh`):

```bash
npm run test:e2e:local
```

Cosa fa, in ordine: avvia lo stack locale -> `db reset` -> suite standard (con bypass) -> `db reset`
-> crea gli utenti locali -> F-SEC-2 **senza bypass**, con `FSEC2_STORAGE_STATE` e
`FSEC2_NONSTAFF_STORAGE_STATE` impostate (0 skip richiesti, altrimenti la fase fallisce) -> gate
notifiche. Prima di ogni fase controlla l'isolamento (URL locale validato con il parser `URL`, nessun
riferimento al ref di produzione nelle env). Le fasi non si nascondono a vicenda; l'exit finale e'
diverso da zero se una qualsiasi fallisce. Gli argomenti dopo `--` vanno solo alla suite standard.

I due config di sicurezza (`playwright.fsec2.config.js`, `playwright.notif.config.js`) rifiutano di
partire senza `VITE_SUPABASE_URL` locale (`E2E_HARNESS_REFUSED`); fsec2 rifiuta anche se
`VITE_E2E_BYPASS_STAFF_AUTH` e' impostata. La guardia condivisa sta in `scripts/e2e-local-guard.mjs`
(test: `node --test tests/unit/e2e-local-guard.test.mjs`).

## Come funziona `FSEC2_STORAGE_STATE` (locale, senza password nel repo)

`FSEC2_STORAGE_STATE` / `FSEC2_NONSTAFF_STORAGE_STATE` sono variabili d'ambiente che puntano a file
JSON di storageState Playwright (sessione Supabase: localStorage per origine `http://127.0.0.1:5194`,
chiave `sb-127-auth-token`), letti da `tests/e2e/f-sec-2-kitchen-guard.spec.js`. Li genera
`scripts/e2e-local-users.mjs` in una cartella `mktemp -d` **fuori dal repo** e ne stampa solo i
percorsi; i file non vanno mai committati. Nessun login manuale e nessuna password digitata.

Per rigenerarli a mano (stack gia' attivo e `reset` fatto):

```bash
eval "$(scripts/e2e-local-stack.sh env)"
node scripts/e2e-local-users.mjs "$(mktemp -d)"   # stampa i due percorsi
```

## Comportamento senza `FSEC2_STORAGE_STATE`

Per design (fail-closed, nessuna auth reale richiesta in sandbox/CI senza credenziali):

- **T1** e **P1** (guard anonimo, nessuna sessione) girano sempre, con o senza
  `FSEC2_STORAGE_STATE` — verificano il fail-closed di base.
- **T2**, **T3**, **T4**, **T7**, **T8** (richiedono una sessione, staff o non-staff) fanno
  `test.skip(!STORAGE_STATE, '<motivo esplicito>')` quando l'env var è assente o vuota: risultato
  Playwright `skipped`, motivo visibile nel report (`list` reporter), mai un falso PASS né un
  errore silenzioso.

Con `npm run test:e2e:local` le variabili sono sempre impostate: gli skip sono trattati come fallimento.

Non serve modificare lo spec per rendere questo comportamento esplicito: il messaggio di skip è
già descrittivo (`storageState staff non fornito (FSEC2_STORAGE_STATE)` /
`storageState non-staff non fornito (FSEC2_STORAGE_STATE)`).

## Regola operativa

Un risultato F-SEC-2 è significativo solo se letto dal config giusto:

- Suite principale verde con T1/P1 **assenti** (esclusi via `testIgnore`) → normale, non è un
  falso positivo.
- Suite F-SEC-2 dedicata: T1/P1 devono essere PASS sempre; i test con sessione sono PASS con
  le variabili storageState valide, `skipped` (motivo esplicito) senza — mai un fallimento silenzioso
  o un PASS senza aver eseguito nulla.
