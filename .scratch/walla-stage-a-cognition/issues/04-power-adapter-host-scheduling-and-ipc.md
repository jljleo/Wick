# Ticket 04 — `ElectronPowerAdapter`、宿主空闲调度与声明式 IPC

Status: ready-for-agent
Blocked by: 02, 03
Spec: [spec.md](../spec.md)

## Goal

在 `src/electron/` 完成平台适配与宿主装配：
1. 实现 `ElectronPowerAdapter`（封装 Electron `powerMonitor`，绝不使用 `powerSaveBlocker` 对抗合盖休眠）；
2. 在 `HostApp` 中挂载空闲整理调度器（前台无活跃 Run 且空闲达阈值时触发，用户回来 / 新 Run 启动 / 系统 `suspend` / `shutdown` 时立刻 `AbortSignal` 抢占中断）；
3. 在 `ipc-manifest.ts` / `ipc-actions.ts` / `contract.ts` 注册 4 条 Zod `.strict()` 声明式 IPC 供「WALLA 眼中的我」读写。

## Owned files

- `src/electron/power-adapter.ts`（新建：`ElectronPowerAdapter` 实现 `SystemPowerPort`）
- `src/electron/contract.ts`（修改：`GoalLeadApi` 新增 4 个认知方法类型）
- `src/electron/ipc-manifest.ts`（修改：`IPC_MANIFEST` 新增 4 条声明式通道）
- `src/electron/ipc-actions.ts`（修改：注册 4 条 Zod `.strict()` 校验处理器）
- `src/electron/host-app.ts` & `src/electron/main.ts`（修改：装配 `CognitionModule`、空闲轮询/事件抢占调度、`shutdown()` 幂等清理）
- `test/cognition-host-ipc.test.ts`（新建）

## Inline Contracts

### 4 条声明式 IPC（`src/electron/ipc-manifest.ts`）

```ts
cognitionInspect: { channel: 'cognition:inspect', packArgs: 'none' },
cognitionApplyAction: { channel: 'cognition:apply-action', packArgs: 'single', syncScope: 'workspace' },
cognitionUpdateSettings: { channel: 'cognition:update-settings', packArgs: 'single' },
cognitionTriggerDream: { channel: 'cognition:trigger-dream', packArgs: 'none', syncScope: 'workspace' },
```

### 空闲调度与抢占契约（`HostApp`）

- 轮询间隔固定 `60_000ms`（可注入以便测试）；每次检查前先确认：① `Workbench.hasRunningRun() === false`；② `!suspended`；③ `idleState === 'locked' || idleSeconds >= settings.idleThresholdMinutes * 60`；④ 满足 `allowOnBattery` 规则；
- 启动 `consolidate(abortController.signal)` 后，一旦触发以下任一事件，立即 `abortController.abort()`：
  1. `Workbench` 收到任何新 `Home` 或 `Task` 发送请求；
  2. `powerMonitor` 触发 `'suspend'` 或用户恢复活动（`user_active`）；
  3. `HostApp.shutdown()` 被调用。
- `cognitionTriggerDream`（手动点击「现在整理」）跳过空闲时长与电池门禁，但如果当前已有正在执行的 `Run` 或已在整理中，返回 `409 UserError` 提示稍后再试。

## Acceptance Criteria

- [x] **A04-1 (`src/electron/power-adapter.ts`)**：仅通过 `powerMonitor` 读取空闲时间/锁屏/电池/休眠事件；绝不调用 `powerSaveBlocker` 阻拦 Mac 休眠；非 macOS 或测试注入场景优雅降级。
- [x] **A04-2 (`src/electron/ipc-manifest.ts` / `contract.ts` / `ipc-actions.ts`)**：4 条 IPC 完整走 `IPC_MANIFEST` 单一真源，全部入参经 Zod `.strict()` 校验；`test/electron-ipc-channels.test.ts` 与 `test/electron-ipc.test.ts` 全通过。
- [x] **A04-3 (`src/electron/host-app.ts`)**：前台存在活跃 `Run` 时绝不启动自动空闲整理；整理途中新发消息、系统 `suspend` 或 `HostApp.shutdown()` 立即发出 `AbortSignal` 并干净清理定时器与监听器（幂等关闭不泄漏）。
- [x] **A04-4 (`src/electron/ipc-actions.ts`)**：手动触发 `cognitionTriggerDream` 在已有活跃 `Run` 或并发整理时返回 `409`；非法 `cognitionApplyAction` 或 `cognitionUpdateSettings` 载荷返回 `400` 校验错误。
- [x] **A04-5 (`test/cognition-host-ipc.test.ts`)**：使用假 `HostOs` / `SystemPowerPort` / `ClockPort` 覆盖自动触发、前台抢占、休眠中断、手动 409 冲突与 `shutdown()` 清理；运行 `node --test test/cognition-host-ipc.test.ts test/electron-ipc-channels.test.ts test/electron-ipc.test.ts` 与 `npm run check` 全绿。

## Verification Evidence

| Item ID | Automated test / command | Result | Date |
| --- | --- | --- | --- |
| A04-1..A04-5 | `node --test test/cognition-host-ipc.test.ts test/electron-ipc-channels.test.ts test/electron-ipc.test.ts` → 18/18 通过；`npm run check` 全通过。`ElectronPowerAdapter` 只读 `powerMonitor` 空闲/锁屏/电池/休眠并幂等 dispose（源码断言无 `powerSaveBlocker` 调用）；`CognitionIdleScheduler` 覆盖阈值/电池/活跃 Run/休眠门禁、用户回来与 suspend 即时 Abort、60s 轮询启停、手动触发跳过门禁且冲突返回 409；4 条 IPC 走 `IPC_MANIFEST` 单一真源，`cognitionActionSchema`/`cognitionSettingsPatchSchema` 拒绝未知键，409 原样上抛；HostApp 在 shutdown 阶段先停调度器再停模型运行时。 | 2026-12-13 |

## Comments
