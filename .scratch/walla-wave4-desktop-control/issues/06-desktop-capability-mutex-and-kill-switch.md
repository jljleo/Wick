# 06: `DesktopCapability`、6 工具自动路由、前台桌面互斥锁与三层急停闭环

**What to build:**
1. 实现宿主机 `ForegroundDesktopMutex`（按操控活跃段动态持锁与释放，跨 `Task` FIFO 排队，遇到 `Approval`/`Input` 等待、推理空闲、Run 完成或急停时立刻释放锁，且绝不阻塞 `web_fetch` 与后台 Chrome 扩展任务）。
2. 实现宿主 `DesktopCapability`（接入 `CapabilityHub`）与 6 个原子桌面工具（`desktop_observe`、`desktop_open`、`desktop_ax_action`、`desktop_click`、`desktop_type`、`desktop_scroll`），**仅向后台 `Task` 角色暴露**（`Home` 不可调用，`pi-session-worker` 继续保持 `noTools: 'builtin'` 且零直接新增 Pi SDK 导入）；在 `TASK_AGENT_INSTRUCTIONS` 固化 `web_fetch > 已连接 Chrome 扩展 > L2.5 > L3` 自动路由顺序，并要求高危不可逆外部写动作主动声明 `requiresApproval: true` + `riskReason` 走 Ticket 03 统一 `Approval` 通道审批。
3. 打通三层毫秒级急停与物理接管闭环：首次进入桌面操控段即点亮灵动岛 Priority 1 `desktop_control` 急停条（替换 `IslandReservedSlots` 占位组件，穿透隐身，不抢焦点，展示目标应用与实际生效热键）、经 `HotkeyArbiter` 动态注册 `Option+Esc`（冲突自动回退 `CommandOrControl+Shift+Escape`）并开启 Swift Helper `.defaultTap` 物理接管哨兵；任一层触发即 `<10ms` 清空待发注入、释放桌面锁、中止当前 Run 并标记 `needs_review`（绝不静默重试）。

**Blocked by:** 02 (`HostApp` 窗口壳拆分与统一热键仲裁器), 03 (统一 `Approval` 通道、崩溃重启自动取消与双窗审批交互), 04 (Swift Helper 原生看屏与桌面操控协议)

**Status:** ready-for-agent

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

- [ ] `src/desktop/desktop-mutex.ts` 与 `test/desktop-mutex.test.ts`：同一时刻仅 1 个 `Task` 持锁；第二个 `Task` FIFO 排队并在前序释放后接棒；等待期间 `AbortSignal` 中止即刻出队不泄漏；遇到 `Approval`/`Input` 等待、空闲收尾或急停立刻释放锁并触发 `onChange(null)`。
- [ ] `src/pi/pi-desktop.ts` 与 `src/pi/pi-session.ts`：`pi-desktop.ts` 零直接 `@earendil-works/pi-*` 导入（`npm run check:pi-sdk` 通过）；6 个 `desktop_*` 工具仅注入 `role === 'task'`，`role === 'home'` 零暴露；`Workbench.#peer()` 对 `home` 角色发出的 `'desktop'` 能力请求硬拒绝并返回错误。
- [ ] `src/desktop/desktop-capability.ts`：当设置 `desktopControlEnabled === false` 时拒绝所有 `desktop_*` 执行并返回清晰错误（`web_fetch` 与 `browser` 不受影响）；当辅助功能未授权时返回可操作引导错误而不崩溃。
- [ ] `src/desktop/desktop-capability.ts`：L3 `desktop_click` / `desktop_scroll` 自动通过 `mapImagePointToQuartz` 将截图坐标换算为 Quartz 逻辑坐标；无前置观测帧时拒绝并返回明确提示让模型先调用 `desktop_observe`。
- [ ] `src/desktop/desktop-capability.ts`：当工具入参声明 `requiresApproval: true` 时，**先释放前台桌面互斥锁并关闭 `.defaultTap` 哨兵**，经 `InterventionCoordinator.awaitApproval()` 阻塞等待；用户批准后重新获取锁并执行，用户拒绝后不执行并返回 `{ ok: false, error: { code: 'approval_rejected', ... } }` 交回模型决策且不强杀 Task。
- [ ] `src/desktop/desktop-capability.ts`、`src/core/workbench.ts`、`src/electron/host-app.ts`：首次进入写操控动作时获取锁、点亮灵动岛急停条、注册动态 `Option+Esc`（或回退组合键）并开启 Helper `.defaultTap` 哨兵；任意急停通道（点击急停条 `desktop:stop`、按下急停热键、或 Helper 上报 `user_takeover`）触发时，立刻调用 `DesktopOsPort.abortControl()`、关闭哨兵、释放桌面锁、中止当前 Run，并将该 Run 标为 `needs_review` 且不自动重试。
- [ ] `src/storage/workspace-store.ts`：`TASK_AGENT_INSTRUCTIONS` 明确写入 `web_fetch > 已连接 Chrome 扩展 > L2.5 (desktop_open/desktop_ax_action) > L3 (desktop_click/desktop_type/desktop_scroll)` 自动路由顺序及高危外部副作用声明 `requiresApproval: true` 的指引。
- [ ] `src/electron/contract.ts`、`ipc-manifest.ts`、`ipc-actions.ts`：`desktop:stop`、`desktop:get-permissions`、`desktop:open-accessibility` 经 Zod `.strict()` 校验注册，全通道双射通过。
- [ ] `src/renderer/companion/IslandDesktopControlBanner.tsx`、`CompanionRoot.tsx`、`IslandReservedSlots.tsx`：移除「Wave 4 接入 / 急停槽位已预留」占位，渲染高对比 Priority 1 急停条（左翼目标应用名、右翼「急停 `<实际生效热键>`」按钮、点击调用 `stopDesktopControl()`、带 `[data-island-hit="true"]`、穿透隐身且不抢焦）。
- [ ] Verification commands pass:
  - `npm run check`
  - `npm run build`
  - `npm run test:ui -- test/ui/island-cards.test.tsx test/ui/companion.test.tsx`
  - `node --test test/desktop-mutex.test.ts test/desktop-capability.test.ts test/pi-session.test.ts test/workspace.test.ts test/electron-ipc-channels.test.ts`
