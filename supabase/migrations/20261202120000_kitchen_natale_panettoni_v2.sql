-- Natale Walrus 2026 — panettoni v2: 5 gusti x 2 formati (500 g / 1 kg) al posto dei 3 panettoni da 23 EUR.
--
-- LOCAL BUILD ONLY — NOT APPLIED TO REMOTE. Apply = decisione di Eros (`db push --linked`), dopo
-- 20261129120000_kitchen_natale_pacco_v1.sql (che ha creato il catalogo `walrus-natale`).
--
-- FONTE: messaggio di Nico (locale) del 02/12/2026. Gusti: Tradizionale, Ai tre cioccolati, Sacher,
-- Caramello salato, Cioccolato e pere. Formati: 500 g = 18,50 EUR · 1 kg = 27,00 EUR. I tre panettoni
-- della v1 (classico, pistacchio, mirtilli, 23 EUR) non si vendono piu'.
--
-- COSA FA (solo dati, nessuna funzione/policy/tabella toccata)
--   1) UPSERT di 10 prodotti in kitchen_menu_items (uno per gusto+formato: prezzo, ordine, SumUp, staff e
--      Telegram restano identici, perche' ogni riga d'ordine e' un prodotto distinto con nome chiaro).
--   2) I 3 vecchi panettoni NON si cancellano (sono righe storiche di ordini gia' fatti): si marcano
--      non disponibili in kitchen_menu_availability (available = false). Chiave unica reale della tabella:
--      (venue_id, item_id). Il server li rifiuta: kitchen_customer_create_order_v2 (20261012100000) lancia
--      `item_not_orderable` se COALESCE(a.available, true) = false; la vetrina li esclude gia' (buildCatalog).
--
-- IDEMPOTENTE: ON CONFLICT DO UPDATE, rieseguibile senza effetti collaterali.
--
-- ROLLBACK (a mano, decisione di Eros):
--   UPDATE public.kitchen_menu_availability SET available = true, updated_at = now()
--     WHERE venue_id = 'walrus-natale'
--       AND item_id IN ('natale-panettone-classico', 'natale-panettone-pistacchio', 'natale-panettone-mirtilli');
--   e per togliere i nuovi dalla vendita (NON cancellarli se hanno gia' ordini):
--   INSERT INTO public.kitchen_menu_availability (venue_id, item_id, available)
--     SELECT venue_id, item_id, false FROM public.kitchen_menu_items
--     WHERE venue_id = 'walrus-natale' AND item_id ~ '^natale-panettone-.+-(500|1kg)$'
--   ON CONFLICT (venue_id, item_id) DO UPDATE SET available = false, updated_at = now();

-- =========================================================================
-- 1) Nuovi panettoni (5 gusti x 2 formati)
-- =========================================================================

INSERT INTO public.kitchen_menu_items (venue_id, item_id, name, price) VALUES
  ('walrus-natale', 'natale-panettone-tradizionale-500',      'Panettone Tradizionale 500 g',       18.50),
  ('walrus-natale', 'natale-panettone-tradizionale-1kg',      'Panettone Tradizionale 1 kg',        27.00),
  ('walrus-natale', 'natale-panettone-tre-cioccolati-500',    'Panettone Ai tre cioccolati 500 g',  18.50),
  ('walrus-natale', 'natale-panettone-tre-cioccolati-1kg',    'Panettone Ai tre cioccolati 1 kg',   27.00),
  ('walrus-natale', 'natale-panettone-sacher-500',            'Panettone Sacher 500 g',             18.50),
  ('walrus-natale', 'natale-panettone-sacher-1kg',            'Panettone Sacher 1 kg',              27.00),
  ('walrus-natale', 'natale-panettone-caramello-salato-500',  'Panettone Caramello salato 500 g',   18.50),
  ('walrus-natale', 'natale-panettone-caramello-salato-1kg',  'Panettone Caramello salato 1 kg',    27.00),
  ('walrus-natale', 'natale-panettone-cioccolato-pere-500',   'Panettone Cioccolato e pere 500 g',  18.50),
  ('walrus-natale', 'natale-panettone-cioccolato-pere-1kg',   'Panettone Cioccolato e pere 1 kg',   27.00)
ON CONFLICT (venue_id, item_id) DO UPDATE
  SET name = EXCLUDED.name, price = EXCLUDED.price, updated_at = now();

-- =========================================================================
-- 2) Vecchi panettoni: ritirati dalla vendita (righe storiche, non si cancellano)
-- =========================================================================

INSERT INTO public.kitchen_menu_availability (venue_id, item_id, available) VALUES
  ('walrus-natale', 'natale-panettone-classico',   false),
  ('walrus-natale', 'natale-panettone-pistacchio', false),
  ('walrus-natale', 'natale-panettone-mirtilli',   false)
ON CONFLICT (venue_id, item_id) DO UPDATE
  SET available = false, updated_at = now();
