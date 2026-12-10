// Guardia anti-produzione condivisa dagli harness E2E (config Playwright e script e2e-*).
// Una sola definizione di "URL Supabase locale", validata con il parser URL e non con regex/glob
// (la regex vecchia accettava es. http://127.0.0.1.evil.com o http://localhost@<host-produzione>).
//
// Uso da shell:  node scripts/e2e-local-guard.mjs url "$VITE_SUPABASE_URL"   -> exit 0 ok, 3 rifiutato
//                node scripts/e2e-local-guard.mjs env                        -> controlla il ref di produzione nelle env
import { fileURLToPath } from 'node:url';

export const PROD_REF = 'pcrqfdzipotprqtuemso';
const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);

export function isLocalSupabaseUrl(value) {
  if (typeof value !== 'string' || value.trim() === '' || value !== value.trim()) return false;
  let u;
  try {
    u = new URL(value);
  } catch {
    return false;
  }
  return (
    u.protocol === 'http:' &&
    LOCAL_HOSTS.has(u.hostname) &&
    u.port !== '' &&
    u.username === '' &&
    u.password === ''
  );
}

export function assertLocalSupabaseUrl(value) {
  if (!isLocalSupabaseUrl(value)) {
    throw new Error(`E2E_HARNESS_REFUSED: VITE_SUPABASE_URL non locale (${value || 'vuota'})`);
  }
}

export function assertNoProductionRef(env = process.env) {
  for (const [k, v] of Object.entries(env)) {
    if (typeof v === 'string' && v.includes(PROD_REF)) {
      throw new Error(`E2E_HARNESS_REFUSED: riferimento alla produzione (${PROD_REF}) nella variabile ${k}`);
    }
  }
}

export function assertNoBypass(env = process.env) {
  if (env.VITE_E2E_BYPASS_STAFF_AUTH) {
    throw new Error('E2E_HARNESS_REFUSED: VITE_E2E_BYPASS_STAFF_AUTH impostata (questo harness testa il guard reale)');
  }
}

/** Controlli comuni a tutti i config: URL locale + nessun ref di produzione. Ritorna url e anon key. */
export function localSupabaseEnv(env = process.env) {
  const url = env.VITE_SUPABASE_URL || '';
  assertLocalSupabaseUrl(url);
  assertNoProductionRef(env);
  return { url, anonKey: env.VITE_SUPABASE_ANON_KEY || '' };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [cmd, arg] = process.argv.slice(2);
  try {
    if (cmd === 'url') assertLocalSupabaseUrl(arg);
    else if (cmd === 'env') assertNoProductionRef(process.env);
    else throw new Error('uso: e2e-local-guard.mjs url <url> | env');
  } catch (e) {
    console.error(e.message);
    process.exit(3);
  }
}
