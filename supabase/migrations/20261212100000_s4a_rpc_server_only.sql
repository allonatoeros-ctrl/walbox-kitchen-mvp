-- 20261212100000_s4a_rpc_server_only.sql
-- LOCAL BUILD ONLY — NOT APPLIED TO REMOTE. Apply = decisione di Eros (db push).
--
-- S4a — Le RPC di pagamento usate SOLO dal server (api/ con service_role) non sono piu' eseguibili dai client.
--
-- PROBLEMA (produzione 2026-12-12, sola lettura): delle 14 RPC kitchen_payment_* / kitchen_reconciliation_*,
-- 13 sono eseguibili dal ruolo `authenticated`. `authenticated` NON vuol dire staff: comprende anche i clienti
-- anonimi (signInAnonymously, ~1.050 utenti). Le funzioni hanno controlli interni, ma per quelle che nessun
-- client chiama mai il permesso EXECUTE va tolto del tutto (difesa in profondita').
--
-- COME SONO STATE SCELTE (prova file:riga nel report S4a): ognuna e' chiamata solo con `supabaseAdmin`
-- (service_role) in api/; nessuna chiamata da src/, supabase/functions/, scripts/ con chiave client; i soli
-- chiamanti SQL sono funzioni SECURITY DEFINER (girano come proprietario, il REVOKE non le tocca); nessun
-- trigger, cron, vista o policy le usa. Ogni funzione ha una sola firma (nessun overload).
--
-- COSA FA, per ogni firma: REVOKE EXECUTE da PUBLIC, anon, authenticated; GRANT EXECUTE esplicito a service_role.
--   A. 6 funzioni oggi eseguibili da authenticated (cambiano davvero).
--   B. 4 funzioni gia' riservate a service_role dalle migration precedenti: ripetute per idempotenza
--      (no-op se il catalogo e' gia' cosi').
--
-- NOTA refund_fail: il corpo ha un ramo staff (is_staff_for_venue) che nessun client usa: dopo S4a resta irraggiungibile.
--
-- NON RESTRINGE (chiamate col JWT del cliente o dello staff): kitchen_payment_attempt_start,
-- kitchen_payment_record_counter, kitchen_payment_refund, kitchen_payment_attempt_close_unpaid,
-- kitchen_reconciliation_resolve, kitchen_order_cancel_with_payment_attempt, is_staff_for_venue, ecc.
-- kitchen_payment_fail: in api/ solo service_role, ma il corpo ha un ramo staff voluto ("annullo di un attempt
-- bloccato al banco") e il test K6 P8-2f (tests/db/kitchen-payments/p8_k6_chiusura_manager.sql:171) lo chiama come
-- staff: non dimostrata server-only, decisione aperta.
-- kitchen_payment_record_cash e kitchen_order_cancel: nessun chiamante client trovato, ma lasciate invariate
-- (decisione aperta, fuori da S4a).
--
-- NON TOCCA: corpi delle funzioni, tabelle, RLS, dati, SumUp, checkout.
--
-- ROLLBACK: ai-ops/current/S4A_rollback.sql (GRANT EXECUTE ... TO authenticated sulle 6 funzioni del blocco A).

-- A. Da authenticated a solo service_role
REVOKE EXECUTE ON FUNCTION public.kitchen_payment_webhook_ingest(text, text, boolean, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.kitchen_payment_webhook_ingest(text, text, boolean, jsonb) TO service_role;

REVOKE EXECUTE ON FUNCTION public.kitchen_payment_attempt_claim_checkout(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.kitchen_payment_attempt_claim_checkout(uuid) TO service_role;

REVOKE EXECUTE ON FUNCTION public.kitchen_payment_attempt_set_provider_ref(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.kitchen_payment_attempt_set_provider_ref(uuid, text) TO service_role;

REVOKE EXECUTE ON FUNCTION public.kitchen_payment_refund_claim_provider_call(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.kitchen_payment_refund_claim_provider_call(uuid) TO service_role;

REVOKE EXECUTE ON FUNCTION public.kitchen_payment_refund_confirm(uuid, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.kitchen_payment_refund_confirm(uuid, text, jsonb) TO service_role;

REVOKE EXECUTE ON FUNCTION public.kitchen_payment_refund_fail(uuid, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.kitchen_payment_refund_fail(uuid, text, jsonb) TO service_role;

-- B. Gia' solo service_role: ripetute per idempotenza
REVOKE EXECUTE ON FUNCTION public.kitchen_payment_confirm(uuid, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.kitchen_payment_confirm(uuid, text, jsonb) TO service_role;

REVOKE EXECUTE ON FUNCTION public.kitchen_order_mark_payment_abandoned(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.kitchen_order_mark_payment_abandoned(text) TO service_role;

REVOKE EXECUTE ON FUNCTION public.kitchen_order_log_online_abandon_stuck(text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.kitchen_order_log_online_abandon_stuck(text, text) TO service_role;

REVOKE EXECUTE ON FUNCTION public.kitchen_order_switch_to_counter_system(text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.kitchen_order_switch_to_counter_system(text, uuid) TO service_role;
