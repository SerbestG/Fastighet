// Bubblorna på rumsfotot: rätt sorts plats, aldrig två på samma ställe, aldrig på fel ställe.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ANKARE, placera, platsFor } from '../src/home/hotspots';

const E = (id: string, kind: any, variant?: string) => ({ id, kind, variant });

test('lampor hamnar vid lampor, låset vid dörren', () => {
  const ut = placera([E('l', 'light'), E('d', 'lock'), E('f', 'window')], 'entre', false);
  for (const { e, x, y } of ut) {
    const a = ANKARE.entre.find((q) => q.x === x && q.y === y)!;
    assert.equal(a.plats, platsFor(e.kind));
  }
  assert.equal(ut.length, 3);
});

test('ingen plats används två gånger, högst fyra bubblor', () => {
  const ut = placera([E('a', 'light'), E('b', 'light'), E('c', 'light'), E('d', 'light'), E('e', 'light')], 'kok', false);
  assert.ok(ut.length <= 4);
  assert.equal(new Set(ut.map((u) => `${u.x},${u.y}`)).size, ut.length);
});

test('en enhet utan passande plats i fotot får ingen bubbla', () => {
  assert.equal(placera([E('d', 'lock')], 'kok', false).length, 0);
});

test('sensorer utan läge visas inte; eget foto lägger bubblorna jämnt', () => {
  assert.equal(placera([E('m', 'motion'), E('x', 'leak')], 'kok', false).length, 0);
  assert.equal(placera([E('d', 'lock'), E('l', 'light')], 'kok', true).length, 2);
});
