// kitchenMenuCopy.test.js — fix UX 2/3/4 del 2026-09-16.
//   2) immagini birra: mai croppate, contain, centrate
//   3) niente prezzo di listino nel dettaglio birra dentro il combo
//   4) niente grammature/pesi carne, customer-facing e staff-facing
// Eseguire a mano: node --test src/lib/kitchenMenuCopy.test.js
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { kitchenMenuItems, kitchenPesiMassimiCombos } from '../data/kitchenMockData.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const SRC = join(__dirname, '..');
const read = (rel) => readFileSync(join(SRC, rel), 'utf8');

function allSourceFiles(dir = SRC, acc = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) allSourceFiles(p, acc);
    else if (/\.(js|jsx)$/.test(e.name) && !/\.test\.js$/.test(e.name)) acc.push(p);
  }
  return acc;
}

// ── 2. IMMAGINI BIRRA ────────────────────────────────────────────────────────
test('ogni frame immagine birra usa contain: con cover di una bottiglia 1:2 se ne vedeva meta', () => {
  // Restyling hero: le birre sono schede `PosterCard`; il contain arriva dalla prop `photoFit`.
  const birre = read('components/kitchen/BirreSection.jsx');
  assert.match(birre, /photoFit="contain"/, 'BirreSection deve chiedere photoFit="contain"');
  assert.doesNotMatch(birre, /objectPosition=/, 'le bottiglie restano centrate (default 50% 50%)');
  const card = read('components/kitchen/PosterCard.jsx');
  assert.match(card, /objectPosition = '50% 50%'/, 'PosterCard centra la foto di default');
  assert.match(card, /objectFit: photoFit/, 'PosterCard deve applicare photoFit alla foto');
});

test('tutte e 6 le birre hanno un asset: nessuna cade sul placeholder', () => {
  const beers = kitchenMenuItems.filter((i) => i.category === 'birre' && i.tags?.includes('birre-v1'));
  assert.equal(beers.length, 6, 'Krombacher rimossa (2026-09-22): 6 bottiglie, non piu 7');
  for (const b of beers) assert.match(b.image ?? '', /^\/assets\/kitchen\/beers\/.+\.png$/, `${b.id} senza asset`);
});

// ── 3. COMBO FALLO PESANTE: nessun prezzo birra, nessuna scelta birra ────────
test('il combo non mostra alcun prezzo della birra inclusa', () => {
  const jsx = read('components/kitchen/PesiMassimiSection.jsx');
  assert.doesNotMatch(jsx, /a listino/);
  assert.doesNotMatch(jsx, /pm-beer-detail-listino/);
  assert.doesNotMatch(read('components/kitchen/PesiMassimiSection.css'), /pm-beer-detail-listino/);
});

// REGRESSION FIX (2026-09-22, correzione Eros): FALLO PESANTE include sempre `panino + Patate
// al Forno + 1 birra a scelta` tra le 6 bottiglie rimaste (Krombacher esclusa). Il selettore
// birra deve esserci, letto da `beerOptions` (prop), mai un id hardcoded nel componente.
test('il combo mostra il selettore birra (pillole, dettaglio, conferma)', () => {
  const jsx = read('components/kitchen/PesiMassimiSection.jsx');
  for (const needed of ['pm-beer-pill', 'pm-beer-detail', 'pm-beer-chosen', 'SCEGLI QUESTA BIRRA', 'beerOptions']) {
    assert.ok(jsx.includes(needed), `selettore birra mancante: ${needed}`);
  }
  // Contorno e birre arrivano entrambi da fuori (props), nessun id hardcoded nel componente.
  assert.match(jsx, /includedSide/);
  assert.doesNotMatch(jsx, /item-05\d/);
});

test('il sottotitolo del combo dice esattamente cosa c\'e dentro', () => {
  // Dal 2026-10-30 il MENU Pulled Pork sta di nuovo sul panino; un combo con `includesSide: false` (box) resterebbe supportato.
  for (const c of Object.values(kitchenPesiMassimiCombos)) {
    const want = c.includesSide === false ? 'BOX CON PATATE + DA BERE' : 'PANINO + DA BERE + PATATE AL FORNO';
    assert.equal(c.subtitle, want, `${c.id} ha il sottotitolo sbagliato`);
  }
});

test('il prezzo della birra resta nel catalogo e nella sezione BIRRE (rimosso solo dentro il combo)', () => {
  for (const b of kitchenMenuItems.filter((i) => i.category === 'birre')) {
    assert.equal(typeof b.price, 'number', `${b.id} ha perso il prezzo`);
  }
  assert.match(read('components/kitchen/BirreSection.jsx'), /price/);
});

// ── 4. GRAMMATURE / PESI CARNE ───────────────────────────────────────────────
const WEIGHT = /\b\d+\s?(g|gr|grammi|kg|hg)\b/i;

test('nessuna grammatura nei dati di menu che arrivano al cliente', () => {
  for (const item of kitchenMenuItems) {
    for (const field of ['name', 'description', 'ingredients', 'priceNote', 'detailCtaLabel']) {
      const v = item[field];
      if (typeof v !== 'string') continue;
      assert.doesNotMatch(v, WEIGHT, `${item.id}.${field} contiene una grammatura: "${v}"`);
    }
  }
});

test('nessuna grammatura nei combo FALLO PESANTE (nome/sottotitolo arrivano a cliente e comanda)', () => {
  for (const c of Object.values(kitchenPesiMassimiCombos)) {
    for (const field of ['name', 'subtitle']) {
      assert.doesNotMatch(c[field] ?? '', WEIGHT, `${c.id}.${field}: "${c[field]}"`);
    }
  }
});

test('le ricette non sono state cambiate: solo il peso e sparito', () => {
  const byId = new Map(kitchenMenuItems.map((i) => [i.id, i]));
  assert.equal(byId.get('item-009').ingredients, 'Carne · coleslaw · anelli di cipolla · salsa cheddar · maionese al pepe');
  assert.equal(byId.get('item-010').ingredients, 'Carne · cetriolo sott’aceto · cheddar · honey mustard');
  assert.equal(byId.get('item-011').ingredients, 'Brisket · provola affumicata · coleslaw · cetrioli sott’aceto · salsa BBQ');
  // prezzi invariati
  assert.equal(byId.get('item-009').price, 13.9);
  assert.equal(byId.get('item-010').price, 14.5);
  assert.equal(byId.get('item-011').price, 15);
});

// Eccezione voluta: il pacco di Natale vende panettoni per formato (500 g / 1 kg, Nico 02/12/2026).
// La regola "niente grammature" riguarda i pesi carne del menu pub, non il formato del prodotto.
const WEIGHT_ALLOWED = new Set(['lib/kitchenNatale.js', 'lib/kitchenNataleStaff.js']);

test('nessuna grammatura hardcoded nelle UI, ne customer ne staff', () => {
  const offenders = [];
  for (const file of allSourceFiles()) {
    if (WEIGHT_ALLOWED.has(file.slice(SRC.length + 1))) continue;
    const src = readFileSync(file, 'utf8');
    for (const line of src.split('\n')) {
      const clean = line.replace(/^\s*(\/\/|\*).*$/, '');   // via i commenti
      if (!clean.trim()) continue;
      const m = clean.match(/['"`][^'"`]*\b\d+\s?(g|gr|grammi|kg|hg)\b[^'"`]*['"`]/i);
      if (m) offenders.push(`${file.replace(SRC, 'src')}: ${m[0]}`);
    }
  }
  assert.deepEqual(offenders, []);
});
