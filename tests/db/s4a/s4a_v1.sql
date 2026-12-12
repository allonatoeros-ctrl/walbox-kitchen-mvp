-- Scenari runtime S4a (RPC di pagamento server-only) con RUOLI REALI (SET LOCAL ROLE): i GRANT sono verificati davvero.
-- Si esegue con run-s4a-sql.sh dentro BEGIN ... ROLLBACK, su un DB locale con TUTTE le migration applicate.
-- Parti:
--   N  negativi: le 10 RPC server-only negate (42501) a cliente anonimo, staff (entrambi `authenticated`) e anon;
--   P  permessi: service_role le esegue; le RPC chiamate dai client restano eseguibili da authenticated;
--   F  flussi completi con i ruoli che usa l'app (cliente/staff = authenticated, api/ = service_role):
--      F1 checkout online + webhook + confirm, F2 rimborso riuscito, F3 rimborso fallito, F4 checkout fallito + retry,
--      F5 staff "passa al banco" + incasso al banco, F6 cliente "paga al banco" (switch di sistema), F7 sweep abbandono.
\set ON_ERROR_STOP 1

UPDATE public.kitchen_service_state SET is_open = true WHERE venue_id = 'walrus-main';

-- Esegue p_sql come p_role (claim coerente); ritorna 'OK <prima colonna>' oppure 'ERR <sqlstate> <messaggio>'.
CREATE OR REPLACE FUNCTION pg_temp.run_as(p_role text, p_uid uuid, p_sql text, p_anon boolean DEFAULT false)
RETURNS text LANGUAGE plpgsql AS $$
DECLARE v text;
BEGIN
  IF p_uid IS NULL THEN
    PERFORM set_config('request.jwt.claims', jsonb_build_object('role', p_role)::text, false);
  ELSE
    PERFORM fc_test.as_user(p_uid, p_role, p_anon);
  END IF;
  EXECUTE format('SET LOCAL ROLE %I', p_role);
  EXECUTE p_sql INTO v;
  EXECUTE 'RESET ROLE';
  RETURN 'OK ' || coalesce(v, '');
EXCEPTION WHEN OTHERS THEN
  EXECUTE 'RESET ROLE';
  RETURN 'ERR ' || SQLSTATE || ' ' || SQLERRM;
END $$;

CREATE OR REPLACE FUNCTION pg_temp.ok(p_res text, p_label text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  IF p_res NOT LIKE 'OK%' THEN RAISE EXCEPTION '% -> %', p_label, p_res; END IF;
  RETURN substr(p_res, 4);
END $$;

-- Le 10 firme ristrette da S4a, con argomenti fittizi: il controllo del permesso avviene prima del corpo.
CREATE TEMP TABLE s4a_server_only(sig text, call text) ON COMMIT DROP;
INSERT INTO s4a_server_only VALUES
  ('kitchen_payment_webhook_ingest(text,text,boolean,jsonb)', $q$SELECT (public.kitchen_payment_webhook_ingest('sumup','s4a-x',true,'{}'::jsonb)).id::text$q$),
  ('kitchen_payment_attempt_claim_checkout(uuid)',            $q$SELECT (public.kitchen_payment_attempt_claim_checkout(gen_random_uuid())).id::text$q$),
  ('kitchen_payment_attempt_set_provider_ref(uuid,text)',     $q$SELECT (public.kitchen_payment_attempt_set_provider_ref(gen_random_uuid(),'x')).id::text$q$),
  ('kitchen_payment_refund_claim_provider_call(uuid)',        $q$SELECT (public.kitchen_payment_refund_claim_provider_call(gen_random_uuid())).id::text$q$),
  ('kitchen_payment_refund_confirm(uuid,text,jsonb)',         $q$SELECT (public.kitchen_payment_refund_confirm(gen_random_uuid(),'x','{}'::jsonb)).id::text$q$),
  ('kitchen_payment_refund_fail(uuid,text,jsonb)',            $q$SELECT (public.kitchen_payment_refund_fail(gen_random_uuid(),'x','{}'::jsonb)).id::text$q$),
  ('kitchen_payment_confirm(uuid,text,jsonb)',                $q$SELECT (public.kitchen_payment_confirm(gen_random_uuid(),'x','{}'::jsonb)).id::text$q$),
  ('kitchen_order_mark_payment_abandoned(text)',              $q$SELECT (public.kitchen_order_mark_payment_abandoned('s4a-none')).id$q$),
  ('kitchen_order_log_online_abandon_stuck(text,text)',       $q$SELECT public.kitchen_order_log_online_abandon_stuck('s4a-none','x')::text$q$),
  ('kitchen_order_switch_to_counter_system(text,uuid)',       $q$SELECT (public.kitchen_order_switch_to_counter_system('s4a-none',gen_random_uuid())).id$q$);
GRANT SELECT ON s4a_server_only TO PUBLIC;

DO $$
DECLARE
  v_staff uuid := fc_test.new_staff();
  v_cust  uuid := fc_test.new_user(true);
  rec record;
  r text;
  n int := 0;
BEGIN
  -- N1-N3: ogni RPC ristretta negata a cliente anonimo, staff e anon, con 42501 sul permesso (non sul corpo)
  FOR rec IN SELECT * FROM s4a_server_only LOOP
    -- 42501 con il nome della funzione nel messaggio = permesso negato da Postgres (indipendente dalla lingua),
    -- non un errore sollevato dal corpo (es. 'service_role_only', P0001).
    r := pg_temp.run_as('authenticated', v_cust, rec.call, true);
    ASSERT r LIKE 'ERR 42501 %' AND position(split_part(rec.sig, '(', 1) IN r) > 0, 'N1 cliente anonimo ' || rec.sig || ': ' || r;
    r := pg_temp.run_as('authenticated', v_staff, rec.call);
    ASSERT r LIKE 'ERR 42501 %' AND position(split_part(rec.sig, '(', 1) IN r) > 0, 'N2 staff ' || rec.sig || ': ' || r;
    r := pg_temp.run_as('anon', NULL, rec.call);
    ASSERT r LIKE 'ERR 42501 %' AND position(split_part(rec.sig, '(', 1) IN r) > 0, 'N3 anon ' || rec.sig || ': ' || r;
    n := n + 1;
  END LOOP;
  ASSERT n = 10, 'N attese 10 firme, trovate ' || n;
  RAISE NOTICE 'PASS N1-N3 10 RPC server-only negate (42501) a cliente anonimo, staff e anon';

  -- P1: service_role ha EXECUTE su tutte e 10; nessun altro ruolo client
  FOR rec IN SELECT * FROM s4a_server_only LOOP
    ASSERT has_function_privilege('service_role', ('public.' || rec.sig)::regprocedure, 'EXECUTE'), 'P1 service_role ' || rec.sig;
    ASSERT NOT has_function_privilege('authenticated', ('public.' || rec.sig)::regprocedure, 'EXECUTE'), 'P1 authenticated ' || rec.sig;
    ASSERT NOT has_function_privilege('anon', ('public.' || rec.sig)::regprocedure, 'EXECUTE'), 'P1 anon ' || rec.sig;
  END LOOP;
  RAISE NOTICE 'PASS P1 service_role esegue le 10, authenticated/anon no';

  -- P2: le RPC chiamate dai client restano eseguibili da authenticated
  ASSERT (SELECT bool_and(has_function_privilege('authenticated', s::regprocedure, 'EXECUTE')) FROM unnest(ARRAY[
    'public.is_staff_for_venue(text)',
    'public.kitchen_payment_refund(text,text)',
    'public.kitchen_order_cancel_with_payment_attempt(text,text)',
    'public.kitchen_payment_attempt_close_unpaid(uuid,text)',
    'public.kitchen_payment_record_counter(text,text)',
    'public.kitchen_reconciliation_resolve(uuid,text,text,text)',
    'public.kitchen_customer_create_order(text,text,text,jsonb)',
    'public.kitchen_customer_create_order(text,text,text,jsonb,text)',
    'public.kitchen_customer_create_order_v2(text,text,text,jsonb,text,text,uuid)',
    'public.kitchen_customer_create_order_v3(text,text,text,jsonb,text,text,uuid,text)',
    'public.kitchen_payment_attempt_start(text,text,text,text,numeric,text)',
    'public.kitchen_promo_pass_redeem_for_order(text,text)',
    'public.kitchen_payment_record_cash(text,numeric)',
    'public.kitchen_payment_fail(uuid,text,jsonb)',
    'public.kitchen_order_cancel(text,text)']) s), 'P2 RPC client ancora eseguibili da authenticated';
  RAISE NOTICE 'PASS P2 RPC usate dai client invariate per authenticated';

  -- P3: inventario delle 14 kitchen_payment_* / kitchen_reconciliation_* eseguibili da authenticated (era 13)
  ASSERT (SELECT array_agg(p.proname::text ORDER BY p.proname) FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
          WHERE ns.nspname = 'public' AND p.prosecdef AND (p.proname LIKE 'kitchen\_payment\_%' OR p.proname LIKE 'kitchen\_reconciliation\_%')
            AND has_function_privilege('authenticated', p.oid, 'EXECUTE'))
       = ARRAY['kitchen_payment_attempt_close_unpaid','kitchen_payment_attempt_start','kitchen_payment_fail','kitchen_payment_record_cash',
               'kitchen_payment_record_counter','kitchen_payment_refund','kitchen_reconciliation_resolve'],
       'P3 inventario authenticated inatteso';
  RAISE NOTICE 'PASS P3 delle 14 RPC pagamenti/riconciliazione restano 7 eseguibili da authenticated';
END $$;

-- Flussi completi con i ruoli reali dell'app
DO $$
DECLARE
  v_staff uuid := fc_test.new_staff();
  v_cust  uuid;
  v_order text;
  v_att   uuid;
  v_ref   uuid;
  r text;
  -- Ordine online del cliente anonimo (ruolo authenticated), come src/hooks/useKitchenOrders.js
  c_order constant text := $q$SELECT (public.kitchen_customer_create_order_v3('walrus-main','S4a',NULL,'[{"item_id":"item-009","quantity":1}]'::jsonb,'eat_here','online',gen_random_uuid(),NULL)).id$q$;
  -- Avvio attempt del cliente, come src/hooks/useOrderPaymentFlow.js
  c_start constant text := $q$SELECT (public.kitchen_payment_attempt_start(%L,'app','sumup','sumup_online',(SELECT total FROM public.kitchen_orders WHERE id=%L),gen_random_uuid()::text)).id::text$q$;
BEGIN
  -- F1 checkout online: create-checkout (claim + provider_ref) -> webhook (ingest) -> confirm
  v_cust := fc_test.new_user(true);
  v_order := pg_temp.ok(pg_temp.run_as('authenticated', v_cust, c_order, true), 'F1 crea ordine');
  v_att := pg_temp.ok(pg_temp.run_as('authenticated', v_cust, format(c_start, v_order, v_order), true), 'F1 attempt_start')::uuid;
  PERFORM pg_temp.ok(pg_temp.run_as('service_role', NULL, format($q$SELECT (public.kitchen_payment_attempt_claim_checkout(%L)).id::text$q$, v_att)), 'F1 claim_checkout');
  PERFORM pg_temp.ok(pg_temp.run_as('service_role', NULL, format($q$SELECT (public.kitchen_payment_attempt_set_provider_ref(%L,%L)).id::text$q$, v_att, 'chk-' || v_att)), 'F1 set_provider_ref');
  PERFORM pg_temp.ok(pg_temp.run_as('service_role', NULL, format($q$SELECT (public.kitchen_payment_webhook_ingest('sumup',%L,true,'{"status":"PAID"}'::jsonb)).id::text$q$, 'evt-' || v_att)), 'F1 webhook_ingest');
  PERFORM pg_temp.ok(pg_temp.run_as('service_role', NULL, format($q$SELECT (public.kitchen_payment_confirm(%L,%L,'{"status":"PAID"}'::jsonb)).status$q$, v_att, 'chk-' || v_att)), 'F1 confirm');
  ASSERT (SELECT payment_status FROM public.kitchen_orders WHERE id = v_order) = 'paid', 'F1 ordine pagato';
  ASSERT (SELECT status FROM public.kitchen_payments WHERE id = v_att) = 'succeeded', 'F1 attempt succeeded';
  RAISE NOTICE 'PASS F1 checkout online + webhook + confirm (service_role) -> ordine pagato';

  -- F2 rimborso riuscito: staff avvia (authenticated, come supabaseAsStaff) -> claim + confirm (service_role)
  v_ref := pg_temp.ok(pg_temp.run_as('authenticated', v_staff, format($q$SELECT (public.kitchen_payment_refund(%L,'s4a')).id::text$q$, v_order)), 'F2 refund staff')::uuid;
  PERFORM pg_temp.ok(pg_temp.run_as('service_role', NULL, format($q$SELECT (public.kitchen_payment_refund_claim_provider_call(%L)).id::text$q$, v_ref)), 'F2 refund_claim_provider_call');
  PERFORM pg_temp.ok(pg_temp.run_as('service_role', NULL, format($q$SELECT (public.kitchen_payment_refund_confirm(%L,%L,'{}'::jsonb)).status$q$, v_ref, 'rf-' || v_ref)), 'F2 refund_confirm');
  ASSERT (SELECT status FROM public.kitchen_payments WHERE id = v_ref) = 'succeeded', 'F2 rimborso riuscito';
  RAISE NOTICE 'PASS F2 rimborso: staff avvia, service_role chiude';

  -- F3 rimborso fallito: nuovo ordine pagato, staff avvia, service_role claim + refund_fail
  v_cust := fc_test.new_user(true);
  v_order := pg_temp.ok(pg_temp.run_as('authenticated', v_cust, c_order, true), 'F3 crea ordine');
  v_att := pg_temp.ok(pg_temp.run_as('authenticated', v_cust, format(c_start, v_order, v_order), true), 'F3 attempt_start')::uuid;
  PERFORM pg_temp.ok(pg_temp.run_as('service_role', NULL, format($q$SELECT (public.kitchen_payment_confirm(%L,%L,'{}'::jsonb)).status$q$, v_att, 'chk-' || v_att)), 'F3 confirm');
  v_ref := pg_temp.ok(pg_temp.run_as('authenticated', v_staff, format($q$SELECT (public.kitchen_payment_refund(%L,'s4a')).id::text$q$, v_order)), 'F3 refund staff')::uuid;
  PERFORM pg_temp.ok(pg_temp.run_as('service_role', NULL, format($q$SELECT (public.kitchen_payment_refund_claim_provider_call(%L)).id::text$q$, v_ref)), 'F3 refund_claim_provider_call');
  PERFORM pg_temp.ok(pg_temp.run_as('service_role', NULL, format($q$SELECT (public.kitchen_payment_refund_fail(%L,'s4a','{}'::jsonb)).status$q$, v_ref)), 'F3 refund_fail');
  ASSERT (SELECT status FROM public.kitchen_payments WHERE id = v_ref) = 'failed', 'F3 rimborso fallito registrato';
  RAISE NOTICE 'PASS F3 rimborso fallito registrato da service_role';

  -- F4 checkout fallito + retry del cliente
  v_cust := fc_test.new_user(true);
  v_order := pg_temp.ok(pg_temp.run_as('authenticated', v_cust, c_order, true), 'F4 crea ordine');
  v_att := pg_temp.ok(pg_temp.run_as('authenticated', v_cust, format(c_start, v_order, v_order), true), 'F4 attempt_start')::uuid;
  PERFORM pg_temp.ok(pg_temp.run_as('service_role', NULL, format($q$SELECT (public.kitchen_payment_attempt_claim_checkout(%L)).id::text$q$, v_att)), 'F4 claim');
  PERFORM pg_temp.ok(pg_temp.run_as('service_role', NULL, format($q$SELECT (public.kitchen_payment_fail(%L,'sumup_failed','{}'::jsonb)).status$q$, v_att)), 'F4 fail');
  ASSERT (SELECT status FROM public.kitchen_payments WHERE id = v_att) = 'failed', 'F4 attempt failed';
  v_att := pg_temp.ok(pg_temp.run_as('authenticated', v_cust, format(c_start, v_order, v_order), true), 'F4 retry attempt_start')::uuid;
  PERFORM pg_temp.ok(pg_temp.run_as('service_role', NULL, format($q$SELECT (public.kitchen_payment_confirm(%L,%L,'{}'::jsonb)).status$q$, v_att, 'chk-' || v_att)), 'F4 retry confirm');
  ASSERT (SELECT payment_status FROM public.kitchen_orders WHERE id = v_order) = 'paid', 'F4 pagato al secondo tentativo';
  RAISE NOTICE 'PASS F4 checkout fallito (service_role) + retry del cliente pagato';

  -- F5 staff "passa al banco" (close_unpaid, supabaseAsStaff) + incasso al banco (record_counter)
  v_cust := fc_test.new_user(true);
  -- ordine corsia banco con checkout SumUp aperto dall'app (come scenario P1c)
  v_order := pg_temp.ok(pg_temp.run_as('authenticated', v_cust, replace(c_order, '''online''', '''counter'''), true), 'F5 crea ordine');
  v_att := pg_temp.ok(pg_temp.run_as('authenticated', v_cust, format(c_start, v_order, v_order), true), 'F5 attempt_start')::uuid;
  PERFORM pg_temp.ok(pg_temp.run_as('authenticated', v_staff, format($q$SELECT (public.kitchen_payment_attempt_close_unpaid(%L,'s4a')).status$q$, v_att)), 'F5 close_unpaid staff');
  PERFORM pg_temp.ok(pg_temp.run_as('authenticated', v_staff, format($q$SELECT (public.kitchen_payment_record_counter(%L,'cash')).status$q$, v_order)), 'F5 record_counter staff');
  ASSERT (SELECT payment_status FROM public.kitchen_orders WHERE id = v_order) = 'paid', 'F5 pagato al banco';
  RAISE NOTICE 'PASS F5 staff passa al banco e incassa (authenticated invariato)';

  -- F6 cliente "paga al banco": api/kitchen-customer-switch-to-counter usa la RPC di sistema (service_role)
  v_cust := fc_test.new_user(true);
  v_order := pg_temp.ok(pg_temp.run_as('authenticated', v_cust, c_order, true), 'F6 crea ordine');
  PERFORM pg_temp.ok(pg_temp.run_as('service_role', NULL, format($q$SELECT (public.kitchen_order_switch_to_counter_system(%L,%L)).id$q$, v_order, v_cust)), 'F6 switch_to_counter_system');
  PERFORM pg_temp.ok(pg_temp.run_as('authenticated', v_staff, format($q$SELECT (public.kitchen_payment_record_counter(%L,'card_counter_manual')).status$q$, v_order)), 'F6 record_counter staff');
  ASSERT (SELECT payment_status FROM public.kitchen_orders WHERE id = v_order) = 'paid', 'F6 pagato al banco dopo switch';
  RAISE NOTICE 'PASS F6 cliente passa al banco (service_role) + incasso staff';

  -- F7 sweep abbandono (api/_lib/onlineAbandonSweep.js, service_role): mark_payment_abandoned + log_stuck
  v_cust := fc_test.new_user(true);
  v_order := pg_temp.ok(pg_temp.run_as('authenticated', v_cust, c_order, true), 'F7 crea ordine');
  PERFORM fc_test.backdate(v_order, now() - interval '6 minutes');
  PERFORM pg_temp.ok(pg_temp.run_as('service_role', NULL, format($q$SELECT (public.kitchen_order_mark_payment_abandoned(%L)).status$q$, v_order)), 'F7 mark_payment_abandoned');
  ASSERT (SELECT status FROM public.kitchen_orders WHERE id = v_order) = 'payment_abandoned', 'F7 ordine abbandonato';
  PERFORM pg_temp.ok(pg_temp.run_as('service_role', NULL, format($q$SELECT public.kitchen_order_log_online_abandon_stuck(%L,'s4a')::text$q$, v_order)), 'F7 log_online_abandon_stuck');
  RAISE NOTICE 'PASS F7 sweep abbandono (service_role)';
END $$;
