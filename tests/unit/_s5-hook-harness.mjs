// Harness condiviso dei test S5 (rete di sicurezza per S3 riduzione polling / S4 permessi DB).
// NON e' un test (il nome non finisce in .test.mjs, quindi `node --test tests/unit/*.test.mjs` non lo esegue).
//
// Cosa fornisce, senza nuove dipendenze e senza rete:
//  - createHookTestServer(): Vite SSR con moduli virtuali al posto di `react` (mini runtime a slot con
//    useState/useRef/useEffect/cleanup/deps), del client Supabase (-> globalThis.__S5_SB__) e di appVersion.
//  - mountHook(): "monta" un hook, render() manuale, settle() = svuota le promise e rifa render se lo stato e' cambiato.
//  - installFakeClock(): setTimeout/setInterval/Date.now controllabili (advance(ms) esegue i timer in ordine).
//  - installBrowserEnv(): window/document/localStorage/sessionStorage finti con listener pilotabili.
//  - makeFakeSupabase(): auth, from() a catena registrata, rpc, channel/removeChannel per il realtime.
import { createServer } from 'vite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

const VIRTUAL_REACT = '\0virtual:s5React';
const VIRTUAL_SUPABASE = '\0virtual:s5Supabase';
const VIRTUAL_APP_VERSION = '\0virtual:s5AppVersion';

const plugin = {
  name: 's5-hook-virtuals',
  enforce: 'pre',
  resolveId(source, importer) {
    if (!importer) return undefined;
    if (source === 'react' && importer.includes('/src/hooks/')) return VIRTUAL_REACT;
    if (/lib\/supabaseClient(\.js)?$/.test(source)) return VIRTUAL_SUPABASE;
    if (/lib\/appVersion(\.js)?$/.test(source) && importer.includes('/src/hooks/')) return VIRTUAL_APP_VERSION;
    return undefined;
  },
  load(id) {
    if (id === VIRTUAL_SUPABASE) {
      return 'export const supabase = new Proxy({}, { get: (_t, k) => globalThis.__S5_SB__[k] });';
    }
    if (id === VIRTUAL_APP_VERSION) {
      return 'export async function reloadIfStale() { return globalThis.__S5_RELOAD__ ? globalThis.__S5_RELOAD__() : false; }';
    }
    if (id === VIRTUAL_REACT) {
      return `
        const rt = () => globalThis.__S5_RT__;
        export function useState(init) {
          const r = rt(); const i = r.hookIdx++;
          if (!(i in r.slots)) r.slots[i] = { v: typeof init === 'function' ? init() : init };
          const s = r.slots[i];
          return [s.v, (n) => {
            const nv = typeof n === 'function' ? n(s.v) : n;
            if (!Object.is(nv, s.v)) { s.v = nv; r.dirty = true; }
          }];
        }
        export function useRef(init) {
          const r = rt(); const i = r.hookIdx++;
          if (!(i in r.slots)) r.slots[i] = { v: { current: init } };
          return r.slots[i].v;
        }
        export function useEffect(fn, deps) {
          const r = rt(); const i = r.hookIdx++;
          let s = r.slots[i];
          const changed = !s || !deps || !s.deps || deps.length !== s.deps.length || deps.some((d, k) => !Object.is(d, s.deps[k]));
          if (!s) s = r.slots[i] = { deps: undefined, cleanup: undefined, isEffect: true };
          if (changed) r.pending.push({ s, fn, deps });
        }
        export const useCallback = (f) => f;
        export const useMemo = (f) => f();
      `;
    }
    return undefined;
  },
};

export async function createHookTestServer() {
  return createServer({
    root: ROOT,
    configFile: false,
    logLevel: 'error',
    plugins: [plugin],
    ssr: { noExternal: ['react'] },
    optimizeDeps: { noDiscovery: true, include: [] },
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
  });
}

export const flush = () => new Promise((resolve) => setImmediate(resolve));

// ---------------------------------------------------------------------------------------------
// Montaggio hook
// ---------------------------------------------------------------------------------------------
export function mountHook(hookFn, initialArgs = []) {
  const rt = { slots: {}, hookIdx: 0, pending: [], dirty: false };
  let args = initialArgs;
  let result;
  const render = () => {
    globalThis.__S5_RT__ = rt;
    rt.hookIdx = 0;
    rt.pending = [];
    rt.dirty = false;
    result = hookFn(...args);
    for (const { s, fn, deps } of rt.pending) {
      if (typeof s.cleanup === 'function') s.cleanup();
      s.cleanup = fn();
      s.deps = deps;
    }
    return result;
  };
  const handle = {
    render,
    get result() { return result; },
    setArgs(next) { args = next; return render(); },
    // Svuota le promise in volo; se lo stato e' cambiato rifa render (come React), fino a stabilita'.
    async settle(max = 20) {
      for (let i = 0; i < max; i += 1) {
        await flush();
        if (!rt.dirty) break;
        render();
      }
      return result;
    },
    unmount() {
      for (const slot of Object.values(rt.slots)) {
        if (slot.isEffect && typeof slot.cleanup === 'function') { slot.cleanup(); slot.cleanup = undefined; }
      }
    },
  };
  render();
  return handle;
}

// ---------------------------------------------------------------------------------------------
// Orologio finto
// ---------------------------------------------------------------------------------------------
export function installFakeClock(startMs = Date.parse('2026-12-10T20:00:00.000Z')) {
  const orig = {
    setTimeout: globalThis.setTimeout,
    clearTimeout: globalThis.clearTimeout,
    setInterval: globalThis.setInterval,
    clearInterval: globalThis.clearInterval,
    dateNow: Date.now,
  };
  let nowMs = startMs;
  let seq = 1;
  const timers = new Map();
  const add = (fn, ms, repeat) => {
    const id = seq++;
    const delay = Math.max(0, Number(ms) || 0);
    timers.set(id, { fn, at: nowMs + delay, ms: delay, repeat });
    return id;
  };
  // Solo i timer creati dal codice dei moduli caricati da Vite (hook/lib in src/) sono finti: quelli di Vite,
  // di node:test o di altre librerie (es. scansione dipendenze in background) passano al timer vero, cosi
  // pending() descrive solo il comportamento del codice sotto test e il test non e flaky.
  // Il frame del modulo appare come "eval at runInlinedModule" oppure, se Vite riesce ad applicare le source map
  // (percorso senza spazi, come in CI), con il percorso originale del file in src/: valgono entrambi.
  const isModuleCode = () => {
    const s = new Error('probe').stack;
    return s.includes('runInlinedModule') || /\/src\/[^\s)]*\.jsx?:\d+:\d+/.test(s);
  };
  globalThis.setTimeout = (fn, ms, ...a) => (isModuleCode() ? add(fn, ms, false) : orig.setTimeout(fn, ms, ...a));
  globalThis.setInterval = (fn, ms, ...a) => (isModuleCode() ? add(fn, ms, true) : orig.setInterval(fn, ms, ...a));
  globalThis.clearTimeout = (id) => { if (!timers.delete(id)) orig.clearTimeout(id); };
  globalThis.clearInterval = (id) => { if (!timers.delete(id)) orig.clearInterval(id); };
  Date.now = () => nowMs;

  return {
    now: () => nowMs,
    // Timer ancora pendenti: [{ ms, repeat }]
    pending: () => [...timers.values()].map((t) => ({ ms: t.ms, repeat: t.repeat })),
    async advance(ms) {
      const target = nowMs + ms;
      for (;;) {
        let nextId = null;
        let next = null;
        for (const [id, t] of timers) {
          if (t.at <= target && (next === null || t.at < next.at)) { nextId = id; next = t; }
        }
        if (next === null) break;
        nowMs = next.at;
        if (next.repeat) next.at += Math.max(1, next.ms); else timers.delete(nextId);
        next.fn();
        await flush();
      }
      nowMs = target;
      await flush();
    },
    restore() {
      globalThis.setTimeout = orig.setTimeout;
      globalThis.clearTimeout = orig.clearTimeout;
      globalThis.setInterval = orig.setInterval;
      globalThis.clearInterval = orig.clearInterval;
      Date.now = orig.dateNow;
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Ambiente browser finto
// ---------------------------------------------------------------------------------------------
function memoryStorage() {
  const store = new Map();
  return {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => { store.set(k, String(v)); },
    removeItem: (k) => { store.delete(k); },
    clear: () => store.clear(),
    get size() { return store.size; },
  };
}

function eventTarget() {
  const map = new Map();
  return {
    addEventListener(type, fn) { if (!map.has(type)) map.set(type, new Set()); map.get(type).add(fn); },
    removeEventListener(type, fn) { map.get(type)?.delete(fn); },
    dispatch(type, ev = {}) { for (const fn of [...(map.get(type) ?? [])]) fn({ type, ...ev }); },
    count(type) { return map.get(type)?.size ?? 0; },
  };
}

export function installBrowserEnv({ pathname = '/kitchen/status', hidden = false } = {}) {
  const saved = new Map();
  const setGlobal = (name, value) => {
    if (!saved.has(name)) saved.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { value, writable: true, configurable: true });
  };
  const winTarget = eventTarget();
  const docTarget = eventTarget();
  const win = {
    ...winTarget,
    location: { pathname, href: '', replaced: [], replace(url) { this.replaced.push(url); } },
  };
  const doc = {
    ...docTarget,
    hidden,
    visibilityState: hidden ? 'hidden' : 'visible',
    setVisibility(state) {
      this.hidden = state === 'hidden';
      this.visibilityState = state;
      docTarget.dispatch('visibilitychange');
    },
  };
  const local = memoryStorage();
  const session = memoryStorage();
  setGlobal('window', win);
  setGlobal('document', doc);
  setGlobal('localStorage', local);
  setGlobal('sessionStorage', session);
  return {
    window: win,
    document: doc,
    localStorage: local,
    sessionStorage: session,
    restore() {
      for (const [name, desc] of saved) {
        if (desc) Object.defineProperty(globalThis, name, desc); else delete globalThis[name];
      }
      saved.clear();
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Supabase finto
// ---------------------------------------------------------------------------------------------
export function makeFakeSupabase({ session = { access_token: 'tok-abc', user: { id: 'staff-1', is_anonymous: false } } } = {}) {
  const sb = {
    session,
    getSessionThrows: false,
    tables: {}, // nome tabella -> righe restituite dalle select
    selectError: null,
    updateError: null,
    writeError: null, // errore per insert/upsert
    updateGate: null, // async (chain) => void : ritarda la risposta di una update
    selectGate: null, // async (chain) => void : permette di ritardare/riordinare le risposte
    queries: [], // catene delle select
    updates: [], // { table, patch, ops }
    inserts: [],
    rpcCalls: [],
    rpcHandlers: {},
    channels: [],
    removed: [],
    authCbs: [],
    unsubscribed: 0,
    anonSignIns: 0,
    anonSession: null,
    anonError: null,
  };

  sb.auth = {
    getSession: async () => {
      if (sb.getSessionThrows) throw new Error('Supabase non configurato');
      return { data: { session: sb.session } };
    },
    signInAnonymously: async () => {
      sb.anonSignIns += 1;
      return { data: { session: sb.anonSession }, error: sb.anonError };
    },
    onAuthStateChange: (cb) => {
      sb.authCbs.push(cb);
      return { data: { subscription: { unsubscribe: () => { sb.unsubscribed += 1; } } } };
    },
  };

  sb.respond = async (chain) => {
    const has = (name) => chain.ops.find((o) => o[0] === name);
    if (has('update')) {
      if (sb.updateGate) await sb.updateGate(chain);
      sb.updates.push({ table: chain.table, patch: has('update')[1], ops: chain.ops });
      return { data: null, error: sb.updateError };
    }
    if (has('insert') || has('upsert')) {
      sb.inserts.push({ table: chain.table, ops: chain.ops });
      return { data: null, error: sb.writeError ?? null };
    }
    sb.queries.push(chain);
    if (sb.selectGate) await sb.selectGate(chain);
    if (sb.selectError) return { data: null, error: sb.selectError };
    const rows = sb.tables[chain.table] ?? [];
    return { data: typeof rows === 'function' ? rows(chain) : rows, error: null };
  };

  sb.from = (table) => {
    const chain = { table, ops: [] };
    const proxy = new Proxy({}, {
      get(_t, op) {
        if (op === 'then') return (res, rej) => Promise.resolve(sb.respond(chain)).then(res, rej);
        return (...args) => { chain.ops.push([op, ...args]); return proxy; };
      },
    });
    return proxy;
  };

  sb.rpc = async (name, params) => {
    sb.rpcCalls.push({ name, params });
    const handler = sb.rpcHandlers[name];
    if (typeof handler === 'function') return handler(params);
    return handler ?? { data: null, error: null };
  };

  sb.channel = (name) => {
    const ch = {
      name,
      config: null,
      handler: null,
      statusCb: null,
      on(event, config, handler) { ch.event = event; ch.config = config; ch.handler = handler; return ch; },
      subscribe(cb) { ch.statusCb = cb; sb.channels.push(ch); return ch; },
    };
    return ch;
  };
  sb.removeChannel = (ch) => { sb.removed.push(ch); };

  return sb;
}

export function useFakeSupabase(sb) {
  globalThis.__S5_SB__ = sb;
  return sb;
}

// fetch finto: gestore (url, init) -> { status, body } | Response-like; registra le chiamate.
export function installFakeFetch(handler) {
  const original = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    calls.push({ url: String(url), init, body: init.body ? JSON.parse(init.body) : null });
    const r = await handler(String(url), init, calls.length);
    if (r instanceof Error) throw r;
    return { ok: r.status >= 200 && r.status < 300, status: r.status, json: async () => r.body };
  };
  return { calls, restore() { globalThis.fetch = original; } };
}
