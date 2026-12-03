// 20261203150000_kitchen_menu_items_add_special_dolci_v1.test.js — CATALOG AUTHORITY TEST per item-067..074.
//
// Verifica statica sul sorgente SQL (nessuna connessione DB), stesso stile della migration Garpez.
// Garantisce che le 8 righe server (SPECIAL, DOLCI, 2 CONTORNI) coincidano con kitchenMockData.js
// e che la migration sia additiva e idempotente.
//
// Eseguire a mano: node --test supabase/migrations/20261203150000_kitchen_menu_items_add_special_dolci_v1.test.js
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { kitchenMenuItems } from '../../src/data/kitchenMockData.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const src = readFileSync(join(__dirname, '20261203150000_kitchen_menu_items_add_special_dolci_v1.sql'), 'utf8');

const NEW_IDS = ['item-067', 'item-068', 'item-069', 'item-070', 'item-071', 'item-072', 'item-073', 'item-074'];

// Solo le istruzioni eseguibili: esclude i commenti `--` (incluse le VERIFICHE manuali).
const statements = src
  .split('\n')
  .filter((line) => !line.trim().startsWith('--'))
  .join('\n')
  .split(';')
  .map((s) => s.trim())
  .filter(Boolean);

test('una sola istruzione eseguibile: INSERT ... ON CONFLICT, nessun DDL né DELETE', () => {
  assert.equal(statements.length, 1);
  assert.match(statements[0], /^INSERT INTO public\.kitchen_menu_items/i);
  assert.match(statements[0], /ON CONFLICT \(venue_id, item_id\) DO UPDATE/i);
  assert.doesNotMatch(src, /\b(CREATE|ALTER|DROP|GRANT|REVOKE)\b\s+(TABLE|FUNCTION|POLICY|INDEX|TRIGGER|EXECUTE|ALL|SELECT)/i);
  assert.doesNotMatch(statements[0], /\bDELETE\b/i);
});

test('inserisce esattamente item-067..074 e ogni riga coincide con kitchenMockData.js (nome, prezzo)', () => {
  const rows = [...statements[0].matchAll(/\('walrus-main',\s*'(item-\d+)',\s*'((?:[^']|'')*)',\s*([\d.]+)\)/g)];
  assert.deepEqual(rows.map((r) => r[1]), NEW_IDS);
  for (const [, id, rawName, price] of rows) {
    const item = kitchenMenuItems.find((i) => i.id === id);
    assert.ok(item, `${id} deve esistere nel catalogo cliente`);
    assert.equal(rawName.replace(/''/g, "'"), item.name, `name divergente per ${id}`);
    assert.equal(Number(price), item.price, `price divergente per ${id}`);
  }
});

test('categorie e foto dei nuovi item: special/dolci/contorni, nessun combo Fallo Pesante', () => {
  const byId = Object.fromEntries(kitchenMenuItems.map((i) => [i.id, i]));
  assert.deepEqual(['item-067', 'item-068', 'item-069'].map((id) => byId[id].category), ['special', 'special', 'special']);
  assert.deepEqual(['item-070', 'item-071', 'item-072'].map((id) => byId[id].category), ['dolci', 'dolci', 'dolci']);
  assert.deepEqual(['item-073', 'item-074'].map((id) => byId[id].category), ['contorni', 'contorni']);
  // Box Cotechino: foto arrivata il 2026-12-03, ora tutti gli item nuovi hanno la foto.
  for (const id of NEW_IDS) assert.ok(byId[id].image, `${id} senza foto`);
});

test('non tocca righe esistenti: nessun id fuori da item-067..074 e Patate al Forno (item-058) invariata', () => {
  assert.doesNotMatch(statements[0], /item-058/);
  const ids = [...statements[0].matchAll(/'(item-\d+)'/g)].map((m) => m[1]);
  assert.deepEqual([...new Set(ids)], NEW_IDS);
});
