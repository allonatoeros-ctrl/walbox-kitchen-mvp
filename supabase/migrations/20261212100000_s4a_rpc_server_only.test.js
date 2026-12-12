// 20261212100000_s4a_rpc_server_only.test.js — S4a.
//
// Verifica statica sul sorgente SQL: 10 RPC server-only chiuse a PUBLIC/anon/authenticated e aperte a
// service_role; nessuna RPC chiamata da client (src/ o supabaseAsStaff) e' toccata; solo REVOKE/GRANT.
// Verifica anche sul codice: le RPC ristrette sono chiamate solo con supabaseAdmin in api/ e mai da src/.
// Scenari runtime con ruoli reali: tests/db/s4a/run-s4a-sql.sh (DB locale).
//
// Eseguire a mano: node --test supabase/migrations/20261212100000_s4a_rpc_server_only.test.js
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '../..');
const src = readFileSync(join(__dirname, '20261212100000_s4a_rpc_server_only.sql'), 'utf8');
const executable = src.split('\n').filter((line) => !line.trim().startsWith('--')).join('\n');
const statements = executable.split(';').map((s) => s.replace(/\s+/g, ' ').trim()).filter(Boolean);

const SERVER_ONLY = [
  'kitchen_payment_webhook_ingest(text, text, boolean, jsonb)',
  'kitchen_payment_attempt_claim_checkout(uuid)',
  'kitchen_payment_attempt_set_provider_ref(uuid, text)',
  'kitchen_payment_refund_claim_provider_call(uuid)',
  'kitchen_payment_refund_confirm(uuid, text, jsonb)',
  'kitchen_payment_refund_fail(uuid, text, jsonb)',
  'kitchen_payment_confirm(uuid, text, jsonb)',
  'kitchen_order_mark_payment_abandoned(text)',
  'kitchen_order_log_online_abandon_stuck(text, text)',
  'kitchen_order_switch_to_counter_system(text, uuid)',
];
const NAMES = SERVER_ONLY.map((s) => s.slice(0, s.indexOf('(')));

// Chiamate con il JWT del cliente o dello staff: NON devono comparire nella migration.
const CLIENT_CALLED = [
  'is_staff_for_venue', 'kitchen_payment_refund(', 'kitchen_order_cancel_with_payment_attempt',
  'kitchen_payment_attempt_close_unpaid', 'kitchen_payment_record_counter', 'kitchen_reconciliation_resolve',
  'kitchen_customer_create_order', 'kitchen_payment_attempt_start', 'kitchen_push_subscription_claim',
  'kitchen_promo_pass_redeem_for_order', 'kitchen_natale_', 'kitchen_payment_record_cash', 'kitchen_order_cancel(',
  // ramo staff nel corpo + chiamata staff nel test K6 P8-2f: non dimostrata server-only
  'kitchen_payment_fail(',
];

function walk(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else if (/\.(js|jsx|mjs|ts)$/.test(name) && !/\.test\./.test(name)) out.push(p);
  }
  return out;
}

test('header: locale, rollback, decisione di Eros', () => {
  assert.match(src, /LOCAL BUILD ONLY — NOT APPLIED TO REMOTE\. Apply = decisione di Eros/);
  assert.match(src, /ROLLBACK: ai-ops\/current\/S4A_rollback\.sql/);
});

test('10 firme: revoke da PUBLIC, anon, authenticated e grant a service_role', () => {
  for (const fn of SERVER_ONLY) {
    assert.ok(statements.includes(`REVOKE EXECUTE ON FUNCTION public.${fn} FROM PUBLIC, anon, authenticated`), `revoke ${fn}`);
    assert.ok(statements.includes(`GRANT EXECUTE ON FUNCTION public.${fn} TO service_role`), `grant ${fn}`);
  }
});

test('solo REVOKE/GRANT EXECUTE, 2 statement per firma, nessun DROP/ALTER/CREATE', () => {
  assert.equal(statements.length, SERVER_ONLY.length * 2);
  for (const s of statements) {
    assert.match(s, /^(REVOKE EXECUTE ON FUNCTION public\.[a-z_]+\([a-z, ]*\) FROM PUBLIC, anon, authenticated|GRANT EXECUTE ON FUNCTION public\.[a-z_]+\([a-z, ]*\) TO service_role)$/, s);
  }
  assert.doesNotMatch(executable, /\b(DROP|ALTER|CREATE|UPDATE|DELETE|INSERT|TRUNCATE)\b/i);
  assert.doesNotMatch(executable, /\bTO (authenticated|anon|PUBLIC)\b/);
});

test('nessuna RPC chiamata da client e toccata', () => {
  for (const name of CLIENT_CALLED) assert.ok(!executable.includes(name), name);
});

test('codice: le RPC ristrette non sono chiamate da src/ ne da supabase/functions/', () => {
  const files = [...walk(join(ROOT, 'src')), ...walk(join(ROOT, 'supabase/functions'))];
  for (const f of files) {
    const text = readFileSync(f, 'utf8');
    for (const name of NAMES) assert.ok(!new RegExp(`rpc\\(\\s*['"\`]${name}['"\`]`).test(text), `${name} chiamata in ${f}`);
  }
});

test('codice: in api/ le RPC ristrette sono chiamate solo con supabaseAdmin', () => {
  let seen = 0;
  for (const f of walk(join(ROOT, 'api'))) {
    const text = readFileSync(f, 'utf8');
    for (const m of text.matchAll(/(\w+)\.rpc\(\s*['"`]([a-z0-9_]+)['"`]/g)) {
      if (!NAMES.includes(m[2])) continue;
      seen += 1;
      assert.equal(m[1], 'supabaseAdmin', `${m[2]} chiamata con ${m[1]} in ${f}`);
    }
  }
  assert.ok(seen >= NAMES.length, `attese almeno ${NAMES.length} chiamate, trovate ${seen}`);
});
