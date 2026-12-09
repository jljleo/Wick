# 04: 独立 `Home` 领域引擎、双通道 FIFO 排队、`Home ↔ Task` 持久化与「改为新任务」（`S05-14` / `S08-12` 后端）

**What to build:** 将 `Home` 提升为 `Workbench` 独占管理的独立一等公民领域投影（不再伪装成普通 `Task` 混入 `workspace.tasks`），解耦 `Home` 前台通道与后台单槽 FIFO 队列（`'queued'` 态自动拉起与随时取消），接通 `dispatch_tasks` / `continue_task` / `list_tasks` 宿主协同、SQLite v8 兼容的 `Home ↔ Task` 引用事件持久化、一键「改为新任务」纠偏，以及 `WebFetchCapability` 注册与已连接 Chrome 活跃标签静默感知。

**Blocked by:** 02, 03

**Status:** done

**Scope & file ownership:**
- Owned files:
  - `src/storage/domain.ts`（扩展可选 `taskDispatch` 事件字段与严写宽读兼容）
  - `src/storage/workspace-contract.ts`（补 `HomeSummary` / `HomeDetail` / `HomeTaskRef` / `WorkspaceSnapshot` 契约）
  - `src/storage/workspace-store.ts`（支持 `Home` 会话标识/标记与过滤，保持 `SCHEMA_VERSION = 8`）
  - `src/storage/workspace-view.ts`（从普通工作列表隔离 `Home`、拼装 `HomeDetail` 与持久化 `taskRefs`）
  - `src/core/execution-scheduler.ts`（双通道：`home` 独立前台通道 + `task` 单槽后台通道 + FIFO 排队）
  - `src/core/workbench.ts`（集中 `Home` 生命周期、旧 `homeTaskId` 迁移、`WebFetchCapability` 注册、`dispatch_tasks`/`continue_task`/`list_tasks`、`reassignContinuedTask`、Chrome 活跃标签 `<runtime_context>` 与任务成功非 `needs_review` 清理自建临时标签）
  - `test/workspace.test.ts`
  - `test/workspace-store.test.ts`
  - `test/chat-lifecycle.test.ts`
- Untouched areas: `src/storage/store.ts`（严禁改 `SCHEMA_VERSION = 8`）、`src/electron/*`（宿主/IPC 接入归 Ticket 05）、`src/renderer/*`（前端接入归 Ticket 06）。

**Canonical contracts:**

```ts
// src/storage/domain.ts (optional backwards-compatible extension on eventSchema)
export const taskDispatchEventSchema = z.object({
  dispatchId: z.uuid(),
  kind: z.enum(['spawned', 'continued', 'reassigned']),
  taskIds: z.array(z.uuid()).min(1).max(8),
  sourceText: z.string().min(1).max(20000).optional(),
  sourceImageIds: z.array(z.uuid()).optional(),
  targetTaskId: z.uuid().optional(),
  targetRunId: z.uuid().optional(),
  supersededByTaskId: z.uuid().optional(),
}).strict();
export type TaskDispatchEvent = z.infer<typeof taskDispatchEventSchema>;
```

```ts
// src/storage/workspace-contract.ts
export type HomeTaskRef = {
  dispatchId: string;
  eventId: number;
  at: string;
  kind: 'spawned' | 'continued' | 'reassigned';
  tasks: Array<{
    taskId: string;
    title: string;
    status: TaskStatus | 'deleted';
    archived: boolean;
  }>;
  canReassign: boolean;
  targetTaskId?: string;
  targetRunId?: string;
  supersededByTaskId?: string;
};

export type HomeDetail = {
  home: TaskSummary; // Dedicated Home session summary (never listed in workspace.tasks)
  messages: TaskMessage[];
  events: AgentStoredEvent[];
  runs: AgentTurn[];
  taskRefs: HomeTaskRef[];
  messageCursor: number;
};

// WorkspaceSnapshot keeps tasks strictly to work tasks (never includes Home) and exposes home summary:
export type WorkspaceSnapshot = {
  tasks: TaskSummary[];
  home: TaskSummary | null;
  skills: SkillSummary[];
  busy: boolean; // True only when background task slot is executing (never blocks Home)
};
```

```ts
// src/core/workbench.ts
export class Workbench {
  ensureHome(legacyHomeTaskId?: string | null): TaskSummary;
  homeDetail(): HomeDetail;
  sendHomeMessage(input: { text: string; requestId?: string; stagedImageIds?: string[] }): Promise<{ home: TaskSummary; run: AgentTurn; dispatchedTaskIds: string[]; continuedTaskId: string | null }>;
  reassignContinuedTask(input: { dispatchId: string }): Promise<{ task: TaskSummary; home: HomeDetail }>;
}
```

## Acceptance criteria

- [x] `S05-14` / `src/core/workbench.ts` 集中拥有 `Home` 创建与恢复逻辑（`ensureHome(legacyHomeTaskId?)`）：能无缝接管升级前 `window-state.json` 遗留的 `homeTaskId` 并持久化标记，后续无需任何调用方手动调 `createTask({ title: 'WALLA · 专属对话' })`。
- [x] `S08-12` / `src/storage/workspace-store.ts` 与 `src/storage/workspace-view.ts` 在 `SCHEMA_VERSION = 8` 不变的前提下将 `Home` 与普通工作 `Task` 严格隔离：`workspace().tasks` 永不包含 `Home`；`Home` 的 token 用量仍正常写入并保留在 `usage_records`；重启后 `homeDetail().taskRefs` 能完整还原全部 `spawned` / `continued` / `reassigned` 卡片并关联最新任务状态（含已归档/已删除降级显示）。
- [x] `src/core/execution-scheduler.ts` 实现双通道隔离：`home` 通道与 `task` 后台单槽互不阻塞——后台有 `Task` 运行时 `sendHomeMessage` 正常立即执行，绝不抛出 `409 已有另一项任务正在执行`；同一 `Home` 通道内仍保持串行防重入。
- [x] 后台 `Task` FIFO 队列（`src/core/workbench.ts` + `src/core/execution-scheduler.ts`）：
  - 当后台槽被占用时，新派发/续接/手动发送的后台 `Task` 自动入 FIFO 队并投影 `TaskSummary.status = 'queued'`；
  - 当前活跃后台 `Task` 结束（`succeeded`/`failed`/`cancelled`）、被暂停（`paused`）或进入 `waiting_intervention`（`Plan`/`Input` 阻塞）时，自动按 FIFO 顺序拉起队首任务；
  - 对排队中任务调用 `cancelTask` 或 `deleteTask` 时立刻移出队列、恢复/清理未消费暂存图且不干扰当前运行中的任务。
- [x] `Home` 编排工具闭环（`src/core/workbench.ts`）：
  - `dispatch_tasks` 一次创建 1~N 个扁平 `Task`（校验上限 8 个），立即可执行第 1 个、其余入 FIFO 队列，并在 `Home` 落盘 `taskDispatch{ kind: 'spawned' }` 事件；
  - `continue_task` 校验目标 `Task` 存在且未归档后追加一轮 `Run`（忙时入 FIFO 队列），落盘 `taskDispatch{ kind: 'continued', targetTaskId, targetRunId, sourceText, sourceImageIds }`；
  - `list_tasks` 返回按 `updatedAt` 倒序的精简任务摘要（默认不含 `Home`）；
  - 每轮发给 `Home` 的 `runtimeContext` 包含最近 ≤5 条非 `Home` 活跃/排队/刚完成 `Task` 一行摘要 + 已连接 Chrome `getActiveForegroundTab()` 活跃标签一行摘要（断连时静默省略，不报错）。
- [x] 「改为新任务」纠偏（`Workbench.reassignContinuedTask`）：
  - 针对 `kind === 'continued'` 且尚未被改派的 `dispatchId`：若 `targetRunId` 仍在 `queued` 或 `running`，先取消该 `Run`（取消失败返回可重试错误且不重复建任务），再以原 `sourceText` + 原附件上下文新建并入队独立 `Task`，落盘 `reassigned` 事件并标记原 `dispatch` 不可重复改派；
  - 若 `targetRunId` 已处于终态（`succeeded`/`failed`/`cancelled`），保留旧 `Task` 历史不动，直接以原请求新建并入队独立 `Task`。
- [x] 能力注册与安全清理：`Workbench` 装配 `WebFetchCapability` 注册进 `CapabilityHub`；后台 `Task` 运行结束时调用 `BrowserCapability.cleanupTempTabs(sessionId, { allowCloseTempTabs: status === 'succeeded' && !browserOutcomeUncertain })`，确保仅在成功且无需核对时关闭 WALLA 自建临时标签，停止/取消/失败/`needs_review` 均保留。
- [x] `src/storage/domain.ts` 对 `taskDispatch` 采用严格写入、历史行宽容读取（不破坏既有 `agent_events` 历史记录）。
- [x] `test/workspace.test.ts`、`test/workspace-store.test.ts`、`test/chat-lifecycle.test.ts` 完整覆盖上述全部场景、重启恢复、FIFO 自动拉起/取消、改派两态（进行中 vs 已结束）及 `data/pi/` + `usage_records` 零破坏不变式。
- [x] Verification commands pass: `npm run check && node --test test/workspace.test.ts test/workspace-store.test.ts test/chat-lifecycle.test.ts`。

> 完票前在文末追加 `Owned file / Item ID → automated test / verification evidence` 证据表并单独提交本切片，再进入下游票据。


## Evidence

| Owned file / item | Automated test / verification |
| --- | --- |
| `src/storage/domain.ts` `taskDispatch` strict write/loose read | `test/chat-lifecycle.test.ts` S05-2 dispatch/reassign events parse through `agentStoredEventSchema`; legacy event rows keep reading via strict optional field |
| `src/storage/workspace-contract.ts` HomeDetail/HomeTaskRef/WorkspaceSnapshot | `test/workspace-store.test.ts` S05-2 Home isolation/restart; `test/chat-lifecycle.test.ts` S05-2 taskRefs |
| `src/storage/workspace-store.ts` Home marker, SCHEMA_VERSION=8 | `test/workspace-store.test.ts` S05-2; `npm run check` |
| `src/storage/workspace-view.ts` Home isolation/taskRefs | `test/chat-lifecycle.test.ts` S05-2 refs + `test/workspace-store.test.ts` workTasks |
| `src/core/execution-scheduler.ts` home/task lanes | `test/chat-lifecycle.test.ts` S05-2 independent Home while task runs; FIFO |
| `src/core/workbench.ts` ensureHome/legacy migration | `test/workspace-store.test.ts` S05-2 restart; `test/chat-lifecycle.test.ts` ensureHome |
| `src/core/workbench.ts` Home orchestration dispatch/continue/list | `test/chat-lifecycle.test.ts` S05-2 dispatch + continue; callback assertions |
| `src/core/workbench.ts` FIFO queue/cancel/delete | `test/chat-lifecycle.test.ts` S05-2 FIFO + queued cancel; `test/workspace.test.ts` BUG-0130 queue |
| `src/core/workbench.ts` reassign ContinuedTask | `test/chat-lifecycle.test.ts` S05-2 reassign creates independent task and locks original dispatch |
| `src/core/workbench.ts` runtimeContext + Chrome foreground | `test/chat-lifecycle.test.ts` S05-2 contexts (`当前没有后台任务。` then recent task title) |
| `src/core/workbench.ts` WebFetch registration + cleanupTempTabs | `test/chat-lifecycle.test.ts` S05-2 success closes temp tabs; failed keeps them |
| `src/core/intervention-coordinator.ts` onWaiting drain | `test/workspace.test.ts` 75/75 including waiting flows |
| Verification | `npm run check` ✅; `node --test test/workspace.test.ts test/workspace-store.test.ts test/chat-lifecycle.test.ts` ✅ 93/93 |
