// Serverns enhetsregister (supabase/migrations/…_r1_security_foundation.sql, agir_builtin_devices) måste känna till
// exakt samma inbyggda enheter som appen. Annars kan servern inte avgöra vilken behörighet ett kommando kräver.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PLACEMENTS } from '../src/home/model';

const sql = readFileSync(new URL('../supabase/migrations/20261208100000_r1_security_foundation.sql', import.meta.url), 'utf8');
const block = sql.slice(sql.indexOf('function public.agir_builtin_devices()'), sql.indexOf('function public.agir_kind_from_entity'));
const server = [...block.matchAll(/\('([a-z0-9]+)', '([a-z]+)', (?:null(?:::text)?|'([a-z]+)')\)/g)]
  .map(([, id, kind, variant]) => ({ id, kind, variant: variant ?? null }))
  .filter((d) => d.id !== 'alarm');

test('servern känner till varje inbyggd enhet med samma typ och variant som appen', () => {
  const app = PLACEMENTS.map((p) => ({ id: p.id, kind: p.kind, variant: p.variant ?? null }));
  assert.deepEqual([...server].sort((a, b) => a.id.localeCompare(b.id)), [...app].sort((a, b) => a.id.localeCompare(b.id)));
});

test('låset finns i registret (upplåsning kräver behörighet och bekräftelse)', () => {
  assert.ok(server.some((d) => d.kind === 'lock'));
});
