# 02: Track 1 — Core 引擎、Storage 存储与 Screen 生命周期修复

**What to build:** 修复 Core 与 Storage 层的 P1/P2 及轻量 W3+ 项：将 `contextPrompt` 独立传递至 `ExecutionScheduler`/`resident`；消除 `abortWaiting` 与 `ScreenCapability.consumeForRun` 并发写盘删图竞态及 `consumed.event` 过早落库死图问题；`deleteTask` 隔离清理 `browser-tasks/<sessionId>/` 并做孤儿清扫与原子回滚；`#evictOldestIdle` 复用 `#exitAgentForSession(sessionId, 'idle')`；修复 `recoverAgentProcess` POSIX 进程标识、`submit_plan` `minor` 假待办与未提交先突变；实现 `InterventionCoordinator` `!live` 同事务建 Turn、流式 JSONL 读取突破 512 MiB 上限、`taskSummary.action` 诚实展示失败/中止/中断文案、`PRAGMA busy_timeout=5000` / `synchronous=NORMAL`、`isTransaction` 回滚守卫、脱敏日志 `0o600` 及 `Workbench.shutdown()` 释放 `ScreenCapability`。

**Blocked by:** 01

**Status:** done

**Item IDs covered:** `[S01-3+S02-5]` (Core 侧), `[S02-3+S06-5]`, `[S03-2+S01-5(attr)]` (Storage 侧), `S02-1`, `S02-2`, `S02-4`, `S02-6`, `S02-7` (POSIX/macOS), `S02-8`, `S02-9`, `S02-11`, `S02-12`, `S02-13`, `S03-1`, `S03-3`, `S03-4`, `S03-6`, `S03-8`, `S03-9`, `S03-10` (轻量 `targetVersion`), `S06-15` (轻量 `dispose/shutdown`)

**Scope & file ownership:**
- **Owned files/dirs:** `src/core/execution-scheduler.ts`, `src/core/workbench.ts`, `src/core/intervention-coordinator.ts`, `src/core/task-interaction.ts`, `src/core/process.ts`, `src/core/logging.ts`, `src/screen/screen-capability.ts`, `src/storage/store.ts`, `src/storage/agent-store.ts`, `src/storage/workspace-store.ts`, `src/storage/workspace-view.ts`, `src/storage/workspace-contract.ts`, `src/storage/domain.ts`, `src/storage/saved-session-usage.ts` (+ 按需共享 DB helper `src/storage/db-helpers.ts`), `src/electron/ipc-actions.ts` (仅复用 `taskTitleSchema`), `test/workspace.test.ts`, `test/agent-store.test.ts`, `test/workspace-store.test.ts`, `test/store-upgrade.test.ts`, `test/screen-capability.test.ts`, `test/process.test.ts`, `test/logging.test.ts`, `test/pi-settings.test.ts`
- **Untouched areas:** SQLite 保持 `SCHEMA_VERSION = 8`；不改 `S02-14` (`Workbench` 架构拆分)、`S03-5` (N+1 批量优化)、`S02-10` (`ExecutionScheduler.resume` 剩余预算)、`S03-7` (`byTask` 标题同步)、`S02-7` Windows 分支

**Canonical contracts:**

```ts
// src/core/execution-scheduler.ts -> ExecutionScheduler.start(...)
start(input: {
  sessionId: string;
  runId: string;
  text: string;
  contextPrompt?: string;
  handlers: ...;
}): ...

// src/screen/screen-capability.ts
dispose(): void // 清空定时器并清空 #staged
shutdown(): void // 同 dispose，供 Workbench.shutdown() 调用
```

**Acceptance criteria:**
- `[S01-3+S02-5]`：`Workbench.#sendMessage` 不再将 `contextPrompt` 拼入 `turn.text`，而是独立透传给 `ExecutionScheduler.start` 与 `entry.process.run`。
- `[S02-3+S06-5]` & `S02-4`：`abortWaiting` 不并发触发 `ScreenCapability.restoreOnAbort`；`ScreenCapability` 对同一 `runId` 的 `consumeForRun` 与 `restoreOnAbort` 串行互斥并在写盘循环前后校验 `run.signal.aborted`；`consumed.event` 在 `settled.then` 通过 `signal.throwIfAborted()`、回复非空校验与交付截屏后随 `screen.commit(turn.id)` 一并落库；`S01-4(3)` 截断失败时保留 `partialText` 为 `'assistant'` 消息并另写 `'system'` 错误提示。
- `S02-1`：`deleteTask` 隔离区同时覆盖 `sessions/<sessionId>/` 与 `browser-tasks/<sessionId>/`（含 `browser-*.png`）；`rollback()` 仅在全部还原成功时删除隔离区；`Workbench.recover()` 清理遗留 `.delete-quarantine/`。
- `S02-2`, `S02-11`, `S02-12`：`#evictOldestIdle` 通过 `#exitAgentForSession(sessionId, 'idle')` 保留 `#residents` 直到 `onExit` 清理并可被 `shutdown()` 等待；`#ensure` 启动失败且 `close()` 未确认时标 `closing = true`；`#probeLingering` 捕获异常、校存在性/关闭标志并在 `shutdown()` 等待完成。
- `S02-6`, `S02-8`, `S02-9`：`!live` 恢复回答在同一 SQLite 事务内写入终态协同事件与新 `startTurn` 后再调度 Run；`submit_plan` 对 `minor` 修订不提前发 `phase: 'proposed'`，且仅在 `execute()` 成功后提交 `planId`/`revision`。
- `S02-7`, `S02-13`, `S06-15`：`recoverAgentProcess` 匹配 `--goallead-agent`、`ps` 失败复查 `ESRCH`、不再因无参数回显误判 `Electron Helper` 已死；`logging.ts` 深度递归脱敏及复用 `redact()` 并确保文件 `0o600`；`Workbench.shutdown()` 调用 `this.#screen?.shutdown()`。
- `S03-1`, `[S03-2]`, `S03-3`, `S03-4`, `S03-6`, `S03-8`, `S03-9`, `S03-10`：流式分块解析 JSONL 支持 >512 MiB 会话且兼容 `\r\n`/空行并同步 `assistant` 模型归属；`taskSummary.action` 优先展示失败/停止/中断原因；`Store` 打开设置 `busy_timeout=5000`、`synchronous=NORMAL` 并校验 `Number.isInteger(targetVersion) && targetVersion >= 1`；所有 `ROLLBACK` 检查 `db.isTransaction`；`finishTurn` 找不到 Run 抛 `404 UserError`；`messageSchema` 加 `.strict()`、`eventSchema.text` 加 `.max(16000)`、usage 字段加 `.nonnegative()`、统一复用 `taskTitleSchema`。

**Verification commands:**
- `node --test test/workspace.test.ts test/agent-store.test.ts test/workspace-store.test.ts test/store-upgrade.test.ts test/screen-capability.test.ts test/process.test.ts test/logging.test.ts`
- `npm run check`
