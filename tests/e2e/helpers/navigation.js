// Helper condivisi di navigazione per gli E2E.
//
// Perche' esiste: `/` rende CustomerKitchenEntry, che in un useEffect fa `location.replace("/kitchen")`
// (due volte in dev per StrictMode, src/main.jsx). `page.goto('/')` ritorna al `load` di `/` e il
// redirect parte subito dopo: la `page.evaluate` successiva trova il contesto distrutto
// ("Execution context was destroyed"). Chi ha bisogno solo di un origin su cui scrivere
// localStorage deve usare una pagina statica senza redirect.
// Il redirect di `/` resta coperto dai test dedicati (customer-kitchen-flow 1, smoke).

// Pagina statica dell'app, nessun redirect: stesso origin di tutto il resto.
export const SEED_ORIGIN_PATH = '/kitchen/privacy';

export async function gotoSeedOrigin(page) {
  await page.goto(SEED_ORIGIN_PATH);
}
