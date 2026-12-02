// 20261202120000_kitchen_natale_panettoni_v2.test.js — NATALE panettoni v2 (5 gusti x 2 formati).
//
// Verifica statica sul sorgente SQL (nessuna connessione DB): 10 prodotti con i prezzi di Nico (02/12),
// vecchi 3 panettoni ritirati con available = false (mai cancellati), migration solo-dati e idempotente.
//
// Eseguire a mano: node --test supabase/migrations/20261202120000_kitchen_natale_panettoni_v2.test.js
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const src = readFileSync(join(__dirname, '20261202120000_kitchen_natale_panettoni_v2.sql'), 'utf8');
const executable = src.split('\n').filter((line) => !line.trim().startsWith('--')).join('\n');

const GUSTI = [
  ['tradizionale', 'Tradizionale'],
  ['tre-cioccolati', 'Ai tre cioccolati'],
  ['sacher', 'Sacher'],
  ['caramello-salato', 'Caramello salato'],
  ['cioccolato-pere', 'Cioccolato e pere'],
];
const FORMATI = [['500', '500 g', 18.5], ['1kg', '1 kg', 27]];
const OLD_IDS = ['natale-panettone-classico', 'natale-panettone-pistacchio', 'natale-panettone-mirtilli'];

const EXPECTED = {};
for (const [slug, label] of GUSTI) {
  for (const [suffix, size, price] of FORMATI) {
    EXPECTED[`natale-panettone-${slug}-${suffix}`] = { name: `Panettone ${label} ${size}`, price };
  }
}

function catalogRows() {
  const block = executable.match(/INSERT INTO public\.kitchen_menu_items[\s\S]*?ON CONFLICT/)[0];
  return [...block.matchAll(/\(\s*'([^']+)'\s*,\s*'([^']+)'\s*,\s*'((?:[^']|'')*)'\s*,\s*([0-9]+\.[0-9]{2})\s*\)/g)]
    .map((m) => ({ venue: m[1], id: m[2], name: m[3], price: Number(m[4]) }));
}

test('catalogo: 10 prodotti walrus-natale, 5 gusti x 2 formati, nomi e prezzi di Nico', () => {
  const rows = catalogRows();
  assert.equal(rows.length, 10);
  assert.ok(rows.every((r) => r.venue === 'walrus-natale'));
  assert.equal(new Set(rows.map((r) => r.id)).size, 10, 'item_id univoci');
  assert.deepEqual(
    Object.fromEntries(rows.map((r) => [r.id, { name: r.name, price: r.price }])),
    EXPECTED,
  );
  assert.equal(rows.filter((r) => r.price === 18.5).length, 5);
  assert.equal(rows.filter((r) => r.price === 27).length, 5);
});

test('catalogo: upsert idempotente su (venue_id, item_id), nessun id vecchio tra i nuovi', () => {
  assert.match(executable, /ON CONFLICT \(venue_id, item_id\) DO UPDATE\s+SET name = EXCLUDED\.name, price = EXCLUDED\.price/);
  for (const id of OLD_IDS) {
    const block = executable.match(/INSERT INTO public\.kitchen_menu_items[\s\S]*?ON CONFLICT/)[0];
    assert.ok(!block.includes(id), `${id} non va reinserito nel catalogo`);
  }
});

test('vecchi panettoni: marcati available = false in kitchen_menu_availability, mai cancellati', () => {
  const block = executable.match(/INSERT INTO public\.kitchen_menu_availability[\s\S]*?ON CONFLICT[\s\S]*?;/)[0];
  const rows = [...block.matchAll(/\(\s*'([^']+)'\s*,\s*'([^']+)'\s*,\s*(true|false)\s*\)/g)]
    .map((m) => ({ venue: m[1], id: m[2], available: m[3] }));
  assert.deepEqual(rows.map((r) => r.id).sort(), [...OLD_IDS].sort());
  assert.ok(rows.every((r) => r.venue === 'walrus-natale' && r.available === 'false'));
  assert.match(block, /ON CONFLICT \(venue_id, item_id\) DO UPDATE\s+SET available = false/);
  assert.doesNotMatch(executable, /\bDELETE\s+FROM\b|\bTRUNCATE\b/i);
});

test('solo dati: nessun DDL, nessuna funzione, nessuna policy, nessun grant', () => {
  assert.doesNotMatch(executable, /\b(CREATE|ALTER|DROP)\s+(TABLE|FUNCTION|POLICY|TRIGGER|INDEX|COLUMN)/i);
  assert.doesNotMatch(executable, /\b(GRANT|REVOKE)\b/i);
  const statements = executable.split(';').map((s) => s.trim()).filter(Boolean);
  assert.equal(statements.length, 2);
  assert.ok(statements.every((s) => /^INSERT INTO public\.kitchen_menu_(items|availability)/.test(s)));
});

test('header: fonte, rollback e stato "non applicata" presenti', () => {
  assert.match(src, /Nico/);
  assert.match(src, /ROLLBACK/);
  assert.match(src, /NOT APPLIED TO REMOTE/);
});
