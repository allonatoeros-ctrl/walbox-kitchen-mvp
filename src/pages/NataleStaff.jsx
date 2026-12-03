import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import './NataleOrder.css';
import './NataleStaff.css';
import { supabase } from '../lib/supabaseClient';
import { getStaffSession, onAuthStateChange, isKitchenStaff } from '../lib/supabaseAuth';
import { formatCents, getDemoStockRows } from '../lib/kitchenNatale';
import { refundOrder } from '../hooks/useKitchenOrders';
import {
  FILTERS,
  NATALE_STAFF_VENUE_ID as VENUE,
  buildStaffOrders,
  buildStaffStockList,
  computeCounters,
  filterOrders,
  formatPhoneDisplay,
  getDemoStaffRows,
  mapStaffError,
  refundConfirmText,
  sortStaffOrders,
  telLink,
  whatsappLink,
} from '../lib/kitchenNataleStaff';

// Pagina staff del pacco di Natale (F4): /kitchen/natale/staff.
// Auth: stesso guard di KitchenSoloService (sessione staff + is_staff_for_venue), fail-closed verso /kitchen/login.

// Solo sviluppo: in build di produzione e' `false` e i rami demo vengono eliminati dal bundle.
const DEV_DEMO = import.meta.env.DEV;
const POLL_MS = 30000;

function navigate(path) {
  window.history.pushState({}, '', path);
  window.dispatchEvent(new PopStateEvent('popstate'));
}

function isDemoActive() {
  if (!DEV_DEMO) return false;
  try {
    return new URLSearchParams(window.location.search).get('demo') === '1';
  } catch {
    return false;
  }
}

function formatWhen(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('it-IT', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
}

function OrderCard({ order, busy, onToggle, askingRefund, refundBusy, refundLocked, onAskRefund, onCancelRefund, onConfirmRefund }) {
  const done = !!order.pickedUpAt;
  const refunded = !!order.refunded;
  const tel = telLink(order.phone);
  const wa = whatsappLink(order.phone);
  return (
    <li className={`nstaff-card${refunded ? ' is-refunded' : done ? ' is-done' : ''}`}>
      <div className="nstaff-card-head">
        <h3 className="nstaff-name">{order.name}</h3>
        <span className={`nstaff-pill ${refunded ? 'refunded' : done ? 'done' : 'todo'}`}>
          {refunded ? 'Rimborsato' : done ? `Ritirato · ${formatWhen(order.pickedUpAt)}` : 'Da ritirare'}
        </span>
      </div>
      <div className="nstaff-phone">
        {order.phone ? (
          <>
            <span className="nstaff-phone-num">{formatPhoneDisplay(order.phone)}</span>
            <a className="nstaff-link" href={tel}>Chiama</a>
            <a className="nstaff-link" href={wa} target="_blank" rel="noopener noreferrer">WhatsApp</a>
          </>
        ) : (
          <span className="nstaff-phone-num">Telefono: —</span>
        )}
      </div>
      {order.giftNote ? (
        <p className="nstaff-gift" data-testid="nstaff-gift">
          <b>Biglietto:</b> {order.giftNote}
        </p>
      ) : null}
      {order.items.length > 0 ? (
        <ul className="nstaff-items">
          {order.items.map((i, idx) => (
            <li key={`${i.name}-${idx}`}><b>{i.quantity} ×</b> {i.name}</li>
          ))}
        </ul>
      ) : (
        <p className="nstaff-empty-items">Nessuna riga nell&apos;ordine</p>
      )}
      <div className="nstaff-card-foot">
        <div className="nstaff-meta">
          <strong className="nstaff-total">{formatCents(order.totalCents)}</strong>
          <span>Ordinato {formatWhen(order.createdAt)}</span>
        </div>
        {!refunded && (
          <div className="nstaff-card-btns">
            <button
              type="button"
              className={`nstaff-btn ${done ? 'ghost' : 'primary'}`}
              disabled={busy || refundBusy}
              onClick={() => onToggle(order, !done)}
            >
              {busy ? 'Un attimo…' : done ? 'Annulla ritirato' : 'Segna ritirato'}
            </button>
            {!askingRefund && (
              <button
                type="button"
                className="nstaff-btn danger"
                disabled={busy || refundLocked}
                onClick={() => onAskRefund(order.id)}
              >
                Rimborsa
              </button>
            )}
          </div>
        )}
      </div>
      {!refunded && askingRefund && (
        <div className="nstaff-confirm" role="alertdialog" aria-label={`Conferma rimborso di ${order.name}`}>
          <p>{refundBusy ? 'Rimborso in corso…' : refundConfirmText(order)}</p>
          <div className="nstaff-confirm-btns">
            <button type="button" className="nstaff-btn danger" disabled={refundBusy} onClick={() => onConfirmRefund(order)}>
              {refundBusy ? 'Rimborso in corso…' : 'Sì, rimborsa'}
            </button>
            <button type="button" className="nstaff-btn ghost" disabled={refundBusy} onClick={onCancelRefund}>
              No
            </button>
          </div>
        </div>
      )}
    </li>
  );
}

export default function NataleStaff() {
  const [demo] = useState(isDemoActive);
  const [authChecked, setAuthChecked] = useState(
    () => demo || import.meta.env.VITE_E2E_BYPASS_STAFF_AUTH === 'true'
  );
  const [orders, setOrders] = useState(() => {
    if (DEV_DEMO && demo) {
      const { orders: o, pickups: p } = getDemoStaffRows();
      return buildStaffOrders(o, p);
    }
    return [];
  });
  // Pezzi rimasti dei panettoni: null = non letti (RPC fallita), mai un blocco della pagina.
  const [stockRows, setStockRows] = useState(() => (DEV_DEMO && demo ? buildStaffStockList(getDemoStockRows()) : null));
  const [loaded, setLoaded] = useState(demo);
  const [loadError, setLoadError] = useState(null);
  const [isOpen, setIsOpen] = useState(demo ? false : null);
  const [confirmToggle, setConfirmToggle] = useState(false);
  const [toggling, setToggling] = useState(false);
  const [toggleError, setToggleError] = useState(null);
  const [busyId, setBusyId] = useState(null);
  const [actionError, setActionError] = useState(null);
  const [refundAskId, setRefundAskId] = useState(null);
  const [refundBusyId, setRefundBusyId] = useState(null);
  const [refundMsg, setRefundMsg] = useState(null);
  const [filter, setFilter] = useState('toPickup');
  const [query, setQuery] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  // Guard auth (stesso del Solo service): fail-closed verso il login.
  useEffect(() => {
    if (demo || import.meta.env.VITE_E2E_BYPASS_STAFF_AUTH === 'true') return undefined;
    let subscription;
    try {
      getStaffSession()
        .then(async (session) => {
          if (!session) { navigate('/kitchen/login'); return; }
          try {
            const ok = await isKitchenStaff(VENUE);
            if (!ok) { navigate('/kitchen/login'); return; }
            if (mounted.current) setAuthChecked(true);
          } catch {
            navigate('/kitchen/login');
          }
        })
        .catch(() => navigate('/kitchen/login'));
      subscription = onAuthStateChange((s) => {
        if (!s) navigate('/kitchen/login');
      }).data.subscription;
    } catch {
      navigate('/kitchen/login');
    }
    return () => subscription?.unsubscribe();
  }, [demo]);

  const load = useCallback(async () => {
    if (DEV_DEMO && demo) return;
    try {
      const [ordersRes, pickupsRes, stateRes] = await Promise.all([
        supabase
          .from('kitchen_orders')
          .select('*, kitchen_order_items(*)')
          .eq('venue_id', VENUE)
          .in('payment_status', ['paid', 'refunded'])
          .order('created_at', { ascending: true }),
        supabase.from('kitchen_natale_pickups').select('order_id, phone, gift_note, picked_up_at').eq('venue_id', VENUE),
        supabase.from('kitchen_service_state').select('is_open').eq('venue_id', VENUE).maybeSingle(),
      ]);
      if (ordersRes.error) throw ordersRes.error;
      if (pickupsRes.error) throw pickupsRes.error;
      // Pezzi rimasti: lettura a parte, se fallisce la lista ordini resta com'e'.
      let stockList = null;
      try {
        const stockRes = await supabase.rpc('kitchen_natale_stock_left');
        if (stockRes.error) console.warn('[Walbox] natale staff: pezzi rimasti non letti', stockRes.error);
        else stockList = buildStaffStockList(stockRes.data);
      } catch (e) {
        console.warn('[Walbox] natale staff: pezzi rimasti non letti', e);
      }
      if (!mounted.current) return;
      setStockRows(stockList);
      setOrders(buildStaffOrders(ordersRes.data, pickupsRes.data));
      // Errore o riga mancante sull'interruttore: stato "sconosciuto", mai un falso APERTI.
      setIsOpen(stateRes.error || !stateRes.data ? null : stateRes.data.is_open === true);
      setLoadError(null);
      setLoaded(true);
    } catch (err) {
      console.warn('[Walbox] natale staff load failed', err);
      if (mounted.current) setLoadError(mapStaffError(err));
    }
  }, [demo]);

  // Caricamento iniziale + poll + refresh su focus/visibilita' (solo dopo il guard auth).
  useEffect(() => {
    if (!authChecked || (DEV_DEMO && demo)) return undefined;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
    const onFocus = () => load();
    const onVis = () => { if (document.visibilityState === 'visible') load(); };
    const interval = setInterval(load, POLL_MS);
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVis);
    return () => {
      clearInterval(interval);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [authChecked, demo, load]);

  // Realtime su kitchen_orders di walrus-natale (gia' in publication: nessuna migration). Il "ritirato"
  // vive in kitchen_natale_pickups (non in publication): lo coprono poll, focus e dopo-azione.
  useEffect(() => {
    if (!authChecked || (DEV_DEMO && demo)) return undefined;
    const channel = supabase
      .channel('realtime:kitchen_orders_natale')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'kitchen_orders', filter: `venue_id=eq.${VENUE}` },
        () => { load(); }
      )
      .subscribe((status, err) => {
        if (err) console.warn('[Walbox] natale realtime error:', err);
        void status;
      });
    return () => { supabase.removeChannel(channel); };
  }, [authChecked, demo, load]);

  const handleRefresh = async () => {
    setRefreshing(true);
    await load();
    if (mounted.current) setRefreshing(false);
  };

  const handleToggleOrder = async (order, pickedUp) => {
    setActionError(null);
    setBusyId(order.id);
    try {
      if (DEV_DEMO && demo) {
        setOrders((prev) =>
          prev.map((o) => (o.id === order.id ? { ...o, pickedUpAt: pickedUp ? new Date().toISOString() : null } : o))
        );
        return;
      }
      const { error } = await supabase.rpc('kitchen_natale_set_picked_up', {
        p_order_id: order.id,
        p_picked_up: pickedUp,
      });
      if (error) throw error;
      await load();
    } catch (err) {
      console.warn('[Walbox] kitchen_natale_set_picked_up failed', err);
      if (mounted.current) setActionError(mapStaffError(err));
    } finally {
      if (mounted.current) setBusyId(null);
    }
  };

  const handleRefund = async (order) => {
    if (refundBusyId) return;
    setActionError(null);
    setRefundMsg(null);
    setRefundBusyId(order.id);
    try {
      if (DEV_DEMO && demo) {
        setOrders((prev) => prev.map((o) => (o.id === order.id ? { ...o, refunded: true } : o)));
        setRefundMsg('Rimborso completato');
        setRefundAskId(null);
        return;
      }
      const res = await refundOrder(order.id, 'natale_staff_refund');
      if (!res?.ok) {
        if (mounted.current) setActionError(res?.message || 'Rimborso non riuscito. Riprova.');
        // Errore non ripetibile da qui (es. transazione originale non trovata): chiudi la conferma.
        if (mounted.current && res?.canRetry === false) setRefundAskId(null);
      } else if (res.readyToCancel && !res.syncMismatch) {
        if (mounted.current) setRefundMsg(res.message || 'Rimborso completato');
        if (mounted.current) setRefundAskId(null);
      } else if (mounted.current) {
        // Rimborso registrato ma stato non allineato: avviso, la lista si ricarica comunque.
        setActionError(res.message || 'Rimborso registrato, ma lo stato non risulta aggiornato. Controlla.');
        setRefundAskId(null);
      }
      await load();
    } catch (err) {
      console.warn('[Walbox] natale refund failed', err);
      if (mounted.current) setActionError('Rimborso non riuscito. Controlla la connessione e riprova.');
    } finally {
      if (mounted.current) setRefundBusyId(null);
    }
  };

  const handleConfirmToggle = async () => {
    const next = !isOpen;
    setToggling(true);
    setToggleError(null);
    try {
      if (DEV_DEMO && demo) {
        setIsOpen(next);
        setConfirmToggle(false);
        return;
      }
      // .select() per accorgersi di un update a 0 righe (RLS o riga mancante): niente falso successo.
      const { data, error } = await supabase
        .from('kitchen_service_state')
        .update({ is_open: next })
        .eq('venue_id', VENUE)
        .select('is_open');
      if (error) throw error;
      if (!data || data.length !== 1) throw new Error('not_staff_for_venue');
      setIsOpen(data[0].is_open === true);
      setConfirmToggle(false);
    } catch (err) {
      console.warn('[Walbox] kitchen_service_state update failed', err);
      if (mounted.current) setToggleError(mapStaffError(err));
    } finally {
      if (mounted.current) setToggling(false);
    }
  };

  const counters = useMemo(() => computeCounters(orders), [orders]);
  const visible = useMemo(
    () => sortStaffOrders(filterOrders(orders, filter, query)),
    [orders, filter, query]
  );

  if (!authChecked) return null;

  const stateKnown = isOpen === true || isOpen === false;

  return (
    <div className="natale-page nstaff-page">
      <div className="natale-garland" aria-hidden="true" />
      <header className="nstaff-head">
        <span className="natale-kicker">NATALE WALRUS · STAFF{DEV_DEMO && demo ? ' · DEMO' : ''}</span>
        <h1 className="nstaff-title">Pacchi di Natale</h1>
      </header>

      <section className={`nstaff-switch ${isOpen === true ? 'open' : isOpen === false ? 'closed' : 'unknown'}`}>
        <div>
          <span className="nstaff-switch-label">Ordini online</span>
          <strong className="nstaff-switch-state">
            {isOpen === true ? 'APERTI' : isOpen === false ? 'CHIUSI' : 'STATO NON DISPONIBILE'}
          </strong>
        </div>
        {!confirmToggle && (
          <button
            type="button"
            className="nstaff-btn primary"
            disabled={!stateKnown || toggling}
            onClick={() => { setToggleError(null); setConfirmToggle(true); }}
          >
            {isOpen ? 'Chiudi ordini' : 'Apri ordini'}
          </button>
        )}
        {confirmToggle && (
          <div className="nstaff-confirm" role="alertdialog" aria-label="Conferma cambio stato ordini">
            <p>{isOpen ? 'Chiudere gli ordini online? I clienti non potranno più ordinare.' : 'Aprire gli ordini online? I clienti potranno ordinare e pagare.'}</p>
            <div className="nstaff-confirm-btns">
              <button type="button" className="nstaff-btn primary" disabled={toggling} onClick={handleConfirmToggle}>
                {toggling ? 'Un attimo…' : isOpen ? 'Sì, chiudi' : 'Sì, apri'}
              </button>
              <button type="button" className="nstaff-btn ghost" disabled={toggling} onClick={() => setConfirmToggle(false)}>
                Annulla
              </button>
            </div>
          </div>
        )}
        {toggleError && <p className="nstaff-error" role="alert">{toggleError}</p>}
      </section>

      <section className="nstaff-stock" aria-label="Pezzi rimasti" data-testid="nstaff-stock">
        <span className="nstaff-stock-title">Pezzi rimasti · panettoni</span>
        {stockRows === null ? (
          <p className="nstaff-note">Pezzi rimasti non disponibili al momento.</p>
        ) : stockRows.length === 0 ? (
          <p className="nstaff-note">Nessun conteggio impostato.</p>
        ) : (
          <ul className="nstaff-stock-list">
            {stockRows.map((r) => (
              <li key={r.itemId} className={r.left < 1 ? 'is-out' : r.left <= 3 ? 'is-last' : ''}>
                <span>{r.label}</span>
                <strong>{r.left < 1 ? 'Esaurito' : `${r.left} di ${r.total}`}</strong>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="nstaff-counters" aria-label="Riepilogo">
        <div><strong>{counters.paid}</strong><span>Pagati</span></div>
        <div><strong>{counters.toPickup}</strong><span>Da ritirare</span></div>
        <div><strong>{counters.pickedUp}</strong><span>Ritirati</span></div>
        <div><strong>{formatCents(counters.revenueCents)}</strong><span>Incasso</span></div>
        {counters.refunded > 0 && <div><strong>{counters.refunded}</strong><span>Rimborsati</span></div>}
      </section>

      <section className="nstaff-tools">
        <div className="nstaff-filters" role="tablist" aria-label="Filtro ordini">
          {FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              role="tab"
              aria-selected={filter === f.id}
              className={`nstaff-filter${filter === f.id ? ' active' : ''}`}
              onClick={() => setFilter(f.id)}
            >
              {f.label}
            </button>
          ))}
        </div>
        <div className="nstaff-search-row">
          <input
            className="nstaff-search"
            type="search"
            inputMode="search"
            placeholder="Cerca nome o telefono"
            aria-label="Cerca per nome o telefono"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <button type="button" className="nstaff-btn ghost" disabled={refreshing} onClick={handleRefresh}>
            {refreshing ? '…' : 'Aggiorna'}
          </button>
        </div>
      </section>

      {loadError && <p className="nstaff-error" role="alert">{loadError} <button type="button" className="nstaff-inline" onClick={handleRefresh}>Riprova</button></p>}
      {actionError && <p className="nstaff-error" role="alert">{actionError}</p>}
      {refundMsg && <p className="nstaff-ok" role="status">{refundMsg}</p>}

      {!loaded && !loadError && <p className="nstaff-note">Carico gli ordini…</p>}
      {loaded && visible.length === 0 && (
        <p className="nstaff-note">
          {orders.length === 0 ? 'Ancora nessun ordine pagato.' : 'Nessun ordine per questo filtro o ricerca.'}
        </p>
      )}
      {visible.length > 0 && (
        <ul className="nstaff-list">
          {visible.map((o) => (
            <OrderCard
              key={o.id}
              order={o}
              busy={busyId === o.id}
              onToggle={handleToggleOrder}
              askingRefund={refundAskId === o.id}
              refundBusy={refundBusyId === o.id}
              refundLocked={!!refundBusyId}
              onAskRefund={(id) => { setRefundMsg(null); setActionError(null); setRefundAskId(id); }}
              onCancelRefund={() => setRefundAskId(null)}
              onConfirmRefund={handleRefund}
            />
          ))}
        </ul>
      )}
    </div>
  );
}
