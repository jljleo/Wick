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

test('负坐标显示器上左边放不下原宽引导时贴在设置窗口右侧', () => {
  assert.deepEqual(panelBounds(area, settings, 'microphone'), { x: -384, y: 574, width: 350, height: 110 });
  assert.equal(panelBounds(area, undefined, 'microphone').x, area.x + 16);
});

test('截图回归：麦克风引导不能盖住列表中的应用名或开关', () => {
  const desktop = { x: 0, y: 33, width: 1728, height: 994 };
  const prefs = { x: 200, y: 135, width: 740, height: 625 };
  const mic = (x, y, screen = desktop) => panelBounds(screen, { ...prefs, x, y }, 'microphone');
  const left = mic(494, 135);
  assert.ok(left.x + left.width <= 494);
  const right = mic(200, 135);
  assert.ok(right.x >= 940);
  const narrow = { ...desktop, width: 760 };
  assert.ok(mic(10, 33, narrow).y >= 658);
  const above = mic(10, 390, narrow);
  assert.ok(above.y + above.height <= 390);
  const full = panelBounds(prefs, prefs, 'microphone');
  assert.equal(full, null);
});

test('窄屏左侧栏移出屏幕后，外侧空间不足就不显示', () => {
  const screen = { x: 0, y: 0, width: 800, height: 700 };
  const prefs = { x: -100, y: 30, width: 740, height: 625 };
  const panel = panelBounds(screen, prefs, 'microphone');
  assert.equal(panel, null);
});
