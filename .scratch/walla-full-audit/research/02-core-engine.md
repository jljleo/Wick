# Slice 02: Core Engine
Revision: 0eba8ad

## File Coverage
| File | Total Lines Read | Status | Brief Note |
| --- | --- | --- | --- |
| `src/core/agent-contract.ts` | 88 | 1 finding (`W3+`) | `peerResultSchema` requires `data !== undefined` on `ok: true` capability outcomes |
| `src/core/agent-protocol.ts` | 28 | 1 finding (`P1`) | `agent_turn.text` max `20000` rejects valid messages prefixed with `contextPrompt` |
| `src/core/capability-hub.ts` | 93 | 2 findings (`P2`, `W3+`) | Single-context `formatContextPrompt` early return; early-throw `resolveArtifactPath` loop |
| `src/core/execution-scheduler.ts` | 158 | 2 findings (`P2`) | `resume()` resets full `timeoutMinutes` instead of remaining budget; pre-`#active` timer leak & post-abort re-arm |
| `src/core/intervention-coordinator.ts` | 257 | 1 finding (`P1`) | `!live` recovery calls `#resume` (starts Run) before persisting answered/accepted event |
| `src/core/logging.ts` | 57 | 1 finding (`P2`) | Redaction limited to depth 1–2 and omits `message`/`error`; log files inherit default mode |
| `src/core/process.ts` | 42 | 1 finding (`P1`) | Stale `--goallead-pi` vs `utilityProcess` Mojo argv + POSIX-only `ps` race can falsely confirm live worker gone |
| `src/core/task-interaction.ts` | 77 | 2 findings (`P1`, `P2`) | `minor` plan emits `phase: 'proposed'` pre-`invoke`; `planId`/`revision` mutate before `invoke` succeeds |
| `src/core/workbench.ts` | 1107 | 8 findings (`5 P1`, `2 P2`, `1 W3+`) | `deleteTask` misses `browser-*.png`; `#evictOldestIdle` premature delete; abort/image races; `#ensure`/`#probeLingering`/seam leaks |

## Findings

### [S02-1] [P1] [Trust/Privacy] `deleteTask` quarantine ignores `browser-*.png` screenshots and `browser-tasks/<sessionId>` directory
- **Location**: `src/core/workbench.ts:L599-L661` (verified-static; cross-checked with `src/browser/browser-peer.ts:L230-L231`)
- **Evidence**:
  ```ts
  for (const name of names) {
    if (!name.startsWith('screen-')) continue;
    const file = join(directory, name);
  ```
- **Impact**: `BrowserPeer.saveScreenshot` writes `browser-${randomUUID()}.png` into `data/browser-tasks/<sessionId>/`, which `#quarantineTaskFiles` skips completely. Deleting a task leaves sensitive webpage screenshots and session working directories on disk (violating `CODING_STANDARDS.md` rule 11); additionally, `recover()` never sweeps leftover `.delete-quarantine/` folders after a crash post-DB-delete, and `rollback()` runs `cleanup()` (`rm -rf`) in `finally` even if a `rename` back fails.
- **Recommendation**: Quarantine and delete the full per-session `browser-tasks/<sessionId>/` directory alongside `sessions/<sessionId>/`; only run `cleanup()` in `rollback()` when all `rename()` restorations succeed, and sweep orphaned `.delete-quarantine/` entries on `Workbench.recover()`.

### [S02-2] [P1] [Lifecycle/Concurrency] `#evictOldestIdle` deletes resident before `close()` and swallows exit failures
- **Location**: `src/core/workbench.ts:L985-L998` (verified-static; interacts with `L162-L184`, `L740-L742`, `L1095-L1099`)
- **Evidence**:
  ```ts
  resident.closing = true;
  this.#residents.delete(sessionId);
  this.#interventions.rejectSession(sessionId, new UserError('Agent 正在退出。'));
  void resident.process.close().then(() => { ... }).catch(() => {}).finally(() => this.#onChange(true));
  ```
- **Impact**: Deleting `sessionId` from `#residents` before async `close()` finishes causes `#unconfirmed()` (`L164`) to misclassify the closing resident as a lingering crashed PID—blocking `createTask`/`sendTaskMessage` with `409` and triggering `#probeLingering()` to `SIGTERM`/`SIGKILL` it as `'interrupted'`. It also causes `onExit` (`L741`) to drop cleanup, `shutdown()` (`L1097`) to skip the in-flight close (allowing late `.then()` `this.#record()` calls after `Store.close()`), and `close()` timeouts to be silently swallowed with stale `pid` kept in SQLite.
- **Recommendation**: Route eviction through `#exitAgentForSession(sessionId, 'idle')` (retaining `#residents` entry until `onExit` clears it, clearing `ExecutionScheduler` idle timer, and tracking the closing promise so `shutdown()` awaits it).

### [S02-3] [P1] [Lifecycle/Concurrency] `abortWaiting` triggers `cleanupSession` concurrently with `ScreenCapability.consumeForRun`
- **Location**: `src/core/workbench.ts:L836-L841` and `L672-L688` (verified-static; cross-checked with `src/screen/screen-capability.ts:L201-L220`, `L320-L324`)
- **Evidence**:
  ```ts
  abortWaiting = () => {
    this.#interventions.rejectSession(input.sessionId, new UserError('本次请求已停止。'));
    this.#interventions.cancelPending(input.sessionId, { runId: turn.id });
    void this.#capabilities.cleanupSession(input.sessionId).catch(() => {});
  };
  ```
- **Impact**: If `signal` aborts while `ScreenCapability.consumeForRun` is awaiting disk I/O (`mkdir`/`writeFile`/`rename`), unawaited `cleanupSession` in `abortWaiting` runs `restoreOnAbort(turn.id)` concurrently, clearing `#pending.get(turn.id)` before `consumeForRun` resumes and executes `this.#staged.delete(id)` (`screen-capability.ts:L220`). Subsequent `#runResident` `restoreOnAbort` finds nothing in `#pending`, permanently losing staged images and leaving orphaned `screen-*.png` files on disk.
- **Recommendation**: Do not invoke `ScreenCapability.restoreOnAbort` from `abortWaiting`; let `#runResident`'s `catch` and `settled.finally` serialize `restoreOnAbort` and `cleanupSession` after `consumeForRun` and `entry.process.run` settle (or gate `consumeForRun` with an atomic post-I/O `run.signal.aborted` check before mutating `#staged` and `#pending`).

### [S02-4] [P1] [Lifecycle/Concurrency] `consumed.event` (`screenAttachments`) persisted before post-run abort check and `commit()`
- **Location**: `src/core/workbench.ts:L679-L685` and `L870-L879` (verified-static)
- **Evidence**:
  ```ts
  const result = await entry.process.run({ ...input, images: consumed.images, ephemeralImages: preferences.ephemeral });
  this.#store.agents.event(sessionId, input.id, consumed.event);
  return result;
  ```
- **Impact**: `#runResident` persists `consumed.event` (referencing `screen-<uuid>.<ext>` paths) before `settled` checks `running.signal.throwIfAborted()` (`L871`), empty-text validation (`L872`), milestone capture (`L873`), and `this.#screen?.commit(turn.id)` (`L876`). If abort or validation failure occurs in that window, `settled.finally` calls `restoreOnAbort(turn.id)` (`L904`) and unlinks the image files, leaving an `agent_events` row in SQLite pointing to deleted files (`404` on `readScreenshot`).
- **Recommendation**: Return `{ result, screenEvent: consumed.event }` (or persist `consumed.event` in `settled` atomically alongside `await this.#screen?.commit(turn.id)` after `running.signal.throwIfAborted()` and reply validation pass).

### [S02-5] [P1] [Contract/Validation] `runText` with `BrowserTargetContext` exceeds `residentInputSchema` `20000`-char limit after `startTurn`
- **Location**: `src/core/workbench.ts:L431`, `L808`, `L815` and `src/core/agent-protocol.ts:L7` (verified-static; cross-checked with `src/pi/pi-session.ts:L251`)
- **Evidence**:
  ```ts
  // workbench.ts:L815
  const runText = contextPrompt ? `${contextPrompt}${turn.text}` : turn.text;
  // agent-protocol.ts:L7
  z.object({ kind: z.literal('agent_turn'), runId: z.uuid(), text: z.string().min(1).max(20000),
  ```
- **Impact**: `sendTaskMessage` accepts user `text` up to `20000` chars and inserts the `running` Turn into SQLite (`L812`), then prepends `formatBrowserTargetPrompt` (~200–1,000+ chars). Messages near `19000–20000` chars with a browser target exceed `residentInputSchema` (`20000`), causing `residentWorker` (`src/pi/resident-worker.ts:L45-L46`) to reject the message, emit `agent_error (runId: null)`, kill the worker process, and fail the Run with `'Agent 进程已退出。'`.
- **Recommendation**: Separate `contextPrompt` from `agent_turn.text` on the protocol (or raise the `agent_turn.text` / `pi-session.ts` ceiling above `20000 + maxContextPromptLength`) so host-injected context cannot invalidate user-length-checked turns.

### [S02-6] [P1] [Lifecycle/Bug] Crash-recovery `!live` answer starts new Run before persisting intervention completion event
- **Location**: `src/core/intervention-coordinator.ts:L71-L80` and `L97-L114` (verified-static)
- **Evidence**:
  ```ts
  if (!live) {
    this.#resume(input.sessionId, ...);
  }
  this.#deps.agents.event(input.sessionId, live?.runId ?? persisted!.runId, { ... });
  ```
- **Impact**: On recovered pending interventions (`!live`), `#resume` immediately spawns a worker, writes a new `running` Turn (`startTurn`), and begins execution before `agents.event(...)` marks the pending plan/request as `accepted`/`rejected`/`answered`. If `agents.event(...)` fails (e.g., SQLite error), a live Run is executing while the old intervention stays `pending`, enabling duplicate answer/resume once idle.
- **Recommendation**: Wrap Turn creation + terminal intervention event persistence in one SQLite transaction before launching the scheduler/worker on the `!live` path (or persist the terminal intervention event atomically with `startTurn` inside `#resume`, rolling back both on pre-flight failure).

### [S02-7] [P1] [Process/Recovery] `recoverAgentProcess` uses stale `--goallead-pi` flag, POSIX-only `ps`, and treats missing markers as dead PIDs
- **Location**: `src/core/process.ts:L20-L28` (verified-static; cross-checked with `src/electron/host-app.ts:L397-L399`)
- **Evidence**:
  ```ts
  try { command = (await exec('ps', ['-p', String(pid), '-o', 'command='], { timeout: 3000 })).stdout; }
  catch { return false; }
  if (!/pi-(?:(?:control|session)-)?worker\.mjs|--goallead-pi/i.test(command)) {
    return !command.includes(marker);
  }
  ```
- **Impact**: (1) `host-app.ts:L399` spawns `utilityProcess.fork` with `--goallead-agent` (not `--goallead-pi`), and Electron passes `modulePath`/`args` via Mojo `NodeServiceParams` rather than guaranteed OS `argv`; if `ps` omits the worker filename and marker for a live `Electron Helper` utility process, `!command.includes(marker)` returns `true`, leaving an orphaned worker alive while releasing `pid`. (2) If the process exits between `process.kill(pid, 0)` (`L13`) and `ps` (`L21`), `catch` returns `false` without re-checking `ESRCH`. (3) POSIX-only `ps` fails with `ENOENT` on Windows, permanently locking `#unconfirmed()`.
- **Recommendation**: Check Electron `app.getAppMetrics()` / OS process verification safely without assuming `utilityProcess` `args` always appear in `ps -o command=`, re-check `process.kill(pid, 0)` (`ESRCH`) when `ps` fails, replace `--goallead-pi` with a matched runtime marker (or `execArgv` marker / helper PID verification), and handle non-POSIX platforms before Wave 7.

### [S02-8] [P1] [Lifecycle/Bug] `submit_plan` emits `phase: 'proposed'` for `minor` plans before `awaitPlan`
- **Location**: `src/core/task-interaction.ts:L46-L50` (verified-static; cross-checked with `src/core/intervention-coordinator.ts:L48-L54` and `src/storage/agent-store.ts:L243`)
- **Evidence**:
  ```ts
  const plan = { ...input, planId, revision, phase: 'proposed' as const };
  emit({ kind: input.change === 'material' ? 'status' : 'change',
    text: input.change === 'initial' ? `初始方案：${input.summary}` : `方案修订 ${revision}：${input.summary}`,
    exitCode: null, plan });
  return execute({ kind: 'plan', plan }, signal);
  ```
- **Impact**: `minor` revisions are non-blocking and auto-accepted by `InterventionCoordinator.awaitPlan`, yet `submit_plan` emits `phase: 'proposed'` over `agent_event` before `peer_request` arrives. `AgentRecords.pending()` treats any `plan.phase === 'proposed'` as a pending blocker, creating a transient phantom pending card—and if the Run aborts or `invoke` throws between `emit` and `awaitPlan`, that `minor` plan remains permanently stuck in `pending()`, blocking subsequent `sendTaskMessage` calls (`409 请先处理当前待办`).
- **Recommendation**: Skip emitting `phase: 'proposed'` in `task-interaction.ts` for `change === 'minor'` (let `InterventionCoordinator.awaitPlan` be the single writer of `phase: 'accepted'`), or emit `phase: 'accepted'` directly for `minor`.

### [S02-9] [P2] [Lifecycle/Bug] `submit_plan` mutates `planId`/`revision` irreversibly before `invoke` succeeds
- **Location**: `src/core/task-interaction.ts:L39-L51` (verified-static)
- **Evidence**:
  ```ts
  if (input.change === 'initial') {
    if (planId) throw new UserError('当前任务已有方案，请提交 minor 或 material 修订。');
    planId = randomUUID(); revision = 1;
  } else {
    if (!planId) throw new UserError('请先提交 initial 方案，再提交修订。');
    revision += 1;
  }
  ```
- **Impact**: Because resident sessions persist across turns, if `invoke({ kind: 'plan', plan })` fails before reaching `awaitPlan` (e.g., `signal` aborted or host error), `planId` and `revision` remain mutated in memory—rejecting future `initial` calls (`当前任务已有方案`) and skipping revision numbers.
- **Recommendation**: Commit `planId` and `revision` updates only after `execute({ kind: 'plan', plan }, signal)` succeeds (or restore previous `{ planId, revision }` in a `catch` block when `invoke` fails prior to registration).

### [S02-10] [P2] [Lifecycle/Concurrency] `ExecutionScheduler` resets full `timeoutMinutes` on `resume()` and can leak/re-arm timers
- **Location**: `src/core/execution-scheduler.ts:L95-L108` (verified-static)
- **Evidence**:
  ```ts
  const pause = () => { if (timer) { clearTimeout(timer); timer = null; } };
  const resume = () => {
    pause();
    if (this.#deps.isSessionWaiting(input.sessionId)) return;
    timer = setTimeout(() => { timedOut = true; deadline.abort(); }, this.#deps.settings().timeoutMinutes * 60_000);
    timer.unref();
  };
  ```
- **Impact**: (1) `resume()` restarts the full `timeoutMinutes` countdown rather than subtracting prior active elapsed time, letting a Run that triggers repeated interventions bypass `timeoutMinutes` indefinitely. (2) Calling `resume()` (`L107`) before `input.handlers(signal)` (`L108`) leaks an uncancelled timeout timer if `handlers()` throws synchronously. (3) `resume()` lacks a `signal.aborted` guard, so `InterventionCoordinator.#wait`'s `.finally()` re-arms a fresh timeout timer on an already-aborted Run while waiting for `settle()`.
- **Recommendation**: Track `remainingMs` across `pause`/`resume`, return early in `resume()` when `controller.signal.aborted || deadline.signal.aborted`, and invoke `resume()` only after `input.handlers(signal)` and `#active.set(...)` succeed.

### [S02-11] [P2] [Lifecycle/Bug] `#ensure` startup failure keeps dead `Resident` reusable with `closing = false` when `close()` fails
- **Location**: `src/core/workbench.ts:L698-L702`, `L710-L715`, `L774-L782` (verified-static)
- **Evidence**:
  ```ts
  }).catch(async error => {
    if (this.#residents.get(sessionId) === entry) {
      if (this.#store.workspace.forSession(sessionId)) {
        this.#record(sessionId, { status: 'failed', action: '启动失败', error: failure(error) });
      }
      try { await handle.close(); } catch { /* Keep the handle until exit is confirmed. */ }
    }
    throw error;
  });
  ```
- **Impact**: If `handle.ready` rejects and `handle.close()` fails (unconfirmed exit), `entry` intentionally stays in `#residents`, but `entry.closing` remains `false`. Subsequent `#resident()`/`#ensure()` calls reuse that dead entry with an already-rejected `entry.ready` instead of throwing `409` (`Agent 正在退出`) or attempting recovery.
- **Recommendation**: Set `entry.closing = true` (and `status: 'stopping'`) before calling `await handle.close()` in `entry.ready`'s catch handler.

### [S02-12] [P2] [Lifecycle/Concurrency] `#probeLingering` runs unawaited without existence checks or error isolation
- **Location**: `src/core/workbench.ts:L166`, `L172-L184` (verified-static)
- **Evidence**:
  ```ts
  if (lingering.length) void this.#probeLingering();
  ...
  const stopped = await recoverAgentProcess(agent.pid, ...).catch(() => false);
  if (!stopped || this.#residents.has(agent.id)) continue;
  this.#record(agent.id, { pid: null, status: 'interrupted', action: '已中断，可重新启动', error: null });
  ```
- **Impact**: During the 300–500ms `recoverAgentProcess` await, if the task is deleted or `Workbench.shutdown()` + `Store.close()` completes, `#record(...)` throws `404` or closed-DB errors—aborting probes for remaining lingering agents and producing an unhandled promise rejection (`L166` has no `.catch()`).
- **Recommendation**: Guard `L180` with `if (this.#shuttingDown || !this.#store.workspace.forSession(agent.id)) continue;`, wrap `#record` in `try/catch`, await active `#probeLingering` in `shutdown()`, and attach `.catch(() => {})` at `L166`.

### [S02-13] [P2] [Trust/Privacy] Structured logger redaction is shallow and omits `message`/`error` keys
- **Location**: `src/core/logging.ts:L33`, `L40-L54` (verified-static)
- **Evidence**:
  ```ts
  paths: ['apiKey', '*.apiKey', 'token', '*.token', ... 'path', '*.path', 'url', '*.url'],
  ```
- **Impact**: Pino's `*.key` syntax only redacts depth 1–2; nested objects at depth >=3 leak unredacted keys, and `message`/`error` fields (passed raw from caught `Error.message` in `host-app.ts:L477, L560, L1188`) are written raw to log files (which also omit explicit `0o600` mode on creation).
- **Recommendation**: Add multi-depth paths or recursive redaction (including `error`/`message` secret scrubbing matching `scripts/doctor.mjs`), and ensure restrictive file mode (`0o600`) when opening file destinations.

### [S02-14] [P2] [Design/Seam] `Workbench` leaks capability internals (`#screen`, `BrowserTargetContext`, `readScreenshot`) around `CapabilityHub`
- **Location**: `src/core/workbench.ts:L35-L36`, `L59`, `L95-L96`, `L566-L585`, `L808` (verified-static)
- **Evidence**:
  ```ts
  const screenAttachment = event.screenAttachments?.find(attachment => attachment.path === input.path);
  const limit = screenAttachment ? MAX_IMAGE_BYTES : 10 * 1024 * 1024;
  ...
  if (!screenAttachment && (bytes.length < 8 || bytes.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a'))
  ```
- **Impact**: `Workbench` duplicates/bypasses `CapabilityHub` by hardcoding `BrowserCapability` instantiation (`L95`), holding direct `#screen` hooks (`L59`, `L668-L691`, `L876`, `L904`), exposing `BrowserTargetContext` types in its public API (`L35-L36`, `L425`, `L520`), and inspecting `event.screenAttachments` in `readScreenshot` to apply different size/magic rules for browser vs screen artifacts.
- **Recommendation**: Move artifact size/MIME/data-URL reading behind `CapabilityAdapter` / `CapabilityHub` and register capability adapters via constructor injection rather than hardcoding `BrowserCapability` and `#screen` branches in `Workbench`.

### [S02-15] [W3+] [Wave 3–7 Handoff] Core engine traps for Wave 3–6 multi-context, capability outcomes, and unlimited concurrency
- **Location**: `src/core/workbench.ts:L65`, `L808`, `L987-L989`; `src/core/capability-hub.ts:L55-L69`; `src/core/agent-contract.ts:L69`; `src/browser/browser-capability.ts:L156-L157` (verified-static)
- **Evidence**:
  ```ts
  // workbench.ts:L987-L989
  .filter(([id, resident]) => !resident.closing && !this.#scheduler.runId(id)) ...
  if (!idle) throw new UserError('最多同时保持 4 个后台运行中的任务，请先释放一个已完成任务的后台会话。', 409);
  // capability-hub.ts:L55-L60
  for (const adapter of this.#adapters.values()) { const prompt = adapter.formatContextPrompt(context); if (prompt) return prompt; }
  // agent-contract.ts:L69
  .refine(value => value.ok ? value.data !== undefined && !value.error : !!value.error && value.data === undefined)
  ```
- **Impact**:
  1. **Wave 6 Concurrency vs LRU Cap 4**: Once Wave 6 removes `ExecutionScheduler`'s single-run lock, `Workbench.#maxResidents = 4` + `!this.#scheduler.runId(id)` will throw `409` whenever 4 tasks are simultaneously running or waiting on interventions (violating Wave 6's "unlimited concurrency; `waiting_intervention` does not occupy slots").
  2. **Wave 3–5 Multi-Context**: `CapabilityHub.formatContextPrompt` returns after the first non-null match and `Workbench.#sendMessage` accepts only one `target`, dropping secondary contexts when Wave 3–5 combines auto-screen, browser tab, and local path contexts.
  3. **Wave 5 Void Capabilities**: `peerResultSchema` rejects `ok: true` with `data: undefined` even though `CapabilityOutcome.data` (`capability-hub.ts:L19`) is optional; side-effect-only Wave 5 tools (e.g., Trash delete/mkdir) returning `{ event }` without `data` will fail schema validation.
  4. **Wave 5 Multi-Capability Events**: `BrowserCapability.resolveArtifactPath` throws immediately if `event.browserAction` is present without a matching `screenshot`, short-circuiting `CapabilityHub.resolveArtifactPath` before subsequent adapters can inspect the event.
- **Recommendation**: (1) Allow waiting/idle LRU hibernation or decouple resident cap from `waiting_intervention` in Wave 6; (2) iterate and join all matching `formatContextPrompt` fragments in `CapabilityHub`; (3) relax `peerResultSchema` when `ok: true` (`!value.error`) or standardize `data: null` default in `#peer`; (4) return `null` from `resolveArtifactPath` whenever an event's artifact doesn't match that adapter.

## Clean Areas / Notes
- `Workbench` pre-flight failure path (`L812-L868`), `requestId` idempotency (`L316-L323`, `L432`, `L527`, `L800`), `taskSubmission` (`L450-L469`), and `selectTaskModel` per-task isolation (`L260-L274`) enforce strict single-task ownership and never touch `data/pi/` or `usage_records`.
- `ExecutionScheduler` (`L99`, `L119-L126`) and `InterventionCoordinator` (`L47-L56`, `L81-L84`, `L115-L118`, `L122-L132`, `L154-L160`, `L217-L224`) accurately handle `minor` non-blocking plans, concurrent live waiter pause/resume reference counting (`isSessionWaiting`), live waiter one-shot deletion after DB write, and crash-recovery pending preservation without appending fake terminal events.
- `Workbench.#stopTask` (`L969-L982`), `ExecutionScheduler`, and `CapabilityHub.cleanupSession` (`L88-L92`) never close user browser processes or existing browser tabs, and `Workbench.shutdown()` (`L1093-L1106`) cleanly resets `#shuttingDown` on failure so host shutdown remains retryable.
