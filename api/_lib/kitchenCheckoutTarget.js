// Natale F2 (ai-ops/current/NATALE_PACCO_APP.md): descrizione e pagina di ritorno del checkout SumUp in base al
// venue dell'ordine. Funzione pura: l'origin arriva gia validato da resolveProductionOrigin del create-checkout.
// Solo il venue esatto `walrus-natale` va alla pagina del Natale; qualsiasi altro valore (anche assente) resta sul
// comportamento storico della cucina, cosi gli ordini `walrus-main` non cambiano.

export const NATALE_VENUE_ID = 'walrus-natale';

export function checkoutTargetForOrder({ origin, orderId, venueId }) {
  const query = `orderId=${encodeURIComponent(orderId)}&sumup=return`;
  if (venueId === NATALE_VENUE_ID) {
    return {
      description: `Walrus Pub — pacco di Natale ${orderId}`,
      redirectUrl: `${origin}/kitchen/natale?${query}`,
    };
  }
  return {
    description: `Walrus Pub — ordine ${orderId}`,
    redirectUrl: `${origin}/kitchen/status?${query}`,
  };
}
