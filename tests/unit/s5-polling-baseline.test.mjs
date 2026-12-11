// S5 — baseline del polling attuale (punto di riferimento ESPLICITO per S3, riduzione del polling).
//   node --test tests/unit/s5-polling-baseline.test.mjs
// Se S3 cambia un intervallo o una condizione, il test corrispondente deve fallire e va aggiornato di proposito.
// Hook eseguiti davvero (mini-runtime React di tests/unit/_s5-hook-harness.mjs), orologio e Supabase finti.
//  - useKitchenPayments: poll 15 s (usato da /kitchen/solo con includeRecent:false), solo serata live, solo tab visibile.
//  - useKitchenServiceState: poll 20 s, NESSUNA consapevolezza della visibilita (BUG?/candidato S3: gira anche a tab nascosta).
//  - useKitchenOrders: SYNC_TIMING / REALTIME_RESUBSCRIBE_MS sono fissati in s5-kitchen-orders-hook.test.mjs.
//  - inventario statico di tutti i setInterval in src/ e consumer del poll in /kitchen/solo.
import { test, before, after, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import {
  ROOT, createHookTestServer, mountHook, installFakeClock, installBrowserEnv,
  makeFakeSupabase, useFakeSupabase,
} from './_s5-hook-harness.mjs';

let server;
let payments;
let serviceState;
let env;
let clock;
let sb;
const mounted = [];

before(async () => {
  server = await createHookTestServer();
  payments = await server.ssrLoadModule(path.join(ROOT, 'src/hooks/useKitchenPayments.js'));
  serviceState = await server.ssrLoadModule(path.join(ROOT, 'src/hooks/useKitchenServiceState.js'));
});
after(async () => { await server.close(); });

const origWarn = console.warn;
beforeEach(() => {
  env = installBrowserEnv();
  clock = installFakeClock();
  sb = useFakeSupabase(makeFakeSupabase());
  console.warn = () => {};
});
afterEach(() => {
  while (mounted.length) mounted.pop().unmount();
  clock.restore();
  env.restore();
  console.warn = origWarn;
});

const mountPayments = (opts) => { const h = mountHook(payments.useKitchenPayments, [opts]); mounted.push(h); return h; };
const mountState = () => { const h = mountHook(serviceState.useKitchenServiceState, []); mounted.push(h); return h; };
const paymentRefreshes = () => sb.queries.filter((q) => q.table === 'kitchen_payments' && q.ops.some((o) => o[0] === 'gte')).length;
const stateReads = () => sb.queries.filter((q) => q.table === 'kitchen_service_state').length;

// =================================================================================================
// useKitchenPayments — 15 s
// =================================================================================================

test('useKitchenPayments: mount = 1 refresh + 1 intervallo da 15000 ms (serata live, tab visibile)', async () => {
  const h = mountPayments({ includeRecent: false });
  await h.settle();
  assert.equal(paymentRefreshes(), 1);
  assert.deepEqual(clock.pending(), [{ ms: 15000, repeat: true }]);
});

test('useKitchenPayments: un refresh ogni 15 s esatti, non prima (baseline S3)', async () => {
  const h = mountPayments({ includeRecent: false });
  await h.settle();
  await clock.advance(14999);
  assert.equal(paymentRefreshes(), 1);
  await clock.advance(1);
  await h.settle();
  assert.equal(paymentRefreshes(), 2);
  await clock.advance(30000);
  await h.settle();
  assert.equal(paymentRefreshes(), 4);
});

test('useKitchenPayments: tab nascosta = nessun timer; al ritorno visibile 1 refresh immediato e il poll riparte', async () => {
  env.document.setVisibility('hidden');
  const h = mountPayments({ includeRecent: false });
  await h.settle();
  assert.equal(clock.pending().length, 0, 'hidden: zero polling');
  const base = paymentRefreshes();
  await clock.advance(60000);
  assert.equal(paymentRefreshes(), base);
  env.document.setVisibility('visible');
  await h.settle();
  assert.equal(paymentRefreshes(), base + 1);
  assert.deepEqual(clock.pending(), [{ ms: 15000, repeat: true }]);
  env.document.setVisibility('hidden');
  assert.equal(clock.pending().length, 0, 'tornata hidden: il timer si ferma');
});

test('useKitchenPayments: notte storica selezionata = NESSUN poll (dati immutabili), solo il fetch iniziale', async () => {
  const h = mountPayments({ night: '2020-01-01' });
  await h.settle();
  assert.equal(clock.pending().length, 0);
  assert.equal(paymentRefreshes(), 1);
  await clock.advance(120000);
  assert.equal(paymentRefreshes(), 1);
});

test('useKitchenPayments: cambio notte live -> storica ferma il poll; unmount toglie intervallo e listener', async () => {
  const h = mountPayments({});
  await h.settle();
  assert.equal(clock.pending().length, 1);
  h.setArgs([{ night: '2020-01-01' }]);
  await h.settle();
  assert.equal(clock.pending().length, 0, 'la cleanup dell effect precedente ferma l intervallo');
  h.setArgs([{}]);
  assert.equal(clock.pending().length, 1);
  h.unmount();
  assert.equal(clock.pending().length, 0);
  assert.equal(env.document.count('visibilitychange'), 0);
});

test('useKitchenPayments: poll con rete giu non lancia e non accumula timer (il prossimo giro riprova)', async () => {
  sb.selectError = { message: 'offline' };
  const h = mountPayments({ includeRecent: false });
  await h.settle();
  await clock.advance(15000);
  await h.settle();
  assert.equal(clock.pending().length, 1);
  assert.equal(paymentRefreshes(), 2, 'il poll ha riprovato anche dopo l errore');
});

test('useKitchenPayments: isLiveServiceNight (condizione del poll) — assente/oggi = live, notte passata = no', () => {
  assert.equal(payments.isLiveServiceNight(null), true);
  assert.equal(payments.isLiveServiceNight(undefined), true);
  assert.equal(payments.isLiveServiceNight('2020-01-01'), false);
  const now = new Date('2026-12-10T22:00:00+01:00');
  assert.equal(payments.isLiveServiceNight('2026-12-10', now), true);
  assert.equal(payments.isLiveServiceNight('2026-12-09', now), false);
});

// =================================================================================================
// useKitchenServiceState — 20 s
// =================================================================================================

test('useKitchenServiceState: mount = 1 lettura + 1 intervallo da 20000 ms', async () => {
  const h = mountState();
  await h.settle();
  assert.equal(stateReads(), 1);
  assert.deepEqual(clock.pending(), [{ ms: 20000, repeat: true }]);
});

test('useKitchenServiceState: una lettura ogni 20 s esatti, non prima (baseline S3)', async () => {
  const h = mountState();
  await h.settle();
  await clock.advance(19999);
  assert.equal(stateReads(), 1);
  await clock.advance(1);
  assert.equal(stateReads(), 2);
  await clock.advance(40000);
  assert.equal(stateReads(), 4);
  await h.settle();
});

test('useKitchenServiceState: BUG?/baseline — il poll NON e visibility-aware: con tab nascosta continua a leggere ogni 20 s', async () => {
  env.document.setVisibility('hidden');
  const h = mountState();
  await h.settle();
  const base = stateReads();
  await clock.advance(60000);
  assert.equal(stateReads(), base + 3, 'COMPORTAMENTO ATTUALE: 3 letture a tab nascosta in 60 s (candidato per S3)');
});

test('useKitchenServiceState: focus e ritorno visibile = lettura immediata (hidden no); storage di un altra tab rilegge solo la cache', async () => {
  const h = mountState();
  await h.settle();
  const base = stateReads();
  env.window.dispatch('focus');
  await h.settle();
  assert.equal(stateReads(), base + 1);
  env.document.setVisibility('hidden');
  assert.equal(stateReads(), base + 1, 'hidden non rilegge');
  env.document.setVisibility('visible');
  await h.settle();
  assert.equal(stateReads(), base + 2);
  env.localStorage.setItem('walbox_kitchen_service_state', JSON.stringify({ isOpen: false }));
  env.window.dispatch('storage', { key: 'walbox_kitchen_service_state' });
  h.render();
  assert.equal(h.result.isOpen, false, 'cross-tab: legge la cache senza chiamare la rete');
  assert.equal(stateReads(), base + 2);
  env.window.dispatch('storage', { key: 'altra-chiave' });
  assert.equal(stateReads(), base + 2);
});

test('useKitchenServiceState: unmount toglie intervallo e listener (nessun leak)', async () => {
  const h = mountState();
  await h.settle();
  h.unmount();
  assert.equal(clock.pending().length, 0);
  assert.equal(env.window.count('focus'), 0);
  assert.equal(env.window.count('storage'), 0);
  assert.equal(env.document.count('visibilitychange'), 0);
});

test('useKitchenServiceState: nessuna riga = APERTA; is_open=false = chiusa e salvata in cache; errore lettura = resta la cache (mai bloccare i clienti)', async () => {
  sb.tables.kitchen_service_state = () => null;
  let h = mountState();
  await h.settle();
  assert.equal(h.result.isOpen, true, 'nessuna riga: aperta');
  h.unmount();

  sb.tables.kitchen_service_state = { is_open: false };
  h = mountState();
  await h.settle();
  assert.equal(h.result.isOpen, false);
  assert.deepEqual(JSON.parse(env.localStorage.getItem('walbox_kitchen_service_state')), { isOpen: false });
  h.unmount();

  sb.selectError = { message: 'down' };
  h = mountState();
  assert.equal(h.result.isOpen, false, 'parte dalla cache');
  await h.settle();
  assert.equal(h.result.isOpen, false, 'errore di lettura: cache invariata, nessuna eccezione');
});

test('useKitchenServiceState.setKitchenOpen: solo staff, stato locale cambia SOLO dopo la conferma del server, payload esatto', async () => {
  const h = mountState();
  await h.settle();
  sb.session = { access_token: 't', user: { id: 'u1', is_anonymous: true } };
  const anon = await h.result.setKitchenOpen(false);
  assert.equal(anon.ok, false);
  assert.equal(sb.inserts.length, 0, 'sessione anonima: nessuna scrittura');
  h.render();
  assert.equal(h.result.isOpen, true);

  sb.session = { access_token: 't', user: { id: 'staff-1', is_anonymous: false } };
  sb.writeError = { message: 'denied' };
  const failed = await h.result.setKitchenOpen(false);
  h.render();
  assert.equal(failed.ok, false);
  assert.equal(h.result.isOpen, true, 'scrittura fallita: isOpen invariato');
  assert.ok(h.result.writeError);

  sb.writeError = null;
  const ok = await h.result.setKitchenOpen(false);
  h.render();
  assert.equal(ok.ok, true);
  assert.equal(h.result.isOpen, false);
  const upsert = sb.inserts.at(-1);
  assert.equal(upsert.table, 'kitchen_service_state');
  const [, payload, options] = upsert.ops.find((o) => o[0] === 'upsert');
  assert.deepEqual(Object.keys(payload).sort(), ['is_open', 'updated_at', 'updated_by', 'venue_id']);
  assert.equal(payload.venue_id, 'walrus-main');
  assert.equal(payload.updated_by, 'staff-1');
  assert.deepEqual(options, { onConflict: 'venue_id' });
});

// =================================================================================================
// Inventario statico (chi ha un setInterval oggi) e consumer di /kitchen/solo
// =================================================================================================

function walk(dir) {
  return readdirSync(dir).flatMap((f) => {
    const p = path.join(dir, f);
    if (statSync(p).isDirectory()) return walk(p);
    return /\.(js|jsx)$/.test(f) && !/\.test\./.test(f) ? [p] : [];
  });
}
const rel = (p) => path.relative(ROOT, p).split(path.sep).join('/');

test('inventario: file in src/ che usano setInterval (se S3 ne aggiunge/toglie uno il test va aggiornato di proposito)', () => {
  const files = walk(path.join(ROOT, 'src')).filter((f) => /\bsetInterval\(/.test(readFileSync(f, 'utf8'))).map(rel).sort();
  assert.deepEqual(files, [
    'src/components/kitchen/CustomerCheckout.jsx',
    'src/components/kitchen/VigiliaPromoBanner.jsx',
    'src/hooks/useKitchenMenu.js',
    'src/hooks/useKitchenPayments.js',
    'src/hooks/useKitchenServiceState.js',
    'src/hooks/useOrderPaymentFlow.js',
    'src/pages/AlertView.jsx',
    'src/pages/KitchenPrepBoardView.jsx',
    'src/pages/KitchenSoloService.jsx',
    'src/pages/KitchenTvScreen.jsx',
    'src/pages/NataleStaff.jsx',
  ]);
});

test('costanti di poll nei sorgenti: payments 15 s, service state 20 s, NataleStaff 30 s', () => {
  const read = (f) => readFileSync(path.join(ROOT, f), 'utf8');
  assert.match(read('src/hooks/useKitchenPayments.js'), /const POLL_MS = 15000;/);
  assert.match(read('src/hooks/useKitchenServiceState.js'), /const POLL_MS = 20000;/);
  assert.match(read('src/pages/NataleStaff.jsx'), /const POLL_MS = 30000;/);
});

test('/kitchen/solo: consuma useKitchenOrders (sync adattivo), useKitchenServiceState (20 s) e useKitchenPayments includeRecent:false (15 s)', () => {
  const src = readFileSync(path.join(ROOT, 'src/pages/KitchenSoloService.jsx'), 'utf8');
  assert.match(src, /useKitchenServiceState\(\)/);
  assert.match(src, /useKitchenPayments\(\{[^}]*includeRecent:\s*false[^}]*\}\)/);
  assert.match(src, /useKitchenOrders\(/);
});
