import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { UserError } from '../storage/domain.ts';
import {
  computeDragWakeZones,
  isInteractiveIslandSurface,
  requiresFullCanvasPointerCapture,
  resolveIslandLayout,
} from './island-machine.ts';
import { projectIslandSurface, selectedIslandCard } from './island-projector.ts';
import type {
  IslandPendingIntervention, IslandProjection, IslandProjectorInput, IslandSelection, IslandTaskSnapshot,
} from './island-projector.ts';
import type { CommitmentRecord, OfferRecord } from '../core/proactivity-contract.ts';
import { desktopControlBannerSchema, type DesktopControlBanner } from './companion-state.ts';
import type { IslandDisplayGeometry, IslandDrawerTab, IslandSurface } from './island-machine.ts';
import type { HelperDisplayMetrics, HelperDragState, HelperDragZone, HelperStatus } from './macos-helper-contract.ts';
import type { PermissionSetupSnapshot } from './contract.ts';

export const MAIN_WINDOW_DEFAULT_SIZE = { width: 1220, height: 780 } as const;
export const MAIN_WINDOW_MIN_SIZE = { width: 960, height: 640 } as const;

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
const responseModeSchema = z.enum(['normal', 'focus', 'silent']);
export type ResponseMode = z.infer<typeof responseModeSchema>;
export interface SystemThemePort {
  isDark(): boolean;
  subscribe(listener: () => void): () => void;
}

export const MAIN_WINDOW_VIEWS = ['workbench', 'settings'] as const;
export const mainWindowViewSchema = z.enum(MAIN_WINDOW_VIEWS);
export type MainWindowView = z.infer<typeof mainWindowViewSchema>;

export const SETTINGS_SECTIONS = [
  'model-usage',
  'general',
  'hotkey-companion',
  'browser',
  'screen',
  'voice',
  'local-files',
  'external-agents',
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

export interface DisplayDescriptor {
  id: number;
  bounds: Rect;
  workArea: Rect;
}

export const rectSchema = z.object({
  x: z.number().int().min(-32768).max(32768),
  y: z.number().int().min(-32768).max(32768),
  width: z.number().int().min(100).max(8192),
  height: z.number().int().min(100).max(8192),
}).strict();

export const islandDrawerTabSchema = z.enum(['chat', 'tasks', 'materials']);

export interface CompanionWindowState {
  previewTaskId: string | null;
  commandTaskId?: string | null;
  unreadTaskIds?: string[];
  homeTaskId: string | null;
  hotkey: CompanionHotkey;
  hotkeyConflict: boolean;
  bounds: Rect;
  surface: IslandSurface;
  drawerOpen: boolean;
  drawerTab: IslandDrawerTab;
  stealth: boolean;
  displayGeometry: IslandDisplayGeometry;
  helperStatus: HelperStatus;
  mainBounds?: Rect;
  todoPanelOpen?: boolean;
  suggestionDismissed?: boolean;
  pendingNavigation?: OpenMainWindowInput;
  theme: AppTheme;
  followSystem?: boolean;
  responseMode?: ResponseMode;
  reduceMotion: boolean;
  desktopControl: DesktopControlBanner | null;
  permissionSetup?: PermissionSetupSnapshot;
  /** Single pure surface decision shared by host IPC, the island renderer and tests. */
  projection: IslandProjection;
}

export const companionHandoffSchema = z.object({
  text: z.string().max(20000),
  target: z.object({ browserId: z.string().min(1), tabId: z.number().int().min(1) }).strict().optional(),
  taskId: z.uuid().nullable().optional(),
  handoffId: z.uuid().optional(),
  stagedImageIds: z.array(z.uuid()).optional(),
  stagedFileContextIds: z.array(z.uuid()).max(20).optional(),
  // 保留旧交接标记，工作台据此拒收，避免把旧草稿交给当前会话。
  newTask: z.boolean().optional(),
}).strict();
export type CompanionHandoff = z.infer<typeof companionHandoffSchema>;

export const setCompanionHotkeyInputSchema = z.object({
  hotkey: companionHotkeySchema,
}).strict();
export type SetCompanionHotkeyInput = z.infer<typeof setCompanionHotkeyInputSchema>;

export const setCompanionStealthInputSchema = z.object({
  stealth: z.boolean(),
}).strict();
export type SetCompanionStealthInput = z.infer<typeof setCompanionStealthInputSchema>;

export const setCompanionMousePassthroughInputSchema = z.object({
  ignore: z.boolean(),
}).strict();
export type SetCompanionMousePassthroughInput = z.infer<typeof setCompanionMousePassthroughInputSchema>;

export const setCompanionHoverInputSchema = z.object({
  hovering: z.boolean(),
}).strict();
export type SetCompanionHoverInput = z.infer<typeof setCompanionHoverInputSchema>;

const clearUnreadTaskIds = z.array(z.uuid()).max(100).optional();
export const setCompanionSurfaceInputSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('collapse'), clearUnreadTaskIds }).strict(),
  z.object({
    action: z.literal('show_item'), kind: z.enum(['approval', 'delivery', 'offer']),
    key: z.string().min(1).max(2048),
  }).strict(),
  z.object({
    action: z.literal('open_drawer'),
    tab: islandDrawerTabSchema.optional(),
    taskId: z.uuid().nullable().optional(),
    focus: z.boolean().optional(),
    clearUnreadTaskIds,
  }).strict(),
  z.object({
    action: z.literal('open_preview'),
    taskId: z.uuid(),
    focus: z.boolean().optional(),
    clearUnreadTaskIds,
  }).strict(),
  z.object({ action: z.literal('dismiss_delivery'), clearUnreadTaskIds }).strict(),
]);
export type SetCompanionSurfaceInput = z.infer<typeof setCompanionSurfaceInputSchema>;

export const setCompanionDraftDirtyInputSchema = z.object({
  dirty: z.boolean(),
}).strict();
export type SetCompanionDraftDirtyInput = z.infer<typeof setCompanionDraftDirtyInputSchema>;

export const companionDeliveryAckInputSchema = z.object({
  taskId: z.uuid(),
}).strict();
export type CompanionDeliveryAckInput = z.infer<typeof companionDeliveryAckInputSchema>;

export const setCompanionFocusTaskInputSchema = z.object({
  taskId: z.uuid().nullable(),
}).strict();
export type SetCompanionFocusTaskInput = z.infer<typeof setCompanionFocusTaskInputSchema>;

export const companionOfferCollapseInputSchema = z.object({
  offerId: z.uuid(),
}).strict();
export type CompanionOfferCollapseInput = z.infer<typeof companionOfferCollapseInputSchema>;

export const setAppPreferencesInputSchema = z.object({
  theme: appThemeSchema.or(z.literal('system')).optional(),
  responseMode: responseModeSchema.optional(),
  reduceMotion: z.boolean().optional(),
  homeTaskId: z.uuid().nullable().optional(),
  todoPanelOpen: z.boolean().optional(),
  suggestionDismissed: z.boolean().optional(),
}).strict();
export type SetAppPreferencesInput = z.infer<typeof setAppPreferencesInputSchema>;

export const openMainWindowInputSchema = z.object({
  view: mainWindowViewSchema.optional(),
  taskId: z.uuid().optional(),
  resetTask: z.boolean().optional(),
  settingsSection: settingsSectionSchema.optional(),
  handoff: companionHandoffSchema.optional(),
}).strict();
export type OpenMainWindowInput = z.infer<typeof openMainWindowInputSchema>;

export type CompanionEvent =
  | import('./material-contract.ts').MaterialPanelEvent
  | { kind: 'material-quote'; title: string; text: string }
  | { kind: 'material-library' }
  | { kind: 'summon' }
  | { kind: 'short-reply'; text: string }
  | { kind: 'state'; state: CompanionWindowState }
  | { kind: 'navigate'; view: MainWindowView; taskId?: string; resetTask?: boolean; settingsSection?: SettingsSection; handoff?: CompanionHandoff }
  | { kind: 'handoff-ack'; handoffId: string; ok?: boolean }
  | { kind: 'sync'; scope: 'workspace' | 'agent' | 'browser' | 'preferences' }
  | {
    kind: 'voice-submitted';
    scope: 'companion' | 'permanent' | 'draft' | `task:${string}`;
    taskId: string;
    runId: string;
    imageIds: string[];
  };

export const WINDOW_STATE_FILE = 'window-state.json';

/** Content the host feeds from the workspace + proactivity store; island flags stay controller-owned. */
export type IslandProjectionContent = {
  externalReceipts?: IslandProjectorInput['externalReceipts'];
  externalDeliveries?: IslandProjectorInput['externalDeliveries'];
  tasks: readonly IslandTaskSnapshot[];
  pendingInterventions?: readonly IslandPendingIntervention[];
  activeOffers?: readonly OfferRecord[];
  dueCommitments?: readonly CommitmentRecord[];
  hasActiveTasks?: boolean;
};

export interface DualWindowScreenPort {
  getPrimaryDisplay(): DisplayDescriptor;
  getDisplayMatching(bounds: Rect): DisplayDescriptor;
  getDisplayAtCursor(): DisplayDescriptor;
  getAllDisplays(): DisplayDescriptor[];
  getCursorScreenPoint?(): { x: number; y: number };
}

export interface DualWindowShortcutPort {
  register(accelerator: string, callback: () => void): boolean;
  unregister(accelerator: string): void;
}

export interface CompanionPanelPort {
  getBounds(): Rect;
  setBounds(bounds: Rect): void;
  showInactive(): void;
  releaseFocus?(): void;
  show(): void;
  focus(): void;
  hide(): void;
  isVisible(): boolean;
  isDestroyed(): boolean;
  setIgnoreMouseEvents?(ignore: boolean, options?: { forward?: boolean }): void;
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
  onAppearance?: (state: CompanionWindowState) => void;
  /** A summon remembers the frontmost external window; any dismissal forgets it. */
  onSummonTarget?: (active: boolean) => void;
  onCompanionDismiss?: () => void;
  onPermissionReopen?: () => void;
  onHotkeyChanged?: () => void;
  systemTheme?: SystemThemePort;
  onResponseModeChanged?: (mode: ResponseMode) => void;
  now?: () => number;
}

const CURSOR_DWELL_MS = 450;
const HOVER_GUARD_INTERVAL_MS = 120;

const legacyPosition = {
  x: z.number().int().min(-32768).max(32768).optional(),
  y: z.number().int().min(-32768).max(32768).optional(),
  hotkey: companionHotkeySchema.default(DEFAULT_COMPANION_HOTKEY),
};
const persistedStateSchema = z.union([
  z.object({ version: z.literal(1).optional(), ...legacyPosition }).strict(),
  z.object({
    version: z.literal(2), ...legacyPosition, hotkey: companionHotkeySchema, visible: z.boolean(),
    theme: appThemeSchema, reduceMotion: z.boolean(), homeTaskId: z.uuid().nullable().optional(),
    mainBounds: rectSchema.optional(), todoPanelOpen: z.boolean().optional(), suggestionDismissed: z.boolean().optional(),
  }).strict(),
  z.object({
    version: z.literal(3), hotkey: companionHotkeySchema, stealth: z.boolean(),
    followSystem: z.boolean().optional(), responseMode: responseModeSchema.optional(),
    theme: appThemeSchema, reduceMotion: z.boolean(), homeTaskId: z.uuid().nullable().optional(),
    mainBounds: rectSchema.optional(), todoPanelOpen: z.boolean().optional(), suggestionDismissed: z.boolean().optional(),
  }).strict(),
]).refine(value => value.version === 3 || (value.x === undefined) === (value.y === undefined));

function clampBounds(bounds: Rect, area: Rect): Rect {
  const width = Math.min(bounds.width, Math.max(1, area.width));
  const height = Math.min(bounds.height, Math.max(1, area.height));
  return {
    x: Math.max(area.x, Math.min(Math.round(bounds.x), area.x + area.width - width)),
    y: Math.max(area.y, Math.min(Math.round(bounds.y), area.y + area.height - height)),
    width, height,
  };
}

function sameRect(a: Rect, b: Rect): boolean {
  return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
}

export class DualWindowController {
  private readonly options: DualWindowControllerOptions;
  private companion: CompanionPanelPort | null = null;
  private main: MainWindowPort | null = null;
  private previewTaskId: string | null = null;
  private commandTaskId: string | null = null;
  private unreadTaskIds: string[] = [];
  private passthroughRequested = true;
  private drawerOpen = false;
  private drawerTab: IslandDrawerTab = 'chat';
  private stealth = false;
  private voiceListeningActive = false;
  private permissionSetupActive = false;
  private permissionSetup: PermissionSetupSnapshot = { steps: [], totalSteps: 0, completedCount: 0 };
  private pendingPermissionSetup: PermissionSetupSnapshot = { steps: [], totalSteps: 0, completedCount: 0 };
  private permissionSetupTimer: ReturnType<typeof setTimeout> | null = null;
  private dismissedPermissionKinds = new Set<PermissionSetupSnapshot['steps'][number]['kind']>();
  private desktopControl: DesktopControlBanner | null = null;
  private stopBannerPassthrough = false;
  private hovering = false;
  private dragInWakeZone = false;
  private hasActiveTasks = false;
  private hasPendingIntervention = false;
  private pendingTaskId: string | null = null;
  private pendingInterventionKey: string | null = null;
  private dismissedPendingKeys = new Set<string>();
  private focusedInterventionKey: string | null = null;
  private focusedTaskId: string | null = null;
  private collapsedOfferIds: string[] = [];
  private collapsedDeliveries = new Map<string, string | undefined>();
  private content: IslandProjectionContent | null = null;
  private helperStatus: HelperStatus = 'unsupported';
  private helperDisplays: HelperDisplayMetrics[] = [];
  private displays: DisplayDescriptor[] = [];
  private displayId: number;
  private displayGeometry: IslandDisplayGeometry;
  private bounds: Rect;
  private homeTaskId: string | null = null;
  private hotkey: CompanionHotkey = DEFAULT_COMPANION_HOTKEY;
  private registeredHotkey: CompanionHotkey | null = null;
  private hotkeyConflict = false;
  private theme: AppTheme = 'dark';
  private followSystem = false;
  private responseMode: ResponseMode = 'normal';
  private readonly unsubscribeTheme?: () => void;
  private reduceMotion = false;
  private todoPanelOpen: boolean | undefined = undefined;
  private suggestionDismissed: boolean | undefined = undefined;
  private mainBounds: Rect | null = null;
  private pendingNavigation: OpenMainWindowInput | null = null;
  private mainFocused = false;
  private appHidden = false;
  private cursorDwell: { displayId: number; since: number };
  private readonly now: () => number;
  private draftDirty = false;
  private selected?: IslandSelection;
  private reading?: IslandSelection;
  private pendingSummon = false;
  private pendingHandoff: { id: string; until: number } | null = null;
  private lastIgnoreMouseEvents: boolean | null = null;
  private hoverGuardTimer: ReturnType<typeof setInterval> | null = null;
  private writeQueue: Promise<void> = Promise.resolve();

  constructor(options: DualWindowControllerOptions) {
    this.options = options;
    this.unsubscribeTheme = options.systemTheme?.subscribe(() => {
      if (!this.followSystem) return;
      const theme = this.systemAppearance();
      if (this.theme === theme) return;
      this.theme = theme;
      this.notify();
    });
    const display = options.screen.getPrimaryDisplay();
    this.displays = options.screen.getAllDisplays().length ? options.screen.getAllDisplays() : [display];
    this.displayId = display.id;
    const layout = resolveIslandLayout(display);
    this.displayGeometry = layout.geometry;
    this.bounds = layout.bounds;
    this.now = options.now ?? Date.now;
    this.cursorDwell = { displayId: display.id, since: 0 };
  }

  private systemAppearance(): AppTheme {
    return this.options.systemTheme?.isDark() === false ? 'light' : 'dark';
  }

  async load(): Promise<void> {
    this.previewTaskId = null;
    this.commandTaskId = null;
    this.unreadTaskIds = [];
    this.drawerOpen = false;
    this.drawerTab = 'chat';
    this.homeTaskId = null;
    this.draftDirty = false;
    this.hotkey = DEFAULT_COMPANION_HOTKEY;
    this.stealth = false;
    this.setHoveringFlag(false);
    this.dragInWakeZone = false;
    this.hasActiveTasks = false;
    this.hasPendingIntervention = false;
    this.pendingInterventionKey = null;
    this.pendingTaskId = null;
    this.dismissedPendingKeys.clear();
    this.focusedInterventionKey = null;
    this.focusedTaskId = null;
    this.clearPermissionSetupTimer();
    this.permissionSetupActive = false;
    this.permissionSetup = { steps: [], totalSteps: 0, completedCount: 0 };
    this.dismissedPermissionKinds.clear();
    this.collapsedOfferIds = [];
    this.collapsedDeliveries.clear();
    this.content = null;
    this.selected = undefined;
    this.followSystem = Boolean(this.options.systemTheme);
    this.theme = this.systemAppearance();
    this.responseMode = 'normal';
    this.reduceMotion = false;
    this.todoPanelOpen = undefined;
    this.suggestionDismissed = undefined;
    this.mainBounds = null;
    this.pendingNavigation = null;
    this.pendingHandoff = null;
    this.pendingSummon = false;
    let parsed: z.infer<typeof persistedStateSchema>;
    try {
      parsed = persistedStateSchema.parse(JSON.parse(await readFile(join(this.options.directory, WINDOW_STATE_FILE), 'utf8')));
    } catch {
      return;
    }
    this.hotkey = parsed.hotkey;
    if (parsed.version === 2 || parsed.version === 3) {
      this.stealth = parsed.version === 2 ? !parsed.visible : parsed.stealth;
      this.followSystem = parsed.version === 3 && parsed.followSystem === true;
      this.theme = this.followSystem ? this.systemAppearance() : parsed.theme;
      if (parsed.version === 3) this.responseMode = parsed.responseMode ?? 'normal';
      this.reduceMotion = parsed.reduceMotion;
      this.homeTaskId = parsed.homeTaskId ?? null;
      this.todoPanelOpen = parsed.todoPanelOpen;
      this.suggestionDismissed = parsed.suggestionDismissed;
      if (parsed.mainBounds) {
        this.mainBounds = clampBounds({
          ...parsed.mainBounds,
          width: Math.max(MAIN_WINDOW_MIN_SIZE.width, parsed.mainBounds.width),
          height: Math.max(MAIN_WINDOW_MIN_SIZE.height, parsed.mainBounds.height),
        }, this.options.screen.getDisplayMatching(parsed.mainBounds).workArea);
      }
    }
  }

  getInitialCompanionBounds(): Rect { return { ...this.bounds }; }

  getInitialMainBounds(): Rect {
    if (this.mainBounds) {
      return clampBounds({
        ...this.mainBounds,
        width: Math.max(MAIN_WINDOW_MIN_SIZE.width, this.mainBounds.width),
        height: Math.max(MAIN_WINDOW_MIN_SIZE.height, this.mainBounds.height),
      }, this.options.screen.getDisplayMatching(this.mainBounds).workArea);
    }
    const area = this.options.screen.getPrimaryDisplay().workArea;
    return clampBounds({ x: area.x + (area.width - MAIN_WINDOW_DEFAULT_SIZE.width) / 2,
      y: area.y + (area.height - MAIN_WINDOW_DEFAULT_SIZE.height) / 2, ...MAIN_WINDOW_DEFAULT_SIZE }, area);
  }

  private currentDisplay(): DisplayDescriptor {
    return this.displays.find(display => display.id === this.displayId)
      ?? this.options.screen.getDisplayMatching(this.bounds);
  }

  /**
   * The projection is derived on demand from the host-fed content plus controller-owned island flags,
   * so no stale surface can survive a state transition. Legacy `setEnvironment` scalars still work for
   * callers that only track booleans (window-topology unit tests, minimal compositions).
   */
  private buildProjection(): IslandProjection {
    const base: Omit<IslandProjectorInput, 'tasks' | 'pendingInterventions' | 'activeOffers' | 'dueCommitments' | 'hasActiveTasks'> = {
      unreadTaskIds: this.unreadTaskIds,
      focusedTaskId: this.focusedTaskId,
      workbenchFocused: this.mainFocused,
      collapsedOfferIds: this.collapsedOfferIds,
      collapsedDeliveries: this.collapsedDeliveries,
      dismissedInterventionKeys: this.dismissedPendingKeys,
      currentFocusInterventionKey: this.focusedInterventionKey,
      quiet: this.responseMode === 'focus',
      selected: this.selected ?? (!this.passthroughRequested && this.responseMode !== 'focus' ? this.reading : undefined),
      homeTaskId: this.homeTaskId,
      island: {
        stealth: this.stealth,
        desktopControlActive: this.desktopControl !== null,
        voiceListeningActive: this.voiceListeningActive,
        dragInWakeZone: this.dragInWakeZone,
        drawerOpen: this.drawerOpen,
        hovering: this.hovering,
        permissionSetupActive: this.permissionSetupActive || Boolean(this.permissionSetup.completedFlash),
      },
    };
    if (this.content) return projectIslandSurface({ ...base, ...this.content });
    // Legacy scalar mode has no task snapshots. Do not pass `tasks: []` here: an explicit empty
    // list is authoritative ("every task is gone") and would prune legacy unread deliveries;
    // host-backed compositions always supply content and prune through setIslandContent().
    return projectIslandSurface({
      ...base,
      pendingInterventions: this.hasPendingIntervention && this.pendingInterventionKey
        ? [{
          taskId: this.pendingTaskId ?? 'pending',
          title: '待处理',
          summary: this.pendingInterventionKey,
          interventionKey: this.pendingInterventionKey,
        }]
        : [],
      activeOffers: [],
      hasActiveTasks: this.hasActiveTasks,
    });
  }

  private currentSurface(): IslandSurface {
    return this.buildProjection().surface;
  }

  private closeDrawerForVoice(): void {
    if (!this.drawerOpen) return;
    this.drawerOpen = false;
    this.previewTaskId = null;
    this.commandTaskId = null;
    this.draftDirty = false;
    this.pendingHandoff = null;
    this.setHoveringFlag(false);
    this.dragInWakeZone = false;
    this.options.onSummonTarget?.(false);
  }

  getState(): CompanionWindowState {
    return {
      previewTaskId: this.previewTaskId, homeTaskId: this.homeTaskId, hotkey: this.hotkey, hotkeyConflict: this.hotkeyConflict,
      bounds: { ...this.bounds }, surface: this.currentSurface(),
      drawerOpen: this.drawerOpen, drawerTab: this.drawerTab, stealth: this.stealth,
      displayGeometry: { ...this.displayGeometry }, helperStatus: this.helperStatus,
      theme: this.theme, reduceMotion: this.reduceMotion, desktopControl: this.desktopControl && { ...this.desktopControl },
      ...(this.followSystem && { followSystem: true }),
      ...(this.responseMode !== 'normal' && { responseMode: this.responseMode }),
      projection: this.buildProjection(),
      ...(this.permissionSetupActive || this.permissionSetup.completedFlash ? { permissionSetup: { ...this.permissionSetup, steps: this.permissionSetup.steps.map(step => ({ ...step })) } } : {}),
      ...(this.commandTaskId ? { commandTaskId: this.commandTaskId } : {}),
      ...(this.unreadTaskIds.length ? { unreadTaskIds: [...this.unreadTaskIds] } : {}),
      ...(this.mainBounds ? { mainBounds: { ...this.mainBounds } } : {}),
      ...(this.todoPanelOpen !== undefined ? { todoPanelOpen: this.todoPanelOpen } : {}),
      ...(this.suggestionDismissed !== undefined ? { suggestionDismissed: this.suggestionDismissed } : {}),
      ...(this.pendingNavigation ? { pendingNavigation: { ...this.pendingNavigation } } : {}),
    };
  }

  markTasksUnread(taskIds: string[]): CompanionWindowState {
    if (!this.addUnread(taskIds)) return this.getState();
    this.applyMousePassthrough();
    return this.notify();
  }

  private addUnread(taskIds: string[]): boolean {
    let changed = false;
    for (const id of taskIds) {
      if (this.collapsedDeliveries.delete(id)) changed = true;
      if (!id || id === this.homeTaskId || this.unreadTaskIds.includes(id)) continue;
      // The workbench is already looking at this task: per-item read consumes it immediately.
      if (this.mainFocused && id === this.focusedTaskId) continue;
      this.unreadTaskIds.push(id);
      changed = true;
    }
    return changed;
  }

  pruneUnreadTasks(activeTaskIds: Set<string>): CompanionWindowState {
    const next = this.unreadTaskIds.filter(id => id !== this.homeTaskId && activeTaskIds.has(id));
    const focusedStillActive = this.focusedTaskId === null || activeTaskIds.has(this.focusedTaskId);
    if (next.length === this.unreadTaskIds.length && focusedStillActive) return this.getState();
    this.unreadTaskIds = next;
    if (!focusedStillActive) this.focusedTaskId = null;
    this.applyMousePassthrough();
    return this.notify();
  }

  getFocusedTaskId(): string | null { return this.focusedTaskId; }

  /** Per-item read acknowledgement: only the named task's unread delivery disappears. */
  ackDelivery(taskId: string): CompanionWindowState {
    if (!this.removeUnread([taskId])) return this.getState();
    if (this.selected?.kind === 'delivery' && this.selected.key === taskId) this.selected = undefined;
    if (this.reading?.key === taskId) this.reading = undefined;
    this.applyMousePassthrough();
    return this.notify();
  }

  /** Workbench focus marks that task read; other tasks' unread deliveries survive untouched. */
  setFocusedTask(taskId: string | null): CompanionWindowState {
    const next = taskId && taskId !== this.homeTaskId ? taskId : null;
    const focusChanged = this.focusedTaskId !== next;
    this.focusedTaskId = next;
    const unreadChanged = next ? this.removeUnread([next]) : false;
    if (!focusChanged && !unreadChanged) return this.getState();
    this.applyMousePassthrough();
    return this.notify();
  }

  /** Tier-1 auto-popup collapse; never mutates mutes and never drops the queued offer. */
  collapseOffer(offerId: string): CompanionWindowState {
    if (this.selected?.kind === 'offer' && this.selected.key === offerId) this.selected = undefined;
    else if (this.collapsedOfferIds.includes(offerId)) return this.getState();
    this.collapsedOfferIds = [...this.collapsedOfferIds, offerId];
    // Collapsing leaves the interactive offer surface for idle/live_tasks: restore click-through.
    this.passthroughRequested = true;
    this.applyMousePassthrough();
    return this.notify();
  }

  private syncFocusedInterventionKey(projection: IslandProjection = this.buildProjection()): void {
    this.focusedInterventionKey = projection.focusCard?.kind === 'approval'
      ? projection.focusCard.interventionKey
      : null;
  }

  /** Host data feed: task summaries, pending interventions, active offers and due commitments. */
  setIslandContent(input: IslandProjectionContent, unreadIds: string[] = []): CompanionWindowState {
    const before = this.buildProjection();
    if (this.collapsedDeliveries.size) {
      const updates = new Map(input.externalDeliveries?.map(card => [card.taskId, card.external?.verification]));
      for (const card of before.groupedQueue.deliveries) {
        if (card.external && this.collapsedDeliveries.has(card.taskId)
          && !isDeepStrictEqual(updates.get(card.taskId), card.external.verification)) {
          this.collapsedDeliveries.delete(card.taskId);
        }
      }
    }
    // Publish one snapshot. A transient result between the previous task and its question steals focus.
    this.addUnread(unreadIds);
    this.removeUnread((input.pendingInterventions ?? []).filter(item => !item.external).map(item => item.taskId));
    const activeIds = new Set(input.tasks.filter(task => !task.archivedAt).map(task => task.id));
    this.content = {
      tasks: [...input.tasks],
      externalReceipts: input.externalReceipts,
      externalDeliveries: input.externalDeliveries,
      pendingInterventions: input.pendingInterventions ? [...input.pendingInterventions] : undefined,
      activeOffers: input.activeOffers ? [...input.activeOffers] : [],
      dueCommitments: input.dueCommitments ? [...input.dueCommitments] : [],
      hasActiveTasks: input.hasActiveTasks,
    };
    if (this.focusedTaskId && !activeIds.has(this.focusedTaskId)) this.focusedTaskId = null;
    const offerIds = new Set((input.activeOffers ?? []).map(offer => offer.id));
    this.collapsedOfferIds = this.collapsedOfferIds.filter(id => offerIds.has(id));
    const after = this.buildProjection();
    for (const key of this.dismissedPendingKeys) {
      if (!after.groupedQueue.approvals.some(card => card.interventionKey === key)) this.dismissedPendingKeys.delete(key);
    }
    if (this.selected && !selectedIslandCard(after.groupedQueue, this.selected)) this.selected = undefined;
    if (this.reading && !selectedIslandCard(after.groupedQueue, this.reading)) this.reading = undefined;
    this.syncFocusedInterventionKey(after);
    const previous = before.focusCard;
    if (previous?.kind === 'approval' && !after.groupedQueue.approvals.some(item => item.interventionKey === previous.interventionKey)) {
      this.companion?.releaseFocus?.();
    }
    if (JSON.stringify(before) === JSON.stringify(after)) return this.getState();
    this.applyMousePassthrough();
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
    const area = this.options.screen.getDisplayMatching(valid).workArea;
    this.mainBounds = clampBounds({
      ...valid,
      width: Math.max(MAIN_WINDOW_MIN_SIZE.width, valid.width),
      height: Math.max(MAIN_WINDOW_MIN_SIZE.height, valid.height),
    }, area);
    await this.persist();
  }

  attachCompanion(win: CompanionPanelPort): void {
    this.companion = win;
    this.lastIgnoreMouseEvents = null;
    this.applyBounds();
    if (this.pendingSummon && !this.appHidden) {
      this.pendingSummon = false;
      win.show(); win.focus();
      this.applyMousePassthrough();
      win.sendEvent({ kind: 'state', state: this.getState() });
      win.sendEvent({ kind: 'summon' });
    } else {
      this.pendingSummon = false;
      this.syncPanelVisibility();
      this.applyMousePassthrough();
    }
  }
  detachCompanion(win: CompanionPanelPort): void {
    if (this.companion !== win) return;
    this.companion = null;
    this.lastIgnoreMouseEvents = null;
  }
  attachMain(win: MainWindowPort): void { this.main = win; }
  detachMain(win: MainWindowPort): void { if (this.main === win) this.main = null; }

  /** Only startup, cross-display migration and display changes may move the OS window. */
  private applyBounds(): void {
    if (!this.companion || this.companion.isDestroyed()) return;
    this.companion.setBounds(this.bounds);
  }

  private syncPanelVisibility(): void {
    if (!this.companion || this.companion.isDestroyed()) return;
    // 急停条在投屏/专注隐身时也必须可见，否则用户失去唯一的就地中止入口。
    const shouldShow = (!this.stealth || this.desktopControl !== null) && !this.appHidden;
    if (shouldShow && !this.companion.isVisible()) this.companion.showInactive();
    else if (!shouldShow && this.companion.isVisible()) this.companion.hide();
  }

  setAppHidden(hidden: boolean): void {
    if (this.appHidden === hidden) return;
    this.appHidden = hidden;
    this.syncPanelVisibility();
  }

  isMainFocused(): boolean { return this.mainFocused; }

  /** Host-owned click-through: only native drag needs the full canvas; every other surface is renderer hit-tested. */
  private applyMousePassthrough(): void {
    if (!this.companion || this.companion.isDestroyed() || !this.companion.setIgnoreMouseEvents) return;
    const ignore = this.desktopControl !== null
      ? this.stopBannerPassthrough
      : this.stealth || (!requiresFullCanvasPointerCapture(this.currentSurface()) && this.passthroughRequested);
    if (this.lastIgnoreMouseEvents === ignore) return;
    this.companion.setIgnoreMouseEvents(ignore, ignore ? { forward: true } : undefined);
    this.lastIgnoreMouseEvents = ignore;
  }

  openMaterialSource(taskId: string | null, tab: 'chat' | 'materials' = 'chat') {
    if (this.draftDirty || this.voiceListeningActive || this.desktopControl || this.pendingHandoff) {
      throw new UserError('灵动岛还有未完成的输入，请先处理。', 409);
    }
    if (!this.companion || this.companion.isDestroyed() || this.hasPendingPermissions() || this.stealth || this.appHidden) {
      throw new UserError('请先打开灵动岛并完成权限设置。', 409);
    }
    this.handleSurface(taskId && taskId !== this.homeTaskId
      ? { action: 'open_preview', taskId, focus: true }
      : { action: 'open_drawer', tab, taskId: null, focus: tab === 'chat' });
  }

  previewReply(text: string): void {
    if (this.stealth || this.appHidden || this.mainFocused || this.companion?.isDestroyed()) return;
    this.companion?.sendEvent({ kind: 'short-reply', text: text.trim().slice(0, 280) });
  }

  private emit(event: CompanionEvent): void {
    if (this.companion && !this.companion.isDestroyed()) this.companion.sendEvent(event);
    if (this.main && !this.main.isDestroyed()) this.main.sendEvent(event);
  }

  private notify(): CompanionWindowState {
    const state = this.getState();
    this.syncFocusedInterventionKey(state.projection);
    this.emit({ kind: 'state', state });
    this.options.onAppearance?.(state);
    return state;
  }

  handleSurface(input: SetCompanionSurfaceInput): CompanionWindowState {
    const value = setCompanionSurfaceInputSchema.parse(input);
    if (this.voiceListeningActive && (value.action === 'open_drawer' || value.action === 'open_preview' || value.action === 'show_item')) {
      return this.getState();
    }
    const before = this.buildProjection();
    if (value.action === 'show_item' && (this.desktopControl || this.stealth || !selectedIslandCard(before.groupedQueue, value))) {
      return this.getState();
    }
    if (value.action !== 'show_item' && value.clearUnreadTaskIds?.length) this.removeUnread(value.clearUnreadTaskIds);
    const focusBefore = before.focusCard;
    this.reading = undefined;
    this.selected = undefined;
    const explicitFocus = value.action === 'show_item'
      || ((value.action === 'open_drawer' || value.action === 'open_preview') && value.focus === true);
    if (explicitFocus) {
      this.dismissedPendingKeys.clear();
      // Explicit focus makes the freshly opened surface immediately clickable; the renderer re-enables
      // pass-through as soon as the pointer leaves the real cards.
      this.passthroughRequested = false;
      if (this.stealth) {
        this.stealth = false;
        this.options.onVisibilityChanged?.(true);
        void this.persist().catch(() => {});
      }
    }
    if (value.action === 'show_item') {
      this.selected = { kind: value.kind, key: value.key };
      this.drawerOpen = false;
      this.previewTaskId = null;
      this.commandTaskId = null;
      this.dragInWakeZone = false;
      this.setHoveringFlag(false);
      this.syncFocusedInterventionKey();
    } else if (value.action === 'collapse') {
      const surfaceBefore = before.surface;
      if (focusBefore?.kind === 'delivery') {
        this.collapsedDeliveries = new Map(before.groupedQueue.deliveries.map(card => [card.taskId, card.mergedOffer?.offerId]));
      }
      if (surfaceBefore === 'permission_setup') {
        for (const step of this.permissionSetup.steps) this.dismissedPermissionKinds.add(step.kind);
        this.clearPermissionSetupTimer();
        this.permissionSetupActive = false;
        this.permissionSetup = { steps: [], totalSteps: 0, completedCount: 0 };
      }
      if (!this.mainFocused && focusBefore?.kind === 'approval') {
        this.dismissedPendingKeys.add(focusBefore.interventionKey);
        if (this.focusedInterventionKey === focusBefore.interventionKey) this.focusedInterventionKey = null;
      }
      this.passthroughRequested = true;
      this.drawerOpen = false;
      this.previewTaskId = null;
      this.commandTaskId = null;
      this.draftDirty = false;
      this.pendingHandoff = null;
      this.setHoveringFlag(false);
      this.dragInWakeZone = false;
      this.options.onSummonTarget?.(false);
    } else if (value.action === 'open_drawer') {
      if (this.hasPendingPermissions()) return this.reopenPermissionSetup();
      this.clearCompletedPermissionFlash();
      this.drawerOpen = true;
      this.drawerTab = value.tab ?? 'chat';
      this.setHoveringFlag(false);
      this.dragInWakeZone = false;
      this.previewTaskId = null;
      if (value.taskId !== undefined) {
        if (this.drawerTab === 'chat') this.commandTaskId = value.taskId;
        else this.previewTaskId = value.taskId;
      }
      if (value.taskId) this.removeUnread([value.taskId]);
    } else if (value.action === 'open_preview') {
      if (this.hasPendingPermissions()) return this.reopenPermissionSetup();
      this.clearCompletedPermissionFlash();
      this.drawerOpen = true;
      this.drawerTab = 'tasks';
      this.previewTaskId = value.taskId;
      this.setHoveringFlag(false);
      this.dragInWakeZone = false;
      this.removeUnread([value.taskId]);
    } else {
      if (!this.mainFocused && focusBefore?.kind === 'approval') {
        this.dismissedPendingKeys.add(focusBefore.interventionKey);
        if (this.focusedInterventionKey === focusBefore.interventionKey) this.focusedInterventionKey = null;
      }
      this.passthroughRequested = true;
      this.drawerOpen = false;
      this.previewTaskId = null;
      this.commandTaskId = null;
      this.setHoveringFlag(false);
      this.dragInWakeZone = false;
      // Dismissing a delivery consumes only that item; other unread tasks stay in the queue.
      if (!value.clearUnreadTaskIds && focusBefore?.kind === 'delivery') this.removeUnread([focusBefore.taskId]);
      this.options.onSummonTarget?.(false);
    }
    this.syncPanelVisibility();
    this.applyMousePassthrough();
    if (value.action === 'collapse' || value.action === 'dismiss_delivery') this.companion?.releaseFocus?.();
    if (explicitFocus && !this.appHidden) {
      if (this.companion && !this.companion.isDestroyed()) {
        this.companion.show();
        this.companion.focus();
      } else {
        this.options.onEnsureCompanionPanel?.();
      }
    }
    return this.notify();
  }

  setDesktopControl(banner: DesktopControlBanner | null): void {
    const next = banner === null ? null : desktopControlBannerSchema.parse(banner);
    if (JSON.stringify(next) === JSON.stringify(this.desktopControl)) return;
    if (!next) this.stopBannerPassthrough = false;
    this.desktopControl = next;
    this.syncPanelVisibility();
    this.applyMousePassthrough();
    this.notify();
  }

  setMousePassthrough(input: { ignore: boolean }): CompanionWindowState {
    const card = this.buildProjection().focusCard;
    this.reading = !input.ignore && card?.kind === 'delivery' ? { kind: 'delivery', key: card.taskId } : undefined;
    if (this.desktopControl) this.stopBannerPassthrough = input.ignore;
    this.passthroughRequested = input.ignore;
    this.applyMousePassthrough();
    const after = this.buildProjection();
    if (card?.kind === 'delivery' && after.focusCard?.kind !== 'delivery') {
      this.syncFocusedInterventionKey(after);
      return this.notify();
    }
    return this.getState();
  }

  private clearHoverGuard(): void {
    if (!this.hoverGuardTimer) return;
    clearInterval(this.hoverGuardTimer);
    this.hoverGuardTimer = null;
  }

  private setHoveringFlag(next: boolean): void {
    this.hovering = next;
    if (!next) {
      this.clearHoverGuard();
      return;
    }
    if (this.hoverGuardTimer || !this.options.screen.getCursorScreenPoint) return;
    this.hoverGuardTimer = setInterval(() => { this.reconcileHoverCursor(); }, HOVER_GUARD_INTERVAL_MS);
    this.hoverGuardTimer.unref?.();
  }

  /** macOS 透明 panel 失焦或快速划出时可能漏发 pointerleave，宿主兜底检查光标已离岛则收起 hover_peek。 */
  reconcileHoverCursor(): CompanionWindowState {
    if (!this.hovering) {
      this.clearHoverGuard();
      return this.getState();
    }
    const cursor = this.options.screen.getCursorScreenPoint?.();
    if (!cursor) return this.getState();
    const centerX = this.bounds.x + this.bounds.width / 2;
    const halfWidth = 224;
    const maxBottom = this.bounds.y + Math.max(this.displayGeometry.safeAreaTop, this.displayGeometry.notchHeight) + 120;
    const inside = cursor.x >= centerX - halfWidth
      && cursor.x <= centerX + halfWidth
      && cursor.y >= this.bounds.y - 8
      && cursor.y <= maxBottom;
    if (inside) return this.getState();
    this.setHoveringFlag(false);
    this.passthroughRequested = true;
    this.applyMousePassthrough();
    return this.notify();
  }

  setHover(hovering: boolean): CompanionWindowState {
    if (hovering && this.hasPendingPermissions()) return this.reopenPermissionSetup();
    if (this.hovering === hovering) return this.getState();
    this.setHoveringFlag(hovering);
    if (!hovering && this.currentSurface() === 'idle') this.passthroughRequested = true;
    this.applyMousePassthrough();
    return this.notify();
  }

  setEnvironment(input: {
    hasActiveTasks: boolean;
    hasPendingIntervention: boolean;
    pendingInterventionKey?: string | null;
    pendingTaskId?: string | null;
  }): CompanionWindowState {
    const pendingInterventionKey = input.hasPendingIntervention ? input.pendingInterventionKey ?? 'pending' : null;
    const pendingTaskId = input.hasPendingIntervention ? input.pendingTaskId ?? null : null;
    if (this.pendingTaskId === pendingTaskId && this.hasActiveTasks === input.hasActiveTasks
      && this.hasPendingIntervention === input.hasPendingIntervention
      && this.pendingInterventionKey === pendingInterventionKey) {
      return this.getState();
    }
    if (pendingTaskId !== this.pendingTaskId || pendingInterventionKey !== this.pendingInterventionKey || pendingInterventionKey === null) {
      this.dismissedPendingKeys.clear();
      this.focusedInterventionKey = null;
    }
    this.hasActiveTasks = input.hasActiveTasks;
    this.hasPendingIntervention = input.hasPendingIntervention;
    this.pendingInterventionKey = pendingInterventionKey;
    this.pendingTaskId = pendingTaskId;
    this.syncFocusedInterventionKey();
    this.applyMousePassthrough();
    return this.notify();
  }

  private clearPermissionSetupTimer(): void {
    if (this.permissionSetupTimer) clearTimeout(this.permissionSetupTimer);
    this.permissionSetupTimer = null;
  }

  private clearCompletedPermissionFlash(): void {
    if (!this.permissionSetup.completedFlash) return;
    this.clearPermissionSetupTimer();
    this.permissionSetup = { steps: [], totalSteps: 0, completedCount: 0 };
  }

  hasPendingPermissions(): boolean {
    return this.pendingPermissionSetup.steps.length > 0;
  }

  private reopenPermissionSetup(): CompanionWindowState {
    this.dismissedPermissionKinds.clear();
    this.clearPermissionSetupTimer();
    this.permissionSetup = {
      ...this.pendingPermissionSetup,
      steps: this.pendingPermissionSetup.steps.map(step => ({ ...step })),
      waitingKind: undefined,
      completedFlash: false,
    };
    this.permissionSetupActive = true;
    this.drawerOpen = false;
    this.previewTaskId = null;
    this.commandTaskId = null;
    this.setHoveringFlag(false);
    this.dragInWakeZone = false;
    this.syncPanelVisibility();
    this.applyMousePassthrough();
    const state = this.notify();
    this.options.onPermissionReopen?.();
    return state;
  }

  setPermissionSetup(snapshot: PermissionSetupSnapshot): CompanionWindowState {
    const hadPending = this.pendingPermissionSetup.steps.length > 0;
    const previousPendingTotal = Math.max(this.pendingPermissionSetup.totalSteps, this.pendingPermissionSetup.steps.length);
    this.pendingPermissionSetup = {
      ...snapshot,
      steps: snapshot.steps.map(step => ({ ...step })),
    };
    const presentKinds = new Set(snapshot.steps.map(step => step.kind));
    for (const kind of [...this.dismissedPermissionKinds]) {
      if (!presentKinds.has(kind)) this.dismissedPermissionKinds.delete(kind);
    }
    const visibleSteps = snapshot.steps.filter(step => !this.dismissedPermissionKinds.has(step.kind));
    const previousActive = this.permissionSetupActive;

    if (visibleSteps.length > 0) {
      const nextSnapshot: PermissionSetupSnapshot = {
        ...snapshot,
        steps: visibleSteps.map(step => ({ ...step })),
        completedFlash: false,
      };
      if (previousActive && JSON.stringify(this.permissionSetup) === JSON.stringify(nextSnapshot)) {
        return this.getState();
      }
      this.clearPermissionSetupTimer();
      this.permissionSetup = nextSnapshot;
      this.permissionSetupActive = true;
      // Keep hit-test click-through (`forward: true`) intact so the transparent canvas
      // never blocks clicks outside the 344px card (e.g. macOS System Settings).
      this.applyMousePassthrough();
      return this.notify();
    }

    // All steps satisfied after being shown or pending (including collapsed while configuring model):
    // display a brief completion confirmation and unlock formal island surfaces.
    const completedTotal = snapshot.totalSteps > 0 ? snapshot.totalSteps : previousPendingTotal;
    if ((previousActive || hadPending) && snapshot.steps.length === 0 && completedTotal > 0) {
      this.clearPermissionSetupTimer();
      this.permissionSetupActive = false;
      this.permissionSetup = {
        steps: [],
        totalSteps: completedTotal,
        completedCount: completedTotal,
        completedFlash: true,
      };
      if (!isInteractiveIslandSurface(this.currentSurface()) || this.currentSurface() === 'permission_setup') {
        this.passthroughRequested = true;
      }
      this.permissionSetupTimer = setTimeout(() => {
        this.permissionSetupTimer = null;
        this.permissionSetup = { steps: [], totalSteps: 0, completedCount: 0 };
        if (!isInteractiveIslandSurface(this.currentSurface())) this.passthroughRequested = true;
        this.applyMousePassthrough();
        this.notify();
      }, 1200);
      this.permissionSetupTimer.unref?.();
      this.applyMousePassthrough();
      return this.notify();
    }

    // Keep an active completion flash intact while redundant empty refreshes arrive.
    if (this.permissionSetup.completedFlash && snapshot.steps.length === 0) {
      return this.getState();
    }

    // Nothing was shown and nothing needs to be shown: avoid touching passthrough of other surfaces.
    if (!previousActive && !this.permissionSetup.completedFlash) {
      return this.getState();
    }

    this.clearPermissionSetupTimer();
    this.permissionSetupActive = false;
    this.permissionSetup = { steps: [], totalSteps: 0, completedCount: 0 };
    if (!isInteractiveIslandSurface(this.currentSurface())) this.passthroughRequested = true;
    this.applyMousePassthrough();
    return this.notify();
  }

  dismissPermissionSetup(): CompanionWindowState {
    for (const step of this.permissionSetup.steps) this.dismissedPermissionKinds.add(step.kind);
    this.clearPermissionSetupTimer();
    this.permissionSetupActive = false;
    this.permissionSetup = { steps: [], totalSteps: 0, completedCount: 0 };
    if (!isInteractiveIslandSurface(this.currentSurface())) this.passthroughRequested = true;
    this.applyMousePassthrough();
    return this.notify();
  }

  forcePermissionSetup(kinds?: Array<PermissionSetupSnapshot['steps'][number]['kind']>): void {
    if (!kinds?.length) {
      this.dismissedPermissionKinds.clear();
      return;
    }
    for (const kind of kinds) this.dismissedPermissionKinds.delete(kind);
  }

  setHelperStatus(status: HelperStatus): CompanionWindowState {
    if (this.helperStatus === status) return this.getState();
    this.helperStatus = status;
    if (status !== 'ready' && this.dragInWakeZone) {
      this.dragInWakeZone = false;
      this.passthroughRequested = true;
    }
    this.applyMousePassthrough();
    return this.notify();
  }

  setHelperDisplays(displays: HelperDisplayMetrics[]): CompanionWindowState {
    this.helperDisplays = displays;
    return this.updateDisplayLayout(this.currentDisplay()) ? this.notify() : this.getState();
  }

  setDragState(state: Pick<HelperDragState, 'active' | 'hasFiles' | 'inWakeZone'> & { displayId?: number | null }): CompanionWindowState {
    const next = state.active && state.hasFiles && state.inWakeZone && !this.hasPendingPermissions();
    if (next && !this.dragInWakeZone && !this.draftDirty && !this.drawerOpen) {
      const display = state.displayId == null
        ? this.options.screen.getDisplayAtCursor()
        : this.displays.find(item => item.id === state.displayId) ?? this.options.screen.getDisplayAtCursor();
      this.moveToDisplay(display);
    }
    if (this.dragInWakeZone === next) return this.getState();
    this.dragInWakeZone = next;
    if (!next) this.passthroughRequested = true;
    this.applyMousePassthrough();
    return this.notify();
  }

  getDragWakeZones(): HelperDragZone[] {
    return computeDragWakeZones(this.displays, this.helperDisplays, this.dragInWakeZone ? this.displayId : null);
  }

  /** Voice capture always wins over ambient pass-through: wake the island and keep its controls clickable. */
  setVoiceListeningActive(active: boolean): CompanionWindowState {
    if (this.voiceListeningActive === active) return this.getState();
    this.voiceListeningActive = active;
    if (active) {
      this.closeDrawerForVoice();
      const wasStealth = this.stealth;
      this.stealth = false;
      this.setHoveringFlag(false);
      this.dragInWakeZone = false;
      if (wasStealth) {
        this.options.onVisibilityChanged?.(true);
        void this.persist().catch(() => {});
      }
      this.passthroughRequested = false;
      // 录音开始必须出现在用户注视的屏幕上，而不是上一次停留的屏。
      this.moveToDisplay(this.options.screen.getDisplayAtCursor());
      this.syncPanelVisibility();
    } else {
      // 语音活动态结束后回到 idle，抽屉状态由独立的 surface 操作管理。
      this.passthroughRequested = true;
    }
    this.applyMousePassthrough();
    return this.notify();
  }

  private moveToDisplay(display: DisplayDescriptor): boolean {
    if (display.id === this.displayId) return false;
    this.setHoveringFlag(false);
    return this.updateDisplayLayout(display);
  }

  private updateDisplayLayout(display: DisplayDescriptor): boolean {
    const { bounds, geometry } = resolveIslandLayout(display,
      this.helperDisplays.find(item => item.displayId === display.id && sameRect(item.bounds, display.bounds)));
    const boundsChanged = !sameRect(bounds, this.bounds);
    const geometryChanged = JSON.stringify(geometry) !== JSON.stringify(this.displayGeometry);
    this.displayId = display.id;
    this.displayGeometry = geometry;
    this.bounds = bounds;
    if (boundsChanged) this.applyBounds();
    return boundsChanged || geometryChanged;
  }

  followCursor(): CompanionWindowState {
    if (this.reduceMotion || this.stealth || this.drawerOpen || this.draftDirty || this.dragInWakeZone
      || this.hovering || this.voiceListeningActive || this.appHidden
      || isInteractiveIslandSurface(this.currentSurface())) return this.getState();
    const display = this.options.screen.getDisplayAtCursor();
    const now = this.now();
    if (display.id === this.cursorDwell.displayId && display.id !== this.displayId) {
      if (now - this.cursorDwell.since >= CURSOR_DWELL_MS) {
        this.cursorDwell = { displayId: display.id, since: now };
        if (this.moveToDisplay(display)) {
          this.applyMousePassthrough();
          return this.notify();
        }
      }
      return this.getState();
    }
    this.cursorDwell = { displayId: display.id, since: now };
    return this.getState();
  }

  handleDisplayChange(displays?: DisplayDescriptor[]): CompanionWindowState {
    const next = displays ?? this.options.screen.getAllDisplays();
    if (next.length) this.displays = next;
    const byId = new Map(next.map(display => [display.id, display]));
    this.helperDisplays = this.helperDisplays.filter(helper => {
      const display = byId.get(helper.displayId);
      return Boolean(display) && sameRect(display!.bounds, helper.bounds);
    });
    const changed = this.updateDisplayLayout(this.currentDisplay());
    this.syncPanelVisibility();
    this.applyMousePassthrough();
    return changed ? this.notify() : this.getState();
  }

  summonCommand(): CompanionWindowState {
    if (this.hasPendingPermissions()) {
      const detached = !this.companion || this.companion.isDestroyed();
      if (!this.draftDirty && !this.drawerOpen) this.moveToDisplay(this.options.screen.getDisplayAtCursor());
      this.stealth = false;
      this.options.onVisibilityChanged?.(true);
      if (detached && !this.appHidden) this.options.onEnsureCompanionPanel?.();
      void this.persist().catch(() => {});
      return this.reopenPermissionSetup();
    }
    this.clearCompletedPermissionFlash();
    this.selected = undefined;
    const detached = !this.companion || this.companion.isDestroyed();
    if (!this.draftDirty && !this.drawerOpen) this.moveToDisplay(this.options.screen.getDisplayAtCursor());
    this.dismissedPendingKeys.clear();
    this.stealth = false;
    this.drawerOpen = true;
    this.drawerTab = 'chat';
    this.previewTaskId = null;
    this.dragInWakeZone = false;
    this.setHoveringFlag(false);
    this.passthroughRequested = false;
    if (detached && !this.appHidden) this.pendingSummon = true;
    this.options.onVisibilityChanged?.(true);
    this.options.onSummonTarget?.(true);
    if (detached) {
      if (!this.appHidden) this.options.onEnsureCompanionPanel?.();
    } else {
      this.syncPanelVisibility();
      if (!this.appHidden) {
        this.companion!.show();
        this.companion!.focus();
      }
    }
    this.applyMousePassthrough();
    const state = this.notify();
    if (!detached && !this.appHidden) this.emit({ kind: 'summon' });
    void this.persist().catch(() => {});
    return state;
  }

  toggleFromHotkey(): CompanionWindowState {
    if (this.currentSurface() === 'permission_setup') return this.handleSurface({ action: 'collapse' });
    if (this.stealth || !this.drawerOpen) return this.summonCommand();
    return this.handleSurface({ action: 'collapse' });
  }
  handleCompanionBlur(): CompanionWindowState {
    if (this.companion && !this.companion.isVisible()) return this.getState();
    if (this.voiceListeningActive) this.options.onCompanionDismiss?.();
    else if (this.draftDirty && !this.mainFocused && this.drawerOpen && this.drawerTab === 'chat' && !this.commandTaskId) {
      return this.getState();
    }
    if (this.drawerOpen && (this.drawerTab === 'chat' || !this.previewTaskId)) return this.handleSurface({ action: 'collapse' });
    if (this.draftDirty) return this.getState();
    if (this.hovering) {
      this.setHoveringFlag(false);
      this.passthroughRequested = true;
      this.applyMousePassthrough();
      return this.notify();
    }
    return this.getState();
  }
  setDraftDirty(dirty: boolean): void {
    this.draftDirty = dirty;
  }

  private hasActiveHandoff(): boolean {
    if (!this.pendingHandoff) return false;
    if (Date.now() < this.pendingHandoff.until) return true;
    this.pendingHandoff = null;
    return false;
  }

  handleMainFocus(): CompanionWindowState {
    const surfaceBefore = this.currentSurface();
    this.mainFocused = true;
    if (this.voiceListeningActive) this.options.onCompanionDismiss?.();
    let changed = false;
    if (this.hovering) {
      this.setHoveringFlag(false);
      this.passthroughRequested = true;
      changed = true;
    }
    if (this.drawerOpen && !this.hasActiveHandoff()) {
      this.passthroughRequested = true;
      this.drawerOpen = false;
      this.previewTaskId = null;
      this.commandTaskId = null;
      this.draftDirty = false;
      changed = true;
    }
    this.syncFocusedInterventionKey();
    this.syncPanelVisibility();
    this.applyMousePassthrough();
    return changed || surfaceBefore !== this.currentSurface() ? this.notify() : this.getState();
  }

  handleMainBlur(): CompanionWindowState {
    if (!this.mainFocused) return this.getState();
    this.mainFocused = false;
    this.options.onSummonTarget?.(false);
    this.syncFocusedInterventionKey();
    this.applyMousePassthrough();
    return this.notify();
  }

  acknowledgeHandoff(handoffId: string, ok = true): void {
    const current = this.hasActiveHandoff() && this.pendingHandoff?.id === handoffId;
    this.emit({ kind: 'handoff-ack', handoffId, ok });
    if (ok && current) this.handleSurface({ action: 'collapse' });
  }

  async setStealth(stealth: boolean): Promise<CompanionWindowState> {
    this.stealth = stealth;
    if (stealth) {
      this.passthroughRequested = true;
      this.setHoveringFlag(false);
      this.dragInWakeZone = false;
    } else {
      // 退出隐身时若语音岛或抽屉仍处于激活态，保持可点击，避免按钮被鼠标穿透锁死。
      this.passthroughRequested = !this.voiceListeningActive && !this.drawerOpen;
    }
    this.syncFocusedInterventionKey();
    this.applyMousePassthrough();
    if (!stealth) {
      if (this.companion && !this.companion.isDestroyed()) this.syncPanelVisibility();
      else this.options.onEnsureCompanionPanel?.();
    } else {
      this.syncPanelVisibility();
    }
    this.options.onVisibilityChanged?.(!stealth);
    const state = this.notify();
    await this.persist();
    return state;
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
    if (value.theme !== undefined) {
      this.followSystem = value.theme === 'system';
      this.theme = value.theme === 'system' ? this.systemAppearance() : value.theme;
    }
    if (value.responseMode !== undefined && value.responseMode !== this.responseMode) {
      this.responseMode = value.responseMode;
      if (this.responseMode === 'focus' && !this.draftDirty) this.selected = undefined;
      this.passthroughRequested = true;
      this.applyMousePassthrough();
      this.options.onResponseModeChanged?.(value.responseMode);
    }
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
    const hadHover = this.hovering;
    if (hadHover) {
      this.setHoveringFlag(false);
      this.passthroughRequested = true;
      this.applyMousePassthrough();
    }
    if (handoffId) {
      this.pendingHandoff = { id: handoffId, until: Date.now() + 10_000 };
    } else {
      this.pendingHandoff = null;
      if (this.drawerOpen) this.handleSurface({ action: 'collapse' });
    }
    let unreadChanged = false;
    if (value?.taskId) unreadChanged = this.removeUnread([value.taskId]);
    if (!this.main || this.main.isDestroyed()) {
      this.pendingNavigation = value ? { ...value, view: value.view ?? 'workbench' } : null;
      this.options.onEnsureMainWindow?.(value);
      if (unreadChanged || hadHover) this.notify();
      return;
    }
    this.pendingNavigation = null;
    if (this.main.isMinimized()) this.main.restore();
    this.main.show(); this.main.focus();
    if (unreadChanged || hadHover) this.notify();
    if (value) this.main.sendEvent({ kind: 'navigate', ...value, view: value.view ?? 'workbench' });
  }
  handleMainCloseRequested(input: { quitting: boolean }): { preventDefault: boolean } {
    if (input.quitting) return { preventDefault: false };
    if (this.main && !this.main.isDestroyed()) this.main.hide();
    return { preventDefault: true };
  }
  broadcastSync(scope: 'workspace' | 'agent' | 'browser' | 'preferences'): void { this.emit({ kind: 'sync', scope }); }

  private persist(): Promise<void> {
    const payload = {
      version: 3, hotkey: this.hotkey, stealth: this.stealth,
      ...(this.followSystem && { followSystem: true }),
      ...(this.responseMode !== 'normal' && { responseMode: this.responseMode }),
      theme: this.theme, reduceMotion: this.reduceMotion, homeTaskId: this.homeTaskId,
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
    this.unsubscribeTheme?.();
    this.clearHoverGuard();
    this.clearPermissionSetupTimer();
    if (this.registeredHotkey) {
      try { this.options.shortcuts.unregister(this.registeredHotkey); } catch { /* Platform shutdown. */ }
      this.registeredHotkey = null;
    }
    await this.flush();
  }
}
