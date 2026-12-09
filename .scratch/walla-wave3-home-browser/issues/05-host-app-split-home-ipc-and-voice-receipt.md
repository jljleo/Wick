# 05: `HostApp` 拆分（语音与 `Home` 编排）、声明式 IPC 扩展与语音任务回执（`S05-12` Phase 1 / `S07-11` 宿主侧）

**What to build:** 将 1,328 行的 `HostApp` 按职责拆出独立的「语音编排协调器」与「`Home` 协调器」并清理确认的死代码，把宿主单标量语音/Run/上下文槽改为按会话/Run 隔离；在 `IPC_MANIFEST` 中以 Zod `.strict()` 暴露独立 `Home` 读写、发送与「改为新任务」通道并保持精确双射；接通全局语音发往 `Home` 时的「直答播短句 vs 派活播简短回执」分流。

**Blocked by:** 04

**Status:** done

**Scope & file ownership:**
- Owned files:
  - `src/electron/home-coordinator.ts`（新建）
  - `src/electron/voice-coordinator.ts`（新建）
  - `src/electron/host-app.ts`
  - `src/electron/contract.ts`
  - `src/electron/ipc-manifest.ts`
  - `src/electron/ipc-actions.ts`
  - `src/electron/delivery-observer.ts`
  - `src/electron/window-topology.ts`（清理确认死代码如 `reclampToDisplay`，保留 `window-state.json` v3 兼容）
  - `test/electron-ipc.test.ts`
  - `test/electron-ipc-channels.test.ts`
  - `test/window-topology.test.ts`
- Untouched areas: `src/electron/csp.mjs`、`src/renderer/*`（渲染层消费新 IPC 归 Ticket 06）、`src/voice/voice-worker.ts`、`native/macos-helper/*`。

**Canonical contracts:**

```ts
// src/electron/ipc-manifest.ts (new entries in IPC_MANIFEST; exact bijection with GoalLeadApi & ipc-actions.ts)
getHome: { channel: 'home:get', packArgs: 'none' },
sendHomeMessage: { channel: 'home:send', packArgs: 'single', syncScope: 'workspace' },
reassignContinuedTask: { channel: 'home:reassign-task', packArgs: 'single', syncScope: 'workspace' },
```

```ts
// src/electron/contract.ts (additions to GoalLeadApi)
getHome(): Promise<HomeDetail>;
sendHomeMessage(input: { text: string; requestId?: string; stagedImageIds?: string[] }): Promise<HomeDetail>;
reassignContinuedTask(input: { dispatchId: string }): Promise<{ task: TaskSummary; home: HomeDetail }>;
```

```ts
// src/electron/home-coordinator.ts
export interface HomeCoordinator {
  ensureMigrated(): TaskSummary;
  getHomeDetail(): HomeDetail;
  sendHomeMessage(input: { text: string; requestId?: string; stagedImageIds?: string[] }): Promise<{
    detail: HomeDetail;
    dispatchedTaskIds: string[];
    continuedTaskId: string | null;
  }>;
  reassignContinuedTask(input: { dispatchId: string }): Promise<{ task: TaskSummary; home: HomeDetail }>;
}

// src/electron/voice-coordinator.ts
export interface VoiceCoordinator {
  startCapture(input: { target: 'home' | 'task'; taskId?: string; source: 'hotkey' | 'companion' | 'workbench'; stagedImageIds?: string[] }): Promise<VoiceStateSnapshot>;
  handleCompletedTurn(turn: { scope: 'home' | 'task'; taskId: string; runId: string; text: string; dispatchedCount?: number; continuedTitle?: string | null }): void;
  dispose(): void;
}
```

## Acceptance criteria

- [x] `S05-12` / `src/electron/home-coordinator.ts` 封装 `Home` 启动期遗留 `homeTaskId` 一次性迁移（调用 `Workbench.ensureHome(legacyHomeTaskId)` 并同步清理多余逻辑）、`getHomeDetail`、`sendHomeMessage` 与 `reassignContinuedTask`，零直接访问 Electron 窗口原语。
- [x] `S05-12` / `src/electron/voice-coordinator.ts` 封装 `HostApp` 中的语音启动、热键路由、按会话/Run 映射的提交追踪（消除单标量语音/Run/上下文槽覆盖 bug）与完成回执播报，提供幂等 `dispose()`。
- [x] `S05-12` / `src/electron/host-app.ts` 委托 `HomeCoordinator` 与 `VoiceCoordinator`，显著收缩行数（保持现有 `start()`/`shutdown()` 幂等与可重试契约不变）；`src/electron/window-topology.ts` 移除确认无调用者的死代码 `reclampToDisplay`（保留所有在 `IPC_MANIFEST` 登记的有效方法）。
- [x] `src/electron/contract.ts`、`src/electron/ipc-manifest.ts`、`src/electron/ipc-actions.ts` 新增 `getHome`（`home:get`）、`sendHomeMessage`（`home:send`）与 `reassignContinuedTask`（`home:reassign-task`），全部经 Zod `.strict()` 校验（非法 UUID、超 20,000 字、额外未声明键均拒绝），且 `selectTaskModel` 继续兼容 `Home` 会话 ID 与普通 `Task` ID 的独立模型切换。
- [x] `S07-11` / 语音目标与播报分流（`src/electron/voice-coordinator.ts`）：
  - 全局语音热键发往 `Home` 时调用 `HomeCoordinator.sendHomeMessage`（绝不被正在运行的后台 `Task` 阻塞）；
  - 当 `Home` 轮次为纯直答（未拆任务/未续接），沿用现有确定性短句「以声回声」播报；
  - 当 `Home` 轮次拆出 N 个后台任务，仅播一句简短回执（如「已为你启动 N 个后台任务」）；当续接某任务，仅播简短回执（如「已续接到任务：…」）；
  - 具体 `Task` 详情页发起的定向语音与 `Home` 全局语音按 `{ scope, taskId, runId }` 键控隔离，互不覆盖状态与图片归属事件。
- [x] `src/electron/delivery-observer.ts` 基于独立 `Home` 与工作 `Task` 列表统计环境摘要、活跃/排队任务数与未读交付，确保 `Home` 永不计入后台工作任务数与待办交付角标，且支持正确展示 `queued` 状态。
- [x] `test/electron-ipc-channels.test.ts`、`test/electron-ipc.test.ts`、`test/window-topology.test.ts` 验证：全部 IPC 通道精确双射、Zod `.strict()` 边界拒绝、`Home` 与后台 `Task` 并行不互斥、语音直答 vs 派活播报分流、`reassignContinuedTask` 经 IPC 端到端闭环以及 `HostApp.shutdown()` 清理。
- [x] 红线核验：`src/electron/csp.mjs` 零改动。
- [x] Verification commands pass: `npm run check && node --test test/electron-ipc-channels.test.ts test/electron-ipc.test.ts test/window-topology.test.ts`。

> 完票前在文末追加 `Owned file / Item ID → automated test / verification evidence` 证据表并单独提交本切片，再进入下游票据。


## Evidence

| Owned file / item | Automated test / verification |
| --- | --- |
| `src/electron/home-coordinator.ts` Home migration/get/send/reassign | `test/electron-ipc.test.ts` S05-12 Home IPC; `test/workspace-store.test.ts` Home migration persistence |
| `src/electron/voice-coordinator.ts` per-run state + receipts | `test/voice-coordinator.test.ts` S07-11 dispatch/continue/direct/task isolation/dispose |
| `src/electron/host-app.ts` delegation + lazy Home migration | `test/electron-ipc.test.ts` startup/voice tests; `test/voice-coordinator.test.ts` |
| `src/electron/contract.ts` Home API | `test/electron-ipc-channels.test.ts` bijection 73 methods |
| `src/electron/ipc-manifest.ts` 3 Home channels | `test/electron-ipc-channels.test.ts` exact channels/bijection |
| `src/electron/ipc-actions.ts` Zod strict Home methods | `test/electron-ipc.test.ts` S05-12 extra key/UUID/20k rejection; `test/electron-ipc-channels.test.ts` registration coverage |
| `src/electron/delivery-observer.ts` queued + Home exclusion | `test/window-topology.test.ts` delivery env queued/Home cases |
| `src/electron/window-topology.ts` remove `reclampToDisplay` | `test/window-topology.test.ts` 35/35 + `grep -r reclampToDisplay src test` empty |
| `selectTaskModel` Home compatibility | `test/electron-ipc.test.ts` selectTaskModel Home/task paths |
| Red line `src/electron/csp.mjs` | `git diff --stat` shows zero changes |
| Verification | `npm run check` ✅; `node --test test/electron-ipc-channels.test.ts test/electron-ipc.test.ts test/window-topology.test.ts` ✅ 46/46 (+voice 1/1) |
