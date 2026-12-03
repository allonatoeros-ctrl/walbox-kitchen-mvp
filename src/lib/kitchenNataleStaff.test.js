import test from 'node:test';
import assert from 'node:assert/strict';
import { getDemoStockRows } from './kitchenNatale.js';
import {
  buildStaffStockList,
  buildStaffOrders,
  normalizeStaffGiftNote,
  FILTERS,
  refundConfirmText,
  computeCounters,
  filterOrders,
  formatPhoneDisplay,
  getDemoStaffRows,
  mapStaffError,
  sortStaffOrders,
  telLink,
  whatsappLink,
} from './kitchenNataleStaff.js';

const row = (over = {}) => ({
  id: 'N1',
  venue_id: 'walrus-natale',
  nickname: 'Marco Rossi',
  payment_status: 'paid',
  total: 36.5,
  created_at: '2026-12-01T10:00:00Z',
  kitchen_order_items: [{ name: 'Panettone', quantity: 2, price: 23 }],
  ...over,
});

test('ordine non pagato escluso, null/undefined tollerati', () => {
  const out = buildStaffOrders([row(), row({ id: 'N2', payment_status: 'unpaid' }), row({ id: 'N3', payment_status: null })], []);
  assert.deepEqual(out.map((o) => o.id), ['N1']);
  assert.deepEqual(buildStaffOrders(null, null), []);
});

test('ordine pagato ma annullato escluso', () => {
  const out = buildStaffOrders([row(), row({ id: 'N2', status: 'cancelled' })], []);
  assert.deepEqual(out.map((o) => o.id), ['N1']);
});

test('telefono NULL o assente: nessun link, display "—"', () => {
  const [o] = buildStaffOrders([row()], []);
  assert.equal(o.phone, null);
  assert.equal(formatPhoneDisplay(o.phone), '—');
  assert.equal(telLink(null), null);
  assert.equal(whatsappLink(null), null);
  const [o2] = buildStaffOrders([row()], [{ order_id: 'N1', phone: null, picked_up_at: null }]);
  assert.equal(o2.phone, null);
});

test('telefono: link tel e wa.me senza +', () => {
  assert.equal(telLink('+393331234567'), 'tel:+393331234567');
  assert.equal(whatsappLink('+393331234567'), 'https://wa.me/393331234567');
  assert.equal(formatPhoneDisplay('+393331234567'), '+39 333 123 4567');
  assert.equal(whatsappLink('333 1234567'), null);
  assert.equal(whatsappLink('+39abc'), null);
});

test('totale con centesimi e arrotondamento float', () => {
  const [a] = buildStaffOrders([row({ total: '36.50' })], []);
  assert.equal(a.totalCents, 3650);
  const [b] = buildStaffOrders([row({ total: 12.1 + 0.2 })], []);
  assert.equal(b.totalCents, 1230);
});

test('totale mancante: somma delle righe; ordine senza righe', () => {
  const [a] = buildStaffOrders([row({ total: null, kitchen_order_items: [{ name: 'A', quantity: 3, price: 12.5 }] })], []);
  assert.equal(a.totalCents, 3750);
  const [b] = buildStaffOrders([row({ kitchen_order_items: [] })], []);
  assert.deepEqual(b.items, []);
  const [c] = buildStaffOrders([row({ kitchen_order_items: undefined })], []);
  assert.deepEqual(c.items, []);
});

test('nome vuoto: segnaposto; ritirato dalla tabella pickups', () => {
  const [a] = buildStaffOrders([row({ nickname: '  ' })], []);
  assert.equal(a.name, 'Senza nome');
  const [b] = buildStaffOrders([row()], [{ order_id: 'N1', phone: '+393331234567', picked_up_at: '2026-12-02T09:00:00Z' }]);
  assert.equal(b.pickedUpAt, '2026-12-02T09:00:00Z');
  assert.equal(b.phone, '+393331234567');
});

test('ordinamento: da ritirare prima (piu vecchio prima), poi ritirati (piu recente prima)', () => {
  const orders = buildStaffOrders(
    [
      row({ id: 'A', created_at: '2026-12-01T10:00:00Z' }),
      row({ id: 'B', created_at: '2026-12-01T08:00:00Z' }),
      row({ id: 'C', created_at: '2026-12-01T09:00:00Z' }),
      row({ id: 'D', created_at: '2026-12-01T11:00:00Z' }),
    ],
    [
      { order_id: 'C', phone: null, picked_up_at: '2026-12-02T09:00:00Z' },
      { order_id: 'D', phone: null, picked_up_at: '2026-12-02T09:00:00Z' },
    ]
  );
  assert.deepEqual(sortStaffOrders(orders).map((o) => o.id), ['B', 'A', 'D', 'C']);
});

test('filtri e ricerca (vuota, maiuscole, telefono)', () => {
  const orders = buildStaffOrders(
    [row({ id: 'A', nickname: 'Marco Rossi' }), row({ id: 'B', nickname: 'Giulia Bianchi' })],
    [
      { order_id: 'A', phone: '+393331234567', picked_up_at: null },
      { order_id: 'B', phone: '+393479998877', picked_up_at: '2026-12-02T09:00:00Z' },
    ]
  );
  assert.equal(filterOrders(orders, 'toPickup', '').length, 1);
  assert.equal(filterOrders(orders, 'pickedUp', '').length, 1);
  assert.equal(filterOrders(orders, 'all', '   ').length, 2);
  assert.equal(filterOrders(orders, 'all', 'MARCO').length, 1);
  assert.equal(filterOrders(orders, 'all', 'giulia b').length, 1);
  assert.equal(filterOrders(orders, 'all', '347 999').length, 1);
  assert.equal(filterOrders(orders, 'all', '+39333').length, 1);
  assert.equal(filterOrders(orders, 'all', 'zzz').length, 0);
  assert.equal(filterOrders(orders, 'toPickup', 'giulia').length, 0);
});

test('contatori: pagati, da ritirare, ritirati, incasso', () => {
  const orders = buildStaffOrders(
    [row({ id: 'A', total: 10.1 }), row({ id: 'B', total: 20.2 }), row({ id: 'X', payment_status: 'pending', total: 99 })],
    [{ order_id: 'B', phone: null, picked_up_at: '2026-12-02T09:00:00Z' }]
  );
  assert.deepEqual(computeCounters(orders), { paid: 2, toPickup: 1, pickedUp: 1, revenueCents: 3030, refunded: 0 });
  assert.deepEqual(computeCounters([]), { paid: 0, toPickup: 0, pickedUp: 0, revenueCents: 0, refunded: 0 });
});

test('mappa errori in italiano', () => {
  assert.match(mapStaffError({ message: 'order_not_paid' }), /pagato/i);
  assert.match(mapStaffError({ message: 'x not_staff_for_venue' }), /staff/i);
  assert.match(mapStaffError({ message: 'staff_session_required' }), /accedi/i);
  assert.match(mapStaffError({ message: 'order_not_found' }), /non trovato/i);
  assert.match(mapStaffError({ message: 'boom' }), /riprova/i);
  assert.match(mapStaffError(null), /riprova/i);
});

test('demo: righe finte coerenti', () => {
  const { orders, pickups } = getDemoStaffRows();
  const built = buildStaffOrders(orders, pickups);
  assert.ok(built.length >= 5);
  assert.ok(built.length < orders.length, 'include almeno un ordine non pagato escluso');
  assert.ok(built.some((o) => !o.phone));
});

test('biglietto regalo: mostrato solo se c\'e\', mai per vuoto/spazi/null/tipi strani', () => {
  const g = (gift_note) => buildStaffOrders([row()], [{ order_id: 'N1', phone: '+393331234567', gift_note, picked_up_at: null }])[0].giftNote;
  assert.equal(g('Buon Natale 🎄\nA presto'), 'Buon Natale 🎄\nA presto');
  assert.equal(g('  ciao  '), 'ciao');
  for (const v of [null, undefined, '', '   ', '\n\t', 5, {}, []]) assert.equal(g(v), null, JSON.stringify(v));
  // ordine senza riga pickups: nessun biglietto
  assert.equal(buildStaffOrders([row()], [])[0].giftNote, null);
  // il testo non viene alterato (nessun escape: lo rende React come testo)
  assert.equal(normalizeStaffGiftNote('<script>x</script> & "y"'), '<script>x</script> & "y"');
});

test('biglietto regalo: nei dati demo c\'e\' sia l\'ordine con biglietto sia quelli senza', () => {
  const { orders, pickups } = getDemoStaffRows();
  const built = buildStaffOrders(orders, pickups);
  assert.ok(built.some((o) => o.giftNote));
  assert.ok(built.some((o) => !o.giftNote));
});

test('rimborsato: incluso anche se cancelled, con refunded true; pagato+cancelled resta escluso', () => {
  const out = buildStaffOrders(
    [
      row({ id: 'P' }),
      row({ id: 'R1', payment_status: 'refunded' }),
      row({ id: 'R2', payment_status: 'refunded', status: 'cancelled' }),
      row({ id: 'PC', status: 'cancelled' }),
    ],
    []
  );
  assert.deepEqual(out.map((o) => o.id), ['P', 'R1', 'R2']);
  assert.deepEqual(out.map((o) => o.refunded), [false, true, true]);
});

test('filtri: Rimborsati presente prima di Tutti; toPickup/pickedUp escludono i rimborsati', () => {
  const ids = FILTERS.map((f) => f.id);
  assert.deepEqual(ids, ['toPickup', 'pickedUp', 'refunded', 'all']);
  assert.equal(FILTERS.find((f) => f.id === 'refunded').label, 'Rimborsati');
  const orders = buildStaffOrders(
    [row({ id: 'A' }), row({ id: 'B' }), row({ id: 'R', payment_status: 'refunded', nickname: 'Rimb' }), row({ id: 'R2', payment_status: 'refunded' })],
    [
      { order_id: 'B', phone: null, picked_up_at: '2026-12-02T09:00:00Z' },
      { order_id: 'R2', phone: null, picked_up_at: '2026-12-02T09:00:00Z' },
    ]
  );
  assert.deepEqual(filterOrders(orders, 'toPickup', '').map((o) => o.id), ['A']);
  assert.deepEqual(filterOrders(orders, 'pickedUp', '').map((o) => o.id), ['B']);
  assert.deepEqual(filterOrders(orders, 'refunded', '').map((o) => o.id), ['R', 'R2']);
  assert.equal(filterOrders(orders, 'all', '').length, 4);
  assert.deepEqual(filterOrders(orders, 'refunded', 'rimb').map((o) => o.id), ['R']);
});

test('contatori: rimborsati fuori da pagati e incasso, contati a parte', () => {
  const orders = buildStaffOrders(
    [row({ id: 'A', total: 10 }), row({ id: 'R', payment_status: 'refunded', total: 50, status: 'cancelled' })],
    [{ order_id: 'R', phone: null, picked_up_at: '2026-12-02T09:00:00Z' }]
  );
  assert.deepEqual(computeCounters(orders), { paid: 1, toPickup: 1, pickedUp: 0, revenueCents: 1000, refunded: 1 });
});

test('ordinamento: rimborsati in fondo, piu recenti prima', () => {
  const orders = buildStaffOrders(
    [
      row({ id: 'R-old', payment_status: 'refunded', created_at: '2026-12-01T08:00:00Z' }),
      row({ id: 'R-new', payment_status: 'refunded', created_at: '2026-12-01T12:00:00Z' }),
      row({ id: 'A', created_at: '2026-12-01T10:00:00Z' }),
      row({ id: 'B', created_at: '2026-12-01T09:00:00Z' }),
    ],
    [{ order_id: 'A', phone: null, picked_up_at: '2026-12-02T09:00:00Z' }]
  );
  assert.deepEqual(sortStaffOrders(orders).map((o) => o.id), ['B', 'A', 'R-new', 'R-old']);
});

test('testo di conferma rimborso', () => {
  assert.equal(
    refundConfirmText({ totalCents: 4950, name: 'Marco Rossi' }),
    'Rimborsi € 49,50 a Marco Rossi? Non si può annullare.'
  );
});

test('demo: c\'e\' un ordine rimborsato', () => {
  const { orders, pickups } = getDemoStaffRows();
  const built = buildStaffOrders(orders, pickups);
  const r = built.find((o) => o.id === 'DEMO-STAFF-8');
  assert.ok(r && r.refunded && r.phone);
});

test('staff scorte: 7 panettoni con nome leggibile e rimasti/totale, in ordine gusto/formato', () => {
  const list = buildStaffStockList(getDemoStockRows());
  assert.equal(list.length, 7);
  assert.deepEqual(list.map((x) => x.label), [
    'Tradizionale 500 g', 'Tradizionale 1 kg', 'Ai tre cioccolati 500 g', 'Ai tre cioccolati 1 kg',
    'Sacher 500 g', 'Caramello salato 500 g', 'Cioccolato e pere 500 g',
  ]);
  const sacher = list.find((x) => x.itemId === 'natale-panettone-sacher-500');
  assert.equal(sacher.left, 0);
  assert.equal(sacher.total, 6);
});

test('staff scorte: RPC vuota/errore o righe malformate = lista vuota, mai eccezioni', () => {
  assert.deepEqual(buildStaffStockList(null), []);
  assert.deepEqual(buildStaffStockList([]), []);
  assert.deepEqual(buildStaffStockList([null, { item_id: 3 }, { item_id: 'x', left_count: 'no' }]), []);
  const odd = buildStaffStockList([{ item_id: 'natale-altro', stock_total: 4, left_count: -1 }]);
  assert.deepEqual(odd, [{ itemId: 'natale-altro', label: 'natale-altro', left: 0, total: 4 }]);
});
