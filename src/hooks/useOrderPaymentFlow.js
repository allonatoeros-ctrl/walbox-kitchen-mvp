import { useEffect, useRef, useState } from 'react';
import { supabase } from '../lib/supabaseClient';
import { reloadIfStale } from '../lib/appVersion';
import {
  STATUS_POP,
  STATUS_PA,
  PAYMENT_ABANDONED_MESSAGE,
  getOnlineWindow,
  switchErrorMessage,
} from '../lib/kitchenOnlineLane';
import {
  getRetryDelayMs,
  venueFromPath,
  readPendingMarker,
  writePendingMarker,
  clearPendingMarker,
  isMarkerFresh,
  decideResume,
  returnUrlFor,
} from '../lib/sumupReturnRetry';

// Reused across retries for the same order so a re-click before checkout completes doesn't spawn
// a fresh idempotency key every time (server-side RPC idempotency keys off this same value).
function getSumupIdempotencyKey(orderId) {
  const key = `walbox_sumup_idem_${orderId}`;
  try {
    const existing = sessionStorage.getItem(key);
    if (existing) return existing;
    const generated = crypto.randomUUID();
    sessionStorage.setItem(key, generated);
    return generated;
  } catch {
    return crypto.randomUUID();
  }
}

const SUMUP_ERROR_MESSAGES = {
  not_order_owner: 'Sessione ordine non riconosciuta su questo dispositivo. Paga alla cassa.',
  order_already_paid: 'Questo ordine risulta già pagato.',
  order_cancelled: 'Questo ordine è stato annullato.',
  amount_mismatch_live_attempt: 'Importo del pagamento non più allineato all’ordine. Paga alla cassa.',
  amount_mismatch: 'Importo non allineato all’ordine. Riprova o paga alla cassa.',
  invalid_attempt_status: 'Pagamento già in corso. Attendi qualche secondo e riprova.',
  online_payment_disabled: 'Pagamento al banco — comunica il codice ordine alla cassa.',
  // Client vecchio (scheda aperta prima di un deploy) contro API nuova: basta ricaricare.
  missing_session: 'App aggiornata: ricarica la pagina e riprova.',
  invalid_session: 'App aggiornata: ricarica la pagina e riprova.',
  // S5: finestra online chiusa (attempt_start / create-checkout rispondono con questi codici).
  online_payment_expired: 'Il tempo per pagare online è finito. Puoi pagare al banco.',
  order_payment_abandoned: PAYMENT_ABANDONED_MESSAGE,
};

function friendlySumupError(err) {
  const raw = err?.message || err?.error || String(err ?? '');
  const code = Object.keys(SUMUP_ERROR_MESSAGES).find((c) => raw.includes(c));
  return code ? SUMUP_ERROR_MESSAGES[code] : 'Pagamento con SumUp non disponibile ora. Riprova o paga alla cassa.';
}

/**
 * Avvio pagamento SumUp per un ordine (usata da `handlePaySumup` e dal menu cliente, S5 — una sola
 * implementazione): I-6 reloadIfStale, sessione anonima, `kitchen_payment_attempt_start` con
 * l'importo passato, create-checkout. Non fa il redirect: ritorna
 *  - { kind: 'reloading' } la scheda è vecchia e si sta ricaricando
 *  - { kind: 'pending' } l'attempt è già `failed` lato server
 *  - { kind: 'redirect', url } hosted checkout da aprire
 * e lancia in caso di errore (da mappare con `friendlySumupError`).
 * `amount` deve essere il totale ATTUALE dell'ordine (dopo l'eventuale promo).
 */
export async function startSumupCheckout(orderId, amount) {
  // I-6: se la scheda esegue una versione vecchia, ricarica prima di pagare (max 1 volta per versione).
  if (await reloadIfStale()) return { kind: 'reloading' };
  let { data: { session } } = await supabase.auth.getSession();
  if (!session) {
    const { data, error } = await supabase.auth.signInAnonymously();
    if (error) throw error;
    session = data.session;
  }
  if (!session) throw new Error('no_session');

  const { data: attempt, error: attemptError } = await supabase.rpc('kitchen_payment_attempt_start', {
    p_order_id: orderId,
    p_channel: 'app',
    p_provider: 'sumup',
    p_method: 'sumup_online',
    p_amount: amount,
    p_idempotency_key: getSumupIdempotencyKey(orderId),
  });
  if (attemptError) throw attemptError;

  if (attempt.status === 'failed') return { kind: 'pending' };

  const res = await fetch('/api/kitchen-sumup-create-checkout', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${session.access_token}`,
    },
    body: JSON.stringify({ order_id: orderId, payment_attempt_id: attempt.id }),
  });
  const body = await res.json();
  if (!res.ok || !body.hosted_checkout_url) throw new Error(body.error || 'checkout_creation_failed');
  // Marker "ordine in volo verso SumUp": serve a riportare il cliente al suo ordine se torna col
  // tasto indietro (vedi `useResumePendingSumup`). Si pulisce a esito definitivo.
  try {
    writePendingMarker(localStorage, { orderId, venue: venueFromPath(window.location.pathname) });
  } catch {
    // best-effort: senza storage si perde solo il recupero col tasto indietro
  }
  return { kind: 'redirect', url: body.hosted_checkout_url };
}

/**
 * Chi apre la pagina d'ingresso del locale (menu cucina o catalogo Natale) SENZA `?orderId=` ma
 * con un marker recente di un ordine suo (finestra online ancora aperta) viene portato da solo
 * alla schermata di ritorno di QUELL'ordine, con `location.replace` (niente modulo da rifare,
 * niente doppio pagamento, il tasto indietro non crea cicli). Vale anche su `pageshow` da bfcache.
 * Marker scaduto o di un ordine non posseduto da questo telefono: viene pulito, nessun redirect.
 * `getOwnedIds` = `getOwnedOrderIds` di useKitchenOrders (passato dal chiamante: niente import pesante qui).
 */
export function useResumePendingSumup({ venue, enabled, getOwnedIds }) {
  useEffect(() => {
    if (!enabled) return undefined;
    const check = () => {
      let decision;
      try {
        decision = decideResume({
          marker: readPendingMarker(localStorage),
          ownedIds: getOwnedIds(),
          venue,
        });
      } catch {
        return;
      }
      if (decision.action === 'clear') clearPendingMarker(localStorage);
      if (decision.action === 'redirect') window.location.replace(returnUrlFor(venue, decision.orderId));
    };
    const onPageShow = (e) => { if (e.persisted) check(); };
    check();
    if (typeof window === 'undefined') return undefined;
    window.addEventListener('pageshow', onPageShow);
    return () => window.removeEventListener('pageshow', onPageShow);
  }, [venue, enabled, getOwnedIds]);
}

// AC1 (bivio pagamento): la scelta cassa/online deve sopravvivere al refresh della sessione ed è
// indipendente per ordine — chiave per orderId, mai uno stato condiviso fra ordini diversi (AC7).
const PAYMENT_CHOICE_KEY_PREFIX = 'walbox_kitchen_payment_choice_';

function getStoredPaymentChoice(orderId) {
  if (!orderId) return null;
  try {
    return localStorage.getItem(PAYMENT_CHOICE_KEY_PREFIX + orderId);
  } catch {
    return null;
  }
}

function storePaymentChoice(orderId, choice) {
  if (!orderId) return;
  try {
    localStorage.setItem(PAYMENT_CHOICE_KEY_PREFIX + orderId, choice);
  } catch {
    // best-effort: niente storage disponibile, il bivio ricomparirà al prossimo render
  }
}

// S5: chi sceglie AL BANCO nel menu ha già risposto a "come vuoi pagare?": si registra la stessa
// scelta che farebbe il bivio, così /kitchen/status mostra subito il codice per la cassa e non
// ripropone il bivio. (La v2 crea il PCP con online_payment_disabled=false, quindi questa scelta
// locale è l'unico segnale per il bivio.)
export function rememberCounterPaymentChoice(orderId) {
  storePaymentChoice(orderId, 'counter');
}

/**
 * Logica di pagamento condivisa (AC1 bivio, AC3 recovery SumUp), estratta da
 * `CustomerOrderPanel` (follow-up UX 2026-09-18) perché ora la consumano due superfici:
 * la pagina pagamento dedicata (`CustomerOrderPayment`) e il riquadro ordine su
 * `/kitchen/status` (fallback per chi torna lì senza aver completato la scelta). Un solo
 * posto dove vive lo stato SumUp/scelta pagamento evita che le due superfici divergano.
 * `isReturnTarget` è l'unico segnale che questo ordine è quello a cui appartiene un
 * eventuale `?sumup=return`: solo quando è true lancia la reconciliation automatica al mount.
 */
export function useOrderPaymentFlow(order, isReturnTarget) {
  const [sumup, setSumup] = useState(() => ({ state: isReturnTarget ? 'verifying' : 'idle', error: null }));
  const [, setChoiceVersion] = useState(0);

  const orderId = order?.id ?? null;
  const paymentChoice = getStoredPaymentChoice(orderId);

  const choosePayment = (choice) => {
    storePaymentChoice(orderId, choice);
    setChoiceVersion((v) => v + 1);
  };

  // AC4: un ordine chiuso non arriva mai qui lato container, ma il guard resta per sicurezza —
  // mai trattare pending_counter_payment stale come bivio pagabile.
  const isClosedStatus = order ? (order.status === 'cancelled' || order.status === 'delivered') : false;
  const isPendingPayment = order && !isClosedStatus
    ? (order.status === 'pending_counter_payment' || order.paymentStatus === 'pending_counter_payment')
    : false;
  const displayStatus = order ? (isPendingPayment ? 'pending_counter_payment' : order.status) : null;

  // BUG A fix: online_payment_disabled è la fonte di verità server-side (kitchen_orders, impostata
  // atomicamente da kitchen_payment_attempt_close_unpaid quando lo staff esegue "PASSA AL BANCO").
  // Quando è true il bivio cliente è forzato su 'counter', indipendentemente da cosa dice ancora
  // walbox_kitchen_payment_choice_<orderId> in localStorage su questo o un altro device — nessuna
  // CTA PAGA ONLINE viene più mostrata per questo ordine (vedi OrderPaymentActions).
  const onlinePaymentDisabled = !!(order && order.onlinePaymentDisabled);
  const effectiveChoice = onlinePaymentDisabled
    ? 'counter'
    : (paymentChoice || (sumup.state !== 'idle' ? 'online' : null));
  const showCashFallback = effectiveChoice === 'counter'
    || (effectiveChoice === 'online' && ['error', 'pending', 'unknown'].includes(sumup.state));

  const handlePaySumup = async () => {
    if (!order || order.onlinePaymentDisabled || order.status === STATUS_PA) return;
    setSumup({ state: 'loading', error: null });
    try {
      const result = await startSumupCheckout(order.id, order.total);
      if (result.kind === 'reloading') return;
      if (result.kind === 'pending') {
        setSumup({ state: 'pending', error: null });
        return;
      }
      setSumup({ state: 'redirecting', error: null });
      window.location.href = result.url;
    } catch (err) {
      console.warn('[Walbox] SumUp checkout failed', err);
      setSumup({ state: 'error', error: friendlySumupError(err) });
    }
  };

  // S5 — corsia online. Un ordine POP non ha bivio: pagamento in corso, tempo rimasto, RIPROVA
  // (solo in finestra `active`) e PAGA AL BANCO (endpoint S4, vale finché il server vede POP).
  const isPendingOnline = !!order && order.status === STATUS_POP;
  const isAbandoned = !!order && order.status === STATUS_PA;
  const hasOnlineTimer = isPendingOnline && getOnlineWindow(order.createdAt, 0).secondsLeft !== null;
  const [nowMs, setNowMs] = useState(() => Date.now());
  const onlineWindow = isPendingOnline ? getOnlineWindow(order.createdAt, nowMs) : null;
  const onlinePhase = onlineWindow?.phase ?? null;
  // Tick a 1s solo finché il timer serve: mai per ordini non POP, fermo quando la finestra è chiusa.
  const needsTick = hasOnlineTimer && onlinePhase !== 'closing';
  useEffect(() => {
    if (!needsTick) return undefined;
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, [needsTick]);

  const [switchState, setSwitchState] = useState({ state: 'idle', error: null });
  const switchInFlightRef = useRef(false);
  const handleSwitchToCounter = async () => {
    if (!order || switchInFlightRef.current) return;
    switchInFlightRef.current = true;
    setSwitchState({ state: 'loading', error: null });
    try {
      // Solo la sessione già esistente: crearne una anonima nuova non sarebbe la proprietaria
      // dell'ordine (403 not_order_owner).
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) {
        setSwitchState({ state: 'error', error: switchErrorMessage({ error: 'missing_session' }) });
        return;
      }
      const res = await fetch('/api/kitchen-customer-switch-to-counter', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({ order_id: order.id }),
      });
      const body = await res.json().catch(() => ({}));
      if (res.ok && body.outcome === 'switched_to_counter') {
        setSwitchState({ state: 'done', error: null });
      } else {
        setSwitchState({ state: 'error', error: switchErrorMessage(body) });
      }
    } catch (err) {
      console.warn('[Walbox] switch to counter failed', err);
      setSwitchState({ state: 'error', error: switchErrorMessage(err) });
    } finally {
      switchInFlightRef.current = false;
    }
  };

  const handleChooseOnline = () => {
    choosePayment('online');
    handlePaySumup();
  };

  // I-6: al ritorno in primo piano controlla se esiste una versione nuova (la carta e la scelta di
  // pagamento sono in localStorage: il reload non perde nulla).
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') reloadIfStale();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, []);

  const reconcileInFlightRef = useRef(false);
  const autoReconcileDoneRef = useRef(false);
  const retryTimerRef = useRef(null);
  const retryCountRef = useRef(0);
  const mountedRef = useRef(true);
  // Ultimo order/sumup visti: i timer e i listener (registrati una volta sola) non devono leggere closure vecchie.
  const latestRef = useRef({ order, sumup });
  useEffect(() => {
    latestRef.current = { order, sumup };
  });

  const clearRetryTimer = () => {
    if (retryTimerRef.current) {
      clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
  };

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      clearRetryTimer();
    };
  }, []);

  // Una sola verifica. Ritorna lo stato risultante, o `null` se ne è già in corso un'altra
  // (mai richieste parallele). `silent` = tentativo automatico: non passa da 'verifying', così lo
  // schermo "in verifica" non lampeggia ogni 3 s.
  const reconcileOnce = async ({ silent = false } = {}) => {
    const current = latestRef.current.order;
    if (!current || reconcileInFlightRef.current) return null;
    reconcileInFlightRef.current = true;
    if (!silent) setSumup({ state: 'verifying', error: null });
    const finish = (next) => {
      if (mountedRef.current) setSumup(next);
      return next.state;
    };
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) return finish({ state: 'unknown', error: null });
      const res = await fetch('/api/kitchen-sumup-reconcile', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({ order_id: current.id }),
      });
      const body = await res.json();
      if (!res.ok) return finish({ state: 'unknown', error: null });
      if (body.outcome === 'confirmed' || body.outcome === 'already_paid') {
        return finish({ state: 'confirmed', error: null });
      }
      if (body.outcome === 'failed') {
        return finish({ state: 'error', error: 'Il pagamento non è andato a buon fine. Riprova o paga alla cassa.' });
      }
      if (body.outcome === 'pending') return finish({ state: 'pending', error: null });
      if (body.outcome === 'no_pending_attempt') return finish({ state: 'idle', error: null });
      return finish({ state: 'unknown', error: null });
    } catch (err) {
      console.warn('[Walbox] SumUp reconciliation failed', err);
      return finish({ state: 'unknown', error: null });
    } finally {
      reconcileInFlightRef.current = false;
    }
  };

  // Ciclo di verifica: una verifica subito, poi (solo su pending/unknown) un tentativo ogni ~3 s
  // fino al tetto di ~60 s. Dopo il tetto resta il pulsante manuale, che riavvia un ciclo nuovo.
  const reconcileCycle = async (isRetry = false) => {
    if (!latestRef.current.order) return;
    if (!isRetry) {
      clearRetryTimer();
      retryCountRef.current = 0;
    }
    const result = await reconcileOnce({ silent: isRetry });
    if (result === null || !mountedRef.current) return;
    const orderNow = latestRef.current.order;
    if (result === 'confirmed' || result === 'error' || result === 'idle') {
      // Esito definitivo: il marker "in volo verso SumUp" ha finito il suo lavoro.
      try { clearPendingMarker(localStorage, orderNow?.id); } catch { /* best-effort */ }
      return;
    }
    // Ordine nel frattempo pagato/annullato/chiuso: niente altri tentativi.
    if (orderNow && (orderNow.paymentStatus === 'paid' || orderNow.status === 'cancelled'
      || orderNow.status === 'delivered' || orderNow.status === STATUS_PA)) return;
    const delay = getRetryDelayMs(result, retryCountRef.current);
    if (delay === null) return;
    retryCountRef.current += 1;
    clearRetryTimer();
    retryTimerRef.current = setTimeout(() => {
      retryTimerRef.current = null;
      reconcileCycle(true);
    }, delay);
    // Nel browser il timer è un numero (nessun unref); in Node (test) non deve tenere vivo il processo.
    retryTimerRef.current?.unref?.();
  };

  // `onClick={runReconciliation}` riceve l'evento: va ignorato, il ciclo parte sempre da zero.
  const runReconciliation = () => reconcileCycle(false);

  // AC7 requisito 6: solo l'ordine il cui id combacia con `?orderId=` sul ritorno da SumUp esegue
  // la reconciliation automatica — `isReturnTarget` è deciso una volta sola dal chiamante.
  useEffect(() => {
    if (!order || !isReturnTarget || autoReconcileDoneRef.current) return;
    autoReconcileDoneRef.current = true;
    reconcileCycle(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [order?.id]);

  // Marker pulito quando l'ordine è già pagato, annullato, abbandonato o consegnato.
  const orderDone = !!order && (order.paymentStatus === 'paid' || order.status === 'cancelled'
    || order.status === 'delivered' || order.status === STATUS_PA);
  useEffect(() => {
    if (!orderId || !orderDone) return;
    try { clearPendingMarker(localStorage, orderId); } catch { /* best-effort */ }
  }, [orderId, orderDone]);

  // Ritorno in primo piano (visibilitychange -> visible, pageshow da bfcache) di chi era partito
  // per SumUp PER QUESTO ordine (stato 'redirecting' oppure marker recente dello stesso id):
  // rilancia verifica + tentativi. Altri ordini montati in parallelo non fanno nulla.
  useEffect(() => {
    const resumeIfLeft = () => {
      const { order: cur, sumup: curSumup } = latestRef.current;
      if (!cur || document.visibilityState !== 'visible') return;
      if (cur.paymentStatus === 'paid' || cur.status === 'cancelled' || cur.status === 'delivered' || cur.status === STATUS_PA) return;
      let leftForSumup = curSumup.state === 'redirecting';
      if (!leftForSumup) {
        try {
          const m = readPendingMarker(localStorage);
          leftForSumup = !!m && m.orderId === cur.id && isMarkerFresh(m);
        } catch { /* best-effort */ }
      }
      if (leftForSumup) reconcileCycle(false);
    };
    const onPageShow = (e) => { if (e.persisted) resumeIfLeft(); };
    document.addEventListener('visibilitychange', resumeIfLeft);
    const hasWindow = typeof window !== 'undefined';
    if (hasWindow) window.addEventListener('pageshow', onPageShow);
    return () => {
      document.removeEventListener('visibilitychange', resumeIfLeft);
      if (hasWindow) window.removeEventListener('pageshow', onPageShow);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return {
    sumup,
    paymentChoice,
    effectiveChoice,
    showCashFallback,
    onlinePaymentDisabled,
    isClosedStatus,
    isPendingPayment,
    isPendingOnline,
    isAbandoned,
    onlineWindow,
    onlinePhase,
    switchState,
    handleSwitchToCounter,
    displayStatus,
    choosePayment,
    handlePaySumup,
    handleChooseOnline,
    runReconciliation,
  };
}
