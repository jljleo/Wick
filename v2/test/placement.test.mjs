import assert from 'node:assert/strict';
import test from 'node:test';
import { panelBounds } from '../main/placement.ts';

const area = { x: -1440, y: 30, width: 1440, height: 900 };
const settings = { x: -1200, y: 100, width: 800, height: 600 };

test('dock inside the lower right of Settings and follow movement and resizing', () => {
  assert.deepEqual(panelBounds(area, settings), { x: -936, y: 574, width: 520, height: 110 });
  assert.deepEqual(panelBounds(area, { ...settings, x: -1100, height: 650 }),
    { x: -836, y: 624, width: 520, height: 110 });
  assert.deepEqual(panelBounds(area), { x: -980, y: 804, width: 520, height: 110 });
});

test('stay visible on narrow displays and when Settings crosses work area edges', () => {
  assert.equal(panelBounds(area, area).x, -536);
  const above = panelBounds(area, { ...settings, x: -2300, y: -600 });
  assert.equal(above.y, 46);
  assert.equal(above.x, -1424);
  const below = panelBounds(area, { ...settings, x: 80, y: 880 });
  assert.equal(below.y, 804);
  assert.equal(below.x, -536);
  assert.equal(panelBounds({ ...area, width: 440 }).width, 408);
});
