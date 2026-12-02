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
