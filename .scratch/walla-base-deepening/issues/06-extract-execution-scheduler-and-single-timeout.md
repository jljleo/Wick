# 06: 抽出 ExecutionScheduler、收口单一超时并修复空闲锁

**What to build:** 抽出 `ExecutionScheduler` `deep` `module`，统一承担 `Run` 串行互斥、常驻 Worker 池管理与全系统唯一的权威 `timeoutMinutes` + 等待暂停计时器；删除 `resident-worker.ts` 与 `pi-session.ts` 中的两套重复计时器；解耦 `PiHost` ↔ `Workbench` 循环锁，修复空闲常驻 Worker 长期存活导致模型配置与供应商刷新被误锁的缺陷。

**Blocked by:** 03: 拆分双 Pi Worker 入口并收口 SkillRegistry, 04: 抽出统一 InterventionCoordinator, 05: 建立 CapabilityHub 并将浏览器迁为首个 adapter

**Status:** ready-for-agent

**Scope & file ownership:**
- Owned: `src/core/execution-scheduler.ts` (new), `src/core/workbench.ts`, `src/pi/pi-host.ts`, `src/pi/resident-worker.ts`, `src/pi/pi-session.ts`, `src/electron/main.ts`, `src/electron/ipc-actions.ts`, `test/workspace.test.ts`, `test/pi-host.test.ts`, `test/pi-session.test.ts`, `test/chat-lifecycle.test.ts`
- Untouched: `src/renderer/`、`src/storage/`、`src/browser/`、`src/electron/preload.ts`

**Canonical contracts:**
- `ExecutionScheduler`（`src/core/execution-scheduler.ts`）：
  - `hasRunningRun(): boolean`：仅在存在真实执行中（`running` / `stopping`）的 `Run` 时返回 `true`，空闲缓存的常驻 worker 进程返回 `false`；
  - `runTurn(...)`：执行单任务互斥检查、确保/复用常驻会话进程、安装**唯一权威的 `timeoutMinutes` 计时器**（当 `InterventionCoordinator.isSessionWaiting(sessionId)` 变为 `true` 时暂停计时，恢复时重计，超时触发取消信号）；
  - `recycleIdle()` / `terminateSession(sessionId, reason)` / `shutdown()`：统一管理常驻进程池回收与退出清理。
- `PiHost` 配置锁契约：`PiHost` 接收窄状态信号 `hasActiveExecution: () => boolean`（绑定到 `ExecutionScheduler.hasRunningRun()`），不再依赖 `Workbench.isBusy()`（原空闲常驻进程数量不得阻塞 `selectModel`、`refreshProviders`、`connectProvider`、`disconnectProvider`）。

- [ ] `src/pi/resident-worker.ts` 与 `src/pi/pi-session.ts` 中的重复 `timeoutMinutes` 计时器及 `humanWaiting` 判断逻辑已彻底删除，仅保留响应宿主 `abort` 信号的中止能力。
- [ ] `Workbench.#hasExecuting`、`#active`、`#residents` 与 `isBusy()` 的重复调度职责由 `ExecutionScheduler` 统一接管。
- [ ] 新增集成回归测试：某 `Task` 的 `Run` 完成后常驻 Worker 进程仍保持存活（`idle`）时，调用 `PiHost.configure` / `refresh` / `selectModel` 不再返回 `409 locked`，而当存在真实活跃 `Run` 时仍按预期锁定。
- [ ] 单测验证：当 `InterventionCoordinator` 进入 `initial`/`material` `Plan` 或 `Input` 等待时，唯一权威超时计时器暂停且不会误杀等待中的 `Run`；应答恢复后计时继续并在超时后正确中止 `Run`。
- [ ] Verification commands pass: `npm run check && npm run build && npm test`
