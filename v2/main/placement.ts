import type { PrivacyId } from '../core/island.ts';

type Rect = { x: number; y: number; width: number; height: number };

export function panelBounds(area: Rect, settings?: Rect, id?: PrivacyId) {
  const gap = 16, height = 110;
  const target = settings ?? area;
  const mic = id === 'microphone';
  const width = Math.min(mic ? 350 : 520, Math.min(area.width, target.width) - gap * 2);
  const x = mic ? target.x + gap : settings ? settings.x + settings.width - gap - width : area.x + Math.round((area.width - width) / 2);
  const bounds = {
    x: Math.max(area.x + gap, Math.min(x, area.x + area.width - gap - width)),
    y: Math.max(area.y + gap, Math.min(target.y + target.height, area.y + area.height) - gap - height),
    width, height,
  };
  if (!mic || !settings) return bounds;

  // 优先贴在设置窗口外，四周都放不下时等待窗口移动。
  const left = settings.x - gap - width;
  const right = settings.x + settings.width + gap;
  const below = settings.y + settings.height + gap;
  const above = settings.y - gap - height;
  for (const x of [left, right]) {
    if (x >= area.x + gap && x + width <= area.x + area.width - gap) return { ...bounds, x };
  }
  for (const y of [below, above]) {
    if (y >= area.y + gap && y + height <= area.y + area.height - gap) return { ...bounds, y };
  }
  return null;
}
