-- Scenari runtime contatore panettoni (migration 20261203130000_kitchen_natale_scorte_v1).
-- Si esegue con run-natale-scorte-sql.sh (helper fc_test/kp_test gia' caricati). Tutto in BEGIN ... ROLLBACK.
\set ON_ERROR_STOP 1

UPDATE public.kitchen_service_state SET is_open = true WHERE venue_id = 'walrus-natale';
-- Conteggio "un'ora fa": gli ordini del test contano sempre, qualunque sia l'ora in cui gira.
UPDATE public.kitchen_natale_stock SET counted_from = now() - interval '1 hour';

CREATE TEMP TABLE sc_ctx (k text PRIMARY KEY, v text);

CREATE OR REPLACE FUNCTION pg_temp.left_of(p_item text) RETURNS integer LANGUAGE sql AS $$
  SELECT left_count FROM public.kitchen_natale_stock_left() WHERE item_id = p_item $$;

CREATE OR REPLACE FUNCTION pg_temp.ord(p_uid uuid, p_items text, p_req uuid DEFAULT gen_random_uuid()) RETURNS text
LANGUAGE plpgsql AS $$
DECLARE o public.kitchen_orders;
BEGIN
  PERFORM fc_test.as_user(p_uid);
  o := public.kitchen_natale_create_order('Mario', '333 123 4567', p_items::jsonb, p_req);
  RETURN o.id;
EXCEPTION WHEN OTHERS THEN
  RETURN 'ERR ' || SQLERRM;
END $$;

-- S1 pezzi iniziali ---------------------------------------------------------------------------------------------
DO $$ DECLARE n int; s int;
BEGIN
  SELECT count(*), sum(left_count) INTO n, s FROM public.kitchen_natale_stock_left();
  ASSERT n = 7, 'S1 7 prodotti con scorta, trovati ' || n;
  ASSERT s = 48, 'S1 48 pezzi totali, trovati ' || s;
  ASSERT pg_temp.left_of('natale-panettone-tradizionale-1kg') = 12, 'S1 tradizionale 1kg = 12';
  ASSERT pg_temp.left_of('natale-panettone-tre-cioccolati-1kg') = 2, 'S1 tre cioccolati 1kg = 2';
  RAISE NOTICE 'PASS S1 7 prodotti, 48 pezzi';
END $$;

-- S2 D5: tre 1 kg fuori vendita ---------------------------------------------------------------------------------
DO $$ DECLARE u uuid := fc_test.new_user(); r text; i text;
BEGIN
  FOREACH i IN ARRAY ARRAY['natale-panettone-sacher-1kg','natale-panettone-caramello-salato-1kg','natale-panettone-cioccolato-pere-1kg'] LOOP
    r := pg_temp.ord(u, format('[{"item_id":"%s","quantity":1}]', i));
    ASSERT r LIKE 'ERR item_not_orderable%', 'S2 ' || i || ' atteso item_not_orderable, ottenuto ' || r;
    ASSERT NOT EXISTS (SELECT 1 FROM public.kitchen_natale_stock WHERE item_id = i), 'S2 nessuna scorta per ' || i;
  END LOOP;
  RAISE NOTICE 'PASS S2 sacher/caramello/pere 1kg rifiutati';
END $$;

-- S3 esaurito: ultimo pezzo, poi sold_out senza ordine creato ---------------------------------------------------
DO $$ DECLARE u uuid := fc_test.new_user(); u2 uuid := fc_test.new_user(); r text; req uuid := gen_random_uuid();
BEGIN
  r := pg_temp.ord(u, '[{"item_id":"natale-panettone-tre-cioccolati-1kg","quantity":2}]', req);
  ASSERT r NOT LIKE 'ERR%', 'S3 primo ordine ok, ottenuto ' || r;
  INSERT INTO sc_ctx VALUES ('s3_order', r), ('s3_req', req::text), ('s3_user', u::text);
  ASSERT pg_temp.left_of('natale-panettone-tre-cioccolati-1kg') = 0, 'S3 rimasti 0';

  r := pg_temp.ord(u2, '[{"item_id":"natale-panettone-tre-cioccolati-1kg","quantity":1},{"item_id":"natale-prosecco-zardetto","quantity":1}]');
  ASSERT r LIKE 'ERR sold_out%', 'S3 atteso sold_out, ottenuto ' || r;
  ASSERT NOT EXISTS (SELECT 1 FROM public.kitchen_orders WHERE customer_id = u2), 'S3 nessun ordine creato per u2';

  -- retry dello stesso ordine (doppio tap): stesso id, nessun sold_out
  ASSERT pg_temp.ord(u, '[{"item_id":"natale-panettone-tre-cioccolati-1kg","quantity":2}]', req) = (SELECT v FROM sc_ctx WHERE k = 's3_order'),
    'S3 retry restituisce lo stesso ordine';
  RAISE NOTICE 'PASS S3 ultimo pezzo -> sold_out, nessun ordine, retry ok';
END $$;

-- S4 quantita' oltre i rimasti e righe doppie dello stesso prodotto ----------------------------------------------
-- Dalla guardia 20261204120000: un cliente diverso per ordine (un pagamento online alla volta) e max 3 pezzi
-- per prodotto con scorta (le righe doppie oltre i rimasti si provano con 1+1 su 1 rimasto).
DO $$ DECLARE u uuid := fc_test.new_user(); r text;
BEGIN
  r := pg_temp.ord(u, '[{"item_id":"natale-panettone-tre-cioccolati-500","quantity":3}]');
  ASSERT r NOT LIKE 'ERR%', 'S4 3 su 4 ok, ottenuto ' || r;
  r := pg_temp.ord(fc_test.new_user(), '[{"item_id":"natale-panettone-tre-cioccolati-500","quantity":2}]');
  ASSERT r LIKE 'ERR sold_out%', 'S4 2 su 1 rimasto -> sold_out, ottenuto ' || r;
  r := pg_temp.ord(fc_test.new_user(), '[{"item_id":"natale-panettone-tre-cioccolati-500","quantity":1},{"item_id":"natale-panettone-tre-cioccolati-500","quantity":1}]');
  ASSERT r LIKE 'ERR sold_out%', 'S4 righe doppie 1+1 su 1 rimasto -> sold_out, ottenuto ' || r;
  r := pg_temp.ord(fc_test.new_user(), '[{"item_id":"natale-panettone-tradizionale-1kg","quantity":7},{"item_id":"natale-panettone-tradizionale-1kg","quantity":6}]');
  ASSERT r LIKE 'ERR quantity_limit%', 'S4 righe doppie 13 -> quantity_limit, ottenuto ' || r;
  ASSERT pg_temp.left_of('natale-panettone-tre-cioccolati-500') = 1, 'S4 rimasto 1';
  ASSERT pg_temp.left_of('natale-panettone-tradizionale-1kg') = 12, 'S4 tradizionale intatto';
  RAISE NOTICE 'PASS S4 quantita oltre i rimasti e righe doppie';
END $$;

-- S5 abbandonato / annullato / rimborsato liberano il pezzo; ordini prima del conteggio non contano -----------------
DO $$ DECLARE o text := (SELECT v FROM sc_ctx WHERE k = 's3_order');
BEGIN
  UPDATE public.kitchen_orders SET status = 'payment_abandoned' WHERE id = o;
  ASSERT pg_temp.left_of('natale-panettone-tre-cioccolati-1kg') = 2, 'S5 abbandonato libera 2';
  UPDATE public.kitchen_orders SET status = 'cancelled' WHERE id = o;
  ASSERT pg_temp.left_of('natale-panettone-tre-cioccolati-1kg') = 2, 'S5 annullato libera 2';
  UPDATE public.kitchen_orders SET status = 'received', payment_status = 'refunded' WHERE id = o;
  ASSERT pg_temp.left_of('natale-panettone-tre-cioccolati-1kg') = 2, 'S5 rimborsato libera 2';
  UPDATE public.kitchen_orders SET payment_status = 'paid' WHERE id = o;
  ASSERT pg_temp.left_of('natale-panettone-tre-cioccolati-1kg') = 0, 'S5 pagato conta';
  PERFORM fc_test.backdate(o, now() - interval '2 hours');
  ASSERT pg_temp.left_of('natale-panettone-tre-cioccolati-1kg') = 2, 'S5 ordine prima del conteggio non conta';
  RAISE NOTICE 'PASS S5 abbandonato/annullato/rimborsato/prima del conteggio';
END $$;

-- S6 prodotti senza scorta = illimitati; telefono e biglietto salvati come prima --------------------------------------
DO $$ DECLARE u uuid := fc_test.new_user(); r text;
BEGIN
  r := pg_temp.ord(u, '[{"item_id":"natale-prosecco-zardetto","quantity":60}]');
  ASSERT r NOT LIKE 'ERR%', 'S6 60 prosecco ok, ottenuto ' || r;
  ASSERT (SELECT phone FROM public.kitchen_natale_pickups WHERE order_id = r) = '+393331234567', 'S6 telefono salvato';
  RAISE NOTICE 'PASS S6 illimitati + telefono';
END $$;

-- S7 permessi -------------------------------------------------------------------------------------------------------
DO $$ DECLARE n int; r text;
BEGIN
  ASSERT has_function_privilege('anon', 'public.kitchen_natale_stock_left()', 'EXECUTE'), 'S7 anon esegue stock_left';
  ASSERT has_function_privilege('authenticated', 'public.kitchen_natale_stock_left()', 'EXECUTE'), 'S7 authenticated esegue stock_left';
  ASSERT NOT has_function_privilege('anon', 'public.kitchen_natale_create_order(text, text, jsonb, uuid, text)', 'EXECUTE'), 'S7 anon non crea ordini';
  ASSERT NOT has_table_privilege('anon', 'public.kitchen_natale_stock', 'SELECT'), 'S7 anon non legge la tabella';
  ASSERT NOT has_table_privilege('authenticated', 'public.kitchen_natale_stock', 'INSERT,UPDATE,DELETE'), 'S7 nessuna scrittura';
  PERFORM fc_test.as_user(fc_test.new_user());
  EXECUTE 'SET LOCAL ROLE authenticated';
  SELECT count(*) INTO n FROM public.kitchen_natale_stock;
  EXECUTE 'RESET ROLE';
  ASSERT n = 0, 'S7 cliente non staff vede 0 righe, vede ' || n;
  RAISE NOTICE 'PASS S7 permessi';
END $$;
