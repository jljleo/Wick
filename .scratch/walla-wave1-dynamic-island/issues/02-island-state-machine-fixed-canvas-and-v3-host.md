# 02: 灵动岛状态仲裁机、固定透明顶栏窗口、点击穿透与 v3 持久化宿主闭环

**What to build:** 建立纯函数 8 级优先级表面仲裁机与双形态（`notch` / `pill`）多屏几何模型，将伴侣窗升级为锚定物理顶边（`y = display.bounds.y`）、固定透明画布（`enableLargerThanScreen: true`，状态切换零 `setBounds` 抖动）、`'status'` 置顶层、全屏 Space 可见且隐于调度中心的顶部灵动岛窗口；接入 Swift Helper 硬件刘海几何与全局文件拖拽唤醒、多屏光标跟随、透明区点击穿透与高交互态防卡死兜底、主工作台聚焦共存不隐身、托盘「专注/投屏隐身」与热键退出隐身、`window-state.json` v1/v2→v3 迁移；并在 IPC 层先按 Expand–Contract 扩充 4 条 v2 灵动岛通道及权威状态字段，同时临时桥接旧版 v1 方法使现有 UI 测试在渲染层替换前保持全绿。

**Blocked by:** 01: 共用签名 macOS Swift Helper、NDJSON 协议与宿主监管底座

**Status:** done

**Spec & references:** [spec.md](../spec.md) · [ADR-0001](../../../docs/adr/0001-dual-window-companion-topology.md) · [GLOSSARY.md](../../../GLOSSARY.md) · [DESIGN.md](../../../DESIGN.md) · [CODING_STANDARDS.md](../../../CODING_STANDARDS.md)

## Scope & File Ownership

- **Create**:
  - `src/electron/island-machine.ts`（纯函数状态仲裁机与多屏/拖拽唤醒几何模型，零 `electron`/DOM/Node 运行时依赖）
- **Modify**:
  - `src/electron/window-topology.ts`（升级为顶栏固定画布、v2 表面/几何/隐身状态、`window-state.json` v1/v2→v3 兼容迁移与临时旧方法桥接）
  - `src/electron/delivery-observer.ts`（按 `stealth` 与环境常驻态判定交付提示）
  - `src/electron/contract.ts`、`src/electron/ipc-manifest.ts`、`src/electron/ipc-actions.ts`（Expand：扩充 4 条 v2 通道与契约类型，保留旧方法过渡桥接）
  - `src/electron/host-app.ts`、`src/electron/main.ts`（集成 `MacosHelperSupervisor`、固定顶栏 `BrowserWindow`、多屏光标追踪、点击穿透兜底与托盘「专注/投屏隐身」）
  - `test/window-topology.test.ts`、`test/electron-ipc.test.ts`、`test/electron-ipc-channels.test.ts`、`test/companion-window.test.ts`、`test/ui/helpers/fake-bridge.ts`
- **Untouched**:
  - `src/renderer/companion/*`、`src/renderer/settings/*`、`src/renderer/workbench/*`、`src/core/*`、`src/storage/*`、`src/pi/*`、`src/electron/csp.mjs`

## Canonical Contracts

### 1. 纯函数状态仲裁与双形态几何模型（`src/electron/island-machine.ts`）

- 固定画布上限：`export const ISLAND_CANVAS_MAX_SIZE = { width: 720, height: 560 } as const;`
- 核心类型与 8 级优先级仲裁（完整保留 Wave 2/4 槽位）：
  ```ts
  export type IslandDisplayForm = 'notch' | 'pill';
  export type IslandDrawerTab = 'chat' | 'tasks';
  export type IslandSurface =
    | 'desktop_control' // Priority 1 (Wave 4 slot; overrides stealth)
    | 'voice_listening' // Priority 2a (Wave 2 slot)
    | 'drop_zone'       // Priority 2b (Wave 1 Finder drag wake)
    | 'input'           // Priority 3 (Wave 1 unified drawer / in-island QuickLook)
    | 'approval'        // Priority 4 (Wave 1 single-card FIFO Plan/Input/needs_review + future Approval)
    | 'delivery'        // Priority 5 (Wave 1 short completion / unread delivery)
    | 'live_tasks'      // Priority 6 (Wave 1 symmetric notch wings for active Tasks)
    | 'hover_peek'      // Priority 7 (Wave 1 debounced quick console)
    | 'idle'            // Priority 8 (Wave 1 notch-merged / slim pill)
    | 'stealth';        // Priority 9 (presentation/screen-share hide)

  export interface IslandDisplayGeometry {
    form: IslandDisplayForm;
    displayId: number;
    notchWidth: number;
    notchHeight: number;
    safeAreaTop: number;
    canvasWidth: number;
    canvasHeight: number;
  }

  export interface IslandSurfaceInputs {
    stealth: boolean;
    desktopControlActive: boolean;
    voiceListeningActive: boolean;
    dragInWakeZone: boolean;
    drawerOpen: boolean;
    hasPendingIntervention: boolean;
    hasUnreadDelivery: boolean;
    hasActiveTasks: boolean;
    hovering: boolean;
  }

  export function resolveIslandSurface(input: IslandSurfaceInputs): { surface: IslandSurface; priority: number };
  export function isInteractiveIslandSurface(surface: IslandSurface): boolean; // true for desktop_control | drop_zone | input | approval | delivery
  export function computeFixedCanvasBounds(displayBounds: Rect): Rect;
  export function resolveDisplayGeometry(
    electronDisplay: { id: number; bounds: Rect; workArea: Rect },
    helperDisplay?: HelperDisplayMetrics | null,
  ): IslandDisplayGeometry;
  export function computeDragWakeZones(
    displays: Array<{ id: number; bounds: Rect }>,
    helperDisplays: HelperDisplayMetrics[],
  ): HelperDragZone[];
  ```
- 固定画布几何计算：`width = Math.min(displayBounds.width, 720)`、`height = Math.min(displayBounds.height, 560)`、`x = Math.round(displayBounds.x + (displayBounds.width - width) / 2)`、`y = displayBounds.y`。
- 双形态判定：`helperDisplay?.hasNotch && helperDisplay.notchRect` → `form: 'notch'`、`notchWidth = Math.round(notchRect.width)`、`notchHeight = Math.round(notchRect.height)`、`safeAreaTop = Math.round(helperDisplay.safeAreaTop)`；否则（包含 `degraded` / `unsupported` / 外接无刘海屏）→ `form: 'pill'`、`notchWidth = 0`、`notchHeight = 0`、`safeAreaTop = 0`。

### 2. IPC 契约扩充（Expand 阶段，命名严禁含 `cdp` / `debugger` / `close` / `remove`）

- 在 `IPC_MANIFEST` 新增 4 个 invoke 方法（过渡期总计 **63** 个，Ticket `06` 收缩为 57 个）：
  - `setCompanionStealth`: `{ channel: 'window:companion-stealth', packArgs: 'single' }`，入参 `z.object({ stealth: z.boolean() }).strict()`
  - `setCompanionMousePassthrough`: `{ channel: 'window:companion-mouse-passthrough', packArgs: 'single' }`，入参 `z.object({ ignore: z.boolean() }).strict()`
  - `setCompanionHover`: `{ channel: 'window:companion-hover', packArgs: 'single' }`，入参 `z.object({ hovering: z.boolean() }).strict()`
  - `setCompanionSurface`: `{ channel: 'window:companion-surface', packArgs: 'single' }`，入参 `setCompanionSurfaceInputSchema`（按 `action` 判别联合，全 `.strict()`）：
    - `{ action: 'collapse'; clearUnreadTaskIds?: uuid[] }`
    - `{ action: 'open_drawer'; tab?: 'chat' | 'tasks'; taskId?: uuid | null; focus?: boolean; clearUnreadTaskIds?: uuid[] }`
    - `{ action: 'open_preview'; taskId: uuid; focus?: boolean; clearUnreadTaskIds?: uuid[] }`
    - `{ action: 'dismiss_delivery'; clearUnreadTaskIds?: uuid[] }`
- `CompanionWindowState` 扩展下发权威字段：
  - `surface: IslandSurface`、`drawerOpen: boolean`、`drawerTab: IslandDrawerTab`、`stealth: boolean`、`displayGeometry: IslandDisplayGeometry`、`helperStatus: HelperStatus`；
  - 过渡期继续保留由 v2 状态派生的 `mode: CompanionMode` 与 `visible: boolean`（`!stealth`），以及旧版 6 个通道的兼容桥接实现（均不得在状态切换时调用 `setBounds`），待 Ticket `06` 统一移除。

### 3. `data/window-state.json` v3 持久化与兼容性迁移

- `persistedStateSchema` 接受 `version: 1`（可选）、`version: 2`（`.strict()`）与 `version: 3`（`.strict()`）。
- 读取 v1/v2 时迁移：保留 `hotkey`、`theme`、`reduceMotion`、`homeTaskId`、`mainBounds`、`todoPanelOpen`、`suggestionDismissed`；丢弃已废弃的 `x`/`y`；将 `visible: false` 映射为 `stealth: true`、`visible: true`（及 v1 默认）映射为 `stealth: false`。
- 写入时原子落盘（临时文件 + rename，`0o600`）为 `version: 3`：仅含 `{ version: 3, hotkey, stealth, theme, reduceMotion, homeTaskId, mainBounds?, todoPanelOpen?, suggestionDismissed? }`。

### 4. `HostOs` / `HostApp` 与窗口生命周期

- `HostWindow` 扩展 `setIgnoreMouseEvents(ignore: boolean, options?: { forward?: boolean }): void` 与 `setHiddenInMissionControl?(hidden: boolean): void`。
- `HostOs.display` 的显示描述符补齐 `id: number`、`bounds: Rect` 并新增 `getAllDisplays(): Array<{ id: number; bounds: Rect; workArea: Rect }>`；`HostOs` 增加窄端口 `spawnNativeHelper?` 与 `app.resourcesPath?`（仅 `src/electron/main.ts` 接入真实 Node/Electron 原语，`host-app.ts` 保持零 `electron` 运行时导入）。
- 伴侣窗创建选项：`frame: false`、`transparent: true`、`hasShadow: false`、`backgroundColor: '#00000000'`、`enableLargerThanScreen: true`、`hiddenInMissionControl: true`、`alwaysOnTop: true`、`maximizable: false`、`fullscreenable: false`、`resizable: false`、`skipTaskbar: true`、`show: false`、macOS 下 `type: 'panel'`；设 `setAlwaysOnTop(true, 'status')` 与 `setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true })`。
- 托盘菜单更新为：「唤出灵动岛」「打开工作台」「专注/投屏隐身 / 退出专注/投屏隐身」「偏好设置」「退出 WALLA」。

## Acceptance Criteria

- [x] `resolveIslandSurface` 严格满足 8 级优先级与隐身语义（`desktop_control` 优先级 1 可压过 `stealth`；`voice_listening` / `drop_zone` > `input` > `approval` > `delivery` > `live_tasks` > `hover_peek` > `idle`），由纯函数单测全覆盖。
- [x] 伴侣窗在初始化后保持固定透明画布尺寸（`width = min(display.bounds.width, 720)`, `height = min(display.bounds.height, 560)`）并锚定物理顶边 `bounds.y === display.bounds.y`（不被 `workArea.y` 夹紧）；全部活态切换期间对 OS 窗口 `setBounds` 调用次数严格为 **0**，仅初始化、跨屏迁移及 `display-metrics-changed`/`display-added`/`display-removed` 时重定位。
- [x] 多屏跟随：存在 `>= 2` 块屏幕时节流检测光标跨屏并更新 `displayGeometry`（内建刘海屏 `'notch'` ↔ 外接无刘海屏 `'pill'`）；单屏环境零轮询定时器开销；`drawerOpen`、`draftDirty` 或 `dragInWakeZone` 为真时锁定当前屏幕不跳屏。
- [x] 点击穿透防卡死：非交互态（`idle` / `live_tasks` / `hover_peek`）默认启用 `setIgnoreMouseEvents(true, { forward: true })`；进入 `drop_zone`（收到 Helper `drag_state { hasFiles: true, inWakeZone: true }`）、`input`、`approval`、`delivery` 或 `desktop_control` 时宿主强制 `setIgnoreMouseEvents(false)`（忽略渲染层穿透请求）；收起、拖离或进入 `stealth` 时兜底恢复 `setIgnoreMouseEvents(true, { forward: true })`。
- [x] 主工作台聚焦共存：聚焦主工作台时**不隐藏**灵动岛窗口；若抽屉已展开且无活跃 `handoffId`，自动收拢为顶部常驻态（`live_tasks` 或 `idle`）。
- [x] 隐身与唤醒：`setCompanionStealth({ stealth: true })` 隐藏伴侣窗、持久化至 v3 并更新托盘文案；触发全局热键（`Alt+Space`）或托盘「唤出灵动岛」时自动退出 `stealth = false` 并聚焦打开 `'chat'` 抽屉；切换显隐不破坏既有 `pending` / 后台 `Task` 进度。
- [x] `window-state.json` v1/v2→v3 迁移完整保留 `hotkey`/`theme`/`reduceMotion`/`homeTaskId`/`mainBounds`/`todoPanelOpen`/`suggestionDismissed`，将 `visible: false` 正确迁为 `stealth: true`，丢弃 `x`/`y`，坏文件/多余键回退默认值，写入权限为 `0o600`；`data/pi/` 与 `usage_records` 零改动。
- [x] 4 个新增 IPC 通道经 `IPC_MANIFEST` + Zod `.strict()` 校验（非法入参/多余字段/错误 UUID 均返回 `INVALID_INPUT`，未授权发送方返回 `GOALLEAD_403`），且通道名与方法名零禁用词（`cdp`、`debugger`、`close`、`remove`）。
- [x] `HostApp.shutdown()` 幂等清理 Helper 监管器、光标追踪定时器及 `display-added` / `display-removed` / `display-metrics-changed` 监听。
- [x] 真实 Electron 测试（`test/companion-window.test.ts`）实测伴侣窗 `bounds.y === display.bounds.y`、跨态零尺寸变更、主窗聚焦常驻共存与 v3 持久化权限 `0o600`。
- [x] Verification commands pass: `npm run check && npm run build && npm test`.

## Verification Snapshot

- `npm run check`、`npm run build`：通过。
- `npm test`：Vitest 191/191，Node 291/291。
- `node --test --test-concurrency=1 test/window-topology.test.ts test/electron-ipc.test.ts`：26/26。
- 独立审阅提出的 8 项正确性问题已修复并补回归断言；`git diff --check HEAD` 通过。
- 仍待真机确认：Finder 实际拖放、物理双屏切换、菜单栏/刘海区域的实际点击穿透。
