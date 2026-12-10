-- Kitchen — VIGILIA_PROMO_V1: prezzo promozionale a calendario (Box Cotechino 6 € solo il 24/12/2026).
--
-- Gate 1: Eros 2026-12-10 (opzione A, ai-ops/current/BANNER_VIGILIA_COTECHINO.md).
-- NON applicare senza gate di Eros: `npx supabase db push --linked`.
--
-- Cosa fa:
--   1) tabella kitchen_menu_price_promos: una riga = un prezzo promo per un item in una finestra
--      [starts_at, ends_at) (fine esclusa). Unica riga: walrus-main / item-067 (Box Cotechino) / 6,00 €
--      dal 24/12/2026 00:00 al 25/12/2026 00:00 ora di Roma (= 23:00 UTC del 23 → 23:00 UTC del 24).
--   2) kitchen_menu_effective_price(venue, item, prezzo base, istante = now()): prezzo promo se l'istante
--      cade nella finestra, altrimenti il prezzo base del catalogo. Fuori finestra: 8 € come oggi, senza
--      nessun intervento manuale.
--   3) e 4) le due RPC che creano gli ordini dal catalogo (5 argomenti per la cassa assistita, v2 per il
--      cliente; la v3 delega alla v2) ricopiate byte-identiche con due sole differenze:
--      - totale e riga ordine usano il prezzo effettivo al momento della creazione dell'ordine;
--      - guard 'price_changed' per i soli item con promo (vedi commento nel corpo).
--
-- Ordini già creati: il prezzo è scritto in kitchen_order_items/kitchen_orders.total alla creazione,
-- nessuna riga esistente viene toccata. Pagamenti (attempt_start, confirm, SumUp) leggono
-- kitchen_orders.total: nessuna modifica.
-- Rollback: supabase/rollback/20261210120000_kitchen_menu_price_promo_vigilia_v1_rollback.sql
-- Rollback veloce senza codice: DELETE FROM public.kitchen_menu_price_promos; (tutto torna a 8 €).

-- 1) Tabella promo
CREATE TABLE IF NOT EXISTS public.kitchen_menu_price_promos (
  venue_id    text        NOT NULL,
  item_id     text        NOT NULL,
  promo_price numeric(10,2) NOT NULL CHECK (promo_price > 0),
  starts_at   timestamptz NOT NULL,
  ends_at     timestamptz NOT NULL,
  note        text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (venue_id, item_id, starts_at),
  CHECK (ends_at > starts_at),
  FOREIGN KEY (venue_id, item_id) REFERENCES public.kitchen_menu_items (venue_id, item_id) ON DELETE CASCADE
);

ALTER TABLE public.kitchen_menu_price_promos ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.kitchen_menu_price_promos FROM PUBLIC;
REVOKE ALL ON TABLE public.kitchen_menu_price_promos FROM anon;
REVOKE ALL ON TABLE public.kitchen_menu_price_promos FROM authenticated;

INSERT INTO public.kitchen_menu_price_promos (venue_id, item_id, promo_price, starts_at, ends_at, note)
VALUES (
  'walrus-main', 'item-067', 6.00,
  timezone('Europe/Rome', '2026-12-24 00:00:00'::timestamp),
  timezone('Europe/Rome', '2026-12-25 00:00:00'::timestamp),
  'Speciale Vigilia: Box Cotechino 6 € solo il 24/12/2026'
)
ON CONFLICT (venue_id, item_id, starts_at) DO NOTHING;

-- 2) Prezzo effettivo
CREATE OR REPLACE FUNCTION public.kitchen_menu_effective_price(
  p_venue_id text,
  p_item_id text,
  p_base_price numeric,
  p_at timestamptz DEFAULT now()
)
RETURNS numeric
LANGUAGE sql
STABLE
SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT COALESCE(
    (SELECT p.promo_price
       FROM public.kitchen_menu_price_promos p
      WHERE p.venue_id = p_venue_id
        AND p.item_id = p_item_id
        AND p_at >= p.starts_at
        AND p_at < p.ends_at
      ORDER BY p.starts_at DESC
      LIMIT 1),
    p_base_price
  );
$function$;

REVOKE ALL ON FUNCTION public.kitchen_menu_effective_price(text, text, numeric, timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.kitchen_menu_effective_price(text, text, numeric, timestamptz) FROM anon;
REVOKE ALL ON FUNCTION public.kitchen_menu_effective_price(text, text, numeric, timestamptz) FROM authenticated;

-- 3) kitchen_customer_create_order (5 argomenti): corpo di 20260923130000, solo prezzo effettivo + guard.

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

  -- VIGILIA_PROMO_V1: per i soli prodotti con una promo a calendario, se il client manda il prezzo
  -- che ha mostrato nel carrello e non coincide con quello di adesso (es. carrello aperto il 24 e
  -- ordine dopo mezzanotte), l'ordine NON nasce: nessun addebito diverso da quello visto. Un client
  -- che non manda price (o lo manda non numerico) passa come prima: il prezzo resta quello del server.
  IF EXISTS (
    SELECT 1
    FROM jsonb_to_recordset(p_items) AS line(item_id text, quantity integer, price jsonb)
    JOIN public.kitchen_menu_items m
      ON m.venue_id = p_venue_id AND m.item_id = line.item_id
    WHERE jsonb_typeof(line.price) = 'number'
      AND EXISTS (
        SELECT 1 FROM public.kitchen_menu_price_promos p
        WHERE p.venue_id = p_venue_id AND p.item_id = line.item_id
      )
      AND (line.price #>> '{}')::numeric
          <> public.kitchen_menu_effective_price(m.venue_id, m.item_id, m.price)
  ) THEN
    RAISE EXCEPTION 'price_changed';
  END IF;

  SELECT sum(line.quantity::numeric * public.kitchen_menu_effective_price(m.venue_id, m.item_id, m.price))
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
  SELECT v_order.id, v_order.venue_id, line.item_id, m.name, line.quantity,
         public.kitchen_menu_effective_price(m.venue_id, m.item_id, m.price)
  FROM jsonb_to_recordset(p_items) AS line(item_id text, quantity integer)
  JOIN public.kitchen_menu_items m
    ON m.venue_id = p_venue_id AND m.item_id = line.item_id;

  RETURN v_order;
END;
$function$;

REVOKE ALL ON FUNCTION public.kitchen_customer_create_order(text, text, text, jsonb, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.kitchen_customer_create_order(text, text, text, jsonb, text) TO authenticated;

-- 4) kitchen_customer_create_order_v2: corpo di 20261012100000, solo prezzo effettivo + guard.
--    La v3 (ritiro, 20261028121000) delega alla v2: non serve ridefinirla.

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

  -- VIGILIA_PROMO_V1: per i soli prodotti con una promo a calendario, se il client manda il prezzo
  -- che ha mostrato nel carrello e non coincide con quello di adesso (es. carrello aperto il 24 e
  -- ordine dopo mezzanotte), l'ordine NON nasce: nessun addebito diverso da quello visto. Un client
  -- che non manda price (o lo manda non numerico) passa come prima: il prezzo resta quello del server.
  IF EXISTS (
    SELECT 1
    FROM jsonb_to_recordset(p_items) AS line(item_id text, quantity integer, price jsonb)
    JOIN public.kitchen_menu_items m
      ON m.venue_id = p_venue_id AND m.item_id = line.item_id
    WHERE jsonb_typeof(line.price) = 'number'
      AND EXISTS (
        SELECT 1 FROM public.kitchen_menu_price_promos p
        WHERE p.venue_id = p_venue_id AND p.item_id = line.item_id
      )
      AND (line.price #>> '{}')::numeric
          <> public.kitchen_menu_effective_price(m.venue_id, m.item_id, m.price)
  ) THEN
    RAISE EXCEPTION 'price_changed';
  END IF;

  SELECT sum(line.quantity::numeric * public.kitchen_menu_effective_price(m.venue_id, m.item_id, m.price))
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
    SELECT v_order.id, v_order.venue_id, line.item_id, m.name, line.quantity,
         public.kitchen_menu_effective_price(m.venue_id, m.item_id, m.price)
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

-- ---------------------------------------------------------------------------------------------
-- VERIFICHE dopo l'apply (a mano, sola lettura, NON parte della migration)
--   select venue_id, item_id, promo_price, starts_at at time zone 'Europe/Rome', ends_at at time zone 'Europe/Rome'
--     from kitchen_menu_price_promos;                         -- 1 riga: item-067, 6.00, 24/12 00:00 → 25/12 00:00
--   select price from kitchen_menu_items where venue_id='walrus-main' and item_id='item-067';  -- 8 (invariato)
--   select public.kitchen_menu_effective_price('walrus-main','item-067',8, now());              -- 8 oggi
--   select public.kitchen_menu_effective_price('walrus-main','item-067',8,'2026-12-24 12:00+01'); -- 6
-- ---------------------------------------------------------------------------------------------
