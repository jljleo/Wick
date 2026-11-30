# 01 — Dual-Window Host Controller & State Machine

Status: ready-for-agent  
Blocked by: none  
Spec: [../spec.md](../spec.md)  
References: [ADR-0001](../../../docs/adr/0001-dual-window-companion-topology.md), [GLOSSARY.md](../../../GLOSSARY.md), [DESIGN.md](../../../DESIGN.md)

## Scope & File Ownership

Build the dual-window Electron host controller as a pure, port-injected module using expand–contract so existing `src/electron/companion-window.ts` and `src/electron/main.ts` remain green until Ticket `02` switches over.

- **Create**: `src/electron/window-topology.ts`
- **Create**: `test/window-topology.test.ts`
- **Do NOT modify**: `src/electron/main.ts`, `src/electron/companion-window.ts`, or `src/renderer/*` in this ticket.

## Canonical Contracts & Interfaces

Reproduce these exact types, constants, and schemas in `src/electron/window-topology.ts`:

```ts
import { z } from 'zod';

export const COMPANION_MODES = ['buddy', 'command', 'bubble'] as const;
export const companionModeSchema = z.enum(COMPANION_MODES);
export type CompanionMode = z.infer<typeof companionModeSchema>;

export const COMPANION_WINDOW_SIZES: Record<CompanionMode, { width: number; height: number }> = {
  buddy: { width: 124, height: 124 },
  command: { width: 560, height: 196 },
  bubble: { width: 368, height: 224 },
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

export interface CompanionAnchor {
  anchorX: number;
  anchorY: number;
}

export interface CompanionWindowState {
  mode: CompanionMode;
  hotkey: CompanionHotkey;
  hotkeyConflict: boolean;
  visible: boolean;
  bounds: Rect;
  theme: AppTheme;
  reduceMotion: boolean;
}

export const setCompanionModeInputSchema = z.object({
  mode: companionModeSchema,
  focus: z.boolean().optional(),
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

export const setCompanionDraftDirtyInputSchema = z.object({
  dirty: z.boolean(),
}).strict();
export type SetCompanionDraftDirtyInput = z.infer<typeof setCompanionDraftDirtyInputSchema>;

export const setAppPreferencesInputSchema = z.object({
  theme: appThemeSchema.optional(),
  reduceMotion: z.boolean().optional(),
}).strict();
export type SetAppPreferencesInput = z.infer<typeof setAppPreferencesInputSchema>;

export const openMainWindowInputSchema = z.object({
  view: mainWindowViewSchema.optional(),
  taskId: z.uuid().optional(),
  settingsSection: settingsSectionSchema.optional(),
}).strict();
export type OpenMainWindowInput = z.infer<typeof openMainWindowInputSchema>;

export type CompanionEvent =
  | { kind: 'summon'; mode: 'command' }
  | { kind: 'state'; state: CompanionWindowState }
  | { kind: 'navigate'; view: MainWindowView; taskId?: string; settingsSection?: SettingsSection }
  | { kind: 'sync'; scope: 'workspace' | 'agent' | 'browser' | 'preferences' };

export const WINDOW_STATE_FILE = 'window-state.json';
```

### Persisted State Schema (`window-state.json`)

Accept **both** legacy v1 (`{ version?: 1, x?: number, y?: number, hotkey }`) and v2 (`{ version: 2, x?: number, y?: number, hotkey, visible, theme, reduceMotion }`) with `.strict()`, refining `(x === undefined) === (y === undefined)` and normalizing legacy v1 with defaults `visible: true`, `theme: 'dark'`, `reduceMotion: false`.

### Host Ports & `DualWindowController` Contract

```ts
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
}
```

Required public methods on `DualWindowController`:
- `load(): Promise<void>`
- `getInitialCompanionBounds(): Rect`
- `getInitialMainBounds(): Rect`
- `getState(): CompanionWindowState`
- `attachCompanion(win: CompanionPanelPort): void`
- `detachCompanion(win: CompanionPanelPort): void`
- `attachMain(win: MainWindowPort): void`
- `detachMain(win: MainWindowPort): void`
- `setMode(mode: CompanionMode, options?: { focus?: boolean }): CompanionWindowState`
- `summonCommand(): CompanionWindowState`
- `toggleFromHotkey(): CompanionWindowState`
- `handleCompanionBlur(): CompanionWindowState`
- `handleCompanionEscape(): CompanionWindowState`
- `setDraftDirty(dirty: boolean): void`
- `setVisible(visible: boolean): Promise<CompanionWindowState>`
- `resetPosition(): Promise<CompanionWindowState>`
- `setHotkey(hotkey: CompanionHotkey): Promise<CompanionWindowState>`
- `setPreferences(input: SetAppPreferencesInput): Promise<CompanionWindowState>`
- `openMainWindow(input?: OpenMainWindowInput): void`
- `handleMainCloseRequested(input: { quitting: boolean }): { preventDefault: boolean }`
- `handleCompanionMoved(movedBounds: Rect): void`
- `reclampToDisplay(): CompanionWindowState`
- `broadcastSync(scope: 'workspace' | 'agent' | 'browser' | 'preferences'): void`
- `registerHotkey(): CompanionWindowState`
- `flush(): Promise<void>`
- `dispose(): Promise<void>`

## Acceptance Criteria (Verifiable Boundary Conditions)

1. **Default Buddy & Main Window Bounds**:
   - Primary `workArea { x: 0, y: 25, width: 1440, height: 875 }` produces initial `buddy` bounds `{ x: 1292, y: 752, width: 124, height: 124 }` (`x = (0 + 1440) - 24 - 124 = 1292`, `y = (25 + 875) - 24 - 124 = 752`, bottom-right clamped within `workArea`).
   - On a constrained display `{ x: 0, y: 0, width: 100, height: 100 }`, `buddy` bounds clamp strictly inside `workArea` (`width <= 100`, `height <= 100`, `x >= 0`, `y >= 0`).
   - `getInitialMainBounds()` returns `{ width: 1220, height: 780 }` centered and clamped inside `getPrimaryWorkArea()` (never overflowing smaller workAreas).
2. **Mode Geometry & Multi-Monitor Cursor Centering**:
   - `setMode('command')` computes `{ width: 560, height: 196 }` centered horizontally (`x = round(cursorArea.x + (cursorArea.width - width) / 2)`) on `screen.getWorkAreaAtCursor()` even when the `buddy` anchor sits on a different display, clamped strictly inside `cursorArea`.
   - `setMode('bubble')` computes `{ width: 368, height: 224 }` adjacent above/left of the `buddy` anchor and clamped inside the buddy's display `workArea` (switching back to `buddy` restores the persisted/anchored `buddy` position untouched).
   - Rejecting unknown modes (e.g. `'pill'`, `'expanded'`, `'wide'`, `'maximized'`) throws a Zod error.
3. **Non-Intrusive Display & No `app.hide()`**:
   - Attaching `companion` when `visible === true` applies bounds and calls `showInactive()` (zero `focus()` or `show()` calls). Attaching when `visible === false` calls `hide()`.
   - `setMode('buddy' | 'bubble')` with default `options` updates bounds, calls `showInactive()` (when `visible`), pushes `{ kind: 'state', state }` to `companion` & `main` (if attached), and **never** calls `focus()`.
   - `src/electron/window-topology.ts` has zero references to `app.hide`.
4. **Hotkey Summon & Toggle**:
   - `summonCommand()` / `toggleFromHotkey()` from `'buddy'` or while hidden (`!visible`): computes cursor-display `command` bounds, sets mode `'command'`, calls `show()` + `focus()`, emits `{ kind: 'state', state }` followed by `{ kind: 'summon', mode: 'command' }`. If `companion` is detached/destroyed, triggers `onEnsureCompanionPanel()` and marks pending summon.
   - `toggleFromHotkey()` while in `'command'`: collapses to `'buddy'` (calls `showInactive()` if `visible === true`, or calls `hide()` if `visible === false`), resets `draftDirty = false`, and never calls `focus()` or touches `main`.
   - `toggleFromHotkey()` while in `'bubble'`: transitions cleanly to cursor-centered `'command'` with `show()` + `focus()`.
5. **Draft-Safe `blur` & `Esc` Discipline**:
   - When `draftDirty === false` and `mode === 'command'`: both `handleCompanionBlur()` and `handleCompanionEscape()` collapse cleanly to `'buddy'` (calling `hide()` instead if `visible === false`).
   - When `draftDirty === true` and `mode === 'command'`: `handleCompanionBlur()` is a **no-op** (mode stays `'command'`, bounds & focus unchanged).
   - When `mode === 'bubble'`: `handleCompanionBlur()` is a **no-op** (bubble stays open when user clicks Chrome/Finder); `handleCompanionEscape()` collapses `'bubble'` -> `'buddy'` (or `hide()` if `visible === false`).
6. **Visibility Toggle, Anchor Reset & Main Window Hiding**:
   - `setVisible(false)` persists `visible: false`, collapses mode to `'buddy'`, calls `companion.hide()`, fires `onVisibilityChanged(false)`, broadcasts `{ kind: 'state', state }`, and leaves `main` untouched. `setVisible(true)` persists `visible: true`, fires `onVisibilityChanged(true)`, and calls `companion.showInactive()` without `focus()`.
   - `resetPosition()` resets `anchor` to primary display default bottom-right, updates `buddy` bounds if in `'buddy'`, persists atomically, and pushes `{ kind: 'state', state }`.
   - `handleCompanionMoved(bounds)` ignores programmatic moves while applying bounds internally; in `'buddy'` mode, clamps and persists the updated anchor; in `'command'`/`'bubble'` mode, updates transient bounds without corrupting the `buddy` rest anchor.
   - `openMainWindow(input)`: if `main` is attached & not destroyed, calls `restore()` if `isMinimized()`, calls `show()`, `focus()`, and if `input` provided emits `{ kind: 'navigate', ...input }`; if `main` is null/destroyed, invokes `onEnsureMainWindow(input)`.
   - `handleMainCloseRequested({ quitting: false })` calls `main.hide()` and returns `{ preventDefault: true }`; `handleMainCloseRequested({ quitting: true })` returns `{ preventDefault: false }`.
7. **Persistence, Corrupt Fallback, Hotkey Conflicts & Display Hot-Plug**:
   - `load()` recovers cleanly from missing `window-state.json`, malformed JSON, invalid schema, or single `x` without `y` (falling back to defaults).
   - `load()` upgrades legacy v1 `{ version: 1, x: 100, y: 200, hotkey: 'Alt+Shift+Space' }` preserving `hotkey` and clamped buddy position while defaulting `visible: true`, `theme: 'dark'`, `reduceMotion: false`.
   - State writes create parent dir (`0o700`), write atomically via temp file + rename with `0o600` mode (verified on POSIX), and persist `v2` payload.
   - `registerHotkey()`: sets `hotkeyConflict = true` if `shortcuts.register` returns `false` or throws; `'disabled'` sets `hotkeyConflict = false`; changing hotkey unregisters the old accelerator first.
   - `reclampToDisplay()` re-clamps `buddy` / `command` / `bubble` after `workArea` shrinkage without calling `focus()`.
8. **Verification Commands**:
   - `npm run check` passes with 0 errors.
   - `node --test test/window-topology.test.ts` passes all unit & boundary cases with 0 skipped assertions.
   - Existing backend suite (`npm run test:ui` & `node --test --test-concurrency=1 test/*.test.ts test/*.test.js`) remains untouched and green.
