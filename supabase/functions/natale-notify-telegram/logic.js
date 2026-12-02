// natale-notify-telegram/logic.js — logica pura (nessun import Deno/Supabase), testabile con `node --test`.

export const NATALE_VENUE_ID = 'walrus-natale';
export const DEFAULT_TELEGRAM_API_BASE = 'https://api.telegram.org';
export const TELEGRAM_TIMEOUT_MS = 8000;
const TELEGRAM_MAX_TEXT = 4000; // limite Telegram 4096, margine di sicurezza

// L'ordine deve essere natale, pagato e non annullato (rimborso/annullo dopo il pagamento = niente).
export function isNotifiableOrder(order) {
  return Boolean(
    order &&
    order.venue_id === NATALE_VENUE_ID &&
    order.payment_status === 'paid' &&
    order.status !== 'cancelled'
  );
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

// Il token compare solo qui: mai loggare questo valore.
export function buildTelegramUrl(apiBase, token) {
  const base = String(apiBase || DEFAULT_TELEGRAM_API_BASE).replace(/\/+$/, '');
  return `${base}/bot${token}/sendMessage`;
}

// Invio con timeout, nessun retry. Ritorna { ok, errorCode } e non include mai token/URL.
export async function sendTelegramMessage({ fetchImpl, env, text, timeoutMs = TELEGRAM_TIMEOUT_MS }) {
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
      body: JSON.stringify({ chat_id: chatId, text }),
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

// Whitelist delle chiavi loggabili (stesso approccio del ready-push): nessun token, testo o PII.
/** @param {{orderId?: string|null, result?: string|null, errorCode?: string|null, timestamp?: string}} p */
export function buildLogLine({ orderId, result, errorCode, timestamp }) {
  return {
    order_id: orderId ?? null,
    event_type: 'natale_telegram_notify',
    result: result ?? null,
    error_code: errorCode ?? null,
    timestamp: timestamp ?? new Date().toISOString(),
  };
}
