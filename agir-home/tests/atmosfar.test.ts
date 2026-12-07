// Atmosfären: bara bekräftat läge och riktiga priser får färga bakgrunden.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { atmosfar, dagsljus, fasFor, prisLage } from '../src/state/atmosfar';

const kl = (h: number, m = 0) => new Date(2026, 11, 7, h, m);

test('fas följer solen: gryning och skymning en timme kring sol upp och ned', () => {
  assert.equal(fasFor(kl(3), '08:30', '14:50'), 'natt');
  assert.equal(fasFor(kl(8), '08:30', '14:50'), 'gryning');
  assert.equal(fasFor(kl(12), '08:30', '14:50'), 'dag');
  assert.equal(fasFor(kl(15, 30), '08:30', '14:50'), 'skymning');
  assert.equal(fasFor(kl(21), '08:30', '14:50'), 'natt');
});

test('dagsljus är 0 på natten, 1 mitt på dagen och mjukt däremellan', () => {
  assert.equal(dagsljus(kl(2), '08:30', '14:50'), 0);
  assert.equal(dagsljus(kl(12), '08:30', '14:50'), 1);
  const g = dagsljus(kl(8, 30), '08:30', '14:50');
  assert.ok(g > 0.4 && g < 0.6, String(g));
});

test('utan riktiga priser är priset okänt (reservkurvan färgar aldrig)', () => {
  assert.equal(prisLage(null, 12), 'okand');
  assert.equal(prisLage([1, 2, 3], 1), 'okand');
  const dygn = Array.from({ length: 24 }, (_, h) => (h === 18 ? 3 : h === 3 ? 0.2 : 1));
  assert.equal(prisLage(dygn, 18), 'hog');
  assert.equal(prisLage(dygn, 3), 'lag');
  assert.equal(prisLage(dygn, 12), 'normal');
  const hal = dygn.map((x, h) => (h === 12 ? null : x));
  assert.equal(prisLage(hal, 12), 'okand');
});

test('ljus är andelen bekräftat tända lampor, larm är av eller på', () => {
  const a = atmosfar({ nu: kl(20), soluppgang: '08:30', solnedgang: '14:50', tanda: 2, lampor: 8, larm: 'off', priser: null });
  assert.equal(a.ljus, 0.25);
  assert.equal(a.larmat, false);
  assert.equal(a.pris, 'okand');
  assert.equal(atmosfar({ nu: kl(20), soluppgang: '08:30', solnedgang: '14:50', tanda: 0, lampor: 0, larm: 'perimeter', priser: null }).ljus, 0);
  assert.equal(atmosfar({ nu: kl(20), soluppgang: '08:30', solnedgang: '14:50', tanda: 0, lampor: 3, larm: 'full', priser: null }).larmat, true);
});
