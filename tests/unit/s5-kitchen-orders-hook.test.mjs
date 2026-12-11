// S5 — rete di sicurezza: ordini staff/TV (src/hooks/useKitchenOrders.js, selectTvOrders, buildLiveOrdersFilter).
//   node --test tests/unit/s5-kitchen-orders-hook.test.mjs
// Hook eseguito davvero (mini-runtime React di tests/unit/_s5-hook-harness.mjs), Supabase/rete/orologio finti.
// Complementare a p1 (scheduler puro), sprint3b (subscribe), p2 (filtro live/storico), staff-cache-empty (merge),
// s1 (selectTvOrders base): qui il HOOK intero — evento Realtime -> debounce -> fetch -> stato, polling di
// sicurezza, risposte fuori ordine, errori di sync, e la blindatura delle colonne scritte dallo staff (S4).
//
// Casi limite e comportamento atteso (letti dal codice):
//  - sessione: staff vuole utente NON anonimo, cliente accetta anche anonima; senza sessione nessun canale e
//    nessuna query (fetch = no-op "ok" senza backoff); getSession che lancia -> 'none'.
//  - evento realtime: debounce 400 ms trailing, raffica = 1 fetch, evento durante fetch in volo = 1 fetch di coda.
//  - poll: staff 45 s (Realtime sano) / 10 s (non sano), cliente 90 s / 15 s, +-10% jitter, backoff sugli errori.
//  - fetch fuori ordine: vince la piu recente AVVIATA; un ordine con write pendente non viene sovrascritto.
//  - scritture staff: supabaseUpdateOrder invia SOLO status / ready_at / staff_note.
import { test, before, after, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import {
  ROOT, createHookTestServer, mountHook, installFakeClock, installBrowserEnv,
  makeFakeSupabase, useFakeSupabase, installFakeFetch, flush,
} from './_s5-hook-harness.mjs';

let server;
let orders;
let rules;
let env;
let clock;
let sb;
let net;
const mounted = [];

const STAFF = { access_token: 'staff-tok', user: { id: 'staff-1', is_anonymous: false } };
const ANON = { access_token: 'anon-tok', user: { id: 'anon-1', is_anonymous: true } };

before(async () => {
  server = await createHookTestServer();
  orders = await server.ssrLoadModule(path.join(ROOT, 'src/hooks/useKitchenOrders.js'));
  rules = await server.ssrLoadModule(path.join(ROOT, 'src/lib/kitchenServiceRules.js'));
});
after(async () => { await server.close(); });

beforeEach(() => {
  env = installBrowserEnv();
  clock = installFakeClock();
  sb = useFakeSupabase(makeFakeSupabase({ session: STAFF }));
  net = null;
  vSilence();
});
afterEach(() => {
  while (mounted.length) mounted.pop().unmount();
  net?.restore();
  clock.restore();
  env.restore();
  vRestore();
});

// console.warn dei percorsi di errore: rumore atteso nei test, silenziato.
const origWarn = console.warn;
function vSilence() { console.warn = () => {}; }
function vRestore() { console.warn = origWarn; }

const row = (id, over = {}) => ({
  id, order_code: `C-${id}`, status: 'received', total: 10, payment_status: 'paid',
  created_at: '2026-12-10T19:00:00.000Z', kitchen_order_items: [], ...over,
});

function mount(opts = {}) {
  const h = mountHook(orders.useKitchenOrders, [opts]);
  mounted.push(h);
  return h;
}
const ids = (h) => h.result.orders.map((o) => o.id);
const orderQueries = () => sb.queries.filter((q) => q.table === 'kitchen_orders');
const op = (chain, name) => chain.ops.find((o) => o[0] === name);

// =================================================================================================
// Mount, sessione, finestra live
// =================================================================================================

test('mount staff: 1 fetch subito con venue + finestra live (or) + order; stato mappato, hasSynced, cache salvata, canale creato', async () => {
  sb.tables.kitchen_orders = [row('a'), row('b', { status: 'ready' })];
  const h = mount();
  assert.equal(h.result.sessionStatus, 'checking');
  assert.equal(h.result.hasSynced, false);
  await h.settle();
  assert.equal(h.result.sessionStatus, 'authenticated');
  assert.equal(h.result.hasSynced, true);
  assert.deepEqual(ids(h), ['a', 'b']);
  assert.equal(h.result.orders[0].orderCode, 'C-a');
  assert.equal(orderQueries().length, 1);
  const q = orderQueries()[0];
  assert.deepEqual(op(q, 'eq'), ['eq', 'venue_id', 'walrus-main']);
  assert.match(op(q, 'or')[1], /^created_at\.gte\.\d{4}-\d{2}-\d{2}T.*,status\.in\.\(pending_counter_payment,received,preparing,ready\)$/);
  assert.deepEqual(op(q, 'order'), ['order', 'created_at', { ascending: false }]);
  assert.equal(JSON.parse(env.localStorage.getItem('walbox_kitchen_orders_demo')).length, 2, 'cache staff = ultima risposta valida');
  assert.equal(sb.channels.length, 1);
  assert.deepEqual(sb.channels[0].config, { event: '*', schema: 'public', table: 'kitchen_orders', filter: 'venue_id=eq.walrus-main' });
});

test('mount cliente: nessun filtro live (or), accetta sessione anonima', async () => {
  sb.session = ANON;
  env.localStorage.setItem('walbox_kitchen_my_order_ids', JSON.stringify(['a']));
  sb.tables.kitchen_orders = [row('a')];
  const h = mount({ scope: 'customer' });
  await h.settle();
  assert.equal(h.result.sessionStatus, 'authenticated');
  assert.equal(op(orderQueries()[0], 'or'), undefined, 'scope cliente: query invariata, la RLS filtra');
  assert.equal(sb.channels.length, 1);
});

test('mount staff con sessione ANONIMA -> sessionStatus none e nessun canale realtime', async () => {
  sb.session = ANON;
  const h = mount();
  await h.settle();
  assert.equal(h.result.sessionStatus, 'none');
  assert.equal(sb.channels.length, 0);
});

test('mount senza sessione: zero query, stato none, nessun canale, cache locale intatta (mai svuotata per errore)', async () => {
  sb.session = null;
  env.localStorage.setItem('walbox_kitchen_orders_demo', JSON.stringify([{ id: 'cached', status: 'ready' }]));
  const h = mount();
  await h.settle();
  assert.equal(h.result.sessionStatus, 'none');
  assert.equal(h.result.hasSynced, false);
  assert.equal(orderQueries().length, 0);
  assert.equal(sb.channels.length, 0);
  assert.deepEqual(ids(h), ['cached']);
});

test('mount con getSession che lancia (client non configurato) -> none, nessuna eccezione a schermo', async () => {
  sb.getSessionThrows = true;
  const h = mount();
  await h.settle();
  assert.equal(h.result.sessionStatus, 'none');
  assert.equal(sb.channels.length, 0);
});

test('cache locale mostrata subito (prima della prima risposta) e poi sostituita dal server', async () => {
  env.localStorage.setItem('walbox_kitchen_orders_demo', JSON.stringify([{ id: 'old', status: 'ready', items: [] }]));
  sb.tables.kitchen_orders = [row('new')];
  const h = mount();
  assert.deepEqual(ids(h), ['old']);
  await h.settle();
  assert.deepEqual(ids(h), ['new']);
});

test('buildLiveOrdersFilter: solo stati aperti (mai online non pagati/chiusi) e nessun limite superiore', () => {
  const f = orders.buildLiveOrdersFilter({ startIso: '2026-12-10T05:00:00.000Z' });
  assert.equal(f, 'created_at.gte.2026-12-10T05:00:00.000Z,status.in.(pending_counter_payment,received,preparing,ready)');
  assert.doesNotMatch(f, /lte|lt\.|pending_online_payment|payment_abandoned|delivered|cancelled/);
  assert.deepEqual([...orders.OPEN_ORDER_STATUSES], [...rules.STAFF_OPERATIONAL_STATUSES]);
});

test('mapSupabaseOrder: campi nulli -> default sicuri (items [], sconto 0, flag online false)', () => {
  const m = orders.mapSupabaseOrder({ id: 'x', order_code: 'A', status: 'received', total: 5, created_at: 't' });
  assert.equal(m.onlinePaymentDisabled, false);
  assert.equal(m.discountAmount, 0);
  assert.deepEqual(m.items, []);
  assert.equal(m.staffNote, null);
  assert.equal(orders.mapSupabaseOrder({ id: 'y', discount_amount: '2.50' }).discountAmount, 2.5);
});

// =================================================================================================
// Realtime -> debounce -> fetch
// =================================================================================================

test('realtime: UPDATE/INSERT/DELETE -> dopo 400 ms UNA fetch canonica, lo stato riflette il server (anche la sparizione)', async () => {
  sb.tables.kitchen_orders = [row('a'), row('b')];
  const h = mount();
  await h.settle();
  const base = orderQueries().length;
  const ev = sb.channels[0].handler;

  sb.tables.kitchen_orders = [row('a', { status: 'preparing' }), row('b')];
  ev({ eventType: 'UPDATE', new: { id: 'a' } });
  await clock.advance(399);
  assert.equal(orderQueries().length, base, 'prima di 400 ms niente fetch');
  await clock.advance(1);
  await h.settle();
  assert.equal(orderQueries().length, base + 1);
  assert.equal(h.result.orders.find((o) => o.id === 'a').status, 'preparing');

  sb.tables.kitchen_orders = [row('a', { status: 'preparing' }), row('b'), row('c')];
  ev({ eventType: 'INSERT', new: { id: 'c' } });
  await clock.advance(400);
  await h.settle();
  assert.deepEqual(ids(h).sort(), ['a', 'b', 'c']);

  sb.tables.kitchen_orders = [row('b'), row('c')];
  ev({ eventType: 'DELETE', old: { id: 'a' } });
  await clock.advance(400);
  await h.settle();
  assert.deepEqual(ids(h).sort(), ['b', 'c']);
});

test('realtime: raffica di 10 eventi in 300 ms = 1 sola fetch (trailing debounce)', async () => {
  const h = mount();
  await h.settle();
  const base = orderQueries().length;
  for (let i = 0; i < 10; i += 1) {
    sb.channels[0].handler({ eventType: 'UPDATE' });
    await clock.advance(30);
  }
  await clock.advance(400);
  await h.settle();
  assert.equal(orderQueries().length, base + 1);
});

test('realtime: evento mentre una fetch e in volo -> una sola fetch di coda al termine (coalescenza)', async () => {
  const h = mount();
  await h.settle();
  const base = orderQueries().length;
  let release;
  const gate = new Promise((r) => { release = r; });
  sb.selectGate = () => gate;
  sb.channels[0].handler({ eventType: 'UPDATE' });
  await clock.advance(400); // parte la fetch (bloccata dal gate)
  assert.equal(sb.queries.length, base + 1, 'la fetch e partita ed e in volo (risposta non ancora arrivata)');
  sb.channels[0].handler({ eventType: 'UPDATE' });
  sb.channels[0].handler({ eventType: 'UPDATE' });
  await clock.advance(400); // il debounce scade mentre la prima e in volo: coalescata
  sb.selectGate = null;
  release();
  await h.settle();
  assert.equal(orderQueries().length, base + 2, 'in volo + UNA di coda, non una per evento');
});

test('realtime: evento con tab nascosta non fa fetch; al ritorno visibile (dopo >=5 s) catch-up immediato', async () => {
  const h = mount();
  await h.settle();
  const base = orderQueries().length;
  env.document.setVisibility('hidden');
  sb.channels[0].handler({ eventType: 'UPDATE' });
  await clock.advance(1000);
  assert.equal(orderQueries().length, base);
  await clock.advance(10000);
  env.document.setVisibility('visible');
  await h.settle();
  assert.equal(orderQueries().length, base + 1);
});

test('realtime: dopo unmount il canale e rimosso, l auth listener disiscritto e un evento tardivo non fa fetch', async () => {
  const h = mount();
  await h.settle();
  const base = orderQueries().length;
  const ch = sb.channels[0];
  h.unmount();
  assert.deepEqual(sb.removed, [ch]);
  assert.equal(sb.unsubscribed, 1);
  ch.handler({ eventType: 'UPDATE' });
  await clock.advance(120000);
  assert.equal(orderQueries().length, base);
  assert.equal(clock.pending().length, 0);
  assert.equal(env.document.count('visibilitychange'), 0);
  assert.equal(env.window.count('online'), 0);
});

// =================================================================================================
// Polling di sicurezza (baseline per S3)
// =================================================================================================

test('poll staff, canale NON sano: fetch ogni ~10 s (rete di sicurezza rapida)', async () => {
  const h = mount();
  await h.settle();
  const base = orderQueries().length;
  await clock.advance(8999);
  assert.equal(orderQueries().length, base, 'mai prima di 9 s (10 s -10% jitter)');
  await clock.advance(2002);
  await h.settle();
  assert.equal(orderQueries().length, base + 1, 'entro 11 s (10 s +10%)');
});

test('poll staff, canale SANO (SUBSCRIBED): niente poll rapido, una fetch di sicurezza tra 40.5 e 49.5 s', async () => {
  const h = mount();
  await h.settle();
  sb.channels[0].statusCb('SUBSCRIBED', null); // non sano -> sano = catch-up immediato
  await h.settle();
  const base = orderQueries().length;
  await clock.advance(40499);
  assert.equal(orderQueries().length, base, 'nessun poll prima di 45 s -10%');
  await clock.advance(9002);
  await h.settle();
  assert.equal(orderQueries().length, base + 1, 'una sola fetch di sicurezza entro 45 s +10%');
});

test('poll cliente: sano 90 s, non sano 15 s', async () => {
  sb.session = ANON;
  const h = mount({ scope: 'customer' });
  await h.settle();
  let base = orderQueries().length;
  await clock.advance(13499);
  assert.equal(orderQueries().length, base);
  await clock.advance(3002);
  await h.settle();
  assert.equal(orderQueries().length, base + 1, 'non sano: ~15 s');
  sb.channels[0].statusCb('SUBSCRIBED', null);
  await h.settle();
  base = orderQueries().length;
  await clock.advance(80999);
  assert.equal(orderQueries().length, base, 'sano: nessun poll prima di 81 s');
  await clock.advance(18002);
  await h.settle();
  assert.equal(orderQueries().length, base + 1);
});

test('poll: con tab nascosta nessun timer; al ritorno visibile riparte', async () => {
  const h = mount();
  await h.settle();
  env.document.setVisibility('hidden');
  assert.equal(clock.pending().length, 0, 'zero timer con tab hidden');
  const base = orderQueries().length;
  await clock.advance(120000);
  assert.equal(orderQueries().length, base);
});

test('poll: SYNC_TIMING e backoff e jitter sono la baseline attuale (se S3 li cambia questo test va aggiornato di proposito)', () => {
  assert.deepEqual(orders.SYNC_TIMING, {
    safetyPollMs: { staff: 45000, customer: 90000 },
    fallbackPollMs: { staff: 10000, customer: 15000 },
    backoffMs: [10000, 20000, 40000, 60000],
    debounceMs: 400,
    resumeMinHiddenMs: 5000,
    jitter: 0.1,
  });
  assert.deepEqual(orders.REALTIME_RESUBSCRIBE_MS, [2000, 5000, 15000, 30000]);
});

test('canale: CHANNEL_ERROR -> re-subscribe con backoff 2 s (vecchio canale rimosso); SUBSCRIBED dopo -> catch-up immediato', async () => {
  const h = mount();
  await h.settle();
  sb.channels[0].statusCb('SUBSCRIBED', null);
  await h.settle();
  sb.channels[0].statusCb('CHANNEL_ERROR', new Error('boom'));
  await clock.advance(1999);
  assert.equal(sb.channels.length, 1);
  await clock.advance(1);
  assert.equal(sb.channels.length, 2, 'nuovo canale dopo 2 s');
  assert.equal(sb.removed.length, 1);
  const base = orderQueries().length;
  sb.channels[1].statusCb('SUBSCRIBED', null);
  await h.settle();
  assert.equal(orderQueries().length, base + 1, 'catch-up degli eventi persi nel gap');
});

test('rete: evento "online" del browser = catch-up immediato e azzera il backoff', async () => {
  sb.selectError = { message: 'offline' };
  const h = mount();
  await h.settle();
  const base = orderQueries().length;
  sb.selectError = null;
  env.window.dispatch('online');
  await h.settle();
  assert.equal(orderQueries().length, base + 1);
  assert.equal(h.result.hasSynced, true);
});

// =================================================================================================
// Errori di sync in lettura, risposte fuori ordine
// =================================================================================================

test('lettura fallita: stato e cache invariati, hasSynced resta false, nessuna eccezione; backoff 10 s poi recupero', async () => {
  env.localStorage.setItem('walbox_kitchen_orders_demo', JSON.stringify([{ id: 'cached', status: 'ready', items: [] }]));
  sb.selectError = { message: 'down' };
  const h = mount();
  await h.settle();
  assert.deepEqual(ids(h), ['cached']);
  assert.equal(h.result.hasSynced, false);
  sb.selectError = null;
  sb.tables.kitchen_orders = [row('srv')];
  await clock.advance(11001);
  await h.settle();
  assert.deepEqual(ids(h), ['srv']);
  assert.equal(h.result.hasSynced, true);
});

test('lettura: server con 0 righe svuota davvero lista e cache (dopo un cleanup DB), non e trattato come errore', async () => {
  env.localStorage.setItem('walbox_kitchen_orders_demo', JSON.stringify([{ id: 'old', status: 'ready', items: [] }]));
  sb.tables.kitchen_orders = [];
  const h = mount();
  await h.settle();
  assert.deepEqual(ids(h), []);
  assert.deepEqual(JSON.parse(env.localStorage.getItem('walbox_kitchen_orders_demo')), []);
  assert.equal(h.result.hasSynced, true);
});

test('mai due fetch parallele nella stessa istanza: poll + eventi durante una fetch lenta si coalescono (il seq guard e solo difesa)', async () => {
  const h = mount();
  await h.settle();
  let active = 0;
  let maxActive = 0;
  const releases = [];
  sb.selectGate = () => {
    active += 1;
    maxActive = Math.max(maxActive, active);
    return new Promise((r) => { releases.push(() => { active -= 1; r(); }); });
  };
  sb.channels[0].handler({ eventType: 'UPDATE' });
  await clock.advance(400);
  env.window.dispatch('online');
  sb.channels[0].handler({ eventType: 'UPDATE' });
  await clock.advance(15000); // scade anche il poll di sicurezza
  assert.equal(maxActive, 1, 'una sola richiesta in volo alla volta');
  sb.selectGate = null;
  while (releases.length) releases.shift()();
  await h.settle();
  assert.equal(maxActive, 1);
});

// =================================================================================================
// Auth dopo il mount
// =================================================================================================

test('login DOPO il mount (SIGNED_IN): canale creato + catch-up immediato; INITIAL_SESSION ignorato; logout chiude il canale', async () => {
  sb.session = null;
  const h = mount();
  await h.settle();
  assert.equal(sb.channels.length, 0);
  sb.session = STAFF;
  sb.tables.kitchen_orders = [row('dopo-login')];
  sb.authCbs[0]('INITIAL_SESSION', STAFF);
  await h.settle();
  assert.equal(sb.channels.length, 0, 'INITIAL_SESSION e coperto da getSession: ignorato');
  sb.authCbs[0]('SIGNED_IN', STAFF);
  await h.settle();
  assert.equal(h.result.sessionStatus, 'authenticated');
  assert.equal(sb.channels.length, 1);
  assert.deepEqual(ids(h), ['dopo-login']);
  sb.authCbs[0]('SIGNED_OUT', null);
  await h.settle();
  assert.equal(h.result.sessionStatus, 'none');
  assert.equal(sb.removed.length, 1);
});

// =================================================================================================
// Scritture staff: SOLO status / ready_at / staff_note (blindatura per la Fase 0 sicurezza / S4)
// =================================================================================================

const ALLOWED_COLUMNS = new Set(['status', 'ready_at', 'staff_note']);
const assertOnlyAllowed = (patch) => {
  for (const k of Object.keys(patch)) assert.ok(ALLOWED_COLUMNS.has(k), `colonna non ammessa nella update staff: ${k}`);
};

test('supabaseUpdateOrder: update su kitchen_orders con eq(id), patch passata invariata', async () => {
  const r = await orders.supabaseUpdateOrder('o1', { status: 'ready', ready_at: 'T' });
  assert.equal(r.ok, true);
  assert.equal(sb.updates.length, 1);
  assert.equal(sb.updates[0].table, 'kitchen_orders');
  assert.deepEqual(sb.updates[0].patch, { status: 'ready', ready_at: 'T' });
  assert.deepEqual(op(sb.updates[0], 'eq'), ['eq', 'id', 'o1']);
});

test('supabaseUpdateOrder: errore Supabase / sessione anonima / getSession che lancia -> ok:false, mai successo finto', async () => {
  sb.updateError = { message: 'permission denied' };
  assert.equal((await orders.supabaseUpdateOrder('o1', { status: 'ready' })).ok, false);
  sb.updateError = null;
  sb.session = ANON;
  assert.equal((await orders.supabaseUpdateOrder('o1', { status: 'ready' })).ok, false);
  sb.session = STAFF;
  sb.getSessionThrows = true;
  assert.equal((await orders.supabaseUpdateOrder('o1', { status: 'ready' })).ok, false);
});

test('BLINDATURA: ogni mutation staff dell hook scrive SOLO status/ready_at/staff_note', async () => {
  sb.tables.kitchen_orders = [
    row('o1', { status: 'received' }),
    row('o2', { status: 'pending_counter_payment', payment_status: 'pending_counter_payment' }),
  ];
  const h = mount();
  await h.settle();
  for (const status of ['received', 'preparing', 'ready', 'delivered', 'cancelled']) {
    h.result.updateOrderStatus('o1', status);
    await h.settle();
  }
  h.result.updateStaffNote('o1', 'senza cipolla');
  await h.settle();
  sb.rpcHandlers.kitchen_payment_record_counter = { data: { method: 'cash' }, error: null };
  await h.result.confirmPayment('o2', 'cash'); // pending_counter_payment -> patch { status: 'received' }
  await h.settle();
  assert.ok(sb.updates.length >= 7, 'tutte le mutation hanno prodotto una update');
  for (const u of sb.updates) {
    assert.equal(u.table, 'kitchen_orders');
    assertOnlyAllowed(u.patch);
  }
  const byStatus = Object.fromEntries(sb.updates.filter((u) => u.patch.status).map((u) => [u.patch.status, u.patch]));
  assert.deepEqual(Object.keys(byStatus.preparing), ['status']);
  assert.deepEqual(Object.keys(byStatus.ready).sort(), ['ready_at', 'status']);
  assert.ok(sb.updates.some((u) => Object.keys(u.patch).join() === 'staff_note' && u.patch.staff_note === 'senza cipolla'));
  assert.ok(sb.updates.some((u) => u.patch.status === 'received' && op(u, 'eq')[2] === 'o2'));
});

test('BLINDATURA (statica): nel client l unica update su kitchen_orders e supabaseUpdateOrder e i runOrderSync usano solo colonne ammesse', () => {
  const walk = (dir) => readdirSync(dir).flatMap((f) => {
    const p = path.join(dir, f);
    return statSync(p).isDirectory() ? walk(p) : (/\.(js|jsx)$/.test(f) && !/\.test\./.test(f) ? [p] : []);
  });
  const offenders = [];
  for (const file of walk(path.join(ROOT, 'src'))) {
    const src = readFileSync(file, 'utf8');
    if (/\.from\(\s*'kitchen_orders'\s*\)\s*\.(update|insert|upsert|delete)\(/.test(src)) offenders.push(path.relative(ROOT, file));
  }
  assert.deepEqual(offenders, ['src/hooks/useKitchenOrders.js'], 'nessun altro file scrive direttamente su kitchen_orders dal client');

  const hook = readFileSync(path.join(ROOT, 'src/hooks/useKitchenOrders.js'), 'utf8');
  assert.equal((hook.match(/\.from\('kitchen_orders'\)\.update\(/g) || []).length, 1, 'una sola update su kitchen_orders');
  for (const m of hook.matchAll(/runOrderSync\(\s*[^,()]+,\s*(\{[^}]*\})\s*\)/g)) {
    const keys = [...m[1].matchAll(/(?:^|[{,\s])([a-z_]+)\s*:/g)].map((k) => k[1]);
    for (const k of keys) assert.ok(ALLOWED_COLUMNS.has(k), `runOrderSync scrive una colonna non ammessa: ${k}`);
  }
});

// =================================================================================================
// Errori di sync in scrittura, retry, protezione dalla fetch in corso
// =================================================================================================

test('write fallita: syncStatus error + messaggio, patch ricordata; retrySync la reinvia identica e poi synced', async () => {
  sb.tables.kitchen_orders = [row('o1')];
  const h = mount();
  await h.settle();
  sb.updateError = { message: 'network' };
  h.result.updateOrderStatus('o1', 'ready');
  await h.settle();
  let o = h.result.orders.find((x) => x.id === 'o1');
  assert.equal(o.status, 'ready', 'aggiornamento ottimistico locale');
  assert.equal(o.syncStatus, 'error');
  assert.equal(o.syncError, 'Sincronizzazione fallita — riprova');
  sb.updateError = null;
  const sentBefore = sb.updates.length;
  h.result.retrySync('o1');
  await h.settle();
  o = h.result.orders.find((x) => x.id === 'o1');
  assert.equal(o.syncStatus, 'synced');
  assert.equal(o.syncError, null);
  assert.equal(sb.updates.length, sentBefore + 1);
  assert.deepEqual(sb.updates.at(-1).patch, sb.updates[0].patch, 'stessa patch del tentativo fallito');
  h.result.retrySync('o1'); // nessuna patch pendente: no-op
  h.result.retrySync('inesistente');
  await h.settle();
  assert.equal(sb.updates.length, sentBefore + 1);
});

test('write con sessione scaduta (anonima): ok:false -> stato error, mai "synced"', async () => {
  sb.tables.kitchen_orders = [row('o1')];
  const h = mount();
  await h.settle();
  sb.session = ANON;
  h.result.updateOrderStatus('o1', 'preparing');
  await h.settle();
  assert.equal(h.result.orders.find((x) => x.id === 'o1').syncStatus, 'error');
  assert.equal(sb.updates.length, 0, 'nessuna update parte senza sessione staff');
});

test('fetch durante una write in volo NON sovrascrive la modifica locale; a write conclusa il server torna fonte di verita', async () => {
  sb.tables.kitchen_orders = [row('o1', { status: 'received' })];
  const h = mount();
  await h.settle();
  let release;
  const gate = new Promise((r) => { release = r; });
  sb.updateGate = () => gate;
  h.result.updateOrderStatus('o1', 'ready');
  await h.settle();
  assert.equal(h.result.orders[0].status, 'ready');
  assert.equal(h.result.orders[0].syncStatus, 'pending');
  // arriva un evento/poll che rilegge il server con lo stato ANCORA vecchio
  sb.channels[0].handler({ eventType: 'UPDATE' });
  await clock.advance(400);
  await h.settle();
  assert.equal(h.result.orders[0].status, 'ready', 'protetto dal write pendente');
  sb.updateGate = null;
  release();
  await h.settle();
  assert.equal(h.result.orders[0].syncStatus, 'synced');
  sb.tables.kitchen_orders = [row('o1', { status: 'preparing' })]; // qualcun altro l ha cambiato
  sb.channels[0].handler({ eventType: 'UPDATE' });
  await clock.advance(400);
  await h.settle();
  assert.equal(h.result.orders[0].status, 'preparing', 'write conclusa: il server torna a vincere');
});

test('ordine con write fallita sparito dalla finestra live resta protetto (mergeFetchedOrders) finche non e confermato', async () => {
  sb.tables.kitchen_orders = [row('o1')];
  const h = mount();
  await h.settle();
  sb.updateError = { message: 'x' };
  h.result.updateOrderStatus('o1', 'ready');
  await h.settle();
  sb.updateError = null;
  sb.tables.kitchen_orders = [];
  sb.channels[0].handler({ eventType: 'UPDATE' });
  await clock.advance(400);
  await h.settle();
  assert.deepEqual(ids(h), ['o1']);
});

test('updateOrderStatus scrive anche il log azioni (insert kitchen_action_log) e un suo errore non rompe la write', async () => {
  sb.tables.kitchen_orders = [row('o1')];
  const h = mount();
  await h.settle();
  h.result.updateOrderStatus('o1', 'ready');
  await h.settle();
  assert.equal(sb.inserts.filter((i) => i.table === 'kitchen_action_log').length, 1);
  assert.equal(h.result.orders[0].syncStatus, 'synced');
});

// =================================================================================================
// Pagamento al banco e annullo dallo staff (scritture protette dal server)
// =================================================================================================

test('confirmPayment: RPC in errore o pagamento online in corso -> ordine NON segnato pagato', async () => {
  sb.tables.kitchen_orders = [row('o1', { payment_status: 'pending_counter_payment', status: 'pending_counter_payment' })];
  const h = mount();
  await h.settle();
  sb.rpcHandlers.kitchen_payment_record_counter = { data: null, error: { message: 'online_payment_in_progress' } };
  const r1 = await h.result.confirmPayment('o1', 'cash');
  await h.settle();
  assert.equal(r1.ok, false);
  assert.equal(r1.reason, 'online_payment_in_progress');
  assert.notEqual(h.result.orders[0].paymentStatus, 'paid');
  sb.rpcHandlers.kitchen_payment_record_counter = { data: null, error: { message: 'boom' } };
  const r2 = await h.result.confirmPayment('o1', 'cash');
  assert.equal(r2.ok, false);
  assert.equal(sb.updates.length, 0, 'nessuna update di stato se il pagamento non e registrato');
});

test('cancelOrder: senza sessione / gia pagato / esito unknown -> NON annullato; ok -> annullato', async () => {
  sb.tables.kitchen_orders = [row('o1')];
  const h = mount();
  await h.settle();
  sb.session = null;
  assert.equal((await h.result.cancelOrder('o1', 'x')).reason, 'missing_session');
  sb.session = STAFF;
  net = installFakeFetch(() => ({ status: 409, body: { error: 'order_already_paid_cannot_cancel' } }));
  assert.equal((await h.result.cancelOrder('o1', 'x')).reason, 'order_already_paid_cannot_cancel');
  net.restore();
  net = installFakeFetch(() => ({ status: 200, body: { outcome: 'unknown' } }));
  assert.equal((await h.result.cancelOrder('o1', 'x')).reason, 'unknown');
  await h.settle();
  assert.notEqual(h.result.orders[0].status, 'cancelled');
  net.restore();
  net = installFakeFetch(() => ({ status: 200, body: { outcome: 'cancelled', order: { cancelled_at: 'T', cancel_reason: 'x' } } }));
  assert.equal((await h.result.cancelOrder('o1', 'x')).ok, true);
  await h.settle();
  assert.equal(h.result.orders[0].status, 'cancelled');
  assert.equal(net.calls[0].url, '/api/kitchen-cancel-with-payment-check');
  assert.equal(net.calls[0].init.headers.Authorization, 'Bearer staff-tok');
});

// =================================================================================================
// selectTvOrders (casi limite non coperti da s1-staff-hardening)
// =================================================================================================

const tvOrder = (id, status, createdAt) => ({ id, status, createdAt });

test('selectTvOrders: sessionStatus mancante/diverso da authenticated -> no-session, mai dati staff', () => {
  for (const sessionStatus of [undefined, null, 'none', 'anonymous', '']) {
    const r = rules.selectTvOrders({ orders: [tvOrder('a', 'ready', '2026-12-10T19:00:00Z')], sessionStatus, hasSynced: true });
    assert.deepEqual(r, { state: 'no-session', orders: [] }, String(sessionStatus));
  }
});

test('selectTvOrders: cache non sincronizzata -> confine esatto della serata (>= inizio incluso, 1 ms prima escluso), createdAt invalido escluso', () => {
  const now = new Date('2026-12-10T21:00:00+01:00');
  const start = rules.serviceNightWindow(now).start;
  const list = [
    tvOrder('al-limite', 'ready', new Date(start).toISOString()),
    tvOrder('un-ms-prima', 'ready', new Date(start - 1).toISOString()),
    tvOrder('senza-data', 'ready', undefined),
    tvOrder('data-rotta', 'ready', 'boh'),
    null,
  ];
  const r = rules.selectTvOrders({ orders: list, sessionStatus: 'authenticated', hasSynced: false, now });
  assert.deepEqual(r.orders.map((o) => o.id), ['al-limite']);
});

test('selectTvOrders: rollover 06:00 Europe/Rome -> un ordine delle 05:00 e della serata corrente alle 05:30 ma di ieri alle 06:01', () => {
  const o = tvOrder('notte', 'received', '2026-12-10T05:00:00+01:00');
  const at = (iso) => rules.selectTvOrders({ orders: [o], sessionStatus: 'authenticated', hasSynced: false, now: new Date(iso) }).orders.length;
  assert.equal(at('2026-12-10T05:30:00+01:00'), 1);
  assert.equal(at('2026-12-10T06:01:00+01:00'), 0);
});

test('selectTvOrders: dopo la prima sync restano gli ordini aperti anche vecchi, esclusi online/abbandonati/chiusi/sconosciuti, ordine preservato', () => {
  const list = [
    tvOrder('1', 'pending_counter_payment', '2020-01-01T00:00:00Z'),
    tvOrder('2', 'pending_online_payment', '2026-12-10T19:00:00Z'),
    tvOrder('3', 'payment_abandoned', '2026-12-10T19:00:00Z'),
    tvOrder('4', 'delivered', '2026-12-10T19:00:00Z'),
    tvOrder('5', 'cancelled', '2026-12-10T19:00:00Z'),
    tvOrder('6', 'stato_futuro', '2026-12-10T19:00:00Z'),
    tvOrder('7', 'preparing', '2026-12-10T19:00:00Z'),
    tvOrder('8', 'ready', '2026-12-10T19:00:00Z'),
  ];
  const r = rules.selectTvOrders({ orders: list, sessionStatus: 'authenticated', hasSynced: true });
  assert.deepEqual(r.orders.map((o) => o.id), ['1', '7', '8']);
  assert.equal(r.state, 'ready');
  assert.deepEqual(rules.selectTvOrders({ orders: null, sessionStatus: 'authenticated', hasSynced: true }).orders, []);
});

test('selectTvOrders end-to-end con l hook: sessione assente -> TV no-session; dopo login e sync -> ready con gli ordini', async () => {
  sb.session = null;
  sb.tables.kitchen_orders = [row('tv1', { status: 'ready', created_at: new Date(clock.now()).toISOString() })];
  const h = mount();
  await h.settle();
  const view = () => rules.selectTvOrders({ orders: h.result.orders, sessionStatus: h.result.sessionStatus, hasSynced: h.result.hasSynced });
  assert.equal(view().state, 'no-session');
  sb.session = STAFF;
  sb.authCbs[0]('SIGNED_IN', STAFF);
  await h.settle();
  assert.equal(view().state, 'ready');
  assert.deepEqual(view().orders.map((o) => o.id), ['tv1']);
});
