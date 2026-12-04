# 04: 抽出统一 InterventionCoordinator

**What to build:** 将散落在 `Workbench` 内的 `Plan`（`initial` / `minor` / `material`）与 `Input`（`user_input`）挂起、应答、幂等校验、取消清理与崩溃恢复逻辑收口为独立 `deep` `InterventionCoordinator` module，并在其内部状态机预留 `Approval` 分支以直接承接 Phase 2 `ADR-0002` 审批闸门。

**Blocked by:** 02: 清除零生产者旧 event.browser 死分支

**Status:** ready-for-agent

**Scope & file ownership:**
- Owned: `src/core/intervention-coordinator.ts` (new), `src/core/workbench.ts`, `src/core/task-interaction.ts`, `test/workspace.test.ts`, `test/chat-lifecycle.test.ts`
- Untouched: `src/browser/`、`src/pi/`、`src/electron/`、`src/storage/`、`src/renderer/`

**Canonical contracts:**
- `InterventionKind = 'plan' | 'user_input' | 'approval'`（Phase 2 前 `approval` 作为受控预留分支，仅在内部状态机建模与校验，暂不暴露新 IPC）。
- `InterventionCoordinator` 核心职责接口：
  - 挂起注册与等待：`awaitPlan(ctx, plan)`（`plan.change === 'minor'` 自动落库并立即返回 `accepted: true`；其余写入 `requested/proposed` 事件并阻塞等待应答或中止）与 `awaitUserInput(ctx, request)`；
  - 人工应答：`answerPlan({ taskId, sessionId, planId, revision, accepted })` 与 `answerRequest({ taskId, sessionId, requestId, answer })`（校验归属、状态、`planId`/`revision`/`requestId` 匹配及 `Task` 未暂停，不匹配抛 404/409）；
  - 生命周期清理：`rejectSession(sessionId, reason)`（暂停/取消/退出/Run 结束时统一拒绝挂起 Promise 并追加 `cancelled`/`rejected` 终态事件）、`cancelRecoveredPending(sessionId, reason)`（崩溃恢复时清零持久化遗留 pending）；
  - 状态查询：`isSessionWaiting(sessionId): boolean`（供调度层计时器暂停判断与协调层复用）。

- [ ] `Workbench` 内原 `#waiting`、`#pending` Map 及 `respondToPlan` / `respondToRequest` / `#rejectWaiting` / `#cancelPending` 逻辑全部迁入 `InterventionCoordinator`，`Workbench` 仅通过其外部 `interface` 委托。
- [ ] `plan.change === 'minor'` 不阻塞且不触发 `isSessionWaiting(sessionId)` 为 `true`；`initial` / `material` 计划与 `user_input` 请求在阻塞期间使 `isSessionWaiting(sessionId)` 返回 `true`，应答或取消后恢复 `false`。
- [ ] 错误的 `planId`、`revision` 冲突、`requestId` 不匹配以及对 `paused` 状态 `Task` 提交应答时均返回与原行为一致的 404 / 409 `UserError`。
- [ ] 任务暂停（`pause`）、取消（`cancel`）、退出（`exit`）与启动崩溃恢复（`recover`）均正确清理所有挂起请求并保持持久化事件一致。
- [ ] Verification commands pass: `npm run check && node --test test/workspace.test.ts test/chat-lifecycle.test.ts && npm test`
