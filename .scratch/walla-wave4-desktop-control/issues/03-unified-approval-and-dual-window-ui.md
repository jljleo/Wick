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

- [ ] `src/storage/domain.ts` 与 `src/storage/agent-store.ts`：`eventSchema` 严格校验可选 `approval` 字段并兼容历史不含 `approval` 的事件行；`AgentStore.pending()` 扫描 `json_type(data,'$.approval') IS NOT NULL`，且 `SCHEMA_VERSION` 保持 `8`。
- [ ] `src/storage/workspace-contract.ts` 与 `src/storage/workspace-view.ts`：`PendingAction` 与 `taskSummary`/`taskDetail` 暴露挂起中的 `approval`（仅当同一 `approvalId` 最新阶段为 `requested` 时待处理；`approved`/`rejected`/`cancelled` 均解除待处理）。
- [ ] `src/core/intervention-coordinator.ts`：`awaitApproval()` 暂停 Run 超时计时器、触发 `onWaiting(sessionId)` 释放执行槽、记录 `phase: 'requested'` 事件并挂起等待；`answerApproval()` 校验归属/可写态与 `approvalId`（不存在或已消费返回 `UserError` `404`/`409`），记录 `approved`/`rejected` 终态事件并一次性唤醒 waiter（拒绝时 resolve `{ approved: false }` 而非 reject 强杀 Task）。
- [ ] `src/core/intervention-coordinator.ts` 与 `src/core/workbench.ts`：应用崩溃/重启调用 `recover()` 时，对所有未决 `approval` 写入 `phase: 'cancelled'` 事件并清出待处理队列，绝不恢复执行；既有 `plan` 与 `user_input` 恢复行为保持不变。
- [ ] `src/core/intervention-coordinator.ts`：Run 被中止/暂停/删除时，`cancelPending()` 将未决 `approval` 写入 `phase: 'cancelled'` 并唤醒/拒绝对应 waiter，避免 Promise 悬挂泄漏。
- [ ] `src/electron/delivery-observer.ts`、`contract.ts`、`ipc-manifest.ts`、`ipc-actions.ts`：`tasks:approval` 经 Zod `.strict()` 校验注册且 `IPC_MANIFEST` 全通道双射通过；新增 `approval` 待处理项触发灵动岛紧急通知（Priority 4）。
- [ ] `src/renderer/store/app-store.ts`：`PendingInterventionItem` 纳入 `kind: 'approval'`，按 FIFO 顺序排队并暴露 `respondToTaskApproval` 动作。
- [ ] `src/renderer/companion/IslandApprovalCard.tsx` 与 `src/renderer/workbench/InterventionPanel.tsx`：正确渲染 `approval` 卡片（目标应用、动作摘要、目标元素、风险原因、「批准本次」Primary 按钮与「拒绝」Secondary 按钮，无任何“永久免批”选项），工作台主按钮遵循单一 Primary 层级规范。
- [ ] Verification commands pass:
  - `npm run check`
  - `npm run build`
  - `npm run test:ui -- test/ui/island-cards.test.tsx test/ui/workbench.test.tsx test/ui/app-store.test.tsx`
  - `node --test test/agent-store.test.ts test/workspace.test.ts test/electron-ipc-channels.test.ts`
