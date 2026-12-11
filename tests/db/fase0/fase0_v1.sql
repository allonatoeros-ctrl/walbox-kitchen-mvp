-- Scenari runtime FASE 0 (C2 colonne staff su kitchen_orders, C4 revoke anon sulle SECURITY DEFINER).
-- Si esegue con run-fase0-sql.sh dentro BEGIN ... ROLLBACK, su un DB locale con TUTTE le migration applicate.
-- A differenza degli helper kp_test qui si usa SET LOCAL ROLE: i GRANT sono verificati davvero.
\set ON_ERROR_STOP 1

UPDATE public.kitchen_service_state SET is_open = true WHERE venue_id = 'walrus-main';

-- Esegue p_sql come p_role con il claim dato; ritorna 'OK' o 'ERR <sqlstate> <messaggio>'.
CREATE OR REPLACE FUNCTION pg_temp.run_as(p_role text, p_uid uuid, p_sql text, p_anon boolean DEFAULT false)
RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  IF p_uid IS NULL THEN
    PERFORM set_config('request.jwt.claims', jsonb_build_object('role', p_role)::text, false);
  ELSE
    PERFORM fc_test.as_user(p_uid, p_role, p_anon);
  END IF;
  EXECUTE format('SET LOCAL ROLE %I', p_role);
  EXECUTE p_sql;
  EXECUTE 'RESET ROLE';
  RETURN 'OK';
EXCEPTION WHEN OTHERS THEN
  EXECUTE 'RESET ROLE';
  RETURN 'ERR ' || SQLSTATE || ' ' || SQLERRM;
END $$;

DO $$
DECLARE
  v_staff uuid := fc_test.new_staff();
  v_cust  uuid := fc_test.new_user(true);
  v_other uuid := fc_test.new_user(true);
  v_order public.kitchen_orders;
  v_id text;
  r text;
  v_total numeric;
BEGIN
  -- S1 cliente anonimo (ruolo authenticated) crea l'ordine con la RPC pubblica a 5 parametri: OK, totale dal catalogo
  r := pg_temp.run_as('authenticated', v_cust,
    $q$SELECT public.kitchen_customer_create_order('walrus-main','Fase0',NULL,'[{"item_id":"item-009","quantity":2}]'::jsonb,'takeaway')$q$, true);
  ASSERT r = 'OK', 'S1 create_order cliente anonimo: ' || r;
  SELECT * INTO v_order FROM public.kitchen_orders WHERE customer_id = v_cust ORDER BY created_at DESC LIMIT 1;
  ASSERT v_order.id IS NOT NULL AND v_order.total > 0, 'S1 ordine creato con totale';
  v_id := v_order.id; v_total := v_order.total;
  RAISE NOTICE 'PASS S1 cliente anonimo crea ordine (totale %)', v_total;

  -- S1b stessa cosa con la v3 (percorso app attuale)
  r := pg_temp.run_as('authenticated', v_other,
    $q$SELECT public.kitchen_customer_create_order_v3('walrus-main','Fase0',NULL,'[{"item_id":"item-009","quantity":1}]'::jsonb,'eat_here','counter',gen_random_uuid(),NULL)$q$, true);
  ASSERT r = 'OK', 'S1b create_order_v3: ' || r;
  RAISE NOTICE 'PASS S1b cliente anonimo crea ordine con v3';

  -- S2 senza sessione (ruolo anon): niente creazione ordine
  r := pg_temp.run_as('anon', NULL,
    $q$SELECT public.kitchen_customer_create_order('walrus-main','X',NULL,'[{"item_id":"item-009","quantity":1}]'::jsonb,'takeaway')$q$);
  ASSERT r LIKE 'ERR 42501%', 'S2 anon create_order negato: ' || r;
  RAISE NOTICE 'PASS S2 anon non crea ordini (%)', left(r, 60);

  -- S3 staff aggiorna stato, pronto, nota: OK (come supabaseUpdateOrder)
  r := pg_temp.run_as('authenticated', v_staff,
    format($q$UPDATE public.kitchen_orders SET status='preparing' WHERE id=%L$q$, v_id));
  ASSERT r = 'OK', 'S3a status: ' || r;
  r := pg_temp.run_as('authenticated', v_staff,
    format($q$UPDATE public.kitchen_orders SET staff_note='fase0' WHERE id=%L$q$, v_id));
  ASSERT r = 'OK', 'S3b staff_note: ' || r;
  ASSERT (SELECT status FROM public.kitchen_orders WHERE id=v_id) = 'preparing', 'S3 stato salvato';
  ASSERT (SELECT staff_note FROM public.kitchen_orders WHERE id=v_id) = 'fase0', 'S3 nota salvata';
  RAISE NOTICE 'PASS S3 staff salva stato e nota';

  -- S4 staff NON puo' cambiare totale, sconto, stato pagamento, metodo, paid_at, cliente, locale
  FOREACH r IN ARRAY ARRAY[
    'total = 0.01', 'discount_amount = 5', $c$payment_status = 'paid'$c$, $c$payment_method = 'cash'$c$,
    'paid_at = now()', 'customer_id = NULL', $c$venue_id = 'walrus-natale'$c$, $c$promo_code = 'X'$c$] LOOP
    DECLARE res text;
    BEGIN
      res := pg_temp.run_as('authenticated', v_staff, format('UPDATE public.kitchen_orders SET %s WHERE id=%L', r, v_id));
      ASSERT res LIKE 'ERR 42501%', 'S4 negato ' || r || ': ' || res;
    END;
  END LOOP;
  ASSERT (SELECT total FROM public.kitchen_orders WHERE id=v_id) = v_total, 'S4 totale invariato';
  RAISE NOTICE 'PASS S4 staff non tocca totale/sconto/pagamento/cliente/locale';

  -- S5 nessun INSERT / DELETE diretto, ne' anon ne' authenticated
  r := pg_temp.run_as('authenticated', v_staff,
    $q$INSERT INTO public.kitchen_orders (id, venue_id, total) VALUES ('fake-f0','walrus-main',1)$q$);
  ASSERT r LIKE 'ERR 42501%', 'S5 insert staff: ' || r;
  r := pg_temp.run_as('anon', NULL, $q$INSERT INTO public.kitchen_orders (id, venue_id, total) VALUES ('fake-f0b','walrus-main',1)$q$);
  ASSERT r LIKE 'ERR 42501%', 'S5 insert anon: ' || r;
  r := pg_temp.run_as('authenticated', v_staff, format('DELETE FROM public.kitchen_orders WHERE id=%L', v_id));
  ASSERT r LIKE 'ERR 42501%', 'S5 delete staff: ' || r;
  RAISE NOTICE 'PASS S5 niente insert/delete diretti';

  -- S6 il cliente non aggiorna nemmeno lo stato del proprio ordine (RLS: 0 righe) e non vede quelli altrui
  r := pg_temp.run_as('authenticated', v_cust, format($q$UPDATE public.kitchen_orders SET status='ready' WHERE id=%L$q$, v_id), true);
  ASSERT (SELECT status FROM public.kitchen_orders WHERE id=v_id) = 'preparing', 'S6 cliente non cambia stato (' || r || ')';
  RAISE NOTICE 'PASS S6 cliente non modifica ordini';

  -- S7 incasso al banco dallo staff (RPC SECURITY DEFINER): continua a funzionare e scrive payment_status
  r := pg_temp.run_as('authenticated', v_staff, format($q$SELECT public.kitchen_payment_record_counter(%L,'cash')$q$, v_id));
  ASSERT r = 'OK', 'S7 record_counter staff: ' || r;
  ASSERT (SELECT payment_status FROM public.kitchen_orders WHERE id=v_id) = 'paid', 'S7 pagato via RPC';
  RAISE NOTICE 'PASS S7 incasso al banco via RPC ancora OK';

  -- S8 staff porta l'ordine a pronto: il trigger push (funzione dispatch senza EXECUTE per authenticated) scatta lo stesso
  r := pg_temp.run_as('authenticated', v_staff,
    format($q$UPDATE public.kitchen_orders SET status='ready', ready_at=now() WHERE id=%L$q$, v_id));
  ASSERT r = 'OK', 'S8 ready con trigger dispatch: ' || r;
  RAISE NOTICE 'PASS S8 trigger dispatch scatta senza EXECUTE del chiamante';

  -- S9 anon: RPC di pagamento chiuse; restano is_staff_for_venue e kitchen_natale_stock_left
  r := pg_temp.run_as('anon', NULL, format($q$SELECT public.kitchen_payment_record_cash(%L, 1)$q$, v_id));
  ASSERT r LIKE 'ERR 42501%', 'S9 anon record_cash: ' || r;
  r := pg_temp.run_as('anon', NULL, $q$SELECT public.kitchen_payment_webhook_ingest('sumup','e1',true,'{}'::jsonb)$q$);
  ASSERT r LIKE 'ERR 42501%', 'S9 anon webhook_ingest: ' || r;
  r := pg_temp.run_as('anon', NULL, $q$SELECT public.is_staff_for_venue('walrus-main')$q$);
  ASSERT r = 'OK', 'S9 anon is_staff_for_venue resta: ' || r;
  r := pg_temp.run_as('anon', NULL, $q$SELECT * FROM public.kitchen_natale_stock_left()$q$);
  ASSERT r = 'OK', 'S9 anon stock_left resta: ' || r;
  r := pg_temp.run_as('anon', NULL, $q$SELECT count(*) FROM public.kitchen_menu_items$q$);
  ASSERT r = 'OK', 'S9 anon legge il menu: ' || r;
  RAISE NOTICE 'PASS S9 anon: pagamenti chiusi, menu/scorte/is_staff aperti';

  -- S10 cliente anonimo che prova una RPC staff: la funzione lo respinge dall'interno (invariato)
  r := pg_temp.run_as('authenticated', v_other, format($q$SELECT public.kitchen_payment_record_counter(%L,'cash')$q$, v_id), true);
  ASSERT r LIKE 'ERR%' AND r NOT LIKE 'ERR 42501 permission denied for function%', 'S10 controllo interno: ' || r;
  RAISE NOTICE 'PASS S10 cliente su RPC staff respinto dal controllo interno (%)', left(r, 60);

  -- S11 nessuna SECURITY DEFINER di public eseguibile da anon oltre alle 2 volute
  ASSERT (SELECT array_agg(p.proname ORDER BY p.proname) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
          WHERE n.nspname='public' AND p.prosecdef AND has_function_privilege('anon', p.oid, 'EXECUTE'))
         <@ ARRAY['is_staff_for_venue','kitchen_natale_stock_left']::name[],
         'S11 solo is_staff_for_venue/kitchen_natale_stock_left aperte ad anon';
  RAISE NOTICE 'PASS S11 inventario SECURITY DEFINER anon pulito';
END $$;
