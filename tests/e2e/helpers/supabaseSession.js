// Sessione Supabase finta nel localStorage del browser di test (nessun login vero, nessuna chiamata
// a /auth). Serve alle funzioni staff che chiamano supabase.auth.getSession() prima di un endpoint
// (es. annullo ordine: useKitchenOrders.cancelOrder) quando il bypass VITE_E2E_BYPASS_STAFF_AUTH
// salta solo il guard UI. Il server vero rifiuterebbe questo JWT: gli endpoint vanno mockati.
// Richiede di essere gia' su una pagina /kitchen* (stesso origin): usare gotoSeedOrigin.

export async function seedSupabaseSession(page) {
  const userId = '33333333-3333-3333-3333-333333333333';
  const nowSeconds = Math.floor(Date.now() / 1000);
  const expiresIn = 3600;
  const b64 = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64url');
  const accessToken = [
    b64({ alg: 'HS256', typ: 'JWT' }),
    b64({
      sub: userId, aud: 'authenticated', role: 'authenticated',
      iat: nowSeconds, exp: nowSeconds + expiresIn, is_anonymous: true,
    }),
    'e2e-not-a-real-signature',
  ].join('.');
  const session = {
    access_token: accessToken,
    token_type: 'bearer',
    expires_in: expiresIn,
    expires_at: nowSeconds + expiresIn,
    refresh_token: 'e2e-refresh-token',
    user: {
      id: userId, aud: 'authenticated', role: 'authenticated', email: '', phone: '',
      is_anonymous: true, app_metadata: {}, user_metadata: {}, identities: [],
      created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
    },
  };
  // Stessa storage key che @supabase/supabase-js v2 usa per il client dell'app:
  // `sb-<primo segmento dell'host di VITE_SUPABASE_URL>-auth-token` (es. `sb-127-auth-token` con
  // l'URL locale degli E2E). Seedarla qui evita di dover davvero autenticare il browser per
  // esercitare `supabase.auth.getSession()`.
  // Si aspetta una pagina /kitchen stabile (i test chiamano prima gotoSeedOrigin, senza redirect).
  await page.waitForURL(/\/kitchen/);
  await page.evaluate(({ s, key }) => {
    localStorage.setItem(key, JSON.stringify(s));
  }, { s: session, key: SUPABASE_AUTH_STORAGE_KEY });
}

const SUPABASE_AUTH_STORAGE_KEY = `sb-${new URL(globalThis.process?.env?.VITE_SUPABASE_URL || 'http://127.0.0.1:54321').hostname.split('.')[0]}-auth-token`;
