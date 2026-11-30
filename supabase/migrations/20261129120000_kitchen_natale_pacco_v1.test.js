// 20261129120000_kitchen_natale_pacco_v1.test.js — NATALE "COMPONI IL TUO PACCO" (F1).
//
// Verifica statica sul sorgente SQL (nessuna connessione DB): catalogo con prezzi brochure, migration
// additiva (nessun DROP, nessuna funzione/policy esistente toccata), RLS, grant, SECURITY DEFINER,
// delega alla v2, privacy sweep e job cron. Il comportamento runtime è in tests/db/natale-pacco/.
//
// Eseguire a mano: node --test supabase/migrations/20261129120000_kitchen_natale_pacco_v1.test.js
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const src = readFileSync(join(__dirname, '20261129120000_kitchen_natale_pacco_v1.sql'), 'utf8');
const executable = src.split('\n').filter((line) => !line.trim().startsWith('--')).join('\n');

const CREATE_SIG = 'public.kitchen_natale_create_order(text, text, jsonb, uuid, text)';
const PICKED_SIG = 'public.kitchen_natale_set_picked_up(text, boolean)';
const SWEEP_SIG = 'public.kitchen_natale_privacy_sweep()';

const EXPECTED = {
  'natale-panettone-classico': 23.0,
  'natale-panettone-pistacchio': 23.0,
  'natale-panettone-mirtilli': 23.0,
  'natale-prosecco-zardetto': 12.5,
  'natale-prosecco-masot': 13.0,
  'natale-timorasso-derthona': 17.0,
  'natale-verdicchio-marconi': 12.0,
  'natale-rosso-piceno': 12.0,
  'natale-negramaro-pietraluna': 12.0,
  'natale-polenta-bio': 5.5,
  'natale-lenticchie-brezzo': 5.0,
  'natale-brownies-birra': 6.5,
  'natale-acciughe': 5.0,
  'natale-riso-carnaroli': 6.0,
  'natale-salame-felino': 16.5,
  'natale-formaggio-case-viso': 18.5,
  'natale-birra-helles-buddy': 10.0,
  'natale-birra-bock-blaze': 10.0,
  'natale-birra-ipa-hoxie': 10.0,
};

function catalogRows() {
  const block = executable.match(/INSERT INTO public\.kitchen_menu_items[\s\S]*?ON CONFLICT/)[0];
  return [...block.matchAll(/\(\s*'([^']+)'\s*,\s*'([^']+)'\s*,\s*'((?:[^']|'')*)'\s*,\s*([0-9]+\.[0-9]{2})\s*\)/g)]
    .map((m) => ({ venue: m[1], id: m[2], name: m[3], price: Number(m[4]) }));
}

function functionBodies() {
  return [...executable.matchAll(/CREATE OR REPLACE FUNCTION\s+(public\.\w+)\s*\(([\s\S]*?)\$function\$;/g)];
}

test('catalogo: 19 righe walrus-natale con i prezzi esatti della brochure, somma 240.50', () => {
  const rows = catalogRows();
  assert.equal(rows.length, 19);
  assert.ok(rows.every((r) => r.venue === 'walrus-natale'));
  assert.deepEqual(Object.fromEntries(rows.map((r) => [r.id, r.price])), EXPECTED);
  assert.equal(new Set(rows.map((r) => r.id)).size, 19, 'item_id univoci');
  const total = rows.reduce((s, r) => s + Math.round(r.price * 100), 0);
  assert.equal(total, 24050);
  assert.match(executable, /ON CONFLICT \(venue_id, item_id\) DO UPDATE\s+SET name = EXCLUDED\.name, price = EXCLUDED\.price/);
});

test('additiva: nessun DROP TABLE/COLUMN/FUNCTION, nessun ALTER TABLE su tabelle esistenti', () => {
  assert.doesNotMatch(executable, /DROP\s+(TABLE|COLUMN|FUNCTION|TRIGGER|INDEX|CONSTRAINT)/i);
  assert.doesNotMatch(executable, /ALTER\s+TABLE\s+public\.kitchen_(orders|menu|service|staff|payments)/i);
  assert.doesNotMatch(executable, /\bDELETE\s+FROM\b|\bTRUNCATE\b/i);
});

test('funzioni: solo le 3 nuove kitchen_natale_*, nessun CREATE OR REPLACE di funzioni esistenti', () => {
  const names = functionBodies().map((m) => m[1]);
  assert.deepEqual(names.sort(), [
    'public.kitchen_natale_create_order',
    'public.kitchen_natale_privacy_sweep',
    'public.kitchen_natale_set_picked_up',
  ]);
  assert.equal((executable.match(/CREATE OR REPLACE FUNCTION/gi) || []).length, 3);
});

test('policy: solo policy con natale nel nome, nessuna policy esistente toccata', () => {
  const dropped = [...executable.matchAll(/DROP POLICY IF EXISTS\s+(\w+)\s+ON\s+([\w.]+)/gi)];
  const created = [...executable.matchAll(/CREATE POLICY\s+(\w+)\s+ON\s+([\w.]+)/gi)];
  assert.equal(created.length, 7);
  assert.equal(dropped.length, 7);
  for (const m of [...dropped, ...created]) assert.match(m[1], /natale/, `policy non natale: ${m[1]}`);
  assert.deepEqual(dropped.map((m) => m[1]).sort(), created.map((m) => m[1]).sort());
  assert.doesNotMatch(executable, /ALTER POLICY/i);
  // ogni policy sul catalogo/stato è SELECT-only e limitata al venue natale
  for (const t of ['kitchen_menu_items', 'kitchen_menu_availability', 'kitchen_service_state']) {
    const re = new RegExp(`CREATE POLICY \\w+ ON public\\.${t}\\s+FOR SELECT TO (anon|authenticated) USING \\(venue_id = 'walrus-natale'::text\\);`, 'g');
    assert.equal((executable.match(re) || []).length, 2, `${t}: policy anon + authenticated`);
  }
});

test('tabella kitchen_natale_pickups: RLS attiva, SELECT solo staff del venue, nessuna scrittura diretta', () => {
  assert.match(executable, /CREATE TABLE IF NOT EXISTS public\.kitchen_natale_pickups/);
  assert.match(executable, /ALTER TABLE public\.kitchen_natale_pickups ENABLE ROW LEVEL SECURITY;/);
  assert.match(executable, /CREATE POLICY staff_select_natale_pickups ON public\.kitchen_natale_pickups\s+FOR SELECT TO authenticated\s+USING \(is_staff_for_venue\(venue_id\)\);/);
  assert.match(executable, /REVOKE ALL ON TABLE public\.kitchen_natale_pickups FROM PUBLIC;/);
  assert.match(executable, /REVOKE ALL ON TABLE public\.kitchen_natale_pickups FROM anon;/);
  assert.match(executable, /REVOKE ALL ON TABLE public\.kitchen_natale_pickups FROM authenticated;/);
  assert.match(executable, /GRANT SELECT ON TABLE public\.kitchen_natale_pickups TO authenticated;/);
  assert.doesNotMatch(executable, /GRANT\s+(ALL|INSERT|UPDATE|DELETE)[^;]*kitchen_natale_pickups/i);
  assert.match(executable, /CHECK \(venue_id = 'walrus-natale'::text\)/);
  assert.match(executable, /phone ~ '\^\\\+\[1-9\]\[0-9\]\{7,14\}\$'/);
  assert.match(executable, /order_id\s+text NOT NULL REFERENCES public\.kitchen_orders\(id\) ON DELETE CASCADE/);
});

test('biglietto regalo: colonna gift_note con CHECK <= 200, nessun ALTER, nessun grant in piu\'', () => {
  const table = executable.match(/CREATE TABLE IF NOT EXISTS public\.kitchen_natale_pickups \([\s\S]*?\n\);/)[0];
  assert.match(table, /gift_note\s+text,/);
  assert.match(table, /CONSTRAINT kitchen_natale_pickups_gift_note_check CHECK \(gift_note IS NULL OR char_length\(gift_note\) <= 200\)/);
  assert.doesNotMatch(executable, /ALTER\s+TABLE\s+public\.kitchen_natale_pickups\s+ADD/i);
  // la firma a 4 parametri non resta in giro (grant/revoke/rollback)
  assert.doesNotMatch(src, /kitchen_natale_create_order\(text, text, jsonb, uuid\)/);
});

test('kitchen_service_state walrus-natale nasce CHIUSO (is_open false), senza sovrascrivere', () => {
  assert.match(executable, /INSERT INTO public\.kitchen_service_state \(venue_id, is_open\)\s+VALUES \('walrus-natale', false\)\s+ON CONFLICT \(venue_id\) DO NOTHING;/);
  assert.doesNotMatch(executable, /UPDATE public\.kitchen_service_state/i);
});

test('staff: copia membri walrus-main su walrus-natale senza sovrascrivere', () => {
  assert.match(executable, /INSERT INTO public\.kitchen_staff_members \(user_id, venue_id, role\)\s+SELECT m\.user_id, 'walrus-natale', m\.role[\s\S]*?WHERE m\.venue_id = 'walrus-main'\s+ON CONFLICT \(user_id, venue_id\) DO NOTHING;/);
});

test('grant funzioni: create_order e set_picked_up revocate a PUBLIC/anon e date ad authenticated', () => {
  for (const sig of [CREATE_SIG, PICKED_SIG]) {
    assert.ok(executable.includes(`REVOKE ALL ON FUNCTION ${sig} FROM PUBLIC;`), `REVOKE PUBLIC ${sig}`);
    assert.ok(executable.includes(`REVOKE EXECUTE ON FUNCTION ${sig} FROM anon;`), `REVOKE anon ${sig}`);
    assert.ok(executable.includes(`GRANT EXECUTE ON FUNCTION ${sig} TO authenticated;`), `GRANT authenticated ${sig}`);
    assert.ok(!executable.includes(`GRANT EXECUTE ON FUNCTION ${sig} TO anon`), `no GRANT anon ${sig}`);
  }
});

test('sweep privacy: revocato a PUBLIC, anon, authenticated e service_role (solo cron/postgres)', () => {
  assert.ok(executable.includes(`REVOKE ALL ON FUNCTION ${SWEEP_SIG} FROM PUBLIC;`));
  for (const role of ['anon', 'authenticated', 'service_role']) {
    assert.ok(executable.includes(`REVOKE EXECUTE ON FUNCTION ${SWEEP_SIG} FROM ${role};`), `REVOKE ${role}`);
  }
  assert.doesNotMatch(executable, /GRANT EXECUTE ON FUNCTION public\.kitchen_natale_privacy_sweep/i);
});

test('job cron kitchen-natale-privacy alle 04:47 sullo sweep', () => {
  assert.match(executable, /SELECT cron\.schedule\(\s*'kitchen-natale-privacy',\s*'47 4 \* \* \*',\s*\$\$SELECT public\.kitchen_natale_privacy_sweep\(\)\$\$\s*\);/);
  assert.doesNotMatch(executable, /CREATE EXTENSION/i);
});

test('tutte le funzioni nuove: SECURITY DEFINER con search_path fisso e guardia auth.uid()', () => {
  const fns = [...executable.matchAll(/CREATE OR REPLACE FUNCTION\s+public\.(\w+)[\s\S]*?\$function\$;/g)];
  assert.equal(fns.length, 3);
  for (const m of fns) {
    assert.match(m[0], /SECURITY DEFINER/, `${m[1]} SECURITY DEFINER`);
    assert.match(m[0], /SET search_path TO 'public', 'pg_temp'/, `${m[1]} search_path`);
  }
  const create = fns.find((m) => m[1] === 'kitchen_natale_create_order')[0];
  const picked = fns.find((m) => m[1] === 'kitchen_natale_set_picked_up')[0];
  assert.match(create, /IF auth\.uid\(\) IS NULL THEN\s+RAISE EXCEPTION 'customer_session_required'/);
  assert.match(picked, /IF auth\.uid\(\) IS NULL THEN\s+RAISE EXCEPTION 'staff_session_required'/);
  assert.match(picked, /IF NOT public\.is_staff_for_venue\('walrus-natale'\) THEN\s+RAISE EXCEPTION 'not_staff_for_venue'/);
});

test('RPC cliente: delega alla v2 con venue/corsia/ritiro fissi; validazioni nome e telefono', () => {
  const create = executable.match(/CREATE OR REPLACE FUNCTION public\.kitchen_natale_create_order[\s\S]*?\$function\$;/)[0];
  assert.match(create, /public\.kitchen_customer_create_order_v2\(\s*'walrus-natale', v_name, NULL, p_items, 'takeaway', 'online', p_client_request_id\s*\)/);
  assert.match(create, /RAISE EXCEPTION 'name_required'/);
  assert.match(create, /char_length\(v_name\) > 60 THEN\s+RAISE EXCEPTION 'name_too_long'/);
  assert.match(create, /p_phone IS NULL OR char_length\(p_phone\) > 40 THEN\s+RAISE EXCEPTION 'invalid_phone'/);
  assert.match(create, /v_phone LIKE '00%' THEN\s+v_phone := '\+' \|\| substr\(v_phone, 3\)/);
  assert.match(create, /v_phone := '\+39' \|\| v_phone/);
  assert.match(create, /v_phone !~ '\^\\\+\[1-9\]\[0-9\]\{7,14\}\$' THEN\s+RAISE EXCEPTION 'invalid_phone'/);
  assert.match(create, /ON CONFLICT \(order_id\) DO NOTHING/);
  // biglietto regalo: parametro opzionale, ripulito, max 200, salvato accanto al telefono
  assert.match(create, /p_gift_note text DEFAULT NULL\s*\)\s*RETURNS/);
  assert.match(create, /v_gift\s+text := nullif\(btrim\(coalesce\(p_gift_note, ''\), E' \\t\\r\\n'\), ''\)/);
  assert.match(create, /v_gift IS NOT NULL AND char_length\(v_gift\) > 200 THEN\s+RAISE EXCEPTION 'gift_note_too_long'/);
  assert.match(create, /INSERT INTO public\.kitchen_natale_pickups \(order_id, venue_id, phone, gift_note\)\s+VALUES \(v_order\.id, v_order\.venue_id, v_phone, v_gift\)/);
  assert.ok(create.indexOf("'gift_note_too_long'") < create.indexOf('kitchen_customer_create_order_v2'), 'biglietto validato PRIMA di creare l\'ordine');
  // il cliente non può scegliere venue/corsia/prezzi: nessun parametro li espone
  const sig = create.match(/kitchen_natale_create_order\(([\s\S]*?)\)\s*RETURNS/)[1];
  assert.doesNotMatch(sig, /venue|lane|price|fulfillment/i);
});

test('RPC staff: ritirato solo se pagato, idempotente, false azzera, venue fisso', () => {
  const picked = executable.match(/CREATE OR REPLACE FUNCTION public\.kitchen_natale_set_picked_up[\s\S]*?\$function\$;/)[0];
  assert.match(picked, /WHERE id = p_order_id AND venue_id = 'walrus-natale'\s+FOR UPDATE/);
  assert.match(picked, /RAISE EXCEPTION 'order_not_found'/);
  assert.match(picked, /payment_status IS DISTINCT FROM 'paid' THEN\s+RAISE EXCEPTION 'order_not_paid'/);
  assert.match(picked, /coalesce\(picked_up_at, now\(\)\)/);
  assert.match(picked, /RAISE EXCEPTION 'invalid_picked_up'/);
});

test('sweep privacy: telefono NULL dopo 30 giorni o ordine anonimizzato', () => {
  const sweep = executable.match(/CREATE OR REPLACE FUNCTION public\.kitchen_natale_privacy_sweep[\s\S]*?\$function\$;/)[0];
  assert.match(sweep, /SET phone = NULL, gift_note = NULL/);
  assert.match(sweep, /WHERE \(p\.phone IS NOT NULL OR p\.gift_note IS NOT NULL\)/);
  assert.match(sweep, /p\.created_at < now\(\) - interval '30 days'/);
  assert.match(sweep, /o\.nickname = 'anonimo'/);
});
