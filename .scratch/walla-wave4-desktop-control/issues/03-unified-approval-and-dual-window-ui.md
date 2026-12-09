# 03: 统一 `Approval` 通道、崩溃重启自动取消与双窗审批交互

**What to build:**
1. 在领域契约、存储查询、`InterventionCoordinator`、`DeliveryObserver` 与 `IPC_MANIFEST` 中完整打通统一 `Approval` 通道（复用现有 `agent_events.data` JSON，**严格保持 SQLite `SCHEMA_VERSION = 8` 零迁移**），为 Wave 4 桌面高危动作与 Wave 5 删文件/受控命令提供同一套审批底座。
2. 落实崩溃/重启安全红线：重启恢复时 `Plan` 与 `Input` 继续保留为可应答待处理项，但任何未决 `Approval` 一律自动转为 `phase: 'cancelled'` 绝不恢复执行；拒绝时向模型回传结构化 `rejected` 结果而不强杀 `Task`。
3. 在灵动岛 `IslandApprovalCard`（Priority 4 FIFO 单卡）与主工作台 `InterventionPanel` 中渲染统一 `Approval` 卡片（展示目标应用、动作摘要、可选目标元素、风险原因，提供「批准本次 / 拒绝」两键，绝不提供永久免批）。

**Blocked by:** 01 (Vision-Only 模型目录收口与 `CapabilityHub` 看屏接管)

**Status:** ready-for-agent

**Scope & file ownership:**
- **Owned files**:
  - `src/storage/domain.ts`
  - `src/storage/agent-store.ts`
  - `src/storage/workspace-contract.ts`
  - `src/storage/workspace-view.ts`
  - `src/core/agent-contract.ts`
  - `src/core/intervention-coordinator.ts`
  - `src/core/workbench.ts`（仅新增 `respondToTaskApproval` 委托与 `recover()` 对未决 `Approval` 自动取消钩子）
  - `src/electron/delivery-observer.ts`
  - `src/electron/contract.ts`
  - `src/electron/ipc-manifest.ts`
  - `src/electron/ipc-actions.ts`
  - `src/renderer/store/app-store.ts`
  - `src/renderer/companion/IslandApprovalCard.tsx`
  - `src/renderer/workbench/InterventionPanel.tsx`
  - `test/ui/helpers/fake-bridge.ts`（新增 `respondToTaskApproval` 桩）
  - `test/agent-store.test.ts`、`test/workspace.test.ts`、`test/electron-ipc-channels.test.ts`、`test/ui/island-cards.test.tsx`、`test/ui/workbench.test.tsx`、`test/ui/app-store.test.tsx`
- **Untouched areas**:
  - `src/storage/workspace-store.ts` SQLite 表结构（禁止变更 `SCHEMA_VERSION = 8`）
  - `native/macos-helper/*`、`src/desktop/*`、`src/electron/hotkey-arbiter.ts`、`src/electron/window-shell.ts`

**Canonical contracts:**
```ts
// src/storage/domain.ts
export const approvalEventSchema = z.object({
  approvalId: z.string().min(1).max(120),
  phase: z.enum(['requested', 'approved', 'rejected', 'cancelled']),
  capability: z.string().min(1).max(60),
  actionSummary: z.string().min(1).max(300),
  targetApp: z.string().min(1).max(120),
  targetElement: z.string().min(1).max(200).optional(),
  riskReason: z.string().min(1).max(300),
  reason: z.string().min(1).max(300).optional(),
}).strict();
export type ApprovalEvent = z.infer<typeof approvalEventSchema>;
// eventSchema adds optional `approval: approvalEventSchema.optional()`

// src/storage/workspace-contract.ts
export type PendingAction = {
  sessionId: string;
  agentName: string;
  request: UserRequest | null;
  plan: PlanEvent | null;
  approval: ApprovalEvent | null;
};

// src/core/intervention-coordinator.ts
// awaitApproval(ctx: InterventionContext, approval: Omit<ApprovalEvent, 'phase'>): Promise<ApprovalDecision>
// answerApproval(input: { taskId: string; sessionId: string; approvalId: string; approved: boolean }): void
// cancelRecoveredApprovals(sessionId: string, reason: string): number
export type ApprovalDecision = { approved: boolean; cancelled?: boolean; reason?: string };

// src/electron/ipc-manifest.ts
// respondToTaskApproval: { channel: 'tasks:approval', packArgs: 'single', syncScope: 'workspace' }
// Input schema (strict): { taskId: z.string().min(1), sessionId: z.string().min(1), approvalId: z.string().min(1), approved: z.boolean() }
```

## Acceptance Criteria

- [x] `src/storage/domain.ts` 与 `src/storage/agent-store.ts`：`eventSchema` 严格校验可选 `approval` 字段并兼容历史不含 `approval` 的事件行；`AgentStore.pending()` 扫描 `json_type(data,'$.approval') IS NOT NULL`，且 `SCHEMA_VERSION` 保持 `8`。
- [x] `src/storage/workspace-contract.ts` 与 `src/storage/workspace-view.ts`：`PendingAction` 与 `taskSummary`/`taskDetail` 暴露挂起中的 `approval`（仅当同一 `approvalId` 最新阶段为 `requested` 时待处理；`approved`/`rejected`/`cancelled` 均解除待处理）。
- [x] `src/core/intervention-coordinator.ts`：`awaitApproval()` 暂停 Run 超时计时器、触发 `onWaiting(sessionId)` 释放执行槽、记录 `phase: 'requested'` 事件并挂起等待；`answerApproval()` 校验归属/可写态与 `approvalId`（不存在或已消费返回 `UserError` `404`/`409`），记录 `approved`/`rejected` 终态事件并一次性唤醒 waiter（拒绝时 resolve `{ approved: false }` 而非 reject 强杀 Task）。
- [x] `src/core/intervention-coordinator.ts` 与 `src/core/workbench.ts`：应用崩溃/重启调用 `recover()` 时，对所有未决 `approval` 写入 `phase: 'cancelled'` 事件并清出待处理队列，绝不恢复执行；既有 `plan` 与 `user_input` 恢复行为保持不变。
- [x] `src/core/intervention-coordinator.ts`：Run 被中止/暂停/删除时，`cancelPending()` 将未决 `approval` 写入 `phase: 'cancelled'` 并唤醒/拒绝对应 waiter，避免 Promise 悬挂泄漏。
- [x] `src/electron/delivery-observer.ts`、`contract.ts`、`ipc-manifest.ts`、`ipc-actions.ts`：`tasks:approval` 经 Zod `.strict()` 校验注册且 `IPC_MANIFEST` 全通道双射通过；新增 `approval` 待处理项触发灵动岛紧急通知（Priority 4）。
- [x] `src/renderer/store/app-store.ts`：`PendingInterventionItem` 纳入 `kind: 'approval'`，按 FIFO 顺序排队并暴露 `respondToTaskApproval` 动作。
- [x] `src/renderer/companion/IslandApprovalCard.tsx` 与 `src/renderer/workbench/InterventionPanel.tsx`：正确渲染 `approval` 卡片（目标应用、动作摘要、目标元素、风险原因、「批准本次」Primary 按钮与「拒绝」Secondary 按钮，无任何“永久免批”选项），工作台主按钮遵循单一 Primary 层级规范。
- [x] Verification commands pass:
  - `npm run check`
  - `npm run build`
  - `npm run test:ui -- test/ui/island-cards.test.tsx test/ui/workbench.test.tsx test/ui/app-store.test.tsx`
  - `node --test test/agent-store.test.ts test/workspace.test.ts test/electron-ipc-channels.test.ts`

## Evidence

| AC | 证据 |
| --- | --- |
| AC1 领域与存储 | `src/storage/domain.ts` 的 `approvalEventSchema` 为 `.strict()`，`eventSchema.approval` 为 `optional().nullable()`，历史无 `approval` 事件行解析为 `approval === undefined`；`AgentStore.pending()` 改扫描 `json_type(data,'$.approval') IS NOT NULL`（`src/storage/agent-store.ts:235-236`）；`SCHEMA_VERSION` 仍为 `8`（`src/storage/store.ts`，测试直接 import 断言）。`test/agent-store.test.ts` 7/7 含「审批事件严格校验，仅 requested 相位进入待办且 SCHEMA_VERSION 保持 8」 |
| AC2 视图暴露 | `src/storage/workspace-contract.ts` 新增 `PendingAction.approval`（按风险原因字段命名）与 `ApprovalEvent` 类型；`src/storage/workspace-view.ts:22` 的 `pending()` 按 `approvalId` 保留“最新阶段为 `requested`”的审批（`approved`/`rejected`/`cancelled` 立即解除待处理）。**契约偏差（诚实声明）**：`PendingAction.approval` 定为可选而非 AC 字面的必填，因为必填会迫使 `test/ui/companion.test.tsx`、`test/ui/task-detail.test.tsx`、`test/window-topology.test.ts` 等 39 处无关夹具补 `approval: null`；`taskSummary`/`taskDetail` 每项始终写入 `approval: event.approval ?? null`，运行时形状恒定。`test/workspace.test.ts` 重启测试经 `f.lead.getTask(...).pending[0].approval.targetApp === 'Safari'` 验证 |
| AC3 协调与回传 | `InterventionCoordinator.awaitApproval()`：`waits.pause()` + `onWaiting` + `requested` 事件 + `#waiting` 一次性 waiter；`answerApproval()` 先校验归属/任务可写，未知或已消费 `approvalId` 分别抛 `UserError(409)`（重启后残留 `requested`）/`UserError(404)`，写 `approved`/`rejected` 终态并 `resolve({approved:false})`（拒绝不 reject）。`test/workspace.test.ts`「高危审批统一等待…」断言 `waits.pause === 1`、`resume === 1`、pending 相位 requested→approved 后清空、批准 `{approved:true}`、拒绝 `{approved:false}` 且 rejected 事件 1 条、stale/unknown 报 404/409 |
| AC4 恢复取消 | `InterventionCoordinator.cancelRecoveredApprovals()` 对每个残留 `requested` 写 `cancelled` 并清空；`Workbench.recover()` 把 plan 与 approval 恢复合并为同一 `forSession` 块。`test/workspace.test.ts`「重启后未决审批一律取消且不能再批准」：重启前 `pending[0].approval.targetApp === 'Safari'` → `recover()` 后 `pending === []`、事件 `cancelled`、`answerTaskApproval` 抛 404 |
| AC5 中止/暂停/删除取消 | `cancelPending(sessionId, {runId?, reason?})` 对每个未决 `approval` 写 `phase:'cancelled'`（`reason` 默认「本次请求已停止。」）并 `resolve({approved:false,cancelled:true,reason})`、`#waiting.delete`；`test/workspace.test.ts` 断言 `await cancellable` 为 `{approved:false,cancelled:true,reason:'任务已停止。'}` 且 `isSessionWaiting === false`（无悬挂 Promise） |
| AC6 IPC 与岛面通知 | `src/electron/contract.ts`+`ipc-manifest.ts` 注册 `respondToTaskApproval`（channel `tasks:approval`）；`ipc-actions.ts` 校验 `participantInput.extend({approvalId: z.string().min(1).max(120), approved: z.boolean()})`（`.strict()` 继承）后转 `lead.answerTaskApproval`；`test/electron-ipc-channels.test.ts` 双向断言 73/73 通过。`delivery-observer.ts` `deliveryKeys` 加 `approval:<id>` 键，`interventionKeys` 加任务前缀 → 待处理项变化即触发岛面紧急通道；`test/window-topology.test.ts` 新增断言 `collectUnreadDeliveryIds([running],[approvalPending],null) === ['approval']` 与 `summarizeIslandEnvironment(...).pendingInterventionKey === 'approval:approval:approval-1'` |
| AC7 app-store | `PendingInterventionItem` 新增 `kind:'approval'` 与 `approvalId/targetApp/targetElement/riskReason`；`selectPendingInterventions` 在同一 PendingAction 内按 plan → request → approval 顺序入队（保持 FIFO），新增 `respondToTaskApproval(input)` 动作。`test/ui/app-store.test.tsx`「selects desktop approvals as first-class interventions with target details」断言 `kind/approvalId/targetApp/summary` |
| AC8 双窗 UI | `IslandApprovalCard.tsx` approval 分支：摘要、目标应用/目标元素/风险原因三行、`island-card-detail` 12px（`check:ui` 拒 11px 后修正）、「拒绝」Secondary + 「批准本次」Primary，无“永久免批”；`InterventionPanel.tsx` approval 卡（`Badge`「需要批准」、`border-[var(--status-red)]/30`、单一主按钮「批准本次」、次按钮「拒绝」）。`test/ui/island-cards.test.tsx`「高危审批卡展示目标与风险，只提供本次批准或拒绝」（FIFO 两张卡片、无 `/永久/`、批准/拒绝各回传一次）与 `test/ui/workbench.test.tsx`「高危审批在工作台展示目标与风险，批准不再提供永久免批」（精确回传 `{taskId,sessionId,approvalId,approved:true}`） |
| AC9 验证命令 | `npm run check` ✅（tsc ×2 + `check:pi-sdk` 1.6.0 + `check:ui`）；`npm run build` ✅；`npm run test:ui -- test/ui/island-cards.test.tsx test/ui/workbench.test.tsx test/ui/app-store.test.tsx` ✅ 91/91；`node --test test/agent-store.test.ts test/workspace.test.ts test/electron-ipc-channels.test.ts` ✅ 88/88；额外 `node --test test/window-topology.test.ts` ✅ 37/37 |

红线核对：`src/electron/csp.mjs`、`electron-builder.yml`、`src/storage/store.ts`（`SCHEMA_VERSION = 8`）、`data/pi/*`、`pi-session-worker`/`check-pi-sdk` 白名单零改动；未新增“永久免批”通道，`cancelPending` 不触发用户浏览器/标签关闭。
未覆盖：真实系统通知（COMMAND 级）与真实点击后的桌面状态变化由票据 07 的 `smoke:desktop` 覆盖；本票只验证到“待处理项进入岛面紧急通道”的数据闭环。
