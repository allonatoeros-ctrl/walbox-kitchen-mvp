// Pacco di Natale Walrus — logica pura (nessun accesso a rete/DOM, tranne lo storage passato dal chiamante).
// Catalogo, prezzi e nomi VERI vivono nel DB (kitchen_menu_items, venue `walrus-natale`): qui c'e' solo
// la mappa statica item_id -> sezione/foto e le funzioni per totale, payload, validazione.

export const NATALE_VENUE_ID = 'walrus-natale';
export const NATALE_CART_KEY = 'walbox_natale_cart';
export const NAME_MAX = 60;
export const NAME_MIN = 2;
export const GIFT_NOTE_MAX = 200;

// Capitoli del negozio (stessi della bozza "n_vigilia"). `scene` = foto di scena del capitolo (ritagliata).
export const NATALE_SECTIONS = [
  { id: 'panettoni', label: 'Panettoni', short: 'Panettoni', roman: 'I', blurb: 'Artigianali, cinque gusti e due taglie. Il tricheco ha le sue preferenze, ma tu scegli pure.', scene: { file: 'scena-dolci.webp', height: 1200, pos: '50% 48%' } },
  { id: 'vini', label: 'Vini e bollicine', short: 'Vini', roman: 'II', blurb: 'Per brindare a mezzanotte o un martedì qualunque. Il tricheco non giudica.', scene: { file: 'scena-vini.webp', height: 1200, pos: '50% 52%' } },
  { id: 'birre', label: 'Birre artigianali', short: 'Birre', roman: 'III', blurb: 'Tre stili, zero scuse. La casa è questa.', scene: { file: 'scena-birre.webp', height: 1200, pos: '50% 66%' } },
  { id: 'dispensa', label: 'Dispensa', short: 'Dispensa', roman: 'IV', blurb: 'Roba seria da mettere in pentola.', scene: { file: 'scena-salati.webp', height: 1200, pos: '50% 50%' } },
  { id: 'salumi-formaggi', label: 'Salumi e formaggi', short: 'Salumi', roman: 'V', blurb: 'Per quando il panettone da solo non basta.', scene: { file: 'scena-vetrina2.webp', height: 1200, pos: '50% 50%' } },
  { id: 'dolci', label: 'Dolci', short: 'Dolci', roman: 'VI', blurb: 'Brownies alla birra. Sì, alla birra. Sì, funzionano.', scene: null },
];

export const IMG_BASE = '/assets/kitchen/natale/';
const IMG = IMG_BASE;
// Dimensioni reali della copertina e della scena dei pacchi.
export const COVER_PHOTO = { file: 'scena-copertina.webp', width: 960, height: 1200 };
export const PACKS_SCENE = { file: 'scena-cesto.webp', width: 960, height: 1051 };

// Mappa statica item_id (DB) -> capitolo, titolo di vetrina, foto. Il NOME e il PREZZO veri restano quelli del DB
// (usati per ordine e pagamento): `title`/`sub` sono solo testo di vetrina. file: null = segnaposto, mai img rotta.
// Panettoni: 5 gusti x 2 formati = 10 prodotti distinti nel DB (migration 20261202120000), cosi' prezzo, ordine,
// SumUp, staff e Telegram non cambiano. In vetrina una scheda per gusto (`group`) con scelta del formato (`size`).
// Stessa foto per tutti (decisione aperta di Eros: foto per gusto).
export const PANETTONE_GUSTI = [
  { slug: 'tradizionale', label: 'Tradizionale' },
  { slug: 'tre-cioccolati', label: 'Ai tre cioccolati' },
  { slug: 'sacher', label: 'Sacher' },
  { slug: 'caramello-salato', label: 'Caramello salato' },
  { slug: 'cioccolato-pere', label: 'Cioccolato e pere' },
];
export const PANETTONE_FORMATI = [
  { suffix: '500', label: '500 g', order: 1 },
  { suffix: '1kg', label: '1 kg', order: 2 },
];
const PANETTONI_META = Object.fromEntries(
  PANETTONE_GUSTI.flatMap((g) => PANETTONE_FORMATI.map((f) => [
    `natale-panettone-${g.slug}-${f.suffix}`,
    { section: 'panettoni', title: `Panettone ${g.label} ${f.label}`, sub: 'Panettone artigianale', file: 'gpt-panettone.webp', group: g.slug, groupTitle: g.label, size: f.label, sizeOrder: f.order },
  ])),
);

// Id ritirati dalla vendita (panettoni v1, 23 €). Restano nel DB come righe storiche degli ordini, ma NON devono
// mai comparire in vetrina, nemmeno finire in "Dispensa" come id sconosciuti se arrivassero senza riga di disponibilita'.
export const NATALE_RETIRED_IDS = new Set([
  'natale-panettone-classico',
  'natale-panettone-pistacchio',
  'natale-panettone-mirtilli',
]);

export const NATALE_ITEM_META = {
  ...PANETTONI_META,
  'natale-prosecco-zardetto': { section: 'vini', title: 'Porta Monticano', sub: 'Zardetto · Prosecco Brut DOC', file: 'gpt-monticano.webp' },
  'natale-prosecco-masot': { section: 'vini', title: 'Masot', sub: 'Prosecco Brut Marna Blu DOCG', file: 'gpt-masot.webp' },
  'natale-timorasso-derthona': { section: 'vini', title: 'Derthona', sub: 'Timorasso · Cantina di Tortona', file: 'gpt-derthona.webp' },
  'natale-verdicchio-marconi': { section: 'vini', title: 'Marconi', sub: 'Verdicchio · Castelli di Jesi', file: 'gpt-marconi.webp' },
  'natale-rosso-piceno': { section: 'vini', title: 'Rosso Piceno', sub: 'Velenosi · Bio', file: 'gpt-rossopiceno.webp' },
  'natale-negramaro-pietraluna': { section: 'vini', title: 'Pietraluna', sub: 'Negramaro · Felline', file: 'gpt-pietraluna.webp' },
  'natale-birra-helles-buddy': { section: 'birre', title: 'Helles', sub: 'Birra artigianale · Buddy', file: 'gpt-buddy.webp' },
  'natale-birra-bock-blaze': { section: 'birre', title: 'Bock', sub: 'Birra artigianale · Blaze', file: 'gpt-blaze.webp' },
  'natale-birra-ipa-hoxie': { section: 'birre', title: 'IPA', sub: 'Birra artigianale · Hoxie', file: 'gpt-hoxie.webp' },
  'natale-polenta-bio': { section: 'dispensa', title: 'Polenta bio', sub: 'Agrigal', file: 'gpt-polenta.webp' },
  'natale-lenticchie-brezzo': { section: 'dispensa', title: 'Lenticchie', sub: 'Riso del Paradiso', file: 'gpt-lenticchie.webp' },
  'natale-riso-carnaroli': { section: 'dispensa', title: 'Riso Carnaroli', sub: '', file: 'gpt-riso.webp' },
  'natale-acciughe': { section: 'dispensa', title: 'Filetti di acciughe', sub: 'In olio di oliva', file: 'gpt-acciughe.webp' },
  'natale-salame-felino': { section: 'salumi-formaggi', title: 'Salame Felino', sub: '', file: 'gpt-salame.webp' },
  'natale-formaggio-case-viso': { section: 'salumi-formaggi', title: 'Formaggio stagionato', sub: 'Case di Viso', file: 'gpt-casediviso.webp' },
  'natale-brownies-birra': { section: 'dolci', title: 'Brownies alla birra', sub: '', file: 'gpt-brownies.webp' },
};

// "Scelta del tricheco": PROVVISORIA, da confermare con Eros (stessa lista della bozza).
export const NATALE_CHOICE_IDS = new Set([
  'natale-panettone-tradizionale-500',
  'natale-prosecco-masot',
  'natale-birra-bock-blaze',
  'natale-formaggio-case-viso',
]);

// Pacchi pronti: PROVVISORI, da confermare con Eros (stessi della bozza). Il prezzo e' la somma dei prodotti del DB.
export const NATALE_PACKS = [
  { id: 'brindisi', name: 'Pacco Brindisi', tagline: 'Un panettone e due bollicine. Il tricheco brinda anche da solo.', hero: 'natale-panettone-tradizionale-500', badge: 'Sotto i 50 €', hot: false, choice: false,
    items: ['natale-panettone-tradizionale-500', 'natale-prosecco-zardetto', 'natale-prosecco-masot'] },
  { id: 'tricheco', name: 'Pacco Tricheco', tagline: 'Tre birre, un salame e un brownie. Il preferito della casa.', hero: 'natale-birra-bock-blaze', badge: '', hot: true, choice: true,
    items: ['natale-birra-helles-buddy', 'natale-birra-bock-blaze', 'natale-birra-ipa-hoxie', 'natale-salame-felino', 'natale-brownies-birra'] },
  { id: 'dispensa', name: 'Dispensa del cenone', tagline: 'Il cenone si fa quasi da sé. Le lenticchie portano soldi, dicono.', hero: 'natale-formaggio-case-viso', badge: '', hot: false, choice: false,
    items: ['natale-polenta-bio', 'natale-lenticchie-brezzo', 'natale-riso-carnaroli', 'natale-acciughe', 'natale-formaggio-case-viso', 'natale-rosso-piceno'] },
  { id: 'grande', name: 'Natale grande', tagline: 'Per fare bella figura a tavola, senza dire una parola.', hero: 'natale-timorasso-derthona', badge: '', hot: false, choice: false,
    items: ['natale-panettone-tre-cioccolati-1kg', 'natale-timorasso-derthona', 'natale-negramaro-pietraluna', 'natale-formaggio-case-viso', 'natale-salame-felino'] },
];

// Abbinamenti "Ci sta bene anche…": PROVVISORI (stessi della bozza).
export const NATALE_SUGGESTIONS = {
  ...Object.fromEntries(Object.keys(PANETTONI_META).map((id) => [id, ['natale-prosecco-zardetto', 'natale-prosecco-masot']])),
  'natale-salame-felino': ['natale-rosso-piceno', 'natale-formaggio-case-viso'],
  'natale-formaggio-case-viso': ['natale-rosso-piceno', 'natale-timorasso-derthona'],
  'natale-birra-helles-buddy': ['natale-brownies-birra'],
  'natale-birra-bock-blaze': ['natale-brownies-birra'],
  'natale-birra-ipa-hoxie': ['natale-brownies-birra'],
  'natale-lenticchie-brezzo': ['natale-salame-felino'],
  'natale-polenta-bio': ['natale-salame-felino'],
  'natale-riso-carnaroli': ['natale-acciughe'],
  'natale-acciughe': ['natale-riso-carnaroli'],
  'natale-prosecco-zardetto': ['natale-panettone-tradizionale-500'],
  'natale-prosecco-masot': ['natale-panettone-tradizionale-500'],
  'natale-timorasso-derthona': ['natale-formaggio-case-viso'],
  'natale-verdicchio-marconi': ['natale-acciughe'],
  'natale-rosso-piceno': ['natale-salame-felino'],
  'natale-negramaro-pietraluna': ['natale-formaggio-case-viso'],
  'natale-brownies-birra': ['natale-birra-bock-blaze'],
};

// ── Scorte (contatore panettoni, migration 20261203130000) ──
// La RPC pubblica `kitchen_natale_stock_left()` restituisce { item_id, stock_total, sold, left_count } SOLO per i
// prodotti con scorta. Un prodotto senza riga e' ILLIMITATO. Se la RPC fallisce non c'e' nessun limite in vetrina
// (il server protegge comunque con `sold_out`).
export const NATALE_STOCK_LAST_MAX = 3; // da 1 a 3 pezzi: "Ultimi N"
// Tetto per ordine sui prodotti CON scorta (migration 20261204120000: il server risponde `quantity_limit`).
export const NATALE_MAX_PER_PRODUCT = 3;

/** Righe RPC -> mappa { item_id: { total, left } }. Righe malformate scartate; non-array = nessun limite. */
export function buildStockMap(rows) {
  const out = {};
  for (const r of Array.isArray(rows) ? rows : []) {
    if (!r || typeof r.item_id !== 'string' || !r.item_id) continue;
    const left = Number(r.left_count);
    if (!Number.isFinite(left)) continue;
    const total = Number(r.stock_total);
    const leftN = Math.max(0, Math.floor(left));
    out[r.item_id] = { total: Number.isFinite(total) ? Math.max(0, Math.floor(total)) : leftN, left: leftN };
  }
  return out;
}

/** Pezzi rimasti di un prodotto; `null` = illimitato (nessuna riga di scorta). */
export function piecesLeft(stock, id) {
  const e = stock && typeof stock === 'object' ? stock[id] : null;
  return e && Number.isFinite(e.left) ? e.left : null;
}

/** 'unlimited' | 'out' (0 pezzi) | 'last' (1..3) | 'ok'. */
export function stockStatus(left) {
  if (left == null) return 'unlimited';
  if (left <= 0) return 'out';
  return left <= NATALE_STOCK_LAST_MAX ? 'last' : 'ok';
}

/** Scritta da mostrare sul formato: "Esaurito", "Ultimi N" o null. */
export function stockLabel(left) {
  const st = stockStatus(left);
  if (st === 'out') return 'Esaurito';
  if (st === 'last') return `Ultimi ${left}`;
  return null;
}

/** Massimo nel pacco per un prodotto: pezzi rimasti, ma mai oltre il tetto per ordine; `null` = illimitato. */
function cartCap(stock, id) {
  const left = piecesLeft(stock, id);
  return left == null ? null : Math.min(left, NATALE_MAX_PER_PRODUCT);
}

/** Si puo' aggiungere un altro pezzo? Conta anche quelli gia' nel carrello (e il tetto di 3 per panettone). */
export function canAddOne(stock, cart, id) {
  const cap = cartCap(stock, id);
  if (cap == null) return true;
  const inCart = Number.isInteger(cart?.[id]) && cart[id] > 0 ? cart[id] : 0;
  return inCart < cap;
}

/** Scritta sotto il formato quando il + e' spento: tetto per ordine o ultimi pezzi. */
export function limitNote(qty, left) {
  if (!(qty > 0)) return null;
  if (qty >= NATALE_MAX_PER_PRODUCT && (left == null || left > qty)) return `Massimo ${NATALE_MAX_PER_PRODUCT} pezzi per panettone.`;
  return `Hai preso ${qty === 1 ? 'l’ultimo pezzo' : `gli ultimi ${qty} pezzi`}.`;
}

/** Porta le quantita' del carrello al massimo disponibile e al tetto (0 = riga tolta). Stesso oggetto se non cambia nulla. */
export function clampCartToStock(cart, stock) {
  if (!cart || typeof cart !== 'object') return cart;
  let next = null;
  for (const [id, qty] of Object.entries(cart)) {
    const cap = cartCap(stock, id);
    if (cap == null || !(qty > cap)) continue;
    next = next ?? { ...cart };
    if (cap < 1) delete next[id];
    else next[id] = cap;
  }
  return next ?? cart;
}

/**
 * Un pacco pronto si puo' prendere? Ritorna null (si puo') oppure { itemId, reason, label }:
 * 'out' = un panettone e' finito; 'short' = ce ne sono meno di quanti ne servono (anche contando il tuo pacco).
 */
export function packStockBlock(pack, stock, cart = {}) {
  const need = new Map();
  for (const l of pack?.lines ?? []) need.set(l.id, (need.get(l.id) ?? 0) + 1);
  for (const [id, n] of need) {
    const left = piecesLeft(stock, id);
    if (left == null) continue;
    if (left < 1) return { itemId: id, reason: 'out', label: 'Panettone finito' };
    if (n > left) return { itemId: id, reason: 'short', label: 'Panettone quasi finito' };
    const inCart = Number.isInteger(cart?.[id]) && cart[id] > 0 ? cart[id] : 0;
    if (inCart + n > left) return { itemId: id, reason: 'short', label: 'Ultimo pezzo già nel tuo pacco' };
    if (inCart + n > NATALE_MAX_PER_PRODUCT) return { itemId: id, reason: 'limit', label: `Massimo ${NATALE_MAX_PER_PRODUCT} per panettone` };
  }
  return null;
}

// Catalogo statico SOLO per la modalita' demo di sviluppo (stessi prezzi delle migration F1 e panettoni v2).
export function getDemoCatalogRows() {
  return [
  ...PANETTONE_GUSTI.flatMap((g) => [
    [`natale-panettone-${g.slug}-500`, `Panettone ${g.label} 500 g`, 18.5],
    [`natale-panettone-${g.slug}-1kg`, `Panettone ${g.label} 1 kg`, 27],
  ]),
  ['natale-prosecco-zardetto', 'Zardetto Prosecco Brut Porta Monticano DOC', 12.5],
  ['natale-prosecco-masot', 'Masot Prosecco Brut Marna Blu DOCG', 13],
  ['natale-timorasso-derthona', 'Derthona Timorasso, Cantina di Tortona', 17],
  ['natale-verdicchio-marconi', 'Marconi Verdicchio Castelli di Jesi', 12],
  ['natale-rosso-piceno', 'Rosso Piceno Velenosi Bio', 12],
  ['natale-negramaro-pietraluna', 'Negramaro Felline Pietraluna', 12],
  ['natale-polenta-bio', 'Polenta bio', 5.5],
  ['natale-lenticchie-brezzo', 'Lenticchie di Brezzo', 5],
  ['natale-brownies-birra', 'Brownies alla birra', 6.5],
  ['natale-acciughe', 'Filetti di acciughe in olio di oliva', 5],
  ['natale-riso-carnaroli', 'Riso Carnaroli', 6],
  ['natale-salame-felino', 'Salame Felino', 16.5],
  ['natale-formaggio-case-viso', 'Formaggio stagionato (Case di Viso)', 18.5],
  ['natale-birra-helles-buddy', 'Birra artigianale Helles (Buddy)', 10],
  ['natale-birra-bock-blaze', 'Birra artigianale Bock (Blaze)', 10],
  ['natale-birra-ipa-hoxie', 'Birra artigianale IPA (Hoxie)', 10],
  ].map(([item_id, name, price]) => ({ item_id, name, price }));
}

// D5 (03/12): Sacher, Caramello salato e Cioccolato e pere esistono solo da 500 g. Come in produzione, il 1 kg
// e' una riga di disponibilita' `available = false`, non una riga mancante del catalogo.
export const NATALE_REMOVED_1KG_IDS = [
  'natale-panettone-sacher-1kg',
  'natale-panettone-caramello-salato-1kg',
  'natale-panettone-cioccolato-pere-1kg',
];
export function getDemoAvailabilityRows() {
  return NATALE_REMOVED_1KG_IDS.map((item_id) => ({ item_id, available: false }));
}

// Pezzi finti per la demo: un gusto del tutto esaurito (Sacher), un formato esaurito (Tradizionale 500 g, che
// blocca il Pacco Brindisi), qualche "Ultimi N" e il resto con scorta piena.
export function getDemoStockRows() {
  return [
    ['natale-panettone-tradizionale-500', 9, 0],
    ['natale-panettone-sacher-500', 6, 0],
    ['natale-panettone-tre-cioccolati-500', 4, 0],
    ['natale-panettone-caramello-salato-500', 10, 7],
    ['natale-panettone-cioccolato-pere-500', 5, 3],
    ['natale-panettone-tradizionale-1kg', 12, 12],
    ['natale-panettone-tre-cioccolati-1kg', 2, 2],
  ].map(([item_id, stock_total, left_count]) => ({ item_id, stock_total, sold: stock_total - left_count, left_count }));
}

/**
 * Unisce righe DB (`kitchen_menu_items`) e disponibilita' (`kitchen_menu_availability`) con la mappa
 * statica. Righe con `available === false` e id ritirati (NATALE_RETIRED_IDS) escluse; id non in mappa finiscono in "Dispensa" senza foto.
 * Ritorna le sezioni NON vuote, nell'ordine di NATALE_SECTIONS.
 */
export function buildCatalog(rows, availabilityRows = []) {
  const unavailable = new Set(
    (Array.isArray(availabilityRows) ? availabilityRows : [])
      .filter((r) => r && r.available === false)
      .map((r) => r.item_id),
  );
  const items = [];
  for (const r of Array.isArray(rows) ? rows : []) {
    if (!r || typeof r.item_id !== 'string' || unavailable.has(r.item_id) || NATALE_RETIRED_IDS.has(r.item_id)) continue;
    const price = Number(r.price);
    if (!Number.isFinite(price) || price < 0) continue;
    const meta = NATALE_ITEM_META[r.item_id] ?? { section: 'dispensa', file: null };
    const name = String(r.name ?? r.item_id);
    items.push({
      id: r.item_id,
      name,
      price,
      section: meta.section,
      title: meta.title ?? name,
      sub: meta.sub ?? '',
      choice: NATALE_CHOICE_IDS.has(r.item_id),
      group: meta.group ?? null,
      groupTitle: meta.groupTitle ?? null,
      size: meta.size ?? null,
      sizeOrder: meta.sizeOrder ?? 0,
      photo: meta.file ? `${IMG}${meta.file}` : null,
      photoSmall: meta.file ? `${IMG}s/${meta.file}` : null,
    });
  }
  return NATALE_SECTIONS
    .map((s) => ({ ...s, items: items.filter((i) => i.section === s.id) }))
    .filter((s) => s.items.length > 0);
}

export function catalogItems(sections) {
  return sections.flatMap((s) => s.items);
}

/**
 * Raggruppa gli item di una sezione in "schede di vetrina": gli item con `group` (es. i panettoni dello stesso
 * gusto) diventano UNA scheda con i formati ordinati (`items`, dal piu' piccolo); gli altri restano una scheda
 * singola. L'ordine e' quello della prima comparsa. `key` = gruppo o id, `choice` se lo e' un suo formato.
 */
export function groupSectionItems(items) {
  const out = [];
  const byGroup = new Map();
  for (const it of Array.isArray(items) ? items : []) {
    if (!it) continue;
    if (!it.group) { out.push({ key: it.id, group: null, title: it.title, sub: it.sub, choice: !!it.choice, photo: it.photo, items: [it] }); continue; }
    let g = byGroup.get(it.group);
    if (!g) {
      g = { key: `grp-${it.group}`, group: it.group, title: it.groupTitle ?? it.title, sub: it.sub, choice: false, photo: it.photo, items: [] };
      byGroup.set(it.group, g);
      out.push(g);
    }
    g.items.push(it);
    g.choice = g.choice || !!it.choice;
  }
  for (const g of byGroup.values()) g.items.sort((a, b) => a.sizeOrder - b.sizeOrder);
  return out;
}

/** Righe del carrello in ordine di inserimento: solo id del catalogo, qty intere >= 1. */
export function cartLines(cart, items) {
  const byId = new Map(items.map((i) => [i.id, i]));
  const out = [];
  for (const [id, qty] of Object.entries(cart ?? {})) {
    const item = byId.get(id);
    if (!item || !Number.isInteger(qty) || qty < 1) continue;
    out.push({ item, qty, lineCents: Math.round(item.price * 100) * qty });
  }
  return out;
}

/**
 * Pacchi pronti con prezzo = somma dei prezzi DB dei prodotti (in centesimi). Un pacco con un prodotto
 * mancante o non disponibile NON viene mostrato: il prezzo promesso non sarebbe piu' vero.
 */
export function buildPacks(items, defs = NATALE_PACKS) {
  const byId = new Map(items.map((i) => [i.id, i]));
  const out = [];
  for (const def of defs) {
    const lines = def.items.map((id) => byId.get(id));
    if (lines.length === 0 || lines.some((l) => !l)) continue;
    out.push({
      id: def.id,
      name: def.name,
      tagline: def.tagline,
      badge: def.badge,
      hot: def.hot,
      choice: def.choice,
      lines,
      hero: byId.get(def.hero) ?? lines[0],
      totalCents: lines.reduce((s, l) => s + Math.round(l.price * 100), 0),
    });
  }
  return out;
}

/** Aggiunge UNA volta ogni prodotto del pacco al carrello (nuovo oggetto, l'originale non cambia). */
export function addPackToCart(cart, pack) {
  const next = { ...(cart ?? {}) };
  for (const line of pack?.lines ?? []) {
    next[line.id] = (Number.isInteger(next[line.id]) && next[line.id] > 0 ? next[line.id] : 0) + 1;
  }
  return next;
}

/** Doppio tap: lo stesso pacco ripreso entro la finestra (ms) e' un tap ripetuto, non un secondo pacco. */
export function shouldIgnorePackTap(last, packId, now, windowMs = 900) {
  return !!last && last.id === packId && Number.isFinite(now - last.at) && now - last.at >= 0 && now - last.at < windowMs;
}

/** "Ci sta bene anche": max `max` prodotti non nel carrello, non scartati, presenti nel catalogo. */
export function suggestCart(cart, items, dismissed = {}, max = 2) {
  const byId = new Map(items.map((i) => [i.id, i]));
  const out = [];
  for (const id of Object.keys(cart ?? {})) {
    if (!(cart[id] > 0)) continue;
    for (const sid of NATALE_SUGGESTIONS[id] ?? []) {
      if (out.length >= max) return out;
      if (cart[sid] > 0 || dismissed?.[sid] || !byId.has(sid) || out.some((o) => o.id === sid)) continue;
      out.push(byId.get(sid));
    }
  }
  return out;
}

/** Voci dell'indice: capitolo 0 (pacchi) + capitoli non vuoti, con quanti pezzi hai nel pacco. */
export function buildIndex(sections, cart, packsCount = 0) {
  const entries = [];
  if (packsCount > 0) {
    entries.push({ id: 'pacchi', roman: '0', label: 'I pacchi del tricheco', short: 'Pacchi', sub: `${packsCount} ${packsCount === 1 ? 'pacco già pronto' : 'pacchi già pronti'}`, inCart: 0 });
  }
  for (const s of sections) {
    let inCart = 0;
    const cards = groupSectionItems(s.items).length; // una scheda per gusto, non una per formato
    for (const i of s.items) inCart += Number.isInteger(cart?.[i.id]) && cart[i.id] > 0 ? cart[i.id] : 0;
    entries.push({ id: s.id, roman: s.roman, label: s.label, short: s.short, sub: `${cards} ${cards === 1 ? 'prodotto' : 'prodotti'}`, inCart });
  }
  return entries;
}

// eslint-disable-next-line no-control-regex
const CONTROL_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;
const codePoints = (str) => Array.from(str);

/** Mentre si digita: via caratteri di controllo, a capo normalizzati, taglio a 200 caratteri (come Postgres: punti di codice). */
export function cleanGiftNoteInput(raw) {
  if (typeof raw !== 'string') return '';
  const s = raw.replace(/\r\n?/g, '\n').replace(CONTROL_RE, '');
  const cps = codePoints(s);
  return cps.length > GIFT_NOTE_MAX ? cps.slice(0, GIFT_NOTE_MAX).join('') : s;
}

export function giftNoteLength(raw) {
  return typeof raw === 'string' ? codePoints(raw).length : 0;
}

/** Biglietto regalo da inviare: vuoto/solo spazi -> null; > 200 caratteri -> errore. Mai lancia. */
export function normalizeGiftNote(raw) {
  if (raw == null) return { ok: true, value: null, error: null };
  const s = String(raw).replace(/\r\n?/g, '\n').replace(CONTROL_RE, '').trim();
  if (!s) return { ok: true, value: null, error: null };
  if (codePoints(s).length > GIFT_NOTE_MAX) return { ok: false, value: null, error: 'gift_note_too_long' };
  return { ok: true, value: s, error: null };
}

// DEFAULT: da confermare da Eros
export const GIFT_NO_NOTE_TEXT = 'Pacco regalo (senza biglietto)';

/**
 * Biglietto da inviare allo staff. Regalo spento -> sempre null (il biglietto non parte).
 * Regalo acceso + biglietto vuoto/solo spazi -> segnaposto, cosi' lo staff sa che e' un regalo.
 * Regalo acceso + biglietto pieno -> biglietto normalizzato (errore se > 200). Mai lancia.
 */
export function giftNoteToSend(giftOn, raw) {
  if (!giftOn) return { ok: true, value: null, error: null };
  const n = normalizeGiftNote(raw);
  if (!n.ok) return n;
  return { ok: true, value: n.value ?? GIFT_NO_NOTE_TEXT, error: null };
}

/** Sanifica un carrello { itemId: qty }: solo id noti, quantita' intere >= 1. */
export function sanitizeCart(cart, knownIds) {
  const known = knownIds instanceof Set ? knownIds : new Set(knownIds ?? []);
  const out = {};
  if (!cart || typeof cart !== 'object' || Array.isArray(cart)) return out;
  for (const [id, qty] of Object.entries(cart)) {
    if (!known.has(id)) continue;
    const n = typeof qty === 'number' ? qty : Number(qty);
    if (Number.isInteger(n) && n >= 1) out[id] = n;
  }
  return out;
}

export function cartCount(cart) {
  return Object.values(cart ?? {}).reduce((s, q) => s + (Number.isInteger(q) && q > 0 ? q : 0), 0);
}

/** Totale in centesimi (interi: niente errori float, es. 12,50 x 3 = 3750). */
export function cartTotalCents(cart, items) {
  const byId = new Map(items.map((i) => [i.id, i]));
  let total = 0;
  for (const [id, qty] of Object.entries(cart ?? {})) {
    const it = byId.get(id);
    if (!it || !Number.isInteger(qty) || qty < 1) continue;
    total += Math.round(it.price * 100) * qty;
  }
  return total;
}

export function formatCents(cents) {
  const v = Number.isFinite(cents) ? cents : 0;
  return `€ ${(v / 100).toFixed(2).replace('.', ',')}`;
}

export function formatEuro(amount) {
  return formatCents(Math.round(Number(amount) * 100));
}

/** Payload `p_items` (stesso formato usato da createOrderOnServer per la v2). */
export function buildOrderItems(cart, items) {
  const byId = new Map(items.map((i) => [i.id, i]));
  const out = [];
  for (const [id, qty] of Object.entries(cart ?? {})) {
    const it = byId.get(id);
    if (!it || !Number.isInteger(qty) || qty < 1) continue;
    out.push({ item_id: it.id, name: it.name, quantity: qty, price: it.price });
  }
  return out;
}

/** Nome: dopo trim min 2 (piu' severo della RPC, che accetta 1) e max 60. Ritorna { ok, value, error }. */
export function validateName(raw) {
  const value = String(raw ?? '').trim();
  if (!value) return { ok: false, value, error: 'name_required' };
  if (value.length < NAME_MIN) return { ok: false, value, error: 'name_too_short' };
  if (value.length > NAME_MAX) return { ok: false, value, error: 'name_too_long' };
  return { ok: true, value, error: null };
}

/**
 * Telefono: identico alla RPC. Via spazi e . ( ) / -, `00` -> `+`, senza `+` = Italia (+39),
 * poi ^\+[1-9][0-9]{7,14}$. Input > 40 caratteri = non valido.
 */
export function normalizePhone(raw) {
  if (raw == null) return { ok: false, value: '', error: 'invalid_phone' };
  const s = String(raw);
  if (s.length > 40) return { ok: false, value: '', error: 'invalid_phone' };
  let v = s.replace(/[\s.()/-]/g, '');
  if (v.startsWith('00')) v = `+${v.slice(2)}`;
  else if (!v.startsWith('+')) v = `+39${v}`;
  if (!/^\+[1-9][0-9]{7,14}$/.test(v)) return { ok: false, value: '', error: 'invalid_phone' };
  return { ok: true, value: v, error: null };
}

const ERROR_MESSAGES = {
  name_required: 'Scrivi il tuo nome.',
  name_too_short: 'Scrivi il tuo nome (almeno 2 lettere).',
  name_too_long: 'Il nome è troppo lungo (massimo 60 caratteri).',
  invalid_phone: 'Controlla il numero di WhatsApp.',
  gift_note_too_long: 'Il biglietto è troppo lungo (massimo 200 caratteri).',
  kitchen_closed: 'Gli ordini del pacco di Natale sono chiusi. Passa al Walrus.',
  unknown_menu_item: 'Un prodotto non è più disponibile. Ricarica la pagina e rifai il pacco.',
  invalid_order_items: 'Il pacco non è valido. Controlla i prodotti e riprova.',
  customer_session_required: 'Sessione scaduta. Ricarica la pagina e riprova.',
  item_not_orderable: 'Un prodotto non è più in vendita. Ricarica la pagina e rifai il pacco.',
  sold_out: 'Un panettone del tuo pacco è appena finito. Abbiamo aggiornato i pezzi: controlla il pacco.',
  quantity_limit: 'Massimo 3 pezzi per panettone. Togline qualcuno dal pacco e riprova.',
  natale_pending_order_exists: 'Hai già un ordine da pagare: completalo o chiedi allo staff.',
};
const GENERIC_ERROR = 'Qualcosa non ha funzionato. Riprova.';

/** Mappa un errore RPC (message/details/hint) in { code, message } italiano; `code` null se sconosciuto. */
export function mapNataleError(err) {
  const raw = [err?.message, err?.details, err?.hint, typeof err === 'string' ? err : '']
    .filter(Boolean)
    .join(' ');
  const code = Object.keys(ERROR_MESSAGES).find((c) => raw.includes(c)) ?? null;
  return { code, message: code ? ERROR_MESSAGES[code] : GENERIC_ERROR };
}

/** Serializza il pacco per sessionStorage (prima del redirect a SumUp). */
export function serializeCart(cart, extra = {}) {
  return JSON.stringify({
    v: 1,
    cart: cart ?? {},
    name: typeof extra.name === 'string' ? extra.name : '',
    phone: typeof extra.phone === 'string' ? extra.phone : '',
    giftNote: typeof extra.giftNote === 'string' ? cleanGiftNoteInput(extra.giftNote) : '',
  });
}

/** Legge il pacco salvato; scarta id sconosciuti, quantita' non valide, JSON corrotto. Mai lancia. */
export function parseStoredCart(raw, knownIds) {
  const empty = { cart: {}, name: '', phone: '', giftNote: '' };
  if (typeof raw !== 'string' || !raw) return empty;
  try {
    const data = JSON.parse(raw);
    if (!data || typeof data !== 'object') return empty;
    return {
      cart: sanitizeCart(data.cart, knownIds),
      name: typeof data.name === 'string' ? data.name.slice(0, NAME_MAX) : '',
      phone: typeof data.phone === 'string' ? data.phone.slice(0, 40) : '',
      giftNote: cleanGiftNoteInput(data.giftNote),
    };
  } catch {
    return empty;
  }
}

export function saveStoredCart(storage, cart, extra) {
  try {
    storage.setItem(NATALE_CART_KEY, serializeCart(cart, extra));
  } catch {
    // storage non disponibile: il pacco resta solo in memoria
  }
}

export function loadStoredCart(storage, knownIds) {
  try {
    return parseStoredCart(storage.getItem(NATALE_CART_KEY), knownIds);
  } catch {
    return { cart: {}, name: '', phone: '', giftNote: '' };
  }
}

export function clearStoredCart(storage) {
  try {
    storage.removeItem(NATALE_CART_KEY);
  } catch {
    // niente da fare
  }
}

/** Telefono dal salvataggio (solo per il messaggio di conferma), senza filtrare per catalogo. */
export function readStoredPhone(storage) {
  return loadStoredCart(storage, []).phone;
}
