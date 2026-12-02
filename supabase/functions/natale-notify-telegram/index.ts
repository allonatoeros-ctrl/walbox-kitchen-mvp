// supabase/functions/natale-notify-telegram/index.ts — Natale Walrus 2026.
// LOCAL BUILD ONLY: non deployata. Invocata dal trigger `kitchen_natale_telegram_notify_trg`
// (20261130120000_kitchen_natale_telegram_notify_v1.sql, esteso da 20261203120000_..._refund_v1.sql)
// con body { order_id: text, event?: 'paid' | 'refunded' } (event assente = 'paid', trigger v1).
//
// 'paid'     -> "🎁 Nuovo pacco #CODICE — NOME" + tasto "💬 Scrivi a NOME su WhatsApp" (wa.me col testo
//               pronto). Il telefono va SOLO nell'URL del tasto, mai nel testo e mai nei log.
// 'refunded' -> "❌ Pacco rimborsato #CODICE — NOME" + importo.
//
// Invariante: notifica = side effect. Questa funzione NON scrive mai nulla nel DB (solo letture).
// Nessun retry: un solo tentativo, la funzione risponde 200 anche se Telegram fallisce (l'esito e'
// nel log) per non innescare ripetizioni; 5xx solo per configurazione server mancante.
//
// Auth: come send-order-ready-push, Bearer = env KITCHEN_PUSH_WEBHOOK_SECRET (stesso valore del
// Vault secret 'kitchen_push_webhook_secret'). verify_jwt deve essere false (vedi report).
//
// Env richieste: KITCHEN_PUSH_WEBHOOK_SECRET (gia' presente), TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID;
// opzionale TELEGRAM_API_BASE (default https://api.telegram.org, per collaudo con Telegram finto).
// SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY: iniettate dalla piattaforma.

import { createClient } from 'npm:@supabase/supabase-js@2';
import {
  parseNotifyEvent,
  isNotifiableOrder,
  isRefundNotifiableOrder,
  buildMessage,
  buildRefundMessage,
  buildWhatsappButton,
  sendWithButtonFallback,
  buildLogLine,
} from './logic.js';

function log(line: unknown) {
  console.log(JSON.stringify(line));
}

Deno.serve(async (req) => {
  const expectedSecret = Deno.env.get('KITCHEN_PUSH_WEBHOOK_SECRET');
  const authHeader = req.headers.get('authorization') ?? '';
  if (!expectedSecret || authHeader !== `Bearer ${expectedSecret}`) {
    log(buildLogLine({ orderId: null, result: 'auth_rejected', errorCode: 'invalid_webhook_secret' }));
    return new Response('unauthorized', { status: 401 });
  }

  let body;
  try {
    body = await req.json();
  } catch {
    return new Response('bad request', { status: 400 });
  }
  const orderId = body?.order_id;
  const event = parseNotifyEvent(body?.event);
  if (!orderId || typeof orderId !== 'string' || !event) {
    return new Response('bad request', { status: 400 });
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!supabaseUrl || !serviceRoleKey) {
    log(buildLogLine({ orderId, event, result: 'config_error', errorCode: 'supabase_service_role_missing' }));
    return new Response('server misconfigured', { status: 500 });
  }
  const supabase = createClient(supabaseUrl, serviceRoleKey);

  const { data: order, error: orderError } = await supabase
    .from('kitchen_orders')
    .select('id,order_code,venue_id,nickname,total,status,payment_status')
    .eq('id', orderId)
    .maybeSingle();
  if (orderError) {
    log(buildLogLine({ orderId, event, result: 'failed', errorCode: orderError.code ?? 'order_read_failed' }));
    return new Response('read failed', { status: 500 });
  }
  const notifiable = event === 'refunded' ? isRefundNotifiableOrder(order) : isNotifiableOrder(order);
  if (!notifiable) {
    log(buildLogLine({ orderId, event, result: 'skipped_not_notifiable' }));
    return new Response('ok', { status: 200 });
  }

  const env = {
    TELEGRAM_BOT_TOKEN: Deno.env.get('TELEGRAM_BOT_TOKEN'),
    TELEGRAM_CHAT_ID: Deno.env.get('TELEGRAM_CHAT_ID'),
    TELEGRAM_API_BASE: Deno.env.get('TELEGRAM_API_BASE'),
  };

  if (event === 'refunded') {
    const refund = await sendWithButtonFallback({ fetchImpl: fetch, env, text: buildRefundMessage({ order }), replyMarkup: null });
    return finish(orderId, event, refund);
  }

  const { data: items, error: itemsError } = await supabase
    .from('kitchen_order_items')
    .select('name,quantity')
    .eq('order_id', orderId)
    .order('name', { ascending: true });
  if (itemsError) {
    log(buildLogLine({ orderId, event, result: 'failed', errorCode: itemsError.code ?? 'items_read_failed' }));
    return new Response('read failed', { status: 500 });
  }

  // Biglietto (nel testo) e telefono (solo nell'URL del tasto WhatsApp). Se la lettura fallisce si
  // invia comunque il pacco senza biglietto e senza tasto e si segnala nel log: meglio un messaggio
  // incompleto che nessun messaggio.
  const { data: pickup, error: pickupError } = await supabase
    .from('kitchen_natale_pickups')
    .select('gift_note,phone')
    .eq('order_id', orderId)
    .maybeSingle();
  if (pickupError) {
    log(buildLogLine({ orderId, event, result: 'pickup_read_failed', errorCode: pickupError.code ?? 'pickup_read_failed' }));
  }

  const text = buildMessage({ order, items: items ?? [], giftNote: pickup?.gift_note ?? null });
  const replyMarkup = buildWhatsappButton({ order, phone: pickup?.phone ?? null });

  const result = await sendWithButtonFallback({ fetchImpl: fetch, env, text, replyMarkup });
  return finish(orderId, event, result);
});

function finish(orderId: string, event: string, result: { ok: boolean; errorCode: string | null; withoutButton?: boolean }) {
  if (!result.ok) {
    log(buildLogLine({ orderId, event, result: 'failed', errorCode: result.errorCode }));
    return new Response(JSON.stringify({ error: result.errorCode }), {
      status: result.errorCode?.endsWith('_missing') ? 500 : 502,
      headers: { 'Content-Type': 'application/json' },
    });
  }
  log(buildLogLine({ orderId, event, result: result.withoutButton ? 'sent_without_button' : 'sent' }));
  return new Response('ok', { status: 200 });
}
