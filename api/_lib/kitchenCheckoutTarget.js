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

// Incidente 06/12/2026: dal 03/12 il progetto ha due domini di produzione (walbox-from-zero-v2.vercel.app,
// dove puntano i QR stampati, e walrus.walbox.app). VERCEL_PROJECT_PRODUCTION_URL privilegia il dominio
// personalizzato, quindi SumUp rimandava i clienti partiti dal vercel.app su walrus.walbox.app: localStorage
// diverso, "Nessun ordine trovato". Il ritorno deve andare sul dominio da cui il cliente ha avviato il pagamento.
//
// Sicurezza (S0.5 F5): Origin/Host della richiesta sono usati SOLO se coincidono esattamente con un dominio di
// questa allowlist lato server; qualsiasi altro valore (dominio estraneo, http, porta, path, credenziali,
// malformato) viene ignorato e si torna al dominio di produzione calcolato dal server. Nessun open redirect.
export const CHECKOUT_RETURN_HOSTS = Object.freeze(['walbox-from-zero-v2.vercel.app', 'walrus.walbox.app']);

function firstHeader(value) {
  const v = Array.isArray(value) ? value[0] : value;
  return typeof v === 'string' ? v : '';
}

function allowedOriginFromUrl(raw, allowedHosts) {
  if (!raw || raw.length > 255) return null;
  let url;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.port || url.username || url.password) return null;
  if (url.pathname !== '/' || url.search || url.hash) return null;
  const host = url.hostname.toLowerCase();
  return allowedHosts.includes(host) ? `https://${host}` : null;
}

function allowedOriginFromHost(raw, allowedHosts) {
  const host = raw.split(',')[0].trim().toLowerCase();
  return allowedHosts.includes(host) ? `https://${host}` : null;
}

/**
 * Origin per il `redirect_url` SumUp: il dominio da cui il cliente ha chiamato il create-checkout (header
 * `Origin`, poi `X-Forwarded-Host`/`Host`), solo se in allowlist; altrimenti `fallbackOrigin` (dominio di
 * produzione validato dal server). `fallbackOrigin` nullo resta nullo: fuori da Production si fallisce chiusi.
 */
export function resolveCheckoutReturnOrigin({ headers = {}, fallbackOrigin, allowedHosts = CHECKOUT_RETURN_HOSTS } = {}) {
  if (!fallbackOrigin) return null;
  const h = headers || {};
  const fromOrigin = allowedOriginFromUrl(firstHeader(h.origin), allowedHosts);
  if (fromOrigin) return fromOrigin;
  const fromForwarded = allowedOriginFromHost(firstHeader(h['x-forwarded-host']), allowedHosts);
  if (fromForwarded) return fromForwarded;
  const fromHost = allowedOriginFromHost(firstHeader(h.host), allowedHosts);
  if (fromHost) return fromHost;
  return fallbackOrigin;
}
