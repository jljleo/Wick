import type { HelperDisplayMetrics, HelperDragZone } from './macos-helper-contract.ts';

export const ISLAND_CANVAS_MAX_SIZE = { width: 720, height: 560 } as const;
export const ISLAND_DRAG_WAKE_HEIGHT = 48;

export type IslandDisplayForm = 'notch' | 'pill';
export type IslandDrawerTab = 'chat' | 'tasks';
export type IslandSurface =
  | 'desktop_control'
  | 'voice_listening'
  | 'drop_zone'
  | 'input'
  | 'approval'
  | 'delivery'
  | 'live_tasks'
  | 'hover_peek'
  | 'idle'
  | 'stealth';

export interface IslandDisplayGeometry {
  form: IslandDisplayForm;
  displayId: number;
  notchWidth: number;
  notchHeight: number;
  safeAreaTop: number;
  canvasWidth: number;
  canvasHeight: number;
}

export interface IslandSurfaceInputs {
  stealth: boolean;
  desktopControlActive: boolean;
  voiceListeningActive: boolean;
  dragInWakeZone: boolean;
  drawerOpen: boolean;
  hasPendingIntervention: boolean;
  hasUnreadDelivery: boolean;
  hasActiveTasks: boolean;
  hovering: boolean;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

const SURFACE_PRIORITY: Record<IslandSurface, number> = {
  desktop_control: 1,
  voice_listening: 2,
  drop_zone: 2,
  input: 3,
  approval: 4,
  delivery: 5,
  live_tasks: 6,
  hover_peek: 7,
  idle: 8,
  stealth: 9,
};

export function resolveIslandSurface(input: IslandSurfaceInputs): { surface: IslandSurface; priority: number } {
  let surface: IslandSurface;
  if (input.desktopControlActive) surface = 'desktop_control';
  else if (input.stealth) surface = 'stealth';
  else if (input.voiceListeningActive) surface = 'voice_listening';
  else if (input.dragInWakeZone) surface = 'drop_zone';
  else if (input.drawerOpen) surface = 'input';
  else if (input.hasPendingIntervention) surface = 'approval';
  else if (input.hasUnreadDelivery) surface = 'delivery';
  else if (input.hasActiveTasks) surface = 'live_tasks';
  else if (input.hovering) surface = 'hover_peek';
  else surface = 'idle';
  return { surface, priority: SURFACE_PRIORITY[surface] };
}

export function isInteractiveIslandSurface(surface: IslandSurface): boolean {
  return surface === 'desktop_control'
    || surface === 'voice_listening'
    || surface === 'drop_zone'
    || surface === 'input'
    || surface === 'approval'
    || surface === 'delivery';
}

/** Only native file drag needs the whole 720×560 canvas; everything else is renderer hit-tested. */
export function requiresFullCanvasPointerCapture(surface: IslandSurface): boolean {
  return surface === 'drop_zone';
}

export function computeFixedCanvasBounds(displayBounds: Rect): Rect {
  const width = Math.min(displayBounds.width, ISLAND_CANVAS_MAX_SIZE.width);
  const height = Math.min(displayBounds.height, ISLAND_CANVAS_MAX_SIZE.height);
  return {
    x: Math.round(displayBounds.x + (displayBounds.width - width) / 2),
    y: displayBounds.y,
    width,
    height,
  };
}

export function resolveDisplayGeometry(
  electronDisplay: { id: number; bounds: Rect; workArea: Rect },
  helperDisplay?: HelperDisplayMetrics | null,
): IslandDisplayGeometry {
  const canvas = computeFixedCanvasBounds(electronDisplay.bounds);
  const hasNotch = Boolean(
    helperDisplay
    && helperDisplay.displayId === electronDisplay.id
    && helperDisplay.hasNotch
    && helperDisplay.notchRect,
  );
  return {
    form: hasNotch ? 'notch' : 'pill',
    displayId: electronDisplay.id,
    notchWidth: hasNotch ? Math.round(helperDisplay!.notchRect!.width) : 0,
    notchHeight: hasNotch ? Math.round(helperDisplay!.notchRect!.height) : 0,
    safeAreaTop: hasNotch ? Math.round(helperDisplay!.safeAreaTop) : 0,
    canvasWidth: canvas.width,
    canvasHeight: canvas.height,
  };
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
    const width = Math.min(display.bounds.width, ISLAND_CANVAS_MAX_SIZE.width);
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

/** Matches `.island-shell.island-surface-voice_listening.is-voice-error` in Electron coordinates. */
export function computeVoiceErrorHitRect(bounds: Rect, geometry: IslandDisplayGeometry): Rect {
  const maxWidth = geometry.form === 'notch' ? 480 : 460;
  const shellWidth = Math.max(0, Math.min(maxWidth, bounds.width - 24));
  const padX = geometry.form === 'notch' ? 12 : 4;
  const width = Math.min(bounds.width, shellWidth + padX * 2);
  const x = Math.round(bounds.x + (bounds.width - width) / 2);
  if (geometry.form === 'notch') {
    const safeTop = Math.max(8, geometry.notchHeight, geometry.safeAreaTop);
    return { x, y: bounds.y, width, height: safeTop + 50 };
  }
  return { x, y: bounds.y, width, height: 58 };
}
