// 20261211091000_kitchen_security_definer_revoke_anon_v1.test.js — FASE 0 / C4.
//
// Verifica statica sul sorgente SQL: 17 RPC SECURITY DEFINER non piu' eseguibili da PUBLIC/anon, 2 funzioni
// trigger chiuse a tutti i ruoli client; is_staff_for_venue e kitchen_natale_stock_left restano aperte.
// Scenari runtime: tests/db/fase0/run-fase0-sql.sh (DB locale).
//
// Eseguire a mano: node --test supabase/migrations/20261211091000_kitchen_security_definer_revoke_anon_v1.test.js
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const src = readFileSync(join(__dirname, '20261211091000_kitchen_security_definer_revoke_anon_v1.sql'), 'utf8');
const executable = src.split('\n').filter((line) => !line.trim().startsWith('--')).join('\n');
const statements = executable.split(';').map((s) => s.replace(/\s+/g, ' ').trim()).filter(Boolean);

const RPC_ANON_OFF = [
  'kitchen_customer_create_order(text, text, text, jsonb)',
  'kitchen_customer_create_order(text, text, text, jsonb, text)',
  'kitchen_order_cancel(text, text)',
  'kitchen_order_cancel_with_payment_attempt(text, text)',
  'kitchen_payment_attempt_claim_checkout(uuid)',
  'kitchen_payment_attempt_close_unpaid(uuid, text)',
  'kitchen_payment_attempt_set_provider_ref(uuid, text)',
  'kitchen_payment_fail(uuid, text, jsonb)',
  'kitchen_payment_record_cash(text, numeric)',
  'kitchen_payment_record_counter(text, text)',
  'kitchen_payment_refund(text, text)',
  'kitchen_payment_refund_claim_provider_call(uuid)',
  'kitchen_payment_refund_confirm(uuid, text, jsonb)',
  'kitchen_payment_refund_fail(uuid, text, jsonb)',
  'kitchen_payment_webhook_ingest(text, text, boolean, jsonb)',
  'kitchen_promo_analytics_record(uuid, text, integer, jsonb)',
  'kitchen_promo_pass_issue(text, text)',
];
const TRIGGER_FNS = ['kitchen_natale_telegram_notify_dispatch()', 'kitchen_orders_ready_push_dispatch()'];

test('header: locale, rollback, decisione di Eros', () => {
  assert.match(src, /LOCAL BUILD ONLY — NOT APPLIED TO REMOTE\. Apply = decisione di Eros/);
  assert.match(src, /ROLLBACK/);
});

test('17 RPC: revoke da PUBLIC e anon, authenticated invariato', () => {
  for (const fn of RPC_ANON_OFF) {
    assert.ok(statements.includes(`REVOKE EXECUTE ON FUNCTION public.${fn} FROM PUBLIC, anon`), fn);
  }
});

test('funzioni trigger: revoke anche da authenticated', () => {
  for (const fn of TRIGGER_FNS) {
    assert.ok(statements.includes(`REVOKE EXECUTE ON FUNCTION public.${fn} FROM PUBLIC, anon, authenticated`), fn);
  }
});

test('solo REVOKE, nessun altro statement; nessun revoke da authenticated sulle RPC', () => {
  assert.equal(statements.length, RPC_ANON_OFF.length + TRIGGER_FNS.length);
  for (const s of statements) assert.match(s, /^REVOKE EXECUTE ON FUNCTION public\./);
  for (const fn of RPC_ANON_OFF) {
    assert.ok(!statements.some((s) => s.includes(fn) && /authenticated|service_role/.test(s)), `${fn} resta a authenticated`);
  }
});

test('restano aperte ad anon: is_staff_for_venue e kitchen_natale_stock_left', () => {
  assert.doesNotMatch(executable, /is_staff_for_venue/);
  assert.doesNotMatch(executable, /kitchen_natale_stock_left/);
});

test('app: il cliente apre la sessione anonima prima di creare l ordine', () => {
  const hook = readFileSync(join(__dirname, '../../src/hooks/useKitchenOrders.js'), 'utf8');
  assert.match(hook, /signInAnonymously\(/);
  assert.ok(hook.indexOf('signInAnonymously(') < hook.indexOf("rpc('kitchen_customer_create_order'"));
});
