const storageKey = 'walbox:google-business-attribution';
const campaign = {
  utm_source: 'google',
  utm_medium: 'organic',
  utm_campaign: 'google_business_profile',
};
const contentValues = ['website', 'menu'];

export function readGoogleBusinessAttribution(browser = window) {
  try {
    const store = browser.sessionStorage;
    const saved = JSON.parse(store.getItem(storageKey) || 'null');
    const query = new URLSearchParams(browser.location.search);
    const content = query.get('utm_content');
    const tagged = contentValues.includes(content)
      && Object.entries(campaign).every(([key, value]) => query.get(key) === value)
      && [...Object.keys(campaign), 'utm_content'].every((key) => query.getAll(key).length === 1);

    if (saved && contentValues.includes(saved.utm_content) && (!tagged || saved.utm_content === content)) {
      return { ...campaign, utm_content: saved.utm_content, visit_id: saved.visit_id };
    }
    if (!tagged) return null;
    const attribution = { ...campaign, utm_content: content, visit_id: browser.crypto.randomUUID() };
    store.setItem(storageKey, JSON.stringify(attribution));
    return attribution;
  } catch {
    return null;
  }
}

export function trackGoogleBusinessEvent(client, event, browser = window) {
  const attribution = readGoogleBusinessAttribution(browser);
  if (!attribution) return Promise.resolve();

  return Promise.resolve().then(() => {
    let eventId = attribution.visit_id;
    if (event === 'begin_checkout') {
      const key = `${storageKey}:checkout:${attribution.visit_id}`;
      eventId = browser.sessionStorage.getItem(key) || browser.crypto.randomUUID();
      browser.sessionStorage.setItem(key, eventId);
    }
    return client.rpc('kitchen_google_business_record_event', {
      p_attribution: attribution,
      p_event: event,
      p_event_id: eventId,
    });
  }).catch(() => {});
}

export function finishGoogleBusinessCheckout(attribution, browser = window) {
  if (!attribution) return;
  try {
    browser.sessionStorage.removeItem(`${storageKey}:checkout:${attribution.visit_id}`);
  } catch {
    // Browser storage is optional.
  }
}

export async function createGoogleBusinessOrder(client, orderRpc, args, attribution) {
  if (attribution) {
    const result = await client.rpc('kitchen_customer_create_attributed_order', {
      ...args,
      p_attribution: attribution,
      p_pickup_slot: args.p_pickup_slot ?? null,
    });
    // A missing RPC is rejected before a database transaction starts.
    if (result.error?.code !== 'PGRST202') return result;
  }
  return client.rpc(orderRpc, args);
}
