# WALLA 阶段 C：守约、主动请缨与灵动岛三层容量投影

- **Status / Label**: `ready-for-agent`
- **Architecture Baseline**: [ADR-0005](../../docs/adr/0005-personal-companion-cognition-and-proactivity.md) · [GLOSSARY](../../GLOSSARY.md)
- **Research & Scenarios**: [research.md](./research.md)

---

## Problem Statement

完成阶段 A（个人 `Memory` 与空闲 `Dreamer`）与阶段 B（本地文件、`Controlled Command`、动态 `Skill` 与懒加载 `MCP Server`）后，WALLA 在日常个人助理场景下仍有四处核心断层：

1. **晨间交接说不清“到底发现了什么”**：`Home` 目前只能看到后台 `Task` 的标题、状态与粗略动作摘要，无法直接读出最近一次 `Run` 的真实结论、阻塞原因或交付 `Artifact`，导致用户问「昨晚怎么样」时缺少依据。
2. **缺少跨重启的一次性 `Commitment` 履约能力**：用户说「九点半再查一次，如果两份材料还对不上再告诉我」时，WALLA 没有持久化的一次性条件跟进机制，要么无法兑现，要么只能混用阻塞型 `Intervention` 或越权自动跑后台任务。
3. **缺少克制、可忽略、先门禁后推理的主动 `Offer` 闭环**：当后台 `Task` 发现分歧、一次性 `Commitment` 核查仍未解决、或用户显式接入只读外部信号源时，缺乏前置的确定性静音/去重/失效/预算门禁；且忽略一次提醒容易被误当成拒绝，或无法清晰按类别/限时设置 `Mute Rule`。
4. **灵动岛单卡上限与“主窗可见即全清未读”在多任务下失真**：只要主工作台可见，旧逻辑就会清空所有未读交付；当多个 `Approval`、任务交付与主动 `Offer` 并发到达时，单卡 FIFO 表面既藏不住、又展不开，还容易把同一 `Task` 的交付与请缨连弹成两张打扰卡片。

## Solution

在现有本地优先、三权分立（事实 / 认知 / 授权）与单向依赖骨架下，于阶段 C 落地两座深度模块与一条完整闭环：

1. **核心域 `ProactivityModule`（Electron 无关）**：以 4 个高杠杆接口统一收口一次性 `Commitment`、4 道确定性门禁、`Mute Rule`、每日推理预算、双适配器 `ProactiveSourceAdapter`（内部源默认开、只读 `MCP Server` 外部源默认关）与 `Offer` 生命周期；确保所有静音、去重、失效与休眠超期判定均发生在模型调用之前，`Offer` 接受后只产出 `dispatchIntent` 转交 `Home`/`Task` 并 100% 保留既有 `Approval` 红线。
2. **`Home` 晨间交接与守约入口**：为 `Home` 补齐只读任务详情读取与精简结论摘要，并独占一次性 `Commitment` 管理入口（拒收周期性日程）；到期守约采用“确定性只读取材 + 单次有界判定”三态收敛，绝不自动启动写工具 `Task`。
3. **纯函数 `IslandSurfaceProjector` 与三层容量投影**：合并现有投递观察与灵动岛表面优先级状态机，将已读状态精确到单条并彻底取代“主窗可见即清空”的旧规则；自动弹出层保持单张 `focusCard`（同源 `delivery + offer` 合并为复合单卡）+ `+N 项` 角标 + 12 秒无悬停自动轻收；第 2 层复用双 Tab 抽屉，在「任务」Tab 置顶「审批 / 交付 / 请缨」三分组非 FIFO 全览；第 3 层一键切入工作台深度处理。
4. **可审计的控制与增量持久化**：执行纯增量 SQLite `v9 → v10` 迁移新增守约、请缨与静音表（`data/pi/*` 与 `usage_records` 零损），并在工作台「WALLA 眼中的我」新增「守约与主动提醒」分区，集中查看/撤销守约、`Mute Rule` 与主动档位/信号源开关。

## User Stories

1. As a user returning in the morning, I want to ask WALLA in `Home` what happened overnight and receive concrete conclusions, blocking reasons, and `Artifact` summaries from each relevant `Task`, so that I do not have to click into every task one by one.
2. As a user asking about a specific background `Task` in `Home`, I want WALLA to inspect that task's latest `Run` outcome, pending `Intervention`, `Artifact` list, and linked `Commitment`/`Offer` in read-only mode, so that WALLA can answer "what exactly conflicted?" accurately without starting a new write `Run`.
3. As a user delegating a one-off follow-up in `Home` (such as "check again at 9:30 and tell me if the two documents still disagree"), I want WALLA to persist a one-off `Commitment` across restarts without blocking my current conversation, so that I can trust WALLA to keep its word.
4. As a user trying to ask for a recurring schedule (such as "every morning at 9:00"), I want WALLA to politely refuse and explain that only one-off `Commitment` checks are supported right now, so that WALLA never pretends to accept a recurring cron job it does not support.
5. As a user who closes my Mac lid past a `Commitment`'s expiration window, I want WALLA to silently mark the missed `Commitment` as expired on wake with zero model calls and zero late popups, so that WALLA never bothers me with stale hindsight.
6. As a user whose `Commitment` becomes due within its valid window, I want WALLA to fetch only the bound read-only evidence (task outcome, readable local files within path boundaries, or read-only `MCP Server` snapshot) and make a single bounded judgment, so that WALLA never autonomously triggers write tools or blocks on `Approval` while I am away.
7. As a user whose `Commitment` finds the issue already resolved, I want WALLA to archive the `Commitment` silently while keeping the result inspectable, so that WALLA stays quiet when everything is fine.
8. As a user whose `Commitment` cannot read its bound material (missing file, revoked boundary, or unavailable `MCP Server`), I want WALLA to record an explicit unverifiable state with the reason instead of pretending the issue is resolved, so that I am never misled by a silent false-clear.
9. As a user whose `Commitment` confirms a conflict still persists, I want WALLA to surface an ignorable `Offer` carrying the fresh evidence and 1–2 concrete actions, so that I can decide the next step in one click.
10. As a user using WALLA out of the box (default Tier A), I want only internal `Task` and `Commitment` proactivity enabled while `Dreamer` candidates and external `MCP Server` polling stay off by default, so that WALLA stays calm and predictable until I opt into more.
11. As a user unlocking my Mac or starting WALLA, I want the wake check to deterministically expire overdue `Commitment`s and withdraw invalidated `Offer`s with zero model calls, so that waking my laptop never triggers surprise token spend.
12. As a user controlling token spend, I want every proactivity gate model call to pass all four deterministic checks first, respect a configurable daily hard cap (default 12/day), and be recorded independently in `usage_records`, so that muted, duplicate, or stale signals cost zero tokens and actual spend stays transparent.
13. As a user receiving an `Offer` on the companion island, I want the card to state the reason, preview what will be delivered, and present only 1–2 concrete action buttons plus "先不用", so that I can act or dismiss effortlessly without visual clutter.
14. As a user who ignores an `Offer` card and keeps typing elsewhere, I want the card to collapse quietly after ~12 seconds (paused while hovering) into a subtle top count badge without dropping it from the queue and without adding any penalty or `Mute Rule`, so that ignoring is never misread as dislike.
15. As a user clicking "先不用" (`dismissOnce`) on an `Offer`, I want that specific `Offer` withdrawn and suppressed by its evidence fingerprint until genuinely new evidence arrives, while preserving the underlying `Task`, so that WALLA does not nag me with the same unchanged finding.
16. As a user clicking a read-only preview action on an `Offer` (such as comparing existing materials), I want WALLA to jump directly to the relevant `Task` or `Artifact` in the workbench without triggering unnecessary execution, so that inspection is immediate.
17. As a user accepting an executable action on an `Offer` (such as drafting a question or continuing a `Task`), I want WALLA to route an explicit `dispatchIntent` into `Home` or the bound `Task` through the normal `Workbench` pipeline with every `Approval` guardrail intact, so that an `Offer` can never bypass security boundaries.
18. As a user who wants to tweak an `Offer` before running it (such as "second option, keep it to one sentence"), I want to choose "微调后再做" from the card's `···` menu to open the island input drawer pre-attached with that `Offer` reference, so that I can edit the instruction before anything runs.
19. As a user who does not want review reminders today or ever for a category, I want to pick "今天别提醒此类" (24-hour expiring `Mute Rule`) or "以后别提醒此类" (persistent `Mute Rule`) from the card's `···` menu, so that deterministic host gates filter matching triggers before any model call.
20. As a user who sets a `Mute Rule`, I want every blocking `Intervention` (`Approval`, `Plan`, `Input`) to remain 100% unaffected, so that muting proactive suggestions can never hide a required safety confirmation.
21. As a user whose meeting or task state changes (a review attention item is resolved/cancelled, the bound `Task` starts a new `Run` or is archived/deleted, or the bound `Commitment` is cancelled), I want any dependent `Offer` to withdraw automatically on the next evaluation/projection, so that obsolete cards vanish on their own.
22. As a user with an unread `Task` delivery and an active `Offer` tied to the same `Task`, I want the companion island to merge them into a single composite card at `delivery` priority and converge both states when I act or view the task, so that WALLA never pops two back-to-back cards for the same task.
23. As a user working while the main workbench window is open on another task, I want newly settled background tasks to remain unread until I actually view that specific `Task`, click its delivery card, or consume its update, so that simply having the workbench open never silently swallows unread deliveries.
24. As a user facing multiple concurrent approvals, deliveries, and offers, I want the island auto-popup to show only the single highest-priority `focusCard` plus a `+N 项` badge (strictly suppressed by `desktop_control`, `stealth`, `voice_listening`, `drop_zone`, and `input`), so that the top of my screen stays calm even when several things finish together.
25. As a user clicking the `+N 项` badge or top count indicator on the island, I want the existing two-tab island drawer to open directly to a grouped non-FIFO queue ("审批 / 交付 / 请缨") pinned at the top of the "任务" tab, so that I can pick any pending item in any order without adding a third drawer tab.
26. As a user who needs deep side-by-side comparison or bulk management, I want one-click handoff from any island card or grouped queue item straight into the corresponding `Task` or `Artifact` in the workbench, so that the island handles quick decisions while the workbench handles deep work.
27. As a user who wants WALLA to watch an external read-only source (such as a trusted calendar or issue tracker exposed via a `MCP Server`), I want to opt in up to 10 read-only (`readOnlyHint === true && destructiveHint !== true`) tools with static JSON parameters and a minimum 15-minute poll interval, so that WALLA can surface external changes without ever performing unsolicited writes.
28. As a user with an enabled read-only `MCP Server` signal source whose payload has not changed since the last poll, I want WALLA to drop the poll result via deterministic content-hash diffing with zero model calls, so that idle polling costs zero tokens.
29. As a user whose enabled `MCP Server` tool surface drifts unexpectedly (Rug Pull), I want the external signal source to pause automatically and keep the server marked as needing re-trust without silent retries, so that background polling never weakens MCP supply-chain security.
30. As a user who optionally enables `Dreamer` proactive candidates, I want `Dreamer` to piggyback optional candidate suggestions inside its existing idle JSON consolidation pass without adding an extra Dreamer model call, and pass them through the same four deterministic proactivity gates, so that idle reflection stays cheap and bounded.
31. As a user inspecting or managing proactivity in the workbench, I want a "守约与主动提醒" section inside "WALLA 眼中的我" where I can view/cancel active `Commitment`s, inspect/revoke active `Mute Rule`s, switch proactivity tiers and source toggles, and configure optional read-only `MCP Server` signal sources, so that all companion cognition and proactivity controls live in one predictable place.
32. As a user whose Mac sleeps, wakes, or quits WALLA while a proactivity evaluation is in flight, I want WALLA to never hold a sleep-prevention lock, to abort in-flight inference immediately on suspend or shutdown, and to leave incomplete `Commitment` records uncorrupted for clean recovery, so that power management and data integrity stay rock-solid.
33. As an upgrading user with existing v9 tasks, memories, model settings, and usage history, I want the `v9 → v10` database migration to be strictly additive with foreign-key verification and zero modification to `data/pi/*` or `usage_records`, so that upgrading never risks losing configuration or historical usage.

## Implementation Decisions

### 1. Core Module Architecture (`ProactivityModule`)
- Implement `ProactivityModule` inside the Electron-free core domain layer, exposing exactly four public methods:
  - `registerCommitment(input)` — validates one-off `checkAt` / `expiresAt` (rejects recurring/cron requests and invalid windows), persists the `Commitment` across restarts without blocking active `Run`s.
  - `evaluateTrigger(trigger)` — the single deterministic funnel for `TaskSettled`, `SystemUnlocked`, `CommitmentDue`, `DreamerCandidates`, and `ExternalFacts`.
  - `respondToOffer(id, action)` — handles `accept`, `refine`, `ignore`, `dismissOnce`, and `muteCategory(scope)`.
  - `listActiveState()` — returns active `Offer`s, active `Commitment`s, active `Mute Rule`s, and effective source toggles/settings snapshot for projection and workbench inspection.
- Reject speculative shallow wrappers: do not introduce a generic `SignalBus` or single-adapter `Repository` layer; connect directly to the local SQLite store and reuse `ClockPort`, `SystemPowerPort`, and `ModelInferencePort`.

### 2. Four Deterministic Gates & Model Inference Budget
- Every `evaluateTrigger` invocation runs four deterministic host gates strictly **before** any `ModelInferencePort` call:
  1. **Source toggle & `Mute Rule` gate**: under default Tier A, only internal `Task` and `Commitment` triggers are enabled while `DreamerCandidates` and `ExternalFacts` are dropped at gate 1; any matching unexpired `Mute Rule` drops the candidate immediately; global proactivity disable stops evaluation and aborts in-flight work without deleting persisted data.
  2. **Deduplication, freshness & invalidation gate**: recompute deterministic invalidation rules on existing active `Offer`s (withdrawal on expired TTL, task archived/deleted/new `Run` started, bound attention resolved/cancelled, or bound `Commitment` cancelled/expired); suppress `dismissOnce` fingerprints unless `evidenceFingerprint` has changed.
  3. **Missed-window expiry gate**: any `Commitment` whose `expiresAt` has passed (including across Mac sleep/lid-close) transitions deterministically to `expired_missed` with zero model calls and zero card emission.
  4. **Cooldown & merge gate**: enforce per-source/per-task cooldown and coalesce duplicate findings; passing items enter the ordered active queue without being dropped by the island's single-card display ceiling.
- `SystemUnlocked` is strictly zero-model-call (deterministic sweep of expired `Commitment`s and invalidated `Offer`s).
- Widen `ModelInferencePort` usage tagging to distinguish `'cognition:dreamer'` and `'proactivity:gate'`, recording gate usage independently into `usage_records` (`byTask.available = false`) under a configurable daily hard cap (default 12 calls/day; failed calls count against daily attempt budget to prevent retry storms).

### 3. `Commitment` Verification & `Home` Morning Handoff Seam
- Expose `manage_commitment` (create/cancel one-off `Commitment`) exclusively in `Home`'s tool surface; never expose it inside background `Task` workers.
- Extend `Home`'s `list_tasks` output with a concise read-only `outcomeSummary` (latest `Run` conclusion/error/blocking summary + `Artifact` count) and add a read-only `inspect_task` tool for `Home` returning bounded latest `Run` result, pending `Intervention` reason, recent `Artifact` names/paths, and linked active `Commitment`/`Offer` references.
- Reuse the same read-only task-outcome reader inside `ProactivityModule` for `TaskSettled` and `CommitmentDue`.
- When a `Commitment` becomes due within `[checkAt, expiresAt]`, perform deterministic read-only evidence collection first (linked `Task` outcome/artifacts, readable local file references passing existing path-boundary and banned-secret checks, or bound read-only `MCP Server` snapshot). If required evidence is unreadable, mark `unverifiable` with a clear reason without calling the model; otherwise issue one bounded `completeJson` call to classify into `resolved_silently`, `needs_offer`, or `unverifiable`. Never spawn an autonomous write `Task`.

### 4. Dual `ProactiveSourceAdapter` Contract & `DreamerCandidates` Wiring
- Define the `ProactiveSourceAdapter` port with two real adapters:
  1. **Internal source adapter** (default enabled in Tier A): emits normalized trigger facts from `Task` terminal/blocked transitions, due `Commitment`s, and `SystemUnlocked`.
  2. **Read-only MCP external source adapter** (default disabled in Tier A): reads up to 10 user-configured static tool bindings restricted strictly to trusted servers and tools declaring `readOnlyHint === true && destructiveHint !== true`, with static JSON arguments and minimum 15-minute (default 30-minute) poll interval. Computes a deterministic content hash per source and drops unchanged payloads with zero model calls. On tool-surface drift (`McpDriftError`), immediately pauses that source while preserving the server's existing needs-retrust state, with zero silent retries.
- Extend `Dreamer`'s existing single JSON consolidation output with an optional `proactiveCandidates` array (up to 3 items, zero extra Dreamer model calls); after successful consolidation commit, forward any candidates into `ProactivityModule.evaluateTrigger({ kind: 'DreamerCandidates', ... })` where Tier A drops them at gate 1.

### 5. `Offer` Closure & Deterministic Invalidation
- Persist structured `invalidation` criteria on each `Offer`: `expiresAt` (default 24h TTL or bound event deadline), optional `boundTaskId` + `boundRunId`, optional `boundAttentionId`, optional `boundCommitmentId`, and `evidenceFingerprint`.
- `respondToOffer` behavior:
  - `accept`: for read-only inspect actions, returns a workbench navigation intent (`open_task` / `open_artifact`); for executable actions, returns an explicit `dispatchIntent` (`target: 'home' | 'task'`, `taskId?`, `prompt`, `sourceOfferId`, `actionLabel`) that the host routes through `Workbench` as a confirmed user action with all existing `Approval` redlines intact.
  - `refine`: marks the intent for user editing and opens the island `input` drawer pre-attached with that `Offer`'s reference, executing nothing until the user sends.
  - `ignore`: collapses the active auto-popup only, leaves the `Offer` accessible in the Tier-2 queue, and writes zero `Mute Rule`s or penalties.
  - `dismissOnce`: withdraws the `Offer` and records its `evidenceFingerprint` suppression so it does not resurface unless fresh evidence changes the fingerprint.
  - `muteCategory(scope)`: writes a deterministic `Mute Rule` (24-hour expiring or persistent until revoked) into `proactive_mutes`; never suppresses blocking `Intervention`s.

### 6. Host Power Events & `ProactivityScheduler`
- Refine `SystemPowerPort` interrupt notifications to distinguish `'suspend'`, `'unlock'` (`resume` / `unlock-screen`), and `'user_active'` while preserving full compatibility with `CognitionIdleScheduler` and keeping `powerSaveBlocker` strictly forbidden.
- Add `ProactivityScheduler` in the Electron host layer:
  - Runs a lightweight 30-second tick that queries SQLite indexes for due `Commitment`s and due enabled external MCP sources (zero work when none are due).
  - Runs a deterministic zero-model-call `SystemUnlocked` sweep on host startup and every `'unlock'` event.
  - Serializes `TaskSettled`, `CommitmentDue`, and `ExternalFacts` evaluations through a single host-side queue to avoid concurrent SQLite write races.
  - Immediately aborts any in-flight `ModelInferencePort` call on `'suspend'` or `HostApp.shutdown()` without mutating incomplete `Commitment` rows, so wake/restart recovery re-evaluates cleanly against `expiresAt`.

### 7. Pure `IslandSurfaceProjector` & Three-Tier Companion Capacity
- Replace the separate `DeliveryObserver` + `island-machine` priority decision with a single pure, side-effect-free `IslandSurfaceProjector` accepting `(taskSnapshots, pendingInterventions, activeOffers, dueCommitments, islandInputs)` and returning `{ surface, priority, focusCard, pendingCount, groupedQueue: { approvals, deliveries, offers } }`.
- Enforce strict surface priority: `desktop_control` > `stealth` > `voice_listening / drop_zone` > `input` > `approval` > `delivery` > `offer` > `live_tasks` > `hover_peek` > `idle`.
- Replace blanket `mainVisible`-clears-all unread logic with per-item read tracking: an unread delivery clears only when the workbench is actively viewing that specific `taskId`, or the user clicks/consumes that item.
- Same-source merge: when an unread `delivery` and an active `offer` share the same `taskId`, project them as one composite `focusCard` at `delivery` priority (delivery conclusion + 1–2 offer actions + "先不用"), converging both states on action, dismissal, or task view.
- Tier 1 (auto-popup): display at most 1 `focusCard` plus a `+N 项` badge when `pendingCount > 1`; `Offer` cards keep primary actions minimal (1–2 buttons + "先不用") and tuck "微调后再做", "今天别提醒此类", and "以后别提醒此类" into a compact `···` overflow menu; collapse unattended `Offer` auto-popups after ~12 seconds (paused on hover) into a top count badge without dropping queued items.
- Tier 2 (on-demand full view): keep the island drawer at two tabs (`对话 | 任务`) and pin a collapsible grouped non-FIFO queue (`审批 / 交付 / 请缨`) at the top of the `任务` tab; clicking `+N 项` or the top count badge opens the drawer directly to that queue.
- Tier 3 (workbench deep handoff): every card and grouped queue entry offers one-click opening of the bound `Task` / `Artifact` in the workbench.

### 8. Storage (`v9 → v10`), Preferences & Workbench UI Control Surface
- Execute a strictly additive transactional SQLite `v9 → v10` migration (`CREATE TABLE IF NOT EXISTS` and `CREATE INDEX IF NOT EXISTS` only, zero table rebuilds, `PRAGMA foreign_key_check` before commit, reject `user_version > 10` with `409`, zero touch on `data/pi/*` and `usage_records`), adding three tables:
  - `commitments` (`id`, `summary`, `condition`, `entity_refs_json`, `task_id`, `check_at`, `expires_at`, `status`, `result_summary`, `created_at`, `updated_at`)
  - `proactive_offers` (`id`, `source_kind`, `dedup_key`, `evidence_fingerprint`, `category`, `task_id`, `title`, `reason`, `actions_json`, `preview`, `invalidation_json`, `status`, `expires_at`, `surfaced_at`, `responded_at`, `created_at`)
  - `proactive_mutes` (`id`, `scope_kind`, `scope_key`, `label`, `expires_at`, `created_at`, `revoked_at`)
- Store proactivity preferences in a dedicated atomic `0o600` JSON file (`data/proactivity-settings.json`, v1: `enabled`, `tier`, per-source toggles, `maxGateCallsPerDay`, and `mcpSources` bindings), keeping it decoupled from `data/cognition-settings.json`.
- Expose declarative `.strict()` Zod-validated IPC methods/events for proactivity snapshot inspection, `Commitment` cancellation, `Offer` response, `Mute Rule` creation/revocation, settings update, and per-item delivery read acknowledgement.
- Add a "守约与主动提醒" section inside the workbench's existing "WALLA 眼中的我" panel (no new top-level sidebar route) to view/cancel `Commitment`s, manage/revoke `Mute Rule`s, switch proactivity tier and source toggles, and configure optional read-only `MCP Server` signal sources.

## Testing Decisions

- **Test external behavior at four existing high-level seams; never assert on private helpers or internal implementation details.**
- **Seam 1 — Core Domain & Storage (`ProactivityModule` + in-memory SQLite `Store` + fake `ClockPort` / `SystemPowerPort` / `ModelInferencePort` + fake/local dual `ProactiveSourceAdapter`)**:
  - Prior art: existing cognition module, cognition storage, and schema upgrade test suites.
  - Assert zero model calls and zero `Offer` output for muted categories, Tier-A disabled sources, unchanged hashes, `dismissOnce` unchanged fingerprints, invalidated items, and sleep-expired `Commitment`s; verify daily cap rollover and `usage_records` attribution; verify three-way `Commitment` outcome (`resolved_silently`, `needs_offer`, `unverifiable`) and zero autonomous write execution; verify `ignore` never mutates `proactive_mutes`, `accept` only emits `dispatchIntent`, and `v9 → v10` upgrade preserves v9 rows, `data/pi/*`, and `usage_records` with clean `PRAGMA foreign_key_check`.
- **Seam 2 — Pure Projection (`IslandSurfaceProjector` unit + property-based tests)**:
  - Prior art: existing companion window, window topology, and delivery property-based test suites.
  - Assert strict 10-level priority suppression (`desktop_control` / `stealth` / `approval` always beat `offer`), per-item read tracking (workbench visibility on task A does not clear unread delivery for task B), same-`taskId` `delivery + offer` composite single-card merge and convergence, automatic withdrawal on invalidation, and Tier-1/Tier-2 capacity invariants (`focusCard` + `+N` count + non-FIFO `groupedQueue`).
- **Seam 3 — Host Integration & IPC (`HostApp` with injected OS/Power/Model/MCP fakes)**:
  - Prior art: existing cognition host IPC, cognition integration, Stage B integration, and declarative IPC channel guardrail tests.
  - Assert `Home` morning handoff (`list_tasks` outcome summary, read-only `inspect_task`, `manage_commitment` rejecting recurring schedules), `Offer.accept` routing through `Workbench` with `Approval` enforcement intact, `ProactivityScheduler` serial queueing and abort-on-`suspend`/`shutdown` without corrupting pending `Commitment`s, read-only MCP adapter content-hash dedup and automatic pause on `McpDriftError`, `.strict()` IPC schema enforcement, and `check:ui` core/Electron isolation guardrails.
- **Seam 4 — Dual-Window UI & Smoke Verification (React Vitest UI suites + isolated Electron dual-theme UI smoke)**:
  - Prior art: existing island card, island drawer, companion root, cognition panel UI tests, and dual-theme Electron UI smoke harness.
  - Assert Tier-1 `Offer` card and merged `delivery + offer` card rendering, `+N 项` badge navigation into the pinned Tier-2 grouped queue inside the `任务` tab, `···` overflow menu (`refine` / 24h mute / persistent mute), 12-second hover-paused auto-collapse, and the "守约与主动提醒" section inside "WALLA 眼中的我" across dark and light themes with zero console/page errors.

## Out of Scope

- General recurring schedules / Cron jobs (deferred to post-Stage D).
- Lifting the single-slot `Workbench` task concurrency ceiling, `(browserId, tabId)` exclusive leases, `Folder Grant` RW locks, or physical `CodeLead → WALLA` brand rename (Stage D).
- Full-history vector RAG, cloud-hosted 24/7 companion backends, or background screen-polling / OCR loops.
- Allowing `Offer` or `Commitment` to auto-execute write tools, bypass `Approval`, or hold `powerSaveBlocker`.
- On-demand historical archaeology search tool (deferred until real usage proves need).

## Further Notes

- Follow-up real-world calibration after Stage C ships (3–5 days of daily use): audit actual `proactivity:gate` token share via `usage_records`, tune default cooldown/daily-cap thresholds, and confirm L1 retraction stability under primary models (as noted in [research.md](./research.md)).
- Existing `AGENTS.md` red lines remain binding throughout implementation: never touch `data/pi/*` or `usage_records`, never relax CSP, never add unapproved runtime dependencies, and run macOS Electron window tests serially.
