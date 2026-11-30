import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  isNotifiableOrder, formatEuro, buildMessage, buildTelegramUrl, sendTelegramMessage, buildLogLine,
} from './logic.js';

const order = { id: 'order-1', order_code: 'A12', venue_id: 'walrus-natale', nickname: 'Mario Rossi', total: 40.5, status: 'received', payment_status: 'paid' };
const items = [{ name: 'Panettone classico', quantity: 2 }, { name: 'Polenta bio', quantity: 1 }];

test('formato messaggio completo con biglietto', () => {
  const t = buildMessage({ order, items, giftNote: 'Auguri zia!' });
  assert.equal(t, '🎁 Nuovo pacco #A12 — Mario Rossi\n2 × Panettone classico\n1 × Polenta bio\nTotale € 40,50\nBiglietto: Auguri zia!');
});

test('biglietto null, vuoto o solo spazi: nessuna riga Biglietto', () => {
  for (const g of [null, undefined, '', '   \n ']) {
    assert.doesNotMatch(buildMessage({ order, items, giftNote: g }), /Biglietto/);
  }
});

test('nessun telefono nel messaggio', () => {
  const t = buildMessage({ order: { ...order, phone: '+393331234567' }, items, giftNote: null });
  assert.doesNotMatch(t, /\+39|333/);
});

test('caratteri strani: emoji, a capo, <>& restano letterali; nome su una riga', () => {
  const t = buildMessage({ order: { ...order, nickname: 'A <b>&\nB 🎅' }, items: [{ name: 'X <i>&', quantity: 3 }], giftNote: 'riga1\r\nriga2 <&> 🎄' });
  assert.match(t, /— A <b>& B 🎅\n/);
  assert.match(t, /3 × X <i>&/);
  assert.match(t, /Biglietto: riga1\nriga2 <&> 🎄$/);
});

test('nomi lunghi e testo enorme: troncato sotto il limite Telegram', () => {
  const many = Array.from({ length: 300 }, (_, i) => ({ name: 'N'.repeat(80) + i, quantity: 1 }));
  const t = buildMessage({ order: { ...order, nickname: 'n'.repeat(500) }, items: many, giftNote: 'g'.repeat(200) });
  assert.ok(t.length <= 4000);
});

test('totale in euro formato italiano', () => {
  assert.equal(formatEuro(23), '23,00');
  assert.equal(formatEuro('12.5'), '12,50');
  assert.equal(formatEuro(0.1 + 0.2), '0,30');
  assert.equal(formatEuro(1234.05), '1234,05');
  assert.equal(formatEuro(null), '0,00');
});

test('ordine non natale, non paid o annullato: non notificabile', () => {
  assert.equal(isNotifiableOrder(order), true);
  assert.equal(isNotifiableOrder({ ...order, venue_id: 'walrus-main' }), false);
  assert.equal(isNotifiableOrder({ ...order, payment_status: null }), false);
  assert.equal(isNotifiableOrder({ ...order, payment_status: 'cancelled' }), false);
  assert.equal(isNotifiableOrder({ ...order, status: 'cancelled' }), false);
  assert.equal(isNotifiableOrder(null), false);
});

test('URL costruito con TELEGRAM_API_BASE, default Telegram', () => {
  assert.equal(buildTelegramUrl(undefined, 'TOK'), 'https://api.telegram.org/botTOK/sendMessage');
  assert.equal(buildTelegramUrl('http://127.0.0.1:9999/', 'TOK'), 'http://127.0.0.1:9999/botTOK/sendMessage');
});

test('invio: POST JSON con chat_id e testo, senza parse_mode', async () => {
  const calls = [];
  const fetchImpl = async (url, init) => { calls.push({ url, init }); return { ok: true, status: 200 }; };
  const r = await sendTelegramMessage({ fetchImpl, env: { TELEGRAM_BOT_TOKEN: 'TOK', TELEGRAM_CHAT_ID: '-100', TELEGRAM_API_BASE: 'http://fake' }, text: 'ciao' });
  assert.deepEqual(r, { ok: true, errorCode: null });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'http://fake/botTOK/sendMessage');
  assert.equal(calls[0].init.method, 'POST');
  assert.deepEqual(JSON.parse(calls[0].init.body), { chat_id: '-100', text: 'ciao' });
});

test('token o chat_id mancante: errore pulito, nessuna chiamata di rete', async () => {
  let n = 0;
  const fetchImpl = async () => { n += 1; return { ok: true }; };
  assert.equal((await sendTelegramMessage({ fetchImpl, env: { TELEGRAM_CHAT_ID: '1' }, text: 'x' })).errorCode, 'telegram_token_missing');
  assert.equal((await sendTelegramMessage({ fetchImpl, env: { TELEGRAM_BOT_TOKEN: 't' }, text: 'x' })).errorCode, 'telegram_chat_id_missing');
  assert.equal(n, 0);
});

test('errori Telegram: un solo tentativo, codice senza token', async () => {
  let n = 0;
  const env = { TELEGRAM_BOT_TOKEN: 'SECRET_TOKEN_123', TELEGRAM_CHAT_ID: '1' };
  const r500 = await sendTelegramMessage({ fetchImpl: async () => { n += 1; return { ok: false, status: 500 }; }, env, text: 'x' });
  assert.equal(r500.errorCode, 'telegram_http_500');
  assert.equal(n, 1);
  const rNet = await sendTelegramMessage({ fetchImpl: async () => { throw new Error('boom https://api.telegram.org/botSECRET_TOKEN_123'); }, env, text: 'x' });
  assert.equal(rNet.errorCode, 'telegram_network');
  for (const r of [r500, rNet]) assert.doesNotMatch(JSON.stringify(r), /SECRET_TOKEN_123/);
});

test('timeout: abort -> telegram_timeout', async () => {
  const fetchImpl = (url, { signal }) => new Promise((_, reject) => {
    signal.addEventListener('abort', () => { const e = new Error('aborted'); e.name = 'AbortError'; reject(e); });
  });
  const r = await sendTelegramMessage({ fetchImpl, env: { TELEGRAM_BOT_TOKEN: 't', TELEGRAM_CHAT_ID: '1' }, text: 'x', timeoutMs: 20 });
  assert.equal(r.errorCode, 'telegram_timeout');
});

test('log: solo chiavi whitelisted', () => {
  const l = buildLogLine({ orderId: 'o', result: 'sent', token: 'T', text: 'x' });
  assert.deepEqual(Object.keys(l).sort(), ['error_code', 'event_type', 'order_id', 'result', 'timestamp']);
});

test('index.ts: auth come ready-push, niente log di token/URL Telegram, nessuna scrittura DB', () => {
  const dir = dirname(fileURLToPath(import.meta.url));
  const src = readFileSync(join(dir, 'index.ts'), 'utf8');
  assert.match(src, /KITCHEN_PUSH_WEBHOOK_SECRET/);
  assert.match(src, /authHeader !== `Bearer \$\{expectedSecret\}`/);
  assert.match(src, /status: 401/);
  assert.doesNotMatch(src, /\.(insert|update|delete|upsert)\(/);
  assert.doesNotMatch(src, /console\.(log|error|warn)\([^)]*(TOKEN|url)/i);
  assert.doesNotMatch(src, /phone/);
});
