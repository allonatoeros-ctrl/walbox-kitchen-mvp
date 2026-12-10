#!/usr/bin/env node
// Crea SOLO sullo stack Supabase LOCALE due utenti di test per l'harness F-SEC-2 (guard staff reale):
//   - uno staff (riga in kitchen_staff_members, venue walrus-main, role staff)
//   - uno non-staff
// e salva per ciascuno uno storageState Playwright (sessione, non password) in una cartella FUORI dal repo.
//
// Uso: node scripts/e2e-local-users.mjs <cartella-output-fuori-dal-repo>
//   richiede VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY locali (eval "$(scripts/e2e-local-stack.sh env)").
// Stampa solo i percorsi (FSEC2_STORAGE_STATE=..., FSEC2_NONSTAFF_STORAGE_STATE=...).
// La service role locale viene letta da `supabase status -o env`, usata in memoria e MAI stampata/salvata.
// Le password sono casuali, usate solo per il login e mai salvate. Email @example.test, inventate.
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertLocalSupabaseUrl, assertNoProductionRef } from './e2e-local-guard.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WORK = process.env.E2E_LOCAL_WORKDIR || path.join(os.homedir(), '.walbox-e2e-local');
const SB_VERSION = '3.6.0'; // stessa versione di scripts/e2e-local-stack.sh
const APP_ORIGIN = 'http://127.0.0.1:5194'; // porta dedicata di playwright.fsec2.config.js
const VENUE = 'walrus-main';

function fail(msg) {
  console.error(`E2E_USERS_FALLITO: ${msg}`);
  process.exit(3);
}

const apiUrl = process.env.VITE_SUPABASE_URL || '';
const anonKey = process.env.VITE_SUPABASE_ANON_KEY || '';
try {
  assertLocalSupabaseUrl(apiUrl);
  assertNoProductionRef(process.env);
} catch (e) {
  fail(e.message);
}
if (!anonKey) fail('VITE_SUPABASE_ANON_KEY mancante (stack spento? lancia scripts/e2e-local-stack.sh start)');

const outDirArg = process.argv[2];
if (!outDirArg) fail('uso: e2e-local-users.mjs <cartella-output>');
mkdirSync(outDirArg, { recursive: true });
const outDir = realpathSync(outDirArg);
const rootReal = realpathSync(ROOT);
if (outDir === rootReal || outDir.startsWith(rootReal + path.sep)) {
  fail('la cartella di output deve stare FUORI dal repo (contiene sessioni)');
}

// Service role dallo stack locale (non da env/file del repo). Mai stampata.
let statusOut;
try {
  statusOut = execFileSync('npx', ['--yes', `supabase@${SB_VERSION}`, 'status', '-o', 'env'], {
    cwd: WORK,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  });
} catch {
  fail('stack locale non attivo (supabase status fallito): lancia scripts/e2e-local-stack.sh start');
}
const grab = (name) => statusOut.match(new RegExp(`^${name}="?([^"\\n]*)"?$`, 'm'))?.[1] || '';
const statusApi = grab('API_URL');
const serviceKey = grab('SERVICE_ROLE_KEY');
if (!serviceKey) fail('SERVICE_ROLE_KEY non trovata nello status locale');
try {
  assertLocalSupabaseUrl(statusApi);
} catch {
  fail('API_URL dello stack non locale');
}
if (new URL(statusApi).origin !== new URL(apiUrl).origin) fail('VITE_SUPABASE_URL diverso dallo stack locale attivo');

const rnd = () => randomBytes(8).toString('hex');
const authBase = new URL(apiUrl).origin;
const adminHeaders = { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, 'Content-Type': 'application/json' };

async function http(method, url, headers, body) {
  const res = await fetch(url, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  if (!res.ok) fail(`${method} ${new URL(url).pathname} -> HTTP ${res.status}`); // niente body: potrebbe contenere dati
  return text ? JSON.parse(text) : null;
}

async function createUser(label) {
  const email = `e2e-${label}-${rnd()}@example.test`;
  const password = randomBytes(18).toString('base64url'); // mai salvata, mai stampata
  const created = await http('POST', `${authBase}/auth/v1/admin/users`, adminHeaders, {
    email,
    password,
    email_confirm: true,
  });
  const session = await http(
    'POST',
    `${authBase}/auth/v1/token?grant_type=password`,
    { apikey: anonKey, 'Content-Type': 'application/json' },
    { email, password }
  );
  return { id: created.id, session };
}

// Stessa regola di src/lib/supabaseClient (sb-<primo segmento host>-auth-token) e di helpers/supabaseSession.js.
const storageKey = `sb-${new URL(apiUrl).hostname.split('.')[0]}-auth-token`;
function writeState(file, session) {
  const state = {
    cookies: [],
    origins: [{ origin: APP_ORIGIN, localStorage: [{ name: storageKey, value: JSON.stringify(session) }] }],
  };
  writeFileSync(file, JSON.stringify(state), { mode: 0o600 });
}

const staff = await createUser('staff');
await http(
  'POST',
  `${authBase}/rest/v1/kitchen_staff_members`,
  { ...adminHeaders, Prefer: 'return=minimal' },
  { user_id: staff.id, venue_id: VENUE, role: 'staff' }
);
const nonStaff = await createUser('nonstaff');

const staffFile = path.join(outDir, 'staff.json');
const nonStaffFile = path.join(outDir, 'nonstaff.json');
writeState(staffFile, staff.session);
writeState(nonStaffFile, nonStaff.session);

console.log(`FSEC2_STORAGE_STATE=${staffFile}`);
console.log(`FSEC2_NONSTAFF_STORAGE_STATE=${nonStaffFile}`);
