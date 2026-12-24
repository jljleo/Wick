import type { HelperDisplayMetrics, HelperDragZone } from './macos-helper-contract.ts';
import type { IslandSurface } from './island-projector.ts';

export const ISLAND_CANVAS_MAX_SIZE = { width: 960, height: 800 } as const;
const ISLAND_DRAG_WAKE_WIDTH = 720;
export const ISLAND_DRAG_WAKE_HEIGHT = 48;

export type IslandDisplayForm = 'notch' | 'pill';
export type IslandDrawerTab = 'chat' | 'tasks' | 'materials';
export type { IslandSurface, IslandSurfaceInputs } from './island-projector.ts';

export interface IslandDisplayGeometry {
  form: IslandDisplayForm;
  displayId: number;
  notchWidth: number;
  notchHeight: number;
  safeAreaTop: number;
  canvasWidth: number;
  canvasHeight: number;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export function isInteractiveIslandSurface(surface: IslandSurface): boolean {
  return surface === 'desktop_control'
    || surface === 'voice_listening'
    || surface === 'drop_zone'
    || surface === 'input'
    || surface === 'approval'
    || surface === 'permission_setup'
    || surface === 'delivery'
    || surface === 'offer';
}

/** Only native file drag needs the whole canvas; everything else is renderer hit-tested. */
export function requiresFullCanvasPointerCapture(surface: IslandSurface): boolean {
  return surface === 'drop_zone';
}

export function computeFixedCanvasBounds(displayBounds: Rect, workArea = displayBounds, form: IslandDisplayForm = 'pill'): Rect {
  const width = Math.min(displayBounds.width, ISLAND_CANVAS_MAX_SIZE.width);
  const height = Math.min(workArea.height, ISLAND_CANVAS_MAX_SIZE.height);
  return {
    x: Math.round(displayBounds.x + (displayBounds.width - width) / 2),
    y: form === 'notch' ? displayBounds.y : workArea.y,
    width,
    height,
  };
}

export function resolveIslandLayout(
  electronDisplay: { id: number; bounds: Rect; workArea: Rect },
  helperDisplay?: HelperDisplayMetrics | null,
): { bounds: Rect; geometry: IslandDisplayGeometry } {
  const notch = helperDisplay?.displayId === electronDisplay.id && helperDisplay.hasNotch
    ? helperDisplay.notchRect : null;
  const form = notch ? 'notch' : 'pill';
  const bounds = computeFixedCanvasBounds(electronDisplay.bounds, electronDisplay.workArea, form);
  const geometry: IslandDisplayGeometry = {
    form,
    displayId: electronDisplay.id,
    notchWidth: Math.round(notch?.width ?? 0),
    notchHeight: Math.round(notch?.height ?? 0),
    safeAreaTop: notch ? Math.round(helperDisplay!.safeAreaTop) : 0,
    canvasWidth: bounds.width,
    canvasHeight: bounds.height,
  };
  return { bounds, geometry };
}

/** 拖拽进入唤醒带时，活跃屏的投放区抬到能盖住投放卡片的高度；离区立即收回 48px。 */
export const ISLAND_DRAG_WAKE_EXPANDED_HEIGHT = 136;

export function computeDragWakeZones(
  displays: Array<{ id: number; bounds: Rect }>,
  helperDisplays: HelperDisplayMetrics[],
  dragDisplayId?: number | null,
): HelperDragZone[] {
  const helperById = new Map(helperDisplays.map(display => [display.displayId, display]));
  return displays.slice(0, 32).flatMap(display => {
    const helper = helperById.get(display.id);
    if (!helper) return [];
    const width = Math.min(display.bounds.width, ISLAND_DRAG_WAKE_WIDTH);
    const base = Math.max(ISLAND_DRAG_WAKE_HEIGHT, Math.round(helper.safeAreaTop));
    const height = display.id === dragDisplayId
      ? Math.max(base, ISLAND_DRAG_WAKE_EXPANDED_HEIGHT, Math.round(helper.safeAreaTop) + 100)
      : base;
    return [{
      displayId: display.id,
      rect: {
        x: Math.round(display.bounds.x + (display.bounds.width - width) / 2),
        y: display.bounds.y,
        width,
        height,
      },
    }];
  });
}

export function computeVoiceHitRect(bounds: Rect, geometry: IslandDisplayGeometry, listening = false): Rect {
  const maxWidth = geometry.form === 'notch' ? 480 : 460;
  const shellWidth = Math.max(0, Math.min(maxWidth, bounds.width - 24));
  const padX = geometry.form === 'notch' ? 12 : 4;
  const wingsWidth = listening && geometry.form === 'notch' ? geometry.notchWidth + 320 : 0;
  const width = Math.min(bounds.width, Math.max(shellWidth + padX * 2, wingsWidth));
  const x = Math.round(bounds.x + (bounds.width - width) / 2);
  if (geometry.form === 'notch') {
    const safeTop = Math.max(8, geometry.notchHeight, geometry.safeAreaTop);
    return { x, y: bounds.y, width, height: safeTop + 50 };
  }
  return { x, y: bounds.y, width, height: 58 };
}
