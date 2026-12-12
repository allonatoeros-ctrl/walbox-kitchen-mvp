# S4a — RPC di pagamento solo server — pacchetto di rilascio

## ORA
- **Stato:** pronta in LOCALE, non rilasciata. Gate di Eros: push/PR, `db push`, merge.
- **Dove:** worktree `../walbox-s4a-rpc-server-only`, branch `fix/s4a-rpc-server-only` sopra `origin/main` d4cfb00.
- **Cosa cambia:** solo permessi EXECUTE. Nessun corpo di funzione, nessuna tabella, nessun file `src/` o `api/`.
- **Migration:** `supabase/migrations/20261212100000_s4a_rpc_server_only.sql` (idempotente).
- **Rollback:** `ai-ops/current/S4A_rollback.sql` (provato in locale: ripristina esattamente i grant di prima).
- **Report:** `ai-ops/reports/2026-12-12_S4a-rpc-server-only.md` nel repo principale (cartella non versionata).

## Funzioni
`authenticated` comprende i clienti anonimi (signInAnonymously): non vuol dire staff.

**Ristrette (EXECUTE solo a service_role).** Ognuna chiamata solo con `supabaseAdmin` in `api/`; nessuna chiamata da
`src/`, Edge Functions, `scripts/` con chiave client; i chiamanti SQL sono tutti SECURITY DEFINER; nessun trigger/cron/vista/policy.
| Funzione (firma) | Prima | Chiamanti |
|---|---|---|
| kitchen_payment_webhook_ingest(text,text,boolean,jsonb) | authenticated | api/kitchen-sumup-webhook.js:144 |
| kitchen_payment_attempt_claim_checkout(uuid) | authenticated | api/kitchen-sumup-create-checkout.js:148 |
| kitchen_payment_attempt_set_provider_ref(uuid,text) | authenticated | create-checkout:254,303; reconcile:143; staff-reconcile:137; close-for-counter:182; cancel-with-payment-check:180; _lib/sumupCloseAttempt:33; _lib/sumupReconcileSweep:170 |
| kitchen_payment_refund_claim_provider_call(uuid) | authenticated | api/kitchen-sumup-refund.js:103 |
| kitchen_payment_refund_confirm(uuid,text,jsonb) | authenticated | api/kitchen-sumup-refund.js:87,157 |
| kitchen_payment_refund_fail(uuid,text,jsonb) | authenticated | api/kitchen-sumup-refund.js:132,178 (il corpo ha un ramo staff mai usato dai client: diventa irraggiungibile) |
| kitchen_payment_confirm(uuid,text,jsonb) | gia' solo service_role | _lib/sumupPaymentResolution:92 (SQL: cancel_with_payment_attempt, close_unpaid, refund_confirm, SECURITY DEFINER) |
| kitchen_order_mark_payment_abandoned(text) | gia' solo service_role | _lib/onlineAbandonSweep:99 |
| kitchen_order_log_online_abandon_stuck(text,text) | gia' solo service_role | _lib/onlineAbandonSweep:124 |
| kitchen_order_switch_to_counter_system(text,uuid) | gia' solo service_role | api/kitchen-customer-switch-to-counter.js:150 |

**NON ristrette (motivo).**
- `kitchen_payment_attempt_start` — cliente, src/hooks/useOrderPaymentFlow.js:80.
- `kitchen_payment_record_counter` — staff, src/hooks/useKitchenOrders.js:936.
- `kitchen_reconciliation_resolve` — staff, src/hooks/useKitchenPayments.js:244.
- `kitchen_payment_refund` — staff via `supabaseAsStaff`, api/kitchen-sumup-refund.js:58.
- `kitchen_payment_attempt_close_unpaid` — staff via `supabaseAsStaff`, api/kitchen-staff-sumup-close-for-counter.js:238.
- `kitchen_order_cancel_with_payment_attempt` — staff via `supabaseAsStaff`, api/kitchen-cancel-with-payment-check.js:236.
- `kitchen_payment_fail` — in `api/` solo `supabaseAdmin` (create-checkout:102, _lib/sumupPaymentResolution:66,113), ma il
  corpo ha un ramo staff voluto (annullo di un attempt bloccato al banco) e il test K6 P8-2f
  (tests/db/kitchen-payments/p8_k6_chiusura_manager.sql:171) lo chiama come staff: con il REVOKE fallisce con
  `permission denied` (verificato in locale). **Decisione aperta**: se lo staff non deve mai chiamarla, restringerla e
  aggiornare P8-2f in un passo successivo.
- `kitchen_payment_record_cash`, `kitchen_order_cancel` — nessun chiamante client trovato, ma fuori dalla lista S4a:
  **decisione aperta** (restringerle e' un passo a parte).

Delle 14 RPC `kitchen_payment_*`/`kitchen_reconciliation_*`: prima 13 eseguibili da authenticated, dopo 7
(attempt_close_unpaid, attempt_start, fail, record_cash, record_counter, refund, reconciliation_resolve).

## Precheck (sola lettura, prima del `db push`)
```sql
-- 1) ledger: pendente solo 20261212100000 (oppure `npx supabase migration list --linked`)
select max(version) from supabase_migrations.schema_migrations;
-- 2) tutte le firme delle funzioni coinvolte, con i permessi. Atteso: UNA riga per nome (nessun overload extra)
--    e la colonna PRIMA della tabella sopra (6 con authenticated=t, 4 con authenticated=f; anon=f ovunque; service_role=t).
select p.oid::regprocedure as firma,
       has_function_privilege('anon', p.oid, 'EXECUTE')          as anon,
       has_function_privilege('authenticated', p.oid, 'EXECUTE') as authenticated,
       has_function_privilege('service_role', p.oid, 'EXECUTE')  as service_role
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and p.proname in (
  'kitchen_payment_webhook_ingest','kitchen_payment_attempt_claim_checkout','kitchen_payment_attempt_set_provider_ref',
  'kitchen_payment_refund_claim_provider_call','kitchen_payment_refund_confirm','kitchen_payment_refund_fail',
  'kitchen_payment_confirm','kitchen_order_mark_payment_abandoned',
  'kitchen_order_log_online_abandon_stuck','kitchen_order_switch_to_counter_system')
order by 1;
-- 3) inventario delle 14: atteso PRIMA 13 righe con authenticated (tutte tranne kitchen_payment_confirm)
select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and p.prosecdef
  and (p.proname like 'kitchen\_payment\_%' or p.proname like 'kitchen\_reconciliation\_%')
  and has_function_privilege('authenticated', p.oid, 'EXECUTE') order by 1;
```
Se la query 2 mostra un overload in piu' o una delle 4 "gia' solo service_role" con authenticated=t: FERMARSI e
aggiornare migration e rollback prima di procedere.

## Sequenza di rilascio (ogni passo = gate di Eros)
1. Push del branch + PR (non unire). Attendere CI verde.
2. Finestra a **locale chiuso** (mai durante il servizio). Precheck sopra.
3. `npx supabase db push --linked` dal worktree S4a.
4. Postcheck (sotto).
5. Prove dal vivo (sotto). 6. Se tutto ok: merge della PR.

## Postcheck (sola lettura)
Rieseguire le query 2 e 3 del precheck. Atteso:
- query 2: 10 righe, `anon=f`, `authenticated=f`, `service_role=t` su tutte;
- query 3: 7 righe = kitchen_payment_attempt_close_unpaid, kitchen_payment_attempt_start, kitchen_payment_fail,
  kitchen_payment_record_cash,
  kitchen_payment_record_counter, kitchen_payment_refund, kitchen_reconciliation_resolve;
- ledger: max(version) = 20261212100000.

## Prove dal vivo dopo il rilascio (con lo staff, controllando i log Vercel: nessun `permission denied`)
1. **Checkout online**: ordine dall'app con pagamento SumUp → la pagina di pagamento si apre (create-checkout:
   claim_checkout + set_provider_ref) → pagamento → l'ordine diventa pagato (webhook: webhook_ingest + confirm).
2. **Webhook**: nei log di `api/kitchen-sumup-webhook` nessun errore di ingest.
3. **Pagamento fallito / retry**: carta rifiutata o pagamento annullato → l'ordine resta da pagare, nuovo tentativo OK.
4. **Rimborso** da `/kitchen` Pagamenti (staff) → rimborso registrato (refund_claim_provider_call + refund_confirm/fail).
5. **Pagamento al banco**: "PASSA AL BANCO" dello staff (close_unpaid) + incasso; "paga al banco" del cliente
   (switch_to_counter_system) + incasso staff (record_counter).
6. **Sweep**: dopo 5-6 minuti un ordine online non pagato passa ad abbandonato (cron → api/kitchen-online-abandon-sweep);
   riconciliazione SumUp (`api/kitchen-sumup-reconcile-sweep`) senza errori nei log.

## Rollback
- File: `ai-ops/current/S4A_rollback.sql` (GRANT EXECUTE ... TO authenticated sulle 6 funzioni che lo avevano).
- Quando: un qualunque `permission denied for function kitchen_payment_*` nei log Vercel o in console.
- Come: preferibile nuova migration + `db push`; in emergenza SQL Editor e poi registrare la migration.
- Dopo: rieseguire le query 2 e 3: atteso lo stato PRIMA.
