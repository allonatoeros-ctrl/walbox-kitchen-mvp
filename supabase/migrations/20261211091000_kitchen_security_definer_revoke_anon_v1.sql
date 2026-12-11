-- 20261211091000_kitchen_security_definer_revoke_anon_v1.sql
-- LOCAL BUILD ONLY — NOT APPLIED TO REMOTE. Apply = decisione di Eros (db push).
--
-- FASE 0 / C4 — Le funzioni SECURITY DEFINER non pubbliche non sono piu' eseguibili senza sessione.
--
-- PROBLEMA (verificato in produzione il 2026-12-10, sola lettura): 21 funzioni SECURITY DEFINER in `public`
-- eseguibili dal ruolo `anon` (richiesta REST senza nessuna sessione). Le RPC di pagamento controllano gia'
-- staff/service_role al loro interno, quindi il rischio effettivo e' basso: e' igiene (difesa in profondita').
-- Alcune avevano anche il grant a PUBLIC (=X), che `anon` eredita: va tolto anche quello.
--
-- RUOLI, IN BREVE:
--   * anon          = nessuna sessione (nessun utente, nemmeno anonimo);
--   * authenticated = qualunque sessione, COMPRESI i clienti anonimi (signInAnonymously) e lo staff;
--   * service_role  = funzioni `api/` lato server.
--   Il cliente crea l'ordine sempre DOPO signInAnonymously (ruolo authenticated): togliere `anon` non lo tocca.
--
-- COSA FA:
--   A. REVOKE da PUBLIC e anon (authenticated e service_role invariati) su 17 RPC: creazione ordine, annulli,
--      pagamenti, rimborsi, webhook SumUp, analytics promo, promo pass.
--   B. REVOKE da PUBLIC, anon e authenticated sulle 2 funzioni TRIGGER (*_dispatch): un trigger scatta anche
--      senza privilegio EXECUTE del chiamante (il privilegio serve solo a CREATE TRIGGER).
--
-- RESTANO APERTE AD anon (scelta voluta):
--   * is_staff_for_venue(text): usata nelle policy con ruolo PUBLIC di `kitchen_promo_passes`; senza EXECUTE una
--     SELECT anon andrebbe in errore invece di restituire 0 righe. Ritorna solo true/false sul chiamante.
--   * kitchen_natale_stock_left(): pezzi rimasti dei panettoni, letti dalla pagina pubblica Natale.
--
-- NON TOCCA: corpo delle funzioni, SumUp, checkout, promo Vigilia/Cotechino, RLS, dati.
--
-- ROLLBACK: rieseguire gli stessi statement con GRANT EXECUTE ... TO anon (e TO PUBLIC dove c'era).

-- A. RPC: via PUBLIC e anon, restano authenticated + service_role
REVOKE EXECUTE ON FUNCTION public.kitchen_customer_create_order(text, text, text, jsonb) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.kitchen_customer_create_order(text, text, text, jsonb, text) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.kitchen_order_cancel(text, text) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.kitchen_order_cancel_with_payment_attempt(text, text) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.kitchen_payment_attempt_claim_checkout(uuid) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.kitchen_payment_attempt_close_unpaid(uuid, text) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.kitchen_payment_attempt_set_provider_ref(uuid, text) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.kitchen_payment_fail(uuid, text, jsonb) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.kitchen_payment_record_cash(text, numeric) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.kitchen_payment_record_counter(text, text) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.kitchen_payment_refund(text, text) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.kitchen_payment_refund_claim_provider_call(uuid) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.kitchen_payment_refund_confirm(uuid, text, jsonb) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.kitchen_payment_refund_fail(uuid, text, jsonb) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.kitchen_payment_webhook_ingest(text, text, boolean, jsonb) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.kitchen_promo_analytics_record(uuid, text, integer, jsonb) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.kitchen_promo_pass_issue(text, text) FROM PUBLIC, anon;

-- B. Funzioni trigger: nessun ruolo client deve poterle chiamare come RPC
REVOKE EXECUTE ON FUNCTION public.kitchen_natale_telegram_notify_dispatch() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.kitchen_orders_ready_push_dispatch() FROM PUBLIC, anon, authenticated;
