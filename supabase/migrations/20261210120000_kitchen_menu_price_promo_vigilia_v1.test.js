// 20261210120000_kitchen_menu_price_promo_vigilia_v1.test.js — VIGILIA_PROMO_V1 (Box Cotechino 6 € il 24/12/2026).
//
// Verifica statica sul sorgente SQL (nessuna connessione DB): tabella promo, RLS/REVOKE, prezzo effettivo,
// le due RPC ridefinite uguali agli originali tranne prezzo effettivo + guard price_changed, rollback.
// Scenari runtime: tests/db/vigilia-promo/run-vigilia-promo-sql.sh (DB locale).
//
// Eseguire a mano: node --test supabase/migrations/20261210120000_kitchen_menu_price_promo_vigilia_v1.test.js
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const read = (p) => readFileSync(join(__dirname, p), 'utf8');
const src = read('20261210120000_kitchen_menu_price_promo_vigilia_v1.sql');
const rollback = read('../rollback/20261210120000_kitchen_menu_price_promo_vigilia_v1_rollback.sql');
const strip = (s) => s.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n');
const executable = strip(src);
const rollbackExec = strip(rollback);

const SIG5 = 'CREATE OR REPLACE FUNCTION public.kitchen_customer_create_order(\n  p_venue_id text,\n  p_nickname text,\n  p_customer_note text,\n  p_items jsonb,\n  p_fulfillment_type text\n)';
const SIG_V2 = 'CREATE OR REPLACE FUNCTION public.kitchen_customer_create_order_v2(';

/** Corpo completo di una funzione: dalla firma fino a `$function$;` incluso. */
function fn(source, signature) {
  const start = source.indexOf(signature);
  assert.ok(start >= 0, `firma presente: ${signature.slice(0, 80)}`);
  const end = source.indexOf('$function$;', start);
  assert.ok(end > start, 'chiusura $function$; presente');
  return source.slice(start, end + '$function$;'.length);
}

/** Toglie le due modifiche della migration e restituisce il corpo "originale". */
function revert(body) {
  return body
    // guard price_changed (commento incluso)
    .replace(/ {2}-- VIGILIA_PROMO_V1:[\s\S]*?RAISE EXCEPTION 'price_changed';\n {2}END IF;\n\n/, '')
    // INSERT righe: prezzo effettivo su riga propria -> m.price in coda
    .replace(/,\n\s*public\.kitchen_menu_effective_price\(m\.venue_id, m\.item_id, m\.price\)/g, ', m.price')
    // somma totale
    .replace(/public\.kitchen_menu_effective_price\(m\.venue_id, m\.item_id, m\.price\)/g, 'm.price');
}

const new5 = () => fn(executable, SIG5);
const newV2 = () => fn(executable, SIG_V2);
const old5 = () => {
  const s = read('20260923130000_kitchen_service_state_v1.sql');
  return fn(s.slice(s.indexOf(SIG5)), SIG5); // la definizione a 5 argomenti (la prima ha 4)
};
const oldV2 = () => fn(read('20261012100000_kitchen_online_payment_lifecycle_rpc_v1.sql'), SIG_V2);

test('header: gate di Eros, nessun apply automatico, rollback citato', () => {
  assert.match(src, /NON applicare senza gate di Eros/);
  assert.match(src, /supabase\/rollback\/20261210120000_kitchen_menu_price_promo_vigilia_v1_rollback\.sql/);
});

test('tabella promo: colonne, chiave, CHECK, FK al catalogo', () => {
  assert.match(executable, /CREATE TABLE IF NOT EXISTS public\.kitchen_menu_price_promos \(/);
  assert.match(executable, /promo_price numeric\(10,2\) NOT NULL CHECK \(promo_price > 0\)/);
  assert.match(executable, /PRIMARY KEY \(venue_id, item_id, starts_at\)/);
  assert.match(executable, /CHECK \(ends_at > starts_at\)/);
  assert.match(
    executable,
    /FOREIGN KEY \(venue_id, item_id\) REFERENCES public\.kitchen_menu_items \(venue_id, item_id\) ON DELETE CASCADE/,
  );
});

test('riga promo: una sola, solo item-067 a 6.00, finestre Europe/Rome [24/12, 25/12)', () => {
  const insert = executable.slice(
    executable.indexOf('INSERT INTO public.kitchen_menu_price_promos'),
    executable.indexOf('ON CONFLICT (venue_id, item_id, starts_at) DO NOTHING;'),
  );
  assert.ok(insert.length > 0, 'INSERT promo presente');
  assert.equal((executable.match(/INSERT INTO public\.kitchen_menu_price_promos/g) || []).length, 1);
  assert.match(insert, /'walrus-main', 'item-067', 6\.00,/);
  assert.match(insert, /timezone\('Europe\/Rome', '2026-12-24 00:00:00'::timestamp\),/);
  assert.match(insert, /timezone\('Europe\/Rome', '2026-12-25 00:00:00'::timestamp\),/);
  assert.equal((insert.match(/item-\d+/g) || []).join(','), 'item-067');
  assert.equal((insert.match(/VALUES \(/g) || []).length, 1, 'una sola riga VALUES');
});

test('RLS attiva e REVOKE su tabella e funzione per PUBLIC/anon/authenticated', () => {
  assert.match(executable, /ALTER TABLE public\.kitchen_menu_price_promos ENABLE ROW LEVEL SECURITY;/);
  for (const role of ['PUBLIC', 'anon', 'authenticated']) {
    assert.match(executable, new RegExp(`REVOKE ALL ON TABLE public\\.kitchen_menu_price_promos FROM ${role};`), `tabella ${role}`);
    assert.match(
      executable,
      new RegExp(`REVOKE ALL ON FUNCTION public\\.kitchen_menu_effective_price\\(text, text, numeric, timestamptz\\) FROM ${role};`),
      `funzione ${role}`,
    );
  }
  assert.doesNotMatch(executable, /GRANT [^;]*kitchen_menu_price_promos/);
  assert.doesNotMatch(executable, /GRANT [^;]*kitchen_menu_effective_price/);
  assert.doesNotMatch(executable, /CREATE POLICY[^;]*kitchen_menu_price_promos/);
});

test('kitchen_menu_effective_price: finestra [starts_at, ends_at), fallback al prezzo base, search_path fisso', () => {
  const f = fn(executable, 'CREATE OR REPLACE FUNCTION public.kitchen_menu_effective_price(');
  assert.match(f, /p_at timestamptz DEFAULT now\(\)/);
  assert.match(f, /STABLE/);
  assert.match(f, /SET search_path TO 'public', 'pg_temp'/);
  assert.match(f, /p_at >= p\.starts_at/);
  assert.match(f, /p_at < p\.ends_at/);
  assert.match(f, /p_base_price\s*\)/);
});

test('RPC 5 argomenti e v2: prezzo effettivo nel sum e nell\'INSERT righe, guard price_changed', () => {
  for (const [nome, body] of [['5-arg', new5()], ['v2', newV2()]]) {
    assert.match(body, /SELECT sum\(line\.quantity::numeric \* public\.kitchen_menu_effective_price\(m\.venue_id, m\.item_id, m\.price\)\)/, `${nome} sum`);
    const ins = body.slice(body.indexOf('INSERT INTO public.kitchen_order_items'));
    assert.match(ins, /public\.kitchen_menu_effective_price\(m\.venue_id, m\.item_id, m\.price\)\s*\n\s*FROM jsonb_to_recordset/, `${nome} insert righe`);
    assert.match(body, /RAISE EXCEPTION 'price_changed';/, `${nome} guard`);
    assert.match(body, /jsonb_typeof\(line\.price\) = 'number'/, `${nome} guard solo prezzi numerici`);
    assert.match(body, /SELECT 1 FROM public\.kitchen_menu_price_promos p/, `${nome} guard solo item con promo`);
    // il guard sta prima del sum (nessun ordine/contatore creato se scatta)
    assert.ok(body.indexOf("RAISE EXCEPTION 'price_changed'") < body.indexOf('SELECT sum('), `${nome} guard prima del totale`);
    assert.ok(body.indexOf("RAISE EXCEPTION 'price_changed'") < body.indexOf('kitchen_service_order_counters'), `${nome} guard prima del contatore`);
  }
});

test('nessun m.price "nudo" in sum/INSERT righe (resta solo nei controlli di catalogo e nei commenti)', () => {
  for (const [nome, body] of [['5-arg', new5()], ['v2', newV2()]]) {
    const code = strip(body);
    const sum = code.slice(code.indexOf('SELECT sum('), code.indexOf('INTO v_total'));
    assert.doesNotMatch(sum.replace(/kitchen_menu_effective_price\(m\.venue_id, m\.item_id, m\.price\)/g, ''), /m\.price/, `${nome} sum`);
    const ins = code.slice(code.indexOf('INSERT INTO public.kitchen_order_items'));
    const insStmt = ins.slice(0, ins.indexOf(';'));
    assert.doesNotMatch(insStmt.replace(/kitchen_menu_effective_price\(m\.venue_id, m\.item_id, m\.price\)/g, ''), /m\.price/, `${nome} insert`);
    // le uniche altre occorrenze: controllo NULL del catalogo e argomento della funzione effettiva
    const bare = code.replace(/kitchen_menu_effective_price\(m\.venue_id, m\.item_id, m\.price\)/g, '').match(/m\.price/g) || [];
    assert.equal(bare.length, 1, `${nome}: solo "m.price IS NULL" residuo`);
    assert.match(code, /WHERE m\.price IS NULL OR COALESCE\(a\.available, true\) = false/);
  }
});

test('tolte le due modifiche, i corpi coincidono con gli originali (20260923130000 5-arg, 20261012100000 v2)', () => {
  // testo grezzo (commenti inclusi): i commenti originali devono restare tutti
  assert.equal(revert(fn(src, SIG5)), old5(), '5-arg identica all\'originale');
  assert.equal(revert(fn(src, SIG_V2)), oldV2(), 'v2 identica all\'originale');
});

test('GRANT/REVOKE delle RPC come gli originali', () => {
  assert.match(executable, /REVOKE ALL ON FUNCTION public\.kitchen_customer_create_order\(text, text, text, jsonb, text\) FROM PUBLIC;/);
  assert.match(executable, /GRANT EXECUTE ON FUNCTION public\.kitchen_customer_create_order\(text, text, text, jsonb, text\) TO authenticated;/);
  assert.match(executable, /REVOKE ALL ON FUNCTION public\.kitchen_customer_create_order_v2\(text, text, text, jsonb, text, text, uuid\) FROM PUBLIC;/);
  assert.match(executable, /REVOKE EXECUTE ON FUNCTION public\.kitchen_customer_create_order_v2\(text, text, text, jsonb, text, text, uuid\) FROM anon;/);
  assert.match(executable, /GRANT EXECUTE ON FUNCTION public\.kitchen_customer_create_order_v2\(text, text, text, jsonb, text, text, uuid\) TO authenticated;/);
});

test('nessun DROP/ALTER/UPDATE/DELETE su tabelle esistenti; la v3 non viene ridefinita', () => {
  assert.doesNotMatch(executable, /\bDROP\b/i);
  assert.doesNotMatch(executable, /\bUPDATE\s+public\./i);
  assert.doesNotMatch(executable, /\bDELETE\s+FROM\b/i);
  const alters = executable.match(/ALTER TABLE [^\n]*/g) || [];
  assert.deepEqual(alters, ['ALTER TABLE public.kitchen_menu_price_promos ENABLE ROW LEVEL SECURITY;']);
  assert.doesNotMatch(executable, /kitchen_customer_create_order_v3/);
  assert.doesNotMatch(executable, /kitchen_orders\b.*(ALTER|SET)/);
});

test('rollback: transazione, corpi originali, DROP funzione e tabella', () => {
  assert.match(rollbackExec, /^\s*BEGIN;/m);
  assert.match(rollbackExec, /COMMIT;\s*$/);
  assert.equal(fn(rollback, SIG5), old5(), 'rollback 5-arg = originale');
  assert.equal(fn(rollback, SIG_V2), oldV2(), 'rollback v2 = originale');
  assert.doesNotMatch(strip(fn(rollbackExec, SIG5)), /kitchen_menu_effective_price|price_changed/);
  assert.doesNotMatch(strip(fn(rollbackExec, SIG_V2)), /kitchen_menu_effective_price|price_changed/);
  assert.match(rollbackExec, /DROP FUNCTION IF EXISTS public\.kitchen_menu_effective_price\(text, text, numeric, timestamptz\);/);
  assert.match(rollbackExec, /DROP TABLE IF EXISTS public\.kitchen_menu_price_promos;/);
  // le RPC vanno ripristinate PRIMA di eliminare funzione e tabella
  assert.ok(rollbackExec.indexOf('DROP FUNCTION') > rollbackExec.indexOf(SIG_V2));
  assert.ok(rollbackExec.indexOf('DROP TABLE') > rollbackExec.indexOf('DROP FUNCTION'));
});
