-- S8 rollback (migration 20261210120000_kitchen_menu_price_promo_vigilia_v1): fasi eseguite dal runner su un DB
-- clone usa e getta (il file di rollback ha BEGIN/COMMIT propri, quindi NON gira dentro un ROLLBACK esterno).
-- Uso: psql -v phase=pre|post -f questo_file   (pre: prima del rollback; post: dopo il rollback)
\set ON_ERROR_STOP 1
UPDATE public.kitchen_service_state SET is_open = true WHERE venue_id = 'walrus-main';

CREATE OR REPLACE FUNCTION fc_test.vg_ord(p_uid uuid, p_items jsonb) RETURNS public.kitchen_orders LANGUAGE plpgsql AS $$
DECLARE o public.kitchen_orders;
BEGIN
  PERFORM fc_test.as_user(p_uid);
  o := public.kitchen_customer_create_order_v2('walrus-main', 'Rollback', NULL, p_items, 'takeaway', 'counter', gen_random_uuid());
  RETURN o;
END $$;

SELECT :'phase' = 'pre' AS is_pre \gset
\if :is_pre
DO $$
DECLARE u uuid := fc_test.new_user(); o public.kitchen_orders;
BEGIN
  -- promo attiva adesso (committata nel clone): un ordine a 6 che deve sopravvivere al rollback
  UPDATE public.kitchen_menu_price_promos SET starts_at = now() - interval '1 hour', ends_at = now() + interval '1 hour';
  o := fc_test.vg_ord(u, '[{"item_id":"item-067","quantity":2}]'::jsonb);
  ASSERT o.total = 12, 'S8 pre: ordine a 6 (2 x 6 = 12)';
  ASSERT (SELECT count(*) FROM pg_proc WHERE proname = 'kitchen_menu_effective_price') = 1, 'S8 pre: funzione presente';
  RAISE NOTICE 'EVID S8 pre: ordine % creato a 12 con promo attiva', o.id;
END $$;
\else
DO $$
DECLARE u uuid := fc_test.new_user(); o public.kitchen_orders; old_order public.kitchen_orders;
BEGIN
  ASSERT to_regclass('public.kitchen_menu_price_promos') IS NULL, 'S8 post: tabella promo non esiste';
  ASSERT (SELECT count(*) FROM pg_proc WHERE proname = 'kitchen_menu_effective_price') = 0, 'S8 post: funzione non esiste';
  ASSERT (SELECT count(*) FROM pg_proc WHERE proname LIKE 'kitchen_customer_create_order%' AND prosrc LIKE '%kitchen_menu_effective_price%') = 0,
    'S8 post: nessuna RPC ordine cita la funzione';
  ASSERT (SELECT count(*) FROM pg_proc WHERE proname LIKE 'kitchen_customer_create_order%' AND prosrc LIKE '%price_changed%') = 0,
    'S8 post: nessuna RPC ordine ha il guard';
  SELECT * INTO old_order FROM public.kitchen_orders WHERE nickname = 'Rollback' AND total = 12;
  ASSERT FOUND AND old_order.total = 12, 'S8 post: ordine pre-rollback a 6 intatto (12)';
  ASSERT (SELECT price FROM public.kitchen_order_items WHERE order_id = old_order.id AND item_id = 'item-067') = 6, 'S8 post: riga pre-rollback ancora a 6';
  o := fc_test.vg_ord(u, '[{"item_id":"item-067","quantity":2},{"item_id":"item-009","quantity":1}]'::jsonb);
  ASSERT o.total = 29.9, 'S8 post: nuovo ordine a 8 (totale 29.9)';
  ASSERT (SELECT price FROM public.kitchen_order_items WHERE order_id = o.id AND item_id = 'item-067') = 8, 'S8 post: riga a 8';
  RAISE NOTICE 'PASS S8 post: tabella/funzione assenti, ordine vecchio intatto (12), nuovo ordine a 8 (29.9)';
END $$;
\endif
