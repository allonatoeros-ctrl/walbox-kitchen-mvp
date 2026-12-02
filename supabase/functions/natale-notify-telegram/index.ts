// supabase/functions/natale-notify-telegram/index.ts — Natale Walrus 2026.
// LOCAL BUILD ONLY: non deployata. Invocata dal trigger `kitchen_natale_telegram_notify_trg`
// (20261130120000_kitchen_natale_telegram_notify_v1.sql) con body { order_id: text }.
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
  isNotifiableOrder,
  buildMessage,
  sendTelegramMessage,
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
  if (!orderId || typeof orderId !== 'string') {
    return new Response('bad request', { status: 400 });
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!supabaseUrl || !serviceRoleKey) {
    log(buildLogLine({ orderId, result: 'config_error', errorCode: 'supabase_service_role_missing' }));
    return new Response('server misconfigured', { status: 500 });
  }
  const supabase = createClient(supabaseUrl, serviceRoleKey);

  const { data: order, error: orderError } = await supabase
    .from('kitchen_orders')
    .select('id,order_code,venue_id,nickname,total,status,payment_status')
    .eq('id', orderId)
    .maybeSingle();
  if (orderError) {
    log(buildLogLine({ orderId, result: 'failed', errorCode: orderError.code ?? 'order_read_failed' }));
    return new Response('read failed', { status: 500 });
  }
  if (!isNotifiableOrder(order)) {
    log(buildLogLine({ orderId, result: 'skipped_not_notifiable' }));
    return new Response('ok', { status: 200 });
  }

  const { data: items, error: itemsError } = await supabase
    .from('kitchen_order_items')
    .select('name,quantity')
    .eq('order_id', orderId)
    .order('name', { ascending: true });
  if (itemsError) {
    log(buildLogLine({ orderId, result: 'failed', errorCode: itemsError.code ?? 'items_read_failed' }));
    return new Response('read failed', { status: 500 });
  }

  // Solo il biglietto (mai il telefono). Se la lettura fallisce si invia comunque il pacco senza
  // biglietto e si segnala nel log: meglio un messaggio incompleto che nessun messaggio.
  const { data: pickup, error: pickupError } = await supabase
    .from('kitchen_natale_pickups')
    .select('gift_note')
    .eq('order_id', orderId)
    .maybeSingle();
  if (pickupError) {
    log(buildLogLine({ orderId, result: 'pickup_read_failed', errorCode: pickupError.code ?? 'pickup_read_failed' }));
  }

  const text = buildMessage({ order, items: items ?? [], giftNote: pickup?.gift_note ?? null });

  const result = await sendTelegramMessage({
    fetchImpl: fetch,
    env: {
      TELEGRAM_BOT_TOKEN: Deno.env.get('TELEGRAM_BOT_TOKEN'),
      TELEGRAM_CHAT_ID: Deno.env.get('TELEGRAM_CHAT_ID'),
      TELEGRAM_API_BASE: Deno.env.get('TELEGRAM_API_BASE'),
    },
    text,
  });

  if (!result.ok) {
    log(buildLogLine({ orderId, result: 'failed', errorCode: result.errorCode }));
    return new Response(JSON.stringify({ error: result.errorCode }), {
      status: result.errorCode?.endsWith('_missing') ? 500 : 502,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  log(buildLogLine({ orderId, result: 'sent' }));
  return new Response('ok', { status: 200 });
});
