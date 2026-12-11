// Coerenza prezzi MENU "Fallo Pesante": frontend (src/data/kitchenMockData.js) <-> server (DB locale con le
// migration del repo, tra cui 20261030150000: menu a 19/20/20, stesso prezzo con birra o bibita).
// Gli altri test derivano i prezzi attesi dal frontend (helpers/menuPrices.js): questo li ancora al server,
// che e' chi incassa davvero. Nessuna UI: lettura REST dello stack locale (guardia URL nel playwright.config).
import { test, expect } from '@playwright/test';
import { kitchenMenuItems, kitchenPesiMassimiCombos } from '../../src/data/kitchenMockData.js';

test('prezzi dei MENU e dei panini base: DB locale (migration) = frontend', async ({ request }) => {
  const url = globalThis.process.env.VITE_SUPABASE_URL;
  const key = globalThis.process.env.VITE_SUPABASE_ANON_KEY;
  expect(url).toMatch(/^http:\/\/(127\.0\.0\.1|localhost):\d+/);

  const expected = {};
  for (const [baseId, c] of Object.entries(kitchenPesiMassimiCombos)) {
    expected[baseId] = kitchenMenuItems.find((i) => i.id === baseId).price;
    expected[c.id] = c.price;
    expected[c.softDrink.id] = c.softDrink.price;
  }
  const ids = Object.keys(expected);

  const res = await request.get(
    `${url}/rest/v1/kitchen_menu_items?select=item_id,price&venue_id=eq.walrus-main&item_id=in.(${ids.join(',')})`,
    { headers: { apikey: key, Authorization: `Bearer ${key}` } },
  );
  expect(res.ok()).toBeTruthy();
  const rows = await res.json();
  expect(rows.length).toBe(ids.length);
  for (const row of rows) {
    expect(Number(row.price), `prezzo server di ${row.item_id}`).toBe(expected[row.item_id]);
  }
});
