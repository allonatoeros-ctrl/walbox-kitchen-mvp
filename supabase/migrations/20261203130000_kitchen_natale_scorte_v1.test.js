// 20261203130000_kitchen_natale_scorte_v1.test.js — NATALE contatore panettoni (scorte).
//
// Verifica statica sul sorgente SQL (nessuna connessione DB): pezzi contati da Eros il 03/12 (D4), tre formati
// 1 kg tolti dalla vendita (D5), funzione pubblica dei pezzi rimasti, create_order con lock + sold_out.
// Scenari runtime: tests/db/natale-pacco/run-natale-scorte-sql.sh (DB locale).
//
// Eseguire a mano: node --test supabase/migrations/20261203130000_kitchen_natale_scorte_v1.test.js
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const src = readFileSync(join(__dirname, '20261203130000_kitchen_natale_scorte_v1.sql'), 'utf8');
const executable = src.split('\n').filter((line) => !line.trim().startsWith('--')).join('\n');

const STOCK = {
  'natale-panettone-tradizionale-500': 9,
  'natale-panettone-sacher-500': 6,
  'natale-panettone-tre-cioccolati-500': 4,
  'natale-panettone-caramello-salato-500': 10,
  'natale-panettone-cioccolato-pere-500': 5,
  'natale-panettone-tradizionale-1kg': 12,
  'natale-panettone-tre-cioccolati-1kg': 2,
};
const OFF_SALE = [
  'natale-panettone-sacher-1kg',
  'natale-panettone-caramello-salato-1kg',
  'natale-panettone-cioccolato-pere-1kg',
];

function createOrderBody() {
  const start = executable.indexOf('CREATE OR REPLACE FUNCTION public.kitchen_natale_create_order(');
  assert.ok(start >= 0, 'create_order presente');
  return executable.slice(start, executable.indexOf('$function$;', start));
}

test('scorte: 7 righe coi pezzi di Eros, conteggio dal 03/12 22:00 UTC', () => {
  const rows = [...executable.matchAll(/\('walrus-natale', '(natale-panettone-[a-z-]+-(?:500|1kg))',\s+(\d+),\s+'([^']+)'\)/g)];
  assert.equal(rows.length, 7);
  for (const [, item, qty, from] of rows) {
    assert.equal(Number(qty), STOCK[item], item);
    assert.equal(from, '2026-12-03 22:00:00+00', item);
  }
  assert.deepEqual(rows.map((r) => r[1]).sort(), Object.keys(STOCK).sort());
});

test('D5: tre formati 1 kg non disponibili e senza scorta', () => {
  for (const item of OFF_SALE) {
    assert.match(executable, new RegExp(`\\('walrus-natale', '${item}',\\s+false\\)`), item);
    assert.doesNotMatch(executable, new RegExp(`'${item}',\\s+\\d+,`), `${item} senza riga di scorta`);
  }
  assert.match(executable, /ON CONFLICT \(venue_id, item_id\) DO UPDATE\s+SET available = false/);
});

test('tabella: RLS attiva, lettura solo staff, nessuna scrittura dal browser', () => {
  assert.match(executable, /ALTER TABLE public\.kitchen_natale_stock ENABLE ROW LEVEL SECURITY/);
  assert.match(executable, /FOR SELECT TO authenticated\s+USING \(is_staff_for_venue\(venue_id\)\)/);
  assert.match(executable, /REVOKE ALL ON TABLE public\.kitchen_natale_stock FROM anon/);
  assert.doesNotMatch(executable, /GRANT (INSERT|UPDATE|DELETE|ALL)[^;]*kitchen_natale_stock/);
  assert.match(executable, /CHECK \(stock_total >= 0\)/);
});

test('stock_left: esclude abbandonati, annullati, rimborsati e ordini prima del conteggio', () => {
  const start = executable.indexOf('FUNCTION public.kitchen_natale_stock_left()');
  const body = executable.slice(start, executable.indexOf('$function$;', start));
  assert.match(body, /SECURITY DEFINER/);
  assert.match(body, /SET search_path TO 'public', 'pg_temp'/);
  assert.match(body, /o\.created_at >= s\.counted_from/);
  assert.match(body, /o\.status NOT IN \('payment_abandoned', 'cancelled'\)/);
  assert.match(body, /o\.payment_status IS DISTINCT FROM 'refunded'/);
  assert.match(body, /greatest\(s\.stock_total - coalesce\(v\.sold, 0\), 0\)/);
  assert.match(executable, /GRANT EXECUTE ON FUNCTION public\.kitchen_natale_stock_left\(\) TO anon/);
});

test('create_order: lock, retry senza controllo, sold_out dopo la v2, grant invariati', () => {
  const body = createOrderBody();
  const lock = body.indexOf('pg_advisory_xact_lock');
  const v2 = body.indexOf('kitchen_customer_create_order_v2(');
  const check = body.indexOf("RAISE EXCEPTION 'sold_out'");
  assert.ok(lock > 0 && lock < v2 && v2 < check, 'ordine: lock -> v2 -> controllo');
  assert.match(body, /IF NOT v_retry THEN/);
  assert.match(body, /l\.sold > l\.stock_total/);
  // validazioni della v1 ancora presenti
  for (const err of ['customer_session_required', 'name_required', 'name_too_long', 'invalid_phone', 'gift_note_too_long']) {
    assert.match(body, new RegExp(`'${err}'`), err);
  }
  assert.match(body, /'walrus-natale', v_name, NULL, p_items, 'takeaway', 'online', p_client_request_id/);
  assert.match(executable, /REVOKE EXECUTE ON FUNCTION public\.kitchen_natale_create_order\(text, text, jsonb, uuid, text\) FROM anon/);
  assert.match(executable, /GRANT EXECUTE ON FUNCTION public\.kitchen_natale_create_order\(text, text, jsonb, uuid, text\) TO authenticated/);
});

test('nessuna DROP o DELETE distruttiva', () => {
  assert.doesNotMatch(executable, /\bDROP (TABLE|FUNCTION)\b/i);
  assert.doesNotMatch(executable, /\bDELETE FROM\b/i);
});
