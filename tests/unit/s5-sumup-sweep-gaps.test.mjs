// S5 — rete di sicurezza: sweep di riconciliazione SumUp (api/_lib/sumupReconcileSweep.js + handler cron
// api/kitchen-sumup-reconcile-sweep.js).   node --test tests/unit/s5-sumup-sweep-gaps.test.mjs
//
// GIA coperto da sumup-reconcile-sweep.test.mjs (non duplicato qui): PAID/FAILED/EXPIRED/PENDING, promozione
// failed(sumup_failed), recovery provider_ref, checkout_reference diverso, isolamento per attempt, finestra tardiva
// R3 (PAID su chiusi, lost_race, importi, 5xx, budget, query) e K6-b (flag), readSweepConfig.
// Qui solo i buchi: (A) lista aperta — importo diverso, id checkout non verificabile, lost_race, errore lista,
// recovery ambigua, rete/JSON/5xx, CANCELLED e stati sconosciuti, idempotenza tra giri, "mai rimborsi / mai nuovi
// attempt / solo GET"; (B) l'handler HTTP del cron (CRON_SECRET, metodo, env, config da env, esito).
// Zero rete reale: fetch sempre finto, nessun client Supabase reale raggiunge una rete.
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import process from 'node:process';
import { runReconcileSweep } from '../../api/_lib/sumupReconcileSweep.js';
import handler from '../../api/kitchen-sumup-reconcile-sweep.js';

const origConsole = { error: console.error, warn: console.warn };
beforeEach(() => { console.error = () => {}; console.warn = () => {}; });
afterEach(() => { console.error = origConsole.error; console.warn = origConsole.warn; });

const res = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });

function makeAdmin({ attempts = [], listError = null, rpc = {} } = {}) {
  const rpcCalls = [];
  const queries = [];
  const from = (table) => {
    assert.equal(table, 'kitchen_payments');
    const q = { calls: [] };
    queries.push(q);
    const rec = (name) => (...args) => { q.calls.push([name, ...args]); return builder; };
    const builder = {
      select: rec('select'), eq: rec('eq'), or: rec('or'), not: rec('not'), gte: rec('gte'), order: rec('order'),
      in: (col, vals) => { q.calls.push(['in', col, vals]); if (vals.includes('cancelled')) q.late = true; return builder; },
      limit: async (n) => {
        q.calls.push(['limit', n]);
        if (q.late) return { data: [], error: null };
        return listError ? { data: null, error: listError } : { data: attempts, error: null };
      },
    };
    return builder;
  };
  return {
    from, __queries: queries, __rpcCalls: rpcCalls,
    rpc: async (name, params) => {
      rpcCalls.push({ name, params });
      const h = rpc[name];
      return typeof h === 'function' ? h(params) : (h ?? { data: null, error: null });
    },
  };
}
const att = (o = {}) => ({ id: 'att-1', order_id: 'ord-1', amount: 10, provider: 'sumup', method: 'sumup_online', status: 'initiated', provider_ref: 'co-1', ...o });
const co = (o = {}) => ({ id: 'co-1', checkout_reference: 'att-1', amount: 10, status: 'PAID', ...o });
const sweep = (admin, fetchImpl) => runReconcileSweep({ supabaseAdmin: admin, sumupApiKey: 'k', fetchImpl });
const names = (admin) => admin.__rpcCalls.map((c) => c.name);

// ============================================================ (A) lista aperta ============================

test('PAID con importo diverso su attempt aperto -> fail sumup_amount_mismatch, mai confirm', async () => {
  const admin = makeAdmin({ attempts: [att()] });
  const s = await sweep(admin, async () => res(200, co({ amount: 99 })));
  assert.equal(s.failed, 1);
  assert.equal(s.confirmed, 0);
  assert.deepEqual(names(admin), ['kitchen_payment_fail']);
  assert.equal(admin.__rpcCalls[0].params.p_reason, 'sumup_amount_mismatch');
});

test('PAID con id checkout diverso dal provider_ref -> errore segnalato, 0 confirm, 0 fail, attempt resta aperto', async () => {
  const admin = makeAdmin({ attempts: [att()] });
  const s = await sweep(admin, async () => res(200, co({ id: 'co-ALTRO' })));
  assert.equal(s.confirmed, 0);
  assert.equal(s.failed, 0);
  assert.equal(admin.__rpcCalls.length, 0);
  assert.equal(s.errors.length, 1);
  assert.equal(s.errors[0].error, 'sumup_checkout_unverified');
  assert.equal(s.checked, 1);
});

test('lost_race sulla lista aperta (banco ha vinto) -> NON confirmed, unknown + needsManualReconciliation', async () => {
  const admin = makeAdmin({ attempts: [att()], rpc: { kitchen_payment_confirm: { data: { id: 'counter-pay' }, error: null } } });
  const s = await sweep(admin, async () => res(200, co()));
  assert.equal(s.confirmed, 0);
  assert.equal(s.unknown, 1);
  assert.deepEqual(s.needsManualReconciliation, ['att-1']);
});

test('errore sulla lista aperta -> summary con list_failed, zero chiamate SumUp, zero RPC, nessuna eccezione', async () => {
  const admin = makeAdmin({ listError: { message: 'db down' } });
  let calls = 0;
  const s = await sweep(admin, async () => { calls += 1; return res(200, []); });
  assert.deepEqual(s.errors, [{ attemptId: null, error: 'list_failed:db down' }]);
  assert.equal(s.checked, 0);
  assert.equal(calls, 0);
  assert.equal(admin.__rpcCalls.length, 0);
});

test('recovery ambigua (2 checkout per lo stesso attempt) -> unknown + needsManual, nessuna GET by-id, nessun set_provider_ref', async () => {
  const admin = makeAdmin({ attempts: [att({ provider_ref: null })] });
  const urls = [];
  const s = await sweep(admin, async (url) => {
    urls.push(String(url));
    return res(200, [{ id: 'c1', checkout_reference: 'att-1' }, { id: 'c2', checkout_reference: 'att-1' }]);
  });
  assert.equal(s.unknown, 1);
  assert.deepEqual(s.needsManualReconciliation, ['att-1']);
  assert.equal(urls.length, 1);
  assert.equal(admin.__rpcCalls.length, 0);
});

test('provider irraggiungibile (rete, 5xx, JSON illeggibile) sulla lista aperta -> unknown, 0 RPC, il giro continua', async () => {
  const admin = makeAdmin({ attempts: [att({ id: 'a1', provider_ref: 'c1' }), att({ id: 'a2', provider_ref: 'c2' }), att({ id: 'a3', provider_ref: 'c3' }), att({ id: 'a4', provider_ref: 'c4' })] });
  const s = await sweep(admin, async (url) => {
    if (String(url).endsWith('/c1')) throw new TypeError('network down');
    if (String(url).endsWith('/c2')) return res(503, { error: 'x' });
    if (String(url).endsWith('/c3')) return { ok: true, status: 200, json: async () => { throw new SyntaxError('bad json'); } };
    return res(200, co({ id: 'c4', checkout_reference: 'a4', status: 'PENDING' }));
  });
  assert.equal(s.unknown, 3);
  assert.equal(s.pending, 1);
  assert.equal(admin.__rpcCalls.length, 0);
  assert.deepEqual(s.errors, []);
});

test('CANCELLED -> fail sumup_cancelled; stato sconosciuto (PROCESSING) -> resta pending, nessuna RPC', async () => {
  const admin = makeAdmin({ attempts: [att({ id: 'a1', provider_ref: 'c1' }), att({ id: 'a2', provider_ref: 'c2' })] });
  const s = await sweep(admin, async (url) => (String(url).endsWith('/c1')
    ? res(200, co({ id: 'c1', checkout_reference: 'a1', status: 'CANCELLED' }))
    : res(200, co({ id: 'c2', checkout_reference: 'a2', status: 'PROCESSING' }))));
  assert.equal(s.failed, 1);
  assert.equal(s.pending, 1);
  assert.deepEqual(admin.__rpcCalls.map((c) => [c.name, c.params.p_reason]), [['kitchen_payment_fail', 'sumup_cancelled']]);
});

test('idempotenza: stesso PAID rivisto in due giri -> stesso esito, ogni giro una sola confirm con lo stesso attempt/provider_ref', async () => {
  const admin = makeAdmin({ attempts: [att()], rpc: { kitchen_payment_confirm: { data: { id: 'att-1' }, error: null } } });
  const fetchImpl = async () => res(200, co());
  const s1 = await sweep(admin, fetchImpl);
  const s2 = await sweep(admin, fetchImpl);
  assert.equal(s1.confirmed, 1);
  assert.equal(s2.confirmed, 1);
  assert.deepEqual(names(admin), ['kitchen_payment_confirm', 'kitchen_payment_confirm']);
  assert.deepEqual(admin.__rpcCalls[0].params.p_attempt_id, admin.__rpcCalls[1].params.p_attempt_id);
  assert.equal(admin.__rpcCalls[0].params.p_provider_ref, 'co-1');
});

test('idempotenza: attempt gia risolto da webhook a meta giro (status succeeded nella riga letta) -> nessuna RPC, non conta come confirmed', async () => {
  const admin = makeAdmin({ attempts: [att({ status: 'succeeded' })] });
  const s = await sweep(admin, async () => res(200, co()));
  assert.equal(s.confirmed, 0);
  assert.equal(s.unknown, 1, 'COMPORTAMENTO ATTUALE: already_resolved e contato come unknown (non esiste un contatore dedicato)');
  assert.equal(admin.__rpcCalls.length, 0);
});

test('mai rimborsi, mai nuovi attempt, solo GET verso SumUp: tutte le RPC ammesse sono confirm/fail/set_provider_ref e le query sono su direction=charge', async () => {
  const admin = makeAdmin({
    attempts: [att({ id: 'p', provider_ref: 'cp' }), att({ id: 'f', provider_ref: 'cf' }), att({ id: 'n', provider_ref: null })],
    rpc: { kitchen_payment_confirm: { data: { id: 'p' }, error: null } },
  });
  const calls = [];
  await sweep(admin, async (url, opts = {}) => {
    calls.push({ url: String(url), method: opts.method });
    const u = String(url);
    if (u.includes('checkout_reference=')) return res(200, [{ id: 'cn', checkout_reference: 'n', status: 'FAILED', amount: 10 }]);
    if (u.endsWith('/cp')) return res(200, co({ id: 'cp', checkout_reference: 'p' }));
    if (u.endsWith('/cf')) return res(200, co({ id: 'cf', checkout_reference: 'f', status: 'FAILED' }));
    return res(200, co({ id: 'cn', checkout_reference: 'n', status: 'EXPIRED' }));
  });
  const allowed = new Set(['kitchen_payment_confirm', 'kitchen_payment_fail', 'kitchen_payment_attempt_set_provider_ref']);
  assert.ok(names(admin).length >= 3);
  for (const n of names(admin)) assert.ok(allowed.has(n), `RPC non ammessa nella sweep: ${n}`);
  for (const c of calls) {
    assert.equal(c.method, undefined, `solo GET verso SumUp: ${c.url}`);
    assert.match(c.url, /^https:\/\/api\.sumup\.com\/v0\.1\/checkouts/);
    assert.doesNotMatch(c.url, /refund/i);
  }
  for (const q of admin.__queries) {
    assert.deepEqual(q.calls.find((x) => x[0] === 'eq' && x[1] === 'direction'), ['eq', 'direction', 'charge']);
    assert.deepEqual(q.calls.find((x) => x[0] === 'eq' && x[1] === 'provider'), ['eq', 'provider', 'sumup']);
  }
});

test('provider che lancia SEMPRE (anche sulla finestra tardiva) -> la sweep ritorna comunque il summary, mai eccezioni', async () => {
  const admin = makeAdmin({ attempts: [att({ provider_ref: null }), att({ id: 'a2', provider_ref: 'c2' })] });
  const s = await sweep(admin, async () => { throw new TypeError('network down'); });
  assert.equal(s.unknown, 2);
  assert.equal(admin.__rpcCalls.length, 0);
});

test('invariante contatori: ogni attempt aperto controllato finisce in UN solo bucket (confirmed+failed+pending+unknown+errors)', async () => {
  const admin = makeAdmin({
    attempts: [att({ id: 'a1', provider_ref: 'c1' }), att({ id: 'a2', provider_ref: 'c2' }), att({ id: 'a3', provider_ref: 'c3' }), att({ id: 'a4', provider_ref: 'c4' }), att({ id: 'a5', provider_ref: 'c5' })],
    rpc: { kitchen_payment_confirm: (p) => (p.p_attempt_id === 'a5' ? { data: null, error: { message: 'rpc boom' } } : { data: { id: p.p_attempt_id }, error: null }) },
  });
  const status = { c1: 'PAID', c2: 'FAILED', c3: 'PENDING', c4: 'WAT', c5: 'PAID' };
  const s = await sweep(admin, async (url) => {
    const id = String(url).split('/').pop();
    return res(200, co({ id, checkout_reference: `a${id.slice(1)}`, status: status[id] }));
  });
  assert.equal(s.checked, 5);
  assert.equal(s.confirmed + s.failed + s.pending + s.unknown + s.errors.length, 5);
  assert.deepEqual([s.confirmed, s.failed, s.pending, s.errors.length], [1, 1, 2, 1]);
});

// ============================================================ (B) handler HTTP del cron ===================

const SB = 'http://supabase.test';
const origFetch = globalThis.fetch;
const origEnv = { ...process.env };
let fetchLog;

function setEnv(over = {}) {
  process.env.CRON_SECRET = 'cron-secret';
  process.env.VITE_SUPABASE_URL = SB;
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-fake';
  process.env.SUMUP_API_KEY = 'sumup-fake';
  for (const k of ['SUMUP_SWEEP_LIMIT', 'SUMUP_SWEEP_LATE_LIMIT', 'SUMUP_SWEEP_LATE_WINDOW_HOURS', 'SUMUP_SWEEP_RUN_BUDGET_MS', 'SUMUP_SWEEP_TIMEOUT_MS']) delete process.env[k];
  for (const [k, v] of Object.entries(over)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
}

function installRouter({ open = [], late = [], openStatus = 200, rpc = {}, sumup = {} } = {}) {
  fetchLog = [];
  const jsonRes = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  globalThis.fetch = async (input, init = {}) => {
    const url = typeof input === 'string' ? input : input.url;
    const method = (init.method || 'GET').toUpperCase();
    fetchLog.push({ url, method, headers: init.headers, body: init.body ?? null });
    if (url.startsWith('https://api.sumup.com')) {
      const key = url.split('/').pop();
      if (sumup[key]) return jsonRes(200, sumup[key]);
      throw new Error(`unexpected SumUp call ${url}`);
    }
    if (url.startsWith(SB)) {
      const p = url.slice(SB.length);
      if (p.startsWith('/rest/v1/kitchen_payments')) {
        if (/status=in\.\(cancelled,failed\)/.test(decodeURIComponent(p))) return jsonRes(200, late);
        return openStatus === 200 ? jsonRes(200, open) : jsonRes(openStatus, { message: 'db down' });
      }
      if (p.startsWith('/rest/v1/rpc/')) {
        const name = p.slice('/rest/v1/rpc/'.length);
        return jsonRes(200, rpc[name] ?? null);
      }
    }
    throw new Error(`unexpected fetch ${method} ${url}`);
  };
}

function makeRes() {
  const r = { statusCode: null, body: null, status(c) { r.statusCode = c; return r; }, json(b) { r.body = b; return r; } };
  return r;
}
const call = async ({ method = 'GET', authorization = 'Bearer cron-secret' } = {}) => {
  const r = makeRes();
  await handler({ method, headers: authorization === null ? {} : { authorization } }, r);
  return r;
};

function resetHandlerEnv() { globalThis.fetch = origFetch; process.env = { ...origEnv }; }

test('handler: metodo diverso da GET/POST -> 405, nessuna rete', async () => {
  setEnv(); installRouter();
  for (const method of ['PUT', 'DELETE', 'PATCH']) assert.equal((await call({ method })).statusCode, 405);
  assert.equal(fetchLog.length, 0);
  resetHandlerEnv();
});

test('handler: CRON_SECRET non configurato -> 500 server_configuration_error, nessuna rete (mai sweep non protetta)', async () => {
  setEnv({ CRON_SECRET: undefined }); installRouter();
  const r = await call();
  assert.equal(r.statusCode, 500);
  assert.equal(r.body.error, 'server_configuration_error');
  assert.equal(fetchLog.length, 0);
  resetHandlerEnv();
});

test('handler: bearer mancante / sbagliato / senza prefisso / minuscolo -> 401, nessuna rete', async () => {
  setEnv(); installRouter();
  for (const authorization of [null, '', 'Bearer', 'Bearer wrong', 'cron-secret', 'bearer cron-secret', 'Bearer cron-secret ']) {
    const r = await call({ authorization });
    assert.equal(r.statusCode, 401, String(authorization));
    assert.equal(r.body.error, 'unauthorized');
  }
  assert.equal(fetchLog.length, 0, 'senza segreto valido non si raggiunge ne Supabase ne SumUp');
  resetHandlerEnv();
});

test('handler: env obbligatorie mancanti (URL / service role / SumUp key) -> 500, nessuna rete', async () => {
  for (const missing of ['VITE_SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'SUMUP_API_KEY']) {
    setEnv({ [missing]: undefined }); installRouter();
    const r = await call();
    assert.equal(r.statusCode, 500, missing);
    assert.equal(r.body.error, 'server_configuration_error');
    assert.equal(fetchLog.length, 0);
  }
  resetHandlerEnv();
});

test('handler: giro vuoto (GET e POST) -> 200 con startedAt/finishedAt e summary completo, 2 sole letture su kitchen_payments', async () => {
  setEnv(); installRouter();
  for (const method of ['GET', 'POST']) {
    const r = await call({ method });
    assert.equal(r.statusCode, 200);
    assert.ok(!Number.isNaN(Date.parse(r.body.startedAt)) && !Number.isNaN(Date.parse(r.body.finishedAt)));
    for (const k of ['checked', 'confirmed', 'failed', 'pending', 'unknown', 'deferred', 'budgetExhausted', 'sumupCalls', 'needsManualReconciliation', 'errors', 'late']) assert.ok(k in r.body, k);
    assert.equal(r.body.checked, 0);
    assert.deepEqual(r.body.errors, []);
  }
  assert.equal(fetchLog.filter((c) => c.url.includes('/kitchen_payments')).length, 4);
  assert.equal(fetchLog.filter((c) => c.method !== 'GET').length, 0, 'giro vuoto: nessuna scrittura');
  resetHandlerEnv();
});

test('handler: attempt PAID -> 200, verifica con la chiave SumUp, UNA confirm con attempt e provider_ref, confirmed=1', async () => {
  setEnv();
  installRouter({
    open: [att()],
    sumup: { 'co-1': co() },
    rpc: { kitchen_payment_confirm: { id: 'att-1', status: 'succeeded' } },
  });
  const r = await call();
  assert.equal(r.statusCode, 200);
  assert.equal(r.body.confirmed, 1);
  assert.equal(r.body.sumupCalls, 1);
  const sumupCall = fetchLog.find((c) => c.url.startsWith('https://api.sumup.com'));
  assert.equal(sumupCall.method, 'GET');
  assert.equal(sumupCall.headers.Authorization, 'Bearer sumup-fake');
  const confirms = fetchLog.filter((c) => c.url.endsWith('/rpc/kitchen_payment_confirm'));
  assert.equal(confirms.length, 1);
  assert.deepEqual(JSON.parse(confirms[0].body).p_attempt_id, 'att-1');
  assert.deepEqual(JSON.parse(confirms[0].body).p_provider_ref, 'co-1');
  resetHandlerEnv();
});

test('handler: la config da env arriva alla sweep (SUMUP_SWEEP_LIMIT) e i valori non validi tornano al default', async () => {
  setEnv({ SUMUP_SWEEP_LIMIT: '7' }); installRouter();
  await call();
  const openUrl = fetchLog.find((c) => c.url.includes('/kitchen_payments') && !decodeURIComponent(c.url).includes('cancelled,failed')).url;
  assert.match(openUrl, /limit=7(&|$)/);
  setEnv({ SUMUP_SWEEP_LIMIT: 'abc' }); installRouter();
  await call();
  const openUrl2 = fetchLog.find((c) => c.url.includes('/kitchen_payments') && !decodeURIComponent(c.url).includes('cancelled,failed')).url;
  assert.match(openUrl2, /limit=200(&|$)/);
  resetHandlerEnv();
});

test('handler: BUG? Supabase giu sulla lista -> HTTP 200 con errors=[list_failed...] (il cron non vede un fallimento; la CLI invece esce con codice 1)', async () => {
  setEnv(); installRouter({ openStatus: 500 });
  const r = await call();
  assert.equal(r.statusCode, 200);
  assert.equal(r.body.errors.length, 1);
  assert.match(r.body.errors[0].error, /^list_failed:/);
  assert.equal(r.body.checked, 0);
  resetHandlerEnv();
});

test('handler: BUG? VITE_SUPABASE_URL non valido -> createClient e fuori dal try: il handler lancia invece di rispondere 500 JSON', async () => {
  setEnv({ VITE_SUPABASE_URL: 'non-un-url' }); installRouter();
  await assert.rejects(() => call());
  resetHandlerEnv();
});
