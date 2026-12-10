-- Scenari runtime S1-S7 della migration 20261210120000_kitchen_menu_price_promo_vigilia_v1 (prezzo promo Box Cotechino).
-- Si esegue con run-vigilia-promo-sql.sh (helper fc_test/kp_test gia' caricati) dentro BEGIN ... ROLLBACK.
-- Simulazione dell'ora: le RPC usano now() (fisso per tutta la transazione). Per renderla "dentro/fuori finestra"
-- si sposta la finestra della riga promo rispetto a now() (pg_temp.promo_window); effective_price si prova anche
-- con p_at esplicito sulla riga vera (24/12/2026 Europe/Rome). S8 (rollback) e' in vigilia_promo_rollback_v1.sql.
\set ON_ERROR_STOP 1

UPDATE public.kitchen_service_state SET is_open = true WHERE venue_id = 'walrus-main';

-- Finestra promo relativa a now(): on = dentro, off = nel futuro, at_start = now() e' l'inizio (incluso),
-- at_end = now() e' la fine (esclusa), past = finita da un'ora.
CREATE OR REPLACE FUNCTION pg_temp.promo_window(p_mode text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.kitchen_menu_price_promos SET
    starts_at = CASE p_mode WHEN 'on' THEN now() - interval '1 hour' WHEN 'off' THEN now() + interval '1 day'
                            WHEN 'at_start' THEN now() WHEN 'at_end' THEN now() - interval '1 hour'
                            WHEN 'past' THEN now() - interval '2 hours' END,
    ends_at   = CASE p_mode WHEN 'on' THEN now() + interval '1 hour' WHEN 'off' THEN now() + interval '2 days'
                            WHEN 'at_start' THEN now() + interval '1 hour' WHEN 'at_end' THEN now()
                            WHEN 'past' THEN now() - interval '1 hour' END
  WHERE venue_id = 'walrus-main' AND item_id = 'item-067';
  ASSERT FOUND, 'riga promo presente';
END $$;

-- Ordine come cliente reale (ruolo authenticated). p_fn: 'v2' | 'v3' | '5'. Ritorna id ordine o 'ERR <messaggio>'.
CREATE OR REPLACE FUNCTION pg_temp.ord(p_uid uuid, p_fn text, p_items jsonb, p_lane text DEFAULT 'online', p_slot text DEFAULT NULL)
RETURNS text LANGUAGE plpgsql AS $$
DECLARE o public.kitchen_orders;
BEGIN
  PERFORM fc_test.as_user(p_uid);
  EXECUTE 'SET LOCAL ROLE authenticated';
  IF p_fn = 'v2' THEN
    o := public.kitchen_customer_create_order_v2('walrus-main', 'Vigilia', NULL, p_items, 'takeaway', p_lane, gen_random_uuid());
  ELSIF p_fn = 'v3' THEN
    o := public.kitchen_customer_create_order_v3('walrus-main', 'Vigilia', NULL, p_items, 'takeaway', p_lane, gen_random_uuid(), p_slot);
  ELSE
    o := public.kitchen_customer_create_order('walrus-main', 'Vigilia', NULL, p_items, 'takeaway');
  END IF;
  EXECUTE 'RESET ROLE';
  RETURN o.id;
EXCEPTION WHEN OTHERS THEN
  EXECUTE 'RESET ROLE';
  RETURN 'ERR ' || SQLERRM;
END $$;

CREATE OR REPLACE FUNCTION pg_temp.tot(p_id text) RETURNS numeric LANGUAGE sql AS $$
  SELECT total FROM public.kitchen_orders WHERE id = p_id $$;
CREATE OR REPLACE FUNCTION pg_temp.line_price(p_id text, p_item text) RETURNS numeric LANGUAGE sql AS $$
  SELECT price FROM public.kitchen_order_items WHERE order_id = p_id AND item_id = p_item $$;
CREATE OR REPLACE FUNCTION pg_temp.n_orders() RETURNS bigint LANGUAGE sql AS $$
  SELECT count(*) FROM public.kitchen_orders $$;
CREATE OR REPLACE FUNCTION pg_temp.seq() RETURNS bigint LANGUAGE sql AS $$
  SELECT COALESCE(sum(last_sequence), 0) FROM public.kitchen_service_order_counters $$;

-- S0 premesse -----------------------------------------------------------------------------------------------------
DO $$ DECLARE r record; BEGIN
  SELECT * INTO r FROM public.kitchen_menu_price_promos;
  ASSERT (SELECT count(*) FROM public.kitchen_menu_price_promos) = 1, 'S0 una sola riga promo';
  ASSERT r.venue_id = 'walrus-main' AND r.item_id = 'item-067' AND r.promo_price = 6.00, 'S0 riga item-067 a 6.00';
  ASSERT r.starts_at = timezone('Europe/Rome', '2026-12-24 00:00:00'::timestamp), 'S0 starts_at 24/12 00:00 Roma';
  ASSERT r.ends_at   = timezone('Europe/Rome', '2026-12-25 00:00:00'::timestamp), 'S0 ends_at 25/12 00:00 Roma';
  ASSERT (SELECT price FROM public.kitchen_menu_items WHERE venue_id='walrus-main' AND item_id='item-067') = 8, 'S0 catalogo item-067 = 8';
  ASSERT (SELECT price FROM public.kitchen_menu_items WHERE venue_id='walrus-main' AND item_id='item-009') = 13.9, 'S0 catalogo item-009 = 13.9';
  ASSERT NOT has_table_privilege('authenticated', 'public.kitchen_menu_price_promos', 'SELECT'), 'S0 authenticated non legge la tabella';
  ASSERT NOT has_table_privilege('anon', 'public.kitchen_menu_price_promos', 'SELECT'), 'S0 anon non legge la tabella';
  ASSERT NOT has_function_privilege('authenticated', 'public.kitchen_menu_effective_price(text,text,numeric,timestamptz)', 'EXECUTE'), 'S0 authenticated senza EXECUTE sulla funzione';
  ASSERT NOT has_function_privilege('anon', 'public.kitchen_menu_effective_price(text,text,numeric,timestamptz)', 'EXECUTE'), 'S0 anon senza EXECUTE sulla funzione';
  ASSERT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.kitchen_menu_price_promos'::regclass), 'S0 RLS attiva';
  RAISE NOTICE 'PASS S0 premesse (riga promo, catalogo 8, RLS, nessun accesso anon/authenticated)';
END $$;

-- S1 kitchen_menu_effective_price con p_at esplicito (riga vera) ---------------------------------------------------
DO $$
DECLARE
  f text := 'walrus-main';
  a numeric; b numeric; c numeric; d numeric; e numeric; g numeric; h numeric;
BEGIN
  a := public.kitchen_menu_effective_price(f, 'item-067', 8, timezone('Europe/Rome', '2026-12-23 23:59:59'::timestamp));
  b := public.kitchen_menu_effective_price(f, 'item-067', 8, timezone('Europe/Rome', '2026-12-24 00:00:00'::timestamp));
  c := public.kitchen_menu_effective_price(f, 'item-067', 8, timezone('Europe/Rome', '2026-12-24 23:59:59.999'::timestamp));
  d := public.kitchen_menu_effective_price(f, 'item-067', 8, timezone('Europe/Rome', '2026-12-25 00:00:00'::timestamp));
  e := public.kitchen_menu_effective_price(f, 'item-009', 13.9, timezone('Europe/Rome', '2026-12-24 12:00:00'::timestamp));
  g := public.kitchen_menu_effective_price('altro-venue', 'item-067', 8, timezone('Europe/Rome', '2026-12-24 12:00:00'::timestamp));
  h := public.kitchen_menu_effective_price(f, 'item-067', 8);   -- p_at = now() = oggi (10/12 o comunque prima del 24)
  RAISE NOTICE 'EVID S1 23/12 23:59:59=% | 24/12 00:00=% | 24/12 23:59:59.999=% | 25/12 00:00=% | altro item=% | altro venue=% | now()=%',
    a, b, c, d, e, g, h;
  ASSERT a = 8,    'S1 23/12 23:59:59 Roma = 8';
  ASSERT b = 6,    'S1 24/12 00:00 Roma = 6 (inizio incluso)';
  ASSERT c = 6,    'S1 24/12 23:59:59.999 Roma = 6';
  ASSERT d = 8,    'S1 25/12 00:00 Roma = 8 (fine esclusa)';
  ASSERT e = 13.9, 'S1 altro item = prezzo base';
  ASSERT g = 8,    'S1 altro venue = prezzo base';
  ASSERT public.kitchen_menu_effective_price(f, 'item-067', 8, '2026-12-23 23:00:00+00') = 6, 'S1 anche in UTC (23:00Z del 23 = 00:00 Roma)';
  ASSERT public.kitchen_menu_effective_price(f, 'item-067', 8, '2026-12-23 22:59:59+00') = 8, 'S1 22:59:59Z = ancora 8';
  ASSERT public.kitchen_menu_effective_price(f, 'item-067', NULL, '2026-12-24 12:00:00+01') = 6, 'S1 promo vince anche con base NULL';
  ASSERT public.kitchen_menu_effective_price(f, 'item-009', NULL) IS NULL, 'S1 base NULL senza promo = NULL';
  RAISE NOTICE 'PASS S1 effective_price ai bordi della finestra (Roma e UTC)';
END $$;

-- S2 ordine v2 con promo attiva + pagamento ----------------------------------------------------------------------
DO $$
DECLARE
  u uuid := fc_test.new_user(); o text; oid text; att public.kitchen_payments; r text;
BEGIN
  PERFORM pg_temp.promo_window('on');
  o := pg_temp.ord(u, 'v2', '[{"item_id":"item-067","quantity":2},{"item_id":"item-009","quantity":1}]'::jsonb, 'online');
  ASSERT o NOT LIKE 'ERR%', 'S2 ordine creato: ' || o;
  RAISE NOTICE 'EVID S2 righe item-067=% item-009=% totale=%', pg_temp.line_price(o, 'item-067'), pg_temp.line_price(o, 'item-009'), pg_temp.tot(o);
  ASSERT pg_temp.line_price(o, 'item-067') = 6, 'S2 riga item-067 a 6';
  ASSERT pg_temp.line_price(o, 'item-009') = 13.9, 'S2 riga item-009 al prezzo di catalogo';
  ASSERT pg_temp.tot(o) = 25.9, 'S2 totale = 2*6 + 13.9';
  ASSERT pg_temp.tot(o) = (SELECT sum(quantity * price) FROM public.kitchen_order_items WHERE order_id = o), 'S2 totale = somma righe';
  -- attempt con importo sbagliato (16, prezzo vecchio 29.9): rifiutato; importo giusto: passa
  PERFORM fc_test.as_user(u);
  r := kp_test.try(format('SELECT public.kitchen_payment_attempt_start(%L, ''app'', ''sumup'', ''sumup_online'', 16, %L)', o, gen_random_uuid()::text));
  ASSERT r = 'ERR amount_mismatch', 'S2 attempt con 16 rifiutato, esito: ' || r;
  r := kp_test.try(format('SELECT public.kitchen_payment_attempt_start(%L, ''app'', ''sumup'', ''sumup_online'', 29.9, %L)', o, gen_random_uuid()::text));
  ASSERT r = 'ERR amount_mismatch', 'S2 attempt col prezzo vecchio 29.9 rifiutato, esito: ' || r;
  att := public.kitchen_payment_attempt_start(o, 'app', 'sumup', 'sumup_online', pg_temp.tot(o), gen_random_uuid()::text);
  ASSERT att.amount = 25.9 AND att.status = 'initiated', 'S2 attempt a 25.9 creato';
  RAISE NOTICE 'EVID S2 attempt 16=amount_mismatch, 29.9=amount_mismatch, % = % (%)', pg_temp.tot(o), att.status, att.amount;
  RAISE NOTICE 'PASS S2 v2 promo attiva: righe a 6, totale 25.9, attempt coerente col totale';
END $$;

-- S3 ordine v2 con promo NON attiva -------------------------------------------------------------------------------
DO $$
DECLARE u uuid := fc_test.new_user(); o text; m text;
BEGIN
  FOREACH m IN ARRAY ARRAY['off', 'past', 'at_end'] LOOP
    PERFORM pg_temp.promo_window(m);
    o := pg_temp.ord(u, 'v2', '[{"item_id":"item-067","quantity":2},{"item_id":"item-009","quantity":1}]'::jsonb, 'counter');
    ASSERT o NOT LIKE 'ERR%', 'S3 ' || m || ' ordine creato: ' || o;
    ASSERT pg_temp.line_price(o, 'item-067') = 8, 'S3 ' || m || ' riga a 8';
    ASSERT pg_temp.tot(o) = 29.9, 'S3 ' || m || ' totale 29.9';
  END LOOP;
  -- bordo di inizio: now() = starts_at -> promo attiva (inizio incluso)
  PERFORM pg_temp.promo_window('at_start');
  o := pg_temp.ord(u, 'v2', '[{"item_id":"item-067","quantity":1}]'::jsonb, 'counter');
  ASSERT pg_temp.line_price(o, 'item-067') = 6 AND pg_temp.tot(o) = 6, 'S3 at_start: now()=starts_at -> 6';
  RAISE NOTICE 'PASS S3 promo off/past/fine-esclusa = 8 (totale 29.9), inizio incluso = 6';
END $$;

-- S4 guard price_changed -------------------------------------------------------------------------------------------
DO $$
DECLARE
  u uuid := fc_test.new_user(); o text; n0 bigint; s0 bigint;
BEGIN
  PERFORM pg_temp.promo_window('on');
  n0 := pg_temp.n_orders(); s0 := pg_temp.seq();
  -- promo attiva, price 8 -> price_changed, nessun ordine, contatore intatto
  o := pg_temp.ord(u, 'v2', '[{"item_id":"item-067","quantity":1,"price":8}]'::jsonb);
  ASSERT o = 'ERR price_changed', 'S4a promo attiva price 8 -> price_changed, esito: ' || o;
  ASSERT pg_temp.n_orders() = n0 AND pg_temp.seq() = s0, 'S4a nessun ordine, contatore intatto';
  -- price 6 -> ok; 6.0 / 6.00 -> ok (confronto numerico)
  o := pg_temp.ord(u, 'v2', '[{"item_id":"item-067","quantity":1,"price":6}]'::jsonb);
  ASSERT o NOT LIKE 'ERR%' AND pg_temp.tot(o) = 6, 'S4b price 6 ok a 6, esito: ' || o;
  o := pg_temp.ord(u, 'v2', '[{"item_id":"item-067","quantity":1,"price":6.00}]'::jsonb);
  ASSERT o NOT LIKE 'ERR%' AND pg_temp.tot(o) = 6, 'S4b2 price 6.00 ok, esito: ' || o;
  -- senza price -> ok a 6
  o := pg_temp.ord(u, 'v2', '[{"item_id":"item-067","quantity":1}]'::jsonb);
  ASSERT o NOT LIKE 'ERR%' AND pg_temp.tot(o) = 6, 'S4c senza price ok a 6, esito: ' || o;
  -- price non numerico ("6" stringa, null, bool) -> ok a 6 (ignorato come prima)
  o := pg_temp.ord(u, 'v2', '[{"item_id":"item-067","quantity":1,"price":"6"}]'::jsonb);
  ASSERT o NOT LIKE 'ERR%' AND pg_temp.tot(o) = 6, 'S4d price "6" stringa ok a 6, esito: ' || o;
  o := pg_temp.ord(u, 'v2', '[{"item_id":"item-067","quantity":1,"price":null}]'::jsonb);
  ASSERT o NOT LIKE 'ERR%' AND pg_temp.tot(o) = 6, 'S4d2 price null ok a 6, esito: ' || o;
  o := pg_temp.ord(u, 'v2', '[{"item_id":"item-067","quantity":1,"price":"8"}]'::jsonb);
  ASSERT o NOT LIKE 'ERR%' AND pg_temp.tot(o) = 6, 'S4d3 price "8" stringa ignorato, ok a 6, esito: ' || o;
  -- riga mista: un item con promo (6 giusto) + uno senza promo con price truccato -> ok, prezzo di catalogo
  o := pg_temp.ord(u, 'v2', '[{"item_id":"item-067","quantity":1,"price":6},{"item_id":"item-009","quantity":1,"price":0.01}]'::jsonb);
  ASSERT o NOT LIKE 'ERR%' AND pg_temp.tot(o) = 19.9 AND pg_temp.line_price(o, 'item-009') = 13.9, 'S4e misto: catalogo per item-009, esito: ' || o;
  -- riga mista con item-067 a 8 (stantio) + item senza promo corretto -> price_changed
  o := pg_temp.ord(u, 'v2', '[{"item_id":"item-009","quantity":1,"price":13.9},{"item_id":"item-067","quantity":1,"price":8}]'::jsonb);
  ASSERT o = 'ERR price_changed', 'S4f misto con item-067 stantio -> price_changed, esito: ' || o;
  -- item senza promo con price sbagliato (0.01) -> ok col prezzo di catalogo (comportamento invariato)
  o := pg_temp.ord(u, 'v2', '[{"item_id":"item-009","quantity":1,"price":0.01}]'::jsonb);
  ASSERT o NOT LIKE 'ERR%' AND pg_temp.tot(o) = 13.9 AND pg_temp.line_price(o, 'item-009') = 13.9, 'S4g senza promo price 0.01 -> catalogo, esito: ' || o;
  -- price 6 su item-067 con quantita' 0 o negativa: errori di prima, prima del guard
  o := pg_temp.ord(u, 'v2', '[{"item_id":"item-067","quantity":0,"price":8}]'::jsonb);
  ASSERT o = 'ERR invalid_order_items', 'S4h quantita 0 -> invalid_order_items (precede il guard), esito: ' || o;
  -- promo NON attiva, price 6 (carrello aperto il 24, ordine dopo mezzanotte) -> price_changed
  PERFORM pg_temp.promo_window('past');
  n0 := pg_temp.n_orders();
  o := pg_temp.ord(u, 'v2', '[{"item_id":"item-067","quantity":1,"price":6}]'::jsonb);
  ASSERT o = 'ERR price_changed', 'S4i promo non attiva price 6 -> price_changed, esito: ' || o;
  ASSERT pg_temp.n_orders() = n0, 'S4i nessun ordine creato';
  -- promo NON attiva, price 8 -> ok a 8
  o := pg_temp.ord(u, 'v2', '[{"item_id":"item-067","quantity":1,"price":8}]'::jsonb);
  ASSERT o NOT LIKE 'ERR%' AND pg_temp.tot(o) = 8, 'S4j promo non attiva price 8 ok a 8, esito: ' || o;
  -- stessi esiti sulla 5-arg (cassa) e sulla v3
  o := pg_temp.ord(u, '5', '[{"item_id":"item-067","quantity":1,"price":6}]'::jsonb);
  ASSERT o = 'ERR price_changed', 'S4k 5-arg promo non attiva price 6 -> price_changed, esito: ' || o;
  PERFORM pg_temp.promo_window('on');
  o := pg_temp.ord(u, '5', '[{"item_id":"item-067","quantity":1,"price":8}]'::jsonb);
  ASSERT o = 'ERR price_changed', 'S4l 5-arg promo attiva price 8 -> price_changed, esito: ' || o;
  o := pg_temp.ord(u, 'v3', '[{"item_id":"item-067","quantity":1,"price":8}]'::jsonb);
  ASSERT o = 'ERR price_changed', 'S4m v3 promo attiva price 8 -> price_changed (via v2), esito: ' || o;
  RAISE NOTICE 'PASS S4 guard price_changed (13 casi: attiva/non attiva, numerico/non numerico/assente, item senza promo, misto, 5-arg, v3)';
END $$;

-- S5 ordine 5 argomenti (cassa assistita) --------------------------------------------------------------------------
DO $$
DECLARE u uuid := fc_test.new_user(); o text;
BEGIN
  PERFORM pg_temp.promo_window('on');
  o := pg_temp.ord(u, '5', '[{"item_id":"item-067","quantity":2},{"item_id":"item-009","quantity":1}]'::jsonb);
  ASSERT o NOT LIKE 'ERR%', 'S5 attiva: ordine creato: ' || o;
  ASSERT pg_temp.line_price(o, 'item-067') = 6 AND pg_temp.tot(o) = 25.9, 'S5 attiva: righe a 6, totale 25.9';
  PERFORM pg_temp.promo_window('off');
  o := pg_temp.ord(u, '5', '[{"item_id":"item-067","quantity":2},{"item_id":"item-009","quantity":1}]'::jsonb);
  ASSERT o NOT LIKE 'ERR%', 'S5 non attiva: ordine creato: ' || o;
  ASSERT pg_temp.line_price(o, 'item-067') = 8 AND pg_temp.tot(o) = 29.9, 'S5 non attiva: righe a 8, totale 29.9';
  RAISE NOTICE 'PASS S5 5-arg: attiva 25.9, non attiva 29.9';
END $$;

-- S7 v3 con pickup slot -> delega alla v2 ---------------------------------------------------------------------------
DO $$
DECLARE
  u uuid := fc_test.new_user(); o text; now_rome time := timezone('Europe/Rome', now())::time;
BEGIN
  IF now_rome > time '22:20' THEN
    RAISE NOTICE 'NOT_VERIFIED S7 slot 22:30 gia'' passato (ora Roma %): rilanciare prima delle 22:20', now_rome;
    RETURN;
  END IF;
  PERFORM pg_temp.promo_window('on');
  o := pg_temp.ord(u, 'v3', '[{"item_id":"item-067","quantity":2},{"item_id":"item-009","quantity":1}]'::jsonb, 'online', '22:30');
  ASSERT o NOT LIKE 'ERR%', 'S7 v3 attiva: ordine creato: ' || o;
  ASSERT (SELECT pickup_slot FROM public.kitchen_orders WHERE id = o) = '22:30', 'S7 pickup_slot scritto';
  ASSERT pg_temp.line_price(o, 'item-067') = 6 AND pg_temp.tot(o) = 25.9, 'S7 v3 attiva: 6 / 25.9';
  PERFORM pg_temp.promo_window('off');
  o := pg_temp.ord(u, 'v3', '[{"item_id":"item-067","quantity":2},{"item_id":"item-009","quantity":1}]'::jsonb, 'online', '22:30');
  ASSERT pg_temp.line_price(o, 'item-067') = 8 AND pg_temp.tot(o) = 29.9, 'S7 v3 non attiva: 8 / 29.9';
  RAISE NOTICE 'PASS S7 v3 con pickup 22:30 delega alla v2: attiva 25.9, non attiva 29.9';
END $$;

-- S6 ordini creati prima restano com'erano -------------------------------------------------------------------------
DO $$
DECLARE
  u uuid := fc_test.new_user(); a text; b text; snap_a jsonb; snap_all text;
BEGIN
  PERFORM pg_temp.promo_window('off');
  a := pg_temp.ord(u, 'v2', '[{"item_id":"item-067","quantity":3}]'::jsonb, 'counter');
  ASSERT pg_temp.tot(a) = 24, 'S6 ordine A a 8 (3 x 8 = 24)';
  snap_a := (SELECT jsonb_agg(to_jsonb(i) ORDER BY i.id) FROM public.kitchen_order_items i WHERE i.order_id = a);
  snap_all := (SELECT md5(string_agg(to_jsonb(i)::text, '' ORDER BY i.order_id, i.item_id)) FROM public.kitchen_order_items i WHERE i.order_id = a);
  PERFORM pg_temp.promo_window('on');
  b := pg_temp.ord(u, 'v2', '[{"item_id":"item-067","quantity":3}]'::jsonb, 'counter');
  ASSERT pg_temp.tot(b) = 18, 'S6 ordine B dentro finestra a 6 (3 x 6 = 18)';
  PERFORM pg_temp.promo_window('past');
  ASSERT pg_temp.tot(a) = 24 AND pg_temp.line_price(a, 'item-067') = 8, 'S6 A ancora 8 / 24';
  ASSERT pg_temp.tot(b) = 18 AND pg_temp.line_price(b, 'item-067') = 6, 'S6 B ancora 6 / 18 dopo la fine finestra';
  ASSERT snap_a = (SELECT jsonb_agg(to_jsonb(i) ORDER BY i.id) FROM public.kitchen_order_items i WHERE i.order_id = a), 'S6 righe di A byte-identiche';
  -- eliminare la promo (rollback livello 1) non tocca nessun ordine
  DELETE FROM public.kitchen_menu_price_promos;
  ASSERT pg_temp.tot(a) = 24 AND pg_temp.tot(b) = 18, 'S6 DELETE promo non tocca ordini esistenti';
  b := pg_temp.ord(u, 'v2', '[{"item_id":"item-067","quantity":1}]'::jsonb, 'counter');
  ASSERT b NOT LIKE 'ERR%' AND pg_temp.tot(b) = 8, 'S6 senza righe promo = 8 (rollback veloce livello 1), esito: ' || b;
  RAISE NOTICE 'PASS S6 ordini precedenti invariati (A=24 a 8, B=18 a 6), DELETE promo -> tutto a 8';
END $$;
