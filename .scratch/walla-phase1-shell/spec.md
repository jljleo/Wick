# WALLA Phase 1 — Dual-Window Host & Desktop Shell Specification

Status: ready-for-agent  
Scope: Phase 1 (Dual-window Electron host + frameless WALLA companion buddy + classic Workbench & 7-section Settings wired to existing Pi SDK 1.6.0 / SQLite v8 / BrowserBridge engine)

## Source References

- Domain Vocabulary: [GLOSSARY.md](../../GLOSSARY.md)
- Dual-Window Architecture Decision: [ADR-0001](../../docs/adr/0001-dual-window-companion-topology.md)
- Visual & Interaction Spec: [DESIGN.md](../../DESIGN.md)
- Product Baseline & Roadmap: [PRODUCT.md](../../PRODUCT.md)
- Requirements Baseline: [docs/requirements.md](../../docs/requirements.md)
- Current Host & Engine Architecture: [docs/architecture.md](../../docs/architecture.md)
- Cleared Wayfinder Exploration Map: [map.md](../walla-desktop-assistant/map.md)
- Validated Interactive Prototype: [walla-concept-prototype.html](../walla-desktop-assistant/prototype/walla-concept-prototype.html)

---

## 1. Problem & Goal

The repository currently has a verified desktop agent engine (`PiHost` / `PiSession` on `@earendil-works/pi-coding-agent@1.6.0`, SQLite schema `v8` `Store`, `Workbench` task coordinator, and `127.0.0.1` `BrowserBridgeServer`), paired with a blank `src/renderer/` placeholder shell and a legacy single-window morphing floating host (`src/electron/main.ts` + `src/electron/companion-window.ts`).

**Goal**: Deliver the first runnable end-to-end **WALLA** desktop application by replacing the single morphing window and blank renderer with the **dual-window desktop topology** ([ADR-0001](../../docs/adr/0001-dual-window-companion-topology.md)) and the **WALLA visual/interaction system** ([DESIGN.md](../../DESIGN.md)), wired completely to the existing model/provider authentication, usage ledger, browser pairing/automation, `Task` lifecycle, and `Intervention` engine.

Every user-visible concept, label, and workflow must strictly adhere to [GLOSSARY.md](../../GLOSSARY.md):
- Single assistant **WALLA** (avoid `Browser Agent`, `File Agent`, `Bot`, `GoalLead`, `CodeLead`).
- Single top-level `Task` (`active` / `archived`) containing serial `Run`s (`running`, `waiting_intervention`, `paused`, `needs_review`, `completed`, `stopped`, `failed`).
- Unified `Context` (`Browser Tab` live in Phase 1), visible `Artifact`s (run screenshots in Phase 1), and unified `Intervention` (`Approval`, `Plan`, `Input`, plus browser `needs_review` outcome gate).

---

## 2. Scope Boundaries & Explicit Non-Goals

### In Scope (Phase 1)

1. **Dual-window Electron host**: Separate `Companion Panel` (macOS `NSPanel` overlay) and on-demand `Main Window` (standard desktop Workbench & Settings window), multi-window IPC trust registry, System Tray controls, and cross-window state synchronization.
2. **Frameless WALLA desktop companion**: True transparent frameless WALLA cube buddy with optical binocular eyes, chest solar energy bars, corner pending `Intervention` badge, compact Command Bar (`投喂口`) with live `Browser Tab` `Context` picker, and glanceable reply/`Intervention` `Bubble` (`纸条`).
3. **Classic Workbench & 7-section Grouped Settings**: Dark Graphite (default) and Warm Light themes, left `Task` sidebar with FIFO pending `Intervention` queue strip, rich `Task` detail pane with `Intervention` resolution + execution events + screenshot `Artifact` lightbox + idempotent composer, and 7-section Settings where `模型与用量`, `通用`, `快捷键与伴侣`, and `日常浏览器` are fully wired.

### Explicit Non-Goals (Deferred to Phases 2–4)

- **Phase 2 Local & Screen Capabilities (`Screen`, `Folder Grant`, `Command`, user `Skill`s, MCP)**:
  - No macOS `desktopCapturer` screen capture, multimodal `ImageContent` attachment, `~/Documents/WALLA/` sandbox enforcement, writable `Folder Grant`, Trash delete, drag-drop local file feeding into the companion buddy, 3-tier `Command` gate, user-authored `Skill` scripts, or MCP servers in Phase 1.
  - Settings panels for `按需看屏`, `本地文件与授权`, and `命令、技能与 MCP` MUST render honest **「Phase 2 即将上线」** preview cards (displaying only the 4 existing built-in read-only `Skill`s from `getWorkspace().skills` under `命令、技能与 MCP`) with **zero fake permission switches or interactive toggles**.
- **Phase 3 Concurrency Scheduler & SQLite `v9`**:
  - `Workbench` retains its single active execution lock and SQLite stays at `user_version = 8`.
  - The Workbench UI MUST allow creating, searching, renaming, archiving, restoring, deleting, and holding unsent drafts across any number of `Task`s, and gracefully surface existing `workspace.busy` / `409` feedback if the user attempts to launch a second simultaneous `Run` while another is active.
- **Phase 4 Physical Brand & Storage Migration**:
  - Keep underlying `goallead://` protocol scheme, `window.goallead` preload global, `GOALLEAD_*` environment variables, `data/pi/*` (`settings.json`, `auth.json`, `models*.json`), `tasks.sqlite` v8, `data/window-state.json`, `data/bridge.json`, and existing backend/script branding (`app.setName('GoalLead')`, `scripts/oauth-page.mjs`, `src/pi/pi-auth.ts`) untouched in Phase 1 so all existing credentials, SHA-256 OAuth page verification, usage history, paired browsers, and backend tests stay intact.
  - All Phase 1 UI (`src/renderer/*`), Electron window titles, Tray labels, and Electron host error/dialog copy use **WALLA**; full physical identifier & residual copy migration belongs to Phase 4.

---

## 3. Dual-Window Host Topology & Lifecycle (ADR-0001)

### 3.1 Companion Panel (`NSPanel` Desktop Presence)

- **Window creation options**:
  - macOS (`darwin`): `type: 'panel'`, `transparent: true`, `frame: false`, `hasShadow: false`, `backgroundColor: '#00000000'`, `maximizable: false`, `fullscreenable: false`, `resizable: false`, `skipTaskbar: true`, `alwaysOnTop: true`.
  - Apply `setAlwaysOnTop(true, 'screen-saver')` and `setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true })`.
  - Non-macOS fallback keeps `transparent: true`, `frame: false`, `hasShadow: false`, `alwaysOnTop: true`, `skipTaskbar: true`.
- **Window modes & geometry**:
  - Replace legacy `pill | command | expanded | wide` morphing modes with strict companion-only modes:
    - `buddy`: compact frameless WALLA silhouette bounds (enough for the cube character, grounded soft shadow, and top-right badge without clipping).
    - `command`: compact floating command bar (`投喂口`, approx. `560×176`–`560×210`, clamped to workArea) centered horizontally on the **display currently containing the cursor** (via `screen.getCursorScreenPoint()` → `screen.getDisplayNearestPoint()`).
    - `bubble`: compact glanceable bubble (`纸条`, approx. `360×188`–`380×220`, clamped to workArea) anchored adjacent to the `buddy` position.
  - Larger workspaces (`expanded` / `wide`) are **removed** from Companion Panel; heavy work delegates exclusively to Main Window.
- **Visibility & persisted state (`data/window-state.json`)**:
  - Persist `buddyVisible` (boolean, default `true`), persisted `buddy` anchor (`anchorX`, `anchorY`), global `hotkey`, and appearance preferences (`theme`: `'dark' | 'light'`, `reduceMotion`: boolean) using atomic `0o600` temp-file write + rename, cleanly falling back to defaults on missing, corrupted, or legacy v1 files.
  - Provide an explicit action to reset `buddy` position to default bottom-right/primary-workArea rest position and toggle `buddyVisible`.
  - Handle display hot-plug (`display-metrics-changed`, `display-removed`) and startup clamping so the companion never strands off-screen.
- **Non-intrusive display lifecycle**:
  - Launch and background state transitions (e.g., pending `Intervention` badge updates, theme/state sync, switching `buddy` ↔ `bubble`) MUST use `showInactive()` (never `show()` + `focus()`).
  - Dragging in `buddy` mode updates and persists the clamped anchor without stealing foreground focus.

### 3.2 Focus & Dismiss Discipline

- **`app.hide()` is forbidden** in dual-window mode because hiding the app would also vanish the floating Companion Panel over full-screen Spaces.
- **Global Hotkey (`Alt+Space` default)**:
  - Allowed whitelist: `'Alt+Space'`, `'CommandOrControl+Shift+Space'`, `'CommandOrControl+Shift+K'`, `'Alt+Shift+Space'`, `'disabled'`.
  - Triggering the hotkey ensures Companion Panel exists, switches to `command` mode positioned cleanly on the cursor's active display, and explicitly calls `show()` + `focus()` + pushes a `summon` event to focus the composer input.
  - Pressing the hotkey again while in `command` mode collapses to `buddy` (if `buddyVisible`, else hides Companion Panel) without dropping an active `Main Window`.
  - Registration conflicts set `hotkeyConflict: true` and emit state to renderers without blocking app startup.
- **Draft-safe `blur` & `Esc` behavior**:
  - Companion renderer tracks whether the command input has non-empty draft/selected `Context` (`draftDirty` state reported or queried via companion focus/dismiss rules).
  - On Companion `blur` or `Esc`:
    - If in `command` mode and the draft is **empty**: collapse cleanly to `buddy` (or hide panel if `buddyVisible === false`) without activating Main Window.
    - If in `command` mode with a **non-empty draft**, or in `bubble` mode with an active result/`Intervention`: remain visible across `blur` so the user can copy text, inspect Chrome tabs, or return seamlessly.
    - An explicit dismiss/close button (`收起` / clear + `Esc`) always allows collapsing `command` or `bubble`.

### 3.3 Main Window (Workbench & Settings)

- **Window configuration**:
  - Standard resizable desktop window: default `1220×780` (clamped to primary display `workArea`), `minWidth: 960`, `minHeight: 640`, native frame & traffic lights on macOS, themed initial `backgroundColor` (`#171719` dark / `#FAF8F4` light), Dock icon always visible.
- **Lifecycle**:
  - Startup opens Companion Panel via `showInactive()` (when `buddyVisible === true`) and shows Main Window once ready so onboarding (provider setup / browser pairing) is immediately accessible.
  - Closing Main Window while not quitting (`!isQuitting`) MUST intercept `close` (`event.preventDefault()`) and call `mainWindow.hide()` so WALLA stays resident and Dock/Tray/Companion remain functional.
  - Activating via Dock (`app.on('activate')`), Tray `打开工作台`, Companion `在工作台展开`, or `second-instance` unminimizes (if minimized), calls `show()` + `focus()`, and routes Main Window to the requested view (`workbench` with optional `taskId`, or `settings` with optional `settingsSection`).
  - `window-all-closed`: stay alive on `darwin` (menu bar + Dock resident), quit on non-darwin when all non-resident conditions match.
  - `before-quit`: set quitting flag, tear down `Workbench`, display listeners, `CompanionWindowController`, `Tray`, `PiHost`, `BrowserBridgeServer` (never closing user browser processes/tabs), IPC handlers, logger, and `Store`.

### 3.4 System Tray

- Template bitmap icon labeled **WALLA** (`WALLA 桌面助手` tooltip).
- Context menu items:
  1. `唤出投喂口` (summons Companion `command` mode on cursor's display with focus)
  2. `打开工作台` (shows & focuses Main Window on Workbench)
  3. `隐藏桌面小方盒` / `显示桌面小方盒` (live state toggle persisting `buddyVisible`)
  4. `偏好设置` (shows & focuses Main Window on Settings)
  5. Separator
  6. `退出 WALLA` (triggers `app.quit()`)

### 3.5 Multi-Window Security Registry & Typed IPC Extensions

- **Window Registry & `trusted(event)`**:
  - Maintain an authoritative main-process registry mapping registered `BrowserWindow` roles (`'companion' | 'main'`) to their active `BrowserWindow` instances.
  - `trusted(event)` MUST verify:
    1. `event.sender` belongs to a currently registered, non-destroyed window (`companion` or `main`),
    2. `event.senderFrame === registeredWindow.webContents.mainFrame` (reject subframes), and
    3. `isAppUrl(event.senderFrame.url)` matches `goallead://app` in production or the trusted localhost Vite dev origin in development.
  - Unregistered senders, destroyed windows, child frames, or external URLs MUST throw `UserError(..., 403)`.
- **Dual-window Renderer Entry & CSP**:
  - Both windows load the same Renderer bundle differentiated by query param (`?window=companion` / `?window=main`), sharing strict preload isolation (`nodeIntegration: false`, `contextIsolation: true`, `sandbox: true`, `webSecurity: true`, nonce passed cleanly per window via `additionalArguments`).
  - Production responses from `loadAppResource` serve `Content-Security-Policy` generated by `contentSecurityPolicy(cspNonce)` (`connect-src 'none'`, `img-src 'self' data:`).
- **Typed IPC Additions (extending `GoalLeadApi` + `IPC_CHANNELS`, all Zod `.strict()` validated)**:
  - **Companion & Appearance**:
    - `getCompanionState`: returns `{ mode: 'buddy' | 'command' | 'bubble', hotkey, hotkeyConflict, visible, bounds, theme, reduceMotion }`.
    - `setCompanionMode`: `{ mode: 'buddy' | 'command' | 'bubble', focus?: boolean }`.
    - `setCompanionHotkey`: `{ hotkey }`.
    - `setCompanionVisible`: `{ visible: boolean }`.
    - `resetCompanionPosition`: resets anchor to current display default.
    - `setCompanionDraftDirty`: `{ dirty: boolean }` (so host `blur` handler enforces draft protection without leaking user draft text into host logs).
    - `setAppPreferences`: `{ theme?: 'dark' | 'light', reduceMotion?: boolean }`.
  - **Main Window Routing & Cross-Window Sync**:
    - `openMainWindow`: `{ view?: 'workbench' | 'settings', taskId?: uuid, settingsSection?: SettingsSection }` — shows/focuses Main Window and emits navigation event to Main Window.
    - **Broadcast events** (`IPC_EVENTS.companionEvent` / typed app sync events pushed to all live registered windows):
      - Companion summon/state updates,
      - Main Window navigation requests (`{ kind: 'navigate', view, taskId?, settingsSection? }`),
      - Lightweight invalidation/sync notifications (`{ kind: 'workspace-updated' }` or `{ kind: 'preferences-updated', preferences }`) triggered on task/auth/browser mutations so Companion and Main Window stay synchronized without polling lag.
- Existing task, agent/provider, usage, browser bridge, and screenshot IPC channels remain intact and schema-compatible with existing tests.

---

## 4. Visual System & Frameless WALLA Companion UI

### 4.1 Design Tokens & Surface Rules ([DESIGN.md](../../DESIGN.md))

- **Dark Graphite Theme (Default)**:
  - Window surface `#171719`, Sidebar `#131315`, Card `#1F1F23`, Hover `#26262B`, Borders `#2C2C32` / `#3C3C44`, Primary text `#F2EFE9`, Secondary text `#ABA59B`.
  - Settings content canvas overlays subtle dot-matrix pattern (`rgba(255,255,255,0.055)`).
- **Warm Light Theme**:
  - Paper white `#FAF8F4`, Warm aluminum sidebar `#F2EEE6`, Card `#FFFFFF`, Hover `#EAE3D5`, Borders `#DDD5C8` / `#CCC2B2`, Primary text `#1B1814`, Secondary text `#544D43`.
  - Settings content canvas overlays subtle subtle dot-matrix (`rgba(27,24,20,0.055)`).
- **Accent & Semantic Colors (WCAG AA >= 4.5:1 text contrast)**:
  - Solar Ochre accent `#D98416` (hover `#BD6F0D`; Light mode `#C87810` / accessible text `#854C04`; Dark text `#F4B44B`).
  - Semantic Green (`#3CC587` dark / `#166844` light), Warm Amber (`#F4B44B` dark / `#945106` light), Alert Red (`#F06E7B` dark / `#A32938` light).
- **Iconography & Motion**:
  - Linear icons consistently `1.5px`–`1.6px` stroke; never use Emoji as system UI icons.
  - Respect both OS `prefers-reduced-motion` and user `reduceMotion` setting across buddy eye tracking, blink, transitions, and pulse animations.

### 4.2 Companion Window (`?window=companion`)

1. **Frameless WALLA Cube Buddy (`buddy` mode)**:
   - Root container uses completely transparent background (`transparent`, `rgba(0,0,0,0)`), **no outer card, no rectangular frame, no visible window border**; grounded only by a soft drop shadow under the robot silhouette.
   - Geometric SVG robot figure: double optical binocular eyes with warm ochre pupils that subtly track cursor movement inside eye sockets (disabled when `reduceMotion` is on), gentle idle blink, solar chest panel with 4 dynamic energy bars reflecting live engine status (`idle`, `running` pulsing fill, `waiting_intervention`/`needs_review` warm amber tilt/glow, `paused`, `failed` alert hue).
   - Compact top-right warm-amber pill badge displays total pending `Intervention` + `needs_review` count (`> 0`).
   - Interactions:
     - Pointer drag on the buddy head/body moves the Companion Panel cleanly (`-webkit-app-region: drag` on drag handle or explicit smooth window move preserving click detection).
     - Click buddy: if pending `Intervention` or recent reply exists, toggles `bubble` mode; otherwise toggles `command` mode with focus.
     - Right-click context/quick menu or compact hover affordance offers `唤出投喂口`, `打开工作台`, `隐藏小方盒`.
2. **Compact Command Bar (`command` mode — `投喂口`)**:
   - Clean compact floating composer anchored centered above/at screen cursor display.
   - Header: WALLA mini emblem, quick status pill (current model or unconfigured warning linking straight to `Settings → 模型与用量`), close/collapse button, and `在工作台展开` button.
   - `Context` strip: `Browser Tab` picker populated live from `getBrowserTree` (with tab refresh button and clear chip). Phase 2 hints (`Screen` / `Local Path`) do **not** appear as fake interactive buttons here.
   - Prompt textarea: `Enter` submits (Shift+Enter inserts newline), `Esc` collapses when empty (shows inline hint or preserves draft when non-empty).
   - Submit flow:
     - Calls `createTask` (using concise auto-derived title + `operationId`) followed by `sendTaskMessage` (using idempotent `requestId` and optional selected `Browser Tab` `target`).
     - Handles `workspace.busy` / `409` or unconfigured provider errors cleanly inside the Command Bar with a one-click jump to Workbench/Settings, never silently losing the user's draft text.
     - Transitions smoothly to `bubble` mode tracking the launched `Task` without stealing focus from other apps.
3. **Glanceable Bubble (`bubble` mode — `纸条`)**:
   - Displays either the latest active `Task` live status / short assistant snippet OR the oldest pending `Intervention` / `needs_review` item across active `Task`s.
   - Quick actions:
     - For pending `Plan`: `接受方案` / `去工作台细看`.
     - For `Input` with single/multiple choice or short text: inline option chips / quick reply or `去工作台处理`.
     - For `needs_review`: `确认浏览器结果` or `在工作台核对`.
     - For finished/short answer: `在工作台展开`, `继续追问` (opens `command`), `收起`.

---

## 5. Main Window — Classic Workbench & 7-Section Grouped Settings

### 5.1 Shared Shell Chrome

- **Top Navigation Bar**:
  - Left: Minimal segmented mode switch between **工作台** and **设置** (`nav-workbench` / `nav-settings`), with subtle drag region aligned cleanly with macOS traffic lights.
  - Right: Global status indicators (configured model pill + paired browser count chip linking to respective Settings section), Dark/Light theme toggle button, and `唤出小方盒` / `隐藏小方盒` companion quick button.

### 5.2 Classic Workbench (`workbench` view)

1. **Left Sidebar**:
   - Primary `+ 新建任务` action button (opens inline title/quick-start or creates a fresh `Task` ready for prompting; never blocked just because another `Task` exists).
   - Search box filtering `Task`s by title in real time, plus `活跃` / `已归档` filter toggle.
   - **Global FIFO `Intervention` Queue Strip**:
     - Surfaces all tasks currently blocked on `Plan`, `Input`, or `browserOutcomeUncertain` (`needs_review`), ordered deterministically so the user can jump straight to the next decision requiring attention.
   - **Task List**:
     - Displays unlimited concurrent tasks (UI never imposes an artificial 4-task cap), showing title, localized status pill (`待命`, `执行中`, `等你点头`, `已暂停`, `待核对浏览器结果`, `已完成`, `已停止`, `出错`), model badge, pending badge, and latest updated relative timestamp.
2. **Right Task Detail & Execution Pane**:
   - **Header**: Inline editable `Task` title (`renameTask`), status badge, assigned model summary, and explicit lifecycle actions: `归档`/`恢复` (`archiveTask`), `结束常驻会话` (`exitTask` when session alive), and `删除` (`deleteTask` with explicit confirmation AlertDialog reminding usage history is retained).
   - **Onboarding & Empty States**:
     - If no provider/model is configured (`agentState.settings.agent.provider === ''`), present a clear guided banner with CTA button jumping straight to `设置 → 模型与用量`.
     - When no `Task` is selected, show clean WALLA empty-state prompt starters + `+ 新建任务`.
   - **`Context` Strip**:
     - Shows attached/selectable `Browser Tab` target from connected browsers (`getBrowserTree`), with one-click `focusBrowserTab` action.
   - **Inline `Intervention` Cards**:
     - `Plan`: renders `summary`, `details`, `reason`, `basis`, revision tag, with `批准执行` / `暂不采用` wired to `respondToTaskPlan`.
     - `Input`: renders `prompt`, selectable options or structured text/answer fields, and optional sensitive-action confirmation state wired to `respondToTaskRequest`.
     - `needs_review` (`browserOutcomeUncertain === true && latestRun !== null && browserOutcomeReviewedRunId !== latestRun.id`): explicit warning banner listing why browser outcome requires verification + `我已核对并确认` button (`reviewBrowserOutcome`) before resuming or sending follow-up messages (note: backend keeps `browserOutcomeUncertain: true` after review so run events stay visible, and clears pending state once `browserOutcomeReviewedRunId === latestRun.id`).
   - **Message Stream & Execution Trace**:
     - Chronological conversation messages (`用户` vs `WALLA`, localized clearly; never `Browser Agent`).
     - Collapsible structured execution events (`status`, `change`, `error`, `message`, browser phase & outcome tags).
   - **Deliverable `Artifact` Panel**:
     - Aggregates screenshots captured in task events via `getTaskScreenshot`, rendering thumbnails with modal/lightbox preview and graceful error handling for missing/rejected paths.
   - **Bottom Composer & Run Controls**:
     - Textarea (`20,000` char limit for normal send, `4,000` for paused intervention), `Browser Tab` `Context` selector, and clear Run control states:
       - Idle / Completed / Stopped / Failed: `发送` (`sendTaskMessage` with client-generated UUID `requestId`).
       - Running: live indicator + `暂停` (`pauseTask`) + `停止` (`cancelTask`).
       - Paused: explicit paused notice + `发送介入指令` (`interveneTask`).
       - Archived or `needs_review` unresolved: disabled send with clear actionable inline reason (`恢复归档后可继续` / `请先确认上方浏览器执行结果`).
     - **Idempotent submission recovery**: if `sendTaskMessage` / `interveneTask` encounters an unexpected IPC transport failure/timeout, query `getTaskSubmission` (`applied` | `not-applied` | `ambiguous`) before deciding whether to clear draft or let the user safely retry without duplicate turns.
     - **Single-execution busy clarity (Phase 1 engine boundary)**: when another `Task` holds the active `Workbench` execution slot and backend rejects with `409`/busy, display clear non-destructive notice with a one-click jump to the active `Task` while keeping the user's composed draft intact.

### 5.3 7-Section Grouped Settings (`settings` view)

Left sidebar grouped into **基础** and **WALLA 能力** with soft-tinted rounded-square geometric icon badges ([DESIGN.md](../../DESIGN.md)), right content pane rendered over the subtle dot-matrix canvas:

1. **`基础` → `模型与用量`**:
   - Active default provider/model/thinkingLevel/timeoutMinutes (`1–30`)/maxTurns (`2–40`) selector wired to `selectModel` (honoring `locked` / `configurationLocked` guard cleanly).
   - Provider catalog list with connect/disconnect (`connectProvider` `api_key` or `oauth`, `disconnectProvider`), interactive login modal/card supporting `replyProviderAuth`, `openProviderAuth`, `cancelProviderAuth`, `dismissProviderAuth`, and `refreshProviders`.
   - Usage Ledger panel wired to `getUsage`: filterable totals (tokens/entries) plus breakdown tables by day, by `Task` (preserving `available: false` historical records of deleted tasks), and by model.
2. **`基础` → `通用`**:
   - Theme switcher (`深色石墨` / `温润浅色`), `减弱动态效果` (`reduceMotion`) toggle, and clean application runtime/profile summary.
3. **`基础` → `快捷键与伴侣`**:
   - Global summon hotkey selector constrained to `COMPANION_HOTKEYS` (`setCompanionHotkey`), displaying clear conflict alert banner when `hotkeyConflict === true`.
   - `在桌面显示 WALLA 小方盒` (`setCompanionVisible`), `唤出投喂口`, `重置小方盒位置` (`resetCompanionPosition`).
4. **`WALLA 能力` → `日常浏览器`**:
   - Live `BrowserBridgeServer` status (`running`, port, start error banner if port conflicted, extension directory reveal via `revealBrowserExtension` — never showing or exposing `pairingToken`).
   - Pending extension pairing requests with 4-digit check code approval/rejection (`respondBrowserPairing`), paired browser list with one-click `revokeBrowserPairing`, and live tab tree allowing `focusBrowserTab` and safe `openBrowserTab`.
   - Explicit browser-safety promise note: pausing, cancelling, archiving, deleting, or quitting WALLA never closes user browser processes or existing tabs.
5. **`WALLA 能力` → `按需看屏` (Phase 2 Preview — Read-Only)**:
   - Honest preview explaining upcoming on-demand 1-click screen/window context with memory-only option (`Phase 2 即将上线`), no fake interactive capture or permission switches.
6. **`WALLA 能力` → `本地文件与授权` (Phase 2 Preview — Read-Only)**:
   - Honest preview explaining upcoming default `~/Documents/WALLA/` deliverable boundary, writable `Folder Grant`, and Trash-only deletion (`Phase 2 即将上线`), no fake grant pickers.
7. **`WALLA 能力` → `命令、技能与 MCP` (Phase 2 Preview + Read-Only Built-in Skills)**:
   - Displays the 4 existing built-in read-only `Skill` summaries returned by `getWorkspace().skills` (`browser-use`, `research`, `review`, `planning`) alongside an honest `Phase 2 即将上线` card for controlled `Command` gates and external MCP servers.

---

## 6. Security, Data Isolation & Error Resilience Invariants

1. **Zero privilege escalation in Renderer**: Renderer uses only typed `window.goallead` methods; no Node.js APIs, no direct filesystem access, no raw CDP exposure (`browser:cdp` / `browser:debugger-*` remain absent).
2. **Strict input validation**: Every IPC handler uses Zod `.strict()` schemas; unknown fields, oversize strings, malformed UUIDs, and invalid URLs are rejected before touching core logic.
3. **Strict CSP & Safe Diagnostics**: `csp.mjs` retains strict nonce enforcement (`connect-src 'none'` in production); `reportRendererEvent` logs only allowed event enum + truncated `errorName`, never renderer DOM text or user prompts; window top-level React ErrorBoundary catches unexpected crashes safely.
4. **Data Preservation**: Existing `data/pi/settings.json`, `auth.json`, `models*.json`, `tasks.sqlite` v8 (including `usage_records`), and `data/bridge.json` MUST remain readable and intact across Phase 1 upgrades and resets.
5. **Browser Protection**: Companion/Main close, task stop/cancel/delete, or app quit never terminates connected Chrome processes or closes user tabs.

---

## 7. Testing Seams & Acceptance Criteria

Phase 1 verification is anchored on the 4 approved testing seams:

| Seam | Real Code Under Test | Boundary Doubles / Stubs | Verification Scope & Acceptance Criteria |
| --- | --- | --- | --- |
| **1. Dual-Window Controller & Focus Discipline** | Dual-window host controller (`window-state.json` persistence/recovery, `buddy` / `command` / `bubble` bounds & cursor-display centering, `buddyVisible`, `app.hide()` prohibition, Main `hide()` vs quit, draft-aware `blur` / `Esc`) | Port interfaces faking Electron `BrowserWindow`, `screen`, `globalShortcut`, `Tray` | Automated unit tests (`node --test`): verifies `type: 'panel'` / `transparent: true` / `hasShadow: false` / `visibleOnAllWorkspaces(..., { visibleOnFullScreen: true, skipTransformProcessType: true })` / `showInactive()`, zero `app.hide()` calls, non-empty draft survival on `blur`, empty-draft collapse, Main Window `hide()` on close, display hot-plug re-clamp, corrupt state recovery. |
| **2. Main Process Dual-Window IPC & Engine Integration** | Production `src/electron/main.ts`, `ipc-actions.ts`, `Store` (SQLite v8), `Workbench`, real `127.0.0.1` `BrowserBridgeServer`, `csp.mjs` | Only Electron OS APIs and `PiHost` transport swapped (extending `test/electron-ipc.test.ts` harness) | Automated integration tests (`node --test`): verifies both `companion` and `main` windows pass `trusted()`, subframes/closed windows/external origins return `403`, all new IPC channels enforce Zod `.strict()`, cross-window navigation & sync events propagate, Tray toggles & hotkey updates persist, and all 187 existing engine/browser/usage-retention tests pass cleanly. |
| **3. WALLA Frontend Dual-Window User Journeys** | Real React components for Companion (`buddy`, `command`, `bubble`) and Main Window (`Workbench`, 7-section `Settings`, Dark/Light themes), client state/hooks, error boundary | Stateful in-memory fake implementing `GoalLeadApi` + companion/sync event emitter at `window.goallead` boundary | Automated UI tests (`npm run test:ui` via Vitest + Testing Library + JSDOM): verifies Command Bar `Browser Tab` attach -> `createTask` + `sendTaskMessage` -> Workbench streaming & screenshot `Artifact` lightbox -> `Plan` / `Input` / `needs_review` resolution -> busy/`409` non-destructive draft handling -> Provider OAuth/API key auth & usage breakdown -> Browser pairing/revoke -> Hotkey conflict & `buddy` draft-safe blur -> Dark/Light theme toggle & Phase 2 honest preview state. |
| **4. Build, Typecheck & Security Smoke** | `npm run check` (`tsc --noEmit` + `check:pi-sdk`), `npm run build`, `test/csp.test.ts`, built bundle assertions | None | Full build & static checks pass with 0 TypeScript or Pi SDK errors; CSP test verifies production `connect-src 'none'`; zero third-party competitor strings anywhere in codebase. **(Manual final check)**: launch packaged/dev Electron app on macOS to visually confirm frameless transparent WALLA cube over full-screen Space and crisp HiDPI typography. |
