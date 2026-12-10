import { useEffect, useState } from 'react';
import { vigiliaPromoState } from '../../lib/kitchenVigiliaPromo';
import './VigiliaPromoBanner.css';

/**
 * Banner SPECIALE VIGILIA DI NATALE (menu cliente): Box Cotechino a 6,00 € solo il 24 dicembre.
 * Solo vista: il prezzo vero lo decide il server (vedi kitchenVigiliaPromo.js) e il carrello usa
 * il prezzo di catalogo, mai questo componente.
 *
 * Override SOLO per la QA visiva: `?vigilia=teaser|live|ended` forza lo stato mostrato dal banner.
 * Ignorato in produzione (`import.meta.env.PROD`). Non cambia prezzi, carrello né ordini.
 *
 * Stati: teaser (nessun acquisto, "Ordinabile dal 24 dicembre"), live (bottone Ordina verso la
 * scheda del Box), ended (non rende nulla).
 */
const STATES = ['teaser', 'live', 'ended'];

function readOverride() {
  if (import.meta.env.PROD) return null;
  try {
    const v = new URLSearchParams(window.location.search).get('vigilia');
    return STATES.includes(v) ? v : null;
  } catch {
    return null;
  }
}

export default function VigiliaPromoBanner({ box, kitchenOpen = true, onOrder }) {
  const [override] = useState(readOverride);
  const [realState, setRealState] = useState(() => vigiliaPromoState());

  // Ricalcolo ogni 60 s e al ritorno in primo piano: la pagina aperta a mezzanotte si aggiorna.
  useEffect(() => {
    const tick = () => setRealState(vigiliaPromoState());
    const onVisibility = () => { if (document.visibilityState === 'visible') tick(); };
    const id = setInterval(tick, 60_000);
    document.addEventListener('visibilitychange', onVisibility);
    return () => { clearInterval(id); document.removeEventListener('visibilitychange', onVisibility); };
  }, []);

  const state = override ?? realState;
  if (state === 'ended') return null;

  const soldOut = !box || box.available === false;
  let cta;
  if (state === 'live') {
    const blocked = soldOut ? 'ESAURITO' : (!kitchenOpen ? 'CUCINA CHIUSA' : null);
    cta = (
      <button
        type="button"
        className="vpb-cta"
        data-testid="vigilia-promo-order"
        disabled={Boolean(blocked)}
        onClick={onOrder}
      >
        {blocked ?? 'Ordina'}
      </button>
    );
  } else {
    cta = <p className="vpb-soon" data-testid="vigilia-promo-soon">Ordinabile dal 24 dicembre</p>;
  }

  return (
    <section
      className="vpb-root"
      data-testid="vigilia-promo-banner"
      data-state={state}
      aria-label="Speciale Vigilia di Natale: Box Cotechino a 6,00 euro il 24 dicembre"
    >
      <img className="vpb-photo" src="/assets/kitchen/photo-box-cotechino-special.webp" alt="" loading="lazy" />
      <div className="vpb-body">
        <p className="vpb-kicker">SPECIALE VIGILIA DI NATALE</p>
        <p className="vpb-day">SOLO IL 24 DICEMBRE</p>
        <p className="vpb-name">BOX COTECHINO</p>
        <p className="vpb-price" aria-label="6 euro">6,00 €</p>
        {cta}
      </div>
    </section>
  );
}
