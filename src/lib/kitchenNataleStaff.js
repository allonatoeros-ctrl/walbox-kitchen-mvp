// Pagina staff del pacco di Natale (F4) — logica pura: nessun accesso a rete/DOM.
// Gli ordini stanno su `walrus-natale`; telefono e "ritirato" in `kitchen_natale_pickups`.
// La lista mostra ordini pagati e rimborsati (un cliente malevolo puo' creare ordini non pagati o senza telefono).

import { formatCents, PANETTONE_GUSTI, PANETTONE_FORMATI } from './kitchenNatale.js';

export const NATALE_STAFF_VENUE_ID = 'walrus-natale';

export const FILTERS = [
  { id: 'toPickup', label: 'Da ritirare' },
  { id: 'pickedUp', label: 'Ritirati' },
  { id: 'refunded', label: 'Rimborsati' },
  { id: 'all', label: 'Tutti' },
];

const PHONE_RE = /^\+[1-9][0-9]{7,14}$/;

function cents(value) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.round(n * 100) : null;
}

/** Biglietto regalo dal DB: solo testo, vuoto/solo spazi/non stringa = nessun biglietto (null). */
export function normalizeStaffGiftNote(raw) {
  if (typeof raw !== 'string') return null;
  const v = raw.trim();
  return v ? v : null;
}

/** Unisce ordini + pickups e tiene ordini pagati e rimborsati. */
export function buildStaffOrders(orderRows, pickupRows) {
  const pickups = new Map();
  for (const p of Array.isArray(pickupRows) ? pickupRows : []) {
    if (p?.order_id) pickups.set(p.order_id, p);
  }
  const out = [];
  for (const r of Array.isArray(orderRows) ? orderRows : []) {
    // Pagato ma annullato (es. annullo senza rimborso): non va nella lista da preparare.
    // Rimborsato: incluso anche se annullato (il rimborso lo segna cosi'). Pagato+annullato: escluso.
    if (!r) continue;
    const refunded = r.payment_status === 'refunded';
    if (!refunded && (r.payment_status !== 'paid' || r.status === 'cancelled')) continue;
    const items = (Array.isArray(r.kitchen_order_items) ? r.kitchen_order_items : []).map((i) => ({
      name: String(i?.name ?? ''),
      quantity: Number(i?.quantity) || 0,
      priceCents: cents(i?.price) ?? 0,
    }));
    const declared = r.total == null ? null : cents(r.total);
    const totalCents = declared ?? items.reduce((s, i) => s + i.priceCents * i.quantity, 0);
    const p = pickups.get(r.id);
    const phone = typeof p?.phone === 'string' && PHONE_RE.test(p.phone) ? p.phone : null;
    out.push({
      id: r.id,
      name: String(r.nickname ?? '').trim() || 'Senza nome',
      phone,
      giftNote: normalizeStaffGiftNote(p?.gift_note),
      items,
      totalCents,
      createdAt: r.created_at ?? null,
      pickedUpAt: p?.picked_up_at ?? null,
      refunded,
    });
  }
  return out;
}

const ts = (iso) => {
  const t = iso ? new Date(iso).getTime() : 0;
  return Number.isFinite(t) ? t : 0;
};

/** Da ritirare prima (il piu' vecchio in cima), poi i ritirati (il piu' recente in cima), in fondo i rimborsati. */
export function sortStaffOrders(orders) {
  return [...orders].sort((a, b) => {
    const ra = a.refunded ? 1 : 0;
    const rb = b.refunded ? 1 : 0;
    if (ra !== rb) return ra - rb;
    if (ra === 1) return ts(b.createdAt) - ts(a.createdAt);
    const pa = a.pickedUpAt ? 1 : 0;
    const pb = b.pickedUpAt ? 1 : 0;
    if (pa !== pb) return pa - pb;
    return pa === 0 ? ts(a.createdAt) - ts(b.createdAt) : ts(b.createdAt) - ts(a.createdAt);
  });
}

export function filterOrders(orders, filter, query) {
  const q = String(query ?? '').trim().toLowerCase();
  const qDigits = q.replace(/\D/g, '');
  return orders.filter((o) => {
    if (filter === 'refunded' && !o.refunded) return false;
    if (filter === 'toPickup' && (o.refunded || o.pickedUpAt)) return false;
    if (filter === 'pickedUp' && (o.refunded || !o.pickedUpAt)) return false;
    if (!q) return true;
    if (o.name.toLowerCase().includes(q)) return true;
    return qDigits.length > 0 && !!o.phone && o.phone.replace(/\D/g, '').includes(qDigits);
  });
}

export function computeCounters(orders) {
  // Rimborsati esclusi da pagati/incasso: i soldi sono tornati al cliente.
  const live = orders.filter((o) => !o.refunded);
  const pickedUp = live.filter((o) => o.pickedUpAt).length;
  return {
    paid: live.length,
    toPickup: live.length - pickedUp,
    pickedUp,
    revenueCents: live.reduce((s, o) => s + o.totalCents, 0),
    refunded: orders.length - live.length,
  };
}

/** Testo della conferma prima di rimborsare l'intero pacco. */
export function refundConfirmText(order) {
  return `Rimborsi ${formatCents(order.totalCents)} a ${order.name}? Non si può annullare.`;
}

export function telLink(phone) {
  return typeof phone === 'string' && PHONE_RE.test(phone) ? `tel:${phone}` : null;
}

export function whatsappLink(phone) {
  return typeof phone === 'string' && PHONE_RE.test(phone) ? `https://wa.me/${phone.slice(1)}` : null;
}

export function formatPhoneDisplay(phone) {
  if (typeof phone !== 'string' || !PHONE_RE.test(phone)) return '—';
  const m = /^\+39(\d{3})(\d{3})(\d{3,4})$/.exec(phone);
  return m ? `+39 ${m[1]} ${m[2]} ${m[3]}` : phone;
}

const STAFF_ERRORS = {
  staff_session_required: 'Sessione scaduta: accedi di nuovo come staff.',
  not_staff_for_venue: 'Il tuo account non è staff del pacco di Natale.',
  invalid_picked_up: 'Richiesta non valida. Aggiorna la pagina e riprova.',
  order_not_found: 'Ordine non trovato. Aggiorna la lista.',
  order_not_paid: 'Questo ordine non risulta pagato: non si può segnare ritirato.',
};
const STAFF_GENERIC = 'Qualcosa non ha funzionato. Controlla la connessione e riprova.';

export function mapStaffError(err) {
  const raw = [err?.message, err?.details, err?.hint, typeof err === 'string' ? err : '']
    .filter(Boolean)
    .join(' ');
  const code = Object.keys(STAFF_ERRORS).find((c) => raw.includes(c));
  return code ? STAFF_ERRORS[code] : STAFF_GENERIC;
}

/** Dati finti SOLO per la demo di sviluppo (chiamata solo dentro rami `import.meta.env.DEV`). */
export function getDemoStaffRows() {
  const it = (name, quantity, price) => ({ name, quantity, price });
  const o = (id, nickname, payment_status, total, created_at, items) => ({
    id, venue_id: NATALE_STAFF_VENUE_ID, nickname, payment_status, total, created_at, kitchen_order_items: items,
  });
  const orders = [
    o('DEMO-STAFF-1', 'Marco Rossi (demo)', 'paid', 49.5, '2026-12-01T09:12:00Z', [
      it('Panettone Tradizionale 500 g', 2, 18.5), it('Zardetto Prosecco Brut Porta Monticano DOC', 1, 12.5),
    ]),
    o('DEMO-STAFF-2', 'Giulia Bianchi (demo)', 'paid', 23.5, '2026-12-01T11:40:00Z', [
      it('Panettone Ai tre cioccolati 500 g', 1, 18.5), it('Lenticchie di Brezzo', 1, 5),
    ]),
    o('DEMO-STAFF-3', 'Senza telefono (demo)', 'paid', 10, '2026-12-02T08:05:00Z', [
      it('Birra artigianale IPA (Hoxie)', 1, 10),
    ]),
    o('DEMO-STAFF-4', 'Luca Verdi (demo)', 'paid', 41.5, '2026-11-30T17:30:00Z', [
      it('Salame Felino', 1, 16.5), it('Formaggio stagionato (Case di Viso)', 1, 18.5), it('Polenta bio', 1, 5.5),
    ]),
    o('DEMO-STAFF-5', 'Anna Neri (demo)', 'paid', 90.5, '2026-11-30T12:00:00Z', [
      it('Panettone Sacher 500 g', 3, 18.5), it('Derthona Timorasso, Cantina di Tortona', 1, 17), it('Riso Carnaroli', 3, 6),
    ]),
    o('DEMO-STAFF-6', 'Non pagato (demo)', 'unpaid', 27, '2026-12-02T09:00:00Z', [
      it('Panettone Tradizionale 1 kg', 1, 27),
    ]),
    o('DEMO-STAFF-7', 'Pacco vuoto (demo)', 'paid', 0, '2026-12-02T09:30:00Z', []),
    o('DEMO-STAFF-8', 'Rimborsato (demo)', 'refunded', 18.5, '2026-12-01T15:00:00Z', [
      it('Panettone Tradizionale 500 g', 1, 18.5),
    ]),
  ];
  const pickups = [
    { order_id: 'DEMO-STAFF-1', phone: '+393331234567', gift_note: 'Buon Natale nonna! 🎄\nCon tutto il bene, Marco', picked_up_at: null },
    { order_id: 'DEMO-STAFF-2', phone: '+393479998877', gift_note: null, picked_up_at: null },
    { order_id: 'DEMO-STAFF-4', phone: '+393204445566', picked_up_at: '2026-12-02T10:15:00Z' },
    { order_id: 'DEMO-STAFF-5', phone: '+393391112233', picked_up_at: null },
    { order_id: 'DEMO-STAFF-7', phone: '+393285550101', picked_up_at: null },
    { order_id: 'DEMO-STAFF-8', phone: '+393281112200', picked_up_at: null },
  ];
  return { orders, pickups };
}

/**
 * "Pezzi rimasti" per lo staff: una voce per prodotto con scorta, ordinata per gusto e formato.
 * Righe = risultato di `kitchen_natale_stock_left()`. Nome leggibile ("Sacher 500 g"), rimasti/totale.
 */
export function buildStaffStockList(rows) {
  const gustoIdx = new Map(PANETTONE_GUSTI.map((g, i) => [g.slug, i]));
  const out = [];
  for (const r of Array.isArray(rows) ? rows : []) {
    if (!r || typeof r.item_id !== 'string') continue;
    const left = Number(r.left_count);
    if (!Number.isFinite(left)) continue;
    const m = /^natale-panettone-(.+)-(500|1kg)$/.exec(r.item_id);
    const gusto = m ? PANETTONE_GUSTI.find((g) => g.slug === m[1]) : null;
    const formato = m ? PANETTONE_FORMATI.find((f) => f.suffix === m[2]) : null;
    const leftN = Math.max(0, Math.floor(left));
    const total = Number(r.stock_total);
    out.push({
      itemId: r.item_id,
      label: gusto && formato ? `${gusto.label} ${formato.label}` : r.item_id,
      left: leftN,
      total: Number.isFinite(total) ? Math.max(0, Math.floor(total)) : leftN,
      sortKey: gusto && formato ? gustoIdx.get(gusto.slug) * 10 + formato.order : 1000,
    });
  }
  return out
    .sort((a, b) => a.sortKey - b.sortKey || a.label.localeCompare(b.label, 'it'))
    .map(({ sortKey, ...rest }) => { void sortKey; return rest; });
}
