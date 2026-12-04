-- Scenari runtime guardia scorte (migration 20261204120000_kitchen_natale_scorte_guard_v1).
-- Si esegue con run-natale-scorte-guard-sql.sh (helper fc_test/kp_test gia' caricati). Tutto in BEGIN ... ROLLBACK.
\set ON_ERROR_STOP 1

UPDATE public.kitchen_service_state SET is_open = true WHERE venue_id IN ('walrus-natale', 'walrus-main');
UPDATE public.kitchen_natale_stock SET counted_from = now() - interval '1 hour';

CREATE TEMP TABLE gd_ctx (k text PRIMARY KEY, v text);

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

-- Chiamata diretta alle RPC generiche, come un cliente con la propria sessione (ruolo authenticated).
CREATE OR REPLACE FUNCTION pg_temp.direct(p_uid uuid, p_fn text, p_venue text) RETURNS text
LANGUAGE plpgsql AS $$
DECLARE o public.kitchen_orders;
        it jsonb := CASE WHEN p_venue = 'walrus-natale'
                         THEN '[{"item_id":"natale-panettone-tradizionale-500","quantity":5}]'
                         ELSE '[{"item_id":"item-009","quantity":1}]' END::jsonb;
BEGIN
  PERFORM fc_test.as_user(p_uid);
  EXECUTE 'SET LOCAL ROLE authenticated';
  IF p_fn = 'v2' THEN
    o := public.kitchen_customer_create_order_v2(p_venue, 'Furbo', NULL, it, 'takeaway', 'counter', gen_random_uuid());
  ELSIF p_fn = 'v3' THEN
    o := public.kitchen_customer_create_order_v3(p_venue, 'Furbo', NULL, it, 'takeaway', 'counter', gen_random_uuid(), NULL);
  ELSIF p_fn = 'legacy4' THEN
    o := public.kitchen_customer_create_order(p_venue, 'Furbo', NULL, it);
  ELSE
    o := public.kitchen_customer_create_order(p_venue, 'Furbo', NULL, it, 'takeaway');
  END IF;
  EXECUTE 'RESET ROLE';
  RETURN o.id || ' ' || o.status;
EXCEPTION WHEN OTHERS THEN
  EXECUTE 'RESET ROLE';
  RETURN 'ERR ' || SQLERRM;
END $$;

-- G0 struttura -----------------------------------------------------------------------------------------------------
DO $$ BEGIN
  ASSERT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'kitchen_orders_natale_venue_guard_trg' AND tgenabled = 'O'),
    'G0 trigger presente';
  ASSERT NOT has_function_privilege('authenticated', 'public.kitchen_orders_natale_venue_guard()', 'EXECUTE'), 'G0 auth no exec';
  ASSERT NOT has_function_privilege('anon', 'public.kitchen_orders_natale_venue_guard()', 'EXECUTE'), 'G0 anon no exec';
  ASSERT has_function_privilege('authenticated', 'public.kitchen_natale_create_order(text, text, jsonb, uuid, text)', 'EXECUTE'), 'G0 auth crea';
  ASSERT NOT has_function_privilege('anon', 'public.kitchen_natale_create_order(text, text, jsonb, uuid, text)', 'EXECUTE'), 'G0 anon no';
  RAISE NOTICE 'PASS G0 trigger e permessi';
END $$;

-- (a) app: ordine ok e scala le scorte; flag spento a fine chiamata ------------------------------------------------
DO $$ DECLARE u uuid := fc_test.new_user(); r text; req uuid := gen_random_uuid();
BEGIN
  r := pg_temp.ord(u, '[{"item_id":"natale-panettone-tradizionale-500","quantity":2}]', req);
  ASSERT r NOT LIKE 'ERR%', 'A ordine ok, ottenuto ' || r;
  ASSERT (SELECT status FROM public.kitchen_orders WHERE id = r) = 'pending_online_payment', 'A pending online';
  ASSERT pg_temp.left_of('natale-panettone-tradizionale-500') = 7, 'A 9 - 2 = 7';
  ASSERT coalesce(current_setting('walbox.natale_ctx', true), '') = '', 'A flag spento dopo la RPC';
  INSERT INTO gd_ctx VALUES ('a_order', r), ('a_req', req::text), ('a_user', u::text);
  RAISE NOTICE 'PASS A app ok, scorte 9 -> 7, flag spento';
END $$;

-- (b) RPC generiche col venue walrus-natale: tutte rifiutate, nessuna riga, scorte intatte ---------------------------
DO $$ DECLARE u uuid := fc_test.new_user(); r text; f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['v2', 'v3', 'legacy4', 'legacy5'] LOOP
    r := pg_temp.direct(u, f, 'walrus-natale');
    ASSERT r LIKE 'ERR natale_order_requires_natale_rpc%', 'B ' || f || ' atteso rifiuto, ottenuto ' || r;
    RAISE NOTICE 'EVID B % walrus-natale -> %', f, r;
  END LOOP;
  ASSERT NOT EXISTS (SELECT 1 FROM public.kitchen_orders WHERE customer_id = u), 'B nessun ordine';
  ASSERT pg_temp.left_of('natale-panettone-tradizionale-500') = 7, 'B scorte intatte';
  RAISE NOTICE 'PASS B v2/v3/legacy4/legacy5 con walrus-natale rifiutate';
END $$;

-- (c) RPC generiche col venue walrus-main: invariate -------------------------------------------------------------------
DO $$ DECLARE u uuid := fc_test.new_user(); r text; f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['v2', 'v3', 'legacy4', 'legacy5'] LOOP
    r := pg_temp.direct(u, f, 'walrus-main');
    RAISE NOTICE 'EVID C % walrus-main -> %', f, r;
    ASSERT r NOT LIKE '%natale_order_requires_natale_rpc%', 'C ' || f || ' mai la guardia Natale, ottenuto ' || r;
    INSERT INTO gd_ctx VALUES ('c_' || f, r);
  END LOOP;
  ASSERT (SELECT v FROM gd_ctx WHERE k = 'c_v2') NOT LIKE 'ERR%', 'C v2 ok';
  ASSERT (SELECT v FROM gd_ctx WHERE k = 'c_v3') NOT LIKE 'ERR%', 'C v3 ok';
  RAISE NOTICE 'PASS C walrus-main invariato';
END $$;

-- (d) tetto 3 per prodotto con scorta ---------------------------------------------------------------------------------
DO $$ DECLARE r text;
BEGIN
  r := pg_temp.ord(fc_test.new_user(), '[{"item_id":"natale-panettone-tradizionale-1kg","quantity":4}]');
  ASSERT r LIKE 'ERR quantity_limit%', 'D 4 pezzi -> quantity_limit, ottenuto ' || r;
  r := pg_temp.ord(fc_test.new_user(), '[{"item_id":"natale-panettone-tradizionale-1kg","quantity":2},{"item_id":"natale-panettone-tradizionale-1kg","quantity":2}]');
  ASSERT r LIKE 'ERR quantity_limit%', 'D righe 2+2 -> quantity_limit, ottenuto ' || r;
  ASSERT pg_temp.left_of('natale-panettone-tradizionale-1kg') = 12, 'D nessun pezzo scalato';
  r := pg_temp.ord(fc_test.new_user(), '[{"item_id":"natale-panettone-tradizionale-1kg","quantity":3}]');
  ASSERT r NOT LIKE 'ERR%', 'D 3 pezzi ok, ottenuto ' || r;
  ASSERT pg_temp.left_of('natale-panettone-tradizionale-1kg') = 9, 'D 12 - 3 = 9';
  r := pg_temp.ord(fc_test.new_user(), '[{"item_id":"natale-prosecco-zardetto","quantity":5},{"item_id":"natale-panettone-sacher-500","quantity":3}]');
  ASSERT r NOT LIKE 'ERR%', 'D 5 prosecco (senza scorta) + 3 sacher ok, ottenuto ' || r;
  RAISE NOTICE 'PASS D 4 -> quantity_limit, 2+2 -> quantity_limit, 3 ok, senza scorta 5 ok';
END $$;

-- (e) un pagamento online alla volta ------------------------------------------------------------------------------------
DO $$ DECLARE u uuid := (SELECT v FROM gd_ctx WHERE k = 'a_user')::uuid; o text := (SELECT v FROM gd_ctx WHERE k = 'a_order'); r text;
BEGIN
  r := pg_temp.ord(u, '[{"item_id":"natale-prosecco-zardetto","quantity":1}]');
  ASSERT r LIKE 'ERR natale_pending_order_exists%', 'E secondo ordine con il primo pending, ottenuto ' || r;
  PERFORM kp_test.abandon(o);
  ASSERT (SELECT status FROM public.kitchen_orders WHERE id = o) = 'payment_abandoned', 'E abbandonato dallo sweep';
  ASSERT pg_temp.left_of('natale-panettone-tradizionale-500') = 9, 'E abbandono libera i 2 pezzi';
  r := pg_temp.ord(u, '[{"item_id":"natale-prosecco-zardetto","quantity":1}]');
  ASSERT r NOT LIKE 'ERR%', 'E dopo abbandono ok, ottenuto ' || r;
  INSERT INTO gd_ctx VALUES ('e_order', r);
  RAISE NOTICE 'PASS E pending online -> natale_pending_order_exists; dopo payment_abandoned ok';
END $$;

-- (f) retry con lo stesso client_request_id: stesso ordine, nessun errore (anche se l'ordine e' pending) -------------
DO $$ DECLARE u uuid := fc_test.new_user(); req uuid := gen_random_uuid(); r1 text; r2 text;
BEGIN
  r1 := pg_temp.ord(u, '[{"item_id":"natale-panettone-tre-cioccolati-1kg","quantity":2}]', req);
  ASSERT r1 NOT LIKE 'ERR%', 'F primo ok, ottenuto ' || r1;
  r2 := pg_temp.ord(u, '[{"item_id":"natale-panettone-tre-cioccolati-1kg","quantity":2}]', req);
  ASSERT r2 = r1, 'F retry stesso ordine, ottenuto ' || r2;
  ASSERT (SELECT count(*) FROM public.kitchen_orders WHERE customer_id = u) = 1, 'F un solo ordine';
  INSERT INTO gd_ctx VALUES ('f_order', r1), ('f_user', u::text);
  RAISE NOTICE 'PASS F retry idempotente';
END $$;

-- (g) UPDATE staff/sistema su ordini Natale esistenti: non bloccati --------------------------------------------------------
DO $$ DECLARE st uuid := fc_test.new_staff(); o text := (SELECT v FROM gd_ctx WHERE k = 'f_order'); e text := (SELECT v FROM gd_ctx WHERE k = 'e_order');
          m text; r text;
BEGIN
  INSERT INTO public.kitchen_staff_members (user_id, venue_id, role) VALUES (st, 'walrus-natale', 'staff');
  -- pagamento online confermato (attempt cliente + confirm service_role)
  PERFORM fc_test.pay_online(o);
  ASSERT (SELECT payment_status FROM public.kitchen_orders WHERE id = o) = 'paid', 'G pagato';
  -- staff dal browser (ruolo authenticated): UPDATE di stato con venue_id nel SET ma invariato
  PERFORM fc_test.as_user(st);
  EXECUTE 'SET LOCAL ROLE authenticated';
  UPDATE public.kitchen_orders SET status = 'preparing', venue_id = 'walrus-natale' WHERE id = o;
  UPDATE public.kitchen_orders SET status = 'ready' WHERE id = o;
  EXECUTE 'RESET ROLE';
  ASSERT (SELECT status FROM public.kitchen_orders WHERE id = o) = 'ready', 'G staff aggiorna stato';
  -- rimborso (staff + conferma service_role)
  PERFORM fc_test.refund(o, st);
  ASSERT (SELECT payment_status FROM public.kitchen_orders WHERE id = o) = 'refunded', 'G rimborsato';
  -- sweep abbandono su un ordine Natale pending
  PERFORM kp_test.abandon(e);
  ASSERT (SELECT status FROM public.kitchen_orders WHERE id = e) = 'payment_abandoned', 'G mark_payment_abandoned ok';
  -- spostare un ordine di un altro venue dentro walrus-natale: bloccato anche per lo staff di entrambi
  m := split_part(pg_temp.direct(fc_test.new_user(), 'v2', 'walrus-main'), ' ', 1);
  INSERT INTO public.kitchen_staff_members (user_id, venue_id, role) VALUES (st, 'walrus-main', 'staff') ON CONFLICT DO NOTHING;
  r := kp_test.try(format($q$SELECT fc_test.as_user(%L); SET LOCAL ROLE authenticated;
                           UPDATE public.kitchen_orders SET venue_id = 'walrus-natale' WHERE id = %L$q$, st, m));
  EXECUTE 'RESET ROLE';
  ASSERT r LIKE 'ERR natale_order_requires_natale_rpc%', 'G venue -> natale bloccato, ottenuto ' || r;
  ASSERT (SELECT venue_id FROM public.kitchen_orders WHERE id = m) = 'walrus-main', 'G venue invariato';
  RAISE NOTICE 'PASS G pagamento, stato staff, rimborso, abbandono ok; cambio venue verso Natale bloccato';
END $$;

-- (h) sold_out continua a funzionare -------------------------------------------------------------------------------------
DO $$ DECLARE u uuid := fc_test.new_user(); r text;
BEGIN
  -- tre cioccolati 1kg: 2 pezzi, l'ordine F (rimborsato) li ha liberati
  ASSERT pg_temp.left_of('natale-panettone-tre-cioccolati-1kg') = 2, 'H 2 rimasti, trovati ' || pg_temp.left_of('natale-panettone-tre-cioccolati-1kg');
  r := pg_temp.ord(u, '[{"item_id":"natale-panettone-tre-cioccolati-1kg","quantity":2}]');
  ASSERT r NOT LIKE 'ERR%', 'H ultimi 2 ok, ottenuto ' || r;
  r := pg_temp.ord(fc_test.new_user(), '[{"item_id":"natale-panettone-tre-cioccolati-1kg","quantity":1}]');
  ASSERT r LIKE 'ERR sold_out%', 'H sold_out, ottenuto ' || r;
  r := pg_temp.ord(fc_test.new_user(), '[{"item_id":"natale-panettone-tre-cioccolati-500","quantity":3},{"item_id":"natale-panettone-tre-cioccolati-500","quantity":-1}]');
  ASSERT r LIKE 'ERR invalid_order_items%', 'H quantita negativa decisa dalla v2, ottenuto ' || r;
  r := pg_temp.ord(fc_test.new_user(), '{"item_id":"x"}');
  ASSERT r LIKE 'ERR order_items_required%', 'H non-array decisa dalla v2, ottenuto ' || r;
  RAISE NOTICE 'PASS H sold_out invariato, input malformato deciso dalla v2';
END $$;

-- (i) ordine passato al banco: tiene il posto finche' lo staff non lo chiude; dopo l'annullo si riordina ----------------
DO $$ DECLARE u uuid := fc_test.new_user(); st uuid := fc_test.new_staff(); o text; r text;
BEGIN
  INSERT INTO public.kitchen_staff_members (user_id, venue_id, role) VALUES (st, 'walrus-natale', 'staff');
  o := pg_temp.ord(u, '[{"item_id":"natale-panettone-caramello-salato-500","quantity":2}]');
  ASSERT o NOT LIKE 'ERR%', 'I primo ordine ok, ottenuto ' || o;
  PERFORM kp_test.switch_to_counter(o);
  ASSERT (SELECT status FROM public.kitchen_orders WHERE id = o) = 'pending_counter_payment', 'I passato al banco';
  r := pg_temp.ord(u, '[{"item_id":"natale-prosecco-zardetto","quantity":1}]');
  ASSERT r LIKE 'ERR natale_pending_order_exists%', 'I nuovo ordine con uno al banco, ottenuto ' || r;
  PERFORM fc_test.cancel(o, st);
  ASSERT (SELECT status FROM public.kitchen_orders WHERE id = o) = 'cancelled', 'I annullato dallo staff';
  ASSERT pg_temp.left_of('natale-panettone-caramello-salato-500') = 10, 'I annullo libera i pezzi';
  r := pg_temp.ord(u, '[{"item_id":"natale-prosecco-zardetto","quantity":1}]');
  ASSERT r NOT LIKE 'ERR%', 'I dopo cancelled ok, ottenuto ' || r;
  RAISE NOTICE 'PASS I banco -> natale_pending_order_exists; dopo cancelled ok';
END $$;
