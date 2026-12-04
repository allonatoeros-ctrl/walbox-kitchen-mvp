// 20261204120000_kitchen_natale_scorte_guard_v1.test.js — NATALE guardia scorte panettoni.
//
// Verifica statica sul sorgente SQL (nessuna connessione DB): gli ordini `walrus-natale` nascono solo dalla RPC
// Natale (trigger + flag di transazione), tetto 3 pezzi per prodotto con scorta, un ordine non pagato alla volta
// (online o al banco).
// Scenari runtime: tests/db/natale-pacco/run-natale-scorte-guard-sql.sh (DB locale).
//
// Eseguire a mano: node --test supabase/migrations/20261204120000_kitchen_natale_scorte_guard_v1.test.js
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const src = readFileSync(join(__dirname, '20261204120000_kitchen_natale_scorte_guard_v1.sql'), 'utf8');
const executable = src.split('\n').filter((line) => !line.trim().startsWith('--')).join('\n');
const previous = readFileSync(join(__dirname, '20261203130000_kitchen_natale_scorte_v1.sql'), 'utf8');

function body(source, signature) {
  const start = source.indexOf(signature);
  assert.ok(start >= 0, `${signature} presente`);
  return source.slice(start, source.indexOf('$function$;', start));
}
const createOrder = () => body(executable, 'CREATE OR REPLACE FUNCTION public.kitchen_natale_create_order(');
const guard = () => body(executable, 'CREATE OR REPLACE FUNCTION public.kitchen_orders_natale_venue_guard()');

test('header: locale, rollback, decisione di Eros', () => {
  assert.match(src, /LOCAL BUILD ONLY — NOT APPLIED TO REMOTE\. Apply = decisione di Eros/);
  assert.match(src, /COSA FA/);
  assert.match(src, /ROLLBACK/);
  assert.match(src, /DROP TRIGGER IF EXISTS kitchen_orders_natale_venue_guard_trg ON public\.kitchen_orders;/);
});

test('trigger: BEFORE INSERT OR UPDATE OF venue_id, per riga', () => {
  assert.match(
    executable,
    /CREATE TRIGGER kitchen_orders_natale_venue_guard_trg\s+BEFORE INSERT OR UPDATE OF venue_id ON public\.kitchen_orders\s+FOR EACH ROW\s+EXECUTE FUNCTION public\.kitchen_orders_natale_venue_guard\(\);/,
  );
  assert.match(executable, /DROP TRIGGER IF EXISTS kitchen_orders_natale_venue_guard_trg ON public\.kitchen_orders;/);
});

test('guardia: solo righe che entrano in walrus-natale senza flag, UPDATE senza cambio venue liberi', () => {
  const g = guard();
  assert.match(g, /SET search_path TO 'public', 'pg_temp'/);
  assert.doesNotMatch(g, /SECURITY DEFINER/);
  assert.match(g, /NEW\.venue_id = 'walrus-natale'/);
  assert.match(g, /TG_OP = 'INSERT' OR OLD\.venue_id IS DISTINCT FROM NEW\.venue_id/);
  assert.match(g, /coalesce\(current_setting\('walbox\.natale_ctx', true\), ''\) <> 'on'/);
  assert.match(g, /RAISE EXCEPTION 'natale_order_requires_natale_rpc'/);
  for (const role of ['PUBLIC', 'anon', 'authenticated']) {
    assert.match(
      executable,
      new RegExp(`REVOKE (ALL|EXECUTE) ON FUNCTION public\\.kitchen_orders_natale_venue_guard\\(\\) FROM ${role};`),
      role,
    );
  }
  assert.doesNotMatch(executable, /GRANT EXECUTE ON FUNCTION public\.kitchen_orders_natale_venue_guard/);
});

test('create_order: flag acceso solo attorno alla v2', () => {
  const b = createOrder();
  const on = b.indexOf("PERFORM set_config('walbox.natale_ctx', 'on', true);");
  const v2 = b.indexOf('public.kitchen_customer_create_order_v2(');
  const off = b.indexOf("PERFORM set_config('walbox.natale_ctx', '', true);");
  assert.ok(on > 0 && v2 > on && off > v2, 'on -> v2 -> off');
  assert.equal(b.split('set_config(').length - 1, 2, 'solo due set_config');
  assert.match(b, /'walrus-natale', v_name, NULL, p_items, 'takeaway', 'online', p_client_request_id/);
});

test('create_order: tetto 3 per prodotto con scorta, righe sommate, prima della v2 e solo se non retry', () => {
  const b = createOrder();
  assert.match(b, /JOIN public\.kitchen_natale_stock s\s+ON s\.venue_id = 'walrus-natale' AND s\.item_id = line\.item_id/);
  assert.match(b, /GROUP BY line\.item_id\s+HAVING sum\(line\.quantity\) > 3/);
  assert.match(b, /RAISE EXCEPTION 'quantity_limit' USING DETAIL = v_over_limit/);
  const notRetry = b.indexOf('IF NOT v_retry THEN');
  const limit = b.indexOf("'quantity_limit'");
  const v2 = b.indexOf('public.kitchen_customer_create_order_v2(');
  assert.ok(notRetry > 0 && limit > notRetry && limit < v2);
});

test('create_order: un ordine non pagato alla volta (online o banco), dopo lock e retry, prima della v2', () => {
  const b = createOrder();
  const lock = b.indexOf("pg_advisory_xact_lock(hashtext('kitchen_natale_create_order'))");
  const retry = b.indexOf('v_retry := EXISTS');
  const pend = b.indexOf("RAISE EXCEPTION 'natale_pending_order_exists'");
  const v2 = b.indexOf('public.kitchen_customer_create_order_v2(');
  assert.ok(lock > 0 && retry > lock && pend > retry && pend < v2);
  assert.match(
    b,
    /WHERE venue_id = 'walrus-natale'\s+AND customer_id = auth\.uid\(\)\s+AND status IN \('pending_online_payment', 'pending_counter_payment'\)/,
  );
});

test('create_order: resto invariato rispetto a 20261203130000 (sold_out, ritiro, telefono)', () => {
  const b = createOrder();
  const old = body(previous, 'CREATE OR REPLACE FUNCTION public.kitchen_natale_create_order(');
  for (const piece of [
    "RAISE EXCEPTION 'sold_out' USING DETAIL = v_sold_out",
    'AND l.sold > l.stock_total',
    'INSERT INTO public.kitchen_natale_pickups (order_id, venue_id, phone, gift_note)',
    "v_phone !~ '^\\+[1-9][0-9]{7,14}$'",
    "RAISE EXCEPTION 'customer_session_required'",
    "RAISE EXCEPTION 'gift_note_too_long'",
  ]) {
    assert.ok(old.includes(piece), `presente prima: ${piece}`);
    assert.ok(b.includes(piece), `presente ora: ${piece}`);
  }
  assert.match(b, /SECURITY DEFINER\s+SET search_path TO 'public', 'pg_temp'/);
});

test('create_order: stessi permessi; stock_left non ridefinita', () => {
  const sig = 'public\\.kitchen_natale_create_order\\(text, text, jsonb, uuid, text\\)';
  assert.match(executable, new RegExp(`REVOKE ALL ON FUNCTION ${sig} FROM PUBLIC;`));
  assert.match(executable, new RegExp(`REVOKE EXECUTE ON FUNCTION ${sig} FROM anon;`));
  assert.match(executable, new RegExp(`GRANT EXECUTE ON FUNCTION ${sig} TO authenticated;`));
  assert.doesNotMatch(executable, /FUNCTION public\.kitchen_natale_stock_left/);
  assert.doesNotMatch(executable, /DROP (TABLE|FUNCTION)/);
});
