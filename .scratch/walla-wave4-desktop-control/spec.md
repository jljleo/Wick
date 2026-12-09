# WALLA Wave 4 — 静默自动看屏、L2.5/L3 混合桌面操控与统一审批

Status: ready-for-agent

## Problem Statement

当前 WALLA 已具备顶部灵动岛（Wave 1）、离线零成本语音链路（Wave 2）与 `Home` 专属对话 / `web_fetch` / 后台 Chrome 标签组（Wave 3），但用户在日常桌面工作流中仍面临三处明显断点：

1. **看屏仍有手动摩擦且模型体验割裂**：用户在外部应用前唤起灵动岛或开口说话时，仍需手动点击看屏/选窗口按钮并承受隐身窗口闪烁延迟；同时目录里仍暴露不支持视觉的模型，导致看屏、视觉桌面操控与未来语音屏幕圈画标注出现大量降级与阻断态。
2. **离开浏览器后缺乏受控桌面执行能力**：当任务目标是原生 macOS 应用或未连接扩展的桌面软件时，WALLA 既无法读取前台应用上下文，也无法用语义或像素方式协助操作，且缺少跨 `Task` 的前台光标/焦点互斥与瞬间物理接管保护。
3. **高危审批与宿主机热键/能力边界尚未收口**：`Approval` 仅停留在内部类型预留，尚未打通完整事件、重启安全取消与双窗卡片；`Workbench` 仍直接耦合看屏生命周期，`HostApp` 同时承载窗口壳、托盘与分散热键注册，且看屏设置页存在刷新/保存竞态。

## Solution

在保持 SQLite v8 零迁移、Renderer 零特权、严格 CSP 与日常浏览器零破坏的前提下，落地 Wave 4 完整闭环：

1. **视觉模型全量标配与静默自动看屏**：全应用模型目录与选择接口统一只开放视觉模型；用户在灵动岛或全局语音入口唤起时仅零像素开销记录外部目标窗口标识，在真正发送文字或停麦提交瞬间通过 `ScreenCaptureKit` 纯内存单帧抓屏（macOS <14 平滑回退 `desktopCapturer`）并附带 `NSWorkspace`/`AXUIElement` 文本上下文；灵动岛绝不常驻「看屏中」提示，自动抓帧始终纯内存阅后即焚，并预留「显式贴图 / 未来语音屏幕圈画标注图 > 静默自动看屏」的统一图像优先级接缝。
2. **L2.5 语义优先 + L3 像素兜底的混合桌面操控与前台互斥锁**：在现有共用签名 Swift Helper 中补齐 `ScreenCaptureKit`、`AXUIElement`、`CGEvent`（含剪贴板保存/瞬态粘贴/还原中文输入）与操控期按需 `.defaultTap` 物理接管哨兵；仅向后台 `Task` 角色暴露 6 个原子桌面工具并固化 `web_fetch > 已连接 Chrome 扩展 > L2.5 > L3` 自动路由；通过宿主机 `Foreground Desktop Mutex` 按操控活跃段动态持锁与释放，确保跨 `Task` 排队且绝不阻塞只读抓取与后台浏览器任务。
3. **轻量统一 `Approval` 与三层毫秒级急停**：打通基于既有 `InterventionCoordinator` 与 SQLite v8 事件 JSON 的统一 `Approval` 通道（Wave 4 由模型主动声明高危动作触发单卡 FIFO 审批，应用崩溃/重启时自动取消绝不续跑，并为 Wave 5 删文件/受控命令直接复用）；启用灵动岛 Priority 1 急停条（穿透隐身、不抢焦点）、统一宿主机 `HotkeyArbiter` 动态 `Option+Esc`（冲突自动回退 `CommandOrControl+Shift+Escape`）与 `.defaultTap` 物理接管哨兵，任一触发即毫秒级熔断并转入 `needs_review`。
4. **前置结构消债与设置/烟测收口**：同步关闭挂靠 Wave 4 的结构债务——将 `Workbench` 看屏生命周期彻底收口进 `CapabilityHub`（`S02-14`）、从 `HostApp` 拆出 `WindowShell`（`S05-12`）与 `HotkeyArbiter`（`S05-15`）、升级「看屏与桌面操控」设置页并修复刷新竞态（`S09-9`），以及补齐受控内存态 UI 烟测与真机 Helper 能力烟测。

## User Stories

1. As a WALLA user, I want only vision-capable models to appear in model pickers and settings, so that auto-screen context, L3 desktop control, and future voice screen annotation always work without degraded non-vision dead ends.
2. As a WALLA user, I want summoning the Dynamic Island or pressing the voice hotkey while working in another app to remember that external app/window without taking a screenshot yet, so that cancelling or browsing tasks wastes zero screen captures.
3. As a WALLA user, I want WALLA to silently capture a single flicker-free frame and window context of my active external app the moment I submit text from the Dynamic Island or release voice input, so that I can ask "what is this error?" with zero manual screenshot clicks.
4. As a WALLA user, I want sending messages from the main Workbench window to never auto-capture WALLA itself, while keeping manual look-screen, window picker, paste, and drag-and-drop image attachment working, so that deliberate Workbench sessions remain predictable.
5. As a WALLA user, I want explicit staged images (or a future voice screen-annotation image) to automatically override silent auto-capture for that turn, so that WALLA never attaches duplicate screenshots.
6. As a WALLA user, I want the Dynamic Island to never show a persistent "watching screen" badge, so that the island stays calm and dedicated to active tasks, voice, and interventions.
7. As a WALLA user, I want all auto-captured screen frames to stay strictly in memory with zero temp files on disk and never be persisted into session transcripts, so that ephemeral screen context leaves no unintended image footprint.
8. As a WALLA user, I want auto-screen capture to use macOS 14+ `ScreenCaptureKit` without hiding/flashing WALLA windows, and gracefully fall back to `desktopCapturer` on older macOS versions or helper unavailability, so that screen capture remains reliable across environments.
9. As a WALLA user, I want auto-screen and desktop control to default to enabled without triggering intrusive system permission dialogs in the background, silently degrading to zero-permission app-name context until I grant Screen Recording or Accessibility access in Settings.
10. As a WALLA user, I want WALLA to read public web pages via `web_fetch` and automate logged-in browser workflows via my connected Chrome Extension `WALLA` Tab Group before ever touching my foreground cursor, so that routine web tasks stay invisible and non-disruptive.
11. As a WALLA user, I want `Home` to stay strictly conversational and orchestration-only while any actual desktop manipulation executes inside a background `Task` `Run`, so that desktop actions always carry an auditable timeline, kill-switch ownership, and `needs_review` state.
12. As a WALLA user, I want WALLA to inspect native and Chromium/Electron desktop windows via structured accessibility trees first (L2.5) before falling back to screenshot-coordinate clicking (L3), so that desktop control is fast and resilient.
13. As a WALLA user, I want WALLA to accurately map coordinates from scaled screenshots across Retina displays and multi-monitor layouts without asking the model to guess DPI scaling, so that L3 clicks land where intended.
14. As a WALLA user, I want WALLA to reliably type Chinese and multi-byte text into macOS apps without garbled IME characters while preserving and restoring my existing clipboard content, so that CJK text entry does not destroy what I copied.
15. As a WALLA user, I want only one `Task` to hold foreground desktop control at a time while other desktop-bound `Task`s queue cleanly and read-only/Chrome tasks keep running unaffected, so that concurrent work never fights over my mouse or focus.
16. As a WALLA user, I want the Foreground Desktop Mutex to be held only during active desktop manipulation spans and released immediately when waiting for `Approval`/`Input` or finishing/stopping, so that my desktop is never needlessly locked.
17. As a WALLA user, I want high-risk desktop actions declared by the model (such as sending a message/email, placing an order/payment, deleting content, or editing OS security settings) to pause on a unified single-card FIFO `Approval` prompt in both the Dynamic Island and Workbench, so that irreversible external side effects never happen without my explicit confirmation.
18. As a WALLA user, I want rejecting an `Approval` card to report the rejection back to WALLA so it can adjust or stop gracefully without force-killing the whole `Task`, while still allowing me to stop the `Task` manually at any time.
19. As a WALLA user, I want any pending `Approval` card to automatically cancel if WALLA crashes or restarts, so that stale high-risk actions can never accidentally execute after recovery.
20. As a WALLA user, I want a prominent Priority-1 stop banner on the Dynamic Island whenever desktop control is active—even if stealth mode is enabled—without stealing focus from the target app, so that I always see when WALLA is operating my computer and can stop it in one click.
21. As a WALLA user, I want a dynamic global emergency-stop shortcut (`Option+Esc`, falling back to `CommandOrControl+Shift+Escape` if occupied) registered exclusively while desktop control is active and unregistered immediately afterward, so that I always have a keyboard panic stop without hijacking shortcuts at rest.
22. As a WALLA user, I want moving my mouse noticeably (`>16pt`), clicking, or typing on my physical keyboard during desktop control to immediately halt WALLA's synthetic input and mark the `Run` as `needs_review` without silent retries, so that I retain instant physical authority over my Mac without granting extra Input Monitoring permission.
23. As a WALLA user, I want a clean "看屏与桌面操控" Settings section with independent toggles for auto-screen, manual-capture ephemeral retention, and desktop control, live Screen Recording and Accessibility permission badges with System Settings links, and no refresh/save race conditions.
24. As a developer maintaining WALLA, I want screen lifecycle management consolidated under `CapabilityHub`, host window/tray/menu and hotkey arbitration cleanly extracted from `HostApp`, and controlled smoke mocks for desktop control and approval states, so that Wave 4 and future Waves 5–7 remain modular and verifiable.

## Implementation Decisions

### 1. Vision-Only Model Catalog & Simplified Composer UX
- Model catalog construction and model selection interfaces (`selectModel`, `selectTaskModel`) filter exclusively to models where `supportsImage === true` and omit providers with zero vision models.
- Session execution retains the backend `supportsImage` check as defense-in-depth; existing `data/pi/auth.json`, `data/pi/settings.json`, and `usage_records` are never deleted or overwritten destructively.
- Renderer composers and image context bars remove legacy non-vision disabled/warning UI branches while preserving image preview, manual look-screen, window capture, paste, and drag-and-drop.

### 2. `CapabilityHub` Consolidation (`S02-14`) & Future Voice Canvas Seam
- Extend the `CapabilityAdapter` contract with optional run-lifecycle and media-staging hooks (pre-run attachment consumption, abort rollback, run commit, artifact screenshot resolution, and shutdown cleanup) so `Workbench` holds zero direct references to `ScreenCapability` or manual screen-event maps.
- Route screen settings, permission queries, window listing, capture, staging, and discard IPC actions directly to `ScreenCapability` instead of thin pass-through methods on `Workbench`. Remove duplicated browser-target resolution helpers and verified dead IPC methods.
- Decouple single-frame native `ScreenCaptureKit` capture from the message-submit callback so a future voice screen-annotation overlay can invoke the same capture primitive to freeze a base frame and stage an annotated image through `ScreenCapability`.
- Establish one deterministic visual-context precedence order before turn dispatch: **explicit staged images (manual capture / paste / drop / future voice annotation) > silent auto-screen capture**. When explicit images are present on the turn, silent auto-screen capture is skipped automatically.

### 3. Host Shell Split & Unified Hotkey Arbitration (`S05-12`, `S05-15`)
- Extract `WindowShell` from `HostApp` to own BrowserWindow creation, load/crash recovery, protocol/CSP resource serving, tray icon/menu, and macOS application menu, leaving `HostApp` focused on assembly, coordinator wiring, and graceful startup/shutdown.
- Introduce a single host `HotkeyArbiter` owning all global shortcut registrations and Swift Helper hotkey bindings with deterministic priority:
  1. `desktop_control` emergency stop (`Option+Esc`, automatically falling back to `CommandOrControl+Shift+Escape` if occupied; dynamically registered **only** while `desktopControlActive === true` and unregistered immediately on release; reports the active accelerator string to the Island stop banner).
  2. Layered transient `Escape` stack (voice `starting | listening | transcribing | error`, with an extensible layer slot for a future voice annotation overlay so top-most layer consumes `Escape` first).
  3. Global voice hotkey (helper-based Right/Left Option or Fn, or global accelerator).
  4. Companion drawer summon hotkey (`Alt+Space` default).
- Wire real `desktopControlActive` and active stop-banner metadata (`taskId`, `targetApp`, `actionSummary`, `stopShortcutLabel`) from `DesktopCapability` / `ForegroundDesktopMutex` into `DualWindowController`, `HotkeyArbiter`, and the companion snapshot.

### 4. Swift Helper Native Capabilities, Pure-Memory Transport & Coordinate Math
- Extend the shared signed Swift Helper (protocol v1, backward-compatible) with `ScreenCaptureKit` (guarded by `@available(macOS 14.0, *)`) and `ApplicationServices` (`AXUIElement`) + `CoreGraphics` (`CGEvent` / `.defaultTap`), advertising `screen_capture` and `desktop_control` in `ready.capabilities` when available.
- **Pure-memory image transport**: helper `capture_screen` encodes single frames (scaled to max long-edge 1920px JPEG/PNG with pixel & logical frame metadata) and returns them over stdio NDJSON with no temporary files written to disk; raise `MacosHelperSupervisor` response line cap to `8 MiB` while keeping strict Zod validation on all inbound frames.
- **Window & AX observation**: track the last non-WALLA frontmost application via `NSWorkspace` activation notifications (zero permission); when Accessibility is granted, enable Chromium/Electron accessibility (`AXManualAccessibility` / `AXEnhancedUserInterface`), enforce `AXUIElementSetMessagingTimeout` on every AX call, and return a pruned interactive element tree with short handles (`e1`, `e2`, ...) and normalized bounds.
- **Coordinate mapping**: encapsulate screenshot-pixel -> logical display point -> multi-display negative-offset & Quartz/AppKit Y-axis transform in a pure host module so models always report coordinates in screenshot pixel space (or AX `elementRef`) and never guess Retina `scaleFactor`.
- **CJK text entry & private event tagging**: tag every WALLA synthetic `CGEvent` via `CGEventSource(.privateState)` with a per-process random 64-bit `eventSourceUserData` signature. For non-ASCII or multi-line text input, snapshot the user's general pasteboard, write transient text, send `Cmd+V`, wait a bounded settle window, and restore the original pasteboard contents.
- **On-demand `.defaultTap` takeover sentinel**: enable a read-only pass-through `.defaultTap` (reusing Accessibility permission, avoiding extra Input Monitoring prompts) **only** while desktop control is active. Any non-WALLA mouse click, key press, or pointer movement exceeding `16pt` immediately flushes queued synthetic actions inside the helper in `<10ms`, disables the tap, and emits `user_takeover` to the host.
- **OS-level protections & fallback**: macOS `<14` or helper capture unavailability falls back cleanly to Electron `desktopCapturer` (`setOpacity(0)` avoidance). No custom 4-layer password-field scanner or custom blocked-app list UI is built in Wave 4; privacy relies on Settings toggles, pure-memory ephemeral capture, and macOS native `SecurityAgent` / `kCGWindowSharingNone` protections.

### 5. Silent Auto-Context Pipeline
- Triggered only from global surfaces (Dynamic Island text drawer or global voice hotkey), never from the main Workbench window.
- On Island summon or voice press, capture only lightweight frontmost external target metadata (app name, bundle ID, PID, window ID) with zero pixel capture.
- On actual text submit or voice release (when `autoContextEnabled` is true and no explicit/annotation image is staged):
  - Collect `NSWorkspace`/`AXUIElement` text context (app name, window title, selected text when Accessibility is granted), wrapped in `<untrusted_desktop_context>` prompt isolation and injected as transient runtime context without writing to `session.jsonl`.
  - Capture one ephemeral `ScreenCaptureKit` frame (skipping silently without triggering OS permission popups if Screen Recording permission is not granted) and project it in memory only for the live model turn via existing ephemeral image projection (zero disk files, zero base64 in `session.jsonl`).
- Never display a persistent "watching screen" badge on the Dynamic Island.

### 6. `DesktopCapability`, 6 Atomic Tools & `ForegroundDesktopMutex`
- Keep `pi-session-worker` strictly permissionless (`noTools: 'builtin'`); all desktop operations execute in host `DesktopCapability` via `CapabilityHub` (`kind: 'capability'`, capability `'desktop'`), proxied through `DesktopOsPort`.
- Expose desktop tools **only** to the background `Task` role (never to `Home`). Provide 6 high-leverage tools:
  1. `desktop_observe` — read-only AX interactive tree + optional screenshot with dimension metadata;
  2. `desktop_open` — L2.5 app activation or URL / deep-link open;
  3. `desktop_ax_action` — L2.5 semantic action (`press`, `set_value`, `focus`, `select`) by `elementRef`;
  4. `desktop_click` — L3 `CGEvent` click / double-click / right-click from screenshot pixel coordinates;
  5. `desktop_type` — L3 text typing (ASCII or clipboard-preserved CJK paste) or key combo;
  6. `desktop_scroll` — L3 wheel scroll at coordinates.
- Update task system instructions to enforce automatic routing priority: `web_fetch` > connected Chrome Extension `browser_*` > L2.5 (`desktop_open` / `desktop_ax_action`) > L3 (`desktop_click` / `desktop_type` / `desktop_scroll`), and require setting `requiresApproval: true` with a concise `riskReason` before high-risk irreversible external side effects (sending messages/emails, payments/orders, destructive deletion, OS security edits).
- **Foreground Desktop Mutex**: acquired lazily on the first mutating foreground desktop tool call in a `Task`, held across the active manipulation span, and released immediately upon `Approval`/`Input` wait, pure reasoning idle/completion, abort, or takeover. A second `Task` requesting foreground control waits on the mutex queue (FIFO) without blocking `web_fetch` or Chrome Extension work.
- Any `Run` that executed a mutating desktop tool and is aborted by emergency stop, physical takeover, or error is preserved in event logs and flagged as `needs_review` (reusing the existing outcome-review state without SQLite migration) and never silently retried.

### 7. Unified `Approval` Channel & Island/Workbench UI
- Extend `eventSchema` with an optional strict `approval` payload (`approvalId`, `phase: 'requested' | 'approved' | 'rejected' | 'cancelled'`, `capability`, `actionSummary`, `targetApp`, `targetElement?`, `riskReason`, `decision?`) stored inside existing `agent_events.data` JSON — **SQLite remains strictly at `SCHEMA_VERSION = 8`**.
- Extend `InterventionCoordinator` with `awaitApproval` / `answerApproval` and add a dedicated `respondToTaskApproval` IPC channel registered in `IPC_MANIFEST` with Zod `.strict()` validation.
- **Crash/restart safety invariant**: on startup recovery, pending `Plan` and `Input` items remain persisted and answerable, whereas any pending `Approval` item is unconditionally transitioned to `phase: 'cancelled'` so stale high-risk actions never resume after a restart.
- When `Approval` is rejected by the user, return a structured `rejected` tool result to the model so it can adapt or report to the user without force-terminating the `Task`.
- Render `Approval` in both the Dynamic Island FIFO `IslandApprovalCard` (Priority 4) and Workbench `InterventionPanel`, displaying target app, action summary, optional target element, risk reason, and two actions:「批准本次」and「拒绝」(never offering permanent auto-approve).
- Replace the placeholder `desktop_control` slot on the Dynamic Island with a high-contrast Priority-1 stop banner (overrides stealth mode, non-focus-stealing, displays active app name and live stop shortcut label, `<10ms` click abort).

### 8. Settings Upgrade (`S09-9`) & Configuration Persistence
- Upgrade standalone `data/screen-settings.json` (`0o600` atomic write) to `version: 2` while seamlessly reading `version: 1` files: `{ version: 2, autoContextEnabled: true, desktopControlEnabled: true, ephemeral: boolean }` (auto-screen capture is always ephemeral in memory; `ephemeral` governs manual captures/attachments).
- Upgrade the Settings section to「看屏与桌面操控」with 4 clean blocks (zero nested cards, WCAG AA dark/light tokens, zero horizontal overflow at `960×640`):
  1. 自动看屏总开关（说明默认纯内存阅后即焚、仅灵动岛与全局语音触发）；
  2. 手动看屏与贴图保留策略（原有 `ephemeral` 开关）；
  3. 桌面操控总开关；
  4. 屏幕录制与辅助功能双权限实时状态、一键前往系统设置、刷新按钮与 macOS 15 月度系统录屏确认说明。
- Fix `S09-9`: add request sequence/unmount guards to Settings refresh and disable refresh while saving so stale probes never overwrite newer saves.

### 9. Security, Packaging & Guardrail Invariants
- Keep `src/electron/csp.mjs` untouched (`connect-src 'none'`, nonce-strict), SQLite at v8, `data/pi/*` and `usage_records` untouched, `electron-builder.yml` `identity: null`, and Pi SDK 5-file import boundary respected (desktop tool definitions avoid direct Pi SDK imports following the `web_fetch` toolkit pattern).
- Update `build-macos-helper` to link `ScreenCaptureKit` and `ApplicationServices`, update `doctor` with sanitized screen/desktop permission and helper capability diagnostics, and update `package-smoke` to verify `screen_capture` and `desktop_control` capabilities on the packaged helper.

## Testing Decisions

Tests must verify external behavior, security boundaries, and user-visible invariants rather than internal private method details, using four confirmed highest-level seams:

1. **Core & Capability Seam (`Workbench` + `CapabilityHub` + `InterventionCoordinator` + fake `PiSession` / `fauxProvider` + injected `DesktopOsPort`)**
   - Prior art: `test/workspace.test.ts`, `test/pi-session.test.ts`, `test/screen-capability.test.ts`, `test/web-fetch.test.ts`.
   - Verify: Vision-only catalog filtering & backend `supportsImage` guard; `CapabilityHub` owning screen run lifecycle (`consumeForRun` / `restoreOnAbort` / `commit` / screenshot resolution / shutdown); `desktop_*` restricted to `task` role (`home` rejected); 6 tools execution & auto-routing metadata; `ForegroundDesktopMutex` active-span lock/release, FIFO queueing across tasks, non-blocking `web_fetch`/Chrome; unified `Approval` approve/reject/crash-recovery auto-cancel; `needs_review` flagging on aborted desktop mutations; pure coordinate transformation math across scaled images, Retina `2x`, multi-display negative offsets, and Quartz/AppKit Y-axis inversion; clipboard save/paste/restore behavior.
2. **Host Topology & Hotkey Seam (`HostApp` + `WindowShell` + `HotkeyArbiter` + `DualWindowController` with injected OS ports)**
   - Prior art: `test/electron-ipc.test.ts`, `test/voice-coordinator.test.ts`, `test/window-topology.test.ts`, `test/companion-window.test.ts`.
   - Verify: summon records external target window with zero capture -> submit/voice-release triggers single-shot pure-memory capture -> explicit staged image overrides auto-capture -> Workbench submit never auto-captures -> macOS <14 / helper failure falls back to `desktopCapturer` -> ungranted permission degrades silently with zero prompt; `HotkeyArbiter` dynamic `Option+Esc` registration/unregistration, `CommandOrControl+Shift+Escape` fallback on conflict, layered `Escape` precedence with voice state; 3-layer emergency stop (banner click, combo hotkey, `user_takeover` event) clearing queue, releasing mutex, and entering `needs_review`.
3. **Renderer UI Seam (`App` / `CompanionRoot` + `FakeGoalLeadBridge` via Vitest)**
   - Prior art: `test/ui/island-cards.test.tsx`, `test/ui/screen-settings.test.tsx`, `test/ui/workbench.test.tsx`, `test/ui/companion.test.tsx`.
   - Verify: Priority-1 `desktop_control` stop banner (visible over stealth, displays active stop shortcut, invokes stop); unified `Approval` cards in `IslandApprovalCard` and `InterventionPanel` (approve/reject, no permanent exempt option); removed `!supportsImage` UI branches across composers; upgraded `ScreenSettingsSection` toggles, dual permission badges, and `S09-9` sequence/unmount/saving race guards.
4. **Native Helper, Smoke & Packaging Seam (`macos-helper.test.ts`, `ui-smoke.mjs`, `smoke:desktop`, `package-smoke.mjs`, `check-ui-guardrails.mjs`)**
   - Prior art: `test/macos-helper.test.ts`, `scripts/ui-smoke.mjs`, `scripts/voice-e2e.mjs`, `scripts/package-smoke.mjs`.
   - Verify: compiled `walla-helper` `ready -> ping -> shutdown` reporting `screen_capture` and `desktop_control`, plus a dedicated `smoke:desktop` native capability smoke verifying zero-disk capture/AX protocol paths; dual-gated `GOALLEAD_DESKTOP_SMOKE_MOCK=1` (requiring `GOALLEAD_USER_DATA_DIR`) in `ui-smoke.mjs` capturing dual-theme screenshots of `companion-desktop-control`, `companion-approval`, and `settings-screen` with viewport/zero-overflow/zero-error assertions; `package:dir && package:smoke` passing with updated helper capabilities.

## Out of Scope

- Voice-initiated screen annotation / drawing canvas UI (Wave 4 only reserves the decoupled capture primitive, visual-context precedence pipeline, and layered `Escape` arbiter seam; canvas UI is a separate future feature).
- Custom 4-layer sensitive-window / password-field scanners, Chrome Extension password DOM probing, and custom blocked-app list Settings UI (dropped from Wave 4 per product decision).
- Complex host-side AX keyword/blindspot approval classifiers (Wave 4 uses model-declared `requiresApproval` over the unified `Approval` channel).
- Wave 5 local file sandbox (`Folder Grant`, Trash delete, controlled `Command`, dynamic `Skill` / `MCP` pool).
- Wave 6 unlimited concurrent task scheduler, `(browserId, tabId)` exclusive leases, and SQLite `v8 -> v9` migration.
- Wave 7 physical brand rename (`CodeLead`/`goallead` -> `WALLA`/`walla`), multi-permission onboarding wizard, and universal binary packaging.
- Heavy automated OSWorld-style GUI benchmark harness.

## Further Notes

### Post-Wave-4 Manual Real-Mac 6-Scenario Evaluation Checklist (20-min smoke after merge)
After Wave 4 automated verification passes, run these 6 real-Mac scenarios with 1–2 primary vision models to catch real-world AX/coordinate/timing nuances:
1. **Silent Auto-Context Q&A**: In an IDE or browser, summon Dynamic Island or hold voice hotkey and ask about an on-screen error (verify flicker-free capture, accurate answer, zero disk files).
2. **L2.5 Native App CJK Entry**: Ask WALLA to open Apple Notes and create a note with Chinese title and body (verify `desktop_open` + `desktop_ax_action` + clipboard save/paste/restore leaves user clipboard intact).
3. **Electron / Custom-Drawn App Hybrid Control**: Click a button and type search text in a non-extension desktop app (verify `AXManualAccessibility` wake-up and seamless L3 fallback).
4. **Retina / External Display L3 Click Accuracy**: Click a custom-drawn control via screenshot coordinates (verify zero offset across Retina 2x / multi-display).
5. **Non-Intrusive Auto-Routing**: Ask a public web query (verifies `web_fetch` without moving mouse) and a logged-in Chrome task (verifies background `WALLA` Tab Group without stealing foreground focus).
6. **High-Risk Approval & 3-Layer Kill-Switch**: Trigger an action with external side effect (verifies `Approval` card), and during an active manipulation intentionally move mouse (`>16pt`) or press `Option+Esc` (verifies `<10ms` halt and `needs_review`).
