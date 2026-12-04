import { useState, useEffect } from 'react';
import { supabase } from '../lib/supabaseClient';
import { serviceNightWindow, serviceNightWindowFor, summarizeServiceNightPayments, summarizePaymentsByMethod } from '../lib/kitchenServiceRules';
import { RECONCILIATION_ACTIONS, buildReconciliationItems, validateResolution, resolveErrorMessage } from '../lib/kitchenReconciliation';

const VENUE_ID = 'walrus-main';
const RECENT_LIMIT = 30;
const POLL_MS = 15000;

// INCASSO = SOLO kitchen_payments, SERATA = finestra 06:00 -> 06:00 su kitchen_orders.created_at.
//
// Prima questa summary arrivava da `kitchen_payments_daily_summary`, che raggruppa per
// `date_trunc('day', kp.created_at)` (timezone del DB, di fatto UTC). Poi si era passati a
// `kitchen_orders.service_day`, che pero' scatta a mezzanotte e taglia a meta' la serata reale
// (finding live 2026-09-18). Ora la finestra e' quella della serata (vedi kitchenServiceRules):
// filtra sul `created_at` dell'ORDINE, quindi un pagamento incassato dopo mezzanotte su un ordine
// della sera prima resta contato nella serata giusta. Storico e Cassa usano la stessa finestra e
// la stessa funzione di aggregazione: non possono divergere.
//
// Le righe sono aggregate qui e non da una view: nessuna migration, nessun dato toccato, e le
// righe sono gia' leggibili dallo staff con la policy esistente `staff_select_venue_payments`.

const EMPTY_SUMMARY = { incasso: 0, rimborsato: 0, netto: 0, inSospeso: 0, falliti: 0, incassiRiusciti: 0 };
const EMPTY_BY_METHOD = { byMethod: {}, sumup: { succeeded: 0, pending: 0, failed: 0 } };
// K6 "Da riconciliare": finestra di lettura dei log e di visibilita' delle chiuse.
const EMPTY_RECONCILIATION = { open: [], closed: [], hiddenOpen: 0, resolutionsUnavailable: false };
const RECONCILIATION_LOOKBACK_DAYS = 30;
const RECONCILIATION_CLOSED_DAYS = 7;

/**
 * Vero se `nightParam` risolve alla serata live/corrente (adesso). Pura, nessun side-effect —
 * estratta cosi' da essere testabile senza renderizzare l'hook React (stesso motivo per cui
 * useKitchenOrders.js esporta mergeFetchedOrders/supabaseUpdateOrder a parte). Governa il poll
 * 15s: mai su una notte storica selezionata (decisione Eros, Gate 1 2026-09-21).
 */
export function isLiveServiceNight(nightParam, now = new Date()) {
  if (!nightParam) return true;
  return serviceNightWindowFor(nightParam).night === serviceNightWindow(now).night;
}

/**
 * Poll visibility-aware (P3a). Pura rispetto a React (testabile con un `doc` finto): con la tab
 * nascosta l'intervallo e' fermo (zero query); al ritorno visibile fa UN solo refresh immediato e
 * riparte il poll. Non fa mai un refresh in fase di setup (il fetch su mount/cambio notte e'
 * dell'effect dedicato) cosi' visibility + cambio notte non producono un doppio refresh.
 * `isLive` e' rivalutata a ogni tick/ritorno visibile (rollover 06:00 con nightParam null).
 * Ritorna la funzione di cleanup.
 */
export function startVisibilityAwarePoll(refresh, isLive, { doc = document, intervalMs = POLL_MS } = {}) {
  let intervalId = null;
  const stop = () => {
    if (intervalId !== null) { clearInterval(intervalId); intervalId = null; }
  };
  const start = () => {
    if (intervalId !== null) return;
    intervalId = setInterval(() => { if (isLive()) refresh(); }, intervalMs);
  };
  const onVisibility = () => {
    if (doc.hidden) { stop(); return; }
    stop();
    if (isLive()) refresh();
    start();
  };
  if (!doc.hidden) start();
  doc.addEventListener('visibilitychange', onVisibility);
  return () => { stop(); doc.removeEventListener('visibilitychange', onVisibility); };
}

/**
 * Kitchen Payment Hub V1 — staff read-only data layer.
 * Reads kitchen_payments (scoped alla serata via kitchen_orders.created_at),
 * kitchen_payments_provider_drift_candidates e kitchen_payments recenti direttamente
 * (staff_select_venue_payments RLS) — no writes here.
 *
 * `night` (opzionale, 'YYYY-MM-DD' o assente/null = serata corrente) parametrizza la finestra
 * interrogata — selettore Kitchen Analytics V1, Gate 1 approvato da Eros 2026-09-21. Il poll a
 * 15s resta attivo SOLO quando la notte richiesta e' quella live/corrente: su una notte storica i
 * dati sono immutabili, pollare sarebbe query sprecate — vedi
 * ai-ops/reports/kitchen-analytics-service-night-selector-audit-20260921.md PAYMENTS_SUPPORT.
 */
export function useKitchenPayments({ night: nightParam = null, includeRecent = true } = {}) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [serviceNight, setServiceNight] = useState(() => serviceNightWindowFor(nightParam).night);
  const [todaySummary, setTodaySummary] = useState(EMPTY_SUMMARY);
  const [paymentsByMethod, setPaymentsByMethod] = useState(EMPTY_BY_METHOD);
  const [anomalies, setAnomalies] = useState([]);
  const [recentPayments, setRecentPayments] = useState([]);
  const [reconciliation, setReconciliation] = useState(EMPTY_RECONCILIATION);
  const [isManager, setIsManager] = useState(false);

  const refresh = async () => {
    // Risolta e pubblicata SUBITO, prima di qualunque chiamata di rete: StoricoView usa
    // `serviceNight` per filtrare `orders` (dati locali, non da kitchen_payments) sulla notte
    // selezionata — deve riflettere la navigazione anche se la query pagamenti fallisce/e' senza
    // sessione, altrimenti lo storico resterebbe "agganciato" alla notte del primo mount.
    const night = serviceNightWindowFor(nightParam);
    setServiceNight(night.night);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) {
        setError('Sessione staff non trovata — ricarica la pagina.');
        setLoading(false);
        return;
      }

      // `includeRecent:false` (P3b, KitchenSoloService): solo Q1 summary + Q2 drift. Niente "ultimi
      // 30" (Q3) ne' lookup order_code/nickname (Q4): quel consumer legge solo summary,
      // paymentsByMethod e il conteggio anomalie. Default true = PaymentsView invariata.
      const sinceIso = new Date(Date.now() - RECONCILIATION_LOOKBACK_DAYS * 86400000).toISOString();
      const [summaryRes, driftRes, recentRes, reconLogsRes, resolutionsRes, roleRes] = await Promise.all([
        // !inner + filtro sulla colonna embedded: solo i pagamenti degli ordini APERTI dentro la
        // serata. Nessun filtro sul created_at del pagamento e nessun filtro su service_day.
        supabase
          .from('kitchen_payments')
          .select('id, order_id, direction, status, method, amount, kitchen_orders!inner(created_at, status)')
          .eq('venue_id', VENUE_ID)
          .gte('kitchen_orders.created_at', night.startIso)
          .lt('kitchen_orders.created_at', night.endIso)
          // S5: i tentativi di ordini in corsia online non conclusa (POP/PA) non sono incasso né
          // anomalia per lo staff: l'ordine non è mai arrivato alla cassa.
          .not('kitchen_orders.status', 'in', '(pending_online_payment,payment_abandoned)'),
        supabase
          .from('kitchen_payments_provider_drift_candidates')
          .select('*')
          .eq('venue_id', VENUE_ID),
        includeRecent
          ? supabase
            .from('kitchen_payments')
            .select('id, order_id, provider, method, direction, status, amount, failure_reason, created_at, kitchen_orders!inner(status)')
            .eq('venue_id', VENUE_ID)
            .not('kitchen_orders.status', 'in', '(pending_online_payment,payment_abandoned)')
            .order('created_at', { ascending: false })
            .limit(RECENT_LIMIT)
          : Promise.resolve({ data: [], error: null }),
        // K6: segnalazioni da riconciliare, indipendenti dalla serata selezionata.
        includeRecent
          ? supabase
            .from('kitchen_action_log')
            .select('id, order_id, action, created_at, metadata')
            .eq('venue_id', VENUE_ID)
            .in('action', RECONCILIATION_ACTIONS)
            .eq('metadata->>needs_manual_reconciliation', 'true')
            .gte('created_at', sinceIso)
            .order('created_at', { ascending: false })
            .limit(200)
          : Promise.resolve({ data: [], error: null }),
        // Tabella solo proposta: se manca, lista vuota + flag (mai far fallire il refresh).
        includeRecent
          ? Promise.resolve(
            supabase
              .from('kitchen_reconciliation_resolutions')
              .select('id, venue_id, source_log_id, order_id, outcome, note, refund_ref_tail, resolved_by, resolved_by_label, created_at')
              .eq('venue_id', VENUE_ID)
              .limit(500)
          ).catch((e) => ({ data: null, error: e ?? new Error('resolutions_failed') }))
          : Promise.resolve({ data: [], error: null }),
        // Solo per mostrare/nascondere il pulsante: il controllo vero e' nella RPC.
        includeRecent
          ? Promise.resolve(
            supabase
              .from('kitchen_staff_members')
              .select('role')
              .eq('user_id', session.user?.id ?? '')
              .eq('venue_id', VENUE_ID)
              .maybeSingle()
          ).catch((e) => ({ data: null, error: e ?? new Error('role_failed') }))
          : Promise.resolve({ data: null, error: null }),
      ]);

      if (summaryRes.error) throw summaryRes.error;
      if (driftRes.error) throw driftRes.error;
      if (recentRes.error) throw recentRes.error;
      if (reconLogsRes.error) throw reconLogsRes.error;

      const drift = driftRes.data ?? [];
      const recent = recentRes.data ?? [];

      const reconLogs = reconLogsRes.data ?? [];
      const resolutionsUnavailable = Boolean(resolutionsRes.error);
      const resolutions = resolutionsUnavailable ? [] : (resolutionsRes.data ?? []);

      const orderIds = includeRecent
        ? [...new Set([...drift, ...recent, ...reconLogs].map((r) => r.order_id).filter(Boolean))]
        : [];
      // `orderInfoById` porta anche `nickname` (Kitchen Analytics V1 — Cassa/Payment Hub filtri +
      // colonna cliente, 2026-09-22): stessa query read-only gia' esistente, solo una colonna in
      // piu' nella select, nessuna nuova RLS/migration (colonna gia' letta con lo stesso ruolo
      // staff da StoricoView.jsx).
      let orderInfoById = {};
      if (orderIds.length > 0) {
        const { data: orders, error: ordersError } = await supabase
          .from('kitchen_orders')
          .select('id, order_code, nickname')
          .in('id', orderIds);
        if (ordersError) throw ordersError;
        orderInfoById = Object.fromEntries((orders ?? []).map((o) => [o.id, o]));
      }

      // K6: pagamenti degli ordini coinvolti (per rimborso automatico e importo del charge).
      if (includeRecent) {
        const reconOrderIds = [...new Set(reconLogs.map((l) => l.order_id).filter(Boolean))];
        let reconPayments = [];
        if (reconOrderIds.length > 0) {
          const { data: pays, error: paysError } = await supabase
            .from('kitchen_payments')
            .select('id, order_id, direction, status, amount')
            .in('order_id', reconOrderIds);
          if (paysError) throw paysError;
          reconPayments = pays ?? [];
        }
        const built = buildReconciliationItems({ logs: reconLogs, resolutions, payments: reconPayments, orderInfoById });
        const closedSince = Date.now() - RECONCILIATION_CLOSED_DAYS * 86400000;
        const closed = built.closed.filter((i) => {
          const t = Date.parse(i.closedBy?.at ?? i.createdAt);
          return Number.isNaN(t) || t >= closedSince;
        });
        setReconciliation({ open: built.open, closed, hiddenOpen: built.hiddenOpen, resolutionsUnavailable });
        setIsManager(!roleRes.error && roleRes.data?.role === 'manager');
      }

      setTodaySummary(summarizeServiceNightPayments(summaryRes.data));
      setPaymentsByMethod(summarizePaymentsByMethod(summaryRes.data));
      setAnomalies(drift.map((a) => ({ ...a, order_code: orderInfoById[a.order_id]?.order_code ?? null })));
      setRecentPayments(recent.map((p) => ({
        ...p,
        order_code: orderInfoById[p.order_id]?.order_code ?? null,
        nickname: orderInfoById[p.order_id]?.nickname ?? null,
      })));
      setError(null);
    } catch (err) {
      console.warn('[Walbox] useKitchenPayments refresh failed', err);
      setError('Impossibile aggiornare i dati pagamenti — riprova.');
    } finally {
      setLoading(false);
    }
  };

  // K6: chiusura di una segnalazione (solo manager, controllo vero nella RPC server-side).
  const closeReconciliation = async (logId, { outcome, note, refundRefTail } = {}) => {
    const v = validateResolution({ outcome, note });
    if (!v.ok) return { ok: false, error: v.error };
    try {
      const { error: rpcError } = await supabase.rpc('kitchen_reconciliation_resolve', {
        p_source_log_id: logId,
        p_outcome: v.outcome,
        p_note: v.note,
        p_refund_ref_tail: refundRefTail ? String(refundRefTail).trim() || null : null,
      });
      if (rpcError) return { ok: false, error: resolveErrorMessage(rpcError.message) };
      await refresh();
      return { ok: true };
    } catch (err) {
      console.warn('[Walbox] closeReconciliation failed', err);
      return { ok: false, error: 'Chiusura non riuscita — riprova.' };
    }
  };

  useEffect(() => {
    // Fetch on mount e ad ogni cambio di notte richiesta (selettore Storico/Cassa).
    // eslint-disable-next-line react-hooks/set-state-in-effect
    refresh();
  }, [nightParam, includeRecent]);

  useEffect(() => {
    // Poll SOLO sulla serata live/corrente e SOLO a tab visibile (P3a): vedi startVisibilityAwarePoll.
    if (!isLiveServiceNight(nightParam)) return undefined;
    return startVisibilityAwarePoll(refresh, () => isLiveServiceNight(nightParam));
  }, [nightParam, includeRecent]);

  return { loading, error, refresh, serviceNight, todaySummary, paymentsByMethod, anomalies, recentPayments, reconciliation, isManager, closeReconciliation };
}
