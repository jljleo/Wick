# 01: 存储用量去重与版本化迁移 seam

**What to build:** 收口存储层与 Pi 会话之间的用量解析与聚合冗余，并在数据库打开入口建立版本化迁移 runner seam（保持当前 SQLite `user_version = 8` 不变），让未来 SQLite v9 升级直接挂接事务迁移且零风险保留历史用量账本。

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

**Scope & file ownership:**
- Owned: `src/storage/saved-session-usage.ts`, `src/storage/usage-contract.ts`（合并入 `workspace-contract.ts` 并删除）, `src/storage/workspace-contract.ts`, `src/storage/domain.ts`（仅更新 import）, `src/storage/workspace-store.ts`, `src/storage/store.ts`, `src/pi/pi-session.ts`（仅移除零调用者的重复 `readSavedSessionUsage` 及其重复 schema）, `test/store-upgrade.test.ts`, `test/workspace-store.test.ts`
- Untouched: SQLite v8 实际表结构与列定义、`src/renderer/`、`src/electron/`、`src/browser/`、`src/core/workbench.ts`

**Canonical contracts:**
- `Store` constructor: `new Store(path: string, options?: { targetVersion?: number; migrations?: Readonly<Record<number, (db: DatabaseSync) => void>> })`（默认 `targetVersion = 8`、`migrations = {}`）。
- 迁移规则：
  - `existing.version > targetVersion` → 抛 `UserError(..., 409)`，不覆盖数据库；
  - `existing.version === 0 && existing.tables.length > 0` → 抛 `UserError(..., 409)`；
  - `existing.version === 0 && existing.tables.length === 0` → 在 `BEGIN IMMEDIATE` 事务中初始化基线 schema 并写入 `PRAGMA user_version = 8`，若 `targetVersion > 8` 再顺序执行 `8 → ... → targetVersion` 迁移；
  - `0 < existing.version < targetVersion` → 从 `existing.version` 起逐版本查 `migrations[v]`（缺项抛 `UserError(..., 409)`），在 `BEGIN IMMEDIATE` 事务中执行全部增量迁移并更新 `PRAGMA user_version = targetVersion`；任一步抛错即 `ROLLBACK`。
- `WorkspaceRecords.taskUsage(taskId: string): UsageTotals | null`：直接基于 `usage_records` 按 `task_id = ?` 执行 SQL 聚合，不再调用全量 `usage({ taskId })` 构造并丢弃 `byDay` / `byTask` / `byAgent` / `byModel`。

- [ ] `src/storage/usage-contract.ts` 已删除，其 `usageTotalsSchema`、`usageEntrySchema`、`UsageTotals`、`UsageEntry` 统一由 `src/storage/workspace-contract.ts` 导出，`src/storage/domain.ts` 等调用方同步切换且无残留导入。
- [ ] `src/pi/pi-session.ts` 不再导出或保留重复的 `readSavedSessionUsage` 及 Pi v3 JSONL 校验副本；全仓仅 `src/storage/saved-session-usage.ts` 拥有一份 `readSavedSessionUsage`（若 `pi-session.ts` 仍需轻量格式校验则直接复用或仅保留会话打开必要逻辑）。
- [ ] `WorkspaceRecords.taskUsage(taskId)` 无命中记录时返回 `null`，有记录时与 `usage({ taskId }).totals` 数值完全一致且单测验证不再触发多余分组聚合。
- [ ] `test/store-upgrade.test.ts` 验证：`v8` 现有库无副作用正常打开、`existing.version > 8` 抛 409、未知旧结构抛 409、注入 `8 → 9` 测试迁移时事务成功升级并 100% 保留既有 `usage_records`，以及模拟迁移中途抛错时完整回滚且 `PRAGMA user_version` 仍为 `8`。
- [ ] Verification commands pass: `npm run check && node --test test/store-upgrade.test.ts test/workspace-store.test.ts test/agent-store.test.ts test/pi-session.test.ts && npm test`
