import { test, expect } from '@playwright/test';
import { gotoSeedOrigin } from './helpers/navigation.js';
import { kitchenMenuItems } from '../../src/data/kitchenMockData.js';
import { combo, fmtCassa } from './helpers/menuPrices.js';

// MODALITÀ CASSA — ordine assistito staff (/kitchen/cassa).
//
// Gira sul config principale (VITE_E2E_BYPASS_STAFF_AUTH=true, vedi playwright.config.js): qui si
// verifica il FLUSSO, non il guard. Il guard reale (anonimo → /kitchen/login) è testato in
// f-sec-2-kitchen-guard.spec.js, che gira senza bypass.
//
// Le due RPC server sono mockate con lo stesso pattern già in uso in customer-kitchen-flow.spec.js
// (kitchen_customer_create_order non è ancora in schema cache sul progetto Supabase reale, e un
// incasso reale non va scritto da un test): si verifica anche il PAYLOAD inviato, non solo l'esito
// a schermo, così un cambio di contratto lato client fallisce qui invece che in serata.

const ORDER_ID = 'order-e2e-cassa-mock';
const ORDER_CODE = 'A07';

// Con VITE_E2E_BYPASS_STAFF_AUTH non esiste una sessione reale, quindi createOrderOnServer()
// (useKitchenOrders.js) apre una sessione con signInAnonymously() — una chiamata vera a
// /auth/v1/signup sul progetto Supabase reale, che sotto suite ripetute risponde
// "Request rate limit reached" e rende il test rosso per motivi di ambiente, non di prodotto
// (stesso flake già visibile su customer-kitchen-flow.spec.js). Qui la sessione viene mockata
// così il test resta deterministico e non consuma quota auth.
function fakeJwt() {
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const exp = Math.floor(Date.now() / 1000) + 3600;
  return `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: 'e2e-anon-user', role: 'anon', is_anonymous: true, exp })}.sig`;
}

async function mockAnonymousAuth(page) {
  const token = fakeJwt();
  const body = JSON.stringify({
    access_token: token,
    token_type: 'bearer',
    expires_in: 3600,
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    refresh_token: 'e2e-refresh-token',
    user: {
      id: 'e2e-anon-user',
      aud: 'authenticated',
      role: 'authenticated',
      is_anonymous: true,
      app_metadata: {},
      user_metadata: {},
      created_at: new Date().toISOString(),
    },
  });
  await page.route('**/auth/v1/signup*', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body })
  );
  await page.route('**/auth/v1/token*', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body })
  );
}

// Availability menu "vuota" = catalogo tutto disponibile, deterministico (senza leggere righe
// reali da Supabase): serve ai test Pesi Massimi, che dipendono dal contorno/birre disponibili.
async function mockEmptyMenuAvailability(page) {
  await page.route('**/rest/v1/kitchen_menu_availability*', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: '[]' })
  );
}

async function mockKitchenRpcs(page, { fulfillmentType = 'eat_here', total = 17.0 } = {}) {
  const sent = { create: null, payment: null };
  // Riga kitchen_orders "lato server" dell'ordine creato/incassato: la lettura (poll di useKitchenOrders) la restituisce
  // come farebbe il DB vero. Una lista remota VUOTA svuota la cache staff (fix 3987ecf, "clear stale staff orders when
  // remote is empty"): un mock che risponde [] dopo la creazione farebbe sparire l'ordine, non e' un'app rotta.
  let serverRow = null;
  await mockAnonymousAuth(page);

  await page.route('**/rest/v1/rpc/kitchen_customer_create_order', async (route) => {
    sent.create = route.request().postDataJSON();
    serverRow = {
      id: ORDER_ID,
      order_code: ORDER_CODE,
      venue_id: 'walrus-main',
      nickname: sent.create?.p_nickname ?? 'BANCO',
      status: 'pending_counter_payment',
      total,
      payment_status: 'pending_counter_payment',
      payment_method: null,
      fulfillment_type: sent.create?.p_fulfillment_type ?? fulfillmentType,
      created_at: new Date().toISOString(),
      customer_note: sent.create?.p_customer_note ?? null,
      kitchen_order_items: (sent.create?.p_items ?? []).map((i) => ({
        item_id: i.item_id,
        name: kitchenMenuItems.find((m) => m.id === i.item_id)?.name ?? i.item_id,
        quantity: i.quantity,
        price: kitchenMenuItems.find((m) => m.id === i.item_id)?.price ?? 0,
      })),
    };
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        id: ORDER_ID,
        order_code: ORDER_CODE,
        venue_id: 'walrus-main',
        table_id: null,
        nickname: sent.create?.p_nickname ?? 'BANCO',
        status: 'pending_counter_payment',
        customer_note: sent.create?.p_customer_note ?? null,
        total,
        payment_status: 'pending_counter_payment',
        payment_method: null,
        fulfillment_type: sent.create?.p_fulfillment_type ?? fulfillmentType,
        service_day: new Date().toISOString().slice(0, 10),
        service_sequence: 7,
        created_at: new Date().toISOString(),
      }),
    });
  });

  await page.route('**/rest/v1/rpc/kitchen_payment_record_counter', async (route) => {
    sent.payment = route.request().postDataJSON();
    if (serverRow) {
      serverRow = { ...serverRow, status: 'received', payment_status: 'paid', payment_method: sent.payment?.p_method ?? null, paid_at: new Date().toISOString() };
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        id: 'pay-e2e-cassa-mock',
        order_id: ORDER_ID,
        venue_id: 'walrus-main',
        channel: 'counter',
        provider: sent.payment?.p_method === 'cash' ? 'cash' : 'manual',
        method: sent.payment?.p_method,
        direction: 'charge',
        status: 'succeeded',
        amount: total,
      }),
    });
  });

  // Il poll/realtime di useKitchenOrders legge kitchen_orders: risponde il mock (vuoto finche' non c'e' un ordine,
  // poi la riga dell'ordine creato/incassato), mai il DB.
  await page.route('**/rest/v1/kitchen_orders*', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(serverRow ? [serverRow] : []) })
  );

  return sent;
}

// PESI MASSIMI: categoria con prezzi confermati e nessun gate orario (le birre `evening_only`
// dipendono dall'ora del device e non sono un buon soggetto per un test deterministico).
async function addTwoDifferentItems(page) {
  await page.getByTestId('cassa-tab-bbq').click();
  const items = page.locator('.kca-item:not(.kca-item--blocked)');
  await expect(items.first()).toBeVisible();
  await items.nth(0).click();
  await items.nth(0).click(); // stesso prodotto → quantità 2, non una seconda riga
  await items.nth(1).click();
}

test.beforeEach(async ({ page }) => {
  await gotoSeedOrigin(page);
  await page.evaluate(() => localStorage.clear());
});

test('C1. La cassa monta con lo staff bypass e mostra il catalogo reale', async ({ page }) => {
  await page.goto('/kitchen/cassa');
  await expect(page.getByTestId('cassa-page')).toBeVisible();
  await expect(page.getByText('MODALITÀ CASSA')).toBeVisible();
  await expect(page.getByTestId('cassa-tab-panini')).toBeVisible();
  await expect(page.getByTestId('cassa-tab-birre')).toBeVisible();
});

test('C2. Composizione multi-item: quantità e totale coerenti con i prezzi del menu', async ({ page }) => {
  await page.goto('/kitchen/cassa');
  await addTwoDifferentItems(page);

  await expect(page.getByTestId('cassa-count')).toHaveText('3');

  // Il totale a schermo deve essere esattamente la somma prezzo × quantità delle righe mostrate.
  const expected = await page.evaluate(() =>
    [...document.querySelectorAll('.kca-line-price')]
      .reduce((sum, el) => sum + parseFloat(el.textContent.replace('€', '').trim()), 0)
  );
  await expect(page.getByTestId('cassa-total')).toHaveText(`€ ${expected.toFixed(2)}`);
});

test('C3. Meno/più sulla riga aggiornano quantità e totale', async ({ page }) => {
  await page.goto('/kitchen/cassa');
  await page.getByTestId('cassa-tab-bbq').click();
  const items = page.locator('.kca-item:not(.kca-item--blocked)');
  await items.first().click();
  const line = page.locator('[data-testid^="cassa-line-"]').first();
  const id = (await line.getAttribute('data-testid')).replace('cassa-line-', '');

  await page.getByTestId(`cassa-plus-${id}`).click();
  await expect(page.getByTestId(`cassa-qty-${id}`)).toHaveText('2');
  await page.getByTestId(`cassa-minus-${id}`).click();
  await expect(page.getByTestId(`cassa-qty-${id}`)).toHaveText('1');
  await page.getByTestId(`cassa-minus-${id}`).click();
  await expect(page.getByTestId('cassa-count')).toHaveText('0');
});

test('C4. CREA ORDINE resta bloccato finché QUI / PORTO VIA non è scelto', async ({ page }) => {
  await page.goto('/kitchen/cassa');
  await expect(page.getByTestId('cassa-create')).toBeDisabled(); // carrello vuoto

  await page.getByTestId('cassa-tab-bbq').click();
  await page.locator('.kca-item:not(.kca-item--blocked)').first().click();
  await expect(page.getByTestId('cassa-create')).toBeDisabled(); // nessun fulfillment scelto

  await page.getByTestId('cassa-fulfillment-eat_here').click();
  await expect(page.getByTestId('cassa-create')).toBeEnabled();
});

test('C5. CONTANTI: payload RPC corretto, ordine assistito marcato, codice mostrato allo staff', async ({ page }) => {
  const sent = await mockKitchenRpcs(page, { fulfillmentType: 'eat_here' });
  await page.goto('/kitchen/cassa');
  await addTwoDifferentItems(page);
  await page.getByTestId('cassa-note').fill('senza cipolla');
  await page.getByTestId('cassa-fulfillment-eat_here').click();
  await page.getByTestId('cassa-create').click();

  // Step incasso: l'ordine esiste già lato server, con il suo codice Axx.
  await expect(page.getByTestId('cassa-pay')).toBeVisible();
  await expect(page.getByTestId('cassa-code')).toHaveText(ORDER_CODE);

  // Creazione: nickname BANCO, marcatore assistito nella nota, fulfillment esplicito, 2 righe.
  expect(sent.create.p_venue_id).toBe('walrus-main');
  expect(sent.create.p_nickname).toBe('BANCO');
  expect(sent.create.p_customer_note).toContain('ORDINE ASSISTITO — SENZA APP');
  expect(sent.create.p_customer_note).toContain('senza cipolla');
  expect(sent.create.p_fulfillment_type).toBe('eat_here');
  expect(sent.create.p_items).toHaveLength(2);
  expect(sent.create.p_items[0].quantity).toBe(2);

  await page.getByTestId('cassa-pay-cash').click();

  await expect(page.getByTestId('cassa-done')).toBeVisible();
  await expect(page.getByTestId('cassa-code')).toHaveText(ORDER_CODE);
  await expect(page.getByText(/CONTANTI/)).toBeVisible();
  expect(sent.payment).toEqual({ p_order_id: ORDER_ID, p_method: 'cash' });
});

test('C6. POS: conferma esplicita obbligatoria e metodo card_counter_manual', async ({ page }) => {
  const sent = await mockKitchenRpcs(page, { fulfillmentType: 'takeaway' });
  await page.goto('/kitchen/cassa');
  await page.getByTestId('cassa-tab-bbq').click();
  await page.locator('.kca-item:not(.kca-item--blocked)').first().click();
  await page.getByTestId('cassa-fulfillment-takeaway').click();
  await page.getByTestId('cassa-create').click();
  await expect(page.getByTestId('cassa-pay')).toBeVisible();
  expect(sent.create.p_fulfillment_type).toBe('takeaway');

  // Dismiss: l'incasso NON deve essere registrato.
  page.once('dialog', (d) => d.dismiss());
  await page.getByTestId('cassa-pay-pos').click();
  await expect(page.getByTestId('cassa-pay')).toBeVisible();
  expect(sent.payment).toBeNull();

  // Accept: incasso registrato come carta/POS al banco.
  page.once('dialog', (d) => d.accept());
  await page.getByTestId('cassa-pay-pos').click();
  await expect(page.getByTestId('cassa-done')).toBeVisible();
  expect(sent.payment).toEqual({ p_order_id: ORDER_ID, p_method: 'card_counter_manual' });
});

test('C7. Ordine pagato al banco entra nella coda di /kitchen/solo come DA PREPARARE', async ({ page }) => {
  await mockKitchenRpcs(page);
  await page.goto('/kitchen/cassa');
  await page.getByTestId('cassa-tab-bbq').click();
  await page.locator('.kca-item:not(.kca-item--blocked)').first().click();
  await page.getByTestId('cassa-fulfillment-eat_here').click();
  await page.getByTestId('cassa-create').click();
  await page.getByTestId('cassa-pay-cash').click();
  await expect(page.getByTestId('cassa-done')).toBeVisible();

  // Stessa coda, stesso lifecycle: nessuna seconda Kitchen.
  await page.getByRole('button', { name: /VAI ALLA CODA/i }).click();
  await expect(page).toHaveURL(/\/kitchen\/solo/);

  const card = page.locator(`[data-order="${ORDER_CODE}"]`);
  await expect(card).toBeVisible();
  await card.click();
  await expect(page.getByTestId('focus-code')).toHaveText(ORDER_CODE);
  // Stato iniziale dopo l'incasso: pagato → DA PREPARARE (non più DA INCASSARE).
  await expect(page.getByText('DA PREPARARE').first()).toBeVisible();
  await expect(page.getByTestId('focus-fulfillment')).toHaveText('QUI');
  // Marcatore ordine assistito visibile allo staff nella card NOTE.
  await expect(page.getByText('ORDINE ASSISTITO — SENZA APP')).toBeVisible();
});

test('C8. Creazione fallita: nessun ordine fantasma, il carrello resta intatto', async ({ page }) => {
  await mockAnonymousAuth(page);
  await page.route('**/rest/v1/rpc/kitchen_customer_create_order', (route) =>
    route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ message: 'boom' }) })
  );
  await page.goto('/kitchen/cassa');
  await page.getByTestId('cassa-tab-bbq').click();
  await page.locator('.kca-item:not(.kca-item--blocked)').first().click();
  await page.getByTestId('cassa-fulfillment-eat_here').click();
  await page.getByTestId('cassa-create').click();

  await expect(page.getByTestId('cassa-error')).toContainText('Ordine non creato');
  await expect(page.getByTestId('cassa-pay')).toHaveCount(0);
  await expect(page.getByTestId('cassa-count')).toHaveText('1');
});

test('C9. Tablet verticale 820×1180: catalogo e carrello usabili, nessuno scroll orizzontale', async ({ page }) => {
  await page.setViewportSize({ width: 820, height: 1180 });
  await mockKitchenRpcs(page);
  await page.goto('/kitchen/cassa');
  await page.getByTestId('cassa-tab-bbq').click();
  await page.locator('.kca-item:not(.kca-item--blocked)').first().click();
  await expect(page.getByTestId('cassa-fulfillment-eat_here')).toBeVisible();
  await expect(page.getByTestId('cassa-create')).toBeVisible();

  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth
  );
  expect(overflow).toBeLessThanOrEqual(1);
});

test('C10. Da /kitchen/solo si raggiunge la cassa con un tocco', async ({ page }) => {
  await page.goto('/kitchen/solo');
  await page.getByTestId('go-cassa').click();
  await expect(page).toHaveURL(/\/kitchen\/cassa/);
  await expect(page.getByTestId('cassa-page')).toBeVisible();
});

// ── PESI MASSIMI MENU PARITY ────────────────────────────────────────────────
// La cassa deve vendere gli stessi 3 FALLO PESANTE del menu cliente (SOLO/MENU), leggendo la
// stessa source of truth. I 37 item base (qui 36 su frontend: item-057 Krombacher è solo
// catalogo server) restano invariati.

test('C11. Catalogo base invariato + 3 MENU FALLO PESANTE esposti nei Pesi Massimi', async ({ page }) => {
  await mockAnonymousAuth(page);
  await mockEmptyMenuAvailability(page);
  await page.goto('/kitchen/cassa');

  // Ogni item base del catalogo frontend resta renderizzato come item singolo.
  const categories = [...new Set(kitchenMenuItems.map((i) => i.category))];
  let rendered = 0;
  for (const cat of categories) {
    await page.getByTestId(`cassa-tab-${cat}`).click();
    rendered += await page.locator('.kca-item').count();
  }
  expect(rendered).toBe(kitchenMenuItems.length);

  // Pesi Massimi: dal 2026-10-30 (2a7abaf, kitchenMockData.js) il MENU Pulled Pork sta sul PANINO (item-009), con
  // Pastrami e Brisket; il Box Pulled Pork (item-018) si vende solo singolo, senza MENU.
  await page.getByTestId('cassa-tab-bbq').click();
  await expect(page.getByTestId('cassa-menu-item-009')).toBeVisible();
  await expect(page.getByTestId('cassa-menu-item-010')).toBeVisible();
  await expect(page.getByTestId('cassa-menu-item-011')).toBeVisible();
  await expect(page.getByTestId('cassa-menu-item-018')).toHaveCount(0);
  // Due prezzi sul bottone MENU: birra / bibita (fonte: kitchenPesiMassimiCombos + migration 20261030150000, oggi uguali).
  for (const id of ['item-009', 'item-010', 'item-011']) {
    const c = combo(id);
    await expect(page.getByTestId(`cassa-menu-${id}`)).toContainText(`${fmtCassa(c.price)} / ${c.softDrink.price.toFixed(2)}`);
  }
});

test('C12. MENU FALLO PESANTE: birra obbligatoria, riga carrello e totale corretti', async ({ page }) => {
  await mockAnonymousAuth(page);
  await mockEmptyMenuAvailability(page);
  await page.goto('/kitchen/cassa');
  await page.getByTestId('cassa-tab-bbq').click();
  const MENU = combo('item-009'); // MENU Pulled Pork sul panino: item-040 (birra) / item-060 (bibita)

  await page.getByTestId('cassa-menu-item-009').click();
  await expect(page.getByTestId('cassa-combo-panel')).toBeVisible();
  // Panino: le patate al forno sono incluse a parte (il Box non ha piu MENU).
  await expect(page.getByTestId('cassa-combo-panel')).toContainText('INCLUDE PATATE AL FORNO + 1 BIRRA O BIBITA');
  await expect(page.getByTestId('cassa-combo-prices')).toHaveText(`BIRRA ${fmtCassa(MENU.price)} · BIBITA ${fmtCassa(MENU.softDrink.price)}`);
  // Senza birra scelta il MENU non è aggiungibile.
  await expect(page.getByTestId('cassa-combo-add')).toBeDisabled();
  await page.getByTestId('cassa-combo-beer-item-051').click();
  await expect(page.getByTestId('cassa-combo-add')).toBeEnabled();
  await page.getByTestId('cassa-combo-add').click();
  await expect(page.getByTestId('cassa-combo-panel')).toHaveCount(0);

  // Riga carrello del combo (id composito solo-UI) + totale al prezzo variante birra.
  await expect(page.getByTestId(`cassa-line-${MENU.id}::item-051`)).toBeVisible();
  await expect(page.getByTestId('cassa-total')).toHaveText(fmtCassa(MENU.price));
  await expect(page.getByTestId('cassa-count')).toHaveText('1');
});

test('C13. MENU: stesso Peso Massimo con birre diverse resta su due righe distinte', async ({ page }) => {
  await mockAnonymousAuth(page);
  await mockEmptyMenuAvailability(page);
  await page.goto('/kitchen/cassa');
  await page.getByTestId('cassa-tab-bbq').click();
  const MENU = combo('item-009');

  await page.getByTestId('cassa-menu-item-009').click();
  await page.getByTestId('cassa-combo-beer-item-051').click();
  await page.getByTestId('cassa-combo-add').click();

  await page.getByTestId('cassa-menu-item-009').click();
  await page.getByTestId('cassa-combo-beer-item-052').click();
  await page.getByTestId('cassa-combo-add').click();

  await expect(page.getByTestId('cassa-count')).toHaveText('2');
  await expect(page.getByTestId(`cassa-line-${MENU.id}::item-051`)).toBeVisible();
  await expect(page.getByTestId(`cassa-line-${MENU.id}::item-052`)).toBeVisible();
});

test('C14. MENU con BIBITA (H4 + MENU OTTOBRE): acqua esclusa, prezzo bibita, payload sulla variante bibita', async ({ page }) => {
  const sent = await mockKitchenRpcs(page, { fulfillmentType: 'eat_here', total: combo('item-010').softDrink.price });
  await mockEmptyMenuAvailability(page);
  await page.goto('/kitchen/cassa');
  await page.getByTestId('cassa-tab-bbq').click();

  await page.getByTestId('cassa-menu-item-010').click();
  await expect(page.getByTestId('cassa-combo-add')).toBeDisabled();
  // Le 7 bibite ammesse ci sono, l'acqua (item-038) e le Schweppes tolte no.
  for (const id of ['item-046', 'item-047', 'item-048', 'item-063', 'item-064', 'item-065', 'item-066']) {
    await expect(page.getByTestId(`cassa-combo-drink-${id}`)).toBeVisible();
  }
  for (const id of ['item-038', 'item-049', 'item-050']) {
    await expect(page.getByTestId(`cassa-combo-drink-${id}`)).toHaveCount(0);
  }

  await page.getByTestId('cassa-combo-beer-item-051').click();
  await expect(page.getByTestId('cassa-combo-add')).toHaveText(`AGGIUNGI MENU · ${fmtCassa(combo('item-010').price)}`);
  await page.getByTestId('cassa-combo-drink-item-047').click();
  await expect(page.getByTestId('cassa-combo-add')).toHaveText(`AGGIUNGI MENU · ${fmtCassa(combo('item-010').softDrink.price)}`);
  await page.getByTestId('cassa-combo-add').click();
  await expect(page.getByTestId('cassa-combo-panel')).toHaveCount(0);

  await expect(page.getByTestId('cassa-line-item-061::item-047')).toBeVisible();
  await expect(page.getByTestId('cassa-total')).toHaveText(fmtCassa(combo('item-010').softDrink.price));

  // Il server prezza per item_id: nel payload va la variante bibita, mai l'id composito.
  await page.getByTestId('cassa-fulfillment-eat_here').click();
  await page.getByTestId('cassa-create').click();
  await expect(page.getByTestId('cassa-pay')).toBeVisible();
  expect(sent.create.p_items).toEqual([expect.objectContaining({ item_id: 'item-061', quantity: 1 })]);
  expect(sent.create.p_customer_note).toContain('BIBITA INCLUSA: PEPSI ZERO');
});

test('C15. Patate finite bloccano il MENU di Pulled Pork/Pastrami/Brisket; il Box (venduto da solo) resta ordinabile', async ({ page }) => {
  await mockAnonymousAuth(page);
  await mockEmptyMenuAvailability(page);
  await page.addInitScript(() => {
    localStorage.setItem('walbox_kitchen_menu_availability', JSON.stringify({ 'item-058': false }));
  });
  await page.goto('/kitchen/cassa');
  await page.getByTestId('cassa-tab-bbq').click();

  // Tutti e tre i MENU includono le Patate al Forno (item-058): senza patate sono bloccati.
  for (const id of ['item-009', 'item-010', 'item-011']) {
    await expect(page.getByTestId(`cassa-menu-${id}`)).toBeDisabled();
    await expect(page.getByTestId(`cassa-menu-${id}`)).toContainText('CONTORNO NON DISP.');
  }
  // Il Box non ha MENU (2a7abaf) e si vende comunque da solo.
  await expect(page.getByTestId('cassa-menu-item-018')).toHaveCount(0);
  await expect(page.getByTestId('cassa-item-item-018')).toBeEnabled();
});
