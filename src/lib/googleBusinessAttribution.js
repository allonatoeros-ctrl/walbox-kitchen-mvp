export const statisticsChoiceKey = 'walbox:statistics-choice-v1';
const contextKey = 'walbox:statistics-context-v1';
const day = 24 * 60 * 60 * 1000;
// Version of the notice and controls shown when the user opts in.
export const statisticsNoticeVersion = 'google-business-v1';
const campaign = { utm_source: 'google', utm_medium: 'organic', utm_campaign: 'google_business_profile' };

export function googleBusinessPlacement(search) {
  const query = new URLSearchParams(search);
  const content = query.get('utm_content');
  if (!['website', 'menu'].includes(content) || query.getAll('utm_content').length !== 1) return null;
  return Object.entries(campaign).every(([key, value]) => query.getAll(key).length === 1 && query.get(key) === value)
    ? content : null;
}

export function statisticsChoice(browser = window) {
  try {
    const entry = JSON.parse(browser.localStorage.getItem(statisticsChoiceKey));
    return entry?.expires > Date.now() && ['accept', 'reject'].includes(entry.value) ? entry.value : null;
  } catch {
    return null;
  }
}

export function setStatisticsChoice(value, browser = window) {
  if (!['accept', 'reject'].includes(value)) return;
  try {
    // Keep the preference so a refusal does not prompt again on every visit.
    browser.localStorage.setItem(statisticsChoiceKey, JSON.stringify({ value, expires: Date.now() + 180 * day }));
  } catch {
    // Without permission to persist the choice, analytics stays disabled.
  }
  if (value === 'reject') clearStatisticsContext(browser);
}

export function clearStatisticsContext(browser = window) {
  try {
    browser.sessionStorage.removeItem(contextKey);
  } catch {
    // An inaccessible context cannot be used to record analytics.
  }
}

function readContext(browser) {
  if (statisticsChoice(browser) !== 'accept') return null;
  try {
    const context = JSON.parse(browser.sessionStorage.getItem(contextKey));
    if (context?.expires > Date.now() && ['website', 'menu'].includes(context.placement)) return context;
    if (context) browser.sessionStorage.removeItem(contextKey);
  } catch {
    // A missing or inaccessible preference must not affect ordering.
  }
  return null;
}

export function readGoogleBusinessAttribution(browser = window) {
  const context = readContext(browser);
  return context ? { ...campaign, utm_content: context.placement, notice_version: statisticsNoticeVersion } : null;
}

export function beginGoogleBusinessVisit(placement, browser = window) {
  if (!placement || statisticsChoice(browser) !== 'accept') return;
  try {
    if (readContext(browser)?.placement === placement) return;
    browser.sessionStorage.setItem(contextKey, JSON.stringify({ placement, expires: Date.now() + day }));
  } catch {
    // Attribution is optional.
  }
}

export function trackGoogleBusinessEvent(record, event, browser = window) {
  const context = readContext(browser);
  if (!context || context[event]) return Promise.resolve();
  try {
    // Mark before the request. Retrying ambiguous requests would inflate counts.
    browser.sessionStorage.setItem(contextKey, JSON.stringify({ ...context, [event]: true }));
  } catch {
    return Promise.resolve();
  }
  return Promise.resolve().then(() => {
    if (statisticsChoice(browser) !== 'accept') return;
    return record({
      p_attribution: { ...campaign, utm_content: context.placement, notice_version: statisticsNoticeVersion },
      p_event: event,
    });
  }).catch(() => {});
}

export function finishGoogleBusinessCheckout(attribution, browser = window) {
  if (!attribution) return;
  try {
    const context = readContext(browser);
    if (context) browser.sessionStorage.setItem(contextKey, JSON.stringify({ ...context, begin_checkout: false }));
  } catch {
    // Attribution is optional.
  }
}

export async function createGoogleBusinessOrder(client, orderRpc, args, attribution) {
  if (attribution) {
    const result = await client.rpc('kitchen_customer_create_attributed_order', {
      ...args, p_attribution: attribution, p_pickup_slot: args.p_pickup_slot ?? null,
    });
    if (result.error?.code !== 'PGRST202') return result;
  }
  return client.rpc(orderRpc, args);
}
