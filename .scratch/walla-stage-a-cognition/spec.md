# WALLA 阶段 A — 个人认知、空闲反思（Dreamer）与「WALLA 眼中的我」

Status: ready-for-agent

> 对标 [ADR-0005](../../docs/adr/0005-personal-companion-cognition-and-proactivity.md) 与 [2026-12-13 目标架构设计](../../docs/design/2026-12-13-walla-companion-architecture.md)。
> **Ask-First 门禁声明**：本阶段 **不引入任何新第三方运行时依赖**、**不修改 `src/electron/csp.mjs`**；涉及 **SQLite `v8 → v9` 纯增量建表迁移**（仅新增 4 张认知表，不重建任何旧表，完整保留 `data/pi/*` 与 `usage_records`），执行工单 01 写代码前须确认已获用户放行 `v8 → v9` 迁移。

---

## 1. Problem Statement

WALLA 目前处于 Wave 1–4 基线（`SCHEMA_VERSION = 8`），`Home` 与 `Task` 每次重开或跨天协作都无法记住用户的表达偏好与活跃关注，导致“同一件事每次都要重新交代”。本阶段落地目标架构中的第一个深度模块 **`CognitionModule`** 及工作台透明入口 **「WALLA 眼中的我」**，使 WALLA 在不依赖本地文件沙箱（阶段 B）的前提下，立刻在日常 `Home` 与灵动岛对话中实现“越处越懂、二次少解释、透明可改、撤回不复生”。

---

## 2. Solution Overview

1. **SQLite `v8 → v9` 纯增量认知表与独立配置文件**：
   - 在 `tasks.sqlite` 新增 4 张独立表：`memory_items`、`attention_items`、`retraction_tombstones`、`cognition_meta`（水位线与最近整理报告），零改动既有表，`data/pi/*` 与 `usage_records` 100% 保留。
   - 认知与 Dreamer 开关/模型偏好存入独立 `0o600` 原子写入 JSON：`data/cognition-settings.json`（与 `data/voice-settings.json`、`data/screen-settings.json` 同范式）。
2. **`src/core/cognition-module.ts`（零 Electron 依赖的深度模块）**：
   - 对外仅暴露 **4 个高杠杆接口**：`buildTurnContext`、`applyUserAction`、`inspect`、`consolidate(signal)`。
   - 依赖注入仅设 3 个双适配器真实接缝：`ModelInferencePort`、`SystemPowerPort`、`ClockPort`；SQLite `Store` 直接使用并在测试中用内存库替代。
3. **即时写入 + 精简条件注入（接入 `Workbench` 与 `PiSession`）**：
   - 在 `src/core/agent-contract.ts` 新增 `kind: 'cognition'` 的 `peerActionSchema` / `peerResultSchema`，并在 `src/core/task-interaction.ts`（保持 Pi SDK 5 文件导入白名单不变）向 `Home`（及按需 `Task`）暴露受控认知 Tool `manage_memory`。
   - 在 `Workbench` 组装 `runtimeContext` 时接入 `CognitionModule.buildTurnContext()`（预算上限 ≤ 700 码点，严守 `agent-protocol.ts` 的 4,000 码点总上限，不写入 `session.jsonl`）。
4. **空闲反思引擎（Dreamer）与 `ElectronPowerAdapter`**：
   - 新增轻量控制面单次结构化推理能力（经 `PiHost` 实现 `ModelInferencePort`，独立记账至 `usage_records`），与 `ElectronPowerAdapter`（封装 `powerMonitor` 空闲、锁屏、休眠、电源状态）。
   - 仅在「设备清醒 + 用户空闲达阈值或刚锁屏 + 无活跃 Run + 有新对话增量 + 电量满足 + 未超每日次数上限」时运行；无增量 0 次调用；用户回来/新 Run/`suspend` 立刻 `AbortSignal` 中断并丢弃未提交草稿；提交前事务内校验 CAS 版本与撤回墓碑。
5. **工作台透明入口「WALLA 眼中的我」**：
   - 在 `src/electron/ipc-manifest.ts` 注册 4 条 Zod `.strict()` 声明式 IPC，与对话认知 Tool 共用同一个 `CognitionModule.applyUserAction()` 入口。
   - 在工作台左栏增加「WALLA 眼中的我」视图：分「你怎么理解我（区分你告诉我的 / 我推测的 + 出处）」「你还在替我留意什么」「空闲整理状态与设置（含一键现在整理 / 清空推测）」，支持深/浅双主题。

---

## 3. Shared Cross-Ticket Contracts（供并行/串行实现工单共同遵循）

### 3.1 SQLite `v8 → v9` DDL（纯增量，不触碰既有表）

```sql
CREATE TABLE IF NOT EXISTS memory_items (
  id TEXT PRIMARY KEY,
  scope TEXT NOT NULL CHECK (scope IN ('global', 'project', 'scene', 'temporary')),
  scope_key TEXT NOT NULL DEFAULT '',
  condition TEXT NOT NULL DEFAULT '',
  content TEXT NOT NULL,
  origin TEXT NOT NULL CHECK (origin IN ('explicit', 'inferred')),
  evidence_refs_json TEXT NOT NULL DEFAULT '[]',
  expires_at TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL CHECK (status IN ('active', 'expired', 'retracted')) DEFAULT 'active',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_memory_items_status_origin ON memory_items(status, origin, updated_at DESC);

CREATE TABLE IF NOT EXISTS attention_items (
  id TEXT PRIMARY KEY,
  summary TEXT NOT NULL,
  due_at TEXT,
  linked_task_ids_json TEXT NOT NULL DEFAULT '[]',
  evidence_ref TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL CHECK (status IN ('active', 'resolved', 'expired', 'cancelled')) DEFAULT 'active',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_attention_items_status_due ON attention_items(status, due_at);

CREATE TABLE IF NOT EXISTS retraction_tombstones (
  id TEXT PRIMARY KEY,
  topic_fingerprint TEXT NOT NULL,
  summary TEXT NOT NULL,
  evidence_cutoff_id TEXT NOT NULL,
  session_id TEXT,
  retracted_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_retraction_tombstones_fp ON retraction_tombstones(topic_fingerprint);

CREATE TABLE IF NOT EXISTS cognition_meta (
  key TEXT PRIMARY KEY,
  value_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
```

- 迁移要求：在现有 `Store` 迁移 runner 中注册 `8: migrateV8ToV9`；建表后执行 `PRAGMA foreign_key_check` 确认无异常；升级失败完整回滚。

### 3.2 `data/cognition-settings.json`（v1，`0o600` 原子替换）

```ts
export const cognitionSettingsSchema = z.object({
  version: z.literal(1),
  enabled: z.boolean().default(true),
  dreamerEnabled: z.boolean().default(true),
  idleThresholdMinutes: z.number().int().min(3).max(60).default(10),
  maxDreamsPerDay: z.number().int().min(1).max(6).default(2),
  allowOnBattery: z.boolean().default(false),
  dreamerModel: piModelSelectionSchema.nullable().default(null), // null = 复用当前全局模型
}).strict();
```

### 3.3 `CognitionModule` 外部接口与 3 个真实接缝

```ts
export interface ClockPort {
  now(): Date;
}

export interface SystemPowerSnapshot {
  idleSeconds: number;
  idleState: 'active' | 'idle' | 'locked' | 'unknown';
  onBattery: boolean;
  suspended: boolean;
}

export interface SystemPowerPort {
  snapshot(): SystemPowerSnapshot;
  onInterrupt(listener: (reason: 'suspend' | 'user_active') => void): () => void;
}

export interface ModelInferencePort {
  completeJson(input: {
    systemPrompt: string;
    userPrompt: string;
    modelOverride?: PiModelSelection | null;
    signal: AbortSignal;
    usageTag: 'cognition:dreamer';
  }): Promise<{ rawText: string; usage?: UsageSnapshot }>;
}

export interface CognitionModule {
  buildTurnContext(input: {
    sessionId: string;
    scopeHint?: { projectKey?: string };
    maxCodePoints?: number; // 默认 700
  }): { runtimeContextText: string | null; appliedItemIds: string[] };

  applyUserAction(cmd: CognitionActionCommand): CognitionActionResult;

  inspect(): CognitionInspectionSnapshot;

  consolidate(signal: AbortSignal, options?: { manual?: boolean }): Promise<DreamRunReport>;
}
```

### 3.4 `CognitionActionCommand`（对话 Tool 与 UI 共用唯一 Zod 契约）

```ts
export const cognitionActionSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('remember'),
    scope: z.enum(['global', 'project', 'scene', 'temporary']),
    scopeKey: z.string().trim().max(120).optional(),
    condition: z.string().trim().max(200).optional(),
    content: z.string().trim().min(1).max(300),
    expiresAt: z.iso.datetime().nullable().optional(),
    evidenceRef: z.string().max(200).optional(),
  }).strict(),
  z.object({
    action: z.literal('correct'),
    id: z.uuid(),
    expectedVersion: z.number().int().min(1),
    scope: z.enum(['global', 'project', 'scene', 'temporary']).optional(),
    condition: z.string().trim().max(200).optional(),
    content: z.string().trim().min(1).max(300),
    expiresAt: z.iso.datetime().nullable().optional(),
    evidenceRef: z.string().max(200).optional(),
  }).strict(),
  z.object({
    action: z.literal('retract'),
    id: z.uuid().optional(),
    topicSummary: z.string().trim().min(1).max(200),
    expectedVersion: z.number().int().min(1).optional(),
    sessionId: z.uuid().optional(),
    evidenceCutoffId: z.string().max(200).optional(),
  }).strict(),
  z.object({
    action: z.literal('track_attention'),
    summary: z.string().trim().min(1).max(240),
    dueAt: z.iso.datetime().nullable().optional(),
    linkedTaskIds: z.array(z.uuid()).max(8).optional(),
    evidenceRef: z.string().max(200).optional(),
  }).strict(),
  z.object({
    action: z.literal('resolve_attention'),
    id: z.uuid(),
    expectedVersion: z.number().int().min(1),
    status: z.enum(['resolved', 'cancelled']),
  }).strict(),
]);
```

- **来源与伪造防护**：`peer_request` 侧只允许用户对话轮次发起，系统提示词明确禁止将网页摘录、翻译原文、选中文本或助手自身复述写入认知；`remember`/`correct` 经 `applyUserAction` 写入时自动置 `origin = 'explicit'` 并推进 `version`；`retract` 同事务将命中项标为 `retracted` 并落库 `retraction_tombstones`。
- **L1 遗忘撤销声明**：若 `sessionId` 下存在近期 `retraction_tombstones`，`buildTurnContext` 自动追加一句最小约束（如 `[已撤销偏好，勿沿用历史对话中的旧习惯] ...`），受同一 700 码点预算约束。
- **L2 彻底抹除**：UI 提供明确标注的“清空当前对话上下文（保留历史任务）”快捷动作，与 L1 停止使用清晰区分，绝不谎称 L1 删除了原文。

### 3.5 IPC 清单扩展（`src/electron/ipc-manifest.ts`）

- `cognitionInspect`: `cognition:inspect`（无参，返回 `CognitionInspectionSnapshot` + `CognitionSettings`）
- `cognitionApplyAction`: `cognition:apply-action`（单参 `cognitionActionSchema`，`syncScope: 'workspace'`）
- `cognitionUpdateSettings`: `cognition:update-settings`（单参 `cognitionSettingsPatchSchema`）
- `cognitionTriggerDream`: `cognition:trigger-dream`（无参，手动触发一次有界 `consolidate`，若存在活跃前台 Run 返回 409 提示稍后再试）

---

## 4. Implementation Tickets（5 张独立工单）

| 工单 | 范围 | 核心产出与验收焦点 |
| --- | --- | --- |
| [01 · 存储迁移与配置](./issues/01-cognition-schema-v9-and-settings.md) | `src/storage/store.ts`、`src/storage/cognition-store.ts`、`src/core/cognition-settings.ts` | SQLite `v8→v9` 迁移（含 `foreign_key_check`、失败回滚、`data/pi/*` 与 `usage_records` 零损回归测试）+ `data/cognition-settings.json` 原子读写 |
| [02 · `CognitionModule` 内核与 Dreamer](./issues/02-cognition-module-core-and-dreamer.md) | `src/core/cognition-module.ts`、`src/core/cognition-contract.ts` | 4 方法接口实现、优先级/预算装配、CAS 乐观锁、墓碑防复生、Dreamer 增量提示词解析与冲突丢弃；完整接口级黑盒测试（内存 SQLite + 假时钟 + 假模型） |
| [03 · 会话接入、认知 Tool 与控制面推理](./issues/03-session-memory-tool-and-control-inference.md) | `src/core/agent-contract.ts`、`src/core/task-interaction.ts`、`src/core/workbench.ts`、`src/pi/pi-contract.ts`、`src/pi/pi-host.ts`、`src/pi/pi-control-worker.ts`、`src/pi/pi-session.ts` | `manage_memory` Tool（不破坏 Pi SDK 5 文件白名单）、`runtimeContext` 700 码点安全注入、PiHost 控制面 `ModelInferencePort` 适配器（带 `usage_records` 独立记账） |
| [04 · `ElectronPowerAdapter` 与宿主调度](./issues/04-power-adapter-host-scheduling-and-ipc.md) | `src/electron/power-adapter.ts`、`src/electron/contract.ts`、`src/electron/ipc-manifest.ts`、`src/electron/ipc-actions.ts`、`src/electron/host-app.ts`、`src/electron/main.ts` | `powerMonitor` 空闲/锁屏/休眠/电源监测、前台活跃 Run 互斥与即时抢占中断、4 条声明式 IPC 绑定与 Zod `.strict()` 校验 |
| [05 ·「WALLA 眼中的我」UI 与端到端回放](./issues/05-walla-in-my-eyes-ui-and-e2e-verification.md) | `src/renderer/workbench/CognitionPanel.tsx`、`TaskSidebar.tsx`、`WorkbenchView.tsx`、`src/renderer/store/app-store.ts` | 深/浅双主题「WALLA 眼中的我」面板（区分明确/推测与出处、一键修改/撤回/手动整理/设置开关）、对话↔面板双向同步回归测试 + UI 烟测 |

---

## 5. Verification Plan

1. **接口级自动化测试（合入必跑）**：
   - `v8→v9` 真实迁移测试：构造含 `workspace_tasks`、`agent_events`、`usage_records` 的真实 v8 库，升级至 v9 后断言零丢失、`foreign_key_check` 通过、缺迁移步骤安全拒写。
   - `CognitionModule` 黑盒回放测试：覆盖「汇报催短 + 学原理要例子 + 一次性细节要求 + 明确撤回」完整剧本；覆盖 CAS 版本冲突拒写；覆盖 `consolidate` 遇 `AbortSignal` 零脏写；覆盖无增量 0 模型调用；覆盖撤回后重启 + 重跑 `consolidate` 永不复生。
   - `Workbench` + `PiSession` 集成测试：验证 `manage_memory` 写入即时生效、翻译场景不误触发写入、`runtimeContext` 超限时优雅让位且不超 4,000 码点、L1 撤销声明注入 `transformContext` 但绝不写入 `session.jsonl`。
   - UI 回归测试：`CognitionPanel` 双向编辑/撤回/手动触发整理与深浅双主题渲染校验。
2. **全仓门禁**：`npm run check`、`npm run build`、`npm test`（含 `test/ui` 与 headless 套件）全绿。
3. **上线后 3–5 天轻量自用校准**：观察真实日常问答的“第二次少解释”体感与 `usage_records` 中 `cognition:dreamer` 的实际 Token 占比，微调空闲阈值与注入预算。
