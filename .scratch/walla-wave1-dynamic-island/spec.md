# WALLA Wave 1 — Shared Swift Helper 与顶部灵动岛窗口闭环

Status: ready-for-agent
Related ADRs: ADR-0001 Dual-Window Topology: Ambient Dynamic Island Companion + On-Demand Main Workbench
Domain vocabulary: GLOSSARY.md

## Problem Statement

当前生产代码仍运行 v1 双窗拓扑（桌面右下角 `124×124` 自由拖拽无框小方盒 + 居中弹出投喂口与浮窗纸条），在迈向 v2 顶部灵动岛形态时存在四处结构性缺口：

1. **旧版浮窗形态侵占工作区且无法与主工作台自然共存**：v1 伴侣窗使用 `floating` 置顶层并被系统夹紧在 `workArea` 内，容易遮挡主工作台右下角操作或第三方软件正文，被迫采用「主工作台聚焦时隐藏小方盒」的规避策略，也无法融入 MacBook 物理刘海实现零打扰常驻。
2. **纯 Electron 无法获得精确硬件刘海几何与透明穿透下的全局文件拖拽唤醒**：Electron `Display` 不提供 `NSScreen.safeAreaInsets`、`auxiliaryTopLeftArea` 与 `auxiliaryTopRightArea`，一旦用户开启「自动隐藏菜单栏」或在刘海内建屏与无刘海外接屏间切换，纯 JS 启发式测算就会失真；此外 macOS 不支持 `setShape`，开启 `setIgnoreMouseEvents(true, { forward: true })` 实现点击穿透后，AppKit 会跳过该窗口的 `NSDraggingDestination` 命中测试，导致用户从访达拖文件靠近刘海时无法自动弹出投喂舱。
3. **跨形态 `setBounds` 缩放抖动且缺少多状态优先级仲裁**：v1 在 `buddy`、`command`、`bubble`、`preview` 间反复改变操作系统窗口尺寸，易引发合成裁剪与动画抖动；同时缺少对 7 种活态与静息/隐身态的统一 8 级优先级仲裁，也未给 Wave 2 语音聆听与 Wave 4 桌面操控急停条预留稳定的表面与协议插槽。
4. **旧版自由拖拽与浮窗交互已成历史包袱**：自由坐标移动、位置重置、浮窗右键菜单与旧版 `window-state.json` 坐标字段均不再适用于顶部灵动岛，若不随本波次一并替换并清理死代码，将造成双形态并行维护与契约漂移。

## Solution

以 **Wave 1** 跑通「共用签名轻量 macOS Swift Helper + 固定透明 GPU 变形顶部灵动岛窗口」的完整闭环，全面替换 v1 浮窗小方盒，同时保持现有 `Workbench`、`Store`（SQLite v8）、`PiHost`、`BrowserCapability`、`ScreenCapability` 与主工作台完整可用：

1. **共用轻量签名 macOS Swift Helper**：随应用编译并以同证书签名打包进 `extraResources` 的常驻原生 Helper，经标准输入输出 NDJSON 协议（带版本握手、能力声明与请求关联 ID）向宿主提供精确 `NSScreen` 硬件刘海几何与全局 `leftMouseDragged` / `leftMouseUp` 文件拖拽唤醒信号；主进程通过独立监管层执行 Zod `.strict()` 校验、有界退避重启及无 Helper/非 macOS 自动降级（退回顶部居中细胶囊）。
2. **固定透明 GPU 变形画布与全屏/多屏贴合**：伴侣窗采用 `frame: false` + `transparent: true` + `hasShadow: false` + `enableLargerThanScreen: true` + `hiddenInMissionControl: true` + `'status'` 置顶层 + 全屏 Space 可见，创建后保持覆盖最大展开区的固定透明画布，锚定在活跃显示器物理顶部 `y = display.bounds.y`；形态切换完全由渲染层 GPU 弹簧过渡完成，不再在状态切换中调用 `setBounds`，并配合命中区动态切换 `setIgnoreMouseEvents(true, { forward: true })` / `false`。
3. **双形态物理适配、7 种活态与 8 级优先级仲裁**：建立纯函数状态仲裁机制，自动根据所在屏幕硬件能力呈现 MacBook 刘海屏融合形态（`notch`，严守硬件刘海黑区不排字/不放按钮）或无刘海/外接屏顶边细胶囊（`pill`），跟随光标活跃显示器迁移；完整落地静息、悬停轻控台、刘海两翼后台任务实况、刘海贴合 `[对话 | 任务 N]` 统一交互抽屉、单卡 FIFO 待办、短结果交付、顶部拖拽投喂舱，并显式预留 Wave 2 语音聆听与 Wave 4 桌面操控急停条的表面槽位。
4. **主工作台共存、托盘投屏隐身与 v1 死代码收口**：主工作台聚焦时顶部灵动岛保持可见（已展开且无进行中交接的抽屉自动收敛回顶部常驻态，绝不遮挡主工作台顶栏）；托盘菜单与「快捷键与伴侣」设置提供一键「专注/投屏隐身」；升级 `window-state.json` 至 v3 并兼容旧版 v1/v2 配置；同步清理 v1 浮窗小方盒坐标拖拽、窗口缩放、位置重置与浮窗右键菜单等死代码（保留 `WallaBuddySvg` 供主工作台空态使用）。

## User Stories

1. As a MacBook notch display user, I want WALLA's Dynamic Island to blend seamlessly into the physical hardware notch when idle without covering menu bar items, so that WALLA stays effortlessly reachable with zero visual clutter.
2. As a non-notch Mac or external monitor user, I want WALLA's Dynamic Island to render as an ultra-slim top-center obsidian capsule, so that I get the same ambient top-edge entry without a hardware notch.
3. As a user with macOS "Automatically hide and show the menu bar" enabled, I want WALLA to read real hardware notch geometry from `NSScreen` rather than guessing from `workArea`, so that the Dynamic Island still hugs the physical notch accurately.
4. As a multi-monitor user, I want the Dynamic Island to follow my active cursor display and automatically switch between notch-merged form on the built-in display and slim capsule form on an external display, so that WALLA is always right above where I am working.
5. As a user working in macOS native full-screen apps and switching Spaces, I want the Dynamic Island to remain available at the top edge without jumping into Mission Control window tiling or activating the Main Workbench behind me, so that my flow is never disrupted.
6. As a user clicking macOS menu bar menus, Control Center, or Tray icons near the top of the screen, I want transparent regions around the Dynamic Island to pass mouse clicks straight through to the OS, so that system controls remain 100% responsive.
7. As a user hovering over the notch or slim capsule, I want a subtle debounced hover-peek surface to reveal quick access to text input, task overview, and opening the Main Workbench without stealing keyboard focus, so that casual brush-bys do not hijack my typing.
8. As a user with an active background `Task`, I want the Dynamic Island to expand symmetrically into left and right notch wings (keeping the physical notch center completely clear) showing live status pulse, task title, and progress, so that I can monitor progress at a glance.
9. As a user clicking the live wings, I want the notch-fitted `[对话 | 任务 N]` drawer to open directly on the `任务` tab showing active tasks with pause/cancel controls, follow-up entry, and jump-to-workbench links, so that I can supervise ongoing work without leaving my current app.
10. As a user pressing the global hotkey (default `Alt+Space`), I want the notch-fitted `[对话 | 任务 N]` drawer to open focused on the `对话` input without OS window resize jitter, so that I can immediately ask WALLA a question or start work.
11. As a user inside the `[对话 | 任务 N]` drawer, I want the `对话` tab to connect cleanly to my `Home` conversation (while also supporting targeted follow-up on a specific `Task` or starting a standalone `Task` before Wave 3 auto-splitting lands), so that short Q&A and task dispatch both work smoothly in Wave 1.
12. As a user composing in the Dynamic Island drawer, I want a unified 3-part bottom bar (`[Mic] + [+ Context | Adaptive Input | Model Picker | Speaker Slot | ↑ Send] + [⤢ Expand Workbench]`), so that the layout matches the frozen v2 design and stays ready for Wave 2 voice without future UI churn.
13. As a user clicking the Microphone or Speaker controls in Wave 1 before Wave 2 voice lands, I want clear, non-disruptive feedback explaining that voice is scheduled for the next wave rather than a broken or dead button, so that expectations stay honest.
14. As a user attaching visual or web `Context` in the Dynamic Island drawer, I want Phase 2A on-demand screen capture (cursor display or window picker), clipboard image paste, dragged image files, browser tab selection, and the in-place `ComposerModelPicker` (with thinking level and non-visual model guard) to work identically to the Main Workbench without clipping or losing drafts, so that all existing capabilities survive the transition intact.
15. As a user dragging files from Finder toward the top notch or capsule while the Dynamic Island is idle and click-through, I want the Swift Helper's global drag monitor to wake the drop zone and accept the drop smoothly, so that drag-and-drop feeding works without pressing a hotkey first.
16. As a user dropping image files into the Dynamic Island drop zone, I want them staged immediately into the drawer's image `Context` ready to send, and if I drop non-image local files before Wave 5 local-file `Context` lands, I want a clear notice rather than silent failure, so that I always know what happened to my dropped files.
17. As a user whose running `Task` requires `Intervention` (`Plan`, `Input`, `needs_review`, or future `Approval`), I want the Dynamic Island to present a single-card FIFO interactive card without stealing keyboard focus or stacking multiple popups, so that I can review and respond one item at a time.
18. As a user whose background `Task` completes while the Main Workbench is hidden, I want a concise short-delivery card with summary, optional screenshot thumbnail, in-island preview, follow-up, and jump-to-workbench actions, so that I get lightweight feedback without opening the full window.
19. As a user clicking preview on a delivery card or task artifact from the Dynamic Island, I want `QuickLookView` to render cleanly inside the fixed transparent canvas without OS window resizing flicker and with full `Esc` / dirty-draft protection, so that inspecting outputs feels fast and safe.
20. As a user typing a draft, staging images, or filling an `Intervention` form inside the Dynamic Island, I want `blur` to preserve my work, nested Radix popovers/dialogs to consume the first `Esc`, and a dirty text draft to require double-`Esc` (respecting IME composition) before collapsing, so that I never lose unsent input accidentally.
21. As a user clicking `⤢` to expand into the Main Workbench with an unsent draft, staged images, or selected browser tab, I want atomic handoff with acknowledgment (`handoff-ack`) so that the Dynamic Island only clears its draft after the Main Workbench confirms receipt.
22. As a user focusing or working inside the Main Workbench, I want the Dynamic Island to remain visible as a quiet top-edge bar (automatically collapsing any unhanded-off expanded drawer) without overlapping the Main Workbench topbar, so that both windows coexist harmoniously.
23. As a user presenting or sharing my screen, I want a one-click "专注/投屏隐身" stealth toggle in the Tray menu and Settings that hides the Dynamic Island completely until I turn it back on (or explicitly summon WALLA via hotkey), so that notifications and capsules never leak during demos.
24. As a user taking an on-demand screen capture via Phase 2A, I want WALLA to keep hiding both the Dynamic Island and Main Workbench via `setOpacity(0)` without disturbing window Z-order or focus, so that captures never include WALLA's own UI.
25. As a user with `reduceMotion` enabled in WALLA or macOS Reduce Motion enabled at the OS level, I want Dynamic Island morph transitions and status pulses to degrade cleanly without distracting motion, so that accessibility preferences are respected.
26. As a user upgrading from v1 WALLA, I want my existing `window-state.json` preferences (`hotkey`, `theme`, `reduceMotion`, `homeTaskId`, `mainBounds`, `todoPanelOpen`, `suggestionDismissed`, and hidden visibility mapped to `stealth`), `data/pi/` model credentials, and `usage_records` preserved untouched, so that upgrading to Wave 1 requires zero reconfiguration.
27. As a user on a machine where the Swift Helper binary is unavailable, crashes, or runs on a non-macOS platform, I want WALLA to recover with bounded restarts or gracefully fall back to `pill` mode using Electron display metrics without crashing startup or blocking text/browser/screen workflows, so that the app remains resilient.
28. As a user managing companion preferences in Settings → «快捷键与伴侣», I want up-to-date Dynamic Island controls (hotkey selection with conflict guidance, stealth toggle, summon test action) with obsolete floating-buddy position/drag controls cleanly removed, so that Settings accurately matches the live product.

## Implementation Decisions

### 1. 共用轻量签名 macOS Swift Helper 与可扩展 NDJSON 协议

- **定位与打包边界**：新增一个极轻量的 macOS 原生 Swift 可执行程序（单一常驻进程，不引入第三方 Swift 包依赖），作为 Wave 1–4 共用原生底座；本波次仅实现 `display_geometry` 与 `drag_monitor` 两项能力，并为后续波次预留 `screen_capture`、`desktop_control` 与 `native_speech` 能力声明位。
- **构建与签名**：开发与构建流程在 macOS 上通过系统 `swiftc` 编译为原生二进制，打包配置经 `extraResources` 随 `.app` 分发并沿用既有 macOS 签名身份（与主应用同 Team ID 签名，满足后续 TCC 权限稳定要求）；非 macOS 平台跳过 Swift 编译步骤，主进程自动走纯 Electron 降级路径。
- **进程隔离与信任边界**：
  - 严守 Electron 运行时隔离护栏：仅 `main` 进程入口负责向 `HostOs` 提供原生子进程启动与资源路径解析，Swift Helper 监管器本身保持纯 TypeScript、不直接运行时导入 `electron`。
  - 协议承载采用 `stdin`（Host → Helper 请求）/ `stdout`（Helper → Host 响应与推送事件）的逐行 NDJSON，`stderr` 仅输出诊断日志，绝不污染 `stdout`。
  - Host 对每一行来自 Helper 的 JSON 做行长度上限保护与 Zod `.strict()` 校验，非法帧记录结构化警告并丢弃，绝不导致主进程崩溃。
- **坐标系与硬件刘海换算契约**：
  - Helper 读取每个 `NSScreen` 的 `CGDirectDisplayID`（`NSScreenNumber`）、`frame`、`safeAreaInsets.top`、`auxiliaryTopLeftArea` 与 `auxiliaryTopRightArea`。
  - 统一在 Helper 出口将 AppKit 左下角坐标系转换为主屏左上角原点全局 DIP 坐标（`electronY = primaryScreenFrame.height - cocoaRect.maxY`），确保多屏垂直/负坐标排布下与 Electron `Display.bounds` 及 `Display.id` 精确对齐。
  - 当且仅当 `safeAreaInsets.top > 0` 且 `auxiliaryTopLeftArea`、`auxiliaryTopRightArea` 均有效且 `auxiliaryTopRightArea.minX > auxiliaryTopLeftArea.maxX` 时，判定 `hasNotch = true` 并给出精确 `notchRect`（`x = auxLeft.maxX`、`y = displayTop`、`width = auxRight.minX - auxLeft.maxX`、`height = safeAreaInsets.top`）。
- **全局文件拖拽监测边界**：
  - Helper 通过 `NSEvent.addGlobalMonitorForEvents(matching: [.leftMouseDragged, .leftMouseUp])` 配合 `NSPasteboard(name: .drag)` 检查是否包含文件 URL，并结合 Host 下发的各屏幕顶部唤醒带矩形（`set_drag_zones`），仅在拖拽状态或进出唤醒带发生变化时推送节流后的 `drag_state` 事件，避免高频刷屏。
  - 监听到 `leftMouseUp` 或拖拽离开唤醒带时及时推送退出事件，确保 Host 恢复点击穿透。
- **崩溃恢复与优雅降级**：
  - 监管器实现有界指数退避重启（上限次数耗尽后进入降级态并记日志，不再死循环拉起）；`HostApp.shutdown()` 先发 `shutdown` 指令等待有界退出窗口，超时后再强杀子进程并注销全部监听，保证关闭幂等且不遗留僵尸进程。
  - 降级态下自动退化为基于 Electron `screen.getAllDisplays()` 的 `pill` 形态（热键、点击、悬停、工作台交接与看屏全部正常可用，仅失去精确硬件刘海宽度与穿透态 Finder 拖拽唤醒）。
- **NDJSON 边界契约（精简决策形态）**：

```ts
type HelperCapability =
  | 'display_geometry'
  | 'drag_monitor'
  | 'screen_capture'   // reserved Wave 4
  | 'desktop_control'  // reserved Wave 4
  | 'native_speech';   // reserved Wave 2

type HelperRequest =
  | { v: 1; id: string; cmd: 'ping' }
  | { v: 1; id: string; cmd: 'get_displays' }
  | { v: 1; id: string; cmd: 'set_drag_zones'; zones: Array<{ displayId: number; rect: Rect }> }
  | { v: 1; id: string; cmd: 'shutdown' };

type HelperDisplayMetrics = {
  displayId: number;
  bounds: Rect;
  safeAreaTop: number;
  hasNotch: boolean;
  notchRect: Rect | null;
  auxiliaryTopLeft: Rect | null;
  auxiliaryTopRight: Rect | null;
};

type HelperInboundMessage =
  | { v: 1; kind: 'event'; event: 'ready'; capabilities: HelperCapability[] }
  | { v: 1; kind: 'event'; event: 'displays_changed'; displays: HelperDisplayMetrics[] }
  | {
      v: 1;
      kind: 'event';
      event: 'drag_state';
      active: boolean;
      hasFiles: boolean;
      displayId: number | null;
      cursor: { x: number; y: number };
      inWakeZone: boolean;
    }
  | { v: 1; kind: 'response'; id: string; ok: true; data: unknown }
  | { v: 1; kind: 'response'; id: string; ok: false; error: { code: string; message: string } };
```

### 2. 固定透明 GPU 变形灵动岛窗口、点击穿透与多屏跟随

- **窗口构造与 macOS 生命周期（对标 ADR-0001 v2）**：
  - 伴侣窗创建选项为 `frame: false`、`transparent: true`、`hasShadow: false`、`backgroundColor: '#00000000'`、`enableLargerThanScreen: true`、`hiddenInMissionControl: true`、`alwaysOnTop: true`、`maximizable: false`、`fullscreenable: false`、`resizable: false`、`skipTaskbar: true`、`show: false`，macOS 下保留 `type: 'panel'`。
  - 层级升级为 `setAlwaysOnTop(true, 'status')`（高于系统菜单栏但不压过弹出菜单与系统通知），并保持 `setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true })`。
  - 看屏自身避让继续沿用 `setOpacity(0)`，不破坏 Z-order 与焦点。
- **固定透明画布与零 `setBounds` 抖动**：
  - 画布按最大展开包络一次性定尺并顶部居中贴齐当前活跃显示器物理顶边：`width = min(display.bounds.width, 720)`、`height = min(display.bounds.height, 560)`、`x = Math.round(display.bounds.x + (display.bounds.width - width) / 2)`、`y = display.bounds.y`（锚定 `display.bounds` 而非 `workArea`，彻底破除 macOS 顶栏夹紧）。
  - 任何灵动岛活态切换、抽屉展开、模型选择器/窗口列表弹层、图片预览或 `QuickLookView` 均在固定透明画布内完成 GPU 过渡，**严禁在状态切换中调用 `setBounds`**。
  - 仅在启动初始化、活跃显示器切换或系统 `display-metrics-changed` / `display-added` / `display-removed` 事件触发时重算并移动画布至目标显示器顶部。
- **活跃显示器跟随**：
  - 在热键唤起、拖拽唤醒、显示拓扑变更以及轻量的光标跨屏检测（多屏环境下低频节流，单屏零额外开销，交互抽屉打开或有未保存草稿期间锁定当前屏幕防止输入时跳屏）时，切换活跃显示器并实时向渲染层下发 `displayGeometry`（`form: 'notch' | 'pill'`、`displayId`、`notchWidth`、`notchHeight`、`safeAreaTop`、`canvasWidth`、`canvasHeight`）。
- **点击穿透与拖拽接管闭环**：
  - 宿主通过 `HostWindow.setIgnoreMouseEvents(ignore, options)` 管理穿透；静息态、两翼被动实况与非交互区域保持 `ignore = true, forward = true`，确保系统菜单栏与右侧托盘图标 100% 可点击。
  - 渲染层维护可见岛壳及已挂载 Radix 弹层/对话框的命中区检测，命中区进入时通过 IPC 请求关闭穿透，离开并经短暂防抖确认后请求恢复穿透；凡处于 `drop_zone`、`input`（含抽屉/预览）、`approval`、`delivery` 或 `desktop_control` 的高交互态时，宿主侧强制保持 `ignore = false` 并在收拢/隐身时兜底恢复 `ignore = true, forward = true`，防止穿透状态卡死。
  - 收到 Helper `drag_state` 进入顶部唤醒带且含文件时，宿主立即切入 `drop_zone` 并关闭点击穿透，令 Chromium 原生 DOM `onDragOver` / `onDrop` + `window.goallead.getPathForFile` 完整接管文件投放；拖离或松手未落入时自动退出 `drop_zone` 并恢复穿透。

### 3. 7 种活态、8 级优先级仲裁与双形态适配（源自已验真原型）

- **纯函数表面仲裁状态机**：延续离线原型 `walla-island-prototype` 验真通过的 `WallaIslandMachine` 核心优先级模型，作为宿主与渲染层共享的纯函数状态模型（零 DOM/Electron 依赖）；同时在生产宿主侧补齐「投屏隐身优先隐藏窗口」与「Wave 1 槽位边界」约束。以下为裁剪自已验真原型的决策核心形态：

```ts
// Trimmed from the verified prototype state machine (walla-island-prototype)
// and aligned with ADR-0001 Wave 1 production stealth & slot contracts.
export type IslandDisplayForm = 'notch' | 'pill';

export type IslandSurface =
  | 'desktop_control' // Priority 1 (Wave 4 live producer; Wave 1 slot ready)
  | 'voice_listening' // Priority 2a (Wave 2 live producer; Wave 1 slot ready)
  | 'drop_zone'       // Priority 2b (Wave 1 Finder drag wake)
  | 'input'           // Priority 3 (Wave 1 notch-fitted [对话 | 任务 N] drawer / preview)
  | 'approval'        // Priority 4 (Wave 1 single-card FIFO Plan/Input/needs_review + future Approval)
  | 'delivery'        // Priority 5 (Wave 1 short completion / unread delivery card)
  | 'live_tasks'      // Priority 6 (Wave 1 symmetric notch wings for active Tasks)
  | 'hover_peek'      // Priority 7 (Wave 1 debounced notch/pill quick console)
  | 'idle'            // Priority 8 (Wave 1 notch-merged invisible / slim pill)
  | 'stealth';        // Stealth hide (presentation/screen-share mode; yields only to explicit summon or active desktop_control stop strip)

export interface IslandSurfaceInputs {
  stealth: boolean;
  desktopControlActive: boolean;
  voiceListeningActive: boolean;
  dragInWakeZone: boolean;
  drawerOpen: boolean;          // includes text input drawer & in-island quick preview
  hasPendingIntervention: boolean;
  hasUnreadDelivery: boolean;
  hasActiveTasks: boolean;
  hovering: boolean;
}

export function resolveIslandSurface(input: IslandSurfaceInputs): { surface: IslandSurface; priority: number } {
  if (input.desktopControlActive) return { surface: 'desktop_control', priority: 1 };
  if (input.stealth) return { surface: 'stealth', priority: 9 };
  if (input.voiceListeningActive) return { surface: 'voice_listening', priority: 2 };
  if (input.dragInWakeZone) return { surface: 'drop_zone', priority: 2 };
  if (input.drawerOpen) return { surface: 'input', priority: 3 };
  if (input.hasPendingIntervention) return { surface: 'approval', priority: 4 };
  if (input.hasUnreadDelivery) return { surface: 'delivery', priority: 5 };
  if (input.hasActiveTasks) return { surface: 'live_tasks', priority: 6 };
  if (input.hovering) return { surface: 'hover_peek', priority: 7 };
  return { surface: 'idle', priority: 8 };
}
```

- **物理刘海避让铁律**：
  - `notch` 形态下，`live_tasks` 与 `desktop_control` 采用三列对称两翼网格（`1fr | <notchWidth> | 1fr`），中间列宽度与真实 `notchWidth` 一致并保持完全空白不可点击；向下展开的 `hover_peek`、`input`、`approval`、`delivery`、`drop_zone` 顶部预留不小于 `max(notchHeight, safeAreaTop)` 的安全顶距，顶部圆角采用与刘海相接的反向过渡耳（ears），绝不在摄像头物理遮挡区渲染文字或按钮。
  - `pill` 形态下顶部留白悬浮，呈现圆角胶囊，两翼合并为紧凑左右分布，无物理刘海留白带。
- **视觉令牌与护栏合规**：
  - 灵动岛本体在深色与浅色主题下均维持硬件贴合的黑曜石墨底色（`#070709`、内层面板 `#171719`、极细描边 `rgba(255, 255, 255, 0.11)`）与太阳能琥珀强调色（`#D98416` / `#F4B44B`）、语义绿（`#3CC587`）和 `--danger-solid` / `--danger-soft` / `--danger-border` 语义危险色，确保与物理黑色刘海无缝衔接并在浅色壁纸/浅色工作台上保持清晰轮廓。
  - 所有生产渲染层字体严格遵守冻结五档标尺（`12 / 14 / 16 / 20 / 24px`，将原型中的 `11px` / `13px` 归一为 `12px` / `14px`），圆角遵守冻结规则（不引入 `5/6/7px`、`rounded-md`、`rounded-2xl`），Radix 弹层原语严格经由 UI 原语层导入，所有过渡动画尊重 `reduceMotion` 与系统 `prefers-reduced-motion: reduce`。

### 4. 刘海贴合 `[对话 | 任务 N]` 顶部统一抽屉、三段式底栏与焦点/共存纪律

- **统一抽屉结构**：
  - 抽屉顶部分段切换 `[对话 | 任务 N]`（`N` 为当前未归档活跃/待处理工作 `Task` 数量）。
  - **`对话` 标签页**：面向全局 `Home` 专属对话（复用现有 `homeTaskId` 懒创建机制，Wave 1 不提前实现 Wave 3 Agent 自动拆任务），展示紧凑的最近对话消息与上下文；同时保留「附着追问指定 `Task`」芯片与「新建独立任务」显式目标切换，确保现有全部发送/追问/仅图片发送/网页标签附加工作流 100% 连续可用。
  - **`任务 N` 标签页**：列出未归档工作 `Task` 的实时状态、最新步骤摘要与进度，支持直接暂停/取消、切回 `对话` 追问该任务、岛内快速预览（`QuickLookView`）或跳转主工作台对应任务详情。
  - **三段式底栏**：`[圆形麦克风按钮（Wave 1 槽位：点击展示「语音交互将在 Wave 2 接入」轻提示）] + [+ 附件（Phase 2A 看屏幕/选窗口/选图与网页标签） | 无内框自适应输入框 | 复用 ComposerModelPicker 就地切模型与思考强度 | 语音播报开关占位（Wave 2） | ↑ 发送] + [⤢ 展开工作台]`。
  - **岛内快速预览**：从交付卡或任务列表进入 `QuickLookView` 时，直接在固定透明画布内渲染预览面板（支持看图放大嵌套 Dialog 与草稿保护），不再调整 OS 窗口尺寸。
- **非抢焦、草稿保护与跨窗交接**：
  - `idle`、`hover_peek`、`live_tasks`、`drop_zone`、`approval`、`delivery`、`desktop_control` 均以 `showInactive()` 呈现，永不抢夺前台软件键盘焦点；仅当用户主动按 `Alt+Space`、点击输入区或点击需键盘输入的表单时才聚焦伴侣窗。
  - 空抽屉失焦（`blur`）或单按 `Esc` 立即收拢；存在未发文本、暂存图片、已选网页 `Context`、进行中 `Intervention` 表单或预览脏草稿时，失焦不闪退；内层 Radix 弹层（模型选择器、窗口选择器、网页选择器、大图预览）优先消费 `Esc`，脏草稿沿用 1.8 秒内双按 `Esc` 收拢并严格忽略 IME 组合态 `Enter`/`Esc`。
  - 点击 `⤢` 带草稿/图片/网页交接至主工作台时，完整延续 `handoffId` + `handoff-ack` 原子确认机制，仅在主工作台确认接收后清理岛内草稿与暂存图。
- **主工作台共存与投屏隐身**：
  - 移除 v1「主窗聚焦隐藏小方盒」逻辑：主工作台获得焦点时，若灵动岛处于展开抽屉且无活跃交接，则收拢抽屉为安静的顶部常驻态（`live_tasks` 两翼或 `idle` 刘海/细胶囊），**不隐藏伴侣窗**；同时主工作台默认窗口位置与钳位保持在 `workArea` 内，绝不被顶部灵动岛遮挡顶栏。
  - 托盘菜单与「快捷键与伴侣」设置提供「专注/投屏隐身」开关（切换 `stealth` 并持久化）：开启后立刻 `hide()` 灵动岛窗口；用户按下显式唤出热键（`Alt+Space`）或在托盘/设置关闭隐身时恢复显示（热键唤出自动退出隐身并展开抽屉，防止用户误以为热键失效）。

### 5. 持久化契约升级、IPC 收口与 v1 死代码清理

- **不变基线**：SQLite 保持 `user_version = 8` 不变；`data/pi/` 与 `usage_records` 完整保留；`csp.mjs` 严格 nonce CSP（`connect-src 'none'`、`img-src 'self' data:`）保持不变；`BrowserCapability` 绝不关闭用户浏览器或既有标签；`WallaBuddySvg` 保留并继续服务主工作台空态。
- **`data/window-state.json` 升级至 v3（向后兼容 v1/v2）**：
  - 读取旧版 `version: 1` / `version: 2` 文件时自动迁移：保留 `hotkey`、`theme`、`reduceMotion`、`homeTaskId`、`mainBounds`、`todoPanelOpen`、`suggestionDismissed`，丢弃废弃的自由浮窗坐标 `x`/`y`，并将旧版 `visible: false` 平滑映射为 `stealth: true`（`visible: true` 映射为 `stealth: false`）。
  - 写入时原子落盘为 `version: 3`（`0o600` 权限），仅持久化新契约字段，并同步更新架构文档中的 `window-state.json` 字段字典。
- **声明式 IPC 契约更新（全量经 `IPC_MANIFEST` + Zod `.strict()` 校验）**：
  - **移除 v1 死通道与死方法**：删除 `moveCompanion`、`resetCompanionPosition`、`resizeCompanion`、`showCompanionMenu`、`setCompanionVisible` 及其对应 handler、preload 暴露与 UI 调用，消除所有自由拖拽小方盒死代码。
  - **新增/演进 v2 通道**（命名严守不含 `cdp` / `debugger` / `close` / `remove` 禁用词）：
    - `setCompanionStealth`（切换并持久化专注/投屏隐身）；
    - `setCompanionMousePassthrough`（渲染层同步命中区点击穿透开关，受宿主高优先级状态兜底保护）；
    - `setCompanionHover`（渲染层同步防抖悬停态供宿主仲裁 `hover_peek`）；
    - `setCompanionSurface`（替代旧 `setCompanionMode`，支持 `collapse` / `open_drawer`（含 `tab: 'chat' | 'tasks'`、`taskId`、`focus`）/ `open_preview`（含 `taskId`、`focus`）/ `dismiss_delivery` 与 `clearUnreadTaskIds` 等语义动作，由宿主状态机统一计算最终 `surface`）。
  - `CompanionWindowState` 扩展下发权威 `surface`、`drawerOpen`、`drawerTab`、`stealth`、`displayGeometry`（`form`、`displayId`、`notchWidth`、`notchHeight`、`safeAreaTop`、`canvasWidth`、`canvasHeight`）与 `helperStatus`（`'ready' | 'degraded' | 'unsupported'`），同时保留 `homeTaskId`、`hotkey`、`hotkeyConflict`、`theme`、`reduceMotion`、`unreadTaskIds`、`previewTaskId`、`commandTaskId`、`mainBounds`、`todoPanelOpen`、`suggestionDismissed`、`pendingNavigation`。
- **托盘与设置同步**：
  - 托盘菜单更新为：「唤出灵动岛」「打开工作台」「专注/投屏隐身（勾选态或文案切换）」「偏好设置」「退出 WALLA」。
  - 设置页「快捷键与伴侣」同步更新为顶部灵动岛文案：保留快捷键选择与冲突一键切换备选指引、新增「专注/投屏隐身」开关与「唤出灵动岛」按钮，移除废弃的「在桌面显示 WALLA 小方盒」与「重置小方盒位置」。

## Testing Decisions

测试原则：只验证模块外部可观察行为、边界条件、错误码与跨进程/跨窗不变式，不耦合内部实现细节或私有函数；优先复用仓库既有最高层测试接缝，将新增接缝严格控制在最小数量（仅 macOS Swift Helper 真二进制契约 1 处）：

1. **宿主编排接缝（复用 `HostOs` + `createHostApp` / `DualWindowController`）**
   - **测试范围**：在 `HostOs` 顶层仅扩展最窄原生端口（Swift Helper 子进程/stdio 传输口、`display.getAllDisplays()`、窗口 `setIgnoreMouseEvents` / `setHiddenInMissionControl`），覆盖：
     - Helper NDJSON 握手、消息编解码、超长/畸形帧 Zod `.strict()` 拒绝、崩溃指数退避重启与无 Helper 优雅降级为 `pill`；
     - AppKit → Electron 坐标转换（含多屏负坐标与「自动隐藏菜单栏」）、`notch` vs `pill` 判定与光标跨屏跟随；
     - 全局拖拽进入/离开顶部唤醒带自动关/开点击穿透、交互态兜底防卡死；
     - 8 级优先级仲裁（含 Wave 2 语音 / Wave 4 桌面操控预留槽位与投屏隐身优先级）、主工作台聚焦时灵动岛常驻不隐身并收拢未交接抽屉、托盘「专注/投屏隐身」与热键唤醒退出隐身；
     - `window-state.json` v1/v2 → v3 兼容性迁移（含 `visible: false → stealth: true`、`0o600` 权限、损坏文件回退默认值）以及 `IPC_MANIFEST` / `GoalLeadApi` 精确双射与禁用词护栏。
   - **既有先例**：沿用仓库现有 `electron-ipc`、`window-topology` 与 `electron-ipc-channels` 测试套件的纯 OS 端口注入模式。

2. **原生 Swift Helper 真二进制契约接缝（新增，仅 1 处且限定 `darwin`）**
   - **测试范围**：在 macOS 环境下直接拉起已编译的 Swift Helper 可执行文件，经真实 `stdin`/`stdout` NDJSON 验证 `ready` 握手、`ping`、`get_displays`（校验真实 `NSScreen` 返回字段结构、非负尺寸、刘海几何自洽性）、`set_drag_zones`、畸形输入容错与 `shutdown` 优雅退出；非 macOS 平台自动跳过且不影响接缝 1 的降级测试。

3. **Renderer 交互接缝（复用 `GoalLeadApi` / `FakeGoalLeadBridge` + `useAppStore`）**
   - **测试范围**：完整挂载灵动岛根组件与「快捷键与伴侣」设置页，验证：
     - `notch` 与 `pill` 双形态渲染及 `notch` 居中硬件刘海避让区不含交互内容；
     - 全部 7 种活态（静息、悬停轻控台、两翼任务实况、`[对话 | 任务 N]` 统一抽屉、单卡 FIFO `Intervention`、短结果交付、顶部拖拽投喂舱，以及语音与桌面操控急停条预留槽位）；
     - 抽屉内三段式底栏、`Home` 对话与单任务追问、Phase 2A 看屏/粘贴/拖图与网页标签 `Context` 共存、`ComposerModelPicker`、非视觉模型保护、非图片拖入提示、跨窗 `handoff-ack`、岛内 `QuickLookView`；
     - 命中区指针进出触发点击穿透 IPC、嵌套 Radix 弹层与脏草稿 `Esc`/IME/`blur` 保护、`reduceMotion` 与清理旧小方盒控件后的设置页交互。
   - **既有先例**：沿用仓库现有 `companion`、`settings`、`screen-context` 与 `app-store` 的 React Testing Library + `FakeGoalLeadBridge` 套件。

4. **真实 Electron 与打包烟测接缝（复用 Playwright `_electron`）**
   - **测试范围**：在隔离 profile 的真实 Electron 与 macOS 打包产物中验证：
     - 伴侣窗物理顶边定位 `bounds.y === display.bounds.y`（不被 `workArea.y` 夹紧）、`'status'` 层级、`hiddenInMissionControl`、固定透明画布在各活态切换期间尺寸零变化；
     - 主工作台聚焦时灵动岛保持可见且不遮挡主工作台顶栏；
     - 双主题（深色石墨与温润浅色）覆盖灵动岛静息/两翼/抽屉/待办/交付/预览及全量可用设置页截图，零 console/page error、零横向溢出与视口裁切，并完成实际截图目检；
     - macOS 打包产物 `extraResources` 中存在具备可执行权限的 Swift Helper 二进制并可正常启动握手。
   - **既有先例**：沿用仓库现有真实 Electron 伴侣窗测试、双主题 `smoke:ui` 脚本与 `package:smoke` 脚本。

## Out of Scope

本规格严格限定于 **Wave 1**，以下内容明确不纳入本波次实施：

- **Wave 2 语音引擎与实时录音/播报**：不引入 `sherpa-onnx-node`、`utilityProcess` 语音模型下载/镜像切换、macOS 原生 STT/TTS 执行或 `Alt+Space` 长按对讲机实时录音（Wave 1 仅保留 UI 按钮槽位、诚实提示与状态机表面槽位）。
- **Wave 3 `Home` 自动拆任务与浏览器重审**：不实现 Agent 自动将复合请求拆分为 1~N 个并发 `Task`、近期主题自动续接改派回执、零扩展公开网页只读抓取解耦或 Chrome 扩展独立 `WALLA` 彩色标签组改造。
- **Wave 4 静默自动看屏与 L2.5/L3 桌面操控**：不在 Helper 或宿主中实现发送/停麦触发的 `ScreenCaptureKit` 自动抓屏、`NSWorkspace`/`AXUIElement` 前台上下文感知、`CGEvent` 键鼠操控、前台桌面互斥锁、`.defaultTap` 物理接管监听、操控期动态 `Option+Esc` 急停热键或简化 2 档 `Approval` 生产器（Wave 1 仅搭建共用 Helper 协议框架与灵动岛急停视觉槽位）。
- **Wave 5–7 后续波次**：不实施本地文件沙箱（`Folder Grant` / 废纸篓删除 / 三档受控 `Command` / 本地 `Skill` / 懒加载 `MCP`）、不解除单任务并发锁、不执行 SQLite `v8 → v9` 迁移、不进行 `CodeLead`/`goallead` → `WALLA`/`walla` 物理品牌重命名、不新增多系统权限叠加引导向导，亦不引入定时任务调度（Schedules / Cron）。

## Further Notes

- **前序冻结文档对齐**：本规格综合自 `ADR-0001`、`DESIGN.md` 第 5 节、`GLOSSARY.md`、v2 规划地图技术调研 01/02、交互拓扑决策 08 与已验真双形态原型 09，可作为后续在独立会话中运行 `$to-tickets` 拆解 Wave 1 垂直切片票据的唯一实施规格真源。
- **CI 机械护栏注意事项**：实施阶段必须同步保持 `npm run check`（`tsc --noEmit` + `check:pi-sdk` + `check:ui`）、`npm run build`、`npm test`、`npm run smoke:ui -- --preset all --theme both --size 960x640` 与 `git diff --check` 全绿，严禁通过放宽护栏或删减断言过关。
- **人工真机抽查边界**：自动化测试无法完全替代的硬件级观感项（真实 MacBook 物理刘海精准贴合度、外接显示器插拔迁移手感、系统开启自动隐藏菜单栏与原生全屏 Space 顶边切换、真实 Finder 文件拖近刘海唤醒与系统菜单栏点击穿透）将在 Wave 1 末期验证中显式列为人工真机验收项。
