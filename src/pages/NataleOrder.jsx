import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import './NataleOrder.css';
import { supabase } from '../lib/supabaseClient';
import { mapSupabaseOrder, rememberOwnedOrderId, getOwnedOrderIds } from '../hooks/useKitchenOrders';
import { startSumupCheckout, useOrderPaymentFlow, useResumePendingSumup } from '../hooks/useOrderPaymentFlow';
import { shouldLeaveAfterCheck, clearAbandonedAttempt } from '../lib/sumupReturnRetry';
import { getOnlineWindow, STATUS_PA, STATUS_POP } from '../lib/kitchenOnlineLane';
import {
  getDemoAvailabilityRows,
  getDemoCatalogRows,
  getDemoStockRows,
  COVER_PHOTO,
  GIFT_NOTE_MAX,
  IMG_BASE,
  NATALE_VENUE_ID,
  NAME_MAX,
  PACKS_SCENE,
  addPackToCart,
  buildCatalog,
  buildIndex,
  buildOrderItems,
  buildPacks,
  buildStockMap,
  canAddOne,
  clampCartToStock,
  packStockBlock,
  piecesLeft,
  stockLabel,
  stockStatus,
  cartCount,
  cartLines,
  cartTotalCents,
  catalogItems,
  groupSectionItems,
  cleanGiftNoteInput,
  clearStoredCart,
  formatCents,
  formatEuro,
  giftNoteLength,
  giftNoteToSend,
  loadStoredCart,
  mapNataleError,
  normalizePhone,
  readStoredPhone,
  saveStoredCart,
  shouldIgnorePackTap,
  suggestCart,
  validateName,
} from '../lib/kitchenNatale';

// Pagina cliente "I pacchi del tricheco" (negozio di Natale del Walrus Pub). Una sola rotta: /kitchen/natale
// gestisce sia il catalogo/pagamento sia il ritorno da SumUp (?orderId=...&sumup=return). Si paga solo online.
// Vestito e pezzi di vendita: bozza "n_vigilia". Logica vera (catalogo dal DB, RPC, SumUp): invariata.

const ROUTE = '/kitchen/natale';
// Solo sviluppo: in build di produzione e' `false` e tutti i rami demo vengono eliminati dal bundle.
const DEV_DEMO = import.meta.env.DEV;

function readQuery() {
  const p = new URLSearchParams(window.location.search);
  return {
    orderId: p.get('orderId'),
    sumup: p.get('sumup'),
    // Modalita' demo: SOLO sviluppo (import.meta.env.DEV e' false in build di produzione, il ramo sparisce).
    demo: DEV_DEMO && p.get('demo') === '1',
    demoState: DEV_DEMO ? p.get('state') : null,
  };
}

function safeSession() {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

const noopStorage = {
  getItem: () => null,
  setItem: () => {},
  removeItem: () => {},
};
const store = () => safeSession() ?? noopStorage;

/* ───────────── viste di stato ───────────── */

function Shell({ children }) {
  return (
    <div className="nv-page nv-compact" data-testid="natale-page">
      <header className="nv-mini-head">
        <span>The Walrus Pub · La Vigilia</span>
        <span>Natale 2026</span>
      </header>
      <main className="nv-state-wrap">{children}</main>
    </div>
  );
}

function StatePoster({ icon, title, children, actions, testId }) {
  return (
    <section className="nv-state" data-testid={testId}>
      <div className="nv-state-icon" aria-hidden="true">{icon}</div>
      <h1 className="nv-state-title">{title}</h1>
      <div className="nv-state-text">{children}</div>
      {actions ? <div className="nv-state-actions">{actions}</div> : null}
    </section>
  );
}

function ClosedView() {
  return (
    <StatePoster icon="🔒" title="Ordini del pacco di Natale chiusi" testId="natale-closed">
      <p>Passa al Walrus: il tricheco ti racconta tutto di persona.</p>
    </StatePoster>
  );
}

function VerifyingView({ text = 'Stiamo verificando il pagamento…' }) {
  return (
    <StatePoster icon={<span className="nv-spinner" />} title="Un attimo" testId="natale-verifying">
      <p>{text}</p>
    </StatePoster>
  );
}

// Informativa del pacco (GDPR art. 13), completata in F3 il 2026-12-02. Dati del titolare copiati da
// KitchenPrivacy.jsx. Durate verificate sulle migration: telefono e biglietto 20261129120000, nome 20261030140000.
// Testo da far rivedere a un consulente privacy.
const PRIVACY_EMAIL = 'thewalrus.melegnano@gmail.com';

function PrivacyPanel({ onClose }) {
  const closeRef = useRef(null);
  useEffect(() => {
    closeRef.current?.focus();
  }, []);
  return (
    <div className="nv-privbk" onClick={onClose} data-testid="natale-privacy-backdrop">
      <div className="nv-privdlg" role="dialog" aria-modal="true" aria-labelledby="nv-priv-t" onClick={(e) => e.stopPropagation()} data-testid="natale-privacy">
        <div className="nv-privhead">
          <h2 id="nv-priv-t">Informativa privacy</h2>
          <button type="button" ref={closeRef} className="nv-privx" onClick={onClose} aria-label="Chiudi l'informativa" data-testid="natale-privacy-close">Chiudi</button>
        </div>
        <div className="nv-privbody">
          <p><b>Chi tratta i tuoi dati.</b> Il titolare del trattamento è il locale: Ci.Na. S.n.c. di Nanni Marco &amp; C., P.IVA 07521420963, Via Monte Grappa 5/7, 20077 Melegnano (MI), email <a href={`mailto:${PRIVACY_EMAIL}`}>{PRIVACY_EMAIL}</a>.</p>
          <p><b>Quali dati.</b> Nome, numero di telefono, biglietto regalo (se lo scrivi), contenuto del tuo ordine ed esito del pagamento.</p>
          <p><b>Perché e su quale base.</b> Per preparare il pacco, farti pagare e scriverti su WhatsApp per il ritiro: servono per il servizio che chiedi (esecuzione del contratto). Ordine e importi li conserviamo anche per gli obblighi fiscali e contabili (obbligo di legge).</p>
          <p><b>Pagamento.</b> Lo gestisce SumUp. Il locale non vede i dati della tua carta, riceve solo l'esito del pagamento.</p>
          <p><b>Chi li vede.</b> Il nome, il biglietto regalo e il telefono arrivano anche allo staff che prepara i pacchi, con un messaggio Telegram interno, solo per scriverti su WhatsApp per il ritiro.</p>
          <p><b>Quanto li teniamo.</b> Nome, telefono e biglietto regalo vengono cancellati in automatico dopo 30 giorni dall'ordine. Contenuto dell'ordine e importi restano per il tempo previsto dalla legge sugli obblighi fiscali (10 anni).</p>
          <p><b>Cookie e memoria del browser.</b> Nessun cookie di tracciamento, nessuna pubblicità, nessuna profilazione. Il telefono ricorda solo il pacco mentre lo componi, il codice del tuo ordine e una sessione anonima tecnica (senza email né password) che collega l'ordine al tuo telefono.</p>
          <p><b>Fornitori.</b> Per far funzionare il servizio ci appoggiamo a Supabase (database), Vercel (hosting del sito), SumUp (pagamenti) e Telegram (avviso interno allo staff), che trattano i dati per nostro conto. Alcuni possono trattarli anche fuori dall'Unione Europea (per esempio negli Stati Uniti): in quel caso il trasferimento avviene con le garanzie previste dal GDPR (decisione di adeguatezza o clausole contrattuali standard). Non vendiamo i tuoi dati.</p>
          <p><b>I tuoi diritti.</b> Puoi chiedere di accedere ai tuoi dati, correggerli, cancellarli, limitarne l'uso, opporti al trattamento e riceverli in un formato leggibile (portabilità). Scrivi a <a href={`mailto:${PRIVACY_EMAIL}`}>{PRIVACY_EMAIL}</a> indicando il codice ordine e il nome usato. Puoi anche fare reclamo al Garante per la protezione dei dati personali: <a href="https://www.garanteprivacy.it" target="_blank" rel="noopener noreferrer">garanteprivacy.it</a>.</p>
        </div>
      </div>
    </div>
  );
}

function ConfirmedView({ code, phone, gift = false }) {
  return (
    <StatePoster icon="🎁" title="Pacco ordinato!" testId="natale-confirmed">
      {code ? <p className="nv-code">Codice ordine <strong>{code}</strong></p> : null}
      <p>
        Ti scriviamo su WhatsApp{phone ? <> al <strong>{phone}</strong></> : null} per il ritiro al Walrus.
        {/* DEFAULT: testo da confermare da Eros */}
        {gift ? ' Pacco regalo: niente prezzi e niente scontrino nel pacco.' : ' Lo scontrino lo trovi nel pacco.'}
      </p>
    </StatePoster>
  );
}

function FailedView({ title, children, primary, secondary, tertiary, testId = 'natale-failed' }) {
  return (
    <StatePoster
      icon="⚠️"
      title={title}
      testId={testId}
      actions={(
        <>
          {primary ? (
            <button type="button" className="nv-btn nv-btn-primary" onClick={primary.onClick}>{primary.label}</button>
          ) : null}
          {secondary ? (
            <button type="button" className="nv-btn nv-btn-ghost" onClick={secondary.onClick}>{secondary.label}</button>
          ) : null}
          {tertiary ? (
            <button
              type="button"
              className="nv-btn nv-btn-ghost"
              data-testid={tertiary.testId}
              disabled={tertiary.disabled}
              onClick={tertiary.onClick}
              style={{ fontSize: '0.85em', opacity: 0.8 }}
            >
              {tertiary.label}
            </button>
          ) : null}
        </>
      )}
    >
      {children}
    </StatePoster>
  );
}

const redoPack = () => window.location.assign(ROUTE);
// Uscita volontaria dalla verifica: replace, cosi' il tasto indietro non riporta alla schermata di verifica.
const leaveToPack = () => window.location.replace(ROUTE);
const LEAVE_FALLBACK_MS = 15000;

/* ───────────── ritorno da SumUp ───────────── */

function ReturnPanel({ order, orderId }) {
  const flow = useOrderPaymentFlow(order, order.id === orderId);
  const { sumup, isAbandoned, isPendingOnline, onlinePhase, runReconciliation, handlePaySumup } = flow;
  const confirmed = sumup.state === 'confirmed' || order.paymentStatus === 'paid';
  const phone = useMemo(() => readStoredPhone(store()), []);
  // Dopo il ritorno da SumUp sappiamo del regalo solo se c'era un biglietto scritto (limite noto).
  const gift = useMemo(() => loadStoredCart(store(), []).giftNote.length > 0, []);

  useEffect(() => {
    if (confirmed) clearStoredCart(store());
  }, [confirmed]);

  // "Non ho pagato, torna al pacco": una verifica, poi si esce solo se NON risulta pagato.
  const [leaving, setLeaving] = useState(false);
  const leaveDoneRef = useRef(false);
  const sawVerifyingRef = useRef(false);
  const stateRef = useRef(sumup.state);
  useEffect(() => {
    stateRef.current = confirmed ? 'confirmed' : sumup.state;
  });
  const leaveNow = useCallback(() => {
    if (leaveDoneRef.current || !shouldLeaveAfterCheck(stateRef.current)) return;
    leaveDoneRef.current = true;
    let sess = null;
    try { sess = window.sessionStorage; } catch { /* storage non disponibile */ }
    try {
      clearAbandonedAttempt({ local: window.localStorage, session: sess || { removeItem() {} }, orderId });
    } catch { /* best-effort */ }
    leaveToPack();
  }, [orderId]);
  const handleLeave = () => {
    if (leaving) return;
    setLeaving(true);
    runReconciliation();
  };
  // Esito della verifica: da 'verifying' a un altro stato. Se confermato non si esce.
  useEffect(() => {
    if (!leaving) return;
    if (sumup.state === 'verifying') return;
    // Stato non-verifying subito dopo il tocco = verifica gia' in corso altrove: ci pensa il fallback.
    if (sawVerifyingRef.current) leaveNow();
  }, [leaving, sumup.state, leaveNow]);
  useEffect(() => {
    if (leaving && sumup.state === 'verifying') sawVerifyingRef.current = true;
  }, [leaving, sumup.state]);
  // Rete lenta o verifica gia' in volo: dopo un tetto si esce comunque, se non pagato.
  useEffect(() => {
    if (!leaving) return undefined;
    const t = setTimeout(leaveNow, LEAVE_FALLBACK_MS);
    return () => clearTimeout(t);
  }, [leaving, leaveNow]);

  if (confirmed) return <ConfirmedView code={order.orderCode} phone={phone} gift={gift} />;
  if (['verifying', 'loading', 'redirecting'].includes(sumup.state)) {
    return <VerifyingView text={sumup.state === 'verifying' ? 'Stiamo verificando il pagamento…' : 'Ti porto su SumUp…'} />;
  }

  const closed = isAbandoned
    || order.status === 'cancelled'
    || (isPendingOnline && onlinePhase !== 'active');
  if (closed) {
    return (
      <FailedView
        title="Tempo scaduto"
        testId="natale-expired"
        primary={{ label: 'Rifai il pacco', onClick: redoPack }}
      >
        <p>Il pagamento non è stato completato in tempo. Il tuo pacco è ancora lì: rifallo in un attimo.</p>
      </FailedView>
    );
  }

  if (sumup.state === 'pending' || sumup.state === 'unknown') {
    return (
      <FailedView
        title="Pagamento in verifica"
        testId="natale-pending"
        primary={{ label: 'Verifica di nuovo', onClick: runReconciliation }}
        secondary={{ label: 'Riprova a pagare', onClick: handlePaySumup }}
        tertiary={{ label: 'Non ho pagato, torna al pacco', onClick: handleLeave, disabled: leaving, testId: 'natale-leave' }}
      >
        <p>Non vediamo ancora la conferma da SumUp. Se hai già pagato, aspetta qualche secondo e verifica di nuovo.</p>
      </FailedView>
    );
  }

  return (
    <FailedView
      title="Pagamento non riuscito"
      testId="natale-error"
      primary={{ label: 'Riprova a pagare', onClick: handlePaySumup }}
      secondary={{ label: 'Rifai il pacco', onClick: redoPack }}
    >
      <p>Nessun addebito confermato. Puoi riprovare.</p>
    </FailedView>
  );
}

function ReturnScreen({ orderId }) {
  const [load, setLoad] = useState({ state: 'loading', order: null });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        // Solo la sessione esistente: una anonima nuova non sarebbe la proprietaria dell'ordine.
        const { data: { session } } = await supabase.auth.getSession();
        if (!session) {
          if (!cancelled) setLoad({ state: 'notfound', order: null });
          return;
        }
        const { data, error } = await supabase
          .from('kitchen_orders')
          .select('*, kitchen_order_items(*)')
          .eq('id', orderId)
          .maybeSingle();
        if (error) throw error;
        if (cancelled) return;
        if (!data || data.venue_id !== NATALE_VENUE_ID) {
          setLoad({ state: 'notfound', order: null });
          return;
        }
        setLoad({ state: 'ready', order: mapSupabaseOrder(data) });
      } catch (err) {
        console.warn('[Walbox] natale: lettura ordine fallita', err);
        if (!cancelled) setLoad({ state: 'error', order: null });
      }
    })();
    return () => { cancelled = true; };
  }, [orderId, attempt]);

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [load.state]);

  return (
    <Shell compact>
      {load.state === 'loading' ? <VerifyingView text="Stiamo controllando il tuo ordine…" /> : null}
      {load.state === 'ready' ? <ReturnPanel order={load.order} orderId={orderId} /> : null}
      {load.state === 'notfound' ? (
        <FailedView
          title="Ordine non trovato"
          testId="natale-notfound"
          primary={{ label: 'Torna al catalogo', onClick: redoPack }}
        >
          <p>Non troviamo questo ordine su questo dispositivo. Se hai pagato, ti scriviamo noi su WhatsApp.</p>
        </FailedView>
      ) : null}
      {load.state === 'error' ? (
        <FailedView
          title="Non riusciamo a caricare l'ordine"
          testId="natale-load-error"
          primary={{ label: 'Riprova', onClick: () => { setLoad({ state: 'loading', order: null }); setAttempt((n) => n + 1); } }}
        >
          <p>Controlla la connessione e riprova.</p>
        </FailedView>
      ) : null}
    </Shell>
  );
}

/* ───────────── negozio: copertina, pacchi, capitoli, carrello ───────────── */

const SNOW = [
  ['4%', 3, 11, -2, 18], ['11%', 4, 14, -9, -14], ['19%', 3, 10, -5, 22], ['27%', 5, 15, -1, -18], ['35%', 3, 12, -7, 16],
  ['43%', 4, 13, -11, -20], ['51%', 3, 10, -3, 12], ['59%', 5, 16, -6, -12], ['66%', 3, 11, -10, 24], ['74%', 4, 13, -4, -16],
  ['81%', 3, 10, -8, 14], ['88%', 4, 15, 0, -22], ['94%', 3, 12, -12, 10], ['15%', 3, 17, -14, -8],
];
const BULB_COLORS = ['#e7b64a', '#d9483c', '#f5e6c0', '#6fa56a'];
const BULB_DURS = [3.2, 4.3, 5.4, 3.75, 4.85];
const BULB_X = [35, 70, 105, 140, 175];
const BULB_Y = [38, 50, 54, 50, 38];

// Festone di lucine (come nella bozza): 10 archi da 210 px, 5 lampadine ciascuno.
const GARLAND_BULBS = Array.from({ length: 50 }, (_, i) => {
  const x = Math.floor(i / 5) * 210 + BULB_X[i % 5];
  const y = BULB_Y[i % 5];
  return { i, x, y, color: BULB_COLORS[i % 4], dur: BULB_DURS[i % 5], delay: -((i * 0.83) % 4.7) };
});
const GARLAND_PATH = Array.from({ length: 10 }, (_, k) => `M${k * 210} 4 Q${k * 210 + 105} 76 ${k * 210 + 210} 4`).join(' ');

const Garland = (
  <svg className="nv-garland" viewBox="0 0 2100 78" preserveAspectRatio="xMidYMin slice" aria-hidden="true" focusable="false">
    <path d={GARLAND_PATH} fill="none" stroke="#1d0a0c" strokeWidth="2" />
    {GARLAND_BULBS.map((b) => (
      <g key={b.i} className="nv-b" style={{ animationDelay: `${b.delay.toFixed(2)}s`, animationDuration: `${b.dur}s` }}>
        <circle className="nv-gl" cx={b.x} cy={b.y} r="15" fill={b.color} />
        <rect x={b.x - 2} y={b.y - 12} width="4" height="5" fill="#2a1512" />
        <path d={`M${b.x} ${b.y - 7} c-5 0 -6 5 -6 9 c0 4 3 7 6 7 s6 -3 6 -7 c0 -4 -1 -9 -6 -9z`} fill={b.color} />
      </g>
    ))}
  </svg>
);

const Snowfall = (
  <div className="nv-snowfall" aria-hidden="true">
    {SNOW.map(([x, sz, d, l, dx]) => (
      <i key={`${x}-${d}`} style={{ '--x': x, '--s': `${sz}px`, '--d': `${d}s`, '--l': `${l}s`, '--dx': `${dx}px` }} />
    ))}
  </div>
);

const BowSymbol = (
  <svg width="0" height="0" style={{ position: 'absolute' }} aria-hidden="true" focusable="false">
    <symbol id="nv-nodo" viewBox="0 0 80 46">
      <g fill="none" stroke="#7a4e22" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
        <path d="M40 22C28 4 6 4 8 18C10 31 30 29 40 22" /><path d="M40 22C52 4 74 4 72 18C70 31 50 29 40 22" />
        <path d="M40 22C37 32 31 38 25 43" /><path d="M40 22C43 32 49 38 55 43" />
      </g>
      <circle cx="40" cy="22" r="5" fill="#8a5a2b" stroke="#5e3a17" strokeWidth="1.5" />
    </symbol>
  </svg>
);

const PACK_WORDS = ['', 'Un pacco già fatto', 'Due pacchi già fatti', 'Tre pacchi già fatti', 'Quattro pacchi già fatti'];
const plural = (n) => `${n} ${n === 1 ? 'pezzo' : 'pezzi'}`;
const priceNum = (n) => Number(n).toFixed(2).replace('.', ',');
const pad2 = (n) => (n < 10 ? `0${n}` : String(n));

function useMedia(query) {
  const [match, setMatch] = useState(() => {
    try { return window.matchMedia(query).matches; } catch { return false; }
  });
  useEffect(() => {
    let mq;
    try { mq = window.matchMedia(query); } catch { return undefined; }
    const on = () => setMatch(mq.matches);
    on();
    if (mq.addEventListener) mq.addEventListener('change', on);
    else mq.addListener(on);
    return () => {
      if (mq.removeEventListener) mq.removeEventListener('change', on);
      else mq.removeListener(on);
    };
  }, [query]);
  return match;
}

const smoothBehavior = () => {
  try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'; } catch { return 'auto'; }
};

// Foto prodotto: piccola (480) sul telefono, originale (900) solo dove serve. Senza foto (o foto che non si carica)
// = segnaposto con l'iniziale, mai un'immagine rotta.
function Photo({ item, sizes, eager = false, bare = false }) {
  const [failed, setFailed] = useState(false);
  const showPhoto = item.photo && !failed;
  const empty = <span className="nv-ph-empty" aria-hidden="true">{item.title.trim().charAt(0).toUpperCase()}</span>;
  if (!showPhoto) return bare ? empty : <span className="nv-ph">{empty}</span>;
  const img = (
    <img
      src={item.photoSmall || item.photo}
      srcSet={item.photoSmall ? `${item.photoSmall} 480w, ${item.photo} 900w` : undefined}
      sizes={sizes}
      alt=""
      width={480}
      height={640}
      loading={eager ? undefined : 'lazy'}
      decoding="async"
      onError={() => setFailed(true)}
    />
  );
  return bare ? img : <span className="nv-ph">{img}</span>;
}

function Stepper({ qty, label, onMinus, onPlus, plusDisabled = false }) {
  return (
    <div className="nv-stp" role="group" aria-label={`Quantità ${label}`}>
      <button type="button" className="nv-minus" data-act="dec" onClick={onMinus} aria-label={`Togli uno: ${label}`}>−</button>
      <span className="nv-q" data-testid="natale-qty" aria-live="polite">{qty}</span>
      <button type="button" className="nv-plus" data-act="inc" onClick={onPlus} disabled={plusDisabled} aria-label={plusDisabled ? `Non ce ne sono altri: ${label}` : `Aggiungi uno: ${label}`}>+</button>
    </div>
  );
}

function ProductCard({ item, index, qty, onChange }) {
  return (
    <article className="nv-prod" id={`nv-p-${item.id}`} data-testid={`natale-item-${item.id}`}>
      <div className="nv-plate"><Photo item={item} sizes="(min-width:1100px) 140px, 128px" /></div>
      <div className="nv-cap">
        <div className="nv-fig">N° {pad2(index)}</div>
        <h3>{item.title}</h3>
        {item.sub ? <p className="nv-sub">{item.sub}</p> : null}
        {item.choice ? <span className="nv-pill">Scelta del tricheco</span> : null}
        <span className="nv-price"><i>€</i>{priceNum(item.price)}</span>
        <span className="nv-ctl" data-ctl={item.id}>
          {qty < 1 ? (
            <button type="button" className="nv-add" data-act="add" onClick={() => onChange(item.id, 1)} aria-label={`Aggiungi ${item.title} al pacco`}>Aggiungi</button>
          ) : (
            <Stepper qty={qty} label={item.title} onMinus={() => onChange(item.id, -1)} onPlus={() => onChange(item.id, 1)} />
          )}
        </span>
      </div>
    </article>
  );
}

function PackCard({ pack, index, total, onTake, block = null }) {
  const priceLabel = formatCents(pack.totalCents);
  return (
    <article className={`nv-pack${pack.hot ? ' nv-hot' : ''}`} id={`nv-pk-${pack.id}`} aria-labelledby={`nv-pkh-${pack.id}`} data-testid={`natale-pack-${pack.id}`}>
      <svg className="nv-bow" aria-hidden="true" focusable="false"><use href="#nv-nodo" /></svg>
      <div className="nv-pk-top">
        <span>Pagina {index} di {total}</span>
        {pack.choice ? <span className="nv-pill">Scelta del tricheco</span> : (pack.badge ? <span className="nv-pill">{pack.badge}</span> : null)}
      </div>
      <h3 id={`nv-pkh-${pack.id}`}>{pack.name}</h3>
      <p className="nv-pk-tag">{pack.tagline}</p>
      <div className="nv-fan" aria-hidden="true">
        {pack.lines.map((l, i) => <Photo key={`${l.id}-${i}`} item={l} sizes="96px" bare />)}
      </div>
      <ul className="nv-pk-list">
        {pack.lines.map((l, i) => (
          <li key={`${l.id}-${i}`}><span>{l.title}</span><span className="nv-d" /><span className="nv-pp">{formatEuro(l.price)}</span></li>
        ))}
      </ul>
      <div className="nv-pk-foot">
        <div className="nv-pk-price">{priceLabel}<small>{pack.lines.length} pezzi · scatola inclusa</small></div>
        {block ? (
          <button type="button" className="nv-take nv-take-off" disabled aria-label={`${pack.name} non disponibile: ${block.label}`} data-testid={`natale-take-${pack.id}`}>
            {block.label}
          </button>
        ) : (
          <button type="button" className="nv-take" onClick={() => onTake(pack)} aria-label={`Prendi il ${pack.name}, ${priceLabel}`} data-testid={`natale-take-${pack.id}`}>
            Prendi questo pacco
          </button>
        )}
      </div>
    </article>
  );
}

function IndexList({ entries, cur, onGo }) {
  return (
    <>
      <li className={cur === 'inizio' ? 'nv-cur' : ''}>
        <button type="button" className="nv-row-b" onClick={() => onGo('inizio')} aria-current={cur === 'inizio' ? 'location' : undefined}>
          <span className="nv-r">↑</span><span className="nv-t">In cima<small>La copertina</small></span>
        </button>
      </li>
      {entries.map((e) => (
        <li key={e.id} className={cur === e.id ? 'nv-cur' : ''}>
          <button type="button" className="nv-row-b" onClick={() => onGo(e.id)} aria-current={cur === e.id ? 'location' : undefined}>
            <span className="nv-r">{e.roman}</span>
            <span className="nv-t">{e.label}<small>{e.sub}</small></span>
            {e.inCart ? <span className="nv-bd">{e.inCart} nel pacco</span> : null}
          </button>
        </li>
      ))}
    </>
  );
}

// Corpo e piede del carrello: stessi sul foglio (telefono) e nella colonna destra (desktop).
// Scheda "un gusto, due formati" (panettoni): il selettore sceglie il prodotto su cui agisce lo stepper.
// Selezione iniziale = formato gia' nel carrello (se ce ne sono due, il piu' grande ha la precedenza solo se
// il piccolo non c'e'); un tocco dell'utente vince. Sui due bottoni compare la quantita' gia' nel pacco.
function FlavorCard({ card, index, cart, stock, onChange }) {
  const [picked, setPicked] = useState(null);
  const sizes = card.items;
  const leftOf = (i) => piecesLeft(stock, i.id);
  const isOut = (i) => stockStatus(leftOf(i)) === 'out';
  const allOut = sizes.every(isOut);
  const inCartFirst = sizes.find((i) => (cart[i.id] ?? 0) > 0);
  const pickedItem = sizes.find((i) => i.id === picked && !isOut(i));
  const item = pickedItem ?? inCartFirst ?? sizes.find((i) => !isOut(i)) ?? sizes[0];
  const qty = cart[item.id] ?? 0;
  const label = `${card.title} ${item.size}`;
  const left = leftOf(item);
  const itemOut = isOut(item);
  const canMore = canAddOne(stock, cart, item.id);
  const lastLabel = stockLabel(left);
  return (
    <article className={`nv-prod nv-flavor${allOut ? ' nv-soldout' : ''}`} id={`nv-p-${card.key}`} data-testid={`natale-flavor-${card.group}`}>
      <div className="nv-plate"><Photo item={item} sizes="(min-width:1100px) 140px, 128px" /></div>
      <div className="nv-cap">
        <div className="nv-fig">N° {pad2(index)}</div>
        <h3>{card.title}</h3>
        {card.sub ? <p className="nv-sub">{card.sub}</p> : null}
        {card.choice && !allOut ? <span className="nv-pill">Scelta del tricheco</span> : null}
        {allOut ? <span className="nv-pill nv-pill-out" data-testid={`natale-soldout-${card.group}`}>Esaurito</span> : null}
        {sizes.length > 1 ? (
          <div className="nv-sizes" role="radiogroup" aria-label={`Formato: ${card.title}`}>
            {sizes.map((s) => {
              const on = s.id === item.id;
              const q = cart[s.id] ?? 0;
              const sl = leftOf(s);
              const out = stockStatus(sl) === 'out';
              const tag = stockLabel(sl);
              return (
                <button
                  key={s.id}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  disabled={out}
                  className={`nv-size${on ? ' nv-on' : ''}${out ? ' nv-size-out' : ''}`}
                  data-testid={`natale-size-${s.id}`}
                  onClick={() => setPicked(s.id)}
                  aria-label={out ? `${s.size}, esaurito` : `${s.size}, ${formatEuro(s.price)}${tag ? `, ${tag.toLowerCase()}` : ''}${q > 0 ? `, ${q} nel pacco` : ''}`}
                >
                  <b>{s.size}</b>
                  <span>{out ? 'Esaurito' : formatEuro(s.price)}</span>
                  {!out && tag ? <em className="nv-sz-left">{tag}</em> : null}
                  {q > 0 ? <i className="nv-sz-q" aria-hidden="true">× {q}</i> : null}
                </button>
              );
            })}
          </div>
        ) : (
          // Un solo formato (D5: Sacher, Caramello salato, Cioccolato e pere solo da 500 g): niente scelta.
          <p className="nv-onesize" data-testid={`natale-onesize-${card.group}`}>
            <b>{item.size}</b>
            <span>{itemOut ? 'Esaurito' : formatEuro(item.price)}</span>
            {!itemOut && lastLabel ? <em className="nv-sz-left">{lastLabel}</em> : null}
          </p>
        )}
        <span className="nv-ctl" data-ctl={item.id}>
          {itemOut ? (
            <button type="button" className="nv-add nv-add-off" disabled data-testid={`natale-out-${item.id}`} aria-label={`${label}: esaurito`}>Esaurito</button>
          ) : qty < 1 ? (
            <button type="button" className="nv-add" data-act="add" onClick={() => onChange(item.id, 1)} aria-label={`Aggiungi ${label} al pacco`}>Aggiungi</button>
          ) : (
            <Stepper qty={qty} label={label} onMinus={() => onChange(item.id, -1)} onPlus={() => onChange(item.id, 1)} plusDisabled={!canMore} />
          )}
        </span>
        {!itemOut && qty > 0 && !canMore ? <p className="nv-limit">Hai preso {qty === 1 ? 'l’ultimo pezzo' : `gli ultimi ${qty} pezzi`}.</p> : null}
      </div>
    </article>
  );
}

function CartBody({ lines, count, totalCents, suggestions, banner, flashId, variant, stock, cart, onChange, onDismiss, onBack }) {
  if (count < 1) return <p className="nv-empty">Il pacco è vuoto. Il tricheco aspetta.</p>;
  return (
    <>
      {banner ? <p className="nv-banner"><b>{banner}</b> è nel pacco. Togli o aggiungi quello che vuoi, è tuo.</p> : null}
      {lines.map(({ item, qty, lineCents }) => (
        <div key={item.id} className={`nv-line${flashId === item.id ? ' nv-new' : ''}`}>
          <span className="nv-ph"><Photo item={item} sizes="56px" bare /></span>
          <div><div className="nv-nm">{item.title}</div><div className="nv-pr">{formatCents(lineCents)}</div></div>
          <Stepper qty={qty} label={item.title} onMinus={() => onChange(item.id, -1)} onPlus={() => onChange(item.id, 1)} plusDisabled={!canAddOne(stock, cart, item.id)} />
        </div>
      ))}
      {suggestions.length > 0 ? (
        <section className="nv-sugg" aria-label="Ci sta bene anche">
          <h3>Ci sta bene anche…</h3>
          {suggestions.map((p) => (
            <div key={p.id} className="nv-sg">
              <span className="nv-ph"><Photo item={p} sizes="48px" bare /></span>
              <div className="nv-n">{p.title}<small>{formatEuro(p.price)}</small></div>
              <button type="button" className="nv-add" onClick={() => onChange(p.id, 1)} aria-label={`Aggiungi ${p.title} al pacco, ${formatEuro(p.price)}`}>+ Aggiungi</button>
              <button type="button" className="nv-no" onClick={() => onDismiss(p.id)} aria-label={`Non mi serve: ${p.title}`}>×</button>
            </div>
          ))}
        </section>
      ) : null}
      <div className="nv-row"><span>{plural(count)}</span><span>{formatCents(totalCents)}</span></div>
      <div className="nv-row nv-free"><span>Scatola Walrus</span><b>inclusa</b></div>
      {variant === 'sheet' ? <CartTotal totalCents={totalCents} variant={variant} /> : null}
      {variant === 'sheet' ? <button type="button" className="nv-back" onClick={onBack}>← Aggiungi altro dal catalogo</button> : null}
    </>
  );
}

function CartTotal({ totalCents, variant }) {
  return (
    <div className="nv-row nv-total"><span>Totale</span><b data-testid={variant === 'sheet' ? 'natale-sheet-total' : 'natale-cart-total'}>{formatCents(totalCents)}</b></div>
  );
}

function CartFoot({ count, totalCents, variant, onNext, onToPacks }) {
  if (count < 1) return <button type="button" className="nv-cta nv-alt" onClick={onToPacks}>Guarda i pacchi pronti</button>;
  return (
    <>
      {variant === 'aside' ? <CartTotal totalCents={totalCents} variant={variant} /> : null}
      <p className="nv-note">Nessun costo in più: scatola inclusa.</p>
      <button type="button" className="nv-cta" onClick={onNext} data-testid={variant === 'sheet' ? 'natale-sheet-next' : 'natale-cart-next'}>
        Avanti: i tuoi dati · {formatCents(totalCents)}
      </button>
    </>
  );
}

// Pezzi rimasti dei panettoni. Mai lancia: se la RPC fallisce ritorna {} = nessun limite in vetrina
// (il server protegge comunque con `sold_out`).
async function fetchStock(demo) {
  if (DEV_DEMO && demo) return buildStockMap(getDemoStockRows());
  try {
    const { data, error } = await supabase.rpc('kitchen_natale_stock_left');
    if (error) {
      console.warn('[Walbox] natale: pezzi rimasti non letti', error);
      return null;
    }
    return buildStockMap(data);
  } catch (err) {
    console.warn('[Walbox] natale: pezzi rimasti non letti', err);
    return null;
  }
}

function OrderFlow({ demo }) {
  const [load, setLoad] = useState({ state: 'loading', sections: [] });
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [cart, setCart] = useState({});
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [giftOn, setGiftOn] = useState(false);
  const [giftNote, setGiftNote] = useState('');
  const [errors, setErrors] = useState({});
  const [privacyOpen, setPrivacyOpen] = useState(false);
  const [submit, setSubmit] = useState({ state: 'idle', message: '' });
  const [demoDone, setDemoDone] = useState(false);
  const [closedByRpc, setClosedByRpc] = useState(false);
  // Pezzi rimasti dei panettoni ({} = nessun limite: RPC non ancora letta o fallita).
  const [stock, setStock] = useState({});
  // null | 'pacco' | 'dati' | 'idx'
  const [overlay, setOverlay] = useState(null);
  const [cur, setCur] = useState('inizio');
  const [dismissed, setDismissed] = useState({});
  const [lastPack, setLastPack] = useState('');
  const [flashId, setFlashId] = useState('');
  const [toastMsg, setToastMsg] = useState('');

  const payInFlight = useRef(false);
  const requestRef = useRef({ fp: null, id: null });
  const restoredRef = useRef(false);
  const lastTakeRef = useRef(null);
  const histRef = useRef({ pushed: false, ignore: 0 });
  const overlayRef = useRef(null);
  const savedY = useRef(0);
  const toastTimer = useRef(0);
  const flashTimer = useRef(0);
  const sheetRef = useRef(null);
  const idxRef = useRef(null);
  const sheetScrollRef = useRef(null);
  const barRef = useRef(null);
  const cartpRef = useRef(null);
  const pendingFocus = useRef(null);

  const isDesktop = useMedia('(min-width: 1100px)');
  const desktopRef = useRef(isDesktop);
  // Il passo dati senza prodotti non esiste: si mostra il pacco (vuoto).
  const shownOverlay = overlay === 'dati' && cartCount(cart) < 1 ? 'pacco' : overlay;
  useEffect(() => {
    desktopRef.current = isDesktop;
    overlayRef.current = shownOverlay;
  });

  // Carica catalogo + interruttore ordini (lettura pubblica, nessuna sessione necessaria).
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        let open;
        let sections;
        if (DEV_DEMO && demo) {
          open = true;
          sections = buildCatalog(getDemoCatalogRows(), getDemoAvailabilityRows());
        } else {
          const [stateRes, itemsRes, availRes] = await Promise.all([
            supabase.from('kitchen_service_state').select('is_open').eq('venue_id', NATALE_VENUE_ID).maybeSingle(),
            supabase.from('kitchen_menu_items').select('item_id, name, price').eq('venue_id', NATALE_VENUE_ID),
            supabase.from('kitchen_menu_availability').select('item_id, available').eq('venue_id', NATALE_VENUE_ID),
          ]);
          if (stateRes.error) throw stateRes.error;
          if (itemsRes.error) throw itemsRes.error;
          if (availRes.error) console.warn('[Walbox] natale: disponibilità non lette', availRes.error);
          // Nessuna riga = chiuso (stato sicuro).
          open = stateRes.data?.is_open === true;
          sections = buildCatalog(itemsRes.data, availRes.error ? [] : availRes.data);
        }
        const stockMap = await fetchStock(demo);
        if (cancelled) return;
        // Lettura fallita: si tiene l'ultimo dato buono (all'inizio {} = nessun limite).
        if (stockMap) setStock(stockMap);
        if (!restoredRef.current) {
          restoredRef.current = true;
          const saved = loadStoredCart(store(), new Set(catalogItems(sections).map((i) => i.id)));
          setCart(saved.cart);
          setName(saved.name);
          setPhone(saved.phone);
          setGiftNote(saved.giftNote);
          setGiftOn(saved.giftNote.length > 0);
        }
        setLoad({ state: open ? 'ready' : 'closed', sections });
      } catch (err) {
        console.warn('[Walbox] natale: caricamento catalogo fallito', err);
        if (!cancelled) setLoad({ state: 'error', sections: [] });
      }
    })();
    return () => { cancelled = true; };
  }, [demo, loadAttempt]);

  // Tornando con "indietro" da SumUp (bfcache) la pagina riparte sbloccata.
  useEffect(() => {
    const onShow = (e) => {
      if (e.persisted) {
        payInFlight.current = false;
        setSubmit({ state: 'idle', message: '' });
      }
    };
    window.addEventListener('pageshow', onShow);
    return () => window.removeEventListener('pageshow', onShow);
  }, []);

  const refreshStock = useCallback(async () => {
    const m = await fetchStock(demo);
    if (m) setStock(m);
  }, [demo]);

  // Tornando sulla pagina (scheda di nuovo visibile) i pezzi rimasti si rileggono.
  useEffect(() => {
    const onVis = () => { if (document.visibilityState === 'visible') refreshStock(); };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, [refreshStock]);

  const items = useMemo(() => catalogItems(load.sections), [load.sections]);
  const packs = useMemo(() => buildPacks(items), [items]);
  const count = cartCount(cart);
  const totalCents = cartTotalCents(cart, items);
  const lines = useMemo(() => cartLines(cart, items), [cart, items]);
  const suggestions = useMemo(
    () => suggestCart(cart, items, dismissed).filter((p) => canAddOne(stock, cart, p.id)),
    [cart, items, dismissed, stock],
  );
  const indexEntries = useMemo(() => buildIndex(load.sections, cart, packs.length), [load.sections, cart, packs.length]);
  const showCatalog = load.state === 'ready' && !closedByRpc && !demoDone;
  // N° progressivo di vetrina: stesso ordine in cui i prodotti compaiono nei capitoli.
  // Una scheda per prodotto, o per gusto quando ci sono piu' formati (panettoni): numerazione per scheda.
  const { cardsBySection, numbers } = useMemo(() => {
    const cards = new Map();
    const nums = new Map();
    let n = 0;
    for (const sec of load.sections) {
      const list = groupSectionItems(sec.items);
      cards.set(sec.id, list);
      for (const c of list) nums.set(c.key, ++n);
    }
    return { cardsBySection: cards, numbers: nums };
  }, [load.sections]);

  const pulse = (ref) => {
    const el = ref.current;
    if (!el) return;
    el.classList.remove('nv-bump');
    void el.offsetWidth;
    el.classList.add('nv-bump');
  };
  const toast = useCallback((msg) => {
    setToastMsg(msg);
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToastMsg(''), 1800);
    pulse(barRef);
    pulse(cartpRef);
  }, []);
  // Se i pezzi rimasti scendono sotto quelli nel pacco (altri clienti hanno comprato), il pacco si adegua.
  useEffect(() => {
    const clamped = clampCartToStock(cart, stock);
    if (clamped === cart) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setCart(clamped);
    toast('Un panettone è finito: abbiamo aggiornato il pacco');
  }, [cart, stock, toast]);

  useEffect(() => () => { window.clearTimeout(toastTimer.current); window.clearTimeout(flashTimer.current); }, []);

  const changeQty = useCallback((id, delta) => {
    // Non si supera quanto resta in magazzino (conta anche quello gia nel pacco).
    if (delta > 0 && !canAddOne(stock, cart, id)) return;
    setCart((prev) => {
      const next = { ...prev };
      const q = (next[id] ?? 0) + delta;
      if (q < 1) delete next[id];
      else next[id] = q;
      return next;
    });
    setSubmit((s) => (s.state === 'error' || s.state === 'expired' ? { state: 'idle', message: '' } : s));
    if (delta > 0) {
      setFlashId(id);
      window.clearTimeout(flashTimer.current);
      flashTimer.current = window.setTimeout(() => setFlashId(''), 1300);
      const it = items.find((i) => i.id === id);
      if (it && overlayRef.current === null) {
        const nextCart = { ...cart, [id]: (cart[id] ?? 0) + 1 };
        toast(`+1 ${it.title} · Totale ${formatCents(cartTotalCents(nextCart, items))}`);
      }
    }
    // Se il tocco era sul controllo del prodotto (Aggiungi <-> -/+ si sostituiscono), il fuoco lo segue.
    const owner = document.activeElement?.closest?.('[data-ctl]')?.getAttribute('data-ctl');
    pendingFocus.current = owner === id ? { id, want: delta > 0 ? 'inc' : (((cart[id] ?? 0) + delta) < 1 ? 'add' : 'dec') } : null;
  }, [cart, items, stock, toast]);

  // Dopo ogni render: se un pulsante e' stato sostituito (Aggiungi <-> -/+) il fuoco torna sul controllo giusto.
  useEffect(() => {
    const pf = pendingFocus.current;
    if (!pf) return;
    pendingFocus.current = null;
    const root = document.querySelector(`[data-ctl="${pf.id}"]`);
    const el = root && (root.querySelector(`[data-act="${pf.want}"]`) || root.querySelector('button'));
    if (el && document.activeElement !== el) el.focus({ preventScroll: true });
  });

  /* ── fogli (dialog nativi): con una voce di history, cosi' "indietro" chiude il foglio e non esce dalla pagina ── */

  const openOverlay = useCallback((kind) => {
    if (overlayRef.current === null) {
      savedY.current = window.scrollY;
      try {
        window.history.pushState({ natale: 'overlay' }, '', window.location.href);
        histRef.current.pushed = true;
      } catch {
        histRef.current.pushed = false;
      }
    }
    overlayRef.current = kind;
    setOverlay(kind);
  }, []);
  const closeOverlay = useCallback(() => {
    if (overlayRef.current === null) return;
    overlayRef.current = null;
    setOverlay(null);
    setLastPack('');
    if (histRef.current.pushed) {
      histRef.current.pushed = false;
      histRef.current.ignore += 1;
      window.history.back();
    }
  }, []);

  const takePack = useCallback((pack) => {
    const now = Date.now();
    // Doppio tap: lo stesso pacco ripreso entro 900 ms non raddoppia.
    if (shouldIgnorePackTap(lastTakeRef.current, pack.id, now)) return;
    if (packStockBlock(pack, stock, cart)) return; // panettone finito: il pulsante e gia spento
    lastTakeRef.current = { id: pack.id, at: now };
    const nextCart = addPackToCart(cart, pack);
    setCart(nextCart);
    setLastPack(pack.name);
    setSubmit((s) => (s.state === 'error' || s.state === 'expired' ? { state: 'idle', message: '' } : s));
    if (desktopRef.current) toast(`+ ${pack.name} · Totale ${formatCents(cartTotalCents(nextCart, items))}`);
    else openOverlay('pacco');
  }, [cart, items, stock, toast, openOverlay]);

  useEffect(() => {
    const onPop = () => {
      if (histRef.current.ignore > 0) {
        histRef.current.ignore -= 1;
        return;
      }
      const o = overlayRef.current;
      if (o === null) return;
      if (o === 'dati' && !desktopRef.current) {
        // Su telefono "indietro" dal passo dati torna al pacco (resta una voce di history).
        overlayRef.current = 'pacco';
        setOverlay('pacco');
        try { window.history.pushState({ natale: 'overlay' }, '', window.location.href); histRef.current.pushed = true; } catch { histRef.current.pushed = false; }
        return;
      }
      histRef.current.pushed = false;
      overlayRef.current = null;
      setOverlay(null);
      setLastPack('');
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  // Sincronizza i <dialog> con lo stato + blocco dello scroll della pagina sotto.
  useEffect(() => {
    const active = showCatalog ? shownOverlay : null;
    const want = active === 'pacco' || active === 'dati' ? sheetRef.current : active === 'idx' ? idxRef.current : null;
    for (const d of [sheetRef.current, idxRef.current]) {
      if (!d) continue;
      if (d === want) {
        if (!d.open) {
          try {
            d.showModal();
            // Il secondo tap di un doppio tap su "Prendi questo pacco" non deve cadere su un pulsante del foglio appena aperto.
            d.classList.add('nv-settling');
            window.setTimeout(() => d.classList.remove('nv-settling'), 400);
          } catch (err) { console.warn('[Walbox] natale: apertura foglio fallita', err); }
        }
      } else if (d.open) {
        d.close();
      }
    }
    document.body.style.overflow = want ? 'hidden' : '';
    if (want === sheetRef.current && sheetScrollRef.current) sheetScrollRef.current.scrollTop = 0;
    if (!want && savedY.current > 0) window.scrollTo({ top: savedY.current, behavior: 'instant' });
    return () => { document.body.style.overflow = ''; };
  }, [shownOverlay, showCatalog]);

  // Capitolo corrente (indice evidenziato + etichetta nella barra).
  useEffect(() => {
    if (!showCatalog) return undefined;
    const sect = indexEntries.map((e) => e.id);
    let ticking = false;
    const spy = () => {
      ticking = false;
      const line = window.innerHeight * 0.4;
      let c = 'inizio';
      for (const id of sect) {
        const el = document.getElementById(`nv-${id}`);
        if (el && el.getBoundingClientRect().top <= line) c = id;
      }
      setCur(c);
    };
    const onScroll = () => {
      if (!ticking && overlayRef.current === null) { ticking = true; window.requestAnimationFrame(spy); }
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    spy();
    return () => window.removeEventListener('scroll', onScroll);
  }, [showCatalog, indexEntries]);

  const goTo = (id) => {
    const wasOpen = overlayRef.current !== null;
    closeOverlay();
    window.setTimeout(() => {
      if (id === 'inizio') window.scrollTo({ top: 0, behavior: smoothBehavior() });
      else document.getElementById(`nv-${id}`)?.scrollIntoView({ behavior: smoothBehavior(), block: 'start' });
    }, wasOpen ? 60 : 0);
  };
  const toPacks = () => goTo(packs.length > 0 ? 'pacchi' : (load.sections[0]?.id ?? 'inizio'));

  // Cambio schermata finale (demo confermata): si riparte dall'alto.
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [demoDone]);

  const clearError = (key) => setErrors((prev) => (prev[key] ? { ...prev, [key]: undefined } : prev));

  const handlePay = async () => {
    if (payInFlight.current) return;
    const nameV = validateName(name);
    const phoneV = normalizePhone(phone);
    // DEFAULT: da confermare da Eros (regalo senza biglietto -> segnaposto per lo staff)
    const giftV = giftNoteToSend(giftOn, giftNote);
    const nextErrors = {};
    if (!nameV.ok) nextErrors.name = mapNataleError({ message: nameV.error }).message;
    if (!phoneV.ok) nextErrors.phone = mapNataleError({ message: phoneV.error }).message;
    if (!giftV.ok) nextErrors.gift = mapNataleError({ message: giftV.error }).message;
    setErrors(nextErrors);
    if (!nameV.ok || !phoneV.ok || !giftV.ok) {
      const firstId = !nameV.ok ? 'nv-f-nome' : !phoneV.ok ? 'nv-f-tel' : 'nv-f-big';
      window.setTimeout(() => document.getElementById(firstId)?.focus(), 0);
      return;
    }

    const orderItems = buildOrderItems(cart, items);
    if (orderItems.length === 0) return;

    payInFlight.current = true;
    setSubmit({ state: 'sending', message: '' });
    let leaving = false;
    let stage = 'create';
    try {
      if (DEV_DEMO && demo) {
        await new Promise((r) => setTimeout(r, 700));
        setDemoDone(true);
        return;
      }
      // Stesso tentativo = stesso client_request_id (retry idempotente); pacco/dati/biglietto cambiati = nuovo id.
      const fp = JSON.stringify([orderItems, nameV.value, phoneV.value, giftV.value]);
      if (requestRef.current.fp !== fp) requestRef.current = { fp, id: crypto.randomUUID() };

      let { data: { session } } = await supabase.auth.getSession();
      if (!session) {
        const { data, error } = await supabase.auth.signInAnonymously();
        if (error) throw error;
        session = data.session;
      }
      if (!session) throw new Error('customer_session_required');

      const { data: order, error } = await supabase.rpc('kitchen_natale_create_order', {
        p_name: nameV.value,
        p_phone: phone,
        p_items: orderItems,
        p_client_request_id: requestRef.current.id,
        // Solo se c'e': senza biglietto la chiamata resta quella di prima.
        ...(giftV.value ? { p_gift_note: giftV.value } : {}),
      });
      if (error) throw error;
      if (!order?.id) throw new Error('order_creation_invalid_response');
      rememberOwnedOrderId(order.id);

      const extra = { name: nameV.value, phone: phoneV.value, giftNote: giftV.value ?? '' };
      if (order.status === STATUS_PA || (order.status === STATUS_POP && getOnlineWindow(order.created_at).phase !== 'active')) {
        requestRef.current = { fp: null, id: null };
        setSubmit({ state: 'expired', message: 'Tempo scaduto, rifai il pacco.' });
        return;
      }
      if (order.status !== STATUS_POP) {
        // Retry idempotente su un ordine gia' avanzato (es. pagato): decide la schermata di ritorno.
        saveStoredCart(store(), cart, extra);
        leaving = true;
        window.location.href = `${ROUTE}?orderId=${encodeURIComponent(order.id)}&sumup=return`;
        return;
      }

      // Copia del pacco prima del redirect: se il pagamento fallisce lo ritroviamo al ritorno.
      saveStoredCart(store(), cart, extra);
      stage = 'checkout';
      const result = await startSumupCheckout(order.id, Number(order.total));
      if (result.kind === 'reloading') {
        leaving = true;
        return;
      }
      if (result.kind === 'pending') {
        setSubmit({ state: 'error', message: 'Pagamento non riuscito. Riprova.' });
        return;
      }
      leaving = true;
      setSubmit({ state: 'redirecting', message: '' });
      window.location.href = result.url;
    } catch (err) {
      console.warn('[Walbox] natale: ordine/pagamento fallito', err);
      const mapped = mapNataleError(err);
      if (mapped.code === 'kitchen_closed') {
        setClosedByRpc(true);
      } else if (mapped.code === 'sold_out' || mapped.code === 'item_not_orderable') {
        // Il server ha rifiutato: si rileggono i pezzi, la vetrina e il pacco si adeguano.
        requestRef.current = { fp: null, id: null };
        setSubmit({ state: 'error', message: mapped.message });
        refreshStock();
      } else if (stage === 'checkout') {
        setSubmit({ state: 'error', message: 'Pagamento non riuscito. Riprova.' });
      } else {
        setSubmit({ state: 'error', message: mapped.message });
      }
    } finally {
      if (!leaving) payInFlight.current = false;
      if (!leaving) setSubmit((s) => (s.state === 'sending' ? { state: 'idle', message: '' } : s));
    }
  };

  if (DEV_DEMO && demoDone) {
    return <Shell><ConfirmedView code="DEMO-042" phone={normalizePhone(phone).value} gift={giftOn} /></Shell>;
  }
  if (load.state === 'loading') {
    return <Shell><VerifyingView text="Carichiamo il catalogo…" /></Shell>;
  }
  if (load.state === 'error') {
    return (
      <Shell>
        <FailedView
          title="Catalogo non disponibile"
          testId="natale-catalog-error"
          primary={{ label: 'Riprova', onClick: () => { setLoad({ state: 'loading', sections: [] }); setLoadAttempt((n) => n + 1); } }}
        >
          <p>Controlla la connessione e riprova.</p>
        </FailedView>
      </Shell>
    );
  }
  if (load.state === 'closed' || closedByRpc) {
    return <Shell><ClosedView /></Shell>;
  }

  const busy = submit.state === 'sending' || submit.state === 'redirecting';
  const dismissSuggestion = (id) => setDismissed((d) => ({ ...d, [id]: true }));
  const goData = () => {
    if (overlayRef.current) {
      overlayRef.current = 'dati';
      setOverlay('dati');
    } else {
      openOverlay('dati');
    }
  };
  const cartProps = { lines, count, totalCents, suggestions, stock, cart, banner: lastPack, flashId, onChange: changeQty, onDismiss: dismissSuggestion, onBack: closeOverlay };

  const noPacks = packs.length === 0;
  const sheetOpen = shownOverlay === 'pacco' || shownOverlay === 'dati';
  const curLabel = cur === 'inizio' ? 'Inizio' : (indexEntries.find((e) => e.id === cur)?.short ?? 'Inizio');
  const giftPreview = giftOn ? (giftNote.trim() ? `«${giftNote.trim()}»` : 'biglietto ancora da scrivere') : null;

  return (
    <div className="nv-page" data-testid="natale-page">
      {BowSymbol}

      <header className="nv-cover" id="nv-inizio">
        {Garland}
        {Snowfall}
        <div className="nv-cover-in">
          <div className="nv-cover-top"><span>The Walrus Pub · La Vigilia</span><span>Natale 2026</span></div>
          <h1><span className="nv-l1">Christmas</span><span className="nv-l2">Walrus</span></h1>
          <p className="nv-tagline">Scegli un pacco o crea il tuo. <b>La scatola ce la mettiamo noi.</b></p>
          <div className="nv-go">
            {!noPacks ? <a className="nv-main" href="#nv-pacchi" onClick={(e) => { e.preventDefault(); goTo('pacchi'); }}>Pacchi già pronti</a> : null}
            <a className={noPacks ? 'nv-main' : undefined} href="#nv-componi" onClick={(e) => { e.preventDefault(); goTo('componi'); }}>Componi tu</a>
          </div>
          <p className="nv-mini">Scegli · Paga con SumUp · Ritiri al Walrus</p>
          <div className="nv-cover-pic" aria-hidden="true">
            <img
              src={`${IMG_BASE}${COVER_PHOTO.file}`}
              srcSet={`${IMG_BASE}s/${COVER_PHOTO.file} 640w, ${IMG_BASE}${COVER_PHOTO.file} 960w`}
              sizes="(min-width:1100px) 400px, (min-width:700px) 560px, 200px"
              alt=""
              width={COVER_PHOTO.width}
              height={COVER_PHOTO.height}
              decoding="async"
              fetchPriority="high"
            />
          </div>
        </div>
      </header>

      <div className="nv-shop">
        {isDesktop ? (
          <nav className="nv-toc" aria-label="Indice"><h2>Indice</h2><ol><IndexList entries={indexEntries} cur={cur} onGo={goTo} /></ol></nav>
        ) : null}

        <main data-testid="natale-catalog">
          {!noPacks ? (
            <section className="nv-chap" id="nv-pacchi" aria-labelledby="nv-h-pacchi">
              <div className="nv-chap-head">
                <span className="nv-rn">Capitolo 0</span>
                <h2 id="nv-h-pacchi">I pacchi del tricheco</h2>
                <p>{PACK_WORDS[packs.length] || `${packs.length} pacchi già fatti`}. Prendine uno e cambialo come vuoi.</p>
              </div>
              <div className="nv-chap-pic nv-pk-scene" aria-hidden="true">
                <img
                  src={`${IMG_BASE}${PACKS_SCENE.file}`}
                  srcSet={`${IMG_BASE}s/${PACKS_SCENE.file} 640w, ${IMG_BASE}${PACKS_SCENE.file} 960w`}
                  sizes="(min-width:1100px) 800px, (min-width:700px) 560px, 200px"
                  alt=""
                  width={PACKS_SCENE.width}
                  height={PACKS_SCENE.height}
                  loading="lazy"
                  decoding="async"
                />
              </div>
              <ul className="nv-packs">
                {packs.map((pk, i) => (
                  <li key={pk.id}><PackCard pack={pk} index={i + 1} total={packs.length} onTake={takePack} block={packStockBlock(pk, stock, cart)} /></li>
                ))}
              </ul>
              <p className="nv-pk-note">Il prezzo del pacco è la somma dei prodotti. Niente sconti, niente trucchi: la scatola ce la mettiamo noi.</p>
            </section>
          ) : null}

          <div className="nv-or" id="nv-componi">
            <div className="nv-or-in">
              <h2>{noPacks ? <>Componi <em>il tuo pacco</em></> : <>Oppure <em>componilo tu</em></>}</h2>
              <p>Scegli quello che vuoi, quanto ne vuoi. Nessun minimo.</p>
            </div>
          </div>

          <div id="nv-catalogo">
            {load.sections.map((sec) => (
              <section key={sec.id} className="nv-chap" id={`nv-${sec.id}`} aria-labelledby={`nv-h-${sec.id}`}>
                <div className="nv-chap-head"><span className="nv-rn">Capitolo {sec.roman}</span><h2 id={`nv-h-${sec.id}`}>{sec.label}</h2><p>{sec.blurb}</p></div>
                {sec.scene ? (
                  <div className="nv-chap-pic nv-chap-cut" aria-hidden="true">
                    <img
                      src={`${IMG_BASE}${sec.scene.file}`}
                      srcSet={`${IMG_BASE}s/${sec.scene.file} 640w, ${IMG_BASE}${sec.scene.file} 960w`}
                      sizes="(min-width:1100px) 770px, (min-width:700px) 560px, 200px"
                      alt=""
                      width={960}
                      height={sec.scene.height}
                      loading="lazy"
                      decoding="async"
                      style={{ objectPosition: sec.scene.pos }}
                    />
                  </div>
                ) : null}
                <ul className="nv-grid">
                  {(cardsBySection.get(sec.id) ?? []).map((card) => (
                    <li key={card.key}>
                      {card.group ? (
                        <FlavorCard card={card} index={numbers.get(card.key)} cart={cart} stock={stock} onChange={changeQty} />
                      ) : (
                        <ProductCard item={card.items[0]} index={numbers.get(card.key)} qty={cart[card.items[0].id] ?? 0} onChange={changeQty} />
                      )}
                    </li>
                  ))}
                </ul>
              </section>
            ))}
            {load.sections.length === 0 ? (
              <p className="nv-empty-catalog">Nessun prodotto disponibile al momento. Passa al Walrus.</p>
            ) : null}
          </div>
        </main>

        {isDesktop ? (
          <aside className="nv-cartp" id="nv-cartp" ref={cartpRef} aria-label="Il tuo pacco" data-testid="natale-cart">
            <div className="nv-cp-head"><h2>Il tuo pacco</h2></div>
            <div className="nv-cp-body"><CartBody {...cartProps} variant="aside" /></div>
            <div className="nv-cp-foot"><CartFoot count={count} totalCents={totalCents} variant="aside" onNext={goData} onToPacks={toPacks} /></div>
          </aside>
        ) : null}
      </div>

      <footer className="nv-fine">
        <p className="nv-star">*Al bar puoi trovare offerte fuori catalogo.</p>
        <p>The Walrus Pub — Christmas Edition.</p>
      </footer>

      <div className={`nv-toast${toastMsg ? ' nv-on' : ''}`} role="status" aria-live="polite">{toastMsg}</div>

      {!isDesktop ? (
        <div className="nv-bar" ref={barRef} data-testid="natale-bar">
          <div className="nv-bar-in">
            <button type="button" className="nv-idx" onClick={() => openOverlay('idx')} aria-haspopup="dialog" aria-label="Apri l'indice dei capitoli">
              <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M2 4h16M2 10h16M2 16h16" stroke="currentColor" strokeWidth="2.6" fill="none" /></svg>
              <span><b>Indice</b><small>{curLabel}</small></span>
            </button>
            <div className="nv-info"><span className="nv-tot" data-testid="natale-bar-total">{formatCents(totalCents)}</span><span className="nv-pz">{count ? plural(count) : 'pacco vuoto'}</span></div>
            <button
              type="button"
              className="nv-go"
              onClick={() => (count ? openOverlay('pacco') : toPacks())}
              aria-label={count ? `Vedi il pacco: ${plural(count)}, ${formatCents(totalCents)}` : 'Pacco vuoto: vai ai pacchi pronti'}
              data-testid="natale-next"
            >
              {count ? 'Vedi pacco' : 'Scegli un pacco'}
            </button>
          </div>
        </div>
      ) : null}

      <dialog className="nv-idxsheet" ref={idxRef} aria-labelledby="nv-idx-title" onCancel={(e) => { e.preventDefault(); closeOverlay(); }} onClick={(e) => { if (e.target === e.currentTarget) closeOverlay(); }}>
        {shownOverlay === 'idx' ? (
          <>
            <div className="nv-sheet-top"><h2 id="nv-idx-title">Indice</h2><button type="button" className="nv-x" onClick={closeOverlay}>Chiudi</button></div>
            <ol><IndexList entries={indexEntries} cur={cur} onGo={goTo} /></ol>
          </>
        ) : null}
      </dialog>

      <dialog className="nv-sheet" ref={sheetRef} aria-labelledby="nv-sheet-title" onCancel={(e) => { e.preventDefault(); if (privacyOpen) setPrivacyOpen(false); else closeOverlay(); }}>
        {/* Dentro il <dialog> modale: fuori resterebbe nascosta dietro il suo strato. */}
        {privacyOpen ? <PrivacyPanel onClose={() => setPrivacyOpen(false)} /> : null}
        {sheetOpen ? (
          <>
            <div className="nv-sheet-top"><h2 id="nv-sheet-title">{shownOverlay === 'dati' ? 'Passo finale' : 'Il tuo pacco'}</h2><button type="button" className="nv-x" onClick={closeOverlay}>Chiudi</button></div>
            <div className="nv-sheet-body" ref={sheetScrollRef}>
              <div className="nv-sheet-in">
                {shownOverlay === 'pacco' ? <CartBody {...cartProps} variant="sheet" /> : (
                  <>
                    <p className="nv-kicker">Ultima pagina</p>
                    <div className="nv-sum">
                      <ul>
                        {lines.map(({ item, qty, lineCents }) => (
                          <li key={item.id}><span>{item.title}{qty > 1 ? ` × ${qty}` : ''}</span><span>{formatCents(lineCents)}</span></li>
                        ))}
                      </ul>
                      <div className="nv-row nv-free nv-flat"><span>Scatola Walrus</span><b>inclusa</b></div>
                      <div className="nv-row nv-flat"><span><b>Totale</b></span><span><b data-testid="natale-total">{formatCents(totalCents)}</b></span></div>
                      {giftPreview ? <div className="nv-gl" data-testid="natale-gift-preview"><b>Regalo</b> · {giftPreview}</div> : null}
                    </div>
                    <button type="button" className="nv-back" onClick={() => {
                      if (isDesktop) { closeOverlay(); } else { overlayRef.current = 'pacco'; setOverlay('pacco'); }
                    }}>← Modifica il pacco</button>
                    <form
                      id="nv-frm"
                      noValidate
                      onSubmit={(e) => { e.preventDefault(); handlePay(); }}
                    >
                      <label className="nv-lab" htmlFor="nv-f-nome">Il tuo nome</label>
                      <input
                        id="nv-f-nome"
                        type="text"
                        name="name"
                        autoComplete="name"
                        autoCapitalize="words"
                        maxLength={NAME_MAX + 20}
                        value={name}
                        onChange={(e) => { setName(e.target.value); clearError('name'); }}
                        aria-invalid={errors.name ? 'true' : 'false'}
                        aria-describedby="nv-e-nome"
                        data-testid="natale-name"
                      />
                      <p className="nv-err" id="nv-e-nome" role={errors.name ? 'alert' : undefined}>{errors.name ?? ''}</p>
                      <label className="nv-lab" htmlFor="nv-f-tel">Numero WhatsApp</label>
                      <input
                        id="nv-f-tel"
                        type="tel"
                        name="phone"
                        inputMode="tel"
                        autoComplete="tel"
                        placeholder="333 123 4567"
                        value={phone}
                        onChange={(e) => { setPhone(e.target.value); clearError('phone'); }}
                        aria-invalid={errors.phone ? 'true' : 'false'}
                        aria-describedby="nv-e-tel nv-priv"
                        data-testid="natale-phone"
                      />
                      <p className="nv-err" id="nv-e-tel" role={errors.phone ? 'alert' : undefined}>{errors.phone ?? ''}</p>

                      <p className="nv-priv" id="nv-priv">
                        Usiamo il numero solo per scriverti su WhatsApp quando il pacco è pronto. Lo cancelliamo dopo 30 giorni.{' '}
                        <button type="button" className="nv-linkbtn" onClick={() => setPrivacyOpen(true)} data-testid="natale-privacy-open">Informativa privacy</button>
                      </p>
                      <div className="nv-gift">
                        <label className="nv-sw">
                          <input type="checkbox" checked={giftOn} onChange={(e) => setGiftOn(e.target.checked)} data-testid="natale-gift-toggle" />
                          <span className="nv-tr" aria-hidden="true" />
                          <span className="nv-t">È un regalo?<small>Aggiungi un biglietto: lo mettiamo in scatola. Il prezzo non compare.</small></span>
                        </label>
                        {giftOn ? (
                          <div className="nv-gbody">
                            <label className="nv-lab" htmlFor="nv-f-big" style={{ marginTop: 4 }}>Testo del biglietto</label>
                            <textarea
                              id="nv-f-big"
                              name="gift_note"
                              rows={4}
                              value={giftNote}
                              placeholder="Due righe per chi lo riceve…"
                              maxLength={GIFT_NOTE_MAX}
                              onChange={(e) => { setGiftNote(cleanGiftNoteInput(e.target.value)); clearError('gift'); }}
                              aria-invalid={errors.gift ? 'true' : 'false'}
                              aria-describedby="nv-cnt nv-e-big"
                              data-testid="natale-gift-note"
                            />
                            <div className={`nv-cnt${giftNoteLength(giftNote) >= 180 ? ' nv-cnt-warn' : ''}`} id="nv-cnt"><span data-testid="natale-gift-count">{giftNoteLength(giftNote)}</span>/{GIFT_NOTE_MAX}</div>
                            <p className="nv-err" id="nv-e-big" role={errors.gift ? 'alert' : undefined}>{errors.gift ?? ''}</p>
                          </div>
                        ) : null}
                      </div>
                      <ul className="nv-ok">
                        <li>Paghi in modo sicuro con SumUp: non vediamo i dati della tua carta.</li>
                        <li>Scatola inclusa, nessun costo in più.</li>
                        <li>Ritiri al Walrus Pub: giorni e orari ti arrivano su WhatsApp.</li>
                      </ul>
                    </form>
                  </>
                )}
              </div>
            </div>
            <div className="nv-sheet-foot">
              <div className="nv-in">
                {shownOverlay === 'pacco' ? <CartFoot count={count} totalCents={totalCents} variant="sheet" onNext={goData} onToPacks={toPacks} /> : (
                  <>
                    {submit.state === 'error' ? <p className="nv-submit-err" role="alert" data-testid="natale-submit-error">{submit.message}</p> : null}
                    {submit.state === 'expired' ? <p className="nv-submit-err" role="alert" data-testid="natale-submit-expired">{submit.message}</p> : null}
                    <p className="nv-note">Pagamento sicuro SumUp · scatola inclusa</p>
                    <button type="submit" form="nv-frm" className="nv-cta" disabled={busy} data-testid="natale-pay">
                      {busy ? 'Un attimo…' : `Paga con SumUp · ${formatCents(totalCents)}`}
                    </button>
                  </>
                )}
              </div>
            </div>
          </>
        ) : null}
      </dialog>
    </div>
  );
}

/* ───────────── entry ───────────── */

export default function NataleOrder() {
  const query = useMemo(() => readQuery(), []);
  // Tasto indietro da SumUp (pagina aperta senza orderId): riporta all'ordine in sospeso di questo
  // telefono. Mai in demo, mai se l'URL ha già un orderId.
  useResumePendingSumup({ venue: 'natale', enabled: !query.demo && !query.orderId, getOwnedIds: getOwnedOrderIds });

  if (DEV_DEMO && query.demo && query.demoState === 'confirmed') {
    return <Shell compact><ConfirmedView code="DEMO-042" phone="+393331234567" /></Shell>;
  }
  if (DEV_DEMO && query.demo && query.demoState === 'closed') {
    return <Shell compact><ClosedView /></Shell>;
  }
  if (DEV_DEMO && query.demo && query.demoState === 'error') {
    return (
      <Shell compact>
        <FailedView
          title="Pagamento non riuscito"
          testId="natale-error"
          primary={{ label: 'Riprova a pagare', onClick: () => window.location.assign(`${ROUTE}?demo=1`) }}
          secondary={{ label: 'Rifai il pacco', onClick: () => window.location.assign(`${ROUTE}?demo=1`) }}
        >
          <p>Nessun addebito confermato. Puoi riprovare.</p>
        </FailedView>
      </Shell>
    );
  }
  if (!query.demo && query.orderId && query.sumup === 'return') {
    return <ReturnScreen orderId={query.orderId} />;
  }
  return <OrderFlow demo={query.demo} />;
}
