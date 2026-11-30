// Pagina staff del pacco di Natale (F4) — logica pura: nessun accesso a rete/DOM.
// Gli ordini stanno su `walrus-natale`; telefono e "ritirato" in `kitchen_natale_pickups`.
// La lista mostra SOLO ordini pagati (un cliente malevolo puo' creare ordini non pagati o senza telefono).

export const NATALE_STAFF_VENUE_ID = 'walrus-natale';

export const FILTERS = [
  { id: 'toPickup', label: 'Da ritirare' },
  { id: 'pickedUp', label: 'Ritirati' },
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

/** Unisce ordini + pickups e tiene solo gli ordini pagati. */
export function buildStaffOrders(orderRows, pickupRows) {
  const pickups = new Map();
  for (const p of Array.isArray(pickupRows) ? pickupRows : []) {
    if (p?.order_id) pickups.set(p.order_id, p);
  }
  const out = [];
  for (const r of Array.isArray(orderRows) ? orderRows : []) {
    // Pagato ma annullato (es. annullo senza rimborso): non va nella lista da preparare.
    if (!r || r.payment_status !== 'paid' || r.status === 'cancelled') continue;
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
    });
  }
  return out;
}

const ts = (iso) => {
  const t = iso ? new Date(iso).getTime() : 0;
  return Number.isFinite(t) ? t : 0;
};

/** Da ritirare prima (il piu' vecchio in cima), poi i ritirati (il piu' recente in cima). */
export function sortStaffOrders(orders) {
  return [...orders].sort((a, b) => {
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
    if (filter === 'toPickup' && o.pickedUpAt) return false;
    if (filter === 'pickedUp' && !o.pickedUpAt) return false;
    if (!q) return true;
    if (o.name.toLowerCase().includes(q)) return true;
    return qDigits.length > 0 && !!o.phone && o.phone.replace(/\D/g, '').includes(qDigits);
  });
}

export function computeCounters(orders) {
  const pickedUp = orders.filter((o) => o.pickedUpAt).length;
  return {
    paid: orders.length,
    toPickup: orders.length - pickedUp,
    pickedUp,
    revenueCents: orders.reduce((s, o) => s + o.totalCents, 0),
  };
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
    o('DEMO-STAFF-1', 'Marco Rossi (demo)', 'paid', 59.5, '2026-12-01T09:12:00Z', [
      it('Panettone artigianale classico', 2, 23), it('Zardetto Prosecco Brut Porta Monticano DOC', 1, 12.5),
    ]),
    o('DEMO-STAFF-2', 'Giulia Bianchi (demo)', 'paid', 28, '2026-12-01T11:40:00Z', [
      it('Panettone artigianale pistacchio', 1, 23), it('Lenticchie di Brezzo', 1, 5),
    ]),
    o('DEMO-STAFF-3', 'Senza telefono (demo)', 'paid', 10, '2026-12-02T08:05:00Z', [
      it('Birra artigianale IPA (Hoxie)', 1, 10),
    ]),
    o('DEMO-STAFF-4', 'Luca Verdi (demo)', 'paid', 41.5, '2026-11-30T17:30:00Z', [
      it('Salame Felino', 1, 16.5), it('Formaggio stagionato (Case di Viso)', 1, 18.5), it('Polenta bio', 1, 5.5),
    ]),
    o('DEMO-STAFF-5', 'Anna Neri (demo)', 'paid', 104, '2026-11-30T12:00:00Z', [
      it('Panettone artigianale mirtilli', 3, 23), it('Derthona Timorasso, Cantina di Tortona', 1, 17), it('Riso Carnaroli', 3, 6),
    ]),
    o('DEMO-STAFF-6', 'Non pagato (demo)', 'unpaid', 23, '2026-12-02T09:00:00Z', [
      it('Panettone artigianale classico', 1, 23),
    ]),
    o('DEMO-STAFF-7', 'Pacco vuoto (demo)', 'paid', 0, '2026-12-02T09:30:00Z', []),
  ];
  const pickups = [
    { order_id: 'DEMO-STAFF-1', phone: '+393331234567', gift_note: 'Buon Natale nonna! 🎄\nCon tutto il bene, Marco', picked_up_at: null },
    { order_id: 'DEMO-STAFF-2', phone: '+393479998877', gift_note: null, picked_up_at: null },
    { order_id: 'DEMO-STAFF-4', phone: '+393204445566', picked_up_at: '2026-12-02T10:15:00Z' },
    { order_id: 'DEMO-STAFF-5', phone: '+393391112233', picked_up_at: null },
    { order_id: 'DEMO-STAFF-7', phone: '+393285550101', picked_up_at: null },
  ];
  return { orders, pickups };
}
