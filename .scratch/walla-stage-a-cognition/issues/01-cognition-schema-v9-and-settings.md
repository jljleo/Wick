# Ticket 01 — SQLite v8→v9 认知表迁移与独立配置持久化

Status: ready-for-agent
Blocked by: none
Spec: [spec.md](../spec.md)

## Goal

在绝对不触碰任何既有任务表、`data/pi/*` 与 `usage_records` 的前提下，为 `tasks.sqlite` 完成 `v8 → v9` 纯增量认知建表迁移（4 张新表），并落地 `0o600` 原子替换写入的 `data/cognition-settings.json` 读写模块。

## Owned files

- `src/storage/cognition-store.ts`（新建）
- `src/storage/store.ts`（修改：注册 `SCHEMA_VERSION = 9` 与内置 `8: migrateV8ToV9`，并在提交前跑 `PRAGMA foreign_key_check`）
- `src/core/cognition-settings.ts`（新建）
- `test/cognition-storage.test.ts`（新建）

## Inline Contracts

### SQLite `v8 → v9` 表结构（纯增量，不重建旧表）

- `memory_items (id TEXT PK, scope CHECK('global'|'project'|'scene'|'temporary'), scope_key, condition, content, origin CHECK('explicit'|'inferred'), evidence_refs_json, expires_at, version INTEGER DEFAULT 1, status CHECK('active'|'expired'|'retracted') DEFAULT 'active', created_at, updated_at)`
- `attention_items (id TEXT PK, summary, due_at, linked_task_ids_json, evidence_ref, version INTEGER DEFAULT 1, status CHECK('active'|'resolved'|'expired'|'cancelled') DEFAULT 'active', created_at, updated_at)`
- `retraction_tombstones (id TEXT PK, topic_fingerprint, summary, evidence_cutoff_id, session_id, retracted_at)`
- `cognition_meta (key TEXT PK, value_json, updated_at)`

### `CognitionSettings`（`data/cognition-settings.json`）

```ts
export const cognitionSettingsSchema = z.object({
  version: z.literal(1),
  enabled: z.boolean().default(true),
  dreamerEnabled: z.boolean().default(true),
  idleThresholdMinutes: z.number().int().min(3).max(60).default(10),
  maxDreamsPerDay: z.number().int().min(1).max(6).default(2),
  allowOnBattery: z.boolean().default(false),
  dreamerModel: piModelSelectionSchema.nullable().default(null),
}).strict();
export type CognitionSettings = z.infer<typeof cognitionSettingsSchema>;
export const cognitionSettingsPatchSchema = cognitionSettingsSchema.omit({ version: true }).partial().strict();
```

### `CognitionRecords`（`Store.cognition` 内部数据访问，仅供 `CognitionModule` 使用，不另设假想 Repository Port）

- `listActiveMemories(nowIso: string)`、`upsertMemory(...)`（含 CAS `expectedVersion` 条件更新）、`markMemoryRetractedWithTombstone(...)`（单事务同步写入 `retraction_tombstones`）
- `listActiveAttentions(nowIso: string)`、`upsertAttention(...)`、`resolveAttention(...)`（含 CAS `expectedVersion`）
- `listTombstones(sessionId?: string)`、`getMeta<T>(key)`、`setMeta(key, value)`、`expireStaleItems(nowIso: string)`

## Acceptance Criteria

- [x] **A01-1 (`src/storage/store.ts`)**：`SCHEMA_VERSION` 升至 `9`，全新空库直接初始化 v9（含 4 张认知表）；既有真实 v8 数据库（含 `workspace_tasks`、`agent_messages`、`agent_events`、`usage_records`）打开时自动在单事务内执行 `migrateV8ToV9` 并通过 `PRAGMA foreign_key_check`，所有既有历史行与 `usage_records` 零丢失。
- [x] **A01-2 (`src/storage/store.ts`)**：数据库 `user_version > 9` 时抛 `409 UserError` 且不修改原文件；迁移抛错时完整 `ROLLBACK`，原 v8 数据库保持未损坏可读。
- [x] **A01-3 (`src/storage/cognition-store.ts`)**：`CognitionRecords` 对 `memory_items` / `attention_items` 更新强制校验 `expectedVersion`，版本不匹配返回明确冲突结果（不静默覆写）；`markMemoryRetractedWithTombstone` 在同一事务中标记 `retracted` 并写入 `retraction_tombstones`。
- [x] **A01-4 (`src/storage/cognition-store.ts`)**：`expireStaleItems(nowIso)` 自动将 `expires_at <= nowIso` 的 `memory_items` 与 `due_at <= nowIso` 的 `attention_items` 标记为 `expired`，不删除原始行。
- [x] **A01-5 (`src/core/cognition-settings.ts`)**：首次读取无文件时返回默认值；保存时采用同目录临时文件（`0o600`）+ `rename` 原子替换；传入非法字段/越界数值（如 `idleThresholdMinutes: 1` 或未知键）由 Zod `.strict()` 拒绝；磁盘 JSON 损坏时保留原损坏文件不静默覆盖并抛出明确错误。
- [x] **A01-6 (`test/cognition-storage.test.ts`)**：验证命令 `node --test test/cognition-storage.test.ts test/store-migrations.test.ts test/workspace-store.test.ts` 与 `npm run check` 全绿。

## Verification Evidence

| Item ID | Automated test / command | Result | Date |
| --- | --- | --- | --- |
| A01-1..A01-6 | `node --test test/cognition-storage.test.ts test/store-upgrade.test.ts test/workspace-store.test.ts test/agent-store.test.ts` → 42/42 通过；`npm run check` → `tsc`（app + scripts）、`check:pi-sdk`（1.6.0）、`check:ui` 全通过；`SCHEMA_VERSION = 9`，全新库直接建 4 张认知表，真实 v8 库（含 task/turn/message/event/usage_records）自动单事务升级且 `PRAGMA foreign_key_check` 为空，迁移中途失败回滚至 v8 且原库可读，`user_version = 10` 以 409 拒绝且文件字节不变。 | 2026-12-13 |

## Comments
