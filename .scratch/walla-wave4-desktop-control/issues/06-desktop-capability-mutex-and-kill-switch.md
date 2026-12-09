# 06: `DesktopCapability`、6 工具自动路由、前台桌面互斥锁与三层急停闭环

**What to build:**
1. 实现宿主机 `ForegroundDesktopMutex`（按操控活跃段动态持锁与释放，跨 `Task` FIFO 排队，遇到 `Approval`/`Input` 等待、推理空闲、Run 完成或急停时立刻释放锁，且绝不阻塞 `web_fetch` 与后台 Chrome 扩展任务）。
2. 实现宿主 `DesktopCapability`（接入 `CapabilityHub`）与 6 个原子桌面工具（`desktop_observe`、`desktop_open`、`desktop_ax_action`、`desktop_click`、`desktop_type`、`desktop_scroll`），**仅向后台 `Task` 角色暴露**（`Home` 不可调用，`pi-session-worker` 继续保持 `noTools: 'builtin'` 且零直接新增 Pi SDK 导入）；在 `TASK_AGENT_INSTRUCTIONS` 固化 `web_fetch > 已连接 Chrome 扩展 > L2.5 > L3` 自动路由顺序，并要求高危不可逆外部写动作主动声明 `requiresApproval: true` + `riskReason` 走 Ticket 03 统一 `Approval` 通道审批。
3. 打通三层毫秒级急停与物理接管闭环：首次进入桌面操控段即点亮灵动岛 Priority 1 `desktop_control` 急停条（替换 `IslandReservedSlots` 占位组件，穿透隐身，不抢焦点，展示目标应用与实际生效热键）、经 `HotkeyArbiter` 动态注册 `Option+Esc`（冲突自动回退 `CommandOrControl+Shift+Escape`）并开启 Swift Helper `.defaultTap` 物理接管哨兵；任一层触发即 `<10ms` 清空待发注入、释放桌面锁、中止当前 Run 并标记 `needs_review`（绝不静默重试）。

**Blocked by:** 02 (`HostApp` 窗口壳拆分与统一热键仲裁器), 03 (统一 `Approval` 通道、崩溃重启自动取消与双窗审批交互), 04 (Swift Helper 原生看屏与桌面操控协议)

**Status:** done

**Scope & file ownership:**
- **Owned files**:
  - `src/desktop/desktop-mutex.ts`（新增：`ForegroundDesktopMutex`）
  - `src/desktop/desktop-capability.ts`（新增：`DesktopCapability implements CapabilityAdapter`）
  - `src/pi/pi-desktop.ts`（新增：6 个工具定义，仿 `src/pi/pi-web-fetch.ts` 零直接 `@earendil-works/pi-*` 导入）
  - `src/pi/pi-session.ts`（仅对 `role === 'task'` 装配 `desktopToolkit`）
  - `src/storage/workspace-store.ts`（更新 `TASK_AGENT_INSTRUCTIONS` 路由与 `requiresApproval` 指引）
  - `src/core/workbench.ts`（注册 `DesktopCapability`、`#peer()` 仅对 `task` 放行 `'desktop'`、新增 `emergencyStopDesktopControl(reason)`）
  - `src/electron/host-app.ts`（接线 `DesktopCapability`、`ForegroundDesktopMutex` 状态同步到 `DualWindowController.setDesktopControl` 与 `HotkeyArbiter.setDesktopControlActive`，订阅 `DesktopOsPort.onUserTakeover` 触发熔断）
  - `src/electron/contract.ts`、`src/electron/ipc-manifest.ts`、`src/electron/ipc-actions.ts`（新增 `stopDesktopControl`、`getDesktopPermissions`、`openAccessibilitySettings` 三个严格校验 IPC 通道）
  - `src/renderer/companion/IslandDesktopControlBanner.tsx`（新增）
  - `src/renderer/companion/CompanionRoot.tsx`、`src/renderer/companion/IslandReservedSlots.tsx`（接入真实 Priority 1 急停条，清理占位文案）
  - `test/ui/helpers/fake-bridge.ts`（补齐 3 个新 IPC 桩）
  - `test/desktop-mutex.test.ts`（新增）、`test/desktop-capability.test.ts`（新增）、`test/pi-session.test.ts`、`test/workspace.test.ts`、`test/electron-ipc-channels.test.ts`、`test/ui/island-cards.test.tsx`、`test/ui/companion.test.tsx`
- **Untouched areas (owned by parallel Ticket 05 / downstream Ticket 07)**:
  - `src/screen/auto-context.ts`、`src/electron/home-coordinator.ts`、`src/electron/voice-coordinator.ts`（Ticket 05）
  - `src/renderer/settings/ScreenSettingsSection.tsx`、`scripts/ui-smoke.mjs`、`scripts/doctor.mjs`（Ticket 07）
  - `scripts/check-pi-sdk.mjs` 允许列表（保持 5 文件不变，`pi-desktop.ts` 零直接导入 Pi SDK）

**Canonical contracts:**
```ts
// src/desktop/desktop-mutex.ts
export type DesktopMutexHolder = {
  taskId: string;
  sessionId: string;
  runId: string;
  targetApp: string;
  actionSummary: string;
};

export interface ForegroundDesktopMutex {
  acquire(holder: DesktopMutexHolder, signal: AbortSignal): Promise<void>;
  updateMetadata(sessionId: string, patch: Partial<Pick<DesktopMutexHolder, 'targetApp' | 'actionSummary'>>): void;
  release(sessionId: string): void;
  current(): DesktopMutexHolder | null;
  onChange(listener: (holder: DesktopMutexHolder | null) => void): () => void;
}

// src/desktop/desktop-contract.ts — 6 atomic tool payloads (strict Zod discriminated union on `tool`)
// - desktop_observe: { tool: 'desktop_observe', pid?: number, includeScreenshot?: boolean }
// - desktop_open: { tool: 'desktop_open', appName?: string, bundleId?: string, url?: string, requiresApproval?: boolean, riskReason?: string }
// - desktop_ax_action: { tool: 'desktop_ax_action', pid: number, ref: string, action: 'press'|'set_value'|'focus'|'select', value?: string, requiresApproval?: boolean, riskReason?: string }
// - desktop_click: { tool: 'desktop_click', x: number, y: number, button?: 'left'|'right', clickCount?: 1|2, requiresApproval?: boolean, riskReason?: string }
// - desktop_type: { tool: 'desktop_type', text?: string, key?: string, modifiers?: ('command'|'shift'|'option'|'control')[], requiresApproval?: boolean, riskReason?: string }
// - desktop_scroll: { tool: 'desktop_scroll', x: number, y: number, deltaX?: number, deltaY: number }

// src/electron/ipc-manifest.ts additions:
// stopDesktopControl: { channel: 'desktop:stop', packArgs: 'none', syncScope: 'workspace' }
// getDesktopPermissions: { channel: 'desktop:get-permissions', packArgs: 'none' }
// openAccessibilitySettings: { channel: 'desktop:open-accessibility', packArgs: 'none' }
```
- `DesktopCapability` records standardized `desktopAction` event metadata (preserving events on abort via `preservesEventOnAbort` and reporting `isOutcomeUncertain === true` when a mutating desktop action occurred in an aborted/failed/cancelled Run so existing `needs_review` flow activates with zero SQLite schema changes).
- `desktop_click` / `desktop_scroll` map screenshot pixel coordinates through `mapImagePointToQuartz` against the session's latest captured `CaptureCoordinateFrame` (rejecting with clear `UserError` if no observation frame exists yet).

## Acceptance Criteria

- [x] `src/desktop/desktop-mutex.ts` 与 `test/desktop-mutex.test.ts`：同一时刻仅 1 个 `Task` 持锁；第二个 `Task` FIFO 排队并在前序释放后接棒；等待期间 `AbortSignal` 中止即刻出队不泄漏；遇到 `Approval`/`Input` 等待、空闲收尾或急停立刻释放锁并触发 `onChange(null)`。
- [x] `src/pi/pi-desktop.ts` 与 `src/pi/pi-session.ts`：`pi-desktop.ts` 零直接 `@earendil-works/pi-*` 导入（`npm run check:pi-sdk` 通过）；6 个 `desktop_*` 工具仅注入 `role === 'task'`，`role === 'home'` 零暴露；`Workbench.#peer()` 对 `home` 角色发出的 `'desktop'` 能力请求硬拒绝并返回错误。
- [x] `src/desktop/desktop-capability.ts`：当设置 `desktopControlEnabled === false` 时拒绝所有 `desktop_*` 执行并返回清晰错误（`web_fetch` 与 `browser` 不受影响）；当辅助功能未授权时返回可操作引导错误而不崩溃。
- [x] `src/desktop/desktop-capability.ts`：L3 `desktop_click` / `desktop_scroll` 自动通过 `mapImagePointToQuartz` 将截图坐标换算为 Quartz 逻辑坐标；无前置观测帧时拒绝并返回明确提示让模型先调用 `desktop_observe`。
- [x] `src/desktop/desktop-capability.ts`：当工具入参声明 `requiresApproval: true` 时，**先释放前台桌面互斥锁并关闭 `.defaultTap` 哨兵**，经 `InterventionCoordinator.awaitApproval()` 阻塞等待；用户批准后重新获取锁并执行，用户拒绝后不执行并返回 `{ ok: false, error: { code: 'approval_rejected', ... } }` 交回模型决策且不强杀 Task。
- [x] `src/desktop/desktop-capability.ts`、`src/core/workbench.ts`、`src/electron/host-app.ts`：首次进入写操控动作时获取锁、点亮灵动岛急停条、注册动态 `Option+Esc`（或回退组合键）并开启 Helper `.defaultTap` 哨兵；任意急停通道（点击急停条 `desktop:stop`、按下急停热键、或 Helper 上报 `user_takeover`）触发时，立刻调用 `DesktopOsPort.abortControl()`、关闭哨兵、释放桌面锁、中止当前 Run，并将该 Run 标为 `needs_review` 且不自动重试。
- [x] `src/storage/workspace-store.ts`：`TASK_AGENT_INSTRUCTIONS` 明确写入 `web_fetch > 已连接 Chrome 扩展 > L2.5 (desktop_open/desktop_ax_action) > L3 (desktop_click/desktop_type/desktop_scroll)` 自动路由顺序及高危外部副作用声明 `requiresApproval: true` 的指引。
- [x] `src/electron/contract.ts`、`ipc-manifest.ts`、`ipc-actions.ts`：`desktop:stop`、`desktop:get-permissions`、`desktop:open-accessibility` 经 Zod `.strict()` 校验注册，全通道双射通过。
- [x] `src/renderer/companion/IslandDesktopControlBanner.tsx`、`CompanionRoot.tsx`、`IslandReservedSlots.tsx`：移除「Wave 4 接入 / 急停槽位已预留」占位，渲染高对比 Priority 1 急停条（左翼目标应用名、右翼「急停 `<实际生效热键>`」按钮、点击调用 `stopDesktopControl()`、带 `[data-island-hit="true"]`、穿透隐身且不抢焦）。
- [x] Verification commands pass:
  - `npm run check`
  - `npm run build`
  - `npm run test:ui -- test/ui/island-cards.test.tsx test/ui/companion.test.tsx`
  - `node --test test/desktop-mutex.test.ts test/desktop-capability.test.ts test/pi-session.test.ts test/workspace.test.ts test/electron-ipc-channels.test.ts`

## Evidence

| AC | 证据 |
| --- | --- |
| AC1 前台互斥锁 | `src/desktop/desktop-mutex.ts` 的 `InMemoryForegroundDesktopMutex`：`acquire()` 持有者为空时 `#assign`，否则入 `#queue` 并监听 `AbortSignal`；`release()` 按 FIFO 取下一个、跳过已中止者；`updateMetadata`/`release` 均校验 `sessionId`，广播口径为 `onChange(current())`。`test/desktop-mutex.test.ts` 3 例：FIFO 接棒（前序未释放时 `secondHasLock === false`）、等待中止即刻 reject 且释放后不接棒、非持有者更新/释放无效且 `updateMetadata` 会广播新 `actionSummary`。审批/输入等待释放锁见 AC6（`Workbench.#onWaiting` 首行 `#desktopMutex?.release`），空闲/收尾释放见 `DesktopCapability.onRunSettled/cleanupSession/shutdown` |
| AC2 6 工具 + 仅 task | `src/desktop/desktop-contract.ts` 用 `desktopToolInputSchema`（strict 判别联合）定义 6 个工具；`src/pi/pi-desktop.ts` 零 `@earendil-works/pi-*` 导入（`npm run check:pi-sdk` 仍只允许 5 文件）；`pi-session.ts` 仅在 `role === 'task'` 追加 `desktopToolkit(turn.onPeerAction)`；`workbench.ts:1240` `const allowed = home ? ['web_fetch'] : ['browser', 'web_fetch', 'desktop']`。`test/pi-session.test.ts`「Task 角色只暴露固定工具…」对 `TASK_AGENT_TOOL_IDS` 全等断言（含 6 个 `desktop_*`），Home 用例对 `HOME_AGENT_TOOL_IDS` 全等断言且 `assert.doesNotMatch(serialized, /desktop_observe/)`。`pi-session-worker` 的 `noTools: 'builtin'` 未改 |
| AC3 路由指引 | `src/storage/workspace-contract.ts:42` `TASK_AGENT_INSTRUCTIONS` 明文 `web_fetch > 已连接 Chrome 扩展标签页 > L2.5（desktop_observe/desktop_open/desktop_ax_action）> L3（desktop_click/desktop_type/desktop_scroll）`、先 `desktop_observe` 再按截图像素定位、急停/接管即停不重试、不可逆写入必须 `requiresApproval: true` + `riskReason`。`DESKTOP_TOOL_IDS` 已并入 `TASK_AGENT_TOOL_IDS`/`AGENT_TOOL_IDS`（`toolIdSchema` 同步）以免持久化校验拒收 |
| AC4 设置关闸 / 权限引导 | `desktop-capability.ts:63-65` `desktopControlEnabled === false` 时直接 `desktop_control_disabled`，端口零调用；`:80` `getPermissions().accessibility` 为 `denied/restricted` 时抛 403 并给出「系统设置 > 隐私与安全性 > 辅助功能」引导，且审批与锁都不触发。`test/desktop-capability.test.ts`「桌面操控被关闭时不接触端口…」「辅助功能未授权时…不进入审批与前台锁」断言 `clicks === []`、`sentinel === []`、`approvals === []` |
| AC5 L3 坐标 | `#mapPoint`（`desktop-capability.ts:219-223`）取会话最新 `CaptureCoordinateFrame`，无帧抛 `observation_required`（409，文案含「请先调用 desktop_observe」），有帧经 `mapImagePointToQuartz` 反算。测试「L3 点击必须先 observe 截图…」：未观察时 `code === 'observation_required'` 且零点击；`desktop_observe`（1600×1000 图 / 800×500 逻辑 / scale 2）后点 (100,200) 注入 (50,100)；`test/desktop-coordinates.test.ts` 7 例覆盖原点/缩放/多显示器负坐标 |
| AC6 审批先解锁再阻塞 | `execute` 在 `'requiresApproval' in input && input.requiresApproval` 时先 `#requestApproval`，后者首行 `this.#release(sessionId)`（mutex.release + `setTakeoverSentinel(false)`）再 `await this.#awaitApproval(...)`；批准后 `#enterControl` 重新加锁并重新点亮哨兵，拒绝返回 `{ event, error: { code: 'approval_rejected' } }` 且不杀 Task。**边界（规格内）**：审批由模型按执行合同声明 `requiresApproval: true` 触发；宿主不做参数启发式分类（ADR-0003 Out of Scope），模型漏声明时变更动作无审批执行，属合同违约而非提权。`Workbench` 注入 `awaitApproval` 到 `InterventionCoordinator.awaitApproval`（统一 Approval 通道，capability `'desktop'`，含 `actionSummary/targetApp/riskReason`）；`#onWaiting` 首行释放锁避开人工等待。测试「不可逆动作走统一 Approval…」断言拒绝时 `sentinel === []`（锁与哨兵均未开）、批准后 `types === ['hello']` 且 `approvals.length === 2` 且透传 `riskReason` |
| AC7 三层急停 | 首次变更动作 `#enterControl`（`:249`）取锁 + `setTakeoverSentinel(true)`；`host-app.ts:1129-1137` `updateDesktopControl` 经 `HotkeyArbiter.setDesktopControlActive` 动态注册 `Option+Esc`（冲突回退 `CommandOrControl+Shift+Escape`，标签来自 `stop.label`），回调同步收起横幅再 `emergencyStopDesktopControl('hotkey')`；`host-app.ts:488` 订阅 `onUserTakeover` → `emergencyStopDesktopControl('user_takeover')`；`desktop:stop` → `lead.emergencyStopDesktopControl('user_request')`（`ipc-actions.ts:379`）。`Workbench.emergencyStopDesktopControl` = capability `emergencyStop`（`abortControl()` → 关闭哨兵 → 释放锁）→ `scheduler.abort(sessionId)` → `onChange(true)`；事件经 `preservesEventOnAbort` 保留、`isOutcomeUncertain` 命中 failed/cancelled Run → 现有 `needs_review` 流程，零 SQLite 迁移。`test/desktop-capability.test.ts`「急停先中止底层注入再释放锁…」断言 `abortControl` 先于 `sentinel=false`、锁清空、二次急停返回 null；`test/workspace.test.ts`「W06：急停中止当前 Run…」断言事件保留且 `browserOutcomeUncertain === true` |
| AC8 IPC 三通道 | `contract.ts` 新增 `getDesktopPermissions/openAccessibilitySettings/stopDesktopControl`；`ipc-manifest.ts` 增 `desktop:get-permissions|open-accessibility|stop`（`packArgs: 'none'`，stop 带 `syncScope: 'workspace'`）；`ipc-actions.ts:377-379` 经 `register()` + `empty = z.undefined().optional()` 严格注册，缺端口时 `requireDesktop()` 抛 503。`test/electron-ipc-channels.test.ts` 方法数 73→76 且双向集合相等、channel 唯一；`test/electron-ipc.test.ts` 全通道注册/双窗广播用例通过 |
| AC9 灵动岛急停条 | `src/renderer/companion/IslandDesktopControlBanner.tsx`（左目标应用 + 动作摘要、中 `island-notch-safe-zone`、右 `button aria-label="急停 ⌥Esc"` 调 `stopDesktopControl()` 并以 `formatUiError().message` 兜底），替换/删除 `IslandReservedSlots.tsx` 的桌面占位；`CompanionRoot` 在 `surface === 'desktop_control'` 且 `state.desktopControl` 存在时渲染。`test/ui/companion.test.tsx`「voice surface mounts live controls while desktop control shows the emergency banner…」断言 Keynote/点击「导出」/急停按钮，点击后 `stopDesktopControlCalls === 1` 且 `desktopControl === null`；`test/electron-ipc.test.ts` 断言隐身态急停条仍可见可点、热键同步收起 |
| AC10 验证 | `npm run check` → exit 0（tsc ×2 + check:pi-sdk 1.6.0 + check:ui）；`npm test` → 556 tests / 0 fail；`npm run test:ui` → 280 tests / 0 fail；`GOALLEAD_FORCE_HELPER_BUILD=1 SWIFTC=/tmp/swiftc-overlay.sh npm run build` → exit 0，`Built dist/native/walla-helper`（仅既有 deprecated warning）。**环境说明**：本机 Xcode CLT 的 Swift 编译器与 SDK 版本不匹配，构建/测试时以 `SWIFTC` 指向 VFS overlay 包装脚本（`/tmp/swiftc-overlay.sh`）绕过，仓库脚本与源码未为此做任何妥协 |
| AC11 复审加固（Kimi） | ① 哨兵开启失败改为失败即停：`#writeSentinel` 返回 `boolean`，失败时删哨兵、释放锁并抛 503「无法启用接管保护…」（测试「哨兵开启失败时不注入」）；② Swift `DesktopControl.preempt` 由读线程在 `main.async` 前调用并置取消标记，`handleClick`/`typeUnicode`/剪贴板粘贴在事件间检查，响应带 `aborted`；③ `desktop_observe` 指定后台 pid 时不出截图帧（`capture_target_mismatch`），避免坐标落到前台别的窗口（测试「观察后台 App 不出坐标帧」）；④ `ScreenPreferences.set` 串行化读改写（测试「并发补丁不会互相覆盖」）；⑤ `scaleFactor` 先把 `NSScreen.frame` 翻到 Quartz 再求交。复验：`check`、helper build、`npm test`（Vitest 283/283 + Node/Electron **563/563**）、`smoke:ui`、`smoke:desktop`、`package:dir && package:smoke` 全绿 |
