// Enhetstester för energimotorn (npm run test:unit).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { insikter, sammanfatta, sampla, tomLogg, MAX_LUCKA_MS, dagNyckel } from '../src/energy/engine';

const T0 = new Date(2026, 11, 7, 10, 0).getTime();
const M = (u: number, m = 0, pris = 1, spot = true) => ({ kwUppskattat: u, kwUppmatt: m, pris, spot });

test('första mätningen räknar ingen förbrukning, bara startpunkten', () => {
  const l = sampla(tomLogg(), T0, M(2));
  assert.equal(l.start, T0);
  assert.equal(Object.keys(l.dagar).length, 0);
});

test('en timme med 2 kW uppskattat och 1 kW uppmätt ger 2 + 1 kWh och rätt kostnad', () => {
  let l = sampla(tomLogg(), T0, M(2, 1, 1.5));
  for (let i = 1; i <= 60; i++) l = sampla(l, T0 + i * 60000, M(2, 1, 1.5));
  const d = l.dagar[dagNyckel(new Date(T0))];
  assert.ok(Math.abs(d.u - 2) < 1e-9 && Math.abs(d.m - 1) < 1e-9);
  assert.ok(Math.abs(d.kr - 4.5) < 1e-9);
  assert.equal(Math.round(d.min), 60);
});

test('en lucka längre än gränsen fylls inte i', () => {
  let l = sampla(tomLogg(), T0, M(3));
  l = sampla(l, T0 + MAX_LUCKA_MS + 60000, M(3));
  assert.equal(Object.keys(l.dagar).length, 0);
});

test('sammanfattning: utan data visas ingen förbrukning, med data märks typiskt pris', () => {
  assert.equal(sammanfatta(tomLogg(), 'dag', T0).harData, false);
  let l = sampla(tomLogg(), T0, M(1, 0, 1, false));
  l = sampla(l, T0 + 60000, M(1, 0, 1, false));
  const s = sammanfatta(l, 'dag', T0 + 60000);
  assert.equal(s.harData, true);
  assert.equal(s.krSpot, false);
  assert.equal(s.staplar.length, 11);
  assert.equal(sammanfatta(l, 'vecka', T0).staplar.length, 7);
  assert.equal(sammanfatta(l, 'ar', T0).staplar.length, 12);
});

test('insikter kräver minst tre dygn med data', () => {
  let l = sampla(tomLogg(), T0, M(1));
  for (let i = 1; i <= 60 * 14; i++) l = sampla(l, T0 + i * 60000, M(1));
  assert.equal(insikter(l, T0).length, 0);
});

test('gamla timmar städas bort efter 48 h men dagarna sparas', () => {
  let l = sampla(tomLogg(), T0, M(1));
  l = sampla(l, T0 + 60000, M(1));
  const senare = T0 + 3 * 86400000;
  l = sampla(l, senare, M(1));
  assert.equal(Object.keys(l.timmar).length, 0);
  assert.equal(Object.keys(l.dagar).length, 1);
});
