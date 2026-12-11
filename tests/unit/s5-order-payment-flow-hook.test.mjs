// S5 — rete di sicurezza: macchina a stati del pagamento cliente (src/hooks/useOrderPaymentFlow.js).
//   node --test tests/unit/s5-order-payment-flow-hook.test.mjs
// Hook eseguito davvero con mini-runtime React (tests/unit/_s5-hook-harness.mjs), rete e Supabase finti,
// orologio finto (retry ogni 3 s, tick a 1 s). Complementare a sumup-payment-reliability.test.mjs, che
// copre gia: startSumupCheckout, ritorno ?sumup=return -> esito reconcile, nessuna sessione, isReturnTarget=false.
// Qui: avvio pagamento (redirect/errori/doppio click), ciclo di retry, ripresa dal ritorno in primo piano,
// "Paga al banco", scelta cassa/online, finestra online POP, pulizia del marker.
//
// Casi limite e comportamento atteso (letti dal codice):
//  - handlePaySumup: guard (ordine null / onlinePaymentDisabled / payment_abandoned) = no-op; ok -> loading ->
//    redirecting + window.location.href; attempt failed -> pending; errore -> messaggio amichevole, mai redirect.
//  - reconcileCycle: 1 verifica + retry ogni 3 s solo su pending/unknown, tetto 20 retry; esiti definitivi
//    (confirmed/error/idle) puliscono il marker; ordine nel frattempo pagato/annullato = stop; unmount = stop.
//  - handleSwitchToCounter: solo sessione esistente, un solo volo alla volta, errori mappati.
import { test, before, after, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {
  ROOT, createHookTestServer, mountHook, installFakeClock, installBrowserEnv,
  makeFakeSupabase, useFakeSupabase, installFakeFetch, flush,
} from './_s5-hook-harness.mjs';

let server;
let flow;
let lane;
let retry;
let env;
let clock;
let net;
let sb;
const mounted = [];

before(async () => {
  server = await createHookTestServer();
  flow = await server.ssrLoadModule(path.join(ROOT, 'src/hooks/useOrderPaymentFlow.js'));
  lane = await server.ssrLoadModule(path.join(ROOT, 'src/lib/kitchenOnlineLane.js'));
  retry = await server.ssrLoadModule(path.join(ROOT, 'src/lib/sumupReturnRetry.js'));
});

after(async () => { await server.close(); });

beforeEach(() => {
  env = installBrowserEnv();
  clock = installFakeClock();
  sb = useFakeSupabase(makeFakeSupabase());
  sb.rpcHandlers.kitchen_payment_attempt_start = { data: { id: 'att-1', status: 'initiated' }, error: null };
  globalThis.__S5_RELOAD__ = async () => false;
  net = null;
});

afterEach(() => {
  while (mounted.length) mounted.pop().unmount();
  net?.restore();
  clock.restore();
  env.restore();
  delete globalThis.__S5_RELOAD__;
});

const BASE_ORDER = {
  id: 'ord-1', status: 'pending_counter_payment', paymentStatus: 'pending_counter_payment',
  total: 12.5, createdAt: '2026-12-10T19:59:00.000Z', onlinePaymentDisabled: false,
};
const popOrder = (over = {}) => ({ ...BASE_ORDER, status: lane.STATUS_POP, paymentStatus: null, ...over });

function mount(order = BASE_ORDER, isReturnTarget = false) {
  const h = mountHook(flow.useOrderPaymentFlow, [order, isReturnTarget]);
  mounted.push(h);
  return h;
}

const okCheckout = () => ({ status: 200, body: { hosted_checkout_url: 'https://pay.sumup.com/h1' } });

// =================================================================================================
// handlePaySumup
// =================================================================================================

test('pay: percorso felice -> loading poi redirecting, redirect all URL SumUp, importo = order.total, marker scritto', async () => {
  net = installFakeFetch(okCheckout);
  const h = mount();
  assert.equal(h.result.sumup.state, 'idle');
  const p = h.result.handlePaySumup();
  h.render();
  assert.equal(h.result.sumup.state, 'loading', 'subito dopo il click: loading');
  await p;
  h.render();
  assert.equal(h.result.sumup.state, 'redirecting');
  assert.equal(env.window.location.href, 'https://pay.sumup.com/h1');
  assert.equal(sb.rpcCalls[0].name, 'kitchen_payment_attempt_start');
  assert.equal(sb.rpcCalls[0].params.p_amount, 12.5);
  assert.equal(net.calls.length, 1);
  assert.equal(net.calls[0].url, '/api/kitchen-sumup-create-checkout');
  assert.deepEqual(net.calls[0].body, { order_id: 'ord-1', payment_attempt_id: 'att-1' });
  const marker = retry.readPendingMarker(env.localStorage);
  assert.equal(marker.orderId, 'ord-1');
  assert.equal(marker.venue, 'kitchen');
});

test('pay: da /kitchen/natale il marker porta venue natale', async () => {
  env.window.location.pathname = '/kitchen/natale';
  net = installFakeFetch(okCheckout);
  const h = mount();
  await h.result.handlePaySumup();
  assert.equal(retry.readPendingMarker(env.localStorage).venue, 'natale');
});

test('pay: due click ravvicinati riusano la STESSA chiave di idempotenza (sessionStorage), mai chiavi diverse', async () => {
  net = installFakeFetch(okCheckout);
  const h = mount();
  await h.result.handlePaySumup();
  await h.result.handlePaySumup();
  const keys = sb.rpcCalls.map((c) => c.params.p_idempotency_key);
  assert.equal(keys.length, 2);
  assert.equal(keys[0], keys[1], 'stessa chiave => il server deduplica');
  assert.equal(env.sessionStorage.getItem('walbox_sumup_idem_ord-1'), keys[0]);
});

test('pay: ordini diversi hanno chiavi di idempotenza diverse', async () => {
  net = installFakeFetch(okCheckout);
  await mount(BASE_ORDER).result.handlePaySumup();
  await mount({ ...BASE_ORDER, id: 'ord-2' }).result.handlePaySumup();
  assert.notEqual(sb.rpcCalls[0].params.p_idempotency_key, sb.rpcCalls[1].params.p_idempotency_key);
});

test('pay: BUG? doppio click concorrente -> il hook NON ha un guard in volo: 2 attempt_start e 2 create-checkout (dedup solo lato server via chiave)', async () => {
  // Comportamento attuale documentato: OrderPaymentActions non disabilita il bottone RIPROVA in 'loading'
  // (popButtonStyle(false, true)). La sicurezza e' demandata all'idempotenza server-side.
  net = installFakeFetch(okCheckout);
  const h = mount();
  const a = h.result.handlePaySumup();
  const b = h.result.handlePaySumup();
  await Promise.all([a, b]);
  assert.equal(sb.rpcCalls.length, 2);
  assert.equal(net.calls.length, 2);
  assert.equal(sb.rpcCalls[0].params.p_idempotency_key, sb.rpcCalls[1].params.p_idempotency_key);
});

test('pay: attempt gia failed lato server -> stato pending, create-checkout mai chiamato, nessun redirect', async () => {
  sb.rpcHandlers.kitchen_payment_attempt_start = { data: { id: 'att-1', status: 'failed' }, error: null };
  net = installFakeFetch(okCheckout);
  const h = mount();
  await h.result.handlePaySumup();
  h.render();
  assert.equal(h.result.sumup.state, 'pending');
  assert.equal(net.calls.length, 0);
  assert.equal(env.window.location.href, '');
});

test('pay: scheda vecchia (reloadIfStale=true) -> nessuna RPC ne fetch, lo stato resta loading (la pagina si ricarica)', async () => {
  globalThis.__S5_RELOAD__ = async () => true;
  net = installFakeFetch(okCheckout);
  const h = mount();
  await h.result.handlePaySumup();
  h.render();
  assert.equal(h.result.sumup.state, 'loading');
  assert.equal(sb.rpcCalls.length, 0);
  assert.equal(net.calls.length, 0);
});

const ERROR_CASES = [
  ['not_order_owner', 'Sessione ordine non riconosciuta su questo dispositivo. Paga alla cassa.'],
  ['order_already_paid', 'Questo ordine risulta già pagato.'],
  ['order_cancelled', 'Questo ordine è stato annullato.'],
  ['amount_mismatch_live_attempt', 'Importo del pagamento non più allineato all’ordine. Paga alla cassa.'],
  ['amount_mismatch', 'Importo non allineato all’ordine. Riprova o paga alla cassa.'],
  ['invalid_attempt_status', 'Pagamento già in corso. Attendi qualche secondo e riprova.'],
  ['online_payment_disabled', 'Pagamento al banco — comunica il codice ordine alla cassa.'],
  ['missing_session', 'App aggiornata: ricarica la pagina e riprova.'],
  ['invalid_session', 'App aggiornata: ricarica la pagina e riprova.'],
  ['online_payment_expired', 'Il tempo per pagare online è finito. Puoi pagare al banco.'],
  ['order_payment_abandoned', 'Ordine annullato: il pagamento non è stato completato entro 5 minuti.'],
  ['codice_mai_visto', 'Pagamento con SumUp non disponibile ora. Riprova o paga alla cassa.'],
];
for (const [code, message] of ERROR_CASES) {
  test(`pay: create-checkout risponde ${code} -> errore "${message.slice(0, 32)}…", nessun redirect, nessun marker`, async () => {
    net = installFakeFetch(() => ({ status: 409, body: { error: code } }));
    const h = mount();
    await h.result.handlePaySumup();
    h.render();
    assert.equal(h.result.sumup.state, 'error');
    assert.equal(h.result.sumup.error, message);
    assert.equal(env.window.location.href, '');
    assert.equal(retry.readPendingMarker(env.localStorage), null);
  });
}

test('pay: attempt_start in errore (finestra online chiusa) -> messaggio dedicato, create-checkout mai chiamato', async () => {
  sb.rpcHandlers.kitchen_payment_attempt_start = { data: null, error: new Error('online_payment_expired') };
  net = installFakeFetch(okCheckout);
  const h = mount();
  await h.result.handlePaySumup();
  h.render();
  assert.equal(h.result.sumup.error, 'Il tempo per pagare online è finito. Puoi pagare al banco.');
  assert.equal(net.calls.length, 0);
});

test('pay: rete giu (fetch lancia) -> errore generico, mai redirect/marker, il cliente puo riprovare', async () => {
  net = installFakeFetch(() => new TypeError('Failed to fetch'));
  const h = mount();
  await h.result.handlePaySumup();
  h.render();
  assert.equal(h.result.sumup.state, 'error');
  assert.equal(h.result.sumup.error, 'Pagamento con SumUp non disponibile ora. Riprova o paga alla cassa.');
  assert.equal(h.result.showCashFallback, true, 'errore online (anche senza scelta salvata, effectiveChoice=online) -> fallback cassa visibile');
  net.restore();
  net = installFakeFetch(okCheckout);
  await h.result.handlePaySumup();
  h.render();
  assert.equal(h.result.sumup.state, 'redirecting', 'dopo l errore un nuovo tentativo riparte');
});

test('pay: nessuna sessione -> accesso anonimo; se fallisce (no_session) errore generico e nessuna RPC', async () => {
  sb.session = null;
  net = installFakeFetch(okCheckout);
  const h = mount();
  await h.result.handlePaySumup();
  h.render();
  assert.equal(sb.anonSignIns, 1);
  assert.equal(h.result.sumup.state, 'error');
  assert.equal(sb.rpcCalls.length, 0);
});

test('pay: guard no-op -> ordine con online_payment_disabled, ordine payment_abandoned', async () => {
  net = installFakeFetch(okCheckout);
  for (const order of [{ ...BASE_ORDER, onlinePaymentDisabled: true }, { ...BASE_ORDER, status: lane.STATUS_PA }]) {
    const h = mount(order);
    await h.result.handlePaySumup();
    h.render();
    assert.equal(h.result.sumup.state, 'idle');
  }
  assert.equal(sb.rpcCalls.length, 0);
  assert.equal(net.calls.length, 0);
});

test('pay: ordine null non lancia ed espone stato neutro', async () => {
  const h = mount(null);
  await h.result.handlePaySumup();
  assert.equal(h.result.displayStatus, null);
  assert.equal(h.result.isPendingPayment, false);
  assert.equal(h.result.isClosedStatus, false);
  assert.equal(sb.rpcCalls.length, 0);
});

// =================================================================================================
// Ciclo di verifica (ritorno da SumUp) con retry
// =================================================================================================

function reconcileSequence(outcomes) {
  let i = 0;
  return () => {
    const o = outcomes[Math.min(i, outcomes.length - 1)];
    i += 1;
    if (o === 'THROW') return new TypeError('network down');
    if (typeof o === 'number') return { status: o, body: { error: 'boom' } };
    return { status: 200, body: { outcome: o } };
  };
}

test('retry: pending, pending, confirmed -> 3 fetch a 0 / +3 s / +6 s, stato finale confirmed, marker pulito', async () => {
  retry.writePendingMarker(env.localStorage, { orderId: 'ord-1', venue: 'kitchen', now: clock.now() });
  net = installFakeFetch(reconcileSequence(['pending', 'pending', 'confirmed']));
  const h = mount(BASE_ORDER, true);
  await h.settle();
  assert.equal(net.calls.length, 1);
  assert.equal(h.result.sumup.state, 'pending');
  await clock.advance(2999);
  assert.equal(net.calls.length, 1, 'prima di 3 s nessun retry');
  await clock.advance(1);
  assert.equal(net.calls.length, 2);
  await clock.advance(3000);
  await h.settle();
  assert.equal(net.calls.length, 3);
  assert.equal(h.result.sumup.state, 'confirmed');
  assert.equal(retry.readPendingMarker(env.localStorage), null);
  await clock.advance(30000);
  assert.equal(net.calls.length, 3, 'esito definitivo: nessun altro tentativo');
});

test('retry: il tentativo automatico e silenzioso (non torna a verifying) mentre la risposta e in volo', async () => {
  let release;
  const gate = new Promise((r) => { release = r; });
  net = installFakeFetch(async (url, init, n) => {
    if (n === 1) return { status: 200, body: { outcome: 'pending' } };
    await gate;
    return { status: 200, body: { outcome: 'pending' } };
  });
  const h = mount(BASE_ORDER, true);
  await h.settle();
  await clock.advance(3000);
  h.render();
  assert.equal(net.calls.length, 2);
  assert.equal(h.result.sumup.state, 'pending', 'niente lampeggio verifying a ogni retry');
  release();
  await h.settle();
});

test('retry: tetto di 60 s -> 1 + 20 verifiche poi stop; il pulsante manuale riavvia un ciclo nuovo', async () => {
  net = installFakeFetch(reconcileSequence(['pending']));
  const h = mount(BASE_ORDER, true);
  await h.settle();
  await clock.advance(120000);
  assert.equal(net.calls.length, 1 + retry.RETRY_MAX_ATTEMPTS);
  assert.equal(h.result.sumup.state, 'pending');
  assert.equal(clock.pending().length, 0, 'nessun timer residuo dopo il tetto');
  h.render();
  assert.equal(h.result.showCashFallback, true, 'dopo il tetto resta pending: fallback cassa visibile');
  h.result.runReconciliation();
  await h.settle();
  assert.equal(net.calls.length, 2 + retry.RETRY_MAX_ATTEMPTS, 'una verifica subito');
  await clock.advance(3000);
  assert.equal(net.calls.length, 3 + retry.RETRY_MAX_ATTEMPTS, 'e riparte il ciclo di retry');
});

test('retry: rete giu e HTTP 500 sono "unknown" e vengono ritentati; poi un confirmed chiude il ciclo', async () => {
  net = installFakeFetch(reconcileSequence(['THROW', 500, 'confirmed']));
  const h = mount(BASE_ORDER, true);
  await h.settle();
  assert.equal(h.result.sumup.state, 'unknown');
  await clock.advance(3000);
  await clock.advance(3000);
  await h.settle();
  assert.equal(net.calls.length, 3);
  assert.equal(h.result.sumup.state, 'confirmed');
});

test('retry: esito failed -> errore con messaggio, NESSUN retry, marker pulito, fallback cassa visibile con scelta online', async () => {
  retry.writePendingMarker(env.localStorage, { orderId: 'ord-1', venue: 'kitchen', now: clock.now() });
  net = installFakeFetch(reconcileSequence(['failed']));
  const h = mount(BASE_ORDER, true);
  await h.settle();
  assert.equal(h.result.sumup.state, 'error');
  assert.equal(h.result.sumup.error, 'Il pagamento non è andato a buon fine. Riprova o paga alla cassa.');
  await clock.advance(30000);
  assert.equal(net.calls.length, 1);
  assert.equal(retry.readPendingMarker(env.localStorage), null);
  h.result.choosePayment('online');
  h.render();
  assert.equal(h.result.showCashFallback, true);
});

test('retry: no_pending_attempt -> idle senza retry, marker pulito', async () => {
  retry.writePendingMarker(env.localStorage, { orderId: 'ord-1', venue: 'kitchen', now: clock.now() });
  net = installFakeFetch(reconcileSequence(['no_pending_attempt']));
  const h = mount(BASE_ORDER, true);
  await h.settle();
  assert.equal(h.result.sumup.state, 'idle');
  await clock.advance(30000);
  assert.equal(net.calls.length, 1);
  assert.equal(retry.readPendingMarker(env.localStorage), null);
});

test('retry: ordine diventa paid (realtime) mentre si riprova -> il retry gia in coda non produce altre fetch', async () => {
  net = installFakeFetch(reconcileSequence(['pending']));
  const h = mount(BASE_ORDER, true);
  await h.settle();
  assert.equal(net.calls.length, 1);
  h.setArgs([{ ...BASE_ORDER, paymentStatus: 'paid', status: 'received' }, true]);
  await clock.advance(3000);
  await h.settle();
  assert.equal(net.calls.length, 2, 'il timer gia armato fa UNA verifica (silenziosa)...');
  await clock.advance(60000);
  assert.equal(net.calls.length, 2, '...ma poi non ne programma altre: ordine chiuso');
});

test('retry: unmount ferma i timer e un esito tardivo non tocca lo stato', async () => {
  net = installFakeFetch(reconcileSequence(['pending']));
  const h = mount(BASE_ORDER, true);
  await h.settle();
  h.unmount();
  await clock.advance(60000);
  assert.equal(net.calls.length, 1);
  assert.equal(clock.pending().length, 0);
});

test('retry: runReconciliation concorrenti -> una sola richiesta in volo (mai verifiche parallele)', async () => {
  let release;
  const gate = new Promise((r) => { release = r; });
  net = installFakeFetch(async () => { await gate; return { status: 200, body: { outcome: 'confirmed' } }; });
  const h = mount(BASE_ORDER, false);
  h.result.runReconciliation();
  h.result.runReconciliation();
  h.result.runReconciliation();
  await flush();
  assert.equal(net.calls.length, 1);
  release();
  await h.settle();
  assert.equal(h.result.sumup.state, 'confirmed');
});

test('retry: la reconcile automatica parte UNA volta sola anche se l ordine si ri-renderizza', async () => {
  net = installFakeFetch(reconcileSequence(['confirmed']));
  const h = mount(BASE_ORDER, true);
  await h.settle();
  h.setArgs([{ ...BASE_ORDER, total: 13 }, true]);
  await h.settle();
  assert.equal(net.calls.length, 1);
});

// =================================================================================================
// Ritorno in primo piano (visibilitychange / pageshow)
// =================================================================================================

test('resume: tab di nuovo visibile con marker fresco dello STESSO ordine -> riparte la verifica', async () => {
  retry.writePendingMarker(env.localStorage, { orderId: 'ord-1', venue: 'kitchen', now: clock.now() });
  net = installFakeFetch(reconcileSequence(['confirmed']));
  const h = mount(BASE_ORDER, false);
  env.document.setVisibility('hidden');
  env.document.setVisibility('visible');
  await h.settle();
  assert.equal(net.calls.length, 1);
  assert.equal(h.result.sumup.state, 'confirmed');
});

test('resume: marker di un ALTRO ordine, scaduto, o assente -> nessuna verifica', async () => {
  net = installFakeFetch(reconcileSequence(['confirmed']));
  const h = mount(BASE_ORDER, false);
  retry.writePendingMarker(env.localStorage, { orderId: 'altro', venue: 'kitchen', now: clock.now() });
  env.document.setVisibility('visible');
  retry.writePendingMarker(env.localStorage, { orderId: 'ord-1', venue: 'kitchen', now: clock.now() - lane.ONLINE_RETRY_WINDOW_MS - 1 });
  env.document.setVisibility('visible');
  env.localStorage.removeItem(retry.PENDING_MARKER_KEY);
  env.document.setVisibility('visible');
  await h.settle();
  assert.equal(net.calls.length, 0);
});

test('resume: ordine gia pagato/annullato/consegnato/abbandonato -> nessuna verifica al ritorno', async () => {
  net = installFakeFetch(reconcileSequence(['confirmed']));
  for (const over of [{ paymentStatus: 'paid' }, { status: 'cancelled' }, { status: 'delivered' }, { status: lane.STATUS_PA }]) {
    retry.writePendingMarker(env.localStorage, { orderId: 'ord-1', venue: 'kitchen', now: clock.now() });
    const h = mount({ ...BASE_ORDER, ...over }, false);
    env.document.setVisibility('visible');
    await h.settle();
  }
  assert.equal(net.calls.length, 0);
});

test('resume: pageshow da bfcache (persisted) riparte, pageshow normale no; stato redirecting senza marker riparte', async () => {
  retry.writePendingMarker(env.localStorage, { orderId: 'ord-1', venue: 'kitchen', now: clock.now() });
  net = installFakeFetch(reconcileSequence(['pending']));
  const h = mount(BASE_ORDER, false);
  env.window.dispatch('pageshow', { persisted: false });
  await h.settle();
  assert.equal(net.calls.length, 0);
  env.window.dispatch('pageshow', { persisted: true });
  await h.settle();
  assert.equal(net.calls.length, 1);
});

test('resume: stato redirecting (partito per SumUp) e ritorno visibile -> verifica anche senza marker', async () => {
  net = installFakeFetch((url) => (url.includes('create-checkout') ? okCheckout() : { status: 200, body: { outcome: 'confirmed' } }));
  const h = mount(BASE_ORDER, false);
  await h.result.handlePaySumup();
  await h.settle();
  assert.equal(h.result.sumup.state, 'redirecting');
  env.localStorage.removeItem(retry.PENDING_MARKER_KEY);
  env.document.setVisibility('visible');
  await h.settle();
  assert.equal(net.calls.filter((c) => c.url.includes('reconcile')).length, 1);
  assert.equal(h.result.sumup.state, 'confirmed');
});

test('resume: ogni ritorno visibile chiama reloadIfStale (I-6)', async () => {
  let n = 0;
  globalThis.__S5_RELOAD__ = async () => { n += 1; return false; };
  mount();
  env.document.setVisibility('hidden');
  assert.equal(n, 0, 'hidden non controlla');
  env.document.setVisibility('visible');
  assert.equal(n, 1);
});

test('marker: ordine pagato/annullato/abbandonato/consegnato -> marker di QUELL ordine pulito; di un altro ordine no', async () => {
  retry.writePendingMarker(env.localStorage, { orderId: 'ord-1', venue: 'kitchen', now: clock.now() });
  const h = mount(BASE_ORDER, false);
  assert.ok(retry.readPendingMarker(env.localStorage), 'ordine ancora aperto: marker intatto');
  h.setArgs([{ ...BASE_ORDER, paymentStatus: 'paid', status: 'received' }, false]);
  assert.equal(retry.readPendingMarker(env.localStorage), null);

  retry.writePendingMarker(env.localStorage, { orderId: 'altro', venue: 'kitchen', now: clock.now() });
  mount({ ...BASE_ORDER, status: 'cancelled' }, false);
  assert.equal(retry.readPendingMarker(env.localStorage)?.orderId, 'altro');
});

// =================================================================================================
// Paga al banco (switch to counter)
// =================================================================================================

const SWITCH_URL = '/api/kitchen-customer-switch-to-counter';

test('switch: ok -> done, POST con Bearer e order_id, nessun accesso anonimo creato', async () => {
  net = installFakeFetch(() => ({ status: 200, body: { outcome: 'switched_to_counter' } }));
  const h = mount(popOrder());
  await h.result.handleSwitchToCounter();
  h.render();
  assert.equal(h.result.switchState.state, 'done');
  assert.equal(net.calls[0].url, SWITCH_URL);
  assert.equal(net.calls[0].init.headers.Authorization, 'Bearer tok-abc');
  assert.deepEqual(net.calls[0].body, { order_id: 'ord-1' });
  assert.equal(sb.anonSignIns, 0, 'una sessione anonima nuova non sarebbe la proprietaria (403)');
});

test('switch: nessuna sessione -> errore missing_session e zero fetch', async () => {
  sb.session = null;
  net = installFakeFetch(() => ({ status: 200, body: { outcome: 'switched_to_counter' } }));
  const h = mount(popOrder());
  await h.result.handleSwitchToCounter();
  h.render();
  assert.equal(h.result.switchState.state, 'error');
  assert.equal(h.result.switchState.error, lane.switchErrorMessage({ error: 'missing_session' }));
  assert.equal(net.calls.length, 0);
});

test('switch: risposte di errore mappate (not_order_owner, ordine cambiato, incerto, esito sconosciuto) e mai "done"', async () => {
  const cases = [
    [403, { error: 'not_order_owner' }],
    [409, { error: 'order_not_pending_online_payment' }],
    [503, { error: 'switch_to_counter_uncertain', retryable: false }],
    [503, { error: 'switch_to_counter_uncertain', retryable: true }],
    [200, { outcome: 'qualcosa_di_nuovo' }],
    [500, {}],
  ];
  for (const [status, body] of cases) {
    net = installFakeFetch(() => ({ status, body }));
    const h = mount(popOrder());
    await h.result.handleSwitchToCounter();
    h.render();
    assert.equal(h.result.switchState.state, 'error', JSON.stringify(body));
    assert.equal(h.result.switchState.error, lane.switchErrorMessage(body));
    net.restore();
  }
});

test('switch: rete giu -> errore, e il flag in volo si libera (si puo riprovare)', async () => {
  net = installFakeFetch(() => new TypeError('Failed to fetch'));
  const h = mount(popOrder());
  await h.result.handleSwitchToCounter();
  h.render();
  assert.equal(h.result.switchState.state, 'error');
  net.restore();
  net = installFakeFetch(() => ({ status: 200, body: { outcome: 'switched_to_counter' } }));
  await h.result.handleSwitchToCounter();
  h.render();
  assert.equal(h.result.switchState.state, 'done');
});

test('switch: doppio click concorrente -> UNA sola POST (guard in volo)', async () => {
  let release;
  const gate = new Promise((r) => { release = r; });
  net = installFakeFetch(async () => { await gate; return { status: 200, body: { outcome: 'switched_to_counter' } }; });
  const h = mount(popOrder());
  const a = h.result.handleSwitchToCounter();
  const b = h.result.handleSwitchToCounter();
  release();
  await Promise.all([a, b]);
  assert.equal(net.calls.length, 1);
});

test('switch: senza ordine -> no-op', async () => {
  net = installFakeFetch(() => ({ status: 200, body: {} }));
  const h = mount(null);
  await h.result.handleSwitchToCounter();
  assert.equal(net.calls.length, 0);
  assert.equal(h.result.switchState.state, 'idle');
});

// =================================================================================================
// Scelta cassa/online (bivio)
// =================================================================================================

test('bivio: nessuna scelta -> null; choosePayment salva per ordine e sopravvive a un nuovo mount', async () => {
  const h = mount();
  assert.equal(h.result.paymentChoice, null);
  assert.equal(h.result.effectiveChoice, null);
  h.result.choosePayment('counter');
  h.render();
  assert.equal(h.result.paymentChoice, 'counter');
  assert.equal(h.result.effectiveChoice, 'counter');
  assert.equal(h.result.showCashFallback, true);
  assert.equal(env.localStorage.getItem('walbox_kitchen_payment_choice_ord-1'), 'counter');
  assert.equal(mount().result.paymentChoice, 'counter', 'sopravvive al refresh');
});

test('bivio: la scelta e indipendente per ordine (AC7) e rememberCounterPaymentChoice imposta counter', async () => {
  flow.rememberCounterPaymentChoice('ord-1');
  assert.equal(mount().result.paymentChoice, 'counter');
  assert.equal(mount({ ...BASE_ORDER, id: 'ord-2' }).result.paymentChoice, null);
});

test('bivio: onlinePaymentDisabled (server) batte una scelta "online" salvata -> counter forzato', async () => {
  env.localStorage.setItem('walbox_kitchen_payment_choice_ord-1', 'online');
  const h = mount({ ...BASE_ORDER, onlinePaymentDisabled: true });
  assert.equal(h.result.onlinePaymentDisabled, true);
  assert.equal(h.result.effectiveChoice, 'counter');
  assert.equal(h.result.showCashFallback, true);
});

test('bivio: scelta online -> fallback cassa solo negli stati error/pending/unknown', async () => {
  env.localStorage.setItem('walbox_kitchen_payment_choice_ord-1', 'online');
  const h = mount();
  assert.equal(h.result.effectiveChoice, 'online');
  assert.equal(h.result.showCashFallback, false, 'idle');
  net = installFakeFetch(() => ({ status: 409, body: { error: 'amount_mismatch' } }));
  await h.result.handlePaySumup();
  h.render();
  assert.equal(h.result.showCashFallback, true, 'error');
});

test('bivio: sumup non idle senza scelta salvata -> effectiveChoice online', async () => {
  net = installFakeFetch(okCheckout);
  const h = mount();
  await h.result.handlePaySumup();
  h.render();
  assert.equal(h.result.effectiveChoice, 'online');
});

test('bivio: handleChooseOnline salva "online" e avvia il pagamento', async () => {
  net = installFakeFetch(okCheckout);
  const h = mount();
  h.result.handleChooseOnline();
  await h.settle();
  assert.equal(env.localStorage.getItem('walbox_kitchen_payment_choice_ord-1'), 'online');
  assert.equal(h.result.sumup.state, 'redirecting');
});

test('bivio: storage non disponibile non rompe il hook (scelta non persistita, nessuna eccezione)', async () => {
  env.localStorage.getItem = () => { throw new Error('denied'); };
  env.localStorage.setItem = () => { throw new Error('denied'); };
  const h = mount();
  assert.equal(h.result.paymentChoice, null);
  assert.doesNotThrow(() => h.result.choosePayment('counter'));
});

// =================================================================================================
// Stati derivati e finestra online POP
// =================================================================================================

test('derivati: ordine chiuso con paymentStatus pending_counter_payment stale non e mai un bivio pagabile (AC4)', async () => {
  for (const status of ['cancelled', 'delivered']) {
    const h = mount({ ...BASE_ORDER, status });
    assert.equal(h.result.isClosedStatus, true);
    assert.equal(h.result.isPendingPayment, false);
    assert.equal(h.result.displayStatus, status);
  }
  const open = mount();
  assert.equal(open.result.isPendingPayment, true);
  assert.equal(open.result.displayStatus, 'pending_counter_payment');
});

test('POP: finestra online e tick a 1 s -> active, poi retry_closed a 4:30, poi closing a 5:00 e il tick si ferma', async () => {
  const created = new Date(clock.now() - 268000).toISOString();
  const h = mount(popOrder({ createdAt: created }));
  assert.equal(h.result.isPendingOnline, true);
  assert.equal(h.result.onlinePhase, 'active');
  assert.deepEqual(clock.pending(), [{ ms: 1000, repeat: true }], 'un solo tick a 1 s');
  await clock.advance(1000);
  h.render();
  assert.equal(h.result.onlineWindow.secondsLeft, 1);
  await clock.advance(2000);
  h.render();
  assert.equal(h.result.onlinePhase, 'retry_closed');
  assert.equal(clock.pending().length, 1, 'il tick continua in retry_closed');
  await clock.advance(lane.ONLINE_EXPIRY_MS - lane.ONLINE_RETRY_WINDOW_MS);
  h.render();
  assert.equal(h.result.onlinePhase, 'closing');
  assert.equal(clock.pending().length, 0, 'a finestra chiusa nessun timer residuo');
});

test('POP: createdAt mancante/invalido -> nessun timer (secondsLeft null), mai un crash', async () => {
  for (const createdAt of [undefined, null, 'non-una-data']) {
    const h = mount(popOrder({ createdAt }));
    assert.equal(h.result.onlineWindow.secondsLeft, null);
    assert.equal(clock.pending().length, 0);
    h.unmount();
  }
});

test('POP: ordini non POP (bivio, PA) non attivano mai il tick e non espongono finestra', async () => {
  const h = mount();
  assert.equal(h.result.isPendingOnline, false);
  assert.equal(h.result.onlineWindow, null);
  const pa = mount({ ...BASE_ORDER, status: lane.STATUS_PA });
  assert.equal(pa.result.isAbandoned, true);
  assert.equal(clock.pending().length, 0);
});

test('unmount: rimuove i listener di visibilita/pageshow (nessun leak) e i timer', async () => {
  const h = mount(popOrder());
  assert.ok(env.document.count('visibilitychange') >= 2);
  assert.equal(env.window.count('pageshow'), 1);
  h.unmount();
  assert.equal(env.document.count('visibilitychange'), 0);
  assert.equal(env.window.count('pageshow'), 0);
  assert.equal(clock.pending().length, 0);
});

// =================================================================================================
// useResumePendingSumup
// =================================================================================================

function mountResume(args) {
  const h = mountHook(flow.useResumePendingSumup, [args]);
  mounted.push(h);
  return h;
}

test('useResumePendingSumup: marker fresco di un ordine mio -> location.replace verso la schermata di ritorno', () => {
  retry.writePendingMarker(env.localStorage, { orderId: 'ord-9', venue: 'kitchen', now: clock.now() });
  mountResume({ venue: 'kitchen', enabled: true, getOwnedIds: () => ['ord-9'] });
  assert.deepEqual(env.window.location.replaced, ['/kitchen/status?orderId=ord-9&sumup=return']);
});

test('useResumePendingSumup: ordine non mio o marker scaduto -> marker pulito, nessun redirect; enabled=false -> nulla', () => {
  retry.writePendingMarker(env.localStorage, { orderId: 'ord-9', venue: 'kitchen', now: clock.now() });
  mountResume({ venue: 'kitchen', enabled: true, getOwnedIds: () => ['altro'] });
  assert.equal(env.window.location.replaced.length, 0);
  assert.equal(retry.readPendingMarker(env.localStorage), null);

  retry.writePendingMarker(env.localStorage, { orderId: 'ord-9', venue: 'kitchen', now: clock.now() });
  mountResume({ venue: 'kitchen', enabled: false, getOwnedIds: () => ['ord-9'] });
  assert.equal(env.window.location.replaced.length, 0);
  assert.ok(retry.readPendingMarker(env.localStorage), 'disabilitato: marker intatto');
});

test('useResumePendingSumup: marker di un altro locale non si tocca; getOwnedIds che lancia non rompe', () => {
  retry.writePendingMarker(env.localStorage, { orderId: 'ord-9', venue: 'natale', now: clock.now() });
  mountResume({ venue: 'kitchen', enabled: true, getOwnedIds: () => ['ord-9'] });
  assert.equal(env.window.location.replaced.length, 0);
  assert.ok(retry.readPendingMarker(env.localStorage));
  assert.doesNotThrow(() => mountResume({ venue: 'kitchen', enabled: true, getOwnedIds: () => { throw new Error('x'); } }));
});

test('useResumePendingSumup: pageshow persisted ricontrolla il marker', () => {
  mountResume({ venue: 'kitchen', enabled: true, getOwnedIds: () => ['ord-9'] });
  retry.writePendingMarker(env.localStorage, { orderId: 'ord-9', venue: 'kitchen', now: clock.now() });
  env.window.dispatch('pageshow', { persisted: false });
  assert.equal(env.window.location.replaced.length, 0);
  env.window.dispatch('pageshow', { persisted: true });
  assert.equal(env.window.location.replaced.length, 1);
});
