// natale-notify-telegram/logic.js — logica pura (nessun import Deno/Supabase), testabile con `node --test`.

export const NATALE_VENUE_ID = 'walrus-natale';
export const DEFAULT_TELEGRAM_API_BASE = 'https://api.telegram.org';
export const TELEGRAM_TIMEOUT_MS = 8000;
const TELEGRAM_MAX_TEXT = 4000; // limite Telegram 4096, margine di sicurezza
const PHONE_RE = /^\+[1-9][0-9]{7,14}$/; // stesso formato del CHECK su kitchen_natale_pickups.phone
const BUTTON_NAME_MAX = 20;

// Evento mandato dal trigger. Assente = 'paid' (compatibilita' col trigger v1, che non lo manda).
// Valore sconosciuto = null (la funzione risponde 400).
export function parseNotifyEvent(raw) {
  if (raw === undefined || raw === null || raw === 'paid') return 'paid';
  if (raw === 'refunded') return 'refunded';
  return null;
}

// L'ordine deve essere natale, pagato e non annullato (rimborso/annullo dopo il pagamento = niente).
export function isNotifiableOrder(order) {
  return Boolean(
    order &&
    order.venue_id === NATALE_VENUE_ID &&
    order.payment_status === 'paid' &&
    order.status !== 'cancelled'
  );
}

// Pacco natale rimborsato (F2): il rimborso intero mette payment_status = 'refunded'.
export function isRefundNotifiableOrder(order) {
  return Boolean(order && order.venue_id === NATALE_VENUE_ID && order.payment_status === 'refunded');
}

// Importo in formato italiano ("1234,50"): calcolo in centesimi interi, niente errori float.
export function formatEuro(value) {
  const n = Number(value);
  const cents = Number.isFinite(n) ? Math.round(n * 100) : 0;
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(cents);
  return `${sign}${Math.floor(abs / 100)},${String(abs % 100).padStart(2, '0')}`;
}

function oneLine(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

// Testo SEMPLICE (nessun parse_mode): <>& e markup non hanno significato speciale.
export function buildMessage({ order, items, giftNote }) {
  const name = oneLine(order?.nickname) || 'cliente';
  const code = oneLine(order?.order_code) || oneLine(order?.id);
  const lines = [`🎁 Nuovo pacco #${code} — ${name}`];
  for (const it of items ?? []) {
    lines.push(`${Number(it.quantity)} × ${oneLine(it.name)}`);
  }
  lines.push(`Totale € ${formatEuro(order?.total)}`);
  const note = String(giftNote ?? '').replace(/\r\n?/g, '\n').trim();
  if (note) lines.push(`Biglietto: ${note}`);
  const text = lines.join('\n');
  return text.length > TELEGRAM_MAX_TEXT ? `${text.slice(0, TELEGRAM_MAX_TEXT - 1)}…` : text;
}

// Messaggio rimborso: info chiave all'inizio (Nico usa VoiceOver), stesso #CODICE del pacco pagato
// cosi' l'hashtag toccabile in Telegram ritrova tutti i messaggi di quel pacco.
export function buildRefundMessage({ order }) {
  const name = oneLine(order?.nickname) || 'cliente';
  const code = oneLine(order?.order_code) || oneLine(order?.id);
  return `❌ Pacco rimborsato #${code} — ${name}\nImporto € ${formatEuro(order?.total)}`.slice(0, TELEGRAM_MAX_TEXT);
}

// Testo WhatsApp gia' scritto che Nico manda al cliente (modificabile da Nico prima dell'invio).
export function buildWhatsappText({ order }) {
  const name = oneLine(order?.nickname) || 'cliente';
  const code = oneLine(order?.order_code) || oneLine(order?.id);
  return `Ciao ${name}, il tuo pacco di Natale #${code} è in preparazione al Walrus. Ti scriviamo qui quando è pronto da ritirare. Grazie!`;
}

// Tasto Telegram grande sotto l'avviso: apre WhatsApp sul numero del cliente col testo pronto.
// Telefono assente o non valido (es. gia' cancellato dopo 30 giorni) = nessun tasto (null).
export function buildWhatsappButton({ order, phone }) {
  if (typeof phone !== 'string' || !PHONE_RE.test(phone)) return null;
  const full = oneLine(order?.nickname) || 'cliente';
  const name = full.length > BUTTON_NAME_MAX ? `${full.slice(0, BUTTON_NAME_MAX - 1)}…` : full;
  const url = `https://wa.me/${phone.slice(1)}?text=${encodeURIComponent(buildWhatsappText({ order }))}`;
  return { inline_keyboard: [[{ text: `💬 Scrivi a ${name} su WhatsApp`, url }]] };
}

// Il token compare solo qui: mai loggare questo valore.
export function buildTelegramUrl(apiBase, token) {
  const base = String(apiBase || DEFAULT_TELEGRAM_API_BASE).replace(/\/+$/, '');
  return `${base}/bot${token}/sendMessage`;
}

// Invio con timeout, nessun retry. Ritorna { ok, errorCode } e non include mai token/URL.
export async function sendTelegramMessage({ fetchImpl, env, text, replyMarkup = null, timeoutMs = TELEGRAM_TIMEOUT_MS }) {
  const token = env?.TELEGRAM_BOT_TOKEN;
  const chatId = env?.TELEGRAM_CHAT_ID;
  if (!token) return { ok: false, errorCode: 'telegram_token_missing' };
  if (!chatId) return { ok: false, errorCode: 'telegram_chat_id_missing' };

  const url = buildTelegramUrl(env?.TELEGRAM_API_BASE, token);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(replyMarkup ? { chat_id: chatId, text, reply_markup: replyMarkup } : { chat_id: chatId, text }),
      signal: controller.signal,
    });
    if (!res.ok) return { ok: false, errorCode: `telegram_http_${res.status}` };
    return { ok: true, errorCode: null };
  } catch (err) {
    return { ok: false, errorCode: err?.name === 'AbortError' ? 'telegram_timeout' : 'telegram_network' };
  } finally {
    clearTimeout(timer);
  }
}

// Con il tasto WhatsApp: se Telegram rifiuta il messaggio (400, es. tasto non accettato) lo rimanda
// UNA volta senza tasto. Un 400 significa "non inviato", quindi nessun doppio messaggio: meglio
// l'avviso senza tasto che nessun avviso. Altri errori: nessun nuovo tentativo.
export async function sendWithButtonFallback({ fetchImpl, env, text, replyMarkup, timeoutMs }) {
  const first = await sendTelegramMessage({ fetchImpl, env, text, replyMarkup, timeoutMs });
  if (first.ok || !replyMarkup || first.errorCode !== 'telegram_http_400') return { ...first, withoutButton: false };
  const second = await sendTelegramMessage({ fetchImpl, env, text, replyMarkup: null, timeoutMs });
  return { ...second, withoutButton: second.ok };
}

// Whitelist delle chiavi loggabili (stesso approccio del ready-push): nessun token, testo o PII.
/** @param {{orderId?: string|null, event?: string|null, result?: string|null, errorCode?: string|null, timestamp?: string}} p */
export function buildLogLine({ orderId, event, result, errorCode, timestamp }) {
  return {
    order_id: orderId ?? null,
    event_type: 'natale_telegram_notify',
    event: event ?? null,
    result: result ?? null,
    error_code: errorCode ?? null,
    timestamp: timestamp ?? new Date().toISOString(),
  };
}
