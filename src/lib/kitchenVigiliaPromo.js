// Promo VIGILIA DI NATALE: Box Cotechino a 6,00 € solo il 24 dicembre (ora di Roma).
//
// Logica pura (nessun React, nessuna rete). Lo specchio lato server e' la migration
// kitchen_menu_price_promo_vigilia_v1: il server decide il prezzo davvero e rifiuta con
// `price_changed` un ordine il cui `price` di riga non coincide con quello effettivo del momento.
// Qui si calcola lo STESSO prezzo, cosi' il carrello mostra sempre quello che il server accettera'.

export const VIGILIA_ITEM_ID = 'item-067';
export const VIGILIA_PROMO_PRICE = 6;
export const VIGILIA_PROMO_DAY = '2026-12-24';
export const VIGILIA_TIME_ZONE = 'Europe/Rome';

/** 'YYYY-MM-DD' del giorno di calendario a Roma per l'istante dato (nessun offset fisso: gestisce ora legale). */
export function romeDateKey(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: VIGILIA_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(now);
  const get = (type) => parts.find((p) => p.type === type)?.value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}

/**
 * 'teaser' prima del 24/12/2026 00:00 Roma, 'live' per tutto il 24, 'ended' da 25/12 00:00 Roma.
 * Data non valida -> 'ended' (nessuna promo: si resta al prezzo di listino).
 */
export function vigiliaPromoState(now = new Date()) {
  let key;
  try { key = romeDateKey(now); } catch { return 'ended'; }
  if (key < VIGILIA_PROMO_DAY) return 'teaser';
  if (key === VIGILIA_PROMO_DAY) return 'live';
  return 'ended';
}

/**
 * Applica il prezzo promo SOLO a item-067 e SOLO nello stato 'live'. Gli altri item restano gli
 * stessi oggetti; se non cambia nulla torna lo stesso array.
 */
export function applyVigiliaPromoPrice(items, now = new Date()) {
  if (!Array.isArray(items)) return items;
  if (vigiliaPromoState(now) !== 'live') return items;
  if (!items.some((i) => i?.id === VIGILIA_ITEM_ID)) return items;
  return items.map((i) => (
    i?.id === VIGILIA_ITEM_ID && i.promoBasePrice === undefined
      ? { ...i, promoBasePrice: i.price, price: VIGILIA_PROMO_PRICE }
      : i
  ));
}

/** true se l'errore di creazione ordine e' il guard prezzo del server. */
export function isPriceChangedError(err) {
  const raw = typeof err === 'string' ? err : (err?.message || err?.error || '');
  return raw.includes('price_changed');
}

/** Messaggio cliente per `price_changed` col prezzo effettivo ADESSO del Box Cotechino. */
export function vigiliaPriceChangedMessage(now = new Date(), basePrice = 8) {
  const price = vigiliaPromoState(now) === 'live' ? VIGILIA_PROMO_PRICE : basePrice;
  const label = Number(price).toFixed(2).replace('.', ',');
  return `Il prezzo del Box Cotechino è cambiato: ora è ${label} €. Controlla il sacco e riprova.`;
}

/**
 * Riallinea il prezzo delle righe di item-067 (sacco cliente o carrello cassa) a quello effettivo del
 * catalogo. Altre righe intatte; se non cambia nulla torna lo stesso array (nessun re-render).
 */
export function syncVigiliaLinePrice(lines, menuItems) {
  if (!Array.isArray(lines) || !Array.isArray(menuItems)) return lines;
  const box = menuItems.find((i) => i?.id === VIGILIA_ITEM_ID);
  if (!box || box.price == null) return lines;
  const isBox = (l) => (l?.baseId || l?.id) === VIGILIA_ITEM_ID;
  if (!lines.some((l) => isBox(l) && l.price !== box.price)) return lines;
  return lines.map((l) => (isBox(l) ? { ...l, price: box.price } : l));
}
