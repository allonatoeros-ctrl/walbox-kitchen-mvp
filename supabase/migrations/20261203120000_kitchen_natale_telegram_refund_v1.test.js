import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = dirname(fileURLToPath(import.meta.url));
const src = readFileSync(join(dir, '20261203120000_kitchen_natale_telegram_refund_v1.sql'), 'utf8');
const v1 = readFileSync(join(dir, '20261130120000_kitchen_natale_telegram_notify_v1.sql'), 'utf8');
const sql = src.replace(/--.*$/gm, ''); // senza commenti

test('sostituisce la stessa funzione e lo stesso trigger della v1', () => {
  assert.match(v1, /CREATE TRIGGER kitchen_natale_telegram_notify_trg/);
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.kitchen_natale_telegram_notify_dispatch\(\)/);
  assert.match(sql, /DROP TRIGGER IF EXISTS kitchen_natale_telegram_notify_trg ON public\.kitchen_orders;\s*CREATE TRIGGER kitchen_natale_telegram_notify_trg/);
});

test('funzione SECURITY DEFINER con search_path fisso e REVOKE', () => {
  assert.match(sql, /RETURNS trigger[\s\S]*?LANGUAGE plpgsql[\s\S]*?SECURITY DEFINER/);
  assert.match(sql, /SET search_path TO 'public', 'pg_temp'/);
  assert.match(sql, /REVOKE ALL ON FUNCTION public\.kitchen_natale_telegram_notify_dispatch\(\) FROM PUBLIC/);
});

test('trigger AFTER UPDATE su passaggio a paid O a refunded, solo venue natale', () => {
  assert.match(sql, /CREATE TRIGGER kitchen_natale_telegram_notify_trg\s+AFTER UPDATE ON public\.kitchen_orders/);
  const when = sql.match(/WHEN \(([\s\S]*?)\)\s+EXECUTE FUNCTION/)?.[1] ?? '';
  assert.match(when, /NEW\.venue_id = 'walrus-natale'/);
  assert.match(when, /NEW\.payment_status = 'paid' AND OLD\.payment_status IS DISTINCT FROM 'paid'/);
  assert.match(when, /NEW\.payment_status = 'refunded' AND OLD\.payment_status IS DISTINCT FROM 'refunded'/);
  assert.doesNotMatch(sql, /AFTER INSERT|INSERT OR UPDATE/);
});

test('difesa nella funzione: venue, evento una sola volta, altrimenti RETURN NEW', () => {
  assert.match(sql, /NEW\.venue_id IS DISTINCT FROM 'walrus-natale' THEN\s+RETURN NEW;/);
  assert.match(sql, /v_event := 'paid';/);
  assert.match(sql, /v_event := 'refunded';/);
  assert.match(sql, /ELSE\s+RETURN NEW;\s+END IF;/);
});

test('body con order_id ed event; stesso URL e stesso Vault secret della v1, mai letterale', () => {
  assert.match(sql, /jsonb_build_object\('order_id', NEW\.id, 'event', v_event\)/);
  assert.match(sql, /functions\/v1\/natale-notify-telegram'/);
  assert.match(sql, /WHERE name = 'kitchen_push_webhook_secret'/);
  assert.doesNotMatch(sql, /Bearer [A-Za-z0-9]{16,}/);
});

test('notifica = side effect: Vault/pg_net in errore -> WARNING e RETURN NEW', () => {
  assert.match(sql, /IF v_secret IS NULL THEN[\s\S]*?RAISE WARNING[\s\S]*?RETURN NEW;/);
  assert.match(sql, /EXCEPTION WHEN OTHERS THEN\s+RAISE WARNING 'kitchen_natale_telegram_notify_dispatch: net\.http_post/);
  assert.doesNotMatch(sql, /RAISE EXCEPTION/);
});
