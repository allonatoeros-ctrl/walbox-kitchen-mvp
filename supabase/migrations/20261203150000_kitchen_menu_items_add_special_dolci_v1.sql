-- Kitchen Menu Items — aggiunta SPECIAL, DOLCI e due CONTORNI nuovi (item-067 → item-074).
--
-- LOCAL BUILD ONLY — NOT APPLIED TO REMOTE. Apply = decisione di Eros, solo con
-- `npx supabase db push --linked` (`ai-ops/SECURITY_POLICY.md` §5.1), mai `apply_migration`
-- o `db query -f`. Dati (prezzi, piatti, foto) forniti da Eros il 2026-12-03.
--
-- PERCHE'
-- `kitchen_customer_create_order` e' l'autorita' su catalogo e prezzo: alza `unknown_menu_item`
-- per ogni item_id assente da kitchen_menu_items (20260913130000, 20260923130000). Gli 8 item
-- sono nel catalogo cliente (src/data/kitchenMockData.js) dal deploy del frontend: senza queste
-- righe il cliente li vede e non riesce ad ordinarli.
-- ORDINE DI RILASCIO: prima `db push` di questa migration, POI il deploy del frontend.
--
-- COSA FA
--   UPSERT di 8 righe ('walrus-main', item-067..074, nome, prezzo). Idempotente.
--     item-067 Box Cotechino          8   (special)
--     item-068 Cotechino Sfacciato   10  (special)
--     item-069 Hot Dog Indiavolato           12  (special)
--     item-070 Brioche Nocciola       5   (dolci)
--     item-071 Brioche Arachidi     5   (dolci)
--     item-072 Brioche Pistacchio 7   (dolci)
--     item-073 Patate Indecenti       6   (contorni)
--     item-074 Patate Arrabbiate      6   (contorni)
--
-- COSA NON FA (deliberatamente)
--   - Nessuna riga in `kitchen_menu_availability`: l'assenza di riga = disponibile (LEFT JOIN
--     nella RPC), e l'esaurito lo decide lo staff da `/kitchen/solo`.
--   - Nessun DDL, RPC, policy RLS, GRANT. La categoria non e' una colonna del catalogo server.
--   - Nessuna combo Fallo Pesante per questi item.
--   - Non tocca item-058 (Patate al Forno) ne' nessun'altra riga esistente.
--
-- ROLLBACK
--   DELETE FROM public.kitchen_menu_items
--    WHERE venue_id = 'walrus-main'
--      AND item_id IN ('item-067','item-068','item-069','item-070','item-071','item-072','item-073','item-074');
--   (gli ordini storici copiano name/price in kitchen_order_items, nessuna FK verso il catalogo)

INSERT INTO public.kitchen_menu_items (venue_id, item_id, name, price) VALUES
  ('walrus-main', 'item-067', 'Box Cotechino', 8),
  ('walrus-main', 'item-068', 'Cotechino Sfacciato', 10),
  ('walrus-main', 'item-069', 'Hot Dog Indiavolato', 12),
  ('walrus-main', 'item-070', 'Brioche Nocciola', 5),
  ('walrus-main', 'item-071', 'Brioche Arachidi', 5),
  ('walrus-main', 'item-072', 'Brioche Pistacchio', 7),
  ('walrus-main', 'item-073', 'Patate Indecenti', 6),
  ('walrus-main', 'item-074', 'Patate Arrabbiate', 6)
ON CONFLICT (venue_id, item_id) DO UPDATE
  SET name       = EXCLUDED.name,
      price      = EXCLUDED.price,
      updated_at = now();

-- ---------------------------------------------------------------------------------------------
-- VERIFICHE per il Gate 2 (da eseguire a mano, NON parte della migration)
--
-- V1  Righe presenti (attese: 8 righe, nomi e prezzi della tabella sopra):
--     select item_id, name, price from kitchen_menu_items
--      where venue_id = 'walrus-main' and item_id between 'item-067' and 'item-074' order by item_id;
--
-- V2  Catalogo completo (atteso: 46 + 8 = 54 righe con prezzo):
--     select count(*) from kitchen_menu_items where venue_id = 'walrus-main' and price is not null;
--
-- V3  Nessuna availability che blocca i nuovi item (attese: 0 righe o available = true):
--     select * from kitchen_menu_availability
--      where venue_id = 'walrus-main' and item_id between 'item-067' and 'item-074';
-- ---------------------------------------------------------------------------------------------
