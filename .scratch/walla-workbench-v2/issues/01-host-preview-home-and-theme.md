# 01: 宿主 `preview` 模式、常驻 `homeTaskId` 与零闪烁首帧主题

**What to build:** Extend the dual-window Electron host controller and preload contract so WALLA supports: (1) a centered lightweight Quick Look `'preview'` mode (`680×560`) inside the existing companion `NSPanel` without spawning a third window or waking the hidden Main Window; (2) optional persistent `homeTaskId` inside `window-state.json` v2 so Permanent WALLA Chat binds lazily to a dedicated Home `Task` with zero SQLite migration; and (3) synchronous first-paint initial theme (`initialTheme`) passed through preload arguments so Light theme starts cleanly with zero dark flash and without altering `?window=companion` / `?window=main` URLs.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

**Scope & file ownership:**
- **Owned files:**
  - `src/electron/window-topology.ts`
  - `src/electron/ipc-actions.ts` (仅在 `setCompanionMode` 处理器中透传 `taskId: input.taskId`)
  - `src/electron/preload.ts`
  - `src/electron/main.ts`
  - `src/renderer/vite-env.d.ts`
  - `test/window-topology.test.ts`
  - `test/electron-ipc.test.ts`
  - `test/companion-window.test.ts`
  - `test/ui/helpers/fake-bridge.ts`
- **Untouched areas:** `src/storage/*`, `src/core/*`, `src/pi/*`, `scripts/package-smoke.mjs`, `test/electron-profile.test.ts`, `test/electron-ipc-channels.test.ts` (channel count stays 44 invoke channels + 1 event channel), and all `src/renderer/` components outside type declarations.

**Canonical contracts:**
```ts
// src/electron/window-topology.ts
export const COMPANION_MODES = ['buddy', 'command', 'bubble', 'preview'] as const;
export type CompanionMode = z.infer<typeof companionModeSchema>;

export const COMPANION_WINDOW_SIZES: Record<CompanionMode, { width: number; height: number }> = {
  buddy: { width: 124, height: 124 },
  command: { width: 560, height: 196 },
  bubble: { width: 368, height: 224 },
  preview: { width: 680, height: 560 },
};

export interface CompanionWindowState {
  mode: CompanionMode;
  previewTaskId: string | null;
  homeTaskId: string | null;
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
  taskId: z.uuid().optional(),
}).strict();

export const setAppPreferencesInputSchema = z.object({
  theme: appThemeSchema.optional(),
  reduceMotion: z.boolean().optional(),
  homeTaskId: z.uuid().nullable().optional(),
}).strict();

// src/electron/window-topology.ts — DualWindowController.setMode
setMode(mode: CompanionMode, options?: { focus?: boolean; taskId?: string }): CompanionWindowState
// src/electron/ipc-actions.ts
register('setCompanionMode', setCompanionModeInputSchema, input => companion.setMode(input.mode, { focus: input.focus, taskId: input.taskId }));
```

- `DualWindowController`:
  - `mode === 'preview'` centers `{ width: 680, height: 560 }` inside `screen.getWorkAreaAtCursor()` via `clampBounds(...)`.
  - When entering `'preview'`, `previewTaskId = options?.taskId ?? this.previewTaskId`; when transitioning to `'buddy'`, reset `this.previewTaskId = null` and `this.draftDirty = false`.
  - `handleCompanionBlur()` collapses ONLY `'command'` when `!this.draftDirty` (`'bubble'` and `'preview'` stay open across `blur`).
  - `handleCompanionEscape()` collapses `'bubble'`, `'command'` (when `!this.draftDirty`), and `'preview'` (when `!this.draftDirty`) to `'buddy'`.
  - `window-state.json` v2 persisted schema adds `homeTaskId: z.uuid().nullable().optional()`, remaining strictly readable when `homeTaskId` is omitted in legacy v1/v2 files.
- `src/electron/main.ts` & `src/electron/preload.ts` & `src/renderer/vite-env.d.ts`:
  - `webPreferences()` appends `--goallead-initial-theme=${companion?.getState().theme ?? 'dark'}` after `companion.load()` runs (`companion.load()` happens before windows open).
  - `preload.ts` parses `--goallead-initial-theme=` strictly against `'dark' | 'light'` (fallback `'dark'`) and exposes `initialTheme: AppTheme` alongside `cspNonce` on `window.goallead`.
  - Companion/main window URLs remain strictly `goallead://app/index.html?window=companion` and `goallead://app/index.html?window=main`.

## Acceptance Criteria

- [ ] **Preview mode geometry & clamping**: Calling `setMode('preview', { focus: true, taskId })` centers `680×560` bounds inside `getWorkAreaAtCursor()`, clamps cleanly on small displays (`< 680×560`), sets `state.previewTaskId = taskId`, and returning to `'buddy'` resets `previewTaskId` to `null` and `draftDirty` to `false`.
- [ ] **Focus, blur & Esc invariants**: `handleCompanionBlur()` collapses `'command'` when `!draftDirty` but leaves `'preview'` and `'bubble'` untouched; `handleCompanionEscape()` collapses `'preview'` to `'buddy'` when `!draftDirty` and preserves `'preview'` + draft when `draftDirty === true`. No `app.hide()` is introduced.
- [ ] **Strict Zod & IPC validation**: `window:companion-mode` rejects non-UUID `taskId` and unknown properties with `INVALID_INPUT`; `window:app-preferences` rejects invalid UUIDs or extra keys on `homeTaskId` with `INVALID_INPUT` while accepting `{ homeTaskId: uuid }` and `{ homeTaskId: null }`. IPC channel count in `test/electron-ipc-channels.test.ts` remains unchanged (44 invoke + 1 event).
- [ ] **Backward-compatible `window-state.json` persistence**: Existing v1 and v2 files without `homeTaskId` load cleanly with `homeTaskId: null`; saving `setAppPreferences({ homeTaskId })` writes atomically with `0o600` mode and survives controller reload.
- [ ] **Zero-flash `initialTheme` & untouched window URLs**: Real Electron launch with persisted `theme: 'light'` exposes `window.goallead.initialTheme === 'light'` on both windows while preserving exact `?window=companion` and `?window=main` URLs; invalid `--goallead-initial-theme=` arg falls back safely to `'dark'`.
- [ ] **Fake bridge parity**: `FakeGoalLeadBridge` mirrors `previewTaskId`, `homeTaskId`, `initialTheme`, and `setCompanionMode({ mode: 'preview', taskId })`.
- [ ] **Verification commands pass**:
  - `npm run check` (exit 0)
  - `npm run build` (exit 0)
  - `node --test test/window-topology.test.ts test/electron-ipc-channels.test.ts test/electron-profile.test.ts test/electron-ipc.test.ts test/companion-window.test.ts` (exit 0, 0 failed, 0 skipped)
  - `npm run test:ui` (exit 0)
