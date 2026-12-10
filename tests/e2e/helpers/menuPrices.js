// Prezzi e supplementi attesi dei MENU "Fallo Pesante", derivati dalla fonte dati dell'app e non
// copiati dai test:
//  - frontend: src/data/kitchenMockData.js (kitchenMenuItems, kitchenPesiMassimiCombos);
//  - server:   supabase/migrations/20261030150000_kitchen_menu_items_prezzi_menu_come_prima_v1.sql
//              (decisione Eros 2026-10-30: menu a 19/20/20, STESSO prezzo con birra o con bibita).
// La coerenza frontend <-> server e' verificata da menu-prices-server.spec.js (DB locale).
import { kitchenMenuItems, kitchenPesiMassimiCombos } from '../../../src/data/kitchenMockData.js';

export function menuItem(id) {
  const item = kitchenMenuItems.find((i) => i.id === id);
  if (!item) throw new Error(`item ${id} non in kitchenMenuItems`);
  return item;
}

/** MENU del panino `baseId` (item-009 Pulled Pork, item-010 Pastrami, item-011 Brisket). */
export function combo(baseId) {
  const c = kitchenPesiMassimiCombos[baseId];
  if (!c) throw new Error(`nessun MENU per ${baseId}`);
  return c;
}

const round = (n) => Math.round(n * 100) / 100;

/** Come la UI cliente: intero senza decimali ("20 €"), altrimenti due decimali ("14,50 €"). */
export function fmt(n) {
  const v = round(n);
  return Number.isInteger(v) ? `${v} €` : `${v.toFixed(2).replace('.', ',')} €`;
}

/** Con decimali sempre, come sacco e barra in basso ("20,00 €"). */
export function fmtFixed(n) {
  return `${round(n).toFixed(2).replace('.', ',')} €`;
}

/** Formato cassa staff: "€ 20.00". */
export function fmtCassa(n) {
  return `€ ${round(n).toFixed(2)}`;
}

/** Supplemento del MENU rispetto al solo panino: variante piu' economica (bibita o birra) - prezzo panino. */
export function supplement(baseId) {
  const c = combo(baseId);
  const cheapest = c.softDrink ? Math.min(c.price, c.softDrink.price) : c.price;
  return round(cheapest - menuItem(baseId).price);
}

/** Extra della birra rispetto alla bibita nel MENU (prezzo birra - prezzo bibita), mai negativo. */
export function beerExtra(baseId) {
  const c = combo(baseId);
  return c.softDrink ? Math.max(0, round(c.price - c.softDrink.price)) : 0;
}
