// Agirs närvaro: orben larmar bara på riktiga brådskande saker, förslagen följer sammanhanget.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { forslagFor, orbLage, rumIKontext, sammanhang } from '../src/agir/narvaro';

test('orben är lugn utan brådskande, uppmärksam med, lyssnar när den lyssnar', () => {
  assert.equal(orbLage({ bradskande: false }), 'lugn');
  assert.equal(orbLage({ bradskande: true }), 'uppmarksam');
  assert.equal(orbLage({ bradskande: true, lyssnar: true }), 'lyssnar');
});

test('sammanhang och rum läses ur adressen', () => {
  assert.equal(sammanhang('/rum'), 'rum');
  assert.equal(sammanhang('/energi'), 'energi');
  assert.equal(sammanhang('/'), 'hem');
  assert.equal(rumIKontext('/rum', '?id=kok'), 'kok');
  assert.equal(rumIKontext('/', '?id=kok'), null);
});

test('förslag i ett rum gäller det rummet; säkerhet föreslår aldrig att låsa upp', () => {
  assert.deepEqual(forslagFor('rum', 'köket', ['x']).slice(0, 2), ['Tänd i köket', 'Släck i köket']);
  assert.ok(!forslagFor('sakerhet', null, []).some((f) => /lås upp|stäng av larmet/i.test(f)));
  assert.deepEqual(forslagFor('hem', null, ['a', 'b']), ['a', 'b']);
});
