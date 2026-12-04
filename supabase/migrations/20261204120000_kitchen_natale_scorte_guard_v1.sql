-- Natale Walrus 2026 — guardia sulle scorte panettoni: gli ordini `walrus-natale` nascono SOLO dalla RPC Natale.
--
-- LOCAL BUILD ONLY — NOT APPLIED TO REMOTE. Apply = decisione di Eros (`npx supabase db push --linked`).
-- Gate 1: fix approvato da Eros il 2026-12-04 (task "natale-scorte-guard").
--
-- PROBLEMA (20261203130000)
--   `kitchen_customer_create_order_v2`, `_v3` e le legacy `kitchen_customer_create_order` (4 e 5 argomenti) sono
--   GRANT a authenticated e accettano qualunque venue. Chiamate a mano con venue `walrus-natale` e corsia
--   `counter` creano un ordine `pending_counter_payment` che non scade mai: i pezzi restano "venduti" e il
--   panettone risulta esaurito per sempre. In piu' nessun tetto di quantita' per ordine.
--
-- COSA FA
--   1) Trigger `kitchen_orders_natale_venue_guard_trg` (BEFORE INSERT OR UPDATE OF venue_id ON kitchen_orders):
--      una riga che ENTRA nel venue `walrus-natale` (INSERT, oppure UPDATE che cambia venue_id verso Natale) e'
--      rifiutata con 'natale_order_requires_natale_rpc' se la transazione non ha `walbox.natale_ctx = 'on'`.
--      Solo `kitchen_natale_create_order` accende il flag (set_config locale alla transazione) attorno alla v2.
--      Gli UPDATE di ordini gia' Natale (stato, pagamento, rimborso, sweep, abbandono) NON sono toccati: il venue
--      non cambia. Gli altri venue (walrus-main, ecc.) non sono toccati.
--   2) `kitchen_natale_create_order` ricreata (stessa firma, stessi GRANT, stesso corpo di 20261203130000) con:
--      - flag `walbox.natale_ctx` acceso solo attorno alla chiamata alla v2;
--      - tetto: max 3 pezzi per ogni prodotto CON scorta (righe ripetute dello stesso prodotto si sommano),
--        altrimenti RAISE 'quantity_limit' (DETAIL = item_id). Prodotti senza scorta: nessun tetto;
--      - max 1 ordine non pagato per cliente: se esiste gia' un ordine `walrus-natale` dello stesso auth.uid() in
--        `pending_online_payment` o `pending_counter_payment` -> RAISE 'natale_pending_order_exists'. L'online si
--        libera quando viene pagato o lo sweep dei 5 minuti lo marca `payment_abandoned`; quello al banco quando lo
--        staff lo incassa o lo annulla. "Paga al banco" resta disponibile per Natale (decisione di Eros 2026-12-04).
--      Entrambi i controlli valgono solo per un ordine NUOVO: il retry con lo stesso client_request_id
--      restituisce l'ordine esistente come prima. Vengono fatti dopo il lock, prima di creare l'ordine.
--   `kitchen_natale_stock_left()` resta invariata.
--
-- RISCHIO RESIDUO ACCETTATO
--   Un ordine Natale passato al banco (`api/kitchen-customer-switch-to-counter.js` ->
--   `kitchen_order_switch_to_counter_system`) resta `pending_counter_payment` senza scadenza e tiene i pezzi
--   finche' lo staff non lo incassa o annulla. Lo stesso cliente non ne apre un altro, ma nuove sessioni anonime
--   si': ognuna puo' tenere al massimo 3 pezzi per prodotto. Lo staff vede i pezzi rimasti e gli ordini al banco.
--
-- ROLLBACK (migration dedicata, gate di Eros)
--   DROP TRIGGER IF EXISTS kitchen_orders_natale_venue_guard_trg ON public.kitchen_orders;
--   DROP FUNCTION IF EXISTS public.kitchen_orders_natale_venue_guard();
--   Ricreare kitchen_natale_create_order dal corpo di 20261203130000 (senza flag, tetto e controllo pending).

-- =========================================================================
-- 1) Guardia d'ingresso sul venue walrus-natale
-- =========================================================================

CREATE OR REPLACE FUNCTION public.kitchen_orders_natale_venue_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF NEW.venue_id = 'walrus-natale'
     AND (TG_OP = 'INSERT' OR OLD.venue_id IS DISTINCT FROM NEW.venue_id)
     AND coalesce(current_setting('walbox.natale_ctx', true), '') <> 'on' THEN
    RAISE EXCEPTION 'natale_order_requires_natale_rpc';
  END IF;
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.kitchen_orders_natale_venue_guard() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.kitchen_orders_natale_venue_guard() FROM anon;
REVOKE EXECUTE ON FUNCTION public.kitchen_orders_natale_venue_guard() FROM authenticated;

DROP TRIGGER IF EXISTS kitchen_orders_natale_venue_guard_trg ON public.kitchen_orders;
CREATE TRIGGER kitchen_orders_natale_venue_guard_trg
  BEFORE INSERT OR UPDATE OF venue_id ON public.kitchen_orders
  FOR EACH ROW
  EXECUTE FUNCTION public.kitchen_orders_natale_venue_guard();

-- =========================================================================
-- 2) kitchen_natale_create_order — scorte v1 + flag venue + tetto 3 + un pagamento alla volta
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
  v_over_limit text;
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

  IF NOT v_retry THEN
    -- Un ordine non pagato alla volta: finche' il pacco precedente aspetta il pagamento online (max ~5 minuti,
    -- poi lo sweep lo marca abbandonato) o al banco (finche' lo staff lo incassa o annulla) non se ne apre un altro.
    IF EXISTS (
      SELECT 1 FROM public.kitchen_orders
       WHERE venue_id = 'walrus-natale'
         AND customer_id = auth.uid()
         AND status IN ('pending_online_payment', 'pending_counter_payment')
    ) THEN
      RAISE EXCEPTION 'natale_pending_order_exists';
    END IF;

    -- Tetto: max 3 pezzi per prodotto con scorta (righe ripetute si sommano). Input malformato: decide la v2.
    IF jsonb_typeof(p_items) = 'array' THEN
      SELECT line.item_id INTO v_over_limit
        FROM jsonb_to_recordset(p_items) AS line(item_id text, quantity integer)
        JOIN public.kitchen_natale_stock s
          ON s.venue_id = 'walrus-natale' AND s.item_id = line.item_id
       GROUP BY line.item_id
      HAVING sum(line.quantity) > 3
       ORDER BY line.item_id
       LIMIT 1;
      IF v_over_limit IS NOT NULL THEN
        RAISE EXCEPTION 'quantity_limit' USING DETAIL = v_over_limit;
      END IF;
    END IF;
  END IF;

  -- Venue, ritiro e corsia fissati qui: il cliente non li sceglie. Il flag apre la guardia del venue
  -- solo per questa chiamata (locale alla transazione).
  PERFORM set_config('walbox.natale_ctx', 'on', true);
  v_order := public.kitchen_customer_create_order_v2(
    'walrus-natale', v_name, NULL, p_items, 'takeaway', 'online', p_client_request_id
  );
  PERFORM set_config('walbox.natale_ctx', '', true);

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
-- V1  select tgname, tgenabled from pg_trigger where tgname = 'kitchen_orders_natale_venue_guard_trg';  -> 1 riga, 'O'
-- V2  select has_function_privilege('authenticated', 'public.kitchen_orders_natale_venue_guard()', 'EXECUTE');  -> false
-- V3  select has_function_privilege('authenticated', 'public.kitchen_natale_create_order(text, text, jsonb, uuid, text)', 'EXECUTE');  -> true
-- ---------------------------------------------------------------------------------------------
