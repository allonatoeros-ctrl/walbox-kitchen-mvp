import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getDemoCatalogRows,
  getDemoAvailabilityRows,
  getDemoStockRows,
  NATALE_REMOVED_1KG_IDS,
  buildStockMap,
  piecesLeft,
  stockStatus,
  stockLabel,
  canAddOne,
  limitNote,
  NATALE_MAX_PER_PRODUCT,
  clampCartToStock,
  packStockBlock,
  GIFT_NOTE_MAX,
  NATALE_CART_KEY,
  NATALE_ITEM_META,
  NATALE_CHOICE_IDS,
  NATALE_SUGGESTIONS,
  NATALE_RETIRED_IDS,
  NATALE_PACKS,
  NATALE_SECTIONS,
  addPackToCart,
  buildCatalog,
  buildIndex,
  buildPacks,
  cartLines,
  cleanGiftNoteInput,
  giftNoteLength,
  normalizeGiftNote,
  giftNoteToSend,
  GIFT_NO_NOTE_TEXT,
  shouldIgnorePackTap,
  suggestCart,
  buildOrderItems,
  cartCount,
  cartTotalCents,
  catalogItems,
  clearStoredCart,
  groupSectionItems,
  formatCents,
  formatEuro,
  loadStoredCart,
  mapNataleError,
  normalizePhone,
  parseStoredCart,
  readStoredPhone,
  sanitizeCart,
  saveStoredCart,
  serializeCart,
  validateName,
} from './kitchenNatale.js';

const sections = buildCatalog(getDemoCatalogRows());
const items = catalogItems(sections);
const ids = new Set(items.map((i) => i.id));

function fakeStorage(initial = {}) {
  const m = new Map(Object.entries(initial));
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
  };
}

test('telefono: numero italiano senza prefisso -> +39', () => {
  assert.deepEqual(normalizePhone('333 123 4567'), { ok: true, value: '+393331234567', error: null });
});

test('telefono: 0039 diventa +39, +44 resta, separatori rimossi', () => {
  assert.equal(normalizePhone('0039 333-123.4567').value, '+393331234567');
  assert.equal(normalizePhone('+44 (20) 7946 0958').value, '+442079460958');
  assert.equal(normalizePhone('+39/333/1234567').ok, true);
});

test('telefono: vuoto, null, troppo corto, troppo lungo, lettere, +0 -> invalid_phone', () => {
  for (const bad of ['', '   ', null, undefined, '12345', '+39', 'abcdefghij', '+0123456789', '+1234567890123456', 'x'.repeat(41)]) {
    const r = normalizePhone(bad);
    assert.equal(r.ok, false, `atteso invalido: ${String(bad)}`);
    assert.equal(r.error, 'invalid_phone');
  }
});

test('telefono: confini 8 e 15 cifre dopo il +', () => {
  assert.equal(normalizePhone('+12345678').ok, true);
  assert.equal(normalizePhone('+1234567').ok, false);
  assert.equal(normalizePhone('+123456789012345').ok, true);
});

test('nome: solo spazi invalido, trim, 60 ok, 61 troppo lungo', () => {
  assert.equal(validateName('   ').error, 'name_required');
  assert.equal(validateName(null).error, 'name_required');
  assert.equal(validateName('  Eros ').value, 'Eros');
  assert.equal(validateName('A').error, 'name_too_short');
  assert.equal(validateName(' A ').error, 'name_too_short');
  assert.equal(validateName('Al').ok, true);
  assert.equal(validateName('a'.repeat(60)).ok, true);
  assert.equal(validateName('a'.repeat(61)).error, 'name_too_long');
  assert.equal(validateName(`  ${'a'.repeat(60)}  `).ok, true);
});

test('totale: 12,50 x 3 = 37,50 senza errori float', () => {
  assert.equal(cartTotalCents({ 'natale-prosecco-zardetto': 3 }, items), 3750);
  assert.equal(formatCents(3750), '€ 37,50');
});

test('totale: mix di prodotti e decimali', () => {
  const cart = { 'natale-panettone-tradizionale-500': 2, 'natale-polenta-bio': 3, 'natale-prosecco-zardetto': 1 };
  // 37 + 16,50 + 12,50 = 66,00
  assert.equal(cartTotalCents(cart, items), 6600);
  assert.equal(cartCount(cart), 6);
});

test('totale: carrello vuoto, quantita 0/negative/frazionarie, item sconosciuto ignorati', () => {
  assert.equal(cartTotalCents({}, items), 0);
  assert.equal(cartTotalCents(null, items), 0);
  assert.equal(cartTotalCents({ 'natale-polenta-bio': 0, 'natale-riso-carnaroli': -1, 'natale-acciughe': 1.5, nope: 2 }, items), 0);
  assert.equal(formatCents(0), '€ 0,00');
  assert.equal(formatEuro(12.5), '€ 12,50');
});

test('nessun limite di quantita: 250 pezzi sono accettati', () => {
  assert.equal(cartTotalCents({ 'natale-polenta-bio': 250 }, items), 250 * 550);
});

test('payload items: formato v2 {item_id,name,quantity,price}, solo qty >= 1', () => {
  const out = buildOrderItems({ 'natale-acciughe': 2, 'natale-polenta-bio': 0, nope: 1 }, items);
  assert.deepEqual(out, [{ item_id: 'natale-acciughe', name: 'Filetti di acciughe in olio di oliva', quantity: 2, price: 5 }]);
  assert.deepEqual(buildOrderItems({}, items), []);
});

test('catalogo: 26 prodotti in 6 capitoli, 10+6+3+4+2+1', () => {
  assert.equal(items.length, 26);
  assert.deepEqual(sections.map((s) => [s.id, s.items.length]), [['panettoni', 10], ['vini', 6], ['birre', 3], ['dispensa', 4], ['salumi-formaggi', 2], ['dolci', 1]]);
});

test('catalogo: ogni prodotto noto ha una foto con versione piccola, nome e prezzo restano quelli del DB', () => {
  for (const i of items) {
    assert.ok(i.photo && i.photo.startsWith('/assets/kitchen/natale/gpt-') && i.photo.endsWith('.webp'), `foto ${i.id}`);
    assert.equal(i.photoSmall, i.photo.replace('/natale/', '/natale/s/'));
  }
  const byId = Object.fromEntries(items.map((i) => [i.id, i]));
  assert.equal(byId['natale-prosecco-zardetto'].title, 'Porta Monticano');
  assert.equal(byId['natale-prosecco-zardetto'].name, 'Zardetto Prosecco Brut Porta Monticano DOC');
  assert.equal(byId['natale-prosecco-zardetto'].price, 12.5);
});

test('catalogo: prodotto non in mappa = segnaposto (nessuna foto), titolo = nome DB', () => {
  const [x] = catalogItems(buildCatalog([{ item_id: 'natale-nuovo', name: 'Cosa Nuova', price: 3 }]));
  assert.equal(x.photo, null);
  assert.equal(x.photoSmall, null);
  assert.equal(x.title, 'Cosa Nuova');
});

test('catalogo: ogni id della mappa e dei pacchi esiste nel catalogo demo (26 id, nessun id ritirato)', () => {
  const known = new Set(Object.keys(NATALE_ITEM_META));
  assert.equal(known.size, 26);
  for (const id of NATALE_RETIRED_IDS) assert.equal(known.has(id), false, `ritirato: ${id}`);
  assert.deepEqual([...known].sort(), [...ids].sort());
  for (const pk of NATALE_PACKS) for (const id of [pk.hero, ...pk.items]) assert.ok(known.has(id), `${pk.id}: ${id}`);
  for (const s of items) assert.ok(NATALE_SECTIONS.some((x) => x.id === s.section));
});

test('catalogo: panettoni stessa foto, salame con la sua foto', () => {
  const byId = Object.fromEntries(items.map((i) => [i.id, i]));
  assert.equal(byId['natale-panettone-tradizionale-500'].photo, byId['natale-panettone-cioccolato-pere-1kg'].photo);
  assert.ok(byId['natale-salame-felino'].photo.endsWith('gpt-salame.webp'));
  assert.ok(byId['natale-prosecco-zardetto'].photo.endsWith('monticano.webp'));
  assert.ok(byId['natale-formaggio-case-viso'].photo.endsWith('casediviso.webp'));
});

test('catalogo: disponibilita false nasconde, true/assente no; sezione vuota sparisce', () => {
  const avail = [
    { item_id: 'natale-salame-felino', available: false },
    { item_id: 'natale-polenta-bio', available: true },
    ...['natale-birra-helles-buddy', 'natale-birra-bock-blaze', 'natale-birra-ipa-hoxie'].map((item_id) => ({ item_id, available: false })),
  ];
  const s = buildCatalog(getDemoCatalogRows(), avail);
  const all = catalogItems(s);
  assert.equal(all.some((i) => i.id === 'natale-salame-felino'), false);
  assert.equal(all.some((i) => i.id === 'natale-polenta-bio'), true);
  assert.equal(s.some((x) => x.id === 'birre'), false);
  assert.equal(s.some((x) => x.id === 'salumi-formaggi'), true, 'resta il formaggio');
});

test('catalogo: righe malformate o prezzo non valido scartate, id nuovo va in dispensa', () => {
  const s = buildCatalog([
    null,
    { item_id: 5, name: 'x', price: 1 },
    { item_id: 'natale-x', name: 'x', price: 'abc' },
    { item_id: 'natale-nuovo', name: 'Nuovo', price: '7.50' },
  ]);
  assert.deepEqual(catalogItems(s).map((i) => [i.id, i.price, i.section]), [['natale-nuovo', 7.5, 'dispensa']]);
  assert.deepEqual(buildCatalog(null), []);
});

test('sanitizeCart: scarta sconosciuti, qty 0, non intere, valori non numerici', () => {
  const out = sanitizeCart({ 'natale-acciughe': 2, nope: 3, 'natale-polenta-bio': 0, 'natale-riso-carnaroli': 1.2, 'natale-brownies-birra': 'x', 'natale-salame-felino': '3' }, ids);
  assert.deepEqual(out, { 'natale-acciughe': 2, 'natale-salame-felino': 3 });
  assert.deepEqual(sanitizeCart(null, ids), {});
  assert.deepEqual(sanitizeCart([1, 2], ids), {});
});

test('storage: roundtrip, item sconosciuto scartato', () => {
  const raw = serializeCart({ 'natale-acciughe': 2, vecchio: 4 }, { name: 'Anna', phone: '+393331234567' });
  const r = parseStoredCart(raw, ids);
  assert.deepEqual(r, { cart: { 'natale-acciughe': 2 }, name: 'Anna', phone: '+393331234567', giftNote: '' });
});

test('storage: JSON corrotto, vuoto, tipi sbagliati -> carrello vuoto, mai eccezioni', () => {
  const empty = { cart: {}, name: '', phone: '', giftNote: '' };
  for (const raw of ['{rotto', '', null, undefined, '42', 'null', '"x"']) {
    assert.deepEqual(parseStoredCart(raw, ids), empty);
  }
  assert.deepEqual(parseStoredCart(JSON.stringify({ cart: 'x', name: 5, phone: [] }), ids), empty);
});

test('storage: save/load/clear con storage finto e con storage che lancia', () => {
  const st = fakeStorage();
  saveStoredCart(st, { 'natale-acciughe': 1 }, { name: 'Bo', phone: '+393331234567' });
  assert.ok(st.getItem(NATALE_CART_KEY));
  assert.deepEqual(loadStoredCart(st, ids).cart, { 'natale-acciughe': 1 });
  assert.equal(readStoredPhone(st), '+393331234567');
  clearStoredCart(st);
  assert.equal(st.getItem(NATALE_CART_KEY), null);

  const boom = { getItem() { throw new Error('no'); }, setItem() { throw new Error('no'); }, removeItem() { throw new Error('no'); } };
  assert.doesNotThrow(() => saveStoredCart(boom, {}, {}));
  assert.doesNotThrow(() => clearStoredCart(boom));
  assert.deepEqual(loadStoredCart(boom, ids), { cart: {}, name: '', phone: '', giftNote: '' });
});

test('errori RPC: codici noti mappati, sconosciuto -> generico', () => {
  assert.equal(mapNataleError({ message: 'kitchen_closed' }).code, 'kitchen_closed');
  assert.equal(mapNataleError(new Error('xx invalid_phone yy')).code, 'invalid_phone');
  assert.equal(mapNataleError({ message: 'name_too_long' }).code, 'name_too_long');
  assert.equal(mapNataleError({ message: 'name_too_short' }).code, 'name_too_short');
  assert.equal(mapNataleError({ details: 'unknown_menu_item: natale-x' }).code, 'unknown_menu_item');
  assert.equal(mapNataleError({ message: 'customer_session_required' }).code, 'customer_session_required');
  const u = mapNataleError({ message: 'boom' });
  assert.equal(u.code, null);
  assert.equal(u.message, 'Qualcosa non ha funzionato. Riprova.');
  assert.equal(mapNataleError(null).code, null);
  assert.equal(mapNataleError('invalid_order_items').code, 'invalid_order_items');
});

/* ───────────── pacchi pronti ───────────── */

const byIdAll = Object.fromEntries(items.map((i) => [i.id, i]));
test('panettoni: 5 gusti x 2 formati, 18,50 per 500 g e 27 per 1 kg, nome con il formato', () => {
  const pan = sections.find((x) => x.id === 'panettoni').items;
  assert.equal(pan.length, 10);
  for (const i of pan) {
    assert.match(i.id, /^natale-panettone-[a-z-]+-(500|1kg)$/);
    assert.equal(i.price, i.size === '500 g' ? 18.5 : 27, i.id);
    assert.ok(i.title.endsWith(i.size), `titolo con formato: ${i.title}`);
    assert.ok(i.name.endsWith(i.size), `nome DB con formato: ${i.name}`);
  }
  assert.equal(new Set(pan.map((i) => i.group)).size, 5);
});

test('panettoni: i vecchi id non compaiono mai, ne in vetrina ne in dispensa, anche senza riga di disponibilita', () => {
  const rows = [
    ...getDemoCatalogRows(),
    { item_id: 'natale-panettone-classico', name: 'Panettone artigianale classico', price: 23 },
    { item_id: 'natale-panettone-pistacchio', name: 'Panettone artigianale pistacchio', price: 23 },
    { item_id: 'natale-panettone-mirtilli', name: 'Panettone artigianale mirtilli', price: 23 },
  ];
  const all = catalogItems(buildCatalog(rows));
  assert.equal(all.length, 26);
  for (const id of NATALE_RETIRED_IDS) assert.equal(all.some((i) => i.id === id), false, id);
  assert.equal(buildCatalog(rows.slice(-3)).length, 0, 'solo vecchi = nessuna sezione (niente Dispensa)');
});

test('raggruppamento: una scheda per gusto con i formati in ordine 500 g, 1 kg; gli altri item restano singoli', () => {
  const pan = sections.find((x) => x.id === 'panettoni').items;
  const g = groupSectionItems([...pan].reverse());
  assert.equal(g.length, 5);
  for (const card of g) {
    assert.deepEqual(card.items.map((i) => i.size), ['500 g', '1 kg']);
    assert.ok(card.items.every((i) => i.group === card.group));
  }
  assert.deepEqual(g.map((c) => c.title).sort(), ['Ai tre cioccolati', 'Caramello salato', 'Cioccolato e pere', 'Sacher', 'Tradizionale']);
  const vini = sections.find((x) => x.id === 'vini').items;
  const gv = groupSectionItems(vini);
  assert.equal(gv.length, vini.length);
  assert.ok(gv.every((c) => c.group === null && c.items.length === 1));
  assert.deepEqual(groupSectionItems(null), []);
});

test('raggruppamento: formato mancante = scheda con un solo formato, nessun formato = nessuna scheda', () => {
  const avail = [{ item_id: 'natale-panettone-sacher-1kg', available: false }, { item_id: 'natale-panettone-caramello-salato-500', available: false }, { item_id: 'natale-panettone-caramello-salato-1kg', available: false }];
  const pan = catalogItems(buildCatalog(getDemoCatalogRows(), avail)).filter((i) => i.section === 'panettoni');
  const g = groupSectionItems(pan);
  assert.equal(g.length, 4);
  assert.deepEqual(g.find((c) => c.group === 'sacher').items.map((i) => i.id), ['natale-panettone-sacher-500']);
  assert.equal(g.some((c) => c.group === 'caramello-salato'), false);
});

test('raggruppamento: la scheda del Tradizionale e la scelta del tricheco', () => {
  const g = groupSectionItems(sections.find((x) => x.id === 'panettoni').items);
  assert.deepEqual(g.filter((c) => c.choice).map((c) => c.group), ['tradizionale']);
});

test('demo: stessi 10 panettoni e prezzi della migration v2, nessun vecchio', () => {
  const rows = getDemoCatalogRows().filter((r) => r.item_id.startsWith('natale-panettone-'));
  assert.equal(rows.length, 10);
  assert.deepEqual(rows.map((r) => r.price).sort((a, b) => a - b), [18.5, 18.5, 18.5, 18.5, 18.5, 27, 27, 27, 27, 27]);
  assert.equal(rows.some((r) => NATALE_RETIRED_IDS.has(r.item_id)), false);
  assert.equal(getDemoCatalogRows().length, 26);
});

const packs = buildPacks(items);

test('pacchi: 4 pacchi, prezzo = somma dei prezzi DB in centesimi', () => {
  assert.deepEqual(packs.map((p) => p.id), ['brindisi', 'tricheco', 'dispensa', 'grande']);
  const price = (id) => Math.round(byIdAll[id].price * 100);
  for (const p of packs) {
    const expected = NATALE_PACKS.find((d) => d.id === p.id).items.reduce((s, id) => s + price(id), 0);
    assert.equal(p.totalCents, expected, p.id);
  }
  // Tradizionale 500 g 18,50 + 12,50 + 13 = 44,00 (sotto i 50 euro, come dice il badge)
  assert.equal(packs[0].totalCents, 4400);
  assert.ok(packs[0].totalCents < 5000);
  // 10x3 + 16,50 + 6,50 = 53,00
  assert.equal(packs[1].totalCents, 5300);
  // Natale grande: Ai tre cioccolati 1 kg 27 + 17 + 12 + 18,50 + 16,50 = 91,00
  assert.equal(packs[3].totalCents, 9100);
  assert.deepEqual(packs[3].lines.map((l) => l.id).slice(0, 1), ['natale-panettone-tre-cioccolati-1kg']);
  assert.equal(packs[0].hero.id, 'natale-panettone-tradizionale-500');
  for (const p of packs) for (const l of p.lines) assert.equal(NATALE_RETIRED_IDS.has(l.id), false);
});

test('pacchi: il prezzo segue il DB (prezzo cambiato -> prezzo del pacco cambia)', () => {
  const rows = getDemoCatalogRows().map((r) => (r.item_id === 'natale-prosecco-masot' ? { ...r, price: 15 } : r));
  const p = buildPacks(catalogItems(buildCatalog(rows)));
  assert.equal(p.find((x) => x.id === 'brindisi').totalCents, 4600);
});

test('pacchi: prodotto non disponibile o mancante nasconde il pacco, gli altri restano', () => {
  const avail = [{ item_id: 'natale-salame-felino', available: false }];
  const p = buildPacks(catalogItems(buildCatalog(getDemoCatalogRows(), avail)));
  assert.deepEqual(p.map((x) => x.id), ['brindisi', 'dispensa']);
  assert.deepEqual(buildPacks([]), []);
});

test('pacco: aggiungere = +1 per ogni prodotto, il carrello originale non cambia, somma uguale al prezzo del pacco', () => {
  const start = { 'natale-polenta-bio': 2 };
  const next = addPackToCart(start, packs[0]);
  assert.deepEqual(start, { 'natale-polenta-bio': 2 });
  assert.equal(next['natale-panettone-tradizionale-500'], 1);
  assert.equal(next['natale-polenta-bio'], 2);
  assert.equal(cartTotalCents(next, items), 4400 + 1100);
  // pacco sopra un carrello che ha gia' un suo prodotto: +1
  const twice = addPackToCart(addPackToCart({}, packs[0]), packs[0]);
  assert.equal(twice['natale-prosecco-masot'], 2);
  assert.deepEqual(addPackToCart(null, null), {});
});

test('pacco: doppio tap entro 900 ms ignorato, dopo la finestra o altro pacco no', () => {
  const last = { id: 'brindisi', at: 1000 };
  assert.equal(shouldIgnorePackTap(last, 'brindisi', 1300), true);
  assert.equal(shouldIgnorePackTap(last, 'brindisi', 1899), true);
  assert.equal(shouldIgnorePackTap(last, 'brindisi', 1900), false);
  assert.equal(shouldIgnorePackTap(last, 'tricheco', 1100), false);
  assert.equal(shouldIgnorePackTap(null, 'brindisi', 1100), false);
  assert.equal(shouldIgnorePackTap({ id: 'brindisi', at: 5000 }, 'brindisi', 1000), false, 'orologio indietro: non blocca');
});

test('suggerimenti: max 2, non in carrello, non scartati, solo prodotti del catalogo', () => {
  const s1 = suggestCart({ 'natale-panettone-tradizionale-500': 1 }, items);
  assert.deepEqual(s1.map((i) => i.id), ['natale-prosecco-zardetto', 'natale-prosecco-masot']);
  const s2 = suggestCart({ 'natale-panettone-tradizionale-500': 1, 'natale-prosecco-zardetto': 1 }, items);
  assert.deepEqual(s2.map((i) => i.id), ['natale-prosecco-masot']);
  const s3 = suggestCart({ 'natale-panettone-tradizionale-500': 1 }, items, { 'natale-prosecco-zardetto': 1 });
  assert.deepEqual(s3.map((i) => i.id), ['natale-prosecco-masot']);
  assert.deepEqual(suggestCart({}, items), []);
  assert.deepEqual(suggestCart(null, items), []);
  // 3 prodotti con suggerimenti diversi: sempre massimo 2, senza doppioni
  const many = suggestCart({ 'natale-birra-helles-buddy': 1, 'natale-birra-bock-blaze': 1, 'natale-riso-carnaroli': 1 }, items);
  assert.equal(many.length, 2);
  assert.equal(new Set(many.map((i) => i.id)).size, 2);
  // prodotto suggerito assente dal catalogo: saltato
  const noMasot = suggestCart({ 'natale-panettone-tradizionale-500': 1 }, items.filter((i) => i.id !== 'natale-prosecco-masot'));
  assert.deepEqual(noMasot.map((i) => i.id), ['natale-prosecco-zardetto']);
});

test('scelta del tricheco: 4 prodotti, solo catalogo noto', () => {
  assert.deepEqual(items.filter((i) => i.choice).map((i) => i.id).sort(), [
    'natale-birra-bock-blaze', 'natale-formaggio-case-viso', 'natale-panettone-tradizionale-500', 'natale-prosecco-masot',
  ]);
});

test('righe carrello: ordine di inserimento, qty e totale riga, ignora id e qty non validi', () => {
  const lines = cartLines({ 'natale-acciughe': 2, nope: 3, 'natale-polenta-bio': 0, 'natale-riso-carnaroli': 1.5, 'natale-brownies-birra': 1 }, items);
  assert.deepEqual(lines.map((l) => [l.item.id, l.qty, l.lineCents]), [['natale-acciughe', 2, 1000], ['natale-brownies-birra', 1, 650]]);
  assert.deepEqual(cartLines(null, items), []);
});

test('indice: capitolo 0 solo se ci sono pacchi, pezzi nel pacco per capitolo', () => {
  const idx = buildIndex(sections, { 'natale-panettone-tradizionale-500': 2, 'natale-prosecco-masot': 1 }, 4);
  assert.deepEqual(idx.map((e) => e.id), ['pacchi', 'panettoni', 'vini', 'birre', 'dispensa', 'salumi-formaggi', 'dolci']);
  assert.equal(idx[1].inCart, 2);
  assert.equal(idx[2].inCart, 1);
  assert.equal(idx[6].sub, '1 prodotto');
  assert.equal(buildIndex(sections, {}, 0)[0].id, 'panettoni');
});

/* ───────────── biglietto regalo ───────────── */

test('biglietto: vuoto, solo spazi o null -> null (nessun biglietto)', () => {
  for (const raw of ['', '   ', '\n \t\n', null, undefined]) {
    assert.deepEqual(normalizeGiftNote(raw), { ok: true, value: null, error: null }, JSON.stringify(raw));
  }
});

test('biglietto: trim, emoji e a capo ok, CRLF normalizzato, controlli rimossi', () => {
  assert.equal(normalizeGiftNote('  Buon Natale 🎄🎁\nCon affetto  ').value, 'Buon Natale 🎄🎁\nCon affetto');
  assert.equal(normalizeGiftNote('a\r\nb').value, 'a\nb');
  assert.equal(normalizeGiftNote('a\u0000b\u0007c').value, 'abc');
  assert.equal(normalizeGiftNote('<b>ciao</b> & "x"').value, '<b>ciao</b> & "x"');
});

test('biglietto: 200 caratteri ok, 201 rifiutato; le emoji contano 1 (come Postgres)', () => {
  assert.equal(GIFT_NOTE_MAX, 200);
  assert.equal(normalizeGiftNote('a'.repeat(200)).ok, true);
  const long = normalizeGiftNote('a'.repeat(201));
  assert.deepEqual(long, { ok: false, value: null, error: 'gift_note_too_long' });
  assert.equal(normalizeGiftNote('🎁'.repeat(200)).ok, true);
  assert.equal(normalizeGiftNote('🎁'.repeat(201)).ok, false);
  assert.equal(giftNoteLength('🎁🎁'), 2);
  assert.equal(giftNoteLength(null), 0);
  // spazi attorno non contano nel limite (vengono tolti)
  assert.equal(normalizeGiftNote(`  ${'a'.repeat(200)}  `).ok, true);
  assert.equal(mapNataleError({ message: 'gift_note_too_long' }).code, 'gift_note_too_long');
});

test('biglietto: mentre si digita taglia a 200 senza togliere gli spazi finali', () => {
  assert.equal(cleanGiftNoteInput('ciao '), 'ciao ');
  assert.equal(giftNoteLength(cleanGiftNoteInput('x'.repeat(300))), 200);
  assert.equal(giftNoteLength(cleanGiftNoteInput('🎁'.repeat(300))), 200);
  assert.equal(cleanGiftNoteInput(42), '');
});

test('storage: il biglietto fa il roundtrip, vecchi salvataggi senza biglietto restano validi', () => {
  const raw = serializeCart({ 'natale-acciughe': 1 }, { name: 'Anna', phone: '+393331234567', giftNote: 'Auguri 🎄' });
  assert.equal(parseStoredCart(raw, ids).giftNote, 'Auguri 🎄');
  const old = JSON.stringify({ v: 1, cart: { 'natale-acciughe': 1 }, name: 'Anna', phone: '' });
  assert.equal(parseStoredCart(old, ids).giftNote, '');
  assert.equal(parseStoredCart(JSON.stringify({ v: 1, cart: {}, giftNote: 'z'.repeat(500) }), ids).giftNote.length, 200);
  assert.equal(parseStoredCart(JSON.stringify({ v: 1, cart: {}, giftNote: 7 }), ids).giftNote, '');
});

test('giftNoteToSend: regalo on/off x biglietto vuoto/pieno/spazi', () => {
  assert.equal(giftNoteToSend(false, '').value, null);
  assert.equal(giftNoteToSend(false, 'Ciao').value, null);
  assert.equal(giftNoteToSend(false, '   ').value, null);
  assert.equal(giftNoteToSend(true, '').value, GIFT_NO_NOTE_TEXT);
  assert.equal(giftNoteToSend(true, '   \n ').value, GIFT_NO_NOTE_TEXT);
  assert.equal(giftNoteToSend(true, null).value, GIFT_NO_NOTE_TEXT);
  assert.equal(giftNoteToSend(true, '  Buon Natale  ').value, 'Buon Natale');
  assert.equal(GIFT_NO_NOTE_TEXT, 'Pacco regalo (senza biglietto)');
  const long = giftNoteToSend(true, 'a'.repeat(201));
  assert.equal(long.ok, false);
  assert.equal(long.error, 'gift_note_too_long');
});

/* ───────────── scorte (contatore panettoni) ───────────── */

const stockRows = [
  { item_id: 'natale-panettone-tradizionale-500', stock_total: 9, sold: 9, left_count: 0 },
  { item_id: 'natale-panettone-sacher-500', stock_total: 6, sold: 4, left_count: 2 },
  { item_id: 'natale-panettone-tradizionale-1kg', stock_total: 12, sold: 0, left_count: 12 },
];

test('scorte: RPC vuota, errore o non-array = nessun limite (illimitato)', () => {
  for (const bad of [[], null, undefined, 'x', { a: 1 }]) {
    const m = buildStockMap(bad);
    assert.deepEqual(m, {});
    assert.equal(piecesLeft(m, 'natale-panettone-sacher-500'), null);
    assert.equal(canAddOne(m, { 'natale-panettone-sacher-500': 99 }, 'natale-panettone-sacher-500'), true);
  }
  assert.equal(piecesLeft(null, 'x'), null);
});

test('scorte: mappa dalle righe RPC, righe malformate scartate, left mai negativo', () => {
  const m = buildStockMap([...stockRows, null, { item_id: 5, left_count: 1 }, { item_id: 'a', left_count: 'boh' }, { item_id: 'b', stock_total: 3, left_count: -2 }]);
  assert.equal(piecesLeft(m, 'natale-panettone-sacher-500'), 2);
  assert.equal(m['natale-panettone-sacher-500'].total, 6);
  assert.equal(piecesLeft(m, 'a'), null);
  assert.equal(piecesLeft(m, 'b'), 0);
});

test('scorte: item senza riga = illimitato (vini, salumi, 1 kg tolti)', () => {
  const m = buildStockMap(stockRows);
  assert.equal(piecesLeft(m, 'natale-prosecco-masot'), null);
  assert.equal(stockStatus(piecesLeft(m, 'natale-prosecco-masot')), 'unlimited');
  assert.equal(stockLabel(null), null);
});

test('scorte: stato formato — esaurito (0), Ultimi N (1..3), normale (4+)', () => {
  assert.equal(stockStatus(0), 'out');
  assert.equal(stockLabel(0), 'Esaurito');
  assert.equal(stockStatus(1), 'last');
  assert.equal(stockLabel(1), 'Ultimi 1');
  assert.equal(stockLabel(3), 'Ultimi 3');
  assert.equal(stockStatus(4), 'ok');
  assert.equal(stockLabel(4), null);
});

test('scorte: il carrello non supera i pezzi rimasti, contando quelli gia nel carrello', () => {
  const m = buildStockMap(stockRows);
  const id = 'natale-panettone-sacher-500';
  assert.equal(canAddOne(m, {}, id), true);
  assert.equal(canAddOne(m, { [id]: 1 }, id), true);
  assert.equal(canAddOne(m, { [id]: 2 }, id), false, 'raggiunto il limite');
  assert.equal(canAddOne(m, {}, 'natale-panettone-tradizionale-500'), false, 'left 0');
  assert.equal(canAddOne(m, { 'natale-panettone-tradizionale-1kg': 2 }, 'natale-panettone-tradizionale-1kg'), true);
});

test('scorte: tetto di 3 pezzi per panettone con scorta (server: quantity_limit), illimitati senza tetto', () => {
  const m = buildStockMap(stockRows);
  const id = 'natale-panettone-tradizionale-1kg'; // 12 rimasti
  assert.equal(NATALE_MAX_PER_PRODUCT, 3);
  assert.equal(canAddOne(m, { [id]: 2 }, id), true);
  assert.equal(canAddOne(m, { [id]: 3 }, id), false, 'tetto 3');
  assert.equal(canAddOne(m, { 'natale-prosecco-masot': 9 }, 'natale-prosecco-masot'), true, 'senza scorta = senza tetto');
  assert.equal(canAddOne({}, { [id]: 9 }, id), true, 'RPC fallita = nessun limite (decide il server)');
  assert.deepEqual(clampCartToStock({ [id]: 5, 'natale-prosecco-masot': 7 }, m), { [id]: 3, 'natale-prosecco-masot': 7 });
  const triple = { lines: [{ id }, { id }] };
  assert.equal(packStockBlock(triple, m, { [id]: 1 }), null, '1 + 2 = 3 ok');
  const over = packStockBlock(triple, m, { [id]: 2 });
  assert.equal(over.reason, 'limit');
  assert.equal(over.label, 'Massimo 3 per panettone');
});

test('scorte: scritta sotto il formato — tetto per ordine o ultimi pezzi', () => {
  assert.equal(limitNote(3, 12), 'Massimo 3 pezzi per panettone.');
  assert.equal(limitNote(3, null), 'Massimo 3 pezzi per panettone.');
  assert.equal(limitNote(3, 3), 'Hai preso gli ultimi 3 pezzi.');
  assert.equal(limitNote(2, 2), 'Hai preso gli ultimi 2 pezzi.');
  assert.equal(limitNote(1, 1), 'Hai preso l’ultimo pezzo.');
  assert.equal(limitNote(0, 5), null);
});

test('errori: quantity_limit e natale_pending_order_exists in italiano', () => {
  const q = mapNataleError({ message: 'quantity_limit', details: 'natale-panettone-tradizionale-1kg' });
  assert.equal(q.code, 'quantity_limit');
  assert.match(q.message, /Massimo 3 pezzi per panettone/);
  const p = mapNataleError({ message: 'natale_pending_order_exists' });
  assert.equal(p.code, 'natale_pending_order_exists');
  assert.match(p.message, /ordine da pagare/);
  assert.match(p.message, /staff/);
});

test('scorte: clamp del carrello dopo un aggiornamento (riduce o toglie, stesso oggetto se nulla cambia)', () => {
  const m = buildStockMap(stockRows);
  const cart = { 'natale-panettone-sacher-500': 5, 'natale-panettone-tradizionale-500': 1, 'natale-prosecco-masot': 7 };
  const c = clampCartToStock(cart, m);
  assert.deepEqual(c, { 'natale-panettone-sacher-500': 2, 'natale-prosecco-masot': 7 });
  assert.deepEqual(cart['natale-panettone-sacher-500'], 5, 'originale intatto');
  const ok = { 'natale-panettone-sacher-500': 2 };
  assert.equal(clampCartToStock(ok, m), ok);
  assert.equal(clampCartToStock(cart, {}), cart, 'RPC fallita = nessun limite');
});

test('scorte: pacco pronto con panettone esaurito o insufficiente = non selezionabile', () => {
  const brindisi = packs.find((p) => p.id === 'brindisi');
  const grande = packs.find((p) => p.id === 'grande');
  const m = buildStockMap(stockRows);
  const b = packStockBlock(brindisi, m, {});
  assert.equal(b.reason, 'out');
  assert.equal(b.label, 'Panettone finito');
  assert.equal(b.itemId, 'natale-panettone-tradizionale-500');
  assert.equal(packStockBlock(grande, m, {}), null, 'tre cioccolati 1 kg senza riga = illimitato');
  assert.equal(packStockBlock(brindisi, {}, {}), null, 'RPC fallita = nessun limite');
  // 1 pezzo rimasto, il pacco ne chiede 1: ok; ma se e gia nel carrello no
  const one = buildStockMap([{ item_id: 'natale-panettone-tradizionale-500', stock_total: 9, left_count: 1 }]);
  assert.equal(packStockBlock(brindisi, one, {}), null);
  const inCart = packStockBlock(brindisi, one, { 'natale-panettone-tradizionale-500': 1 });
  assert.equal(inCart.reason, 'short');
  // pacco che chiede 3 pezzi dello stesso prodotto con 2 rimasti
  const doppio = { lines: [{ id: 'natale-panettone-sacher-500' }, { id: 'natale-panettone-sacher-500' }, { id: 'natale-panettone-sacher-500' }] };
  assert.equal(packStockBlock(doppio, m, {}).reason, 'short');
  assert.equal(packStockBlock(null, m, {}), null);
});

test('demo scorte: un gusto esaurito, un formato esaurito, Ultimi N; i 3 formati 1 kg D5 tolti dalla vendita', () => {
  const m = buildStockMap(getDemoStockRows());
  assert.equal(stockStatus(piecesLeft(m, 'natale-panettone-sacher-500')), 'out');
  assert.equal(stockStatus(piecesLeft(m, 'natale-panettone-tre-cioccolati-1kg')), 'last');
  assert.equal(Object.keys(m).length, 7);
  for (const id of NATALE_REMOVED_1KG_IDS) assert.equal(piecesLeft(m, id), null, 'nessuna scorta per i 1 kg tolti');
  const pan = catalogItems(buildCatalog(getDemoCatalogRows(), getDemoAvailabilityRows())).filter((i) => i.section === 'panettoni');
  assert.equal(pan.length, 7);
  for (const id of NATALE_REMOVED_1KG_IDS) assert.equal(pan.some((i) => i.id === id), false, id);
  const cards = groupSectionItems(pan);
  assert.deepEqual(cards.find((c) => c.group === 'sacher').items.map((i) => i.size), ['500 g']);
  assert.deepEqual(cards.find((c) => c.group === 'tradizionale').items.map((i) => i.size), ['500 g', '1 kg']);
});

test('D5: pacchi pronti, abbinamenti e scelta del tricheco non usano i 3 formati 1 kg tolti', () => {
  const removed = new Set(NATALE_REMOVED_1KG_IDS);
  for (const d of NATALE_PACKS) for (const id of d.items) assert.equal(removed.has(id), false, `${d.id}: ${id}`);
  for (const id of NATALE_CHOICE_IDS) assert.equal(removed.has(id), false, id);
  for (const [k, v] of Object.entries(NATALE_SUGGESTIONS)) {
    if (removed.has(k)) continue; // la chiave esiste come meta ma il prodotto non e in catalogo
    for (const id of v) assert.equal(removed.has(id), false, `${k} -> ${id}`);
  }
  // tolti dalla vendita: i pacchi pronti restano tutti e 4
  const all = buildPacks(catalogItems(buildCatalog(getDemoCatalogRows(), getDemoAvailabilityRows())));
  assert.equal(all.length, 4);
});

test('errori: sold_out e item_not_orderable hanno un messaggio chiaro, non quello generico', () => {
  const so = mapNataleError({ message: 'sold_out', details: 'natale-panettone-sacher-500' });
  assert.equal(so.code, 'sold_out');
  assert.match(so.message, /panettone/i);
  assert.match(so.message, /finito/);
  const no = mapNataleError({ message: 'item_not_orderable: natale-panettone-sacher-1kg' });
  assert.equal(no.code, 'item_not_orderable');
  assert.match(no.message, /in vendita/);
  assert.notEqual(so.message, mapNataleError({ message: 'boom' }).message);
});
