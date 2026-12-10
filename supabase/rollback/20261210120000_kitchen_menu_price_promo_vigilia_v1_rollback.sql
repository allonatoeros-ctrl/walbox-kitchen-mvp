-- ROLLBACK di 20261210120000_kitchen_menu_price_promo_vigilia_v1.sql
-- NON è una migration (sta fuori da supabase/migrations): si esegue a mano solo su decisione di Eros.
--
-- Livello 1 (consigliato, istantaneo, nessun codice): togliere la promo. Tutto torna a 8 €.
--   DELETE FROM public.kitchen_menu_price_promos WHERE venue_id = 'walrus-main' AND item_id = 'item-067';
--
-- Livello 2 (rollback completo, questo file): ripristina le due RPC con i corpi originali, byte-identici a
-- 20260923130000 (5 argomenti) e 20261012100000 (v2), poi elimina funzione e tabella.
-- Ordini e pagamenti già creati non vengono toccati (il prezzo è scritto nelle righe ordine).
-- Esecuzione: SQL editor Supabase o psql, in un'unica transazione.

BEGIN;

CREATE OR REPLACE FUNCTION public.kitchen_customer_create_order(
  p_venue_id text,
  p_nickname text,
  p_customer_note text,
  p_items jsonb,
  p_fulfillment_type text
)
RETURNS public.kitchen_orders
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_service_day date := timezone('Europe/Rome', now())::date;
  v_sequence integer;
  v_total numeric;
  v_order public.kitchen_orders;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'customer_session_required';
  END IF;
  IF p_venue_id IS NULL OR btrim(p_venue_id) = '' THEN
    RAISE EXCEPTION 'invalid_venue';
  END IF;

  -- KITCHEN_OPEN_CLOSE_V1: nessuna riga per il venue = aperta di default.
  IF EXISTS (
    SELECT 1 FROM public.kitchen_service_state s
    WHERE s.venue_id = p_venue_id AND s.is_open = false
  ) THEN
    RAISE EXCEPTION 'kitchen_closed';
  END IF;

  IF p_nickname IS NULL OR btrim(p_nickname) = '' THEN
    RAISE EXCEPTION 'nickname_required';
  END IF;
  IF jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'order_items_required';
  END IF;
  IF p_fulfillment_type IS NOT NULL AND p_fulfillment_type NOT IN ('eat_here', 'takeaway') THEN
    RAISE EXCEPTION 'invalid_fulfillment_type';
  END IF;

  -- p_items in ingresso puo' contenere solo item_id + quantity, oppure anche
  -- name/price legacy: jsonb_to_recordset proietta solo le colonne dichiarate
  -- qui sotto, quindi eventuali name/price client (incluso un tentativo
  -- price=0.01) non vengono mai letti, ne' per il totale ne' per il catalogo.
  IF EXISTS (
    SELECT 1
    FROM jsonb_to_recordset(p_items) AS line(item_id text, quantity integer)
    LEFT JOIN public.kitchen_menu_items m
      ON m.venue_id = p_venue_id AND m.item_id = line.item_id
    WHERE m.item_id IS NULL
  ) THEN
    RAISE EXCEPTION 'unknown_menu_item';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM jsonb_to_recordset(p_items) AS line(item_id text, quantity integer)
    JOIN public.kitchen_menu_items m
      ON m.venue_id = p_venue_id AND m.item_id = line.item_id
    LEFT JOIN public.kitchen_menu_availability a
      ON a.venue_id = p_venue_id AND a.item_id = line.item_id
    WHERE m.price IS NULL OR COALESCE(a.available, true) = false
  ) THEN
    RAISE EXCEPTION 'item_not_orderable';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM jsonb_to_recordset(p_items) AS line(item_id text, quantity integer)
    WHERE line.quantity IS NULL OR line.quantity < 1
  ) THEN
    RAISE EXCEPTION 'invalid_order_items';
  END IF;

  SELECT sum(line.quantity::numeric * m.price)
  INTO v_total
  FROM jsonb_to_recordset(p_items) AS line(item_id text, quantity integer)
  JOIN public.kitchen_menu_items m
    ON m.venue_id = p_venue_id AND m.item_id = line.item_id;

  INSERT INTO public.kitchen_service_order_counters (venue_id, service_day, last_sequence)
  VALUES (p_venue_id, v_service_day, 1)
  ON CONFLICT (venue_id, service_day)
  DO UPDATE SET last_sequence = public.kitchen_service_order_counters.last_sequence + 1,
                updated_at = now()
  RETURNING last_sequence INTO v_sequence;

  -- table_id resta sempre NULL: NO TABLES invariato, fulfillment_type non porta mai con se' un
  -- numero tavolo in nessuna forma (decisione di prodotto approvata).
  INSERT INTO public.kitchen_orders (
    id, order_code, venue_id, table_id, nickname, customer_id,
    status, customer_note, total, payment_status, payment_method, service_day, service_sequence,
    fulfillment_type
  ) VALUES (
    'order-' || gen_random_uuid()::text,
    public.kitchen_format_operational_code(v_sequence),
    p_venue_id,
    NULL,
    btrim(p_nickname),
    auth.uid(),
    'pending_counter_payment',
    NULLIF(btrim(p_customer_note), ''),
    v_total,
    'pending_counter_payment',
    NULL,
    v_service_day,
    v_sequence,
    p_fulfillment_type
  )
  RETURNING * INTO v_order;

  -- name/price scritti sempre dal catalogo (m.name/m.price), mai da p_items:
  -- anche un client legacy che manda ancora name/price vede quei campi
  -- ignorati e sovrascritti dai valori server-side.
  INSERT INTO public.kitchen_order_items (order_id, venue_id, item_id, name, quantity, price)
  SELECT v_order.id, v_order.venue_id, line.item_id, m.name, line.quantity, m.price
  FROM jsonb_to_recordset(p_items) AS line(item_id text, quantity integer)
  JOIN public.kitchen_menu_items m
    ON m.venue_id = p_venue_id AND m.item_id = line.item_id;

  RETURN v_order;
END;
$function$;

REVOKE ALL ON FUNCTION public.kitchen_customer_create_order(text, text, text, jsonb, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.kitchen_customer_create_order(text, text, text, jsonb, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.kitchen_customer_create_order_v2(
  p_venue_id text,
  p_nickname text,
  p_customer_note text,
  p_items jsonb,
  p_fulfillment_type text,
  p_payment_lane text,
  p_client_request_id uuid DEFAULT NULL
)
RETURNS public.kitchen_orders
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_service_day date := timezone('Europe/Rome', now())::date;
  v_sequence integer;
  v_total numeric;
  v_order public.kitchen_orders;
  v_status text;
  v_payment_status text;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'customer_session_required';
  END IF;
  IF p_payment_lane IS NULL OR p_payment_lane NOT IN ('counter', 'online') THEN
    RAISE EXCEPTION 'invalid_payment_lane';
  END IF;

  -- Doppio tap / retry di rete: stesso cliente + stesso client_request_id = stesso ordine, anche se
  -- nel frattempo la cucina ha chiuso o un piatto è finito (l'ordine esiste già). Vince il primo:
  -- corsia, piatti e note della seconda chiamata vengono ignorati.
  IF p_client_request_id IS NOT NULL THEN
    SELECT * INTO v_order
    FROM public.kitchen_orders
    WHERE customer_id = auth.uid() AND client_request_id = p_client_request_id;
    IF FOUND THEN
      IF v_order.venue_id IS DISTINCT FROM p_venue_id THEN
        RAISE EXCEPTION 'client_request_id_conflict';
      END IF;
      RETURN v_order;
    END IF;
  END IF;

  IF p_venue_id IS NULL OR btrim(p_venue_id) = '' THEN
    RAISE EXCEPTION 'invalid_venue';
  END IF;

  -- KITCHEN_OPEN_CLOSE_V1: nessuna riga per il venue = aperta di default.
  IF EXISTS (
    SELECT 1 FROM public.kitchen_service_state s
    WHERE s.venue_id = p_venue_id AND s.is_open = false
  ) THEN
    RAISE EXCEPTION 'kitchen_closed';
  END IF;

  IF p_nickname IS NULL OR btrim(p_nickname) = '' THEN
    RAISE EXCEPTION 'nickname_required';
  END IF;
  IF jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'order_items_required';
  END IF;
  IF p_fulfillment_type IS NOT NULL AND p_fulfillment_type NOT IN ('eat_here', 'takeaway') THEN
    RAISE EXCEPTION 'invalid_fulfillment_type';
  END IF;

  -- Stesse guardie di catalogo della v1 (20260923130000): name/price del client mai letti.
  IF EXISTS (
    SELECT 1
    FROM jsonb_to_recordset(p_items) AS line(item_id text, quantity integer)
    LEFT JOIN public.kitchen_menu_items m
      ON m.venue_id = p_venue_id AND m.item_id = line.item_id
    WHERE m.item_id IS NULL
  ) THEN
    RAISE EXCEPTION 'unknown_menu_item';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM jsonb_to_recordset(p_items) AS line(item_id text, quantity integer)
    JOIN public.kitchen_menu_items m
      ON m.venue_id = p_venue_id AND m.item_id = line.item_id
    LEFT JOIN public.kitchen_menu_availability a
      ON a.venue_id = p_venue_id AND a.item_id = line.item_id
    WHERE m.price IS NULL OR COALESCE(a.available, true) = false
  ) THEN
    RAISE EXCEPTION 'item_not_orderable';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM jsonb_to_recordset(p_items) AS line(item_id text, quantity integer)
    WHERE line.quantity IS NULL OR line.quantity < 1
  ) THEN
    RAISE EXCEPTION 'invalid_order_items';
  END IF;

  SELECT sum(line.quantity::numeric * m.price)
  INTO v_total
  FROM jsonb_to_recordset(p_items) AS line(item_id text, quantity integer)
  JOIN public.kitchen_menu_items m
    ON m.venue_id = p_venue_id AND m.item_id = line.item_id;

  -- T1: POP nasce con payment_status NULL; la conferma scrive 'paid', lo switch scrive PCP.
  IF p_payment_lane = 'online' THEN
    v_status := 'pending_online_payment';
    v_payment_status := NULL;
  ELSE
    v_status := 'pending_counter_payment';
    v_payment_status := 'pending_counter_payment';
  END IF;

  -- Contatore + ordine + righe in un sotto-blocco: se due chiamate concorrenti con lo stesso
  -- client_request_id passano entrambe il controllo sopra, la seconda prende unique_violation
  -- sull'indice di S2, il suo incremento del contatore viene annullato (nessun buco nei codici) e
  -- restituisce l'ordine della prima.
  BEGIN
    INSERT INTO public.kitchen_service_order_counters (venue_id, service_day, last_sequence)
    VALUES (p_venue_id, v_service_day, 1)
    ON CONFLICT (venue_id, service_day)
    DO UPDATE SET last_sequence = public.kitchen_service_order_counters.last_sequence + 1,
                  updated_at = now()
    RETURNING last_sequence INTO v_sequence;

    INSERT INTO public.kitchen_orders (
      id, order_code, venue_id, table_id, nickname, customer_id,
      status, customer_note, total, payment_status, payment_method, service_day, service_sequence,
      fulfillment_type, client_request_id
    ) VALUES (
      'order-' || gen_random_uuid()::text,
      public.kitchen_format_operational_code(v_sequence),
      p_venue_id,
      NULL,
      btrim(p_nickname),
      auth.uid(),
      v_status,
      NULLIF(btrim(p_customer_note), ''),
      v_total,
      v_payment_status,
      NULL,
      v_service_day,
      v_sequence,
      p_fulfillment_type,
      p_client_request_id
    )
    RETURNING * INTO v_order;

    INSERT INTO public.kitchen_order_items (order_id, venue_id, item_id, name, quantity, price)
    SELECT v_order.id, v_order.venue_id, line.item_id, m.name, line.quantity, m.price
    FROM jsonb_to_recordset(p_items) AS line(item_id text, quantity integer)
    JOIN public.kitchen_menu_items m
      ON m.venue_id = p_venue_id AND m.item_id = line.item_id;
  EXCEPTION WHEN unique_violation THEN
    IF p_client_request_id IS NULL THEN
      RAISE;
    END IF;
    SELECT * INTO v_order
    FROM public.kitchen_orders
    WHERE customer_id = auth.uid() AND client_request_id = p_client_request_id;
    IF NOT FOUND THEN
      RAISE; -- unique_violation di un altro vincolo: non è un doppio tap
    END IF;
    IF v_order.venue_id IS DISTINCT FROM p_venue_id THEN
      RAISE EXCEPTION 'client_request_id_conflict';
    END IF;
  END;

  RETURN v_order;
END;
$function$;

REVOKE ALL ON FUNCTION public.kitchen_customer_create_order_v2(text, text, text, jsonb, text, text, uuid) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.kitchen_customer_create_order_v2(text, text, text, jsonb, text, text, uuid) FROM anon;
GRANT EXECUTE ON FUNCTION public.kitchen_customer_create_order_v2(text, text, text, jsonb, text, text, uuid) TO authenticated;

DROP FUNCTION IF EXISTS public.kitchen_menu_effective_price(text, text, numeric, timestamptz);
DROP TABLE IF EXISTS public.kitchen_menu_price_promos;

-- Dopo il rollback completo, per riallineare il ledger delle migration (solo se si vuole rifarla da zero):
--   npx supabase migration repair --status reverted 20261210120000 --linked
COMMIT;
