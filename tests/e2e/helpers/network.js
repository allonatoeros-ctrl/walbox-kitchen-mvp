// Mock di rete condivisi: rendono i test indipendenti dallo stato dell'ambiente (Supabase locale
// raggiungibile o no).

/** Simula lo stato servizio del DB (cucina aperta/chiusa) per le letture di kitchen_service_state.
 *  Senza mock lo stato vero (migration: APERTA) sovrascrive la cache locale del test. */
export async function mockKitchenServiceState(page, isOpen) {
  await page.route('**/rest/v1/kitchen_service_state*', (route) => {
    if (route.request().method() !== 'GET') return route.continue();
    const row = { is_open: isOpen };
    const wantsObject = (route.request().headers().accept || '').includes('vnd.pgrst.object');
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(wantsObject ? row : [row]),
    });
  });
}

/** Annullo ordine staff: risposta del server come farebbe /api/kitchen-cancel-with-payment-check
 *  (mai l'endpoint vero). */
export async function mockCancelWithPaymentCheck(page) {
  await page.route('**/api/kitchen-cancel-with-payment-check', async (route) => {
    const body = route.request().postDataJSON();
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        outcome: 'cancelled',
        order: {
          id: body?.order_id,
          status: 'cancelled',
          cancel_reason: body?.reason ?? null,
          cancelled_at: new Date().toISOString(),
        },
      }),
    });
  });
}
