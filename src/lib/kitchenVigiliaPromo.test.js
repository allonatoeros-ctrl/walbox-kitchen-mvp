import test from 'node:test';
import assert from 'node:assert/strict';
import {
  VIGILIA_ITEM_ID, VIGILIA_PROMO_PRICE, vigiliaPromoState, applyVigiliaPromoPrice,
  isPriceChangedError, vigiliaPriceChangedMessage,
} from './kitchenVigiliaPromo.js';

const at = (iso) => new Date(iso);

test('confini Roma: 23:59:59 del 23 teaser, 00:00 del 24 live', () => {
  assert.equal(vigiliaPromoState(at('2026-12-23T22:59:59Z')), 'teaser');
  assert.equal(vigiliaPromoState(at('2026-12-23T23:00:00Z')), 'live');
});

test('confini Roma: 23:59:59 del 24 live, 00:00 del 25 ended', () => {
  assert.equal(vigiliaPromoState(at('2026-12-24T22:59:59Z')), 'live');
  assert.equal(vigiliaPromoState(at('2026-12-24T23:00:00Z')), 'ended');
});

test('oggi (10/12/2026) teaser; 2027 ended', () => {
  assert.equal(vigiliaPromoState(at('2026-12-10T12:00:00Z')), 'teaser');
  assert.equal(vigiliaPromoState(at('2027-01-15T12:00:00Z')), 'ended');
  assert.equal(vigiliaPromoState(at('2027-12-24T12:00:00Z')), 'ended');
});

test('data non valida: ended, nessun errore', () => {
  assert.equal(vigiliaPromoState(new Date('boh')), 'ended');
});

const menu = [
  { id: 'item-001', price: 10 },
  { id: VIGILIA_ITEM_ID, price: 8, name: 'Box Cotechino' },
];

test('live: solo item-067 a 6, gli altri stessi oggetti', () => {
  const out = applyVigiliaPromoPrice(menu, at('2026-12-24T12:00:00Z'));
  assert.equal(out[1].price, VIGILIA_PROMO_PRICE);
  assert.equal(out[1].promoBasePrice, 8);
  assert.equal(out[0], menu[0]);
  assert.equal(menu[1].price, 8, 'non muta l\'input');
});

test('fuori dal 24: nessuna modifica (stesso array)', () => {
  assert.equal(applyVigiliaPromoPrice(menu, at('2026-12-10T12:00:00Z')), menu);
  assert.equal(applyVigiliaPromoPrice(menu, at('2026-12-25T12:00:00Z')), menu);
  assert.equal(applyVigiliaPromoPrice(menu, at('2026-12-24T23:00:00Z')), menu);
});

test('item-067 assente o input non array: nessun errore', () => {
  const only = [{ id: 'item-001', price: 10 }];
  assert.equal(applyVigiliaPromoPrice(only, at('2026-12-24T12:00:00Z')), only);
  assert.equal(applyVigiliaPromoPrice(undefined, at('2026-12-24T12:00:00Z')), undefined);
});

test('idempotente: riapplicare non perde il prezzo base', () => {
  const once = applyVigiliaPromoPrice(menu, at('2026-12-24T12:00:00Z'));
  const twice = applyVigiliaPromoPrice(once, at('2026-12-24T12:00:00Z'));
  assert.equal(twice[1].price, 6);
  assert.equal(twice[1].promoBasePrice, 8);
});

test('price_changed: riconoscimento e messaggio col prezzo effettivo', () => {
  assert.equal(isPriceChangedError(new Error('price_changed')), true);
  assert.equal(isPriceChangedError({ message: 'P0001 price_changed: item-067' }), true);
  assert.equal(isPriceChangedError('kitchen_closed'), false);
  assert.equal(isPriceChangedError(null), false);
  assert.match(vigiliaPriceChangedMessage(at('2026-12-24T12:00:00Z')), /ora è 6,00 €/);
  assert.match(vigiliaPriceChangedMessage(at('2026-12-25T12:00:00Z')), /ora è 8,00 €/);
});

test('syncVigiliaLinePrice: riallinea solo item-067, stesso array se niente cambia', async () => {
  const { syncVigiliaLinePrice } = await import('./kitchenVigiliaPromo.js');
  const menu = [{ id: 'item-067', price: 6 }, { id: 'item-001', price: 9 }];
  const lines = [{ id: 'item-067', price: 8, quantity: 2 }, { id: 'item-001', price: 9 }];
  const out = syncVigiliaLinePrice(lines, menu);
  assert.equal(out[0].price, 6);
  assert.equal(out[0].quantity, 2);
  assert.equal(out[1], lines[1]);
  assert.equal(syncVigiliaLinePrice(out, menu), out);
  assert.equal(syncVigiliaLinePrice(lines, [{ id: 'item-001', price: 9 }]), lines);
  const combo = [{ id: 'combo-x', baseId: 'item-067', price: 6 }];
  assert.equal(syncVigiliaLinePrice(combo, [{ id: 'item-067', price: 8 }])[0].price, 8);
});
