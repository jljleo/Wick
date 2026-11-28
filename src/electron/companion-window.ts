import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';

export const COMPANION_MODES = ['pill', 'command', 'expanded', 'wide'] as const;
export const companionModeSchema = z.enum(COMPANION_MODES);
export type CompanionMode = z.infer<typeof companionModeSchema>;

export const COMPANION_WINDOW_SIZES: Record<CompanionMode, { width: number; height: number }> = {
  pill: { width: 260, height: 48 },
  command: { width: 520, height: 160 },
  expanded: { width: 460, height: 640 },
  wide: { width: 760, height: 680 },
};

export const COMPANION_BOTTOM_MARGIN = 24;

export const COMPANION_HOTKEYS = [
  'Alt+Space',
  'CommandOrControl+Shift+Space',
  'CommandOrControl+Shift+K',
  'Alt+Shift+Space',
  'disabled',
] as const;

export const DEFAULT_COMPANION_HOTKEY: CompanionHotkey = 'Alt+Space';
export const companionHotkeySchema = z.enum(COMPANION_HOTKEYS);
export type CompanionHotkey = z.infer<typeof companionHotkeySchema>;

export const setCompanionModeInputSchema = z.object({
  mode: companionModeSchema,
}).strict();
export type SetCompanionModeInput = z.infer<typeof setCompanionModeInputSchema>;

export const setCompanionHotkeyInputSchema = z.object({
  hotkey: companionHotkeySchema,
}).strict();
export type SetCompanionHotkeyInput = z.infer<typeof setCompanionHotkeyInputSchema>;

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface CompanionAnchor {
  anchorX: number;
  anchorY: number;
}

export interface CompanionWindowState {
  mode: CompanionMode;
  hotkey: CompanionHotkey;
  hotkeyConflict: boolean;
  bounds: Rect;
}

export type CompanionEvent =
  | { kind: 'summon'; mode: 'command' | 'expanded' }
  | { kind: 'state'; state: CompanionWindowState };

export const WINDOW_STATE_FILE = 'window-state.json';

const persistedWindowStateSchema = z.object({
  version: z.literal(1).optional(),
  x: z.number().int().min(-32768).max(32768).optional(),
  y: z.number().int().min(-32768).max(32768).optional(),
  hotkey: companionHotkeySchema.default(DEFAULT_COMPANION_HOTKEY),
}).strict().refine(
  data => (data.x === undefined) === (data.y === undefined),
  'x and y must be provided together',
);

function clamp(value: number, min: number, max: number): number {
  if (max < min) return min;
  return Math.min(Math.max(value, min), max);
}

/** Compute the default bottom-center anchor inside a display workArea. */
export function defaultCompanionAnchor(workArea: Rect): CompanionAnchor {
  return {
    anchorX: Math.round(workArea.x + workArea.width / 2),
    anchorY: Math.round(workArea.y + workArea.height - COMPANION_BOTTOM_MARGIN),
  };
}

/** Clamp window size and origin so the entire rectangle stays inside workArea. */
export function clampBoundsToWorkArea(rect: Rect, workArea: Rect): Rect {
  const areaWidth = Math.max(1, Math.round(workArea.width));
  const areaHeight = Math.max(1, Math.round(workArea.height));
  const width = clamp(Math.round(rect.width), 1, areaWidth);
  const height = clamp(Math.round(rect.height), 1, areaHeight);
  const x = clamp(Math.round(rect.x), workArea.x, workArea.x + areaWidth - width);
  const y = clamp(Math.round(rect.y), workArea.y, workArea.y + areaHeight - height);
  return { x, y, width, height };
}

/** Morph upwards from the bottom-center anchor while staying inside workArea. */
export function computeCompanionBounds(
  mode: CompanionMode,
  anchor: CompanionAnchor,
  workArea: Rect,
): Rect {
  const target = COMPANION_WINDOW_SIZES[mode];
  const width = clamp(target.width, 1, Math.max(1, Math.round(workArea.width)));
  const height = clamp(target.height, 1, Math.max(1, Math.round(workArea.height)));
  const x = Math.round(anchor.anchorX - width / 2);
  const y = Math.round(anchor.anchorY - height);
  return clampBoundsToWorkArea({ x, y, width, height }, workArea);
}

export interface CompanionScreenPort {
  getPrimaryWorkArea(): Rect;
  getWorkAreaForBounds(bounds: Rect): Rect;
}

export interface CompanionShortcutPort {
  register(accelerator: string, callback: () => void): boolean;
  unregister(accelerator: string): void;
}

export interface CompanionWindowPort {
  getBounds(): Rect;
  setBounds(bounds: Rect): void;
  show(): void;
  focus(): void;
  isMinimized(): boolean;
  restore(): void;
  isDestroyed(): boolean;
  sendCompanionEvent(event: CompanionEvent): void;
}

export interface CompanionWindowControllerOptions {
  directory: string;
  screen: CompanionScreenPort;
  shortcuts: CompanionShortcutPort;
  onSummonRequested?: (mode: 'command' | 'expanded') => void;
}

/**
 * Coordinates the single solid floating companion window geometry, persisted anchor/hotkey state,
 * global shortcut lifecycle, and focus-safe summons.
 */
export class CompanionWindowController {
  private readonly directory: string;
  private readonly screen: CompanionScreenPort;
  private readonly shortcuts: CompanionShortcutPort;
  private readonly onSummonRequested?: (mode: 'command' | 'expanded') => void;
  private mode: CompanionMode = 'pill';
  private hotkey: CompanionHotkey = DEFAULT_COMPANION_HOTKEY;
  private hotkeyConflict = false;
  private registeredHotkey: Exclude<CompanionHotkey, 'disabled'> | null = null;
  private anchor: CompanionAnchor;
  private bounds: Rect;
  private hasPersistedPosition = false;
  private win: CompanionWindowPort | null = null;
  private applyingBounds = false;
  private writeQueue: Promise<void> = Promise.resolve();

  constructor(options: CompanionWindowControllerOptions) {
    this.directory = options.directory;
    this.screen = options.screen;
    this.shortcuts = options.shortcuts;
    this.onSummonRequested = options.onSummonRequested;
    const primaryWorkArea = this.screen.getPrimaryWorkArea();
    this.anchor = defaultCompanionAnchor(primaryWorkArea);
    this.bounds = computeCompanionBounds('pill', this.anchor, primaryWorkArea);
  }

  /** Load persisted window position and hotkey, falling back cleanly if missing or corrupted. */
  async load(): Promise<void> {
    const primaryWorkArea = this.screen.getPrimaryWorkArea();
    this.anchor = defaultCompanionAnchor(primaryWorkArea);
    this.bounds = computeCompanionBounds('pill', this.anchor, primaryWorkArea);
    this.mode = 'pill';
    this.hotkey = DEFAULT_COMPANION_HOTKEY;
    this.hasPersistedPosition = false;

    const filePath = join(this.directory, WINDOW_STATE_FILE);
    let raw: string;
    try {
      raw = await readFile(filePath, 'utf8');
    } catch {
      return;
    }

    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(raw);
    } catch {
      return;
    }

    const parsed = persistedWindowStateSchema.safeParse(parsedJson);
    if (!parsed.success) return;

    this.hotkey = parsed.data.hotkey;
    if (parsed.data.x !== undefined && parsed.data.y !== undefined) {
      const candidate: Rect = {
        x: parsed.data.x,
        y: parsed.data.y,
        width: COMPANION_WINDOW_SIZES.pill.width,
        height: COMPANION_WINDOW_SIZES.pill.height,
      };
      const displayWorkArea = this.screen.getWorkAreaForBounds(candidate);
      const clamped = clampBoundsToWorkArea(candidate, displayWorkArea);
      this.bounds = clamped;
      this.anchor = {
        anchorX: Math.round(clamped.x + clamped.width / 2),
        anchorY: clamped.y + clamped.height,
      };
      this.hasPersistedPosition = true;
    }
  }

  getInitialBounds(): Rect {
    return { ...this.bounds };
  }

  getState(): CompanionWindowState {
    return {
      mode: this.mode,
      hotkey: this.hotkey,
      hotkeyConflict: this.hotkeyConflict,
      bounds: { ...this.bounds },
    };
  }

  attachWindow(win: CompanionWindowPort): void {
    this.win = win;
    this.applyWindowBounds(this.bounds);
  }

  detachWindow(win: CompanionWindowPort): void {
    if (this.win === win) {
      this.win = null;
    }
  }

  /** Switch companion mode upwards from the bottom anchor; never steals focus unless explicitly requested. */
  setMode(mode: CompanionMode, options?: { focus?: boolean }): CompanionWindowState {
    const validated = companionModeSchema.parse(mode);
    const activeBounds = this.win && !this.win.isDestroyed() ? this.win.getBounds() : this.bounds;
    const workArea = this.screen.getWorkAreaForBounds(activeBounds);
    const nextBounds = computeCompanionBounds(validated, this.anchor, workArea);
    this.mode = validated;
    this.bounds = nextBounds;

    if (this.win && !this.win.isDestroyed()) {
      this.applyWindowBounds(nextBounds);
      if (options?.focus === true) {
        if (this.win.isMinimized()) this.win.restore();
        this.win.show();
        this.win.focus();
      }
      this.win.sendCompanionEvent({ kind: 'state', state: this.getState() });
    }
    return this.getState();
  }

  /** Explicitly summon and focus the companion window upon user action (hotkey, tray, activation). */
  summon(targetMode: 'command' | 'expanded' = 'command'): CompanionWindowState {
    if (!this.win || this.win.isDestroyed()) {
      this.setMode(targetMode, { focus: false });
      this.onSummonRequested?.(targetMode);
      return this.getState();
    }
    const state = this.setMode(targetMode, { focus: true });
    this.win.sendCompanionEvent({ kind: 'summon', mode: targetMode });
    return state;
  }

  /** Handle global hotkey trigger: summon command bar from pill, collapse command -> pill, keep expanded/wide. */
  toggleFromHotkey(): CompanionWindowState {
    if (!this.win || this.win.isDestroyed()) {
      this.onSummonRequested?.('command');
      return this.getState();
    }
    if (this.mode === 'pill') {
      return this.summon('command');
    }
    if (this.mode === 'command') {
      return this.setMode('pill', { focus: false });
    }
    if (this.win.isMinimized()) this.win.restore();
    this.win.show();
    this.win.focus();
    this.win.sendCompanionEvent({ kind: 'summon', mode: 'expanded' });
    this.win.sendCompanionEvent({ kind: 'state', state: this.getState() });
    return this.getState();
  }

  /** Track user window drags and persist the resulting clamped pill anchor. */
  handleWindowMoved(movedBounds: Rect): void {
    if (this.applyingBounds) return;
    if (movedBounds.x === this.bounds.x && movedBounds.y === this.bounds.y) return;

    const workArea = this.screen.getWorkAreaForBounds(movedBounds);
    const rawAnchor: CompanionAnchor = {
      anchorX: Math.round(movedBounds.x + movedBounds.width / 2),
      anchorY: Math.round(movedBounds.y + movedBounds.height),
    };
    const pillBounds = computeCompanionBounds('pill', rawAnchor, workArea);
    this.anchor = {
      anchorX: Math.round(pillBounds.x + pillBounds.width / 2),
      anchorY: pillBounds.y + pillBounds.height,
    };
    this.bounds = computeCompanionBounds(this.mode, this.anchor, workArea);
    this.hasPersistedPosition = true;
    void this.persistState();
  }

  /** Re-clamp window bounds when display topology or workArea changes without stealing focus. */
  reclampToDisplay(): CompanionWindowState {
    const workArea = this.screen.getWorkAreaForBounds(this.bounds);
    const nextBounds = computeCompanionBounds(this.mode, this.anchor, workArea);
    const changed = nextBounds.x !== this.bounds.x
      || nextBounds.y !== this.bounds.y
      || nextBounds.width !== this.bounds.width
      || nextBounds.height !== this.bounds.height;
    this.bounds = nextBounds;
    if (changed && this.win && !this.win.isDestroyed()) {
      this.applyWindowBounds(nextBounds);
      this.win.sendCompanionEvent({ kind: 'state', state: this.getState() });
    }
    return this.getState();
  }

  registerHotkey(): CompanionWindowState {
    if (this.registeredHotkey) {
      try {
        this.shortcuts.unregister(this.registeredHotkey);
      } catch {
        /* Ignore platform unregister errors during shutdown or rebind. */
      }
      this.registeredHotkey = null;
    }

    if (this.hotkey === 'disabled') {
      this.hotkeyConflict = false;
    } else {
      let ok = false;
      try {
        ok = this.shortcuts.register(this.hotkey, () => {
          this.toggleFromHotkey();
        });
      } catch {
        ok = false;
      }
      if (ok) {
        this.registeredHotkey = this.hotkey;
        this.hotkeyConflict = false;
      } else {
        this.registeredHotkey = null;
        this.hotkeyConflict = true;
      }
    }

    if (this.win && !this.win.isDestroyed()) {
      this.win.sendCompanionEvent({ kind: 'state', state: this.getState() });
    }
    return this.getState();
  }

  async setHotkey(hotkey: CompanionHotkey): Promise<CompanionWindowState> {
    const validated = companionHotkeySchema.parse(hotkey);
    this.hotkey = validated;
    const state = this.registerHotkey();
    await this.persistState();
    return state;
  }

  async flush(): Promise<void> {
    await this.writeQueue;
  }

  async dispose(): Promise<void> {
    if (this.registeredHotkey) {
      try {
        this.shortcuts.unregister(this.registeredHotkey);
      } catch {
        /* Ignore platform unregister errors during shutdown. */
      }
      this.registeredHotkey = null;
    }
    await this.flush();
  }

  private applyWindowBounds(bounds: Rect): void {
    if (!this.win || this.win.isDestroyed()) return;
    this.applyingBounds = true;
    try {
      this.win.setBounds(bounds);
    } finally {
      this.applyingBounds = false;
    }
  }

  private persistState(): Promise<void> {
    const workArea = this.screen.getWorkAreaForBounds(this.bounds);
    const pillBounds = computeCompanionBounds('pill', this.anchor, workArea);
    const payload: { version: 1; x?: number; y?: number; hotkey: CompanionHotkey } = {
      version: 1,
      ...(this.hasPersistedPosition ? { x: pillBounds.x, y: pillBounds.y } : {}),
      hotkey: this.hotkey,
    };

    const writeOp = this.writeQueue.catch(() => {}).then(async () => {
      await mkdir(this.directory, { recursive: true, mode: 0o700 });
      const filePath = join(this.directory, WINDOW_STATE_FILE);
      const tempPath = `${filePath}.${randomUUID()}.tmp`;
      try {
        await writeFile(tempPath, JSON.stringify(payload, null, 2), { encoding: 'utf8', mode: 0o600 });
        await rename(tempPath, filePath);
      } catch (error) {
        await rm(tempPath, { force: true }).catch(() => {});
        throw error;
      }
    });
    this.writeQueue = writeOp.catch(() => {});
    return writeOp;
  }
}
