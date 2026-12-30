import assert from 'node:assert/strict';
import test from 'node:test';
import { nextMode, acceptsHit } from '../v2/core/island.ts';

test('V2 hover may reverse, click pins, Escape waits for actual leave', () => {
  assert.equal(nextMode('idle', 'enter'), 'hover');
  assert.equal(nextMode('idle', 'dismiss'), 'suppressed', 'dismiss during hover dwell must suppress re-entry');
  assert.equal(nextMode('hover', 'leave'), 'idle');
  assert.equal(nextMode('hover', 'pin'), 'pinned');
  assert.equal(nextMode('pinned', 'leave'), 'pinned');
  assert.equal(nextMode('pinned', 'dismiss'), 'suppressed');
  assert.equal(nextMode('suppressed', 'enter'), 'suppressed');
  assert.equal(nextMode('suppressed', 'leave'), 'idle');
  assert.equal(nextMode('suppressed', 'pin'), 'pinned');
});

test('V2 only accepts a single boolean from the island main frame', () => {
  assert.ok(acceptsHit(true, [false]));
  assert.ok(acceptsHit(true, [true]));
  assert.ok(!acceptsHit(false, [true]));
  for (const args of [[], [0], ['true'], [null], [true, 1], [{ hit: true }]]) {
    assert.ok(!acceptsHit(true, args));
  }
});
