import test from 'node:test';
import assert from 'node:assert/strict';
import { isLocalSupabaseUrl, assertLocalSupabaseUrl, assertNoProductionRef } from '../../scripts/e2e-local-guard.mjs';

const OK = [
  'http://127.0.0.1:54321',
  'http://127.0.0.1:54321/',
  'http://localhost:54321',
  'http://[::1]:54321',
];
const KO = [
  '',
  undefined,
  null,
  'non un url',
  'http://',
  'https://127.0.0.1:54321',
  'http://127.0.0.1',
  'http://127.0.0.1.evil.com:54321',
  'http://localhost.pcrqfdzipotprqtuemso.supabase.co',
  'http://localhost.pcrqfdzipotprqtuemso.supabase.co:54321',
  'http://localhost@pcrqfdzipotprqtuemso.supabase.co',
  'http://localhost:54321@pcrqfdzipotprqtuemso.supabase.co',
  'http://127.0.0.1:54321@evil.com',
  'http://user:pw@127.0.0.1:54321',
  'http://user@127.0.0.1:54321',
  'https://pcrqfdzipotprqtuemso.supabase.co',
  'http://evil.com/?http://127.0.0.1:54321',
  'http://evil.com:54321#127.0.0.1',
  'ftp://127.0.0.1:54321',
  'http://0.0.0.0:54321',
  'http://127.0.0.2:54321',
];

for (const u of OK) test(`accetta ${u}`, () => assert.equal(isLocalSupabaseUrl(u), true));
for (const u of KO) test(`rifiuta ${String(u)}`, () => assert.equal(isLocalSupabaseUrl(u), false));

test('assertLocalSupabaseUrl lancia E2E_HARNESS_REFUSED', () => {
  assert.throws(() => assertLocalSupabaseUrl('https://x.supabase.co'), /E2E_HARNESS_REFUSED/);
  assert.doesNotThrow(() => assertLocalSupabaseUrl('http://127.0.0.1:54321'));
});

test('assertNoProductionRef rifiuta il ref di produzione in qualunque valore di env', () => {
  assert.throws(() => assertNoProductionRef({ A: 'x', B: 'https://pcrqfdzipotprqtuemso.supabase.co' }), /E2E_HARNESS_REFUSED/);
  assert.doesNotThrow(() => assertNoProductionRef({ A: 'x', B: 'http://127.0.0.1:54321' }));
});
