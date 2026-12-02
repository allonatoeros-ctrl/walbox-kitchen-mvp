// Ritorno da SumUp — logica pura (niente React, niente Supabase, niente rete).
//
// Due compiti:
//  1. dopo "pending"/"unknown" dalla verifica pagamento, ritentare da soli ogni ~3 s fino a ~60 s,
//     poi fermarsi (resta il pulsante manuale "Verifica di nuovo");
//  2. ricordare in localStorage l'ordine "in volo verso SumUp", così chi torna col tasto indietro
//     (senza `?orderId=`) viene riportato al suo ordine invece di vedere un modulo vuoto.
import { getOnlineWindow } from './kitchenOnlineLane.js';

export const RETRY_INTERVAL_MS = 3000;
export const RETRY_MAX_ATTEMPTS = 20; // 20 x 3 s = 60 s di tetto

export const PENDING_MARKER_KEY = 'walbox_sumup_pending_v1';
export const VENUE_NATALE = 'natale';
export const VENUE_KITCHEN = 'kitchen';

/** Esiti che hanno senso da riprovare: SumUp non ha ancora risposto o la rete ha fallito. */
export function isRetryableState(state) {
  return state === 'pending' || state === 'unknown';
}

/**
 * Ritardo prima del prossimo tentativo, o `null` se non si deve riprovare.
 * `attemptsDone` = tentativi automatici già programmati/eseguiti in questo ciclo (0 al primo esito).
 * Mai tentativi su confirmed / error (failed) / idle: sono esiti definitivi.
 */
export function getRetryDelayMs(state, attemptsDone) {
  if (!isRetryableState(state)) return null;
  if (!Number.isInteger(attemptsDone) || attemptsDone < 0) return null;
  if (attemptsDone >= RETRY_MAX_ATTEMPTS) return null;
  return RETRY_INTERVAL_MS;
}

/** Il locale dal percorso della pagina: Natale ha una sua rotta, tutto il resto è cucina. */
export function venueFromPath(pathname) {
  return typeof pathname === 'string' && pathname.startsWith('/kitchen/natale') ? VENUE_NATALE : VENUE_KITCHEN;
}

// ─── marker ordine in sospeso ────────────────────────────────────────────────────────────────

export function readPendingMarker(storage) {
  try {
    const raw = storage.getItem(PENDING_MARKER_KEY);
    if (!raw) return null;
    const m = JSON.parse(raw);
    if (!m || typeof m.orderId !== 'string' || !m.orderId) return null;
    if (typeof m.at !== 'number' || !Number.isFinite(m.at)) return null;
    if (m.venue !== VENUE_NATALE && m.venue !== VENUE_KITCHEN) return null;
    return { orderId: m.orderId, at: m.at, venue: m.venue };
  } catch {
    return null;
  }
}

export function writePendingMarker(storage, { orderId, venue, now = Date.now() }) {
  if (!orderId) return;
  try {
    storage.setItem(PENDING_MARKER_KEY, JSON.stringify({ orderId, at: now, venue }));
  } catch {
    // best-effort: senza storage si perde solo il recupero col tasto indietro
  }
}

/** Pulisce il marker; con `orderId` solo se è quello dell'ordine indicato (mai quello di un altro). */
export function clearPendingMarker(storage, orderId) {
  try {
    if (orderId) {
      const m = readPendingMarker(storage);
      if (m && m.orderId !== orderId) return;
    }
    storage.removeItem(PENDING_MARKER_KEY);
  } catch {
    // best-effort
  }
}

/** Marker ancora dentro la finestra di pagamento online (4:30 dal redirect verso SumUp). */
export function isMarkerFresh(marker, now = Date.now()) {
  if (!marker) return false;
  return getOnlineWindow(marker.at, now).phase === 'active';
}

/**
 * Decide cosa fare aprendo la pagina del locale `venue` SENZA `?orderId=`.
 * - `{ action: 'redirect', orderId }` marker recente, di questo locale e di un ordine posseduto da questo telefono
 * - `{ action: 'clear' }` marker scaduto o di un ordine non nostro: va rimosso
 * - `{ action: 'none' }` niente da fare (nessun marker, o marker di un altro locale: non si tocca)
 */
export function decideResume({ marker, ownedIds, venue, now = Date.now() }) {
  if (!marker || marker.venue !== venue) return { action: 'none' };
  if (!isMarkerFresh(marker, now)) return { action: 'clear' };
  if (!Array.isArray(ownedIds) || !ownedIds.includes(marker.orderId)) return { action: 'clear' };
  return { action: 'redirect', orderId: marker.orderId };
}

/** URL di ritorno per il locale (stessi percorsi che SumUp usa: api/_lib/kitchenCheckoutTarget.js). */
export function returnUrlFor(venue, orderId) {
  const base = venue === VENUE_NATALE ? '/kitchen/natale' : '/kitchen/status';
  return `${base}?orderId=${encodeURIComponent(orderId)}&sumup=return`;
}

// ─── uscita volontaria dalla verifica ("Non ho pagato, torna al pacco") ──────────────────────

/** Prefisso della chiave di idempotenza del pagamento (sessionStorage), vedi useOrderPaymentFlow. */
export const IDEMPOTENCY_KEY_PREFIX = 'walbox_sumup_idem_';

/**
 * Dopo la verifica fatta al tocco di "Non ho pagato": si esce solo se NON risulta pagato.
 * `confirmed` = pagato (resta la conferma), `verifying` = verifica ancora in corso (si aspetta).
 * Qualsiasi altro esito (pending/unknown/error/idle) = si esce.
 */
export function shouldLeaveAfterCheck(state) {
  return state !== 'confirmed' && state !== 'verifying';
}

/** Ripulisce marker e chiave di idempotenza dell'ordine abbandonato: il prossimo pagamento parte pulito. */
export function clearAbandonedAttempt({ local, session, orderId }) {
  clearPendingMarker(local, orderId);
  if (!orderId) return;
  try {
    session.removeItem(`${IDEMPOTENCY_KEY_PREFIX}${orderId}`);
  } catch {
    // best-effort
  }
}
