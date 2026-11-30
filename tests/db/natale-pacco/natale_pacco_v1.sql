-- Scenari runtime Natale "Componi il tuo pacco" (migration 20261129120000_kitchen_natale_pacco_v1).
-- Si esegue con run-natale-pacco-sql.sh (helper fc_test/kp_test già caricati). Tutto in una transazione, poi ROLLBACK.
-- Impersonazione: claim JWT via fc_test.as_user / as_service (le RPC girano da postgres); per grant e RLS
-- si usa SET LOCAL ROLE anon/authenticated (ruoli presenti nello shim).
\set ON_ERROR_STOP 1

-- S1 catalogo + visibilità anon -------------------------------------------------------------------------------
DO $$ DECLARE n int; s numeric; n_main int; n_anon int; n_anon_main int; st int; av int;
BEGIN
  SELECT count(*), sum(price) INTO n, s FROM public.kitchen_menu_items WHERE venue_id = 'walrus-natale';
  ASSERT n = 19, 'S1 19 righe catalogo, trovate ' || n;
  ASSERT s = 240.50, 'S1 somma 240.50, trovata ' || s;
  ASSERT (SELECT price FROM public.kitchen_menu_items WHERE item_id = 'natale-panettone-classico') = 23.00, 'S1 panettone classico 23';
  ASSERT (SELECT price FROM public.kitchen_menu_items WHERE item_id = 'natale-salame-felino') = 16.50, 'S1 salame 16.50';

  -- anon (SET ROLE) vede natale e continua a vedere walrus-main
  EXECUTE 'SET LOCAL ROLE anon';
  SELECT count(*) INTO n_anon FROM public.kitchen_menu_items WHERE venue_id = 'walrus-natale';
  SELECT count(*) INTO n_anon_main FROM public.kitchen_menu_items WHERE venue_id = 'walrus-main';
  SELECT count(*) INTO st FROM public.kitchen_service_state WHERE venue_id = 'walrus-natale';
  SELECT count(*) INTO av FROM public.kitchen_menu_availability WHERE venue_id = 'walrus-natale';
  EXECUTE 'RESET ROLE';
  ASSERT n_anon = 19, 'S1 anon vede 19 righe natale, vede ' || n_anon;
  ASSERT n_anon_main > 0, 'S1 anon vede ancora walrus-main';
  ASSERT st = 1, 'S1 anon vede lo stato servizio natale';
  RAISE NOTICE 'PASS S1 catalogo: 19 righe, somma %, anon vede natale (%), main (%), service_state (%), availability righe (%)', s, n_anon, n_anon_main, st, av;
END $$;

-- S2 interruttore chiuso ---------------------------------------------------------------------------------------
DO $$ DECLARE u uuid := fc_test.new_user(); r text;
BEGIN
  ASSERT (SELECT is_open FROM public.kitchen_service_state WHERE venue_id = 'walrus-natale') = false, 'S2 nasce chiuso';
  PERFORM fc_test.as_user(u);
  r := kp_test.try($q$SELECT public.kitchen_natale_create_order('Mario','333 123 4567','[{"item_id":"natale-panettone-classico","quantity":1}]'::jsonb,gen_random_uuid())$q$);
  ASSERT r = 'ERR kitchen_closed', 'S2 atteso kitchen_closed, ottenuto ' || r;
  RAISE NOTICE 'PASS S2 interruttore chiuso -> %', r;
END $$;

UPDATE public.kitchen_service_state SET is_open = true WHERE venue_id = 'walrus-natale';

-- S3 ordine ok + separazione cucina + idempotenza + pagamento ------------------------------------------------------
DO $$ DECLARE u uuid := fc_test.new_user(); o public.kitchen_orders; o2 public.kitchen_orders; cid uuid := gen_random_uuid();
  ph text; a public.kitchen_payments; p public.kitchen_payments; n int;
BEGIN
  PERFORM fc_test.as_user(u);
  o := public.kitchen_natale_create_order('Mario', '333 123 4567',
    '[{"item_id":"natale-panettone-classico","quantity":1},{"item_id":"natale-birra-ipa-hoxie","quantity":2}]'::jsonb, cid);
  ASSERT o.venue_id = 'walrus-natale', 'S3 venue natale: ' || o.venue_id;
  ASSERT o.status = 'pending_online_payment', 'S3 status: ' || o.status;
  ASSERT o.fulfillment_type = 'takeaway', 'S3 fulfillment: ' || o.fulfillment_type;
  ASSERT o.total = 43.00, 'S3 total 43.00, trovato ' || o.total;
  ASSERT o.nickname = 'Mario', 'S3 nickname: ' || coalesce(o.nickname,'NULL');
  SELECT phone INTO ph FROM public.kitchen_natale_pickups WHERE order_id = o.id;
  ASSERT ph = '+393331234567', 'S3 phone: ' || coalesce(ph,'NULL');
  RAISE NOTICE 'PASS S3a ordine ok: id=% venue=% status=% fulfillment=% total=% phone=%', o.id, o.venue_id, o.status, o.fulfillment_type, o.total, ph;

  -- separazione cucina
  ASSERT (SELECT count(*) FROM public.kitchen_orders WHERE venue_id = 'walrus-main' AND id = o.id) = 0, 'S3 non in walrus-main';
  RAISE NOTICE 'PASS S3b separazione: ordine natale assente da venue_id=walrus-main';

  -- idempotenza: stessa client_request_id, secondo telefono diverso
  o2 := public.kitchen_natale_create_order('Mario', '+44 20 7946 0958',
    '[{"item_id":"natale-panettone-classico","quantity":1},{"item_id":"natale-birra-ipa-hoxie","quantity":2}]'::jsonb, cid);
  ASSERT o2.id = o.id, 'S3 idempotenza: stesso id (' || o.id || ' vs ' || o2.id || ')';
  SELECT count(*) INTO n FROM public.kitchen_natale_pickups WHERE order_id = o.id;
  ASSERT n = 1, 'S3 una sola riga pickups, trovate ' || n;
  SELECT phone INTO ph FROM public.kitchen_natale_pickups WHERE order_id = o.id;
  ASSERT ph = '+393331234567', 'S3 telefono del primo, trovato ' || ph;
  RAISE NOTICE 'PASS S3c idempotenza: stesso ordine %, pickups=%, phone=%', o2.id, n, ph;

  -- pagamento online + confirm
  a := fc_test.start_online(o.id);
  p := kp_test.confirm(a.id);
  ASSERT (kp_test.ord(o.id)).status = 'received' AND (kp_test.ord(o.id)).payment_status = 'paid',
    'S3 dopo confirm: ' || (kp_test.ord(o.id)).status || '/' || (kp_test.ord(o.id)).payment_status;
  RAISE NOTICE 'PASS S3d pagamento: ordine % -> %/%', o.id, (kp_test.ord(o.id)).status, (kp_test.ord(o.id)).payment_status;
END $$;

-- S4 normalizzazione telefono ---------------------------------------------------------------------------------------
DO $$ DECLARE u uuid := fc_test.new_user(); o public.kitchen_orders; ph text; r text; v text;
  items jsonb := '[{"item_id":"natale-acciughe","quantity":1}]';
BEGIN
  PERFORM fc_test.as_user(u);
  o := public.kitchen_natale_create_order('Anna', '0039 333 1234567', items, gen_random_uuid());
  SELECT phone INTO ph FROM public.kitchen_natale_pickups WHERE order_id = o.id;
  ASSERT ph = '+393331234567', 'S4 0039: ' || coalesce(ph,'NULL');
  o := public.kitchen_natale_create_order('Anna', '+44 20 7946 0958', items, gen_random_uuid());
  SELECT phone INTO ph FROM public.kitchen_natale_pickups WHERE order_id = o.id;
  ASSERT ph = '+442079460958', 'S4 +44: ' || coalesce(ph,'NULL');
  o := public.kitchen_natale_create_order('Anna', '(333) 123-45.67', items, gen_random_uuid());
  SELECT phone INTO ph FROM public.kitchen_natale_pickups WHERE order_id = o.id;
  ASSERT ph = '+393331234567', 'S4 separatori: ' || coalesce(ph,'NULL');
  RAISE NOTICE 'PASS S4a normalizzazione: 0039->+393331234567, +44->+442079460958, separatori ok';

  FOREACH v IN ARRAY ARRAY['abc', '12', '', repeat('3', 41), '+0123456789', '+39123'] LOOP
    r := kp_test.try(format('SELECT public.kitchen_natale_create_order(%L, %L, %L::jsonb, gen_random_uuid())', 'Anna', v, items));
    ASSERT r = 'ERR invalid_phone', format('S4 telefono %L: atteso invalid_phone, ottenuto %s', left(v, 12), r);
  END LOOP;
  r := kp_test.try(format('SELECT public.kitchen_natale_create_order(%L, NULL, %L::jsonb, gen_random_uuid())', 'Anna', items));
  ASSERT r = 'ERR invalid_phone', 'S4 telefono NULL: ' || r;
  RAISE NOTICE 'PASS S4b invalid_phone per NULL, abc, 12, vuoto, >40 caratteri, +0..., +39123';
END $$;

-- S5 nome, items, sessione -------------------------------------------------------------------------------------------
DO $$ DECLARE u uuid := fc_test.new_user(); r text; ok jsonb := '[{"item_id":"natale-acciughe","quantity":1}]'; o public.kitchen_orders;
BEGIN
  PERFORM fc_test.as_user(u);
  r := kp_test.try(format('SELECT public.kitchen_natale_create_order(%L, %L, %L::jsonb, gen_random_uuid())', '', '3331234567', ok));
  ASSERT r = 'ERR name_required', 'S5 nome vuoto: ' || r;
  r := kp_test.try(format('SELECT public.kitchen_natale_create_order(%L, %L, %L::jsonb, gen_random_uuid())', '   ', '3331234567', ok));
  ASSERT r = 'ERR name_required', 'S5 nome spazi: ' || r;
  r := kp_test.try(format('SELECT public.kitchen_natale_create_order(NULL, %L, %L::jsonb, gen_random_uuid())', '3331234567', ok));
  ASSERT r = 'ERR name_required', 'S5 nome NULL: ' || r;
  r := kp_test.try(format('SELECT public.kitchen_natale_create_order(%L, %L, %L::jsonb, gen_random_uuid())', repeat('a', 61), '3331234567', ok));
  ASSERT r = 'ERR name_too_long', 'S5 nome 61: ' || r;
  o := public.kitchen_natale_create_order(repeat('a', 60), '3331234567', ok, gen_random_uuid());
  ASSERT o.id IS NOT NULL, 'S5 nome 60 ok';
  RAISE NOTICE 'PASS S5a nome: vuoto/spazi/NULL -> name_required, 61 -> name_too_long, 60 -> ok';

  r := kp_test.try(format('SELECT public.kitchen_natale_create_order(%L, %L, %L::jsonb, gen_random_uuid())', 'Anna', '3331234567',
    '[{"item_id":"item-009","quantity":1}]'));
  ASSERT r = 'ERR unknown_menu_item', 'S5 item di walrus-main: ' || r;
  r := kp_test.try(format('SELECT public.kitchen_natale_create_order(%L, %L, %L::jsonb, gen_random_uuid())', 'Anna', '3331234567',
    '[{"item_id":"natale-acciughe","quantity":0}]'));
  ASSERT r = 'ERR invalid_order_items', 'S5 quantita 0: ' || r;
  RAISE NOTICE 'PASS S5b items: item-009 -> unknown_menu_item, quantita 0 -> invalid_order_items';
  -- extra OBSERVED (non richiesti): array vuoto, NULL
  RAISE NOTICE 'EVID S5 items [] -> %; items NULL -> %',
    kp_test.try(format('SELECT public.kitchen_natale_create_order(%L, %L, %L::jsonb, gen_random_uuid())', 'Anna', '3331234567', '[]')),
    kp_test.try(format('SELECT public.kitchen_natale_create_order(%L, %L, NULL::jsonb, gen_random_uuid())', 'Anna', '3331234567'));

  -- senza auth.uid()
  PERFORM set_config('request.jwt.claims', '{}', false);
  r := kp_test.try(format('SELECT public.kitchen_natale_create_order(%L, %L, %L::jsonb, gen_random_uuid())', 'Anna', '3331234567', ok));
  ASSERT r = 'ERR customer_session_required', 'S5 senza sessione: ' || r;
  RAISE NOTICE 'PASS S5c senza auth.uid() -> %', r;
END $$;

-- S6 staff: set_picked_up, RLS pickups, grant ---------------------------------------------------------------------------
DO $$ DECLARE cu uuid := fc_test.new_user(); sm uuid := fc_test.new_staff(); sn uuid := fc_test.new_staff(); sn2 uuid := fc_test.new_staff();
  o public.kitchen_orders; om public.kitchen_orders; a public.kitchen_payments; r text; pk public.kitchen_natale_pickups; pk2 public.kitchen_natale_pickups;
  seen_c int; seen_s int; seen_sm int; old_ts timestamptz := now() - interval '2 hours';
BEGIN
  INSERT INTO public.kitchen_staff_members (user_id, venue_id, role) VALUES (sn, 'walrus-natale', 'staff'), (sn2, 'walrus-natale', 'staff');
  PERFORM fc_test.as_user(cu);
  o := public.kitchen_natale_create_order('Luca', '3331234567', '[{"item_id":"natale-salame-felino","quantity":1}]'::jsonb, gen_random_uuid());
  om := kp_test.new_order(cu, 'online');   -- ordine walrus-main (item-009)

  -- non staff
  r := kp_test.try(format('SELECT public.kitchen_natale_set_picked_up(%L, true)', o.id));
  ASSERT r = 'ERR not_staff_for_venue', 'S6 cliente non staff: ' || r;
  PERFORM fc_test.as_user(sm);
  r := kp_test.try(format('SELECT public.kitchen_natale_set_picked_up(%L, true)', o.id));
  ASSERT r = 'ERR not_staff_for_venue', 'S6 staff solo walrus-main: ' || r;
  RAISE NOTICE 'PASS S6a non staff / staff solo main -> not_staff_for_venue';

  -- staff natale
  PERFORM fc_test.as_user(sn);
  r := kp_test.try(format('SELECT public.kitchen_natale_set_picked_up(%L, true)', o.id));
  ASSERT r = 'ERR order_not_paid', 'S6 ordine non pagato: ' || r;
  r := kp_test.try(format('SELECT public.kitchen_natale_set_picked_up(%L, true)', 'ord-inesistente'));
  ASSERT r = 'ERR order_not_found', 'S6 inesistente: ' || r;
  r := kp_test.try(format('SELECT public.kitchen_natale_set_picked_up(%L, true)', om.id));
  ASSERT r = 'ERR order_not_found', 'S6 ordine walrus-main: ' || r;
  r := kp_test.try(format('SELECT public.kitchen_natale_set_picked_up(%L, NULL)', o.id));
  RAISE NOTICE 'EVID S6 picked_up NULL -> %', r;
  RAISE NOTICE 'PASS S6b order_not_paid / order_not_found (inesistente e walrus-main)';

  -- paga, ritira
  a := fc_test.start_online(o.id); PERFORM kp_test.confirm(a.id);
  PERFORM fc_test.as_user(sn);
  pk := public.kitchen_natale_set_picked_up(o.id, true);
  ASSERT pk.picked_up_at IS NOT NULL AND pk.picked_up_by = sn, 'S6 ritirato: at/by';
  RAISE NOTICE 'PASS S6c ritirato su pagato: picked_up_at=% picked_up_by=staff', pk.picked_up_at;

  -- secondo ritirato (altro staff, tempo diverso) non cambia nulla
  UPDATE public.kitchen_natale_pickups SET picked_up_at = old_ts WHERE order_id = o.id;
  PERFORM fc_test.as_user(sn2);
  pk2 := public.kitchen_natale_set_picked_up(o.id, true);
  ASSERT pk2.picked_up_at = old_ts AND pk2.picked_up_by = sn, 'S6 idempotenza: at=' || pk2.picked_up_at || ' by=' || pk2.picked_up_by;
  RAISE NOTICE 'PASS S6d secondo ritirato: picked_up_at e picked_up_by invariati (altro staff)';

  -- RLS: cliente 0 righe, staff natale >=1, staff solo main 0; anon nessun privilegio
  PERFORM fc_test.as_user(cu);
  EXECUTE 'SET LOCAL ROLE authenticated';
  SELECT count(*) INTO seen_c FROM public.kitchen_natale_pickups;
  EXECUTE 'RESET ROLE';
  PERFORM fc_test.as_user(sn);
  EXECUTE 'SET LOCAL ROLE authenticated';
  SELECT count(*) INTO seen_s FROM public.kitchen_natale_pickups;
  EXECUTE 'RESET ROLE';
  PERFORM fc_test.as_user(sm);
  EXECUTE 'SET LOCAL ROLE authenticated';
  SELECT count(*) INTO seen_sm FROM public.kitchen_natale_pickups;
  EXECUTE 'RESET ROLE';
  ASSERT seen_c = 0, 'S6 cliente vede pickups: ' || seen_c;
  ASSERT seen_s >= 1, 'S6 staff natale vede pickups: ' || seen_s;
  ASSERT seen_sm = 0, 'S6 staff solo main vede pickups: ' || seen_sm;
  RAISE NOTICE 'PASS S6e RLS pickups: cliente=% staff_natale=% staff_solo_main=%', seen_c, seen_s, seen_sm;

  -- scritture dirette negate ad authenticated
  PERFORM fc_test.as_user(sn);
  EXECUTE 'SET LOCAL ROLE authenticated';
  BEGIN EXECUTE format('UPDATE public.kitchen_natale_pickups SET phone = NULL WHERE order_id = %L', o.id); r := 'OK';
  EXCEPTION WHEN OTHERS THEN r := 'ERR ' || SQLERRM; END;
  EXECUTE 'RESET ROLE';
  ASSERT r LIKE 'ERR permission denied%', 'S6 UPDATE diretto authenticated: ' || r;
  EXECUTE 'SET LOCAL ROLE anon';
  BEGIN EXECUTE 'SELECT count(*) FROM public.kitchen_natale_pickups'; r := 'OK';
  EXCEPTION WHEN OTHERS THEN r := 'ERR ' || SQLERRM; END;
  EXECUTE 'RESET ROLE';
  ASSERT r LIKE 'ERR permission denied%', 'S6 anon SELECT pickups: ' || r;
  ASSERT NOT has_table_privilege('anon', 'public.kitchen_natale_pickups', 'SELECT'), 'S6 anon no SELECT';
  ASSERT has_table_privilege('authenticated', 'public.kitchen_natale_pickups', 'SELECT'), 'S6 authenticated SELECT';
  ASSERT NOT has_table_privilege('authenticated', 'public.kitchen_natale_pickups', 'INSERT')
     AND NOT has_table_privilege('authenticated', 'public.kitchen_natale_pickups', 'UPDATE')
     AND NOT has_table_privilege('authenticated', 'public.kitchen_natale_pickups', 'DELETE'), 'S6 authenticated solo SELECT';
  RAISE NOTICE 'PASS S6f privilegi tabella: anon nessuno, authenticated solo SELECT, UPDATE diretto negato';

  -- false -> NULL/NULL
  PERFORM fc_test.as_user(sn);
  pk := public.kitchen_natale_set_picked_up(o.id, false);
  ASSERT pk.picked_up_at IS NULL AND pk.picked_up_by IS NULL, 'S6 false azzera';
  RAISE NOTICE 'PASS S6g ritirato=false -> picked_up_at e picked_up_by NULL';

  -- grant EXECUTE
  ASSERT NOT has_function_privilege('anon', 'public.kitchen_natale_create_order(text, text, jsonb, uuid, text)', 'EXECUTE'), 'S6 anon no create_order';
  ASSERT has_function_privilege('authenticated', 'public.kitchen_natale_create_order(text, text, jsonb, uuid, text)', 'EXECUTE'), 'S6 auth create_order';
  ASSERT NOT has_function_privilege('anon', 'public.kitchen_natale_set_picked_up(text, boolean)', 'EXECUTE'), 'S6 anon no set_picked_up';
  ASSERT has_function_privilege('authenticated', 'public.kitchen_natale_set_picked_up(text, boolean)', 'EXECUTE'), 'S6 auth set_picked_up';
  ASSERT NOT has_function_privilege('anon', 'public.kitchen_natale_privacy_sweep()', 'EXECUTE')
     AND NOT has_function_privilege('authenticated', 'public.kitchen_natale_privacy_sweep()', 'EXECUTE')
     AND NOT has_function_privilege('service_role', 'public.kitchen_natale_privacy_sweep()', 'EXECUTE'), 'S6 sweep privacy revocato';
  EXECUTE 'SET LOCAL ROLE anon';
  BEGIN PERFORM public.kitchen_natale_create_order('A','3331234567','[]'::jsonb,NULL); r := 'OK';
  EXCEPTION WHEN OTHERS THEN r := 'ERR ' || SQLERRM; END;
  EXECUTE 'RESET ROLE';
  ASSERT r LIKE 'ERR permission denied%', 'S6 anon chiama create_order: ' || r;
  RAISE NOTICE 'PASS S6h grant EXECUTE: anon negato, authenticated ok, sweep privacy a nessuno (anon chiamata -> %)', r;
END $$;

-- S7 privacy sweep ------------------------------------------------------------------------------------------------------
DO $$ DECLARE cu uuid := fc_test.new_user(); o_old public.kitchen_orders; o_anon public.kitchen_orders; o_new public.kitchen_orders; j jsonb; j2 jsonb;
  items jsonb := '[{"item_id":"natale-acciughe","quantity":1}]';
BEGIN
  PERFORM fc_test.as_user(cu);
  o_old  := public.kitchen_natale_create_order('Vecchio', '3331234567', items, gen_random_uuid());
  o_anon := public.kitchen_natale_create_order('Anonimo', '3331234568', items, gen_random_uuid());
  o_new  := public.kitchen_natale_create_order('Nuovo',   '3331234569', items, gen_random_uuid());
  UPDATE public.kitchen_natale_pickups SET created_at = now() - interval '31 days' WHERE order_id = o_old.id;
  UPDATE public.kitchen_orders SET nickname = 'anonimo' WHERE id = o_anon.id;
  PERFORM fc_test.as_service();
  j := public.kitchen_natale_privacy_sweep();
  ASSERT (SELECT phone FROM public.kitchen_natale_pickups WHERE order_id = o_old.id) IS NULL, 'S7 riga 31 giorni -> phone NULL';
  ASSERT (SELECT phone FROM public.kitchen_natale_pickups WHERE order_id = o_anon.id) IS NULL, 'S7 ordine anonimo -> phone NULL';
  ASSERT (SELECT phone FROM public.kitchen_natale_pickups WHERE order_id = o_new.id) = '+393331234569', 'S7 riga recente normale: phone resta';
  ASSERT (j->>'natale_phones_deleted')::int >= 2, 'S7 conteggio: ' || j::text;
  j2 := public.kitchen_natale_privacy_sweep();
  ASSERT (j2->>'natale_phones_deleted')::int = 0, 'S7 rilancio: ' || j2::text;
  -- riga a 29 giorni: resta
  UPDATE public.kitchen_natale_pickups SET created_at = now() - interval '29 days' WHERE order_id = o_new.id;
  PERFORM public.kitchen_natale_privacy_sweep();
  ASSERT (SELECT phone FROM public.kitchen_natale_pickups WHERE order_id = o_new.id) IS NOT NULL, 'S7 29 giorni resta';
  RAISE NOTICE 'PASS S7 privacy: 31gg->NULL, anonimo->NULL, recente resta, 29gg resta; primo sweep=%, rilancio=%', j, j2;
  ASSERT (SELECT count(*) FROM cron.job WHERE jobname = 'kitchen-natale-privacy' AND schedule = '47 4 * * *') = 1, 'S7 job cron';
  RAISE NOTICE 'PASS S7b job cron kitchen-natale-privacy presente (47 4 * * *)';
END $$;

-- S9 biglietto regalo ---------------------------------------------------------------------------------------------------
DO $$ DECLARE cu uuid := fc_test.new_user(); sn uuid := fc_test.new_staff(); o public.kitchen_orders; o2 public.kitchen_orders; o3 public.kitchen_orders; cid uuid := gen_random_uuid();
  g text; r text; n int; j jsonb; seen int;
  items jsonb := '[{"item_id":"natale-acciughe","quantity":1}]';
BEGIN
  INSERT INTO public.kitchen_staff_members (user_id, venue_id, role) VALUES (sn, 'walrus-natale', 'staff');
  PERFORM fc_test.as_user(cu);

  -- S9a biglietto salvato, ripulito ai bordi; emoji e a capo conservati
  o := public.kitchen_natale_create_order('Gina', '3331234567', items, gen_random_uuid(), E'  Buon Natale \U0001F384\nCon affetto  ');
  SELECT gift_note INTO g FROM public.kitchen_natale_pickups WHERE order_id = o.id;
  ASSERT g = E'Buon Natale \U0001F384\nCon affetto', 'S9a biglietto salvato e ripulito: ' || coalesce(g, 'NULL');
  RAISE NOTICE 'PASS S9a biglietto salvato (trim, emoji e a capo conservati)';

  -- S9b senza biglietto: parametro omesso, NULL, vuoto, solo spazi/tab/a capo -> gift_note NULL
  o := public.kitchen_natale_create_order('Gina', '3331234567', items, gen_random_uuid());
  ASSERT (SELECT gift_note FROM public.kitchen_natale_pickups WHERE order_id = o.id) IS NULL, 'S9b parametro omesso';
  o := public.kitchen_natale_create_order('Gina', '3331234567', items, gen_random_uuid(), NULL);
  ASSERT (SELECT gift_note FROM public.kitchen_natale_pickups WHERE order_id = o.id) IS NULL, 'S9b NULL';
  o := public.kitchen_natale_create_order('Gina', '3331234567', items, gen_random_uuid(), '');
  ASSERT (SELECT gift_note FROM public.kitchen_natale_pickups WHERE order_id = o.id) IS NULL, 'S9b vuoto -> NULL';
  o := public.kitchen_natale_create_order('Gina', '3331234567', items, gen_random_uuid(), E'   \t \n  ');
  ASSERT (SELECT gift_note FROM public.kitchen_natale_pickups WHERE order_id = o.id) IS NULL, 'S9b solo spazi -> NULL';
  -- chiamata con parametri nominati (come fa PostgREST)
  o := public.kitchen_natale_create_order(p_name => 'Gina', p_phone => '3331234567', p_items => items, p_client_request_id => gen_random_uuid(), p_gift_note => 'Ciao');
  ASSERT (SELECT gift_note FROM public.kitchen_natale_pickups WHERE order_id = o.id) = 'Ciao', 'S9b parametri nominati';
  RAISE NOTICE 'PASS S9b omesso/NULL/vuoto/solo spazi -> NULL; parametri nominati ok';

  -- S9c limite 200: 200 ok, 201 rifiutato (e nessun ordine creato); emoji contano 1 carattere
  o := public.kitchen_natale_create_order('Gina', '3331234567', items, gen_random_uuid(), repeat('a', 200));
  ASSERT char_length((SELECT gift_note FROM public.kitchen_natale_pickups WHERE order_id = o.id)) = 200, 'S9c 200 ok';
  o := public.kitchen_natale_create_order('Gina', '3331234567', items, gen_random_uuid(), repeat(E'\U0001F381', 200));
  ASSERT char_length((SELECT gift_note FROM public.kitchen_natale_pickups WHERE order_id = o.id)) = 200, 'S9c 200 emoji ok';
  o := public.kitchen_natale_create_order('Gina', '3331234567', items, gen_random_uuid(), '  ' || repeat('a', 200) || '  ');
  ASSERT char_length((SELECT gift_note FROM public.kitchen_natale_pickups WHERE order_id = o.id)) = 200, 'S9c 200 + spazi ai bordi ok';
  SELECT count(*) INTO n FROM public.kitchen_orders WHERE nickname = 'GiftErr';
  r := kp_test.try(format('SELECT public.kitchen_natale_create_order(%L, %L, %L::jsonb, gen_random_uuid(), %L)', 'GiftErr', '3331234567', items, repeat('a', 201)));
  ASSERT r = 'ERR gift_note_too_long', 'S9c 201 caratteri: ' || r;
  r := kp_test.try(format('SELECT public.kitchen_natale_create_order(%L, %L, %L::jsonb, gen_random_uuid(), %L)', 'GiftErr', '3331234567', items, repeat(E'\U0001F381', 201)));
  ASSERT r = 'ERR gift_note_too_long', 'S9c 201 emoji: ' || r;
  ASSERT (SELECT count(*) FROM public.kitchen_orders WHERE nickname = 'GiftErr') = n, 'S9c nessun ordine creato col biglietto rifiutato';
  RAISE NOTICE 'PASS S9c 200 ok, 201 -> gift_note_too_long (anche emoji), nessun ordine creato';

  -- S9d il CHECK della tabella tiene anche senza RPC (scrittura diretta da superuser)
  r := kp_test.try(format('UPDATE public.kitchen_natale_pickups SET gift_note = repeat(%L, 201) WHERE order_id = %L', 'a', o.id));
  ASSERT r LIKE 'ERR %kitchen_natale_pickups_gift_note_check%', 'S9d CHECK 201: ' || r;
  RAISE NOTICE 'PASS S9d CHECK tabella gift_note <= 200 -> %', r;

  -- S9e retry idempotente: il biglietto del primo vince (come il telefono)
  o  := public.kitchen_natale_create_order('Gina', '3331234567', items, cid, 'Primo biglietto');
  o2 := public.kitchen_natale_create_order('Gina', '3331234567', items, cid, 'Secondo biglietto');
  ASSERT o2.id = o.id, 'S9e stesso ordine';
  ASSERT (SELECT gift_note FROM public.kitchen_natale_pickups WHERE order_id = o.id) = 'Primo biglietto', 'S9e biglietto del primo';
  RAISE NOTICE 'PASS S9e retry stesso client_request_id: biglietto del primo';

  -- S9f RLS: il cliente non legge il biglietto, lo staff del venue si
  EXECUTE 'SET LOCAL ROLE authenticated';
  SELECT count(*) INTO seen FROM public.kitchen_natale_pickups WHERE gift_note IS NOT NULL;
  EXECUTE 'RESET ROLE';
  ASSERT seen = 0, 'S9f cliente vede biglietti: ' || seen;
  PERFORM fc_test.as_user(sn);
  EXECUTE 'SET LOCAL ROLE authenticated';
  SELECT count(*) INTO seen FROM public.kitchen_natale_pickups WHERE order_id = o.id AND gift_note = 'Primo biglietto';
  EXECUTE 'RESET ROLE';
  ASSERT seen = 1, 'S9f staff legge il biglietto: ' || seen;
  RAISE NOTICE 'PASS S9f RLS: cliente 0 biglietti, staff natale lo legge';

  -- S9g la sweep cancella il biglietto insieme al telefono (31 giorni, ordine anonimizzato); recente resta
  PERFORM fc_test.as_user(cu);
  o  := public.kitchen_natale_create_order('Vecchio2', '3331234570', items, gen_random_uuid(), 'Biglietto vecchio');
  o2 := public.kitchen_natale_create_order('Anonimo2', '3331234571', items, gen_random_uuid(), 'Biglietto anonimo');
  UPDATE public.kitchen_natale_pickups SET created_at = now() - interval '31 days' WHERE order_id = o.id;
  UPDATE public.kitchen_orders SET nickname = 'anonimo' WHERE id = o2.id;
  o := public.kitchen_natale_create_order('Recente2', '3331234572', items, gen_random_uuid(), 'Biglietto recente');
  -- riga con solo biglietto (telefono gia' NULL): la sweep deve comunque cancellarlo
  o3 := public.kitchen_natale_create_order('Solo2', '3331234573', items, gen_random_uuid(), 'Biglietto senza telefono');
  UPDATE public.kitchen_natale_pickups SET phone = NULL, created_at = now() - interval '35 days' WHERE order_id = o3.id;
  PERFORM fc_test.as_service();
  j := public.kitchen_natale_privacy_sweep();
  ASSERT (SELECT gift_note FROM public.kitchen_natale_pickups p JOIN public.kitchen_orders ord ON ord.id = p.order_id WHERE ord.nickname = 'Vecchio2') IS NULL, 'S9g 31 giorni: biglietto NULL';
  ASSERT (SELECT phone FROM public.kitchen_natale_pickups p JOIN public.kitchen_orders ord ON ord.id = p.order_id WHERE ord.nickname = 'Vecchio2') IS NULL, 'S9g 31 giorni: telefono NULL';
  ASSERT (SELECT gift_note FROM public.kitchen_natale_pickups WHERE order_id = o2.id) IS NULL, 'S9g anonimizzato: biglietto NULL';
  ASSERT (SELECT gift_note FROM public.kitchen_natale_pickups WHERE order_id = o.id) = 'Biglietto recente', 'S9g recente: biglietto resta';
  ASSERT (SELECT gift_note FROM public.kitchen_natale_pickups WHERE order_id = o3.id) IS NULL, 'S9g riga con solo biglietto (telefono gia'' NULL): biglietto cancellato';
  ASSERT (j->>'natale_phones_deleted')::int >= 3, 'S9g conteggio: ' || j::text;
  RAISE NOTICE 'PASS S9g sweep: biglietto cancellato con il telefono (31gg, anonimo, solo-biglietto), recente resta; %', j;
END $$;

-- S8 abbandono ----------------------------------------------------------------------------------------------------------
DO $$ DECLARE cu uuid := fc_test.new_user(); o public.kitchen_orders;
BEGIN
  PERFORM fc_test.as_user(cu);
  o := public.kitchen_natale_create_order('Zeno', '3331234567', '[{"item_id":"natale-riso-carnaroli","quantity":2}]'::jsonb, gen_random_uuid());
  ASSERT o.status = 'pending_online_payment', 'S8 POP';
  PERFORM kp_test.abandon(o.id);
  ASSERT (kp_test.ord(o.id)).status = 'payment_abandoned', 'S8 payment_abandoned, trovato ' || (kp_test.ord(o.id)).status;
  RAISE NOTICE 'PASS S8 abbandono: ordine natale POP retrodatato 6 minuti -> %', (kp_test.ord(o.id)).status;
END $$;
