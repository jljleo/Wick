import assert from 'node:assert/strict';
import { test } from 'node:test';
import { materialBounds, arrangeMaterials } from '../src/electron/material-layout.ts';

test('副屏上首窗避开指针和菜单栏，第二份优先占用空闲侧，四份并排不出当前可用区', () => {
  const area = { x: -1520, y: 54, width: 1440, height: 820 };
  const cursor = { x: -182, y: 250 };
  const first = materialBounds(area, cursor, []);
  const next = materialBounds(area, cursor, [first]);
  assert.ok(first.x + first.width < cursor.x);
  assert.ok(next.x >= first.x + first.width);
  for (const count of [1, 2, 3, 4, 5, 8, 12]) {
    const slots = arrangeMaterials(area, count);
    assert.equal(slots.length, count);
    for (const [index, a] of slots.entries()) {
      assert.ok(a.x >= area.x && a.y >= area.y && a.x + a.width <= area.x + area.width && a.y + a.height <= area.y + area.height);
      assert.ok(a.width >= 340 && a.height >= 300);
      if (count <= 6) for (const b of slots.slice(index + 1)) {
        assert.ok(a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y);
      }
    }
  }
});

test('窄屏与低分辨率优先保留标题和关闭区域', () => {
  const area = { x: 0, y: 40, width: 390, height: 420 };
  const slots = [...arrangeMaterials(area, 3), materialBounds(area, { x: 0, y: 0 }, [])];
  for (const rect of slots) {
    assert.ok(rect.x >= 0 && rect.y >= 40 && rect.x + rect.width <= 390 && rect.y + rect.height <= 460);
  }
});
