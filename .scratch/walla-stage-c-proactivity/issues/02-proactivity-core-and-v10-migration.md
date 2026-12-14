# 02: `ProactivityModule` 核心域、`v9 → v10` 增量迁移与门禁记账底座

**What to build:** 落地阶段 C 核心持久化与零 Electron 依赖的 `ProactivityModule`：执行纯增量 SQLite `v9 → v10` 迁移（新增 `commitments`、`proactive_offers`、`proactive_mutes` 三表，`data/pi/*` 与 `usage_records` 零损）、独立 `data/proactivity-settings.json` 原子偏好存储、拓宽 `ModelInferencePort` 支持 `proactivity:gate` 独立用量记账，并完整实现 4 个公共接口（4 道确定性门禁、每日推理上限、一次性 `Commitment` 校验与休眠过期、结构化 `Offer` 失效撤回、`dismissOnce` 指纹抑制、`ignore` 与 `Mute Rule` 隔离、`accept` 产出 `dispatchIntent`）。

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

**Scope & file ownership (when parallel or multi-agent):**
- **Owned**: `src/storage/proactivity-store.ts`（新建）、`src/storage/store.ts`（`SCHEMA_VERSION = 10` 与 `migrateV9ToV10`）、`src/storage/workspace-store.ts`（支持 `'proactivity:gate'` 合成 `session_id` 记账）、`src/core/cognition-contract.ts`（拓宽 `ModelInferencePort.completeJson.usageTag`）、`src/pi/pi-host.ts`（放行 `'proactivity:gate'` 用量归属）、`src/core/proactivity-contract.ts`（新建）、`src/core/proactivity-settings.ts`（新建）、`src/core/proactivity-module.ts`（新建）、`test/storage-v9-fixture.ts`（新建或扩展升级测试）、`test/store-upgrade.test.ts`、`test/proactivity-storage.test.ts`、`test/proactivity-module.test.ts`。
- **Untouched**: `src/electron/*`、`src/renderer/*`、`src/core/home-orchestration-tools.ts`、`src/storage/workspace-view.ts`。

**Canonical contracts (when shared across tickets):**
```ts
// Widened ModelInferencePort in src/core/cognition-contract.ts
export type ModelUsageTag = 'cognition:dreamer' | 'proactivity:gate';

// src/core/proactivity-settings.ts (persisted atomically at data/proactivity-settings.json, mode 0o600, version: 1)
export type ProactivityTier = 'A' | 'B';
export type McpProactiveSourceConfig = {
  id: string;
  serverId: string;
  toolName: string;
  arguments: Record<string, unknown>;
  category: string;
  label: string;
  enabled: boolean;
  pollIntervalMinutes: number; // min 15, default 30
};
export type ProactivitySettings = {
  version: 1;
  enabled: boolean;                 // default true
  tier: ProactivityTier;            // default 'A'
  sources: {
    internalTasks: boolean;         // default true
    commitments: boolean;           // default true
    dreamerCandidates: boolean;     // default false (Tier A)
    externalMcp: boolean;           // default false (Tier A)
  };
  maxGateCallsPerDay: number;       // default 12, range 0..100
  mcpSources: McpProactiveSourceConfig[]; // max 10
};

// src/core/proactivity-contract.ts
export type CommitmentStatus = 'pending' | 'resolved_silently' | 'offered' | 'unverifiable' | 'expired_missed' | 'cancelled';
export type OfferStatus = 'active' | 'accepted' | 'dismissed' | 'withdrawn' | 'expired';
export type OfferInvalidation = {
  expiresAt: string;
  boundTaskId?: string | null;
  boundRunId?: string | null;
  boundAttentionId?: string | null;
  boundCommitmentId?: string | null;
};
export type OfferAction = {
  id: string;
  label: string;
  kind: 'open_workbench' | 'dispatch_home' | 'dispatch_task';
  taskId?: string | null;
  prompt?: string | null;
};
export type OfferDispatchIntent =
  | { kind: 'open_workbench'; taskId: string; offerId: string; actionLabel: string }
  | { kind: 'dispatch_home' | 'dispatch_task'; taskId?: string; prompt: string; sourceOfferId: string; actionLabel: string };

export type ProactivityTrigger =
  | { kind: 'TaskSettled'; taskId: string; runId: string; title: string; status: string; outcomeSummary: string; pendingReason: string | null; evidenceFingerprint: string; category?: string }
  | { kind: 'SystemUnlocked' }
  | { kind: 'CommitmentDue'; commitmentId: string; evidence: { readable: boolean; summary?: string; reason?: string; fingerprint?: string } }
  | { kind: 'DreamerCandidates'; candidates: Array<{ category: string; title: string; reason: string; evidenceRef?: string; fingerprint: string }> }
  | { kind: 'ExternalFacts'; sourceId: string; category: string; label: string; summary: string; fingerprint: string };

export type OfferResponseAction =
  | { kind: 'accept'; actionId: string }
  | { kind: 'refine'; actionId?: string }
  | { kind: 'ignore' }
  | { kind: 'dismissOnce' }
  | { kind: 'muteCategory'; scopeKind: 'category' | 'entity'; scopeKey: string; label: string; durationHours?: number | null };

export interface ProactivityModule {
  registerCommitment(input: RegisterCommitmentInput): { commitment: CommitmentRecord };
  evaluateTrigger(trigger: ProactivityTrigger, signal?: AbortSignal): Promise<EvaluateTriggerResult>;
  respondToOffer(id: string, action: OfferResponseAction): RespondToOfferResult;
  listActiveState(): ProactivityActiveState;
}
```

- [ ] **SQLite `v9 → v10` 纯增量迁移**：全新库建 `user_version = 10`；已有 v9 库在单事务内仅 `CREATE TABLE IF NOT EXISTS` / `CREATE INDEX IF NOT EXISTS` 新增 `commitments`、`proactive_offers`、`proactive_mutes` 并执行 `PRAGMA foreign_key_check`，零重建旧表；`user_version > 10` 拒绝打开返回 `409 UserError`；既有任务、记忆、`data/pi/*` 与 `usage_records` 行数与内容零变化。
- [ ] **`ProactivityPreferences` 原子读写**：首次写入 `data/proactivity-settings.json` 使用同目录临时文件 + `rename` + `0o600`；损坏 JSON 保留原文件并抛结构化错误；默认值为档位 `A`、`dreamerCandidates: false`、`externalMcp: false`、`maxGateCallsPerDay: 12`、`mcpSources: []`；超过 10 条 `mcpSources` 或 `pollIntervalMinutes < 15` 被 `.strict()` schema 拒绝。
- [ ] **`registerCommitment` 一次性校验**：缺少有效 ISO `checkAt`/`expiresAt`、或 `expiresAt <= checkAt`、或包含周期/cron 字段时拒绝返回 `400 UserError`；合法守约跨重启持久化并出现在 `listActiveState().activeCommitments`。
- [ ] **4 道确定性门禁 0 模型调用不变量**：在内存 SQLite + 假 `ClockPort` + 假 `ModelInferencePort` 下断言：① 档位 A 关闭的 `DreamerCandidates` / `ExternalFacts`、② 命中未过期 `Mute Rule` 的触发、③ 重复/未变化 `evidenceFingerprint` 的 `dismissOnce` 事件、④ 超过 `expiresAt` 的休眠超期 `Commitment`、⑤ `SystemUnlocked` 触发、⑥ `enabled: false` 全局关闭、⑦ 已达每日 `maxGateCallsPerDay` 上限——全部产出 **0 次模型调用、0 条新 `Offer`**（其中休眠超期守约确定性转 `expired_missed`）。
- [ ] **`CommitmentDue` 三态收敛与预算归属**：`evidence.readable === false` 时直接标 `unverifiable`（0 次模型调用，绝不标已解决）；可读时仅调用 1 次 `completeJson`（`usageTag: 'proactivity:gate'`）按结果转 `resolved_silently`（静默归档）、`offered`（产出带 1–2 动作与结构化 `invalidation` 的 `Offer`）或 `unverifiable`；模型调用失败同样计入当日尝试上限防重试风暴；`usage_records` 以 `session_id = 'proactivity:gate'` 记账且 `byTask.available = false`。
- [ ] **结构化 `invalidation` 与 `respondToOffer` 5 动作契约**：关联 `Task` 开启新 `Run`/归档/删除、或关联 `Attention` 解决/取消、或关联 `Commitment` 取消/过期、或过 `expiresAt` 时，下一次 `evaluateTrigger`/`listActiveState` 确定性撤回该 `Offer`；`ignore` 不写 `proactive_mutes` 且保留于活跃列表；`dismissOnce` 仅抑制同指纹直到新指纹出现；`muteCategory` 写 `proactive_mutes`（24h 到期自动失效或持久直到撤销）；`accept` 仅返回 `OfferDispatchIntent`，绝不直接执行任何外部动作。
- [ ] `src/core/proactivity-*.ts` 零 `electron` / `src/renderer/` 导入（`npm run check:ui` 通过）。
- [ ] Verification commands pass:
  - `npm run check`
  - `node --test test/store-upgrade.test.ts test/proactivity-storage.test.ts test/proactivity-module.test.ts`
