// 20261211090000_kitchen_orders_staff_update_columns_v1.test.js — FASE 0 / C2.
//
// Verifica statica sul sorgente SQL (nessuna connessione DB): lo staff aggiorna solo status, ready_at,
// staff_note; anon/authenticated non hanno piu' INSERT/UPDATE/DELETE/TRUNCATE di tabella su kitchen_orders.
// Scenari runtime: tests/db/fase0/run-fase0-sql.sh (DB locale).
//
// Eseguire a mano: node --test supabase/migrations/20261211090000_kitchen_orders_staff_update_columns_v1.test.js
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const src = readFileSync(join(__dirname, '20261211090000_kitchen_orders_staff_update_columns_v1.sql'), 'utf8');
const executable = src.split('\n').filter((line) => !line.trim().startsWith('--')).join('\n');
const statements = executable.split(';').map((s) => s.replace(/\s+/g, ' ').trim()).filter(Boolean);

test('header: locale, rollback, decisione di Eros', () => {
  assert.match(src, /LOCAL BUILD ONLY — NOT APPLIED TO REMOTE\. Apply = decisione di Eros/);
  assert.match(src, /COSA FA/);
  assert.match(src, /ROLLBACK/);
});

test('revoca INSERT/UPDATE/DELETE/TRUNCATE di tabella a PUBLIC, anon, authenticated', () => {
  for (const role of ['PUBLIC', 'anon', 'authenticated']) {
    assert.ok(
      statements.includes(`REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.kitchen_orders FROM ${role}`),
      `revoke da ${role}`,
    );
  }
});

test('grant UPDATE solo sulle 3 colonne scritte dallo staff', () => {
  const grants = statements.filter((s) => s.startsWith('GRANT'));
  assert.deepEqual(grants, ['GRANT UPDATE (status, ready_at, staff_note) ON TABLE public.kitchen_orders TO authenticated']);
});

test('nessuna colonna di soldi o identita torna scrivibile', () => {
  const grantLine = statements.find((s) => s.startsWith('GRANT')) ?? '';
  for (const col of ['total', 'discount_amount', 'payment_status', 'payment_method', 'paid_at', 'customer_id', 'venue_id', 'promo_code']) {
    assert.doesNotMatch(grantLine, new RegExp(`\\b${col}\\b`), `${col} non concessa`);
  }
});

test('non tocca policy, funzioni, trigger, dati', () => {
  assert.doesNotMatch(executable, /\b(POLICY|FUNCTION|TRIGGER|INSERT INTO|DELETE FROM|ALTER TABLE|DROP)\b/i);
  assert.doesNotMatch(executable, /service_role/);
});

test('allineamento app: supabaseUpdateOrder scrive solo colonne concesse', () => {
  const hook = readFileSync(join(__dirname, '../../src/hooks/useKitchenOrders.js'), 'utf8');
  const patches = [...hook.matchAll(/runOrderSync\([^,]+,\s*(\{[^}]*\}|patch)\)/g)].map((m) => m[1]);
  assert.ok(patches.length >= 3, 'chiamate runOrderSync trovate');
  assert.match(hook, /const patch = \{ status: newStatus, \.\.\.\(newStatus === 'ready' \? \{ ready_at: now \} : \{\}\) \};/);
  for (const p of patches.filter((x) => x !== 'patch')) {
    const keys = [...p.matchAll(/(\w+):/g)].map((m) => m[1]);
    for (const k of keys) assert.ok(['status', 'ready_at', 'staff_note'].includes(k), `colonna ${k} concessa`);
  }
});
