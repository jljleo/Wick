# Slice 05: Electron Host
Revision: 0eba8ad

## File Coverage
| File | Total Lines Read | Status | Brief Note |
| --- | --- | --- | --- |
| src/electron/contract.ts | 134 | 1 finding | Declares unused `getStagedImages` API (`S05-12`) |
| src/electron/csp.d.mts | 1 | OK | Matches `csp.mjs` signature |
| src/electron/csp.mjs | 22 | OK | Strict nonce CSP, `connect-src 'none'` in prod |
| src/electron/delivery-observer.ts | 81 | OK | Pure delivery/unread/environment projection |
| src/electron/host-app.ts | 1328 | 8 findings | Lifecycle rollback, voice/window races, design (`S05-1,4,8,10,11,12,14,15`) |
| src/electron/ipc-actions.ts | 344 | 3 findings | `selectModel` partial commit, hotkey probe, dup/stale IPC (`S05-8,9,12`) |
| src/electron/ipc-manifest.ts | 89 | 1 finding | 69 invoke + 3 push channels; unused `getStagedImages` (`S05-12`) |
| src/electron/island-machine.ts | 143 | 1 finding | 8-level surface arbitration OK; `48px` wake zone collapses drop (`S05-2`) |
| src/electron/macos-helper-contract.ts | 275 | OK | Strict v1 NDJSON Zod schemas & 256 KiB cap |
| src/electron/macos-helper.ts | 897 | 2 findings | Error listener strip pre-exit, `playPcm` gen race (`S05-5,13`) |
| src/electron/main.ts | 245 | OK | Thin Electron adapter; minor concurrent capture opacity note |
| src/electron/preload.ts | 71 | OK | Sandboxed `contextBridge`, no raw `ipcRenderer` leak |
| src/electron/profile-paths.ts | 26 | OK | Legacy `GoalLead` → `WALLA` profile resolution |
| src/electron/window-topology.ts | 977 | 6 findings | Passthrough/drag/reduceMotion/stale-state/dead code (`S05-2,3,6,7,12,15`) |

## Findings

### [S05-1] [P1] [Lifecycle] `HostApp.#closeResources()` irreversibly tears down helper, voice, shortcuts, and tray before retryable shutdowns
- **Location**: `src/electron/host-app.ts:L548-L619` (verified-static)
- **Evidence**:
  ```ts
  const helper = this.#helper; this.#helper = null; await helper?.shutdown()...
  // voice hotkeys/Escape/unsubscribers/this.#voice = null, cursorTimer, display/app listeners,
  // this.#companion?.dispose(), this.#tray?.destroy(); this.#tray = null;
  await attempt('agent_runtime', () => this.#agentRuntime?.shutdown());
  ```
- **Impact**: When `PiHost.shutdown()` (`L607`), `BrowserBridgeServer.close()` (`L608`), or `Store.close()` (`L611`) rejects (e.g. `PiHost` 409 `"上一次任务仍在收尾退出中"`, tested at `test/electron-ipc.test.ts:L1623`), `shutdown()` resets `#closing = null` and `#ready = true` so the user can keep using the app—but the tray icon, `Alt+Space` / voice hotkeys, Swift helper, voice service, display listeners, and `activate`/`hide` listeners are already permanently dead.
- **Recommendation**: Split `#closeResources()` into fallible/retryable quiescing first (`lead.shutdown()`, `agentRuntime.shutdown()`, `browserBridge.close()`, `store.close()`) before destroying/nulling irreversible host surfaces (`helper`, `voice`, `companion`, `tray`, shortcuts, OS listeners), or make those host surfaces re-initializable on failed quit.

### [S05-2] [P1] [Island / Multi-Display] Static 48px drag wake zone collapses `drop_zone` mid-drag as pointer moves into the drop card
- **Location**: `src/electron/island-machine.ts:L4`, `L124-L143`; `src/electron/window-topology.ts:L662-L675` (verified-static)
- **Evidence**:
  ```ts
  export const ISLAND_DRAG_WAKE_HEIGHT = 48;
  // island-machine.ts:L139 -> height: Math.max(ISLAND_DRAG_WAKE_HEIGHT, Math.round(helper.safeAreaTop))
  // window-topology.ts:L663 -> const next = state.active && state.hasFiles && state.inWakeZone;
  ```
- **Impact**: When `drop_zone` expands below the notch/top bar (`companion.css:L340-L345` + `CompanionRoot.tsx:L315` places `.island-drop-zone` down to `y ≈ 98–116px`), dragging the cursor into the middle/lower half of `"松手投喂给 WALLA"` moves below `y = 48px`. `native/macos-helper/main.swift:L340-L352` reports `inWakeZone: false` and `setDragState()` immediately collapses `drop_zone` under the user's cursor before drop.
- **Recommendation**: Expand the active display's helper drag zone height to cover the rendered drop card (`~120px`) while `dragInWakeZone` is `true` (or latch `dragInWakeZone` while `state.active && state.hasFiles` and cursor stays within the expanded drop-zone bounds).

### [S05-3] [P1] [Island / Passthrough] `setVoiceListeningActive(false)` leaves `passthroughRequested = false`, stranding a click-blocking 720×560 canvas
- **Location**: `src/electron/window-topology.ts:L682-L699` (verified-static)
- **Evidence**:
  ```ts
  setVoiceListeningActive(active: boolean): CompanionWindowState {
    if (this.voiceListeningActive === active) return this.getState();
    this.voiceListeningActive = active;
    if (active) { ... this.passthroughRequested = false; this.syncPanelVisibility(); }
    this.applyMousePassthrough();
  ```
- **Impact**: Transitioning `true → false` leaves `this.passthroughRequested = false`. When the user cancels/finishes voice by clicking `×`/`↑` on `IslandVoiceListening`, the button unmounts without a DOM `pointerleave`, leaving `overIslandRef.current === true` in `CompanionRoot.tsx:L159`, so neither host nor renderer re-enables `setIgnoreMouseEvents(true, { forward: true })`. The transparent `720×560` top-center canvas blocks mouse clicks to underlying apps until the pointer moves.
- **Recommendation**: Reset `if (!active && !this.drawerOpen) this.passthroughRequested = true;` inside `setVoiceListeningActive`, and clear `overIslandRef.current` in `CompanionRoot` on surface change away from hit targets.

### [S05-4] [P1] [Lifecycle / Voice] `startVoiceCapture` IPC overwrites `#pendingVoiceContext` and `#pendingVoiceOrigin` without an active-capture guard
- **Location**: `src/electron/host-app.ts:L764-L779`, `L1046-L1048` (verified-static)
- **Evidence**:
  ```ts
  this.#voiceCaptureSenderIsMain = event.sender === this.#windows.main?.webContents; // L1047 before schema.parse
  // #voicePort().startCapture (L765-777): overwrites #pendingVoiceContext, #pendingVoiceOrigin, #voiceActiveRunId = null
  await voice.startCapture({ target: input.target, triggerMode: input.triggerMode });
  ```
- **Impact**: Unlike hotkey paths (`L683`, `L824`), `#voicePort().startCapture` mutates shared `#pendingVoiceContext`/`#pendingVoiceOrigin`/`#voiceActiveRunId` and wakes the island before `VoiceService.startCapture` checks `phase === 'starting' | 'listening' | 'transcribing'` (where it returns as a no-op). Calling `startVoiceCapture` from Main while Companion is already recording silently hijacks the active capture's destination window, scope, and `stagedImageIds`, and `L1047` mutates `#voiceCaptureSenderIsMain` even if `schema.parse(raw)` fails.
- **Recommendation**: Pass sender role per-call (not via mutable `#voiceCaptureSenderIsMain`), guard `capturing` before mutating pending voice state, and bind context/origin to a `VoiceService` capture session ID.

### [S05-5] [P1] [Lifecycle / Process] `MacosHelperSupervisor.#detachChild()` strips all `'error'` listeners before child exit/pipe close
- **Location**: `src/electron/macos-helper.ts:L696-L714`, `L782-L795`, `L832-L840` (verified-static)
- **Evidence**:
  ```ts
  child.kill('SIGKILL');
  this.#detachChild(child); // -> child.stdin?.removeAllListeners('error'); ... child.removeAllListeners?.('error');
  ```
- **Impact**: `#handleChildFailure()` (e.g. handshake timeout at `L477`) and `#performShutdown()` (`L793`, after writing `shutdown` to `stdin` and timing out wait-for-exit) call `removeAllListeners('error')` on `child` and its `stdin`/`stdout`/`stderr` streams while the OS process or pipes may still be tearing down. Any delayed `EPIPE` or spawn/kill `'error'` event throws an unhandled Node error and crashes the main process.
- **Recommendation**: Replace stream/process `'error'` listeners with no-op handlers (as `scripts/doctor.mjs:L297` does) or remove only supervisor data/exit listeners and leave a guarded error sink until `'exit'`/`'close'`.

### [S05-6] [P2] [Island / Multi-Display] `followCursor()` ignores `reduceMotion`, and voice wake ignores the cursor's active display
- **Location**: `src/electron/window-topology.ts:L682-L699`, `L712-L730` (verified-static)
- **Evidence**:
  `followCursor()` checks `stealth`, `drawerOpen`, `draftDirty`, `dragInWakeZone`, `hovering`, `voiceListeningActive`, `appHidden`, and `isInteractiveIslandSurface`, omitting `this.reduceMotion` (and `setVoiceListeningActive(true)` never calls `moveToDisplay(this.options.screen.getDisplayAtCursor())`).
- **Impact**: Violates `DESIGN.md` §2 (`"光标跟随换屏（遵循 prefers-reduced-motion 自动关闭）"`), and pressing the global voice hotkey from stealth or another monitor wakes the listening island on the previous display instead of the cursor's display.
- **Recommendation**: Short-circuit `followCursor()` when `this.reduceMotion` is `true`, and migrate display on `setVoiceListeningActive(true)` when `!this.draftDirty && !this.drawerOpen` (matching `summonCommand()`).

### [S05-7] [P2] [Island / State] Multi-entry state cleanup gaps leave stale `drawerOpen`, `hovering`, and `commandTaskId`
- **Location**: `src/electron/window-topology.ts:L567-L582`, `L757-L781`, `L831-L846`, `L861-L879` (verified-static)
- **Evidence**:
  `setStealth(true)` clears `hovering` and `dragInWakeZone` (`L864-L867`) but preserves `drawerOpen`, `previewTaskId`, `commandTaskId`, and `draftDirty`; `open_drawer`, `open_preview`, and `handleMainFocus` do not clear `this.hovering`; `open_preview` and `summonCommand` do not clear `this.commandTaskId`.
- **Impact**: Exiting stealth can unexpectedly reopen a stale drawer/preview (or keep `followCursor()` disabled), and `hover_peek` can reappear after collapsing/blurring if pointer left during unmounted `IslandHoverPeek`.
- **Recommendation**: Clear `hovering = false` across `open_drawer`, `open_preview`, and `handleMainFocus`; clear `commandTaskId = null` in `open_preview`/`summonCommand` when no `taskId` is targeted; collapse non-dirty drawer/preview state on `setStealth(true)`.

### [S05-8] [P2] [Lifecycle / Shortcuts] `#syncVoiceHotkey()` spams `globalShortcut.register()` on conflict; `setCompanionHotkey` triggers helper permission probe
- **Location**: `src/electron/host-app.ts:L835-L869`; `src/electron/ipc-actions.ts:L288-L294` (verified-static)
- **Evidence**:
  ```ts
  if (this.#voiceGlobalHotkey !== globalKey) { // stays null !== 'Alt+Shift+V' when register() returns false
    this.#voiceGlobalHotkey = globalKey && this.#os.globalShortcut.register(...) ? globalKey : null;
  }
  ```
- **Impact**: When `Alt+Shift+V` / `CommandOrControl+Shift+V` is occupied by another app, `#broadcastVoiceState()` (`L868`) calls `#syncVoiceHotkey()` on every `audio_level`/partial update, repeatedly attempting `globalShortcut.register()` with no conflict flag or warning. Conversely, `setCompanionHotkey` (`ipc-actions.ts:L289`) calls `voice.getState()`, which runs `voice.getPermissions()` (`host-app.ts:L757`), blocking companion hotkey saves on a helper `get_speech_permissions` IPC roundtrip (up to 2s timeout if degraded).
- **Recommendation**: Cache last attempted `globalKey` + `voiceHotkeyConflict` boolean instead of retrying on every state emit, and expose a non-probing settings getter for hotkey conflict checks.

### [S05-9] [P2] [Lifecycle / IPC] `selectModel` with `taskId` persists global settings before `selectTaskModel()` validates the task
- **Location**: `src/electron/ipc-actions.ts:L156-L165` (verified-static)
- **Evidence**:
  ```ts
  const result = await agentRuntime.configure(settings);
  if (taskId) {
    await lead.selectTaskModel(taskId, settings.agent);
    companion.broadcastSync('workspace');
  }
  ```
- **Impact**: If `taskId` is running (`409`) or deleted (`404`), `agentRuntime.configure(settings)` has already written `data/pi/settings.json` globally, while `register`'s `syncScope: 'agent'` broadcast is skipped because `operation` threw—leaving UI `agentState` stale vs disk and silently mutating the global default on a failed task model switch.
- **Recommendation**: Validate `taskId` / task idle status before mutating global `agentRuntime.configure(settings)` (or separate task model updates from global default updates), and broadcast `'agent'` sync whenever `configure()` already succeeded.

### [S05-10] [P2] [Lifecycle / Windows] `openCompanionWindow` / `openMainWindowInstance` wedge on `loadURL()` failure, miss crash recovery, and steal focus on cold start
- **Location**: `src/electron/host-app.ts:L1225-L1318` (verified-static)
- **Evidence**:
  ```ts
  this.#windows.main = appWindow; ...
  await appWindow.loadURL(this.windowUrl('main'));
  if (!appWindow.isDestroyed()) { companion.attachMain(port); appWindow.show(); /* Cold start must not steal focus... */ }
  ```
- **Impact**: (1) If `loadURL()` rejects during lazy reopen (`onEnsureMainWindow` / `onEnsureCompanionPanel`), `#windows.main`/`#windows.companion` remains non-null pointing to an unshown/unloaded window, blocking future reopens. (2) Neither window handles `render-process-gone`; if the companion renderer crashes while `setIgnoreMouseEvents(false)` is active, a dead `720×560` panel blocks top-center clicks. (3) Cold-start `appWindow.show()` (`L1314`) focuses the main window on macOS (unlike `showInactive()`), contradicting the `L1315` comment.
- **Recommendation**: Reset `#windows` reference & destroy the window in `loadURL()` `catch` (plus guard `!this.#closed` after `await`), add `render-process-gone` cleanup/recreate, and use `options.focusMain ? appWindow.show() : appWindow.showInactive()` if cold start should stay backgrounded.

### [S05-11] [P2] [Security / Lifecycle] Empty `GOALLEAD_DEV_CSP_NONCE` breaks dev headers; `syncWorkspace(false)` debounces instead of throttling
- **Location**: `src/electron/host-app.ts:L311`, `L990-L1000`, `L1194-L1204` (verified-static)
- **Evidence**:
  `this.#cspNonce = this.#devRendererUrl ? this.#env.GOALLEAD_DEV_CSP_NONCE ?? randomUUID() : randomUUID();` and `syncWorkspace` cancels/resets `#workspaceSyncTimer` (`90ms`) on every call.
- **Impact**: Setting `GOALLEAD_DEV_CSP_NONCE=""` falls through `??` and makes `contentSecurityPolicy("", origin)` throw inside `session.webRequest.onHeadersReceived` (`L1199`); continuous `<90ms` agent events starve renderer `'workspace'` sync until streaming pauses `>90ms` or completes.
- **Recommendation**: Validate/normalize `GOALLEAD_DEV_CSP_NONCE?.trim() || randomUUID()` at startup (and fail fast with `contentSecurityPolicy` check), and keep a leading/trailing throttle timer in `syncWorkspace` rather than resetting indefinitely.

### [S05-12] [P2] [MVP / Dead Code & Design] Dead Escape/display/IPC surfaces, duplicated target lookup, and `HostApp` God Class coupling
- **Location**: `src/electron/window-topology.ts:L171`, `L306`, `L793-L829`, `L920`, `L944-L946`; `src/electron/host-app.ts:L808-L813`, `L1046-L1052`; `src/electron/ipc-actions.ts:L141-L153`, `L312`; `src/electron/ipc-manifest.ts:L65`; `src/electron/contract.ts:L116` (verified-static)
- **Evidence**:
  - `handleCompanionEscape()`, `lastDirtyEscapeAt`, `{ kind: 'escape-hint' }`, and `reclampToDisplay()` in `window-topology.ts` have zero callers in `src/` (while `IslandDrawer.tsx:L338` listens to the dead `'escape-hint'` event).
  - `getStagedImages` (`screen:staged-images`) has zero callers in `src/renderer/` (superseded by `adoptStagedImages`).
  - `HostApp` spans 1,328 lines across 9 responsibilities, duplicates `resolveBrowserTarget` (`ipc-actions.ts:L141` vs `host-app.ts:L808`), and inspects channel strings inside `register()` (`L1046-L1052`) to capture sender role.
  - `DualWindowController` mixes injected `this.now()` (`L717`) with direct `Date.now()` (`L803`, `L826`, `L920`).
- **Recommendation**: Remove dead `handleCompanionEscape`/`escape-hint`/`reclampToDisplay` and obsolete `getStagedImages` (updating `electron-screen-e2e.test.ts` to use `adoptStagedImages`), pass `event.sender` metadata via `RegisterIpcAction`, extract voice orchestration out of `HostApp`, and unify `this.now()`.

### [S05-13] [P2] [Lifecycle / Voice] `MacosHelperSupervisor.playPcm()` advances `#playbackGeneration` after `await #requireReady()`, racing with `stopPlayback()`
- **Location**: `src/electron/macos-helper.ts:L364-L395`, `L397-L401`, `L580-L583` (verified-static)
- **Evidence**:
  `stopPlayback()` increments `this.#playbackGeneration += 1` before `await this.#requireReady()`, whereas `playPcm()` runs `await this.#requireReady()` first (`L365`) and only then sets `this.#playbackGeneration += 1; const gen = this.#playbackGeneration;` (`L366-L367`). Additionally on helper restart, `ready` triggers both `#setStatus('ready')` (`HostApp` calls `#syncVoiceHotkey()`) and `#redispatchVoiceHotkey()` (`L582`), sending `set_voice_hotkey` twice.
- **Recommendation**: Snapshot/increment `#playbackGeneration` before `await this.#requireReady()` in `playPcm()` so an intervening `stopPlayback()` aborts queued playback, and let a single owner restore the voice hotkey on `ready`.

### [S05-14] [W3+] [Handoff Trap / Concurrency] `HostApp` stores voice run/context/origin as single scalars and fragments `Home` creation (`'新对话'`)
- **Location**: `src/electron/host-app.ts:L266-L277`, `L445-L451`, `L901-L967` (verified-static)
- **Evidence**:
  `#voiceActiveRunId: string | null`, `#pendingVoiceContext`, and `#pendingVoiceOrigin` are single instance fields; starting/cancelling any voice capture clears `#voiceActiveRunId = null`, `onRunCompleted` only matches `sendTaskMessage().runId`, and `#resolveVoiceTask` creates `Home` as `'新对话'` (`L964`) vs `'WALLA · 专属对话'` (`IslandDrawer.tsx:L60`) / `'WALLA 常驻对话'` (`PermanentChatView.tsx:L271`).
- **Impact**: When Wave 3 adds `Home` auto-splitting into 1–N concurrent `Task`s and Wave 6 lifts the single-run lock, a single `#voiceActiveRunId` will fail to trigger TTS for split tasks or lose pending TTS when a second capture starts, and `Home` migration in Wave 3 will need to reconcile 3 separate creation sites.
- **Recommendation**: Key voice origin/context and TTS eligibility by voice capture session / `Home` turn correlation ID, and centralize `Home` resolution in `Workbench` ahead of Wave 3.

### [S05-15] [W3+] [Handoff Trap / Shortcuts] Global `'Escape'` voice binding and hardcoded `desktopControlActive: false` lack Wave 4 stop-control arbitration
- **Location**: `src/electron/host-app.ts:L871-L884`; `src/electron/window-topology.ts:L395` (verified-static)
- **Evidence**:
  `HostApp.#syncVoiceEscapeShortcut` claims system-wide `'Escape'` via `globalShortcut.register('Escape', ...)` during `starting | listening`, while `DualWindowController.currentSurface()` hardcodes `desktopControlActive: false` with no host shortcut coordination.
- **Impact**: Wave 4's Priority-1 `desktop_control` stop strip and `Option+Esc` global emergency-stop will need a single shortcut coordinator and surface state setter so voice `Escape`, island `Esc`, and `Option+Esc` desktop-control abort do not conflict or swallow each other.
- **Recommendation**: Extract a dedicated host shortcut coordinator before Wave 4 wires `Option+Esc` and `desktop_control`.

## Clean Areas / Notes
- **IPC & CSP trust boundaries are solid**: All 69 `IPC_MANIFEST` channels form a verified bijection with `GoalLeadApi` (`ipc-manifest.ts` ↔ `preload.ts` ↔ `ipc-actions.ts`), Zod v4 `.strict()` / `.extend()` rejects unknown keys across all inputs, `HostApp.trusted()` enforces exact `webContents` + `mainFrame` + origin match (rejecting child frames and credentialed URLs), `preload.ts` exposes no raw `ipcRenderer`/Node primitives, and `csp.mjs` keeps `connect-src 'none'` + nonce-only dynamic styles in production.
- **Privacy & storage isolation preserved**: `profile-paths.ts` preserves legacy `GoalLead` data (including `data/pi/*`) unless `WALLA` already holds data; `DualWindowController.persist()` migrates `window-state.json` v1/v2 → v3 cleanly, drops `x`/`y`/`visible`, and writes atomically with `0o600` inside `0o700`; `HostApp` never writes raw voice PCM to disk and logs only redacted metadata (`requestId`, `channel`, `errorName`, `code`).
- **NDJSON helper & OS window hardening**: `MacosHelperSupervisor` enforces strict protocol validation and a 256 KiB line ceiling with bounded `maxRestarts` exponential backoff and 30s healthy reset; `main.ts` uses `setOpacity(0)` (never `hide()`/`showInactive()` on macOS/Windows) for self-window screen-capture concealment (minor note: two concurrent `captureCursorDisplay()` calls could interleave `setOpacity(0)`/`restore`, and capture errors throw plain `Error` → `INTERNAL_ERROR` instead of `UserError`).
