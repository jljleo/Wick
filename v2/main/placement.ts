type Rect = { x: number; y: number; width: number; height: number };

export function panelBounds(area: Rect, settings?: Rect) {
  const gap = 16, height = 110;
  const target = settings ?? area;
  const width = Math.min(520, Math.min(area.width, target.width) - gap * 2);
  const x = settings ? settings.x + settings.width - gap - width : area.x + Math.round((area.width - width) / 2);
  return {
    x: Math.max(area.x + gap, Math.min(x, area.x + area.width - gap - width)),
    y: Math.max(area.y + gap, Math.min(target.y + target.height, area.y + area.height) - gap - height),
    width, height,
  };
}
