// sumupReturnRetry.test.js — ritentativi e marker del ritorno da SumUp.
// Eseguire a mano: node --test src/lib/sumupReturnRetry.test.js
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  RETRY_INTERVAL_MS,
  RETRY_MAX_ATTEMPTS,
  PENDING_MARKER_KEY,
  getRetryDelayMs,
  isRetryableState,
  venueFromPath,
  readPendingMarker,
  writePendingMarker,
  clearPendingMarker,
  isMarkerFresh,
  decideResume,
  returnUrlFor,
} from './sumupReturnRetry.js';

function fakeStorage(initial = {}) {
  const d = { ...initial };
  return {
    d,
    getItem: (k) => (k in d ? d[k] : null),
    setItem: (k, v) => { d[k] = String(v); },
    removeItem: (k) => { delete d[k]; },
  };
}
const throwingStorage = {
  getItem() { throw new Error('storage_off'); },
  setItem() { throw new Error('storage_off'); },
  removeItem() { throw new Error('storage_off'); },
};

test('tetto: 3 s x 20 = 60 s', () => {
  assert.equal(RETRY_INTERVAL_MS, 3000);
  assert.equal(RETRY_MAX_ATTEMPTS * RETRY_INTERVAL_MS, 60000);
});

test('pending e unknown ritentano a 3 s fino al tetto, poi si fermano', () => {
  for (const s of ['pending', 'unknown']) {
    assert.equal(getRetryDelayMs(s, 0), 3000);
    assert.equal(getRetryDelayMs(s, RETRY_MAX_ATTEMPTS - 1), 3000);
    assert.equal(getRetryDelayMs(s, RETRY_MAX_ATTEMPTS), null);
    assert.equal(getRetryDelayMs(s, RETRY_MAX_ATTEMPTS + 5), null);
  }
});

test('nessun tentativo su esiti definitivi (confirmed, error=failed, idle) o stati intermedi', () => {
  for (const s of ['confirmed', 'error', 'idle', 'verifying', 'redirecting', 'loading', undefined, null]) {
    assert.equal(getRetryDelayMs(s, 0), null, String(s));
    assert.equal(isRetryableState(s), false, String(s));
  }
});

test('contatore non valido: niente tentativi', () => {
  assert.equal(getRetryDelayMs('pending', -1), null);
  assert.equal(getRetryDelayMs('pending', NaN), null);
  assert.equal(getRetryDelayMs('pending', undefined), null);
});

test('venueFromPath: Natale vs cucina', () => {
  assert.equal(venueFromPath('/kitchen/natale'), 'natale');
  assert.equal(venueFromPath('/kitchen/natale/'), 'natale');
  assert.equal(venueFromPath('/kitchen'), 'kitchen');
  assert.equal(venueFromPath('/kitchen/status'), 'kitchen');
  assert.equal(venueFromPath(undefined), 'kitchen');
});

test('marker: scrittura, lettura, pulizia', () => {
  const st = fakeStorage();
  writePendingMarker(st, { orderId: 'o1', venue: 'natale', now: 1000 });
  assert.deepEqual(readPendingMarker(st), { orderId: 'o1', at: 1000, venue: 'natale' });
  clearPendingMarker(st, 'o1');
  assert.equal(readPendingMarker(st), null);
});

test('marker: clear con orderId non tocca il marker di un altro ordine', () => {
  const st = fakeStorage();
  writePendingMarker(st, { orderId: 'o2', venue: 'kitchen', now: 1000 });
  clearPendingMarker(st, 'o1');
  assert.equal(readPendingMarker(st)?.orderId, 'o2');
  clearPendingMarker(st);
  assert.equal(readPendingMarker(st), null);
});

test('marker: JSON rotto o campi sbagliati -> null; storage che lancia -> mai eccezioni', () => {
  assert.equal(readPendingMarker(fakeStorage({ [PENDING_MARKER_KEY]: '{rotto' })), null);
  assert.equal(readPendingMarker(fakeStorage({ [PENDING_MARKER_KEY]: JSON.stringify({ orderId: 'x', at: 'ieri', venue: 'natale' }) })), null);
  assert.equal(readPendingMarker(fakeStorage({ [PENDING_MARKER_KEY]: JSON.stringify({ orderId: 'x', at: 1, venue: 'altro' }) })), null);
  assert.equal(readPendingMarker(throwingStorage), null);
  assert.doesNotThrow(() => writePendingMarker(throwingStorage, { orderId: 'o', venue: 'natale' }));
  assert.doesNotThrow(() => clearPendingMarker(throwingStorage, 'o'));
});

test('freschezza: dentro 4:30 si, dopo no', () => {
  const m = { orderId: 'o', at: 1000, venue: 'natale' };
  assert.equal(isMarkerFresh(m, 1000 + 60000), true);
  assert.equal(isMarkerFresh(m, 1000 + 270000), false);
  assert.equal(isMarkerFresh(null, 1000), false);
});

test('decideResume: marker recente di un ordine nostro -> redirect', () => {
  const marker = { orderId: 'o1', at: 1000, venue: 'natale' };
  assert.deepEqual(
    decideResume({ marker, ownedIds: ['o0', 'o1'], venue: 'natale', now: 5000 }),
    { action: 'redirect', orderId: 'o1' },
  );
});

test('decideResume: finestra scaduta -> clear, niente redirect', () => {
  const marker = { orderId: 'o1', at: 1000, venue: 'natale' };
  assert.deepEqual(decideResume({ marker, ownedIds: ['o1'], venue: 'natale', now: 1000 + 280000 }), { action: 'clear' });
});

test('decideResume: ordine non posseduto da questo telefono -> ignorato (clear)', () => {
  const marker = { orderId: 'altrui', at: 1000, venue: 'natale' };
  assert.deepEqual(decideResume({ marker, ownedIds: ['o1'], venue: 'natale', now: 2000 }), { action: 'clear' });
  assert.deepEqual(decideResume({ marker, ownedIds: undefined, venue: 'natale', now: 2000 }), { action: 'clear' });
});

test('decideResume: marker di un altro locale o assente -> nessuna azione', () => {
  const marker = { orderId: 'o1', at: 1000, venue: 'kitchen' };
  assert.deepEqual(decideResume({ marker, ownedIds: ['o1'], venue: 'natale', now: 2000 }), { action: 'none' });
  assert.deepEqual(decideResume({ marker: null, ownedIds: ['o1'], venue: 'natale', now: 2000 }), { action: 'none' });
});

test('returnUrlFor: stessi percorsi usati da SumUp', () => {
  assert.equal(returnUrlFor('natale', 'a b'), '/kitchen/natale?orderId=a%20b&sumup=return');
  assert.equal(returnUrlFor('kitchen', 'o1'), '/kitchen/status?orderId=o1&sumup=return');
});

// ─── uscita volontaria dalla verifica ────────────────────────────────────────────────────────
import { shouldLeaveAfterCheck, clearAbandonedAttempt, IDEMPOTENCY_KEY_PREFIX } from './sumupReturnRetry.js';

function memStore(init = {}) {
  const m = new Map(Object.entries(init));
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), has: (k) => m.has(k) };
}

test('shouldLeaveAfterCheck: pagato resta, verifica in corso aspetta, il resto esce', () => {
  assert.equal(shouldLeaveAfterCheck('confirmed'), false);
  assert.equal(shouldLeaveAfterCheck('verifying'), false);
  for (const s of ['pending', 'unknown', 'error', 'idle']) assert.equal(shouldLeaveAfterCheck(s), true);
});

test('clearAbandonedAttempt: toglie marker e chiave idempotenza di quell\'ordine, non di altri', () => {
  const local = memStore({ walbox_sumup_pending_v1: JSON.stringify({ orderId: 'o1', at: 1, venue: 'natale' }) });
  const session = memStore({ [`${IDEMPOTENCY_KEY_PREFIX}o1`]: 'k1', [`${IDEMPOTENCY_KEY_PREFIX}o2`]: 'k2' });
  clearAbandonedAttempt({ local, session, orderId: 'o1' });
  assert.equal(local.has('walbox_sumup_pending_v1'), false);
  assert.equal(session.has(`${IDEMPOTENCY_KEY_PREFIX}o1`), false);
  assert.equal(session.has(`${IDEMPOTENCY_KEY_PREFIX}o2`), true);
});

test('clearAbandonedAttempt: non tocca il marker di un altro ordine', () => {
  const local = memStore({ walbox_sumup_pending_v1: JSON.stringify({ orderId: 'oX', at: 1, venue: 'natale' }) });
  const session = memStore();
  clearAbandonedAttempt({ local, session, orderId: 'o1' });
  assert.equal(local.has('walbox_sumup_pending_v1'), true);
});
