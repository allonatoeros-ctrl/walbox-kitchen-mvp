-- 20261211090000_kitchen_orders_staff_update_columns_v1.sql
-- LOCAL BUILD ONLY — NOT APPLIED TO REMOTE. Apply = decisione di Eros (db push).
--
-- FASE 0 / C2 — Lo staff non puo' piu' riscrivere totale, sconto e campi di pagamento di un ordine.
--
-- PROBLEMA (verificato in produzione il 2026-12-10, sola lettura):
--   * policy `staff_update_venue_orders` (UPDATE, authenticated, is_staff_for_venue) senza limite di colonne;
--   * GRANT UPDATE e INSERT a livello di tabella su `kitchen_orders` per `anon` e `authenticated` su TUTTE le
--     colonne (total, discount_amount, payment_status, payment_method, paid_at, customer_id, venue_id, ...).
--   Risultato: una sessione staff (o una sessione staff rubata) poteva cambiare il totale o segnare "pagato" un
--   ordine con un semplice PATCH REST, fuori da ogni RPC di pagamento.
--
-- COSA FA:
--   1. toglie INSERT, UPDATE, DELETE, TRUNCATE di tabella a PUBLIC, anon, authenticated (nessuna policy INSERT esiste: gli ordini
--      nascono solo dalle RPC SECURITY DEFINER `kitchen_customer_create_order` / `kitchen_natale_create_order`);
--   2. ridà a `authenticated` UPDATE solo sulle 3 colonne che l'app staff scrive davvero
--      (src/hooks/useKitchenOrders.js -> supabaseUpdateOrder): status, ready_at, staff_note.
--      DELETE non ha policy (gia' negato) e TRUNCATE non e' esposto dalle API: tolti per igiene.
--   La RLS `staff_update_venue_orders` resta com'e': chi non e' staff continua a non aggiornare nulla.
--
-- COSA NON CAMBIA:
--   * RPC SECURITY DEFINER (creazione ordine, pagamenti, SumUp, rimborsi, annulli, promo Vigilia, Natale):
--     girano come proprietario della funzione, non sono toccate dai grant di colonna;
--   * funzioni `api/` con service_role: service_role mantiene tutti i suoi privilegi;
--   * trigger BEFORE (updated_at, ready_event_id, lifecycle guard, natale guard): un trigger che modifica NEW
--     non richiede privilegi di colonna;
--   * SELECT (cliente e staff), Realtime, DELETE (nessuna policy, gia' negato).
--
-- VERIFICATO PRIMA DI SCRIVERE: nessuna funzione SECURITY INVOKER del DB scrive su `kitchen_orders`.
--
-- ROLLBACK (solo se l'app staff smette di salvare lo stato ordine):
--   REVOKE UPDATE (status, ready_at, staff_note) ON public.kitchen_orders FROM authenticated;
--   GRANT INSERT, UPDATE, DELETE, TRUNCATE ON public.kitchen_orders TO anon, authenticated;

REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.kitchen_orders FROM PUBLIC;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.kitchen_orders FROM anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.kitchen_orders FROM authenticated;

GRANT UPDATE (status, ready_at, staff_note) ON TABLE public.kitchen_orders TO authenticated;
