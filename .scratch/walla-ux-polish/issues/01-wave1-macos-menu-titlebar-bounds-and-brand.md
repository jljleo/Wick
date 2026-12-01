# 01: 原生 macOS 菜单、融合单顶栏、窗口几何持久化与品牌统一

**Wave:** Wave 1  
**Covers:** `UX-02`, `UX-09`, `UX-10`（菜单、`hiddenInset` 融合顶栏、窗口位置持久化、Dock 保留路由、系统与扩展品牌）  
**Blocked by:** None  
**Status:** ready-for-agent

**What to build:** Establish native macOS desktop craft across the Electron host and Chromium extension without breaking existing `userData` storage or companion `NSPanel` behavior:
1. Build a custom macOS/cross-platform `Menu.setApplicationMenu(...)` (replacing Electron's default English boilerplate) featuring `Cmd+,` -> Settings, `Cmd+W` -> hide Main or collapse Companion cleanly instead of destroying `windows.companion`, disabling `Reload`/`DevTools` in packaged mode, and hiding unregistered conflicting hotkeys from tray labels.
2. Unify visible OS & Chromium extension identity (`app.setName('WALLA')`, `pi-worker` `serviceName`, `pi-auth.ts`, `pi-session.ts`, `extensions/chromium/*`) while explicitly preserving any pre-existing `~/Library/Application Support/GoalLead` `userData` directory before renaming.
3. Configure macOS `titleBarStyle: 'hiddenInset'` + `trafficLightPosition` on the Main Window with `-webkit-app-region: drag` clearance on `.app-topbar`, persist `mainBounds` and `todoPanelOpen` in `window-state.json` v2, and stop `app.on('activate')` / `second-instance` from hijacking the user out of Settings when restoring an already-open Main Window.

**Scope & file ownership:**
- **Owned files:**
  - `src/electron/window-topology.ts`
  - `src/electron/main.ts`
  - `src/renderer/App.tsx`
  - `src/renderer/styles/app.css`
  - `src/pi/pi-worker.ts`
  - `src/pi/pi-auth.ts`
  - `src/pi/pi-session.ts`
  - `src/storage/store.ts`
  - `extensions/chromium/manifest.json`
  - `extensions/chromium/popup.html`
  - `extensions/chromium/popup.js`
  - `extensions/chromium/background.js`
  - `test/window-topology.test.ts`
  - `test/companion-window.test.ts`
  - `test/electron-profile.test.ts`
  - `test/browser-bridge.test.ts`
  - `test/ui/app.test.tsx`
  - `test/ui/helpers/fake-bridge.ts`
- **Untouched areas:** `src/electron/ipc-channels.ts` (stays 44 invoke + 1 event), `src/renderer/workbench/*`, `src/renderer/settings/*`, `src/renderer/companion/*`.

**Canonical contracts:**
```ts
// src/electron/window-topology.ts (additive optional fields on v2 state + preferences)
export interface CompanionWindowState {
  mode: CompanionMode;
  previewTaskId: string | null;
  homeTaskId: string | null;
  hotkey: CompanionHotkey;
  hotkeyConflict: boolean;
  visible: boolean;
  bounds: Rect;
  mainBounds?: Rect;
  todoPanelOpen: boolean;
  theme: AppTheme;
  reduceMotion: boolean;
}

export const rectSchema = z.object({
  x: z.number().int().min(-32768).max(32768),
  y: z.number().int().min(-32768).max(32768),
  width: z.number().int().min(320).max(8192),
  height: z.number().int().min(240).max(8192),
}).strict();

export const setAppPreferencesInputSchema = z.object({
  theme: appThemeSchema.optional(),
  reduceMotion: z.boolean().optional(),
  homeTaskId: z.uuid().nullable().optional(),
  todoPanelOpen: z.boolean().optional(),
}).strict();
```

**Requirements & edge cases:**
- **macOS `userData` preservation**: In `main.ts:start()`, if `GOALLEAD_USER_DATA_DIR` is not set, resolve `legacyDir = join(app.getPath('appData'), 'GoalLead')` BEFORE `app.setName('WALLA')`. If `existsSync(legacyDir)` and `join(app.getPath('appData'), 'WALLA')` does not exist yet, call `app.setPath('userData', legacyDir)` so existing users keep their tasks and credentials untouched.
- **Custom Application Menu & `Cmd+W` Companion Guard**:
  - Add a `close` handler on `windows.companion` (`main.ts`): when `!closed`, call `event.preventDefault()` and `companion?.setMode('buddy')` so `Cmd+W` while focused on Companion never destroys the panel or leaks state.
  - Install `Menu.setApplicationMenu` with `WALLA` app menu (`关于 WALLA`, `偏好设置…` `CmdOrCtrl+,` -> `openMainWindow({ view: 'settings', settingsSection: 'model-usage' })`, `Hide`, `Quit`), `编辑` (`undo/redo/cut/copy/paste/selectAll`), `视图` (only include `reload`/`toggleDevTools` when `!app.isPackaged`), `窗口` (`minimize`, `close`, `显示工作台`).
- **Tray & Dock**:
  - In `updateTrayMenu()`, do not display an accelerator string if `hotkeyConflict === true` or `hotkey === 'disabled'`.
  - In `app.on('activate')` and `second-instance`, if `windows.main` already exists and was merely hidden/minimized, call `companion?.openMainWindow()` with **undefined** navigation so switching back from Chrome doesn't kick the user out of Settings.
- **Fusion Titlebar (`hiddenInset`)**:
  - On `darwin`, set `titleBarStyle: 'hiddenInset'`, `trafficLightPosition: { x: 14, y: 14 }` on `windows.main`; in `App.tsx`, add `pl-[76px]` on `darwin` (or platform check via CSS/UA) so traffic lights sit cleanly inside the `44px` `.app-topbar`, apply `-webkit-app-region: drag` on `.app-topbar` and `-webkit-app-region: no-drag` on `.app-topbar button, .app-topbar [role="tablist"], .app-topbar input`. Keep `.app-topbar` height exact `44px`.
- **`mainBounds` & `todoPanelOpen` persistence**:
  - Debounce `move`/`resize` on `windows.main` (`300ms`) -> `companion.setMainBounds(appWindow.getBounds())` (guarding `isMinimized()` / `isMaximized()`). On launch, clamp restored `mainBounds` via `screen.getWorkAreaForBounds(...)`; fall back to `1220×780` centered on primary display if absent.
  - Persist `todoPanelOpen` via `setAppPreferences({ todoPanelOpen })` and initialize `App.tsx` from `companionState.todoPanelOpen`.
- **Brand unification**:
  - Update user-facing strings in `main.ts` (`app.setName('WALLA')`, `serviceName: 'WALLA Agent Runtime'`), `pi-auth.ts`, `pi-session.ts`, `store.ts` (`应用数据来自更新版本的 WALLA`), and `extensions/chromium/{manifest.json,popup.html,popup.js,background.js}` (`WALLA Bridge` / `WALLA 桌面端` / `连接 WALLA`).
  - Update the explicit test assertion in `test/browser-bridge.test.ts:1578-1584` from `CodeLead` to `WALLA` (maintaining the same strict check that `GoalLead` never leaks).

**Acceptance criteria:**
- In live Electron on macOS, `Menu.getApplicationMenu()` shows `WALLA` (never `GoalLead`), includes `Cmd+,`, and omits DevTools/Reload in packaged checks; pressing `Cmd+W` on Companion `command` or `preview` collapses back to `buddy` without destroying `windows.companion`.
- Existing `GoalLead` `userData` directory is preserved if present; `extensions/chromium/*` has zero `CodeLead`/`GoalLead` strings.
- Resizing Main Window or toggling `todoPanelOpen` persists in `window-state.json` v2 and restores cleanly within screen work area on restart.
- Clicking Dock `activate` while Settings is active focuses the Main Window on Settings without switching to Workbench.

**Verification commands:**
- `npm run check && npm run build`
- `npm run test:ui`
- `node --test test/window-topology.test.ts test/companion-window.test.ts test/electron-profile.test.ts test/browser-bridge.test.ts`
