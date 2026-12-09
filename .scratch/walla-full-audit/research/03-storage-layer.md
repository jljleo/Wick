# Slice 03: Storage Layer
Revision: 0eba8ad

## File Coverage
| File | Total Lines Read | Status | Brief Note |
| --- | --- | --- | --- |
| `src/storage/agent-store.ts` | 283 | 3 findings | `finishTurn` 404 ZodError, unchecked `ROLLBACK` + duplicated helpers, N+1/full-scan `pending` |
| `src/storage/domain.ts` | 95 | 2 findings | `messageSchema`/IPC bound gaps, unused `taskTitleSchema`, cyclic import to `workspace-contract` |
| `src/storage/saved-session-usage.ts` | 127 | 3 findings | Full-file `readFile` >512 MiB crash, compaction attribution drift after model switch, CRLF/negative-usage gaps |
| `src/storage/store.ts` | 95 | 3 findings | Missing `busy_timeout`/`synchronous`, unchecked `ROLLBACK`, `foreign_keys=ON` locked during migration tx |
| `src/storage/workspace-contract.ts` | 99 | 1 finding | `W3+` hardcoded `Browser Agent` / 20-tool / 4-skill snapshot & cyclic `core` type imports |
| `src/storage/workspace-store.ts` | 234 | 4 findings | Stale `byTask` title after rename, full-table `taskUsageAll`, unchecked `ROLLBACK`, `W3+` `Home` usage coupling |
| `src/storage/workspace-view.ts` | 95 | 2 findings | `action` shows `'尚未执行'` for failed/stopped/interrupted runs; N+1 queries & duplicate `eventsForRun` |

## Findings

### [S03-1] [P1] [Lifecycle] Whole-file `readFile('utf8')` crashes multi-image sessions >512 MiB (`ERR_STRING_TOO_LONG`)
- **Location**: `src/storage/saved-session-usage.ts:L75-L92` (and `L95-L127`) (verified-static)
- **Evidence**:
  ```ts
  const raw = await readFile(file, 'utf8');
  const lines = raw.split('\n');
  ...
  entries.push(next);
  ```
- **Impact**: Each persisted 32 MiB image serializes to ~42.67 MiB base64 in `session.jsonl`. Since there is no image-count cap, ~12 persisted images push the file past V8's `MAX_STRING_LENGTH` (~512 MiB), causing `readFile(file, 'utf8')` to throw `ERR_STRING_TOO_LONG`. This permanently blocks both `openPiSession()` (`src/pi/pi-session.ts:L42`) and `Workbench.recover()` (`src/core/workbench.ts:L1072`) from opening or metering the session; even below 512 MiB, `raw` + `lines` + `entries` holds ~3x copies of all base64 image payloads simultaneously in the Electron main process.
- **Recommendation**: Stream JSONL line-by-line (e.g., 1 MiB chunked `StringDecoder` loop matching Pi SDK's `loadEntriesFromFile`, or `readline`) and have `readSavedSessionUsage()` discard non-usage payloads (especially `image.data`) immediately after validating each line.

### [S03-2] [P1] [Lifecycle] Compaction & `branch_summary` usage misattributed after `selectTaskModel` or dropped without `model_change`
- **Location**: `src/storage/saved-session-usage.ts:L103-L112` (verified-static)
- **Evidence**:
  ```ts
  let attribution = { provider: '', model: '' };
  for (const next of entries) {
    if (next.type === 'model_change') { attribution = { provider: next.provider, model: next.modelId }; continue; }
    ...
    : (next.type === 'compaction' || next.type === 'branch_summary') && next.usage ? { usage: next.usage, ...attribution }
    : null;
  if (!billed || !billed.provider || !billed.model) continue;
  ```
- **Impact**: When `Workbench.selectTaskModel` switches a task's model and `openPiSession` reopens an existing session (`hasExistingSession === true`), Pi SDK (`sdk.js:292-303` and `agent-session.js:345`) does not append a `model_change` entry for the new non-virtual model—only subsequent `assistant` messages carry the new `provider`/`model`. Because `readSavedSessionUsage` ignores `assistant` entries for `attribution` (unlike Pi SDK's `getSessionContextSettings`), later `compaction` / `branch_summary` calls are billed to the stale pre-switch model (or silently dropped when no `model_change` precedes them).
- **Recommendation**: Update `attribution` on `next.type === 'message' && next.message.role === 'assistant'` (`if (next.message.provider && next.message.model)`) as Pi SDK's `session-manager.js:156` does; also consider emitting `model_change` in `pi-session.ts` on model mismatch at open so pre-response compaction is attributed accurately.

### [S03-3] [P1] [Lifecycle] `taskSummary.action` shows `'尚未执行'` for failed, cancelled, and interrupted runs
- **Location**: `src/storage/workspace-view.ts:L35-L53` (verified-static)
- **Evidence**:
  ```ts
  const failed = records.find(record => record.status === 'failed'
    && (!latestRun || record.id === latestRun.agentId));
  ...
  action: pending[0]?.request?.prompt ?? pending[0]?.plan?.summary
    ?? active?.action ?? failed?.action ?? latestRun?.result?.slice(0, 200) ?? '尚未执行',
  ```
- **Impact**: When a run finishes as `'failed'`, `'cancelled'`, or `'interrupted'`, `AgentRecords.finishTurn()` (`src/storage/agent-store.ts:L204-L209`) sets `agent.status` back to `'idle'` or `'exited'` (not `'failed'`) and writes `agent.action` (`'本次请求已停止'` / `'请求未完成'`), while `latestRun.result` is `null`. Similarly `Workbench.recover()` sets `agent.status = 'interrupted'` and `agent.action = '已中断，可重新启动'`. Because `workspace-view.ts` ignores `record.action` and `latestRun.error` whenever `record.status` isn't `starting|running|stopping|failed`, `TaskSummary.action` degrades to `'尚未执行'`, causing `IslandLiveWings` (`src/renderer/companion/IslandLiveWings.tsx:L23,L40,L58`) to display `"<任务名>：尚未执行"`.
- **Recommendation**: Fall back to `latestRun?.error?.slice(0, 200)` or `records.find(r => r.id === latestRun?.agentId)?.action` (and `interrupted` record `action`) before defaulting to `'尚未执行'`.

### [S03-4] [P1] [Concurrency] `Store` omits `PRAGMA busy_timeout` (defaults to `0` ms) and WAL `synchronous=NORMAL`
- **Location**: `src/storage/store.ts:L45, L59, L63` (verified-static)
- **Evidence**:
  ```ts
  this.#db.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;');
  ```
- **Impact**: Probing `node:sqlite` confirms `PRAGMA busy_timeout` defaults to `0` ms and `PRAGMA synchronous` defaults to `2` (`FULL`). Any transient lock (WAL auto-checkpoint, second handle, or slow-exiting process overlap) immediately throws `SQLITE_BUSY: database is locked`, and `synchronous=FULL` triggers unnecessary per-commit `fsync` overhead in WAL mode (amplified by per-entry `recordUsage()` commits during `Workbench.recover()`).
- **Recommendation**: Set `PRAGMA busy_timeout=5000; PRAGMA synchronous=NORMAL;` alongside `journal_mode=WAL; foreign_keys=ON;` (and pass `{ timeout: 5000 }` on `DatabaseSync` opens if needed).

### [S03-5] [P1] [Performance] N+1 SQLite queries and redundant JSON/Zod re-parsing in `workspace()` / `taskSummary()` / `taskDetail()`
- **Location**: `src/storage/workspace-view.ts:L8-L95`, `src/storage/agent-store.ts:L81-L91, L124-L129, L225-L246`, `src/storage/workspace-store.ts:L212-L222` (verified-static)
- **Evidence**:
  ```ts
  const latestRunEvents = latestRun && ['failed', 'cancelled', 'interrupted'].includes(latestRun.status)
    ? store.agents.eventsForRun(latestRun.agentId, latestRun.id) : undefined;
  const latestRunOutcomeUncertain = latestRun
    ? task.browserOutcomeReviewedRunId === latestRun.id || isSideEffectUncertain(latestRun, latestRunEvents)
    : false;
  ```
- **Impact**: Although `Workbench.workspace()` (`src/core/workbench.ts:L186-L195`) preloads `tasks` and `taskUsageAll()`, `taskSummary()` still executes 4–6 extra queries per task: `participants()` re-queries `workspace_tasks` (`workspace-store.ts:L71`), `latestRun()` and `eventsForRun()` each re-query `agents` (`agent-store.ts:L82, L125`), `pending()` scans all `agent_events` for the session with `json_type(...)` and Zod-parses every historical answered/cancelled interaction/plan (`agent-store.ts:L229-L245`), and `eventsForRun()` queries/parses every failed/cancelled/interrupted run even when `task.browserOutcomeReviewedRunId === latestRun.id` already makes line 33 true. `taskDetail()` then calls `eventsForRun()` a second time (`workspace-view.ts:L80`), and `taskUsageAll()` groups all deleted tasks in `usage_records`. At 100 tasks, every `syncWorkspace` broadcast triggers ~500–700 SQLite queries and redundant Zod parses.
- **Recommendation**: Batch-load participants/agents/latestRuns/pending in `workspace()` (or add single-query joins/preloads), short-circuit `task.browserOutcomeReviewedRunId === latestRun.id` before calling `eventsForRun()`, reuse `latestRunEvents` in `taskDetail()`, and filter `taskUsageAll()` to existing `workspace_tasks`.

### [S03-6] [P2] [Lifecycle] Unchecked `ROLLBACK` in `catch` blocks can mask SQLite errors, plus duplicated helpers
- **Location**: `src/storage/store.ts:L82-L85`, `src/storage/agent-store.ts:L24-L27, L154-L165`, `src/storage/workspace-store.ts:L16-L24, L46-L57` (verified-static)
- **Evidence**:
  ```ts
  } catch (error) {
    this.#db.exec('ROLLBACK');
    throw error;
  }
  ```
- **Impact**: If a failure inside `BEGIN IMMEDIATE` causes SQLite to auto-rollback (e.g., `SQLITE_FULL`, `SQLITE_IOERR`, or `ON CONFLICT ROLLBACK`), `this.#db.isTransaction` becomes `false` and `this.#db.exec('ROLLBACK')` throws `cannot rollback - no transaction is active`, masking the root failure. Separately, `#transaction`, `now`, and `parse` are duplicated across `agent-store.ts` and `workspace-store.ts` (Fowler `Duplicated Code`).
- **Recommendation**: Guard rollback with `if (this.#db.isTransaction) this.#db.exec('ROLLBACK');` in all three sites and extract shared DB transaction/parse helpers.

### [S03-7] [P2] [Lifecycle] `usage().byTask` returns stale snapshot title after `renameTask`
- **Location**: `src/storage/workspace-store.ts:L169-L206` (verified-static)
- **Evidence**:
  ```ts
  const rows = this.#db.prepare(`SELECT u.*, t.id AS available FROM usage_records u
    LEFT JOIN workspace_tasks t ON t.id=u.task_id ...`).all(...args);
  ...
  addTotals(group(byTask, taskId, () => ({
    taskId, title: z.string().parse(row.task_title), available: row.available !== null, totals: emptyTotals(),
  })).totals, entry);
  ```
- **Impact**: `usage_records.task_title` captures the task title at insert time (`workspace-store.ts:L157`). When a user renames a task (e.g., from `"新对话"` to a descriptive name), `usage()` already joins `workspace_tasks t` but ignores `t.data`, so `byTask` keeps showing the outdated pre-rename title even for live tasks (`available: true`).
- **Recommendation**: Select `t.data AS task_data` in `usage()` and prefer `parse(taskRecordSchema, { data: row.task_data }).title` when `row.task_data != null`, falling back to `row.task_title` after task deletion.

### [S03-8] [P2] [Lifecycle] `AgentRecords.finishTurn()` throws raw `ZodError` instead of 404 `UserError` on missing run
- **Location**: `src/storage/agent-store.ts:L25-L27, L196` (verified-static)
- **Evidence**:
  ```ts
  const run = parse(agentTurnSchema, this.#db.prepare('SELECT data FROM agent_turns WHERE id=? AND agent_id=?').get(runId, id));
  ```
- **Impact**: When `runId` does not exist or belongs to another agent, `.get(...)` returns `undefined`, and `parse()` throws `ZodError: expected string, received undefined` rather than a `404 UserError`, diverging from `get()`, `storedEvent()`, `task()`, and `participant()`.
- **Recommendation**: Check `if (!row) throw new UserError('找不到该执行轮次。', 404);` before calling `parse()`.

### [S03-9] [P2] [Trust Boundary & Schema] Zod strictness/bound gaps, negative-usage discrepancy, and unused `taskTitleSchema`
- **Location**: `src/storage/domain.ts:L5, L7-L12, L68`, `src/storage/saved-session-usage.ts:L15-L22, L76-L85` (verified-static)
- **Evidence**:
  ```ts
  export const taskTitleSchema = z.string().trim().min(1).max(160);
  export const messageSchema = z.object({
    id: z.uuid(), role: z.enum(['user', 'assistant', 'system']), text: z.string().max(100000), at: z.string(),
  });
  ```
- **Impact**:
  1. `messageSchema` omits `.strict()`, so `agentMessageSchema` (`src/core/agent-contract.ts:L51`) silently strips unknown properties instead of rejecting them (verified at runtime).
  2. `eventSchema.text` (`domain.ts:L68`) lacks a `.max(...)` limit even though `residentOutputSchema` (`src/core/agent-protocol.ts:L19`) validates utilityProcess IPC events directly with `eventSchema`.
  3. `saved-session-usage.ts:L15-L21` validates `usage` counters with `z.number().finite()` instead of `.nonnegative()`, allowing negative counts in `readValidatedSessionEntries()` that fail later in `readSavedSessionUsage()` at line 114; `lines = raw.split('\n')` + single `lines.pop()` also rejects CRLF or an accidental blank line.
  4. `taskTitleSchema` (`domain.ts:L5`) has zero callers in `src/` or `test/`, while `workspace-contract.ts:L51` and `ipc-actions.ts:L192` duplicate `z.string().trim().min(1).max(160)`.
- **Recommendation**: Add `.strict()` to `messageSchema`, bound `eventSchema.text` (e.g. `.max(16000)` or `.max(100000)`), enforce `.nonnegative()` on `saved-session-usage.ts` `usage` fields, and either reuse `taskTitleSchema` in `workspace-contract.ts` / `ipc-actions.ts` or remove the dead export.

### [S03-10] [W3+] [Wave 3–7 Trap] `Store` migration runner locks `PRAGMA foreign_keys=ON` before `BEGIN IMMEDIATE`, endangering `v8→v9` table rebuilds
- **Location**: `src/storage/store.ts:L39, L63-L85` (verified-static)
- **Evidence**:
  ```ts
  this.#db.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;');
  ...
  this.#db.exec('BEGIN IMMEDIATE');
  ...
  migration(this.#db);
  ```
- **Impact**: Verified with `node:sqlite`: once `BEGIN IMMEDIATE` starts, `PRAGMA foreign_keys=OFF` is ignored by SQLite (`foreign_keys` stays `1`). In Wave 6 (`v8→v9`), rebuilding `workspace_tasks` or `agents` (to decouple `Home` and fixed `Browser Agent` while retaining history) via `DROP TABLE` / `RENAME` with `foreign_keys=ON` will either fail with `FOREIGN KEY constraint failed` or **silently `ON DELETE CASCADE` wipe `agent_messages`, `agent_turns`, `agent_events`, and `task_participants`**. Additionally, `Store` (`L39, L75-L80`) accepts `targetVersion: NaN` (interpolated into `PRAGMA user_version=${targetVersion}`) and does not update `user_version` between multi-step migrations.
- **Recommendation**: Set `PRAGMA foreign_keys=OFF` before opening the migration transaction, run `PRAGMA foreign_key_check` before `COMMIT`, and restore `PRAGMA foreign_keys=ON` afterward; validate `Number.isInteger(targetVersion)` at constructor entry.

### [S03-11] [W3+] [Wave 3–7 Trap] Hardcoded `Browser Agent` / 20-tool / 4-skill schema, `recordUsage()` task-session lock-in, and cyclic `storage`↔`core` imports
- **Location**: `src/storage/workspace-contract.ts:L1-L5, L39-L48`, `src/storage/workspace-store.ts:L70-L85, L150-L160`, `src/storage/domain.ts:L2-L3` (verified-static)
- **Evidence**:
  ```ts
  export const browserAgentSnapshotSchema = z.object({
    name: z.literal(BROWSER_AGENT_NAME),
    ...
    toolIds: z.array(z.string().min(1).max(80)).min(1).max(20).transform(() => [...BROWSER_AGENT_TOOL_IDS] as ToolId[]),
    skillIds: z.tuple([
      z.literal('browser-use'), z.literal('research'), z.literal('review'), z.literal('planning'),
    ]),
  }).strict();
  ```
- **Impact**:
  1. Wave 3/5/6 changes that rename `'Browser Agent'` to `'WALLA'`, add dynamic skills (`data/skills/`), or expand `CapabilityHub` tools past 20 entries will fail `taskParticipantSchema.parse()` across `participants()` / `forSession()` / `taskSummary()` (or silently overwrite `toolIds` via `.transform(...)`) unless legacy v8 snapshots and new WALLA participants are both supported cleanly.
  2. `recordUsage()` (`workspace-store.ts:L150-L159`) hard-requires `forSession(sessionId)` + `task(participant.taskId)` (`NOT NULL` `task_id` / `task_title`), which will throw 404 once Wave 3 detaches `Home` from `workspace_tasks`.
  3. Bidirectional cyclic imports (`domain.ts` ↔ `workspace-contract.ts`, `storage/*` ↔ `core/agent-contract.ts`) currently work only because `workspace-contract.ts` uses `import type` for `domain.ts`/`agent-contract.ts`; adding any top-level value reference across those cycles will cause TDZ startup errors during Wave 3–6 refactors.
- **Recommendation**: Plan Wave 3/6 schema evolution with a union/fallback parser for legacy `'Browser Agent'` rows, nullable/sentinel `Home` attribution in `recordUsage()`, and break the `storage`↔`core` circular dependency by moving shared contract schemas (`agent-contract` types) cleanly below `storage`.

## Clean Areas / Notes
- **SQL Injection Boundary**: Every query in `agent-store.ts` and `workspace-store.ts` uses parameterized `?` bindings (`IN (${placeholders})` constructs only `?` tokens, and `usage()` filter columns come from a closed `const` tuple).
- **`usage_records` Deduplication & Survival**: `PRIMARY KEY(session_id, entry_id)` with `INSERT OR IGNORE` deduplicates reliably, and omitting foreign keys on `usage_records` guarantees strict survival across `deleteTask()` and `v8→v9` migrations (`test/workspace-store.test.ts`, `test/store-upgrade.test.ts`).
- **Historical Row Compatibility & Pi v3 Coverage**: `parseStoredEvent()` cleanly strips legacy `event.browser` before `.strict()` validation; `screenAttachments`, `imageIds`, `failure`, `requestId`, and `browserOutcomeReviewedRunId` remain backward compatible; `saved-session-usage.ts` covers all 11 Pi v3 `SessionEntry` variants from `pi-coding-agent@1.6.0` (verified by `scripts/check-pi-sdk.mjs`).
- **Session File Integrity & Zero-Disk Invariants**: `readValidatedSessionEntries()` enforces `lstat` non-symlink, `nlink === 1`, `realpath` directory containment, and `header.id`/`cwd` ownership without mutating damaged files; SQLite never stores ephemeral image bytes or `data/pi/` credentials/settings.
