-- Natale Walrus 2026 — contatore panettoni (scorte): pezzi rimasti per gusto+formato, niente overselling.
--
-- LOCAL BUILD ONLY — NOT APPLIED TO REMOTE. Apply = decisione di Eros (`npx supabase db push --linked`,
-- dal worktree `walbox-natale-pacco`). Gate 1: piano "contatore vero" approvato da Eros il 2026-12-03
-- (`ai-ops/current/NATALE_PACCO_APP.md`, task C1-C2, decisioni D4 e D5).
--
-- COSA FA
--   1) Tabella `kitchen_natale_stock(venue_id, item_id, stock_total, counted_from)`: i pezzi RIMASTI contati da
--      Eros il 03/12 (D4). Si scalano solo gli ordini creati da `counted_from` in poi: i pacchi pagati prima del
--      conteggio sono gia' fuori dai numeri. Prodotti senza riga = illimitati (vini, salumi, ecc.).
--      RLS: lettura solo staff del venue; nessuna scrittura dal browser (si cambia con una migration o a mano).
--   2) D5: Sacher 1 kg, Caramello salato 1 kg, Cioccolato e pere 1 kg TOLTI dalla vendita
--      (`kitchen_menu_availability.available = false`, la v2 li rifiuta con `item_not_orderable`). Nessuna riga
--      di stock per loro.
--   3) `kitchen_natale_stock_left()`: per ogni prodotto con scorta -> stock_total, venduti, rimasti (>= 0).
--      Venduti = somma delle quantita' negli ordini `walrus-natale` creati da counted_from, esclusi
--      `payment_abandoned` / `cancelled` e i rimborsati (`payment_status = 'refunded'`). Un pagamento online in
--      corso tiene il pezzo finche' lo sweep dei 5 minuti non lo marca abbandonato; il rimborso lo libera.
--      Pubblica (anon + authenticated): restituisce solo numeri, nessun dato personale.
--   4) `kitchen_natale_create_order` ricreata (stessa firma, stesso comportamento della v1) con:
--      - lock transazionale unico per i pacchi (pg_advisory_xact_lock): due clienti insieme passano uno alla
--        volta, il secondo vede l'ordine del primo;
--      - dopo la v2, se l'ordine e' NUOVO e un prodotto va sotto zero -> RAISE 'sold_out' (DETAIL = item_id):
--        l'eccezione annulla tutta la chiamata (ordine, righe, contatore, ritiro). Un retry con lo stesso
--        client_request_id restituisce l'ordine gia' creato senza ricontrollare le scorte.
--
-- NOTO E ACCETTATO (come nella v1): chi chiama direttamente `kitchen_customer_create_order_v2` col venue
-- `walrus-natale` salta sia telefono sia controllo scorte (serve una chiamata costruita a mano, non l'app).
-- Lo staff vede comunque i pezzi rimasti, che in quel caso andrebbero a 0 (mai negativi in vista).
--
-- ROLLBACK (migration dedicata, gate di Eros)
--   Ricreare kitchen_natale_create_order dal corpo di 20261129120000 (senza lock e controllo scorte);
--   DROP FUNCTION IF EXISTS public.kitchen_natale_stock_left();
--   DROP TABLE IF EXISTS public.kitchen_natale_stock;
--   UPDATE public.kitchen_menu_availability SET available = true, updated_at = now()
--    WHERE venue_id = 'walrus-natale' AND item_id IN ('natale-panettone-sacher-1kg',
--      'natale-panettone-caramello-salato-1kg', 'natale-panettone-cioccolato-pere-1kg');

-- =========================================================================
-- 1) Tabella scorte + pezzi rimasti contati da Eros (03/12, D4)
-- =========================================================================

CREATE TABLE IF NOT EXISTS public.kitchen_natale_stock (
  venue_id     text NOT NULL DEFAULT 'walrus-natale',
  item_id      text NOT NULL,
  stock_total  integer NOT NULL,
  counted_from timestamptz NOT NULL,
  updated_at   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT kitchen_natale_stock_pkey PRIMARY KEY (venue_id, item_id),
  CONSTRAINT kitchen_natale_stock_venue_check CHECK (venue_id = 'walrus-natale'::text),
  CONSTRAINT kitchen_natale_stock_total_check CHECK (stock_total >= 0),
  CONSTRAINT kitchen_natale_stock_item_fkey FOREIGN KEY (venue_id, item_id)
    REFERENCES public.kitchen_menu_items (venue_id, item_id)
);

ALTER TABLE public.kitchen_natale_stock ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS staff_select_natale_stock ON public.kitchen_natale_stock;
CREATE POLICY staff_select_natale_stock ON public.kitchen_natale_stock
  FOR SELECT TO authenticated
  USING (is_staff_for_venue(venue_id));

REVOKE ALL ON TABLE public.kitchen_natale_stock FROM PUBLIC;
REVOKE ALL ON TABLE public.kitchen_natale_stock FROM anon;
REVOKE ALL ON TABLE public.kitchen_natale_stock FROM authenticated;
GRANT SELECT ON TABLE public.kitchen_natale_stock TO authenticated;

INSERT INTO public.kitchen_natale_stock (venue_id, item_id, stock_total, counted_from) VALUES
  ('walrus-natale', 'natale-panettone-tradizionale-500',     9,  '2026-12-03 22:00:00+00'),
  ('walrus-natale', 'natale-panettone-sacher-500',           6,  '2026-12-03 22:00:00+00'),
  ('walrus-natale', 'natale-panettone-tre-cioccolati-500',   4,  '2026-12-03 22:00:00+00'),
  ('walrus-natale', 'natale-panettone-caramello-salato-500', 10, '2026-12-03 22:00:00+00'),
  ('walrus-natale', 'natale-panettone-cioccolato-pere-500',  5,  '2026-12-03 22:00:00+00'),
  ('walrus-natale', 'natale-panettone-tradizionale-1kg',     12, '2026-12-03 22:00:00+00'),
  ('walrus-natale', 'natale-panettone-tre-cioccolati-1kg',   2,  '2026-12-03 22:00:00+00')
ON CONFLICT (venue_id, item_id) DO UPDATE
  SET stock_total = EXCLUDED.stock_total, counted_from = EXCLUDED.counted_from, updated_at = now();

-- =========================================================================
-- 2) D5: tre formati 1 kg tolti dalla vendita
-- =========================================================================

INSERT INTO public.kitchen_menu_availability (venue_id, item_id, available) VALUES
  ('walrus-natale', 'natale-panettone-sacher-1kg',           false),
  ('walrus-natale', 'natale-panettone-caramello-salato-1kg', false),
  ('walrus-natale', 'natale-panettone-cioccolato-pere-1kg',  false)
ON CONFLICT (venue_id, item_id) DO UPDATE
  SET available = false, updated_at = now();

-- =========================================================================
-- 3) kitchen_natale_stock_left — pezzi rimasti (pubblica, solo numeri)
-- =========================================================================

CREATE OR REPLACE FUNCTION public.kitchen_natale_stock_left()
RETURNS TABLE (item_id text, stock_total integer, sold integer, left_count integer)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT s.item_id,
         s.stock_total,
         coalesce(v.sold, 0)::integer AS sold,
         greatest(s.stock_total - coalesce(v.sold, 0), 0)::integer AS left_count
    FROM public.kitchen_natale_stock s
    LEFT JOIN LATERAL (
      SELECT sum(oi.quantity) AS sold
        FROM public.kitchen_order_items oi
        JOIN public.kitchen_orders o ON o.id = oi.order_id
       WHERE o.venue_id = s.venue_id
         AND oi.item_id = s.item_id
         AND o.created_at >= s.counted_from
         AND o.status NOT IN ('payment_abandoned', 'cancelled')
         AND o.payment_status IS DISTINCT FROM 'refunded'
    ) v ON true
   WHERE s.venue_id = 'walrus-natale'
   ORDER BY s.item_id;
$function$;

REVOKE ALL ON FUNCTION public.kitchen_natale_stock_left() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.kitchen_natale_stock_left() TO anon;
GRANT EXECUTE ON FUNCTION public.kitchen_natale_stock_left() TO authenticated;

-- =========================================================================
-- 4) kitchen_natale_create_order — v1 + lock + controllo scorte (sold_out)
-- =========================================================================

CREATE OR REPLACE FUNCTION public.kitchen_natale_create_order(
  p_name text,
  p_phone text,
  p_items jsonb,
  p_client_request_id uuid DEFAULT NULL,
  p_gift_note text DEFAULT NULL
)
RETURNS public.kitchen_orders
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_name  text := btrim(coalesce(p_name, ''));
  v_phone text;
  -- Biglietto: via spazi/tab/a capo ai bordi; vuoto o solo spazi = nessun biglietto (NULL).
  v_gift  text := nullif(btrim(coalesce(p_gift_note, ''), E' \t\r\n'), '');
  v_order public.kitchen_orders;
  v_retry boolean := false;
  v_sold_out text;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'customer_session_required';
  END IF;

  IF v_name = '' THEN
    RAISE EXCEPTION 'name_required';
  END IF;
  IF char_length(v_name) > 60 THEN
    RAISE EXCEPTION 'name_too_long';
  END IF;

  -- Telefono WhatsApp: via spazi e separatori, 00 -> +, senza prefisso = Italia (+39), poi E.164.
  IF p_phone IS NULL OR char_length(p_phone) > 40 THEN
    RAISE EXCEPTION 'invalid_phone';
  END IF;
  v_phone := regexp_replace(p_phone, '[[:space:].()/-]', '', 'g');
  IF v_phone LIKE '00%' THEN
    v_phone := '+' || substr(v_phone, 3);
  ELSIF v_phone NOT LIKE '+%' THEN
    v_phone := '+39' || v_phone;
  END IF;
  IF v_phone !~ '^\+[1-9][0-9]{7,14}$' THEN
    RAISE EXCEPTION 'invalid_phone';
  END IF;

  IF v_gift IS NOT NULL AND char_length(v_gift) > 200 THEN
    RAISE EXCEPTION 'gift_note_too_long';
  END IF;

  -- Scorte: un pacco alla volta (fino a fine transazione), cosi' due clienti insieme non comprano
  -- lo stesso ultimo pezzo.
  PERFORM pg_advisory_xact_lock(hashtext('kitchen_natale_create_order'));

  -- Retry dello stesso ordine (doppio tap / rete): la v2 restituisce l'ordine esistente, niente controllo.
  IF p_client_request_id IS NOT NULL THEN
    v_retry := EXISTS (
      SELECT 1 FROM public.kitchen_orders
       WHERE customer_id = auth.uid() AND client_request_id = p_client_request_id
    );
  END IF;

  -- Venue, ritiro e corsia fissati qui: il cliente non li sceglie.
  v_order := public.kitchen_customer_create_order_v2(
    'walrus-natale', v_name, NULL, p_items, 'takeaway', 'online', p_client_request_id
  );

  -- Ordine nuovo gia' contato nei venduti: se un prodotto va sotto zero, l'eccezione annulla tutto.
  IF NOT v_retry THEN
    SELECT l.item_id INTO v_sold_out
      FROM public.kitchen_natale_stock_left() l
     WHERE l.item_id IN (SELECT oi.item_id FROM public.kitchen_order_items oi WHERE oi.order_id = v_order.id)
       AND l.sold > l.stock_total
     ORDER BY l.item_id
     LIMIT 1;
    IF v_sold_out IS NOT NULL THEN
      RAISE EXCEPTION 'sold_out' USING DETAIL = v_sold_out;
    END IF;
  END IF;

  INSERT INTO public.kitchen_natale_pickups (order_id, venue_id, phone, gift_note)
  VALUES (v_order.id, v_order.venue_id, v_phone, v_gift)
  ON CONFLICT (order_id) DO NOTHING;

  RETURN v_order;
END;
$function$;

REVOKE ALL ON FUNCTION public.kitchen_natale_create_order(text, text, jsonb, uuid, text) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.kitchen_natale_create_order(text, text, jsonb, uuid, text) FROM anon;
GRANT EXECUTE ON FUNCTION public.kitchen_natale_create_order(text, text, jsonb, uuid, text) TO authenticated;

-- ---------------------------------------------------------------------------------------------
-- VERIFICHE per il Gate 2 (a mano, sola lettura, NON parte della migration)
-- V1  select * from public.kitchen_natale_stock_left();  -> 7 righe, sold 0 se nessun ordine dopo counted_from
-- V2  select item_id, available from kitchen_menu_availability where venue_id = 'walrus-natale'
--       and item_id like 'natale-panettone-%-1kg';  -> sacher/caramello/pere false
-- V3  select has_function_privilege('anon', 'public.kitchen_natale_stock_left()', 'EXECUTE');  -> true
-- ---------------------------------------------------------------------------------------------
