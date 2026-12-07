// Fail closed: no build and no hub may silently talk to the production Supabase project.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
// @ts-expect-error plain ES module without types
import { checkCloudTarget, PRODUCTION_REF } from '../cloud-guard.mjs';

const PROD = `https://${PRODUCTION_REF}.supabase.co`;
const STAGING = 'https://tsamgmiwvdcvwpdetexo.supabase.co';
const KEY = 'sb_publishable_abcdefghijklmnop';
const env = (url?: string, key: string | undefined = KEY) => ({ VITE_SUPABASE_URL: url, VITE_SUPABASE_KEY: key });

test('a build without a Supabase target is refused (no default project)', () => {
  assert.throws(() => checkCloudTarget({}, {}, 'production'), /must be set/);
  assert.throws(() => checkCloudTarget({ VITE_SUPABASE_URL: STAGING }, {}, 'production'), /must be set/);
});
test('only publishable keys are accepted', () => {
  assert.throws(() => checkCloudTarget(env(STAGING, 'sb_secret_abcdefghijklmnop'), {}, 'production'), /publishable/);
  assert.throws(() => checkCloudTarget(env(STAGING, 'eyJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoic2VydmljZV9yb2xlIn0.x'), {}, 'production'), /publishable/);
});
test('a malformed URL is refused', () => {
  assert.throws(() => checkCloudTarget(env('https://example.com'), {}, 'production'), /not a Supabase project URL/);
});
test('staging builds use staging and never production', () => {
  assert.deepEqual(checkCloudTarget(env(STAGING), { VERCEL: '1', VERCEL_ENV: 'preview' }, 'staging'), { ref: 'tsamgmiwvdcvwpdetexo', production: false });
  assert.throws(() => checkCloudTarget(env(PROD), { AGIR_ALLOW_PRODUCTION: '1', VERCEL: '1', VERCEL_ENV: 'production' }, 'staging'), /staging build/);
});
test('Vercel preview and development builds can never target production', () => {
  for (const VERCEL_ENV of ['preview', 'development', undefined]) {
    assert.throws(() => checkCloudTarget(env(PROD), { AGIR_ALLOW_PRODUCTION: '1', VERCEL: '1', VERCEL_ENV }, 'production'), /refused for Vercel/);
  }
});
test('production needs the explicit production flag', () => {
  assert.throws(() => checkCloudTarget(env(PROD), { VERCEL: '1', VERCEL_ENV: 'production' }, 'production'), /AGIR_ALLOW_PRODUCTION/);
  assert.throws(() => checkCloudTarget(env(PROD), {}, 'production'), /AGIR_ALLOW_PRODUCTION/);
  assert.deepEqual(checkCloudTarget(env(PROD), { AGIR_ALLOW_PRODUCTION: '1', VERCEL: '1', VERCEL_ENV: 'production' }, 'production'), { ref: PRODUCTION_REF, production: true });
});
test('the app source has no fallback project', () => {
  const src = readFileSync('src/cloud/index.ts', 'utf8');
  assert.ok(!src.includes(PRODUCTION_REF) && !/sb_publishable_[A-Za-z0-9]/.test(src));
  assert.ok(!readFileSync('hub/main.ts', 'utf8').includes(PRODUCTION_REF));
});
test('the hub refuses to start without AGIR_CLOUD', () => {
  const r = spawnSync(process.execPath, ['public/agir-hub.mjs'], { env: { PATH: process.env.PATH, AGIR_HUB_TOKEN: 'a'.repeat(32), HA_URL: 'http://127.0.0.1:1', HA_TOKEN: 'x' }, encoding: 'utf8', timeout: 10000 });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /AGIR_CLOUD/);
});
test('only the Home Assistant add-on image sets the production hub URL', () => {
  assert.match(readFileSync('../agir-hub-addon/agir_hub/Dockerfile', 'utf8'), new RegExp(`ENV AGIR_CLOUD=https://${PRODUCTION_REF}\\.supabase\\.co/functions/v1`));
});
