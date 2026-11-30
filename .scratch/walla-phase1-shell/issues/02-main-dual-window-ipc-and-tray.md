# 02 — Main Process Dual-Window Registry, Typed IPC & Tray

Status: ready-for-agent  
Blocked by: 01  
Spec: [../spec.md](../spec.md)  
References: [ADR-0001](../../../docs/adr/0001-dual-window-companion-topology.md), [DESIGN.md](../../../DESIGN.md), [docs/architecture.md](../../../docs/architecture.md)

## Scope & File Ownership

Wire `DualWindowController` from Ticket `01` into the Electron host, create the two separate `BrowserWindow`s (`companion` `NSPanel` + `main` desktop window), extend preload/IPC with strict multi-window `trusted()` verification and 5 new typed actions, wire WALLA Tray actions, and delete legacy `src/electron/companion-window.ts`.

- **Modify**: `src/electron/main.ts`
- **Modify**: `src/electron/contract.ts`
- **Modify**: `src/electron/ipc-channels.ts`
- **Modify**: `src/electron/ipc-actions.ts`
- **Modify**: `src/electron/preload.ts`
- **Modify**: `src/renderer/vite-env.d.ts`
- **Modify**: `scripts/package-smoke.mjs` (wait for both launched windows and strictly assert sorted URLs equal `['goallead://app/index.html?window=companion', 'goallead://app/index.html?window=main']`, running smoke assertions cleanly)
- **Delete**: `src/electron/companion-window.ts` (`AGENTS.md` 替换即删旧)
- **Modify / Replace Tests**: `test/electron-ipc-channels.test.ts`, `test/electron-ipc.test.ts`, `test/electron-profile.test.ts`, `test/companion-window.test.ts` (rewrite to verify dual-window launch & host integration)

## Canonical Contracts

### Additions to `GoalLeadApi` (`src/electron/contract.ts`)

Re-export from `./window-topology.ts`:
`AppTheme`, `CompanionEvent`, `CompanionHotkey`, `CompanionMode`, `CompanionWindowState`, `MainWindowView`, `OpenMainWindowInput`, `SetAppPreferencesInput`, `SetCompanionDraftDirtyInput`, `SetCompanionHotkeyInput`, `SetCompanionModeInput`, `SetCompanionVisibleInput`, `SettingsSection`, `WindowRole`.

Update `setCompanionMode` and add the 5 new methods on `GoalLeadApi`:
```ts
  getCompanionState(): Promise<CompanionWindowState>;
  setCompanionMode(input: SetCompanionModeInput): Promise<CompanionWindowState>;
  setCompanionHotkey(input: SetCompanionHotkeyInput): Promise<CompanionWindowState>;
  setCompanionVisible(input: SetCompanionVisibleInput): Promise<CompanionWindowState>;
  resetCompanionPosition(): Promise<CompanionWindowState>;
  setCompanionDraftDirty(input: SetCompanionDraftDirtyInput): Promise<void>;
  setAppPreferences(input: SetAppPreferencesInput): Promise<CompanionWindowState>;
  openMainWindow(input?: OpenMainWindowInput): Promise<void>;
  onCompanionEvent(listener: (event: CompanionEvent) => void): () => void;
```

### Additions to `IPC_CHANNELS` (`src/electron/ipc-channels.ts`)

Add these 5 exact key/channel pairs to the existing 37 (total **42 invoke channels**, **1 event channel** `companionEvent: 'window:companion-event'`). Notice zero forbidden words (`cdp`, `debugger`, `close`, `remove`):

```ts
  setCompanionVisible: 'window:companion-visible',
  resetCompanionPosition: 'window:companion-reset-position',
  setCompanionDraftDirty: 'window:companion-draft-dirty',
  setAppPreferences: 'window:app-preferences',
  openMainWindow: 'window:main-open',
```

### `IpcActionDependencies` & Cross-Window Sync (`src/electron/ipc-actions.ts`)

Extend `companion` dependency interface cleanly:
```ts
companion: Pick<
  DualWindowController,
  | 'getState'
  | 'setMode'
  | 'setHotkey'
  | 'setVisible'
  | 'resetPosition'
  | 'setDraftDirty'
  | 'setPreferences'
  | 'openMainWindow'
  | 'broadcastSync'
>;
```
Emit `companion.broadcastSync(scope)` after state-mutating IPC actions:
- `'workspace'`: after `createTask`, `renameTask`, `archiveTask`, `sendTaskMessage`, `reviewBrowserOutcome`, `pauseTask`, `cancelTask`, `exitTask`, `deleteTask`, `interveneTask`, `respondToTaskPlan`, `respondToTaskRequest`.
- `'agent'`: after `selectModel`, `refreshProviders`, `connectProvider`, `replyProviderAuth`, `cancelProviderAuth`, `dismissProviderAuth`, `disconnectProvider`.
- `'browser'`: after `respondBrowserPairing`, `revokeBrowserPairing`, `focusBrowserTab`, `openBrowserTab`.
(Also ensure `BrowserBridgeServer` runtime events or state changes can trigger `'browser'` sync if hookable, or emit from bridge mutations.)

### `BrowserWindow` Host Options (`src/electron/main.ts`)

1. **Companion Panel (`openCompanionWindow`)**:
   - Bounds from `topology.getInitialCompanionBounds()`.
   - `title: 'WALLA'`
   - `frame: false`, `transparent: true`, `hasShadow: false`, `backgroundColor: '#00000000'`
   - `alwaysOnTop: true`, `maximizable: false`, `fullscreenable: false`, `resizable: false`, `skipTaskbar: true`, `show: false`
   - `...(process.platform === 'darwin' ? { type: 'panel' as const } : {})`
   - `appWindow.setAlwaysOnTop(true, 'screen-saver')`
   - `appWindow.setVisibleOnAllWorkspaces?.(true, { visibleOnFullScreen: true, skipTransformProcessType: true })`
   - Load URL: `${baseUrl}?window=companion`
   - On `blur`: forward to `topology.handleCompanionBlur()`.
   - On `moved`: forward to `topology.handleCompanionMoved(appWindow.getBounds())`.
   - Initial show once loaded (when `topology.getState().visible`): `showInactive()` (NEVER `show()` + `focus()` on startup).
2. **Main Window (`openMainWindowInstance`)**:
   - Bounds from `topology.getInitialMainBounds()`.
   - `title: 'WALLA'`, `minWidth: MAIN_WINDOW_MIN_SIZE.width`, `minHeight: MAIN_WINDOW_MIN_SIZE.height`
   - `backgroundColor`: matches initial `theme` (`'#171719'` dark / `'#FAF8F4'` light)
   - `maximizable: true`, `fullscreenable: true`, `resizable: true`
   - Load URL: `${baseUrl}?window=main`
   - On `'close'` event: call `topology.handleMainCloseRequested({ quitting })`; if `preventDefault` is `true`, call `event.preventDefault()` (main window calls `hide()` cleanly without quitting or destroying Companion Panel).
3. **Shared Security & CSP Across Both Windows**:
   - Initialize `cspNonce` **once per app startup** (`devRendererUrl ? process.env.GOALLEAD_DEV_CSP_NONCE ?? randomUUID() : randomUUID()`) rather than overwriting it per window, and pass the same nonce via `additionalArguments: ['--goallead-csp-nonce=' + cspNonce]` to both `?window=companion` and `?window=main` so `loadAppResource` headers match both windows cleanly.
   - Keep `nodeIntegration: false`, `contextIsolation: true`, `sandbox: true`, `webSecurity: true`, `setWindowOpenHandler(() => ({ action: 'deny' }))`, and `will-navigate` origin guard on **both** windows.
   - Do **NOT** call `app.hide()` anywhere.
   - Keep `app.setName('GoalLead')`, `scripts/oauth-page.mjs`, `test/oauth-page.test.js`, `src/pi/pi-auth.ts`, and `test/pi-auth.test.ts` untouched in Phase 1 (deferred to Phase 4 physical rename so `userData` paths, OAuth SHA-256 verification, and backend tests remain intact); brand Electron window titles, Tray menu/tooltip, and Electron host dialog/status messages in `src/electron/main.ts` as **WALLA**.
4. **System Tray**:
   - Tooltip: `'WALLA 桌面助手'`
   - Menu items rebuilt cleanly when `buddyVisible` changes:
     - `唤出投喂口` -> `summonCompanion()`
     - `打开工作台` -> `topology.openMainWindow({ view: 'workbench' })`
     - `visible ? '隐藏桌面小方盒' : '显示桌面小方盒'` -> `void topology.setVisible(!visible)`
     - `偏好设置` -> `topology.openMainWindow({ view: 'settings', settingsSection: 'general' })`
     - Separator
     - `退出 WALLA` -> `app.quit()`

## Acceptance Criteria (Verifiable Boundary Conditions)

1. **Multi-Window Trust Registry (`trusted(event)`)**:
   - IPC calls from `companionWindow.webContents` (`mainFrame` with app URL) succeed.
   - IPC calls from `mainWindow.webContents` (`mainFrame` with app URL) succeed.
   - IPC calls from an unregistered sender, a destroyed window, a child frame (`senderFrame !== win.webContents.mainFrame`), or a spoofed URL (`https://evil.example/`) fail with `GOALLEAD_403`.
2. **IPC Catalog & Strict Schema Validation**:
   - `IPC_CHANNELS` contains exact **42** unique entries and `IPC_EVENTS` contains **1** entry (`window:companion-event`); `main.ts` registers all 42 handlers.
   - Every key and channel string in `IPC_CHANNELS` / `IPC_EVENTS` contains **zero** occurrences of `'cdp'`, `'debugger'`, `'close'`, `'remove'`.
   - `setCompanionMode({ mode: 'expanded' })` / `'wide'` / `'pill'` / `{ mode: 'buddy', extra: 1 }` -> rejected with `INVALID_INPUT`.
   - `setCompanionVisible({ visible: 'yes' })`, `setCompanionDraftDirty({ dirty: 1 })`, `setAppPreferences({ theme: 'sepia' })`, `openMainWindow({ taskId: 'not-uuid' })`, `openMainWindow({ settingsSection: 'unknown' })`, `resetCompanionPosition({ extra: true })` -> all rejected with `INVALID_INPUT`.
3. **Dual-Window Lifecycle & Focus Boundaries**:
   - Startup creates Companion Panel (`transparent: true`, `frame: false`, `hasShadow: false`, `alwaysOnTop: true`, `type: 'panel'` on darwin) loaded with `?window=companion` and Main Window (`width: 1220, height: 780`, `minWidth: 960, minHeight: 640`) loaded with `?window=main`.
   - `companion.focusCount === 0` during initial startup, background sync, and mode switches to `'buddy'` / `'bubble'`.
   - Closing Main Window (`mainWindow.emit('close', { preventDefault })`) calls `preventDefault()` + `hide()`, keeps `quitting === false`, leaves Companion Panel intact, and `openMainWindow` brings Main Window back with `show()` + `focus()` + `{ kind: 'navigate' }`.
   - Companion `blur` event invokes `handleCompanionBlur()` (collapses when draft empty, stays open when `setCompanionDraftDirty({ dirty: true })`).
   - Tray menu toggles buddy visibility (`隐藏桌面小方盒` <-> `显示桌面小方盒`) and opens `command` / `workbench` / `settings`.
   - `app.on('activate')` restores Main Window without disturbing Companion Panel.
   - Zero occurrences of `app.hide` in `src/electron/`.
4. **Clean Removal of Legacy Module & Preload Types**:
   - `src/electron/companion-window.ts` does not exist; `grep`/search for `companion-window` finds zero imports in `src/`.
   - `window.goallead` in `preload.ts` and `src/renderer/vite-env.d.ts` exposes all 42 methods + `onCompanionEvent` + `cspNonce`.
   - Keep `test/electron-profile.test.ts` and `test/csp.test.ts` passing, and update `scripts/package-smoke.mjs` to strictly verify both `?window=companion` and `?window=main` URLs plus all existing smoke checks.
5. **Verification Commands**:
   - `npm run check` passes.
   - `npm run build` passes.
   - `node --test --test-concurrency=1 test/*.test.ts test/*.test.js` passes 100% of suites (including rewritten `test/companion-window.test.ts` launching real Electron and confirming 2 `BrowserWindow`s with distinct `?window=` URLs, non-maximized bounds, and `0o600` persisted `window-state.json`).
