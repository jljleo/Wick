import type { Rect } from './window-topology.ts';

export const MATERIAL_MIN = { width: 340, height: 300 };
const gap = 12;

export function fitMaterial(area: Rect, rect: Rect): Rect {
  const width = Math.min(area.width, rect.width);
  const height = Math.min(area.height, rect.height);
  const x = Math.max(area.x, Math.min(rect.x, area.x + area.width - width));
  const y = Math.max(area.y, Math.min(rect.y, area.y + area.height - height));
  return { x: Math.round(x), y: Math.round(y), width, height };
}

function overlap(a: Rect, b: Rect) {
  return Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x))
    * Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
}

export function materialBounds(area: Rect, cursor: { x: number; y: number }, panels: Rect[]) {
  const width = Math.min(460, Math.max(MATERIAL_MIN.width, Math.floor((area.width - gap * 3) / 2)));
  const height = Math.min(560, Math.max(MATERIAL_MIN.height, area.height - gap * 2));
  const cursorArea = { x: cursor.x - 100, y: cursor.y - 90, width: 200, height: 180 };
  const positions = [area.x + area.width - width - gap, area.x + gap, area.x + (area.width - width) / 2]
    .flatMap(x => [area.y + (area.height - height) / 2, area.y + gap, area.y + area.height - height - gap]
      .map(y => fitMaterial(area, { x, y, width, height })));
  const cost = (slot: Rect) => panels.reduce((sum, panel) => sum + overlap(panel, slot), 0) + overlap(slot, cursorArea);
  return positions.sort((a, b) => cost(a) - cost(b))[0]!;
}

export function arrangeMaterials(area: Rect, count: number) {
  if (!count) return [];
  const columns = Math.min(count, Math.max(1, Math.floor((area.width - gap) / (MATERIAL_MIN.width + gap))));
  const rows = Math.min(Math.ceil(count / columns), Math.max(1, Math.floor((area.height - gap) / (MATERIAL_MIN.height + gap))));
  const width = Math.min(720, Math.max(MATERIAL_MIN.width, Math.floor((area.width - gap) / columns) - gap));
  const height = Math.min(850, Math.max(MATERIAL_MIN.height, Math.floor((area.height - gap) / rows) - gap));
  const left = area.x + (area.width - columns * (width + gap) + gap) / 2;
  const top = area.y + (area.height - rows * (height + gap) + gap) / 2;
  return Array.from({ length: count }, (_, i) => {
    const cascade = 24 * Math.floor(i / (columns * rows));
    return fitMaterial(area, {
      x: left + i % columns * (width + gap) + cascade,
      y: top + Math.floor(i / columns) % rows * (height + gap) + cascade,
      width, height,
    });
  });
}
