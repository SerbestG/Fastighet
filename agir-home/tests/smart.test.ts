// Enhetstester för Agirs regler (körs med: npm run test:unit).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { avstand, husLage, vanor, varningar, type Handling } from '../src/agir/smart';
import { PLACEMENTS } from '../src/home/model';

const NU = new Date(2026, 11, 4, 12, 0).getTime();

test('hemma om någon är hemma, borta om alla är borta, okänt utan uppgifter', () => {
  assert.equal(husLage([]), 'okant');
  assert.equal(husLage([{ user_id: 'a', namn: 'A', hemma: false, at: 0 }, { user_id: 'b', namn: 'B', hemma: true, at: 0 }]), 'hemma');
  assert.equal(husLage([{ user_id: 'a', namn: 'A', hemma: false, at: 0 }]), 'borta');
});

test('avstånd: Östersund–Åre är ungefär 85 km', () => {
  const d = avstand({ lat: 63.1767, lon: 14.6361 }, { lat: 63.3988, lon: 13.0815 });
  assert.ok(d > 75000 && d < 95000, String(d));
});

test('vana: köket tänds runt 06:40 fem vardagar ger ett förslag för vardagar', () => {
  const h: Handling[] = [];
  for (let i = 1; i <= 7; i++) {
    const d = new Date(NU - i * 86400000);
    if (d.getDay() === 0 || d.getDay() === 6) continue;
    d.setHours(6, 38 + (i % 4), 0, 0);
    h.push({ device_id: 'l2', on: true, value: 70, at: d.getTime() });
  }
  const f = vanor(h, PLACEMENTS, [], NU);
  assert.equal(f.length, 1);
  assert.equal(f[0].device_id, 'l2');
  assert.equal(f[0].on, true);
  assert.deepEqual(f[0].dagar, [1, 2, 3, 4, 5]);
  assert.match(f[0].tid, /^06:(35|40|45)$/);
});

test('vana: redan schemalagd tid föreslås inte', () => {
  const h: Handling[] = [1, 2, 3, 4, 5].map((i) => { const d = new Date(NU - i * 86400000); d.setHours(22, 0, 0, 0); return { device_id: 'l1', on: false, value: null, at: d.getTime() }; });
  assert.equal(vanor(h, PLACEMENTS, [{ targets: ['l1'], start: 'time:20:00', stop: 'time:22:10' }], NU).length, 0);
});

test('vana: tre gånger räcker inte', () => {
  const h: Handling[] = [1, 2, 3].map((i) => { const d = new Date(NU - i * 86400000); d.setHours(7, 0, 0, 0); return { device_id: 'l2', on: true, value: 70, at: d.getTime() }; });
  assert.equal(vanor(h, PLACEMENTS, [], NU).length, 0);
});

test('varning: fönster öppet 20 min när det är −8 ute', () => {
  const v = varningar({ placements: PLACEMENTS, devices: { w1: { on: false, value: 0, changedAt: NU - 20 * 60000 } }, ute: -8, hus: 'hemma', nu: NU });
  assert.ok(v.some((x) => x.key === 'fonster-w1' && /−8°/.test(x.body)), JSON.stringify(v));
});

test('varning: inget om fönstret just öppnats eller det är varmt ute', () => {
  assert.equal(varningar({ placements: PLACEMENTS, devices: { w1: { on: false, value: 0, changedAt: NU - 2 * 60000 } }, ute: -8, hus: 'hemma', nu: NU }).length, 0);
  assert.equal(varningar({ placements: PLACEMENTS, devices: { w1: { on: false, value: 0, changedAt: NU - 60 * 60000 } }, ute: 15, hus: 'hemma', nu: NU }).length, 0);
});

test('varning: olåst och lampor tända när alla har gått', () => {
  const v = varningar({ placements: PLACEMENTS, devices: { k1: { on: false, value: 0, changedAt: NU - 5 * 60000 }, l2: { on: true, value: 70, changedAt: NU - 30 * 60000 } }, ute: 5, hus: 'borta', nu: NU });
  assert.ok(v.some((x) => x.key === 'olast-borta'));
  assert.ok(v.some((x) => x.key === 'ljus-borta'));
  // Samma läge men någon är hemma: ingen varning.
  assert.equal(varningar({ placements: PLACEMENTS, devices: { k1: { on: false, value: 0, changedAt: NU - 5 * 60000 }, l2: { on: true, value: 70, changedAt: NU - 30 * 60000 } }, ute: 5, hus: 'hemma', nu: NU }).length, 0);
});

test('varning: frostrisk under 5° och golvvärme som inte orkar', () => {
  const v = varningar({ placements: PLACEMENTS, devices: { h1: { on: true, value: 21, reading: 4.2, mode: 'comfort', changedAt: NU - 3600000 }, h2: { on: true, value: 22, reading: 18, mode: 'comfort', changedAt: NU - 3 * 3600000 } }, ute: -20, hus: 'hemma', nu: NU });
  assert.ok(v.some((x) => x.key === 'frost-h1'));
  assert.ok(v.some((x) => x.key === 'kallt-h2'));
});

test('varning: uttag på i över tre timmar', () => {
  const v = varningar({ placements: PLACEMENTS, devices: { p2: { on: true, value: 0, changedAt: NU - 4 * 3600000 } }, ute: 5, hus: 'hemma', nu: NU });
  assert.ok(v.some((x) => x.key === 'uttag-p2' && /4 timmar/.test(x.title)));
});

import { dela } from '../src/agir/dela';
test('flera kommandon: delas bara när varje del har ett verb', () => {
  assert.deepEqual(dela('Tänd i köket och lås dörren'), ['Tänd i köket', 'lås dörren']);
  assert.deepEqual(dela('tänd i köket och sovrummet'), ['tänd i köket och sovrummet']);
  assert.deepEqual(dela('väck mig 6 och 30'), ['väck mig 6 och 30']);
  assert.deepEqual(dela('släck allt, lås dörren och larma'), ['släck allt', 'lås dörren', 'larma']);
});
