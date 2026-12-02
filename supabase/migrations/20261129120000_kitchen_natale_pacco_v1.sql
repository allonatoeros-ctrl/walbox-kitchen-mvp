-- Natale Walrus 2026 — "Componi il tuo pacco": venue dedicato, catalogo, ritiri, RPC (F1).
--
-- LOCAL BUILD ONLY — NOT APPLIED TO REMOTE. Apply = decisione di Eros, solo con
-- `npx supabase db push --linked` (`ai-ops/SECURITY_POLICY.md` §5.1). Gate 1 approvato da Eros il
-- 2026-11-29, piano in `ai-ops/current/NATALE_PACCO_APP.md` (F1). Decisioni F0 di Eros (29/11):
-- prezzi della brochure, pacco libero (nessun minimo, nessun prezzo fisso), scatola inclusa, nessuna
-- quantita' limitata, giorni/orari di ritiro comunicati dopo su WhatsApp (in app solo nome + telefono).
--
-- MODELLO
--   Un pacco e' un normale ordine Kitchen sul venue dedicato `walrus-natale`:
--   fulfillment_type 'takeaway', corsia 'online' (SumUp), stessi stati, stesso ledger pagamenti,
--   stesso sweep di abbandono dei 5 minuti. Tutte le viste staff della cucina/TV/Prep/cassa filtrano
--   `walrus-main`: gli ordini di Natale non entrano mai nella coda della cucina.
--   Il telefono, il biglietto regalo e lo stato "ritirato" stanno nella tabella nuova
--   `kitchen_natale_pickups` (1 riga per ordine). Lo stato dell'ordine resta quello del pagamento
--   (`received` = pagato).
--
-- COSA FA
--   1. Catalogo `walrus-natale` in kitchen_menu_items (19 righe, prezzi brochure) + policy SELECT
--      anon/authenticated per questo venue su menu, disponibilita' e stato aperto/chiuso.
--   2. kitchen_service_state('walrus-natale') = CHIUSO alla nascita: e' l'interruttore "ordini online
--      aperti". Lo apre lo staff (policy esistenti staff_insert/update via is_staff_for_venue).
--      La v2 rifiuta con 'kitchen_closed' quando e' chiuso.
--   3. Staff: copia dei membri di `walrus-main` su `walrus-natale` (stesso ruolo). Chi entra nello
--      staff dopo questa migration va aggiunto anche qui a mano.
--   4. Tabella `kitchen_natale_pickups` con RLS: SELECT solo staff del venue, nessuna scrittura
--      diretta dal browser (solo RPC).
--   5. `kitchen_natale_create_order(name, phone, items, client_request_id, gift_note)`: valida nome e
--      telefono, ripulisce il biglietto regalo (opzionale: trim, vuoto = NULL, max 200 caratteri, altrimenti
--      'gift_note_too_long'), DELEGA alla v2 (catalogo, prezzi dal DB, idempotenza: nessuna copia della
--      logica) con venue, corsia e ritiro fissati qui, poi salva telefono e biglietto. Retry con lo stesso
--      client_request_id: stesso ordine, telefono e biglietto del primo vincono (come la v2).
--   6. `kitchen_natale_set_picked_up(order_id, picked_up)`: solo staff del venue, "ritirato" solo
--      se pagato; idempotente.
--   7. `kitchen_natale_privacy_sweep()` + job pg_cron notturno: telefono e biglietto regalo a NULL dopo
--      30 giorni (stessa durata del nickname, 20261030140000) o appena l'ordine e' anonimizzato
--      (anche da kitchen_privacy_erase_order). Gira alle 04:47, dopo la retention delle 04:37.
--
-- COMPATIBILITA'
--   Additiva: nuove righe, nuove policy, nuova tabella, nuove funzioni, nuovo job. Nessuna funzione,
--   policy, vincolo o trigger esistente modificato. Il frontend in produzione non conosce il venue.
--   Il telefono normalizzato e' in formato E.164 (+39 di default se manca il prefisso).
--
-- SICUREZZA
--   Funzioni SECURITY DEFINER con search_path fisso e guardia auth.uid(); EXECUTE revocato a
--   PUBLIC/anon. Il biglietto regalo e' leggibile solo dallo staff del venue (stessa RLS del telefono) e
--   si mostra sempre come testo (mai HTML). Il cliente non puo' scegliere venue, corsia o prezzi: il venue e' fisso nella RPC e
--   la v2 accetta solo item_id del catalogo `walrus-natale`.
--   Noto e accettato: un cliente puo' chiamare direttamente la v1/v2 col venue `walrus-natale` e
--   creare un ordine senza telefono. La lista staff (F4) mostra solo gli ordini pagati.
--
-- ROLLBACK (migration dedicata, gate di Eros)
--   SELECT cron.unschedule('kitchen-natale-privacy');
--   DROP FUNCTION IF EXISTS public.kitchen_natale_privacy_sweep();
--   DROP FUNCTION IF EXISTS public.kitchen_natale_set_picked_up(text, boolean);
--   DROP FUNCTION IF EXISTS public.kitchen_natale_create_order(text, text, jsonb, uuid, text);
--   DROP TABLE IF EXISTS public.kitchen_natale_pickups;
--   DROP POLICY ... *_natale_* su kitchen_menu_items / kitchen_menu_availability / kitchen_service_state;
--   UPDATE public.kitchen_service_state SET is_open = false WHERE venue_id = 'walrus-natale';
--   (catalogo, ordini e membri staff di `walrus-natale` restano: righe storiche, non si cancellano.)

-- =========================================================================
-- 1) Catalogo walrus-natale (prezzi: brochure "Ch Christmas 5.pdf", decisione F0 del 29/11)
-- =========================================================================

INSERT INTO public.kitchen_menu_items (venue_id, item_id, name, price) VALUES
  ('walrus-natale', 'natale-panettone-classico',   'Panettone artigianale classico',             23.00),
  ('walrus-natale', 'natale-panettone-pistacchio', 'Panettone artigianale pistacchio',           23.00),
  ('walrus-natale', 'natale-panettone-mirtilli',   'Panettone artigianale mirtilli',             23.00),
  ('walrus-natale', 'natale-prosecco-zardetto',    'Zardetto Prosecco Brut Porta Monticano DOC', 12.50),
  ('walrus-natale', 'natale-prosecco-masot',       'Masot Prosecco Brut Marna Blu DOCG',         13.00),
  ('walrus-natale', 'natale-timorasso-derthona',   'Derthona Timorasso, Cantina di Tortona',     17.00),
  ('walrus-natale', 'natale-verdicchio-marconi',   'Marconi Verdicchio Castelli di Jesi',        12.00),
  ('walrus-natale', 'natale-rosso-piceno',         'Rosso Piceno Velenosi Bio',                  12.00),
  ('walrus-natale', 'natale-negramaro-pietraluna', 'Negramaro Felline Pietraluna',               12.00),
  ('walrus-natale', 'natale-polenta-bio',          'Polenta bio',                                 5.50),
  ('walrus-natale', 'natale-lenticchie-brezzo',    'Lenticchie di Brezzo',                        5.00),
  ('walrus-natale', 'natale-brownies-birra',       'Brownies alla birra',                         6.50),
  ('walrus-natale', 'natale-acciughe',             'Filetti di acciughe in olio di oliva',        5.00),
  ('walrus-natale', 'natale-riso-carnaroli',       'Riso Carnaroli',                              6.00),
  ('walrus-natale', 'natale-salame-felino',        'Salame Felino',                              16.50),
  ('walrus-natale', 'natale-formaggio-case-viso',  'Formaggio stagionato (Case di Viso)',        18.50),
  ('walrus-natale', 'natale-birra-helles-buddy',   'Birra artigianale Helles (Buddy)',           10.00),
  ('walrus-natale', 'natale-birra-bock-blaze',     'Birra artigianale Bock (Blaze)',             10.00),
  ('walrus-natale', 'natale-birra-ipa-hoxie',      'Birra artigianale IPA (Hoxie)',              10.00)
ON CONFLICT (venue_id, item_id) DO UPDATE
  SET name = EXCLUDED.name, price = EXCLUDED.price, updated_at = now();

-- Lettura pubblica del catalogo, delle disponibilita' e dell'interruttore SOLO per walrus-natale.
-- Le policy esistenti di walrus-main non cambiano (le policy permissive si sommano in OR).
DROP POLICY IF EXISTS anon_select_natale_menu_items ON public.kitchen_menu_items;
CREATE POLICY anon_select_natale_menu_items ON public.kitchen_menu_items
  FOR SELECT TO anon USING (venue_id = 'walrus-natale'::text);

DROP POLICY IF EXISTS customer_select_natale_menu_items ON public.kitchen_menu_items;
CREATE POLICY customer_select_natale_menu_items ON public.kitchen_menu_items
  FOR SELECT TO authenticated USING (venue_id = 'walrus-natale'::text);

DROP POLICY IF EXISTS anon_select_natale_menu_availability ON public.kitchen_menu_availability;
CREATE POLICY anon_select_natale_menu_availability ON public.kitchen_menu_availability
  FOR SELECT TO anon USING (venue_id = 'walrus-natale'::text);

DROP POLICY IF EXISTS customer_select_natale_menu_availability ON public.kitchen_menu_availability;
CREATE POLICY customer_select_natale_menu_availability ON public.kitchen_menu_availability
  FOR SELECT TO authenticated USING (venue_id = 'walrus-natale'::text);

DROP POLICY IF EXISTS anon_select_natale_service_state ON public.kitchen_service_state;
CREATE POLICY anon_select_natale_service_state ON public.kitchen_service_state
  FOR SELECT TO anon USING (venue_id = 'walrus-natale'::text);

DROP POLICY IF EXISTS customer_select_natale_service_state ON public.kitchen_service_state;
CREATE POLICY customer_select_natale_service_state ON public.kitchen_service_state
  FOR SELECT TO authenticated USING (venue_id = 'walrus-natale'::text);

-- =========================================================================
-- 2) Interruttore ordini online: nasce CHIUSO (si apre al lancio)
-- =========================================================================

INSERT INTO public.kitchen_service_state (venue_id, is_open)
VALUES ('walrus-natale', false)
ON CONFLICT (venue_id) DO NOTHING;

-- =========================================================================
-- 3) Staff di walrus-main abilitato anche su walrus-natale
-- =========================================================================

INSERT INTO public.kitchen_staff_members (user_id, venue_id, role)
SELECT m.user_id, 'walrus-natale', m.role
  FROM public.kitchen_staff_members m
 WHERE m.venue_id = 'walrus-main'
ON CONFLICT (user_id, venue_id) DO NOTHING;

-- =========================================================================
-- 4) kitchen_natale_pickups — telefono e "ritirato", 1 riga per ordine
-- =========================================================================

CREATE TABLE IF NOT EXISTS public.kitchen_natale_pickups (
  order_id     text NOT NULL REFERENCES public.kitchen_orders(id) ON DELETE CASCADE,
  venue_id     text NOT NULL DEFAULT 'walrus-natale',
  phone        text,
  -- Biglietto regalo (opzionale, testo libero, max 200 caratteri). NULL = nessun biglietto o gia' cancellato.
  gift_note    text,
  picked_up_at timestamptz,
  picked_up_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT kitchen_natale_pickups_pkey PRIMARY KEY (order_id),
  CONSTRAINT kitchen_natale_pickups_venue_check CHECK (venue_id = 'walrus-natale'::text),
  -- NULL = cancellato dalla pulizia privacy (o ordine creato senza la RPC natale).
  CONSTRAINT kitchen_natale_pickups_phone_check CHECK (phone IS NULL OR phone ~ '^\+[1-9][0-9]{7,14}$'),
  CONSTRAINT kitchen_natale_pickups_gift_note_check CHECK (gift_note IS NULL OR char_length(gift_note) <= 200),
  CONSTRAINT kitchen_natale_pickups_picked_by_check CHECK (picked_up_at IS NOT NULL OR picked_up_by IS NULL)
);

ALTER TABLE public.kitchen_natale_pickups ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS staff_select_natale_pickups ON public.kitchen_natale_pickups;
CREATE POLICY staff_select_natale_pickups ON public.kitchen_natale_pickups
  FOR SELECT TO authenticated
  USING (is_staff_for_venue(venue_id));

-- Nessuna scrittura diretta: solo le RPC sotto (SECURITY DEFINER).
REVOKE ALL ON TABLE public.kitchen_natale_pickups FROM PUBLIC;
REVOKE ALL ON TABLE public.kitchen_natale_pickups FROM anon;
REVOKE ALL ON TABLE public.kitchen_natale_pickups FROM authenticated;
GRANT SELECT ON TABLE public.kitchen_natale_pickups TO authenticated;

-- =========================================================================
-- 5) kitchen_natale_create_order — RPC cliente (delega alla v2)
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

  -- Venue, ritiro e corsia fissati qui: il cliente non li sceglie.
  v_order := public.kitchen_customer_create_order_v2(
    'walrus-natale', v_name, NULL, p_items, 'takeaway', 'online', p_client_request_id
  );

  INSERT INTO public.kitchen_natale_pickups (order_id, venue_id, phone, gift_note)
  VALUES (v_order.id, v_order.venue_id, v_phone, v_gift)
  ON CONFLICT (order_id) DO NOTHING;

  RETURN v_order;
END;
$function$;

REVOKE ALL ON FUNCTION public.kitchen_natale_create_order(text, text, jsonb, uuid, text) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.kitchen_natale_create_order(text, text, jsonb, uuid, text) FROM anon;
GRANT EXECUTE ON FUNCTION public.kitchen_natale_create_order(text, text, jsonb, uuid, text) TO authenticated;

-- =========================================================================
-- 6) kitchen_natale_set_picked_up — RPC staff
-- =========================================================================

CREATE OR REPLACE FUNCTION public.kitchen_natale_set_picked_up(
  p_order_id text,
  p_picked_up boolean
)
RETURNS public.kitchen_natale_pickups
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_order  public.kitchen_orders;
  v_pickup public.kitchen_natale_pickups;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'staff_session_required';
  END IF;
  IF NOT public.is_staff_for_venue('walrus-natale') THEN
    RAISE EXCEPTION 'not_staff_for_venue';
  END IF;
  IF p_picked_up IS NULL THEN
    RAISE EXCEPTION 'invalid_picked_up';
  END IF;

  SELECT * INTO v_order
    FROM public.kitchen_orders
   WHERE id = p_order_id AND venue_id = 'walrus-natale'
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'order_not_found';
  END IF;
  IF p_picked_up AND v_order.payment_status IS DISTINCT FROM 'paid' THEN
    RAISE EXCEPTION 'order_not_paid';
  END IF;

  -- Ordine creato senza la RPC natale: riga senza telefono, per poter segnare il ritiro.
  INSERT INTO public.kitchen_natale_pickups (order_id, venue_id, phone)
  VALUES (v_order.id, 'walrus-natale', NULL)
  ON CONFLICT (order_id) DO NOTHING;

  -- Idempotente: un secondo "ritirato" non sposta ora e autore del primo.
  UPDATE public.kitchen_natale_pickups
     SET picked_up_at = CASE WHEN p_picked_up THEN coalesce(picked_up_at, now()) ELSE NULL END,
         picked_up_by = CASE WHEN p_picked_up THEN
                          CASE WHEN picked_up_at IS NULL THEN auth.uid() ELSE picked_up_by END
                        ELSE NULL END,
         updated_at = now()
   WHERE order_id = v_order.id
  RETURNING * INTO v_pickup;

  RETURN v_pickup;
END;
$function$;

REVOKE ALL ON FUNCTION public.kitchen_natale_set_picked_up(text, boolean) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.kitchen_natale_set_picked_up(text, boolean) FROM anon;
GRANT EXECUTE ON FUNCTION public.kitchen_natale_set_picked_up(text, boolean) TO authenticated;

-- =========================================================================
-- 7) kitchen_natale_privacy_sweep — telefono via dopo 30 giorni / ordine anonimizzato
-- =========================================================================

CREATE OR REPLACE FUNCTION public.kitchen_natale_privacy_sweep()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_phones integer;
BEGIN
  -- Telefono e biglietto regalo hanno la stessa durata: spariscono insieme.
  UPDATE public.kitchen_natale_pickups p
     SET phone = NULL, gift_note = NULL, updated_at = now()
   WHERE (p.phone IS NOT NULL OR p.gift_note IS NOT NULL)
     AND (p.created_at < now() - interval '30 days'
          OR EXISTS (SELECT 1 FROM public.kitchen_orders o
                      WHERE o.id = p.order_id AND o.nickname = 'anonimo'));
  GET DIAGNOSTICS v_phones = ROW_COUNT;

  RETURN jsonb_build_object('natale_phones_deleted', v_phones);
END;
$function$;

REVOKE ALL ON FUNCTION public.kitchen_natale_privacy_sweep() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.kitchen_natale_privacy_sweep() FROM anon;
REVOKE EXECUTE ON FUNCTION public.kitchen_natale_privacy_sweep() FROM authenticated;
REVOKE EXECUTE ON FUNCTION public.kitchen_natale_privacy_sweep() FROM service_role;

-- pg_cron e' gia' attivo (20261012120000): niente CREATE EXTENSION. cron.schedule con nome = upsert.
SELECT cron.schedule(
  'kitchen-natale-privacy',
  '47 4 * * *',
  $$SELECT public.kitchen_natale_privacy_sweep()$$
);

-- ---------------------------------------------------------------------------------------------
-- VERIFICHE per il Gate 2 (da eseguire a mano in sola lettura, NON parte della migration)
--
-- V1  Catalogo: select count(*), sum(price) from kitchen_menu_items where venue_id = 'walrus-natale';
--     atteso 19 righe, somma 240.50.
-- V2  Interruttore: select is_open from kitchen_service_state where venue_id = 'walrus-natale'; -> false
-- V3  Staff copiato: select count(*) from kitchen_staff_members where venue_id = 'walrus-natale';
--     uguale al conteggio di walrus-main.
-- V4  Grant (attesi anon false, authenticated true):
--     select has_function_privilege('anon', 'public.kitchen_natale_create_order(text, text, jsonb, uuid, text)', 'EXECUTE'),
--            has_function_privilege('authenticated', 'public.kitchen_natale_create_order(text, text, jsonb, uuid, text)', 'EXECUTE');
-- V5  Job: select jobname, schedule from cron.job where jobname = 'kitchen-natale-privacy';
-- ---------------------------------------------------------------------------------------------
