// Natale F2 — api/_lib/kitchenCheckoutTarget.js. Funzione pura, zero rete.
//   node --test api/_lib/kitchenCheckoutTarget.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { checkoutTargetForOrder } from './kitchenCheckoutTarget.js';

const origin = 'https://prod.example.com';

test('venue walrus-natale -> pagina del Natale e descrizione pacco', () => {
  const t = checkoutTargetForOrder({ origin, orderId: 'ord-1', venueId: 'walrus-natale' });
  assert.equal(t.redirectUrl, 'https://prod.example.com/kitchen/natale?orderId=ord-1&sumup=return');
  assert.equal(t.description, 'Walrus Pub — pacco di Natale ord-1');
});

test('venue walrus-main -> invariato (status cucina)', () => {
  const t = checkoutTargetForOrder({ origin, orderId: 'ord-1', venueId: 'walrus-main' });
  assert.equal(t.redirectUrl, 'https://prod.example.com/kitchen/status?orderId=ord-1&sumup=return');
  assert.equal(t.description, 'Walrus Pub — ordine ord-1');
});

test('venue assente / null / sconosciuto / maiuscolo -> default cucina, mai la pagina Natale', () => {
  for (const venueId of [undefined, null, '', 'altro', 'WALRUS-NATALE', ' walrus-natale']) {
    const t = checkoutTargetForOrder({ origin, orderId: 'ord-1', venueId });
    assert.equal(t.redirectUrl, 'https://prod.example.com/kitchen/status?orderId=ord-1&sumup=return', String(venueId));
    assert.equal(t.description, 'Walrus Pub — ordine ord-1');
  }
});

test('orderId codificato nella query in entrambi i rami', () => {
  for (const venueId of ['walrus-main', 'walrus-natale']) {
    const t = checkoutTargetForOrder({ origin, orderId: 'a&b=c#d', venueId });
    assert.ok(t.redirectUrl.includes('orderId=a%26b%3Dc%23d&sumup=return'), t.redirectUrl);
  }
});

// ---- Incidente 06/12/2026: ritorno sul dominio di partenza, solo da allowlist ---------------------------------
import { resolveCheckoutReturnOrigin, CHECKOUT_RETURN_HOSTS } from './kitchenCheckoutTarget.js';

const PROD = 'https://walrus.walbox.app';
const OLD = 'https://walbox-from-zero-v2.vercel.app';

test('allowlist = esattamente i due domini di produzione', () => {
  assert.deepEqual([...CHECKOUT_RETURN_HOSTS].sort(), ['walbox-from-zero-v2.vercel.app', 'walrus.walbox.app']);
  assert.ok(Object.isFrozen(CHECKOUT_RETURN_HOSTS));
});

test('QR vecchi (vercel.app) -> ritorno su vercel.app anche se il dominio di produzione e walrus.walbox.app', () => {
  assert.equal(resolveCheckoutReturnOrigin({ headers: { origin: OLD }, fallbackOrigin: PROD }), OLD);
  assert.equal(resolveCheckoutReturnOrigin({ headers: { host: 'walbox-from-zero-v2.vercel.app' }, fallbackOrigin: PROD }), OLD);
  assert.equal(resolveCheckoutReturnOrigin({ headers: { 'x-forwarded-host': 'walbox-from-zero-v2.vercel.app' }, fallbackOrigin: PROD }), OLD);
});

test('dominio nuovo -> ritorno su walrus.walbox.app', () => {
  assert.equal(resolveCheckoutReturnOrigin({ headers: { origin: PROD }, fallbackOrigin: OLD }), PROD);
  assert.equal(resolveCheckoutReturnOrigin({ headers: { host: 'walrus.walbox.app' }, fallbackOrigin: OLD }), PROD);
});

test('maiuscole e array di header normalizzati', () => {
  assert.equal(resolveCheckoutReturnOrigin({ headers: { origin: 'https://WALBOX-FROM-ZERO-V2.VERCEL.APP' }, fallbackOrigin: PROD }), OLD);
  assert.equal(resolveCheckoutReturnOrigin({ headers: { host: ['walbox-from-zero-v2.vercel.app'] }, fallbackOrigin: PROD }), OLD);
});

test('Origin precede Host; Origin non ammesso -> si guarda Host', () => {
  assert.equal(resolveCheckoutReturnOrigin({ headers: { origin: OLD, host: 'walrus.walbox.app' }, fallbackOrigin: PROD }), OLD);
  assert.equal(resolveCheckoutReturnOrigin({ headers: { origin: 'https://evil.com', host: 'walbox-from-zero-v2.vercel.app' }, fallbackOrigin: PROD }), OLD);
});

test('valori ostili o fuori allowlist -> sempre il dominio di produzione (nessun open redirect)', () => {
  const hostile = [
    { origin: 'https://evil.com' },
    { origin: 'http://walbox-from-zero-v2.vercel.app' },
    { origin: 'https://walbox-from-zero-v2.vercel.app:8443' },
    { origin: 'https://user:pw@walbox-from-zero-v2.vercel.app' },
    { origin: 'https://walbox-from-zero-v2.vercel.app/x' },
    { origin: 'https://walrus.walbox.app.evil.com' },
    { origin: 'https://evilwalrus.walbox.app' },
    { origin: 'https://x.walrus.walbox.app' },
    { origin: 'null' },
    { origin: 'javascript:alert(1)' },
    { origin: `https://${'a'.repeat(300)}.com` },
    { host: 'evil.com' },
    { host: 'walbox-from-zero-v2.vercel.app:443' },
    { host: 'walbox-from-zero-v2.vercel.app.evil.com' },
    { 'x-forwarded-host': 'evil.com, walbox-from-zero-v2.vercel.app' },
    {},
  ];
  for (const headers of hostile) {
    assert.equal(resolveCheckoutReturnOrigin({ headers, fallbackOrigin: PROD }), PROD, JSON.stringify(headers));
  }
});

test('senza dominio di produzione valido (non Production) resta null: fail closed invariato', () => {
  assert.equal(resolveCheckoutReturnOrigin({ headers: { origin: OLD }, fallbackOrigin: null }), null);
  assert.equal(resolveCheckoutReturnOrigin({ headers: { host: 'walrus.walbox.app' }, fallbackOrigin: undefined }), null);
});

test('headers nulli o assenti: nessun crash', () => {
  assert.equal(resolveCheckoutReturnOrigin({ headers: null, fallbackOrigin: PROD }), PROD);
  assert.equal(resolveCheckoutReturnOrigin({ fallbackOrigin: PROD }), PROD);
  assert.equal(resolveCheckoutReturnOrigin(), null);
});

test('URL finale: dominio di partenza + stessi percorsi cucina/Natale', () => {
  const origin = resolveCheckoutReturnOrigin({ headers: { origin: OLD }, fallbackOrigin: PROD });
  assert.equal(checkoutTargetForOrder({ origin, orderId: 'o1', venueId: 'walrus-main' }).redirectUrl, `${OLD}/kitchen/status?orderId=o1&sumup=return`);
  assert.equal(checkoutTargetForOrder({ origin, orderId: 'o1', venueId: 'walrus-natale' }).redirectUrl, `${OLD}/kitchen/natale?orderId=o1&sumup=return`);
});
