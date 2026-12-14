# 03: 一次性 `Commitment` 全链路、`ProactivityScheduler` 与宿主闭环

**What to build:** 把 `ProactivityModule` 真实接入 `Home`、`Workbench`、`CognitionIdleScheduler` 与 Electron 宿主：在 `Home` 独占暴露 `manage_commitment`（创建/取消一次性守约、拒周期任务）；细化 `SystemPowerPort` 区分 `suspend` / `unlock` / `user_active`（禁用 `powerSaveBlocker`）；落地 `ProactivityScheduler`（30s 轻量巡检、启动与 `unlock` 零调用复核、宿主串行队列、休眠/退出即时中止且不污染未完成守约）；打通到期守约确定性只读取材（关联 `Task` 结论 + 合规本地只读文件）、`TaskSettled` 与 `DreamerCandidates`（在现有 Dreamer JSON 中顺带输出，零额外调用），以及声明式 `.strict()` `proactivity:*` IPC 与 `Offer.accept` 经 `Workbench` 执行（100% 保留 `Approval` 红线）。

**Blocked by:** 01 (`Home` 晨间交接只读底座), 02 (`ProactivityModule` 核心域、`v9 → v10` 增量迁移与门禁记账底座)

**Status:** ready-for-agent

**Scope & file ownership (when parallel or multi-agent):**
- **Owned**: `src/core/cognition-contract.ts`（`SystemPowerPort` 事件细化与 `dreamerOutputSchema` 可选 `proactiveCandidates`）、`src/core/cognition-module.ts`（返回可选 `proactiveCandidates`）、`src/core/home-orchestration-tools.ts`（新增 `manage_commitment`）、`src/core/agent-contract.ts`（`manage_commitment` `PeerAction`）、`src/core/workbench.ts`（`Home` 路由 `manage_commitment` + 发出 `TaskSettled` 回调）、`src/electron/power-adapter.ts`（区分 `suspend`/`unlock`/`user_active`）、`src/electron/proactivity-scheduler.ts`（新建）、`src/electron/cognition-scheduler.ts`（转发 `proactiveCandidates`）、`src/electron/ipc-manifest.ts` / `src/electron/ipc-actions.ts` / `src/electron/host-app.ts`（仅 `proactivity:*` 命名空间与 `ProactivityScheduler` 生命周期装配）、`test/proactivity-host-ipc.test.ts`、`test/proactivity-scheduler.test.ts`。
- **Untouched**: `src/electron/island-machine.ts`、`src/electron/delivery-observer.ts`、`src/electron/window-topology.ts`、`src/renderer/*`、`src/mcp/*`。

**Canonical contracts (when shared across tickets):**
```ts
// SystemPowerPort refinement in src/core/cognition-contract.ts (backward-compatible)
export type PowerInterruptReason = 'suspend' | 'unlock' | 'user_active';
export interface SystemPowerPort {
  snapshot(): SystemPowerSnapshot;
  onInterrupt(listener: (reason: PowerInterruptReason) => void): () => void;
}

// Declarative IPC namespace in src/electron/ipc-manifest.ts (all .strict())
// proactivity:state            () -> ProactivitySnapshot
// proactivity:settings:update  (patch) -> ProactivitySettings
// proactivity:commitment:cancel ({ commitmentId: uuid }) -> ProactivitySnapshot
// proactivity:offer:respond    ({ offerId: uuid, action: OfferResponseAction }) -> { snapshot: ProactivitySnapshot; outcome: OfferHostOutcome }
// proactivity:mute:create      ({ scopeKind, scopeKey, label, durationHours? }) -> ProactivitySnapshot
// proactivity:mute:revoke      ({ muteId: uuid }) -> ProactivitySnapshot
// Event: proactivity:changed   -> ProactivitySnapshot

// Host scheduler hook extended by Ticket 04 for external MCP source polling
export interface ProactivityScheduler {
  start(): void;
  tick(): Promise<void>;
  notifyUnlock(): Promise<void>;
  notifyTaskSettled(taskId: string, runId: string): void;
  notifyDreamerCandidates(candidates: DreamerProactiveCandidate[]): void;
  notifySuspend(): void;
  stop(): Promise<void>;
}
```

- [ ] **`Home` 独占 `manage_commitment`**：仅 `Home` 可调用 `manage_commitment(create | cancel)`，后台 `Task` 不可见；提交周期性表达（如 `recurrence` 或非一次性窗口）返回 `400 UserError` 并说明仅支持一次性守约；合法创建后写入 `commitments` 且重启后仍可查。
- [ ] **到期守约确定性只读取材**：`CommitmentDue` 支持读取关联 `Task` 的 `readTaskOutcome` 及 `entityRefs` 中合规本地只读文件（严格过现有 `PathBoundaryGuard`，拒绝 `.env` / 凭据黑名单 / 符号链接逃逸，不可读直接给 `evidence.readable = false` 转 `unverifiable`），绝不启动写工具或后台 `Task`。
- [ ] **电源事件与调度并发安全**：`ElectronPowerAdapter` 将 `resume` / `unlock-screen` 发为 `'unlock'`、`suspend` / `shutdown` 发为 `'suspend'`、`user-did-become-active` 发为 `'user_active'`（现有 `CognitionIdleScheduler` 对 `'unlock'` 与 `'user_active'` 均按打断处理，不破坏阶段 A 测试，严禁 `powerSaveBlocker`）；`ProactivityScheduler` 串行队列执行评估；`suspend` 或 `HostApp.shutdown()` 立即 abort 在途推理且**不改写未完成守约的 `pending` 状态**；启动与 `unlock` 触发零模型调用的 `SystemUnlocked` 复核。
- [ ] **`DreamerCandidates` 零额外调用接线**：`Dreamer` 单次 JSON 输出允许可选 `proactiveCandidates`（≤3 条），不增发第二次 Dreamer 请求；提交后由 `CognitionIdleScheduler` 转发给 `ProactivityScheduler`，默认档位 A 在首关丢弃（0 模型调用），显式开启后才走 4 道门禁评估。
- [ ] **`Offer.accept` 安全闭环与 `.strict()` IPC**：`proactivity:offer:respond` 收到 `accept` 后，只读动作返回导航结果，执行动作经 `Workbench` 路由到 `Home` 或目标 `Task` 发起正常 `Run`，且触发受控写入/命令/MCP 写调用时 **100% 沿用 `InterventionCoordinator` `Approval` 红线**；所有 `proactivity:*` IPC 拒绝未声明额外字段（`.strict()`），并在 `test/electron-ipc-channels.test.ts` 中通过清单一致性断言。
- [ ] Verification commands pass:
  - `npm run check`
  - `node --test test/electron-ipc-channels.test.ts test/cognition-host-ipc.test.ts test/cognition-integration.test.ts test/proactivity-scheduler.test.ts test/proactivity-host-ipc.test.ts`
