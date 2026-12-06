import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';

export const COMPANION_MODES = ['buddy', 'command', 'bubble', 'preview'] as const;
export const companionModeSchema = z.enum(COMPANION_MODES);
export type CompanionMode = z.infer<typeof companionModeSchema>;

export const COMPANION_WINDOW_SIZES: Record<CompanionMode, { width: number; height: number }> = {
  buddy: { width: 124, height: 124 },
  command: { width: 560, height: 268 },
  bubble: { width: 368, height: 224 },
  preview: { width: 680, height: 560 },
};

export const MAIN_WINDOW_DEFAULT_SIZE = { width: 1220, height: 780 } as const;
export const MAIN_WINDOW_MIN_SIZE = { width: 960, height: 640 } as const;
export const COMPANION_EDGE_MARGIN = 24;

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

export const APP_THEMES = ['dark', 'light'] as const;
export const appThemeSchema = z.enum(APP_THEMES);
export type AppTheme = z.infer<typeof appThemeSchema>;

export const MAIN_WINDOW_VIEWS = ['workbench', 'settings'] as const;
export const mainWindowViewSchema = z.enum(MAIN_WINDOW_VIEWS);
export type MainWindowView = z.infer<typeof mainWindowViewSchema>;

export const SETTINGS_SECTIONS = [
  'model-usage',
  'general',
  'hotkey-companion',
  'browser',
  'screen',
  'local-files',
  'commands-skills-mcp',
] as const;
export const settingsSectionSchema = z.enum(SETTINGS_SECTIONS);
export type SettingsSection = z.infer<typeof settingsSectionSchema>;

export type WindowRole = 'companion' | 'main';

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export const rectSchema = z.object({
  x: z.number().int().min(-32768).max(32768),
  y: z.number().int().min(-32768).max(32768),
  width: z.number().int().min(100).max(8192),
  height: z.number().int().min(100).max(8192),
}).strict();

export interface CompanionWindowState {
  mode: CompanionMode;
  previewTaskId: string | null;
  commandTaskId?: string | null;
  unreadTaskIds?: string[];
  bubbleBelow?: boolean;
  homeTaskId: string | null;
  hotkey: CompanionHotkey;
  hotkeyConflict: boolean;
  visible: boolean;
  bounds: Rect;
  mainBounds?: Rect;
  todoPanelOpen?: boolean;
  suggestionDismissed?: boolean;
  pendingNavigation?: OpenMainWindowInput;
  theme: AppTheme;
  reduceMotion: boolean;
}

export const companionHandoffSchema = z.object({
  text: z.string().max(20000),
  target: z.object({ browserId: z.string().min(1), tabId: z.number().int().min(1) }).strict().optional(),
  taskId: z.uuid().nullable().optional(),
  handoffId: z.uuid().optional(),
  stagedImageIds: z.array(z.uuid()).optional(),
}).strict();
export type CompanionHandoff = z.infer<typeof companionHandoffSchema>;

export const setCompanionModeInputSchema = z.object({
  mode: companionModeSchema,
  focus: z.boolean().optional(),
  taskId: z.uuid().nullable().optional(),
  clearUnreadTaskIds: z.array(z.uuid()).max(100).optional(),
}).strict();
export type SetCompanionModeInput = z.infer<typeof setCompanionModeInputSchema>;

export const setCompanionHotkeyInputSchema = z.object({
  hotkey: companionHotkeySchema,
}).strict();
export type SetCompanionHotkeyInput = z.infer<typeof setCompanionHotkeyInputSchema>;

export const setCompanionVisibleInputSchema = z.object({
  visible: z.boolean(),
}).strict();
export type SetCompanionVisibleInput = z.infer<typeof setCompanionVisibleInputSchema>;

export const moveCompanionInputSchema = z.object({
  x: z.number().int().min(-32768).max(32768),
  y: z.number().int().min(-32768).max(32768),
  commit: z.boolean().optional(),
}).strict();
export type MoveCompanionInput = z.infer<typeof moveCompanionInputSchema>;

export const resizeCompanionInputSchema = z.object({
  width: z.number().int().min(320).max(760),
  height: z.number().int().min(160).max(520),
}).strict();
export type ResizeCompanionInput = z.infer<typeof resizeCompanionInputSchema>;

export const setCompanionDraftDirtyInputSchema = z.object({
  dirty: z.boolean(),
}).strict();
export type SetCompanionDraftDirtyInput = z.infer<typeof setCompanionDraftDirtyInputSchema>;

export const setAppPreferencesInputSchema = z.object({
  theme: appThemeSchema.optional(),
  reduceMotion: z.boolean().optional(),
  homeTaskId: z.uuid().nullable().optional(),
  todoPanelOpen: z.boolean().optional(),
  suggestionDismissed: z.boolean().optional(),
}).strict();
export type SetAppPreferencesInput = z.infer<typeof setAppPreferencesInputSchema>;

export const openMainWindowInputSchema = z.object({
  view: mainWindowViewSchema.optional(),
  taskId: z.uuid().optional(),
  settingsSection: settingsSectionSchema.optional(),
  handoff: companionHandoffSchema.optional(),
}).strict();
export type OpenMainWindowInput = z.infer<typeof openMainWindowInputSchema>;

export type CompanionEvent =
  | { kind: 'summon'; mode: 'command' }
  | { kind: 'escape-hint'; mode: 'command' }
  | { kind: 'state'; state: CompanionWindowState }
  | { kind: 'navigate'; view: MainWindowView; taskId?: string; settingsSection?: SettingsSection; handoff?: CompanionHandoff }
  | { kind: 'handoff-ack'; handoffId: string; ok?: boolean }
  | { kind: 'sync'; scope: 'workspace' | 'agent' | 'browser' | 'preferences' };

export const WINDOW_STATE_FILE = 'window-state.json';

export interface DualWindowScreenPort {
  getPrimaryWorkArea(): Rect;
  getWorkAreaForBounds(bounds: Rect): Rect;
  getWorkAreaAtCursor(): Rect;
}

export interface DualWindowShortcutPort {
  register(accelerator: string, callback: () => void): boolean;
  unregister(accelerator: string): void;
}

export interface CompanionPanelPort {
  getBounds(): Rect;
  setBounds(bounds: Rect): void;
  showInactive(): void;
  show(): void;
  focus(): void;
  hide(): void;
  isVisible(): boolean;
  isDestroyed(): boolean;
  sendEvent(event: CompanionEvent): void;
}

export interface MainWindowPort {
  show(): void;
  hide(): void;
  focus(): void;
  isMinimized(): boolean;
  restore(): void;
  isDestroyed(): boolean;
  sendEvent(event: CompanionEvent): void;
}

export interface DualWindowControllerOptions {
  directory: string;
  screen: DualWindowScreenPort;
  shortcuts: DualWindowShortcutPort;
  onEnsureCompanionPanel?: () => void;
  onEnsureMainWindow?: (pendingNav?: OpenMainWindowInput) => void;
  onVisibilityChanged?: (visible: boolean) => void;
  onHotkeyChanged?: () => void;
}

const position = {
  x: z.number().int().min(-32768).max(32768).optional(),
  y: z.number().int().min(-32768).max(32768).optional(),
  hotkey: companionHotkeySchema.default(DEFAULT_COMPANION_HOTKEY),
};
const persistedStateSchema = z.union([
  z.object({ version: z.literal(1).optional(), ...position }).strict(),
  z.object({
    version: z.literal(2), ...position, hotkey: companionHotkeySchema, visible: z.boolean(),
    theme: appThemeSchema, reduceMotion: z.boolean(), homeTaskId: z.uuid().nullable().optional(),
    mainBounds: rectSchema.optional(), todoPanelOpen: z.boolean().optional(), suggestionDismissed: z.boolean().optional(),
  }).strict(),
]).refine(value => (value.x === undefined) === (value.y === undefined));

function clampBounds(bounds: Rect, area: Rect): Rect {
  const width = Math.min(bounds.width, Math.max(1, area.width));
  const height = Math.min(bounds.height, Math.max(1, area.height));
  return {
    x: Math.max(area.x, Math.min(Math.round(bounds.x), area.x + area.width - width)),
    y: Math.max(area.y, Math.min(Math.round(bounds.y), area.y + area.height - height)),
    width, height,
  };
}

function defaultBuddy(area: Rect): Rect {
  const size = COMPANION_WINDOW_SIZES.buddy;
  return clampBounds({ x: area.x + area.width - COMPANION_EDGE_MARGIN - size.width,
    y: area.y + area.height - COMPANION_EDGE_MARGIN - size.height, ...size }, area);
}

export class DualWindowController {
  private readonly options: DualWindowControllerOptions;
  private companion: CompanionPanelPort | null = null;
  private main: MainWindowPort | null = null;
  private mode: CompanionMode = 'buddy';
  private previewTaskId: string | null = null;
  private commandTaskId: string | null = null;
  private unreadTaskIds: string[] = [];
  private bubblePlacement: 'above' | 'below' = 'above';
  private homeTaskId: string | null = null;
  private hotkey: CompanionHotkey = DEFAULT_COMPANION_HOTKEY;
  private registeredHotkey: CompanionHotkey | null = null;
  private hotkeyConflict = false;
  private visible = true;
  private theme: AppTheme = 'dark';
  private reduceMotion = false;
  private todoPanelOpen: boolean | undefined = undefined;
  private suggestionDismissed: boolean | undefined = undefined;
  private mainBounds: Rect | null = null;
  private pendingNavigation: OpenMainWindowInput | null = null;
  private mainFocused = false;
  private draftDirty = false;
  private lastDirtyEscapeAt = 0;
  private applyingBounds = false;
  private pendingSummon = false;
  private pendingHandoff: { id: string; until: number } | null = null;
  private anchor: Rect;
  private bounds: Rect;
  private writeQueue: Promise<void> = Promise.resolve();

  constructor(options: DualWindowControllerOptions) {
    this.options = options;
    this.anchor = defaultBuddy(options.screen.getPrimaryWorkArea());
    this.bounds = { ...this.anchor };
  }

  async load(): Promise<void> {
    this.anchor = defaultBuddy(this.options.screen.getPrimaryWorkArea());
    this.bounds = { ...this.anchor };
    this.mode = 'buddy';
    this.previewTaskId = null;
    this.commandTaskId = null;
    this.unreadTaskIds = [];
    this.bubblePlacement = 'above';
    this.homeTaskId = null;
    this.draftDirty = false;
    this.lastDirtyEscapeAt = 0;
    this.hotkey = DEFAULT_COMPANION_HOTKEY;
    this.visible = true;
    this.theme = 'dark';
    this.reduceMotion = false;
    this.todoPanelOpen = undefined;
    this.suggestionDismissed = undefined;
    this.mainBounds = null;
    this.pendingNavigation = null;
    let parsed: z.infer<typeof persistedStateSchema>;
    try {
      parsed = persistedStateSchema.parse(JSON.parse(await readFile(join(this.options.directory, WINDOW_STATE_FILE), 'utf8')));
    } catch {
      return;
    }
    this.hotkey = parsed.hotkey;
    if (parsed.version === 2) {
      this.visible = parsed.visible;
      this.theme = parsed.theme;
      this.reduceMotion = parsed.reduceMotion;
      this.homeTaskId = parsed.homeTaskId ?? null;
      this.todoPanelOpen = parsed.todoPanelOpen;
      this.suggestionDismissed = parsed.suggestionDismissed;
      if (parsed.mainBounds) {
        this.mainBounds = clampBounds({
          ...parsed.mainBounds,
          width: Math.max(MAIN_WINDOW_MIN_SIZE.width, parsed.mainBounds.width),
          height: Math.max(MAIN_WINDOW_MIN_SIZE.height, parsed.mainBounds.height),
        }, this.options.screen.getWorkAreaForBounds(parsed.mainBounds));
      }
    }
    if (parsed.x !== undefined && parsed.y !== undefined) {
      const candidate = { x: parsed.x, y: parsed.y, ...COMPANION_WINDOW_SIZES.buddy };
      this.anchor = clampBounds(candidate, this.options.screen.getWorkAreaForBounds(candidate));
      this.bounds = { ...this.anchor };
    }
  }

  getInitialCompanionBounds(): Rect { return { ...this.bounds }; }

  getInitialMainBounds(): Rect {
    if (this.mainBounds) {
      return clampBounds({
        ...this.mainBounds,
        width: Math.max(MAIN_WINDOW_MIN_SIZE.width, this.mainBounds.width),
        height: Math.max(MAIN_WINDOW_MIN_SIZE.height, this.mainBounds.height),
      }, this.options.screen.getWorkAreaForBounds(this.mainBounds));
    }
    const area = this.options.screen.getPrimaryWorkArea();
    return clampBounds({ x: area.x + (area.width - MAIN_WINDOW_DEFAULT_SIZE.width) / 2,
      y: area.y + (area.height - MAIN_WINDOW_DEFAULT_SIZE.height) / 2, ...MAIN_WINDOW_DEFAULT_SIZE }, area);
  }

  getState(): CompanionWindowState {
    return {
      mode: this.mode, previewTaskId: this.previewTaskId, homeTaskId: this.homeTaskId, hotkey: this.hotkey, hotkeyConflict: this.hotkeyConflict,
      visible: this.visible, bounds: { ...this.bounds }, theme: this.theme, reduceMotion: this.reduceMotion,
      ...(this.commandTaskId ? { commandTaskId: this.commandTaskId } : {}),
      ...(this.unreadTaskIds.length ? { unreadTaskIds: [...this.unreadTaskIds] } : {}),
      ...(this.mode === 'bubble' && this.bubblePlacement === 'below' ? { bubbleBelow: true } : {}),
      ...(this.mainBounds ? { mainBounds: { ...this.mainBounds } } : {}),
      ...(this.todoPanelOpen !== undefined ? { todoPanelOpen: this.todoPanelOpen } : {}),
      ...(this.suggestionDismissed !== undefined ? { suggestionDismissed: this.suggestionDismissed } : {}),
      ...(this.pendingNavigation ? { pendingNavigation: { ...this.pendingNavigation } } : {}),
    };
  }

  markTasksUnread(taskIds: string[]): CompanionWindowState {
    let changed = false;
    for (const id of taskIds) {
      if (!id || id === this.homeTaskId || this.unreadTaskIds.includes(id)) continue;
      this.unreadTaskIds.push(id);
      changed = true;
    }
    return changed ? this.notify() : this.getState();
  }

  pruneUnreadTasks(activeTaskIds: Set<string>): CompanionWindowState {
    const next = this.unreadTaskIds.filter(id => id !== this.homeTaskId && activeTaskIds.has(id));
    if (next.length === this.unreadTaskIds.length) return this.getState();
    this.unreadTaskIds = next;
    return this.notify();
  }

  private removeUnread(taskIds?: string[]): boolean {
    if (!this.unreadTaskIds.length) return false;
    if (!taskIds) {
      this.unreadTaskIds = [];
      return true;
    }
    const targetSet = new Set(taskIds);
    const next = this.unreadTaskIds.filter(id => !targetSet.has(id));
    if (next.length === this.unreadTaskIds.length) return false;
    this.unreadTaskIds = next;
    return true;
  }

  consumePendingNavigation(): OpenMainWindowInput | null {
    const next = this.pendingNavigation;
    this.pendingNavigation = null;
    return next ? { ...next } : null;
  }

  async setMainBounds(bounds: Rect): Promise<void> {
    const valid = rectSchema.parse(bounds);
    const area = this.options.screen.getWorkAreaForBounds(valid);
    this.mainBounds = clampBounds({
      ...valid,
      width: Math.max(MAIN_WINDOW_MIN_SIZE.width, valid.width),
      height: Math.max(MAIN_WINDOW_MIN_SIZE.height, valid.height),
    }, area);
    await this.persist();
  }

  attachCompanion(win: CompanionPanelPort): void {
    this.companion = win;
    this.applyBounds();
    if (this.pendingSummon) {
      this.pendingSummon = false;
      win.show(); win.focus();
      win.sendEvent({ kind: 'state', state: this.getState() });
      win.sendEvent({ kind: 'summon', mode: 'command' });
    } else this.syncPanelVisibility();
  }
  detachCompanion(win: CompanionPanelPort): void { if (this.companion === win) this.companion = null; }
  attachMain(win: MainWindowPort): void { this.main = win; }
  detachMain(win: MainWindowPort): void { if (this.main === win) this.main = null; }

  private applyBounds(): void {
    if (!this.companion || this.companion.isDestroyed()) return;
    this.applyingBounds = true;
    try { this.companion.setBounds(this.bounds); } finally { this.applyingBounds = false; }
  }

  /** 主窗聚焦时收起小方盒，避免悬浮窗压住主窗右下角动作按钮。 */
  private syncPanelVisibility(): void {
    if (!this.companion || this.companion.isDestroyed()) return;
    const shouldShow = this.visible && !(this.mainFocused && this.mode === 'buddy');
    if (shouldShow && !this.companion.isVisible()) this.companion.showInactive();
    else if (!shouldShow && this.companion.isVisible()) this.companion.hide();
  }

  private emit(event: CompanionEvent): void {
    if (this.companion && !this.companion.isDestroyed()) this.companion.sendEvent(event);
    if (this.main && !this.main.isDestroyed()) this.main.sendEvent(event);
  }

  private notify(): CompanionWindowState {
    const state = this.getState();
    this.emit({ kind: 'state', state });
    return state;
  }

  setMode(mode: CompanionMode, options?: { focus?: boolean; taskId?: string | null; clearUnreadTaskIds?: string[] }): CompanionWindowState {
    this.mode = companionModeSchema.parse(mode);
    const screen = this.options.screen;
    this.lastDirtyEscapeAt = 0;
    if (options?.clearUnreadTaskIds?.length) this.removeUnread(options.clearUnreadTaskIds);
    if (mode === 'buddy') {
      this.previewTaskId = null;
      this.commandTaskId = null;
      this.bubblePlacement = 'above';
      this.draftDirty = false;
      this.pendingHandoff = null;
      this.anchor = clampBounds({ ...this.anchor, ...COMPANION_WINDOW_SIZES.buddy }, screen.getWorkAreaForBounds(this.anchor));
      this.bounds = { ...this.anchor };
    } else if (mode === 'command' || mode === 'preview') {
      this.bubblePlacement = 'above';
      if (mode === 'preview' && options?.taskId) {
        this.previewTaskId = options.taskId;
        this.removeUnread([options.taskId]);
      } else if (mode === 'preview') {
        this.previewTaskId = this.previewTaskId;
        if (this.previewTaskId) this.removeUnread([this.previewTaskId]);
      } else if (mode === 'command' && options && 'taskId' in options) {
        this.commandTaskId = options.taskId ?? null;
      }
      const area = screen.getWorkAreaAtCursor();
      const size = COMPANION_WINDOW_SIZES[mode];
      this.bounds = clampBounds({ x: area.x + (area.width - size.width) / 2,
        y: area.y + (area.height - size.height) / 2, ...size }, area);
    } else {
      const size = COMPANION_WINDOW_SIZES.bubble;
      const area = screen.getWorkAreaForBounds(this.anchor);
      const aboveY = this.anchor.y - size.height;
      const belowY = this.anchor.y + this.anchor.height;
      const placeBelow = aboveY < area.y && belowY + size.height <= area.y + area.height;
      this.bubblePlacement = placeBelow ? 'below' : 'above';
      this.bounds = clampBounds({ x: this.anchor.x + this.anchor.width - size.width,
        y: placeBelow ? belowY : aboveY, ...size }, area);
    }
    this.applyBounds();
    if (this.companion && !this.companion.isDestroyed()) {
      if (options?.focus) { this.companion.show(); this.companion.focus(); }
      else this.syncPanelVisibility();
    }
    return this.notify();
  }

  resizeCompanion(input: ResizeCompanionInput): CompanionWindowState {
    const size = resizeCompanionInputSchema.parse(input);
    if (this.mode !== 'command' && this.mode !== 'bubble') return this.getState();
    if (this.bounds.width === size.width && this.bounds.height === size.height) return this.getState();
    if (this.mode === 'command') {
      // 顶部锚定：高度随内容向下生长，避免每次缩放绕中心跳动。
      const area = this.options.screen.getWorkAreaForBounds(this.bounds);
      this.bounds = clampBounds({ x: this.bounds.x, y: this.bounds.y, ...size }, area);
    } else {
      const area = this.options.screen.getWorkAreaForBounds(this.anchor);
      const y = this.bubblePlacement === 'below' ? this.anchor.y + this.anchor.height : this.anchor.y - size.height;
      this.bounds = clampBounds({ x: this.anchor.x + this.anchor.width - size.width, y, ...size }, area);
    }
    this.applyBounds();
    return this.notify();
  }

  summonCommand(): CompanionWindowState {
    const detached = !this.companion || this.companion.isDestroyed();
    if (detached) this.pendingSummon = true;
    const state = this.setMode('command', { focus: !detached });
    if (detached) this.options.onEnsureCompanionPanel?.();
    else this.emit({ kind: 'summon', mode: 'command' });
    return state;
  }

  toggleFromHotkey(): CompanionWindowState {
    if (this.mode !== 'command' || (!this.visible && !this.companion?.isVisible())) return this.summonCommand();
    this.draftDirty = false;
    return this.setMode('buddy');
  }
  handleCompanionBlur(): CompanionWindowState {
    if (this.companion && !this.companion.isVisible()) return this.getState();
    if (this.draftDirty) return this.getState();
    return this.mode === 'command' || this.mode === 'bubble' ? this.setMode('buddy') : this.getState();
  }
  handleCompanionEscape(): CompanionWindowState {
    if (this.mode === 'bubble' || ((this.mode === 'command' || this.mode === 'preview') && !this.draftDirty)) {
      this.lastDirtyEscapeAt = 0;
      return this.setMode('buddy');
    }
    if (this.mode === 'command' && this.draftDirty) {
      const now = Date.now();
      if (now - this.lastDirtyEscapeAt <= 1800) {
        this.lastDirtyEscapeAt = 0;
        return this.setMode('buddy');
      }
      this.lastDirtyEscapeAt = now;
      this.emit({ kind: 'escape-hint', mode: 'command' });
    }
    return this.getState();
  }
  setDraftDirty(dirty: boolean): void {
    this.draftDirty = dirty;
    if (!dirty) this.lastDirtyEscapeAt = 0;
  }

  private hasActiveHandoff(): boolean {
    if (!this.pendingHandoff) return false;
    if (Date.now() < this.pendingHandoff.until) return true;
    this.pendingHandoff = null;
    return false;
  }

  handleMainFocus(): CompanionWindowState {
    this.mainFocused = true;
    if (this.mode !== 'buddy' && !this.hasActiveHandoff()) return this.setMode('buddy');
    this.syncPanelVisibility();
    return this.getState();
  }

  handleMainBlur(): CompanionWindowState {
    if (this.mainFocused) {
      this.mainFocused = false;
      // 只恢复小方盒；展开态由 setMode 自己维护显示与焦点，避免 showInactive 抢走焦点。
      if (this.mode === 'buddy') this.syncPanelVisibility();
    }
    return this.getState();
  }

  acknowledgeHandoff(handoffId: string, ok = true): void {
    if (this.pendingHandoff?.id === handoffId) this.pendingHandoff = null;
    this.emit({ kind: 'handoff-ack', handoffId, ok });
    if (ok && this.mode !== 'buddy') this.setMode('buddy');
  }

  async setVisible(visible: boolean): Promise<CompanionWindowState> {
    this.visible = visible;
    if (!visible) { this.draftDirty = false; this.setMode('buddy'); }
    else if (this.companion && !this.companion.isDestroyed()) this.syncPanelVisibility();
    else this.options.onEnsureCompanionPanel?.();
    this.options.onVisibilityChanged?.(visible);
    const state = this.notify();
    await this.persist();
    return state;
  }

  async resetPosition(): Promise<CompanionWindowState> {
    this.anchor = defaultBuddy(this.options.screen.getPrimaryWorkArea());
    if (this.mode === 'buddy') { this.bounds = { ...this.anchor }; this.applyBounds(); }
    const state = this.notify();
    await this.persist();
    return state;
  }

  async moveCompanion(input: MoveCompanionInput): Promise<CompanionWindowState> {
    const value = moveCompanionInputSchema.parse(input);
    if (this.mode !== 'buddy') return this.getState();
    const candidate = { x: value.x, y: value.y, ...COMPANION_WINDOW_SIZES.buddy };
    const clamped = clampBounds(candidate, this.options.screen.getWorkAreaForBounds(candidate));
    this.anchor = clamped;
    this.bounds = { ...clamped };
    this.applyBounds();
    if (value.commit) {
      const state = this.notify();
      await this.persist();
      return state;
    }
    return this.getState();
  }

  registerHotkey(): CompanionWindowState {
    if (this.registeredHotkey) {
      try { this.options.shortcuts.unregister(this.registeredHotkey); } catch { /* Platform shutdown. */ }
      this.registeredHotkey = null;
    }
    this.hotkeyConflict = false;
    if (this.hotkey !== 'disabled') {
      try {
        if (this.options.shortcuts.register(this.hotkey, () => this.toggleFromHotkey())) this.registeredHotkey = this.hotkey;
        else this.hotkeyConflict = true;
      } catch { this.hotkeyConflict = true; }
    }
    this.options.onHotkeyChanged?.();
    return this.notify();
  }

  async setHotkey(hotkey: CompanionHotkey): Promise<CompanionWindowState> {
    this.hotkey = companionHotkeySchema.parse(hotkey);
    const state = this.registerHotkey();
    await this.persist();
    return state;
  }

  async setPreferences(input: SetAppPreferencesInput): Promise<CompanionWindowState> {
    const value = setAppPreferencesInputSchema.parse(input);
    if (value.theme !== undefined) this.theme = value.theme;
    if (value.reduceMotion !== undefined) this.reduceMotion = value.reduceMotion;
    if (value.homeTaskId !== undefined) this.homeTaskId = value.homeTaskId;
    if (value.todoPanelOpen !== undefined) this.todoPanelOpen = value.todoPanelOpen;
    if (value.suggestionDismissed !== undefined) this.suggestionDismissed = value.suggestionDismissed;
    const state = this.notify();
    await this.persist();
    return state;
  }

  openMainWindow(input?: OpenMainWindowInput): void {
    const value = input === undefined ? undefined : openMainWindowInputSchema.parse(input);
    const handoffId = value?.handoff?.handoffId;
    if (handoffId) {
      this.pendingHandoff = { id: handoffId, until: Date.now() + 10_000 };
    } else {
      this.pendingHandoff = null;
      if (this.mode !== 'buddy') this.setMode('buddy');
    }
    let unreadChanged = false;
    if (value?.taskId) unreadChanged = this.removeUnread([value.taskId]);
    if (!this.main || this.main.isDestroyed()) {
      this.pendingNavigation = value ? { ...value, view: value.view ?? 'workbench' } : null;
      this.options.onEnsureMainWindow?.(value);
      if (unreadChanged) this.notify();
      return;
    }
    this.pendingNavigation = null;
    if (this.main.isMinimized()) this.main.restore();
    this.main.show(); this.main.focus();
    if (unreadChanged) this.notify();
    if (value) this.main.sendEvent({ kind: 'navigate', ...value, view: value.view ?? 'workbench' });
  }
  handleMainCloseRequested(input: { quitting: boolean }): { preventDefault: boolean } {
    if (input.quitting) return { preventDefault: false };
    if (this.main && !this.main.isDestroyed()) this.main.hide();
    return { preventDefault: true };
  }
  handleCompanionMoved(movedBounds: Rect): void {
    if (this.applyingBounds) return;
    this.bounds = clampBounds(movedBounds, this.options.screen.getWorkAreaForBounds(movedBounds));
    if (this.mode === 'buddy') { this.anchor = { ...this.bounds }; void this.persist().catch(() => {}); }
  }
  reclampToDisplay(): CompanionWindowState {
    this.anchor = clampBounds(this.anchor, this.options.screen.getWorkAreaForBounds(this.anchor));
    this.bounds = this.mode === 'buddy' ? { ...this.anchor }
      : clampBounds(this.bounds, this.options.screen.getWorkAreaForBounds(this.bounds));
    this.applyBounds();
    return this.notify();
  }
  broadcastSync(scope: 'workspace' | 'agent' | 'browser' | 'preferences'): void { this.emit({ kind: 'sync', scope }); }

  private persist(): Promise<void> {
    const payload = {
      version: 2, x: this.anchor.x, y: this.anchor.y, hotkey: this.hotkey,
      visible: this.visible, theme: this.theme, reduceMotion: this.reduceMotion, homeTaskId: this.homeTaskId,
      ...(this.mainBounds ? { mainBounds: this.mainBounds } : {}),
      ...(this.todoPanelOpen !== undefined ? { todoPanelOpen: this.todoPanelOpen } : {}),
      ...(this.suggestionDismissed !== undefined ? { suggestionDismissed: this.suggestionDismissed } : {}),
    };
    const operation = this.writeQueue.catch(() => {}).then(async () => {
      await mkdir(this.options.directory, { recursive: true, mode: 0o700 });
      const path = join(this.options.directory, WINDOW_STATE_FILE);
      const temporary = `${path}.${randomUUID()}.tmp`;
      try {
        await writeFile(temporary, JSON.stringify(payload, null, 2), { mode: 0o600 });
        await rename(temporary, path);
      } catch (error) { await rm(temporary, { force: true }).catch(() => {}); throw error; }
    });
    this.writeQueue = operation;
    return operation;
  }
  async flush(): Promise<void> { await this.writeQueue; }
  async dispose(): Promise<void> {
    if (this.registeredHotkey) {
      try { this.options.shortcuts.unregister(this.registeredHotkey); } catch { /* Platform shutdown. */ }
      this.registeredHotkey = null;
    }
    await this.flush();
  }
}
