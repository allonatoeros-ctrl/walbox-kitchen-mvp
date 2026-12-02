import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = dirname(fileURLToPath(import.meta.url));
const src = readFileSync(join(dir, '20261130120000_kitchen_natale_telegram_notify_v1.sql'), 'utf8');
const natale = readFileSync(join(dir, '20261129120000_kitchen_natale_pacco_v1.sql'), 'utf8');
const sql = src.replace(/--.*$/gm, ''); // senza commenti

test('il venue del trigger coincide con quello della migration natale', () => {
  assert.match(natale, /'walrus-natale'/);
  assert.match(sql, /NEW\.venue_id = 'walrus-natale'/);
});

test('funzione trigger SECURITY DEFINER con search_path fisso e REVOKE', () => {
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.kitchen_natale_telegram_notify_dispatch\(\)/);
  assert.match(sql, /RETURNS trigger[\s\S]*?LANGUAGE plpgsql[\s\S]*?SECURITY DEFINER/);
  assert.match(sql, /SET search_path TO 'public', 'pg_temp'/);
  assert.match(sql, /REVOKE ALL ON FUNCTION public\.kitchen_natale_telegram_notify_dispatch\(\) FROM PUBLIC/);
});

test('trigger AFTER UPDATE solo sul passaggio a paid del venue natale', () => {
  assert.match(sql, /CREATE TRIGGER kitchen_natale_telegram_notify_trg\s+AFTER UPDATE ON public\.kitchen_orders/);
  const when = sql.match(/WHEN \(([\s\S]*?)\)\s+EXECUTE FUNCTION/)?.[1] ?? '';
  assert.match(when, /NEW\.venue_id = 'walrus-natale'/);
  assert.match(when, /NEW\.payment_status = 'paid'/);
  assert.match(when, /OLD\.payment_status IS DISTINCT FROM 'paid'/);
  assert.doesNotMatch(sql, /AFTER INSERT|INSERT OR UPDATE/);
});

test('webhook + reconcile: il secondo paid (OLD gia paid) non rimanda; annullo/rimborso non rimanda', () => {
  // difesa in profondita' nella funzione: esce se OLD era gia paid o NEW non e paid
  assert.match(sql, /OLD\.payment_status IS NOT DISTINCT FROM 'paid'/);
  assert.match(sql, /NEW\.payment_status IS DISTINCT FROM 'paid'/);
  assert.match(sql, /NEW\.venue_id IS DISTINCT FROM 'walrus-natale'/);
});

test('segreto Vault condiviso col ready-push, mai letterale; manca -> WARNING e RETURN NEW', () => {
  assert.match(sql, /FROM vault\.decrypted_secrets\s+WHERE name = 'kitchen_push_webhook_secret'/);
  assert.match(sql, /IF v_secret IS NULL THEN\s+RAISE WARNING[\s\S]*?RETURN NEW;\s+END IF;/);
  assert.doesNotMatch(sql, /Bearer [A-Za-z0-9+/=_-]{20,}/);
  assert.doesNotMatch(sql, /RAISE EXCEPTION/);
});

test('net.http_post verso natale-notify-telegram con solo order_id; errori -> WARNING', () => {
  assert.match(sql, /functions\/v1\/natale-notify-telegram'/);
  assert.match(sql, /body := jsonb_build_object\('order_id', NEW\.id\)/);
  assert.match(sql, /'Authorization', 'Bearer ' \|\| v_secret/);
  assert.match(sql, /EXCEPTION WHEN OTHERS THEN\s+RAISE WARNING 'kitchen_natale_telegram_notify_dispatch: net\.http_post fallita/);
  assert.match(sql, /RETURN NEW;\s+END;\s+\$function\$/);
});

test('migration additiva: nessuna scrittura su ordini/pagamenti, nessun dato', () => {
  assert.doesNotMatch(sql, /UPDATE public\.kitchen_orders|UPDATE public\.kitchen_payments|ALTER TABLE|INSERT INTO|DELETE FROM|DROP TABLE/i);
  assert.doesNotMatch(sql, /telegram.*token|phone/i);
});
