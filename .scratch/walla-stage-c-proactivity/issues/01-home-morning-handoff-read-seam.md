# 01: `Home` 晨间交接只读底座（`list_tasks` 结论摘要与 `inspect_task`）

**What to build:** 让用户在 `Home` 问「昨晚怎么样」或追问具体 `Task` 时，WALLA 能直接只读获取后台 `Task` 的最新 `Run` 结论、阻塞 `Intervention` 原因与交付 `Artifact` 清单（无需重启或孵化新 `Task`，也绝不向 `Home` 暴露任何写入能力），并沉淀一份供下游 `ProactivityModule` 复用的共享只读任务结果读取函数。

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

**Scope & file ownership (when parallel or multi-agent):**
- **Owned**: `src/storage/workspace-view.ts`（新增共享只读结论摘要函数）、`src/core/agent-contract.ts`（扩展 `PeerAction` 的 `inspect_task` 与返回结构）、`src/core/home-orchestration-tools.ts`（升级 `list_tasks` 说明并新增只读 `inspect_task` 工具）、`src/core/workbench.ts`（路由 `list_tasks` 与 `inspect_task` 的只读投影）、相关测试文件（如 `test/home-handoff.test.ts` 与既有 `test/workspace.test.ts` / `test/contracts.test.ts`）。
- **Untouched**: `src/storage/store.ts`（不改 schema 版本）、`src/core/proactivity-*`、`src/electron/island-*`、`src/renderer/*`。

**Canonical contracts (when shared across tickets):**
```ts
// Shared read-only projection in src/storage/workspace-view.ts (reused by Ticket 03 ProactivityModule)
export type TaskArtifactRef = {
  kind: 'file' | 'screenshot' | 'report';
  name: string;
  relativePath: string | null;
  at: string;
};

export type TaskOutcomeSnapshot = {
  taskId: string;
  title: string;
  status: TaskStatus;
  archived: boolean;
  updatedAt: string;
  latestRunId: string | null;
  latestRunStatus: AgentTurn['status'] | null;
  outcomeSummary: string;           // bounded <= 400 chars: latest result / error / pending blocker
  pendingReason: string | null;     // pending Approval / Plan / Input summary, if any
  browserOutcomeUncertain: boolean;
  artifactCount: number;
  artifacts: TaskArtifactRef[];     // capped at 12 most recent
};

export function readTaskOutcome(
  store: Store,
  taskId: string,
  isSideEffectUncertain: SideEffectReview,
  options?: { queued?: boolean; maxSummaryChars?: number; maxArtifacts?: number },
): TaskOutcomeSnapshot;

// PeerAction extension in src/core/agent-contract.ts (.strict())
// { kind: 'inspect_task', taskId: string (uuid) }
```

- [ ] `list_tasks` 返回的每个非归档（及按 `includeArchived` 包含的）后台 `Task` 均附带精简 `outcomeSummary`（最新 `Run` 结论、报错或待处理 `Intervention` 原因，长度严格受控 ≤ 400 字）与 `artifactCount`，且始终过滤掉 `Home` 本身。
- [ ] `Home` 工具集暴露 `inspect_task(taskId)` 且**仅限 `Home`**（后台 `Task` 工具集与 `CapabilityHub` 写能力不受影响，绝不授予 `Home` 写入、命令或 MCP 权限）；传入合法 `taskId` 返回 `TaskOutcomeSnapshot`（含最新 `Run` 截断结论、阻塞 `Intervention` 原因、最近 `Artifact` 清单及可选已关联的活跃 `Commitment`/`Offer` 槽位，缺省为空数组）。
- [ ] 边界错误校验：传入不存在的 `taskId` 返回 `404 UserError`；传入 `Home` 自身的 `taskId` 拒绝返回 `400 UserError`；非法 UUID 或多余字段被 `.strict()` Zod schema 拒绝（`400`）；对从未运行过的 `Task` 返回 `latestRunId: null`、`outcomeSummary: '尚未执行'`、`artifacts: []`。
- [ ] 零副作用保证：调用 `list_tasks` 与 `inspect_task` 不创建 `Run`、不修改 `workspace_tasks`/`agent_turns`、不触发任何 `ModelInferencePort` 或 `Approval`。
- [ ] Verification commands pass:
  - `npm run check`
  - `node --test test/contracts.test.ts test/workspace.test.ts test/home-handoff.test.ts`
