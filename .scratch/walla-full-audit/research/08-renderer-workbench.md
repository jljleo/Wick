# Slice 08: Renderer Workbench
Revision: 0eba8ad

## File Coverage
| File | Total Lines Read | Status | Brief Note |
| --- | --- | --- | --- |
| `src/renderer/workbench/ArtifactGallery.tsx` | 212 | OK | Bounded 40-item / 2 MiB cache, no error caching, ephemeral `path: null` filtered cleanly |
| `src/renderer/workbench/ExecutionTimeline.tsx` | 108 | 3 findings | `waiting` status shows active progress/spinner; failed/cancelled runs show green check; empty-text non-screenshot edge |
| `src/renderer/workbench/InterventionPanel.tsx` | 342 | 4 findings | Missing `paused` guard & `archived` review guard; `input` w/ options mismatch; missing 4000-char/IME checks; stuck error state |
| `src/renderer/workbench/PermanentChatView.tsx` | 658 | 6 findings | No `InterventionPanel`/Stop UI for `Home`; silent `workspace.busy` Enter dead-end; retry/target bugs; `@` Enter & blur timer; no auto-scroll; stale wording |
| `src/renderer/workbench/TaskComposer.tsx` | 391 | 4 findings | Voice draft bypasses `submissions` clear; `onPaste`/`onDrop`/`ImageContextBar` missing running/blocked guards; duplicated composer logic; `待办` wording |
| `src/renderer/workbench/TaskDetail.tsx` | 366 | 4 findings | Legacy empty-text screenshots dropped; scroll ignores streaming events/panel height; `AlertDialogAction` closes before delete resolves; title IME Enter |
| `src/renderer/workbench/TaskSidebar.tsx` | 412 | 6 findings | Grouped vs ungrouped arrow keys + rename input hijack; unsorted FIFO queue; archived/failing body search; resize listener leak; hidden delete error |
| `src/renderer/workbench/WorkbenchView.tsx` | 382 | 4 findings | `localDraft` omits `getTaskSubmission` & `VoiceInputButton`; uncleaned `'draft'` staged images; handoff leaves stale `submissions`; `W3+` `taskReferenceIds`/`busy` traps |

## Findings

### [S08-1] [P1] [MVP 遗留 / 能力阉割 / 定位偏移] `PermanentChatView` lacks `InterventionPanel`, browser-outcome review, and Stop/Pause controls, permanently deadlocking `Home`
- **Location**: `src/renderer/workbench/PermanentChatView.tsx:L246-L251`, `L343`, `L353-L424`, `L638` (verified-static)
- **Evidence**: `L246-L251` blocks sending when `existing.status === 'running' || existing.pending.length || needsBrowserOutcomeReview(existing)`, while `L354-L424` renders only messages, `TaskReference`, and `PromptInput` (no `<InterventionPanel>`, no `<ExecutionTimeline>`, no Pause/Stop). Yet `WorkspaceRecords.createTask` (`src/storage/workspace-store.ts:L87-L109`) assigns `BROWSER_AGENT_TOOL_IDS` (including `submit_plan`, `request_user_input`, and browser tools) to every task including `Home`, and `selectWorkTasks` (`src/renderer/store/app-store.ts:L39-L41`) excludes `homeTaskId` from `TaskSidebar`, `IslandApprovalCard`, and `IslandDrawer`.
- **Impact**: If any `Home` Run invokes `submit_plan`, `request_user_input`, hits `browserOutcomeUncertain`, or hangs in `running`, the user has zero UI anywhere in WALLA to answer, confirm, or stop it — permanently deadlocking `Home`. Additionally, `targetBlocked` (`L343`) ignores `home`, leaving Send styled `primary` (`L638`) when `home` is blocked.
- **Recommendation**: Mount `<InterventionPanel task={home} />` (and active Run Stop/Pause controls / `<ExecutionTimeline>`) inside `PermanentChatView` whenever `home` is present, and include `home` blocking state in `targetBlocked`.

### [S08-2] [P1] [编码与生命周期缺陷] `TaskComposer` voice draft and `WorkbenchView` companion handoff fail to invalidate `submissions.current[taskId]`
- **Location**: `src/renderer/workbench/TaskComposer.tsx:L83-L92`, `L136-L145`; `src/renderer/workbench/WorkbenchView.tsx:L94-L101` (verified-static)
- **Evidence**:
  ```tsx
  // TaskComposer.tsx:87 (bypasses update() at L94-L99)
  onDraftChange({ ...draft, text: appendVoiceTranscript(draft.text, consumed.text) });
  // WorkbenchView.tsx:95-101
  setDrafts(current => ({ ...current, [explicitTaskId]: { text: handoff.text, ...(handoff.target ? { target: handoff.target } : {}) } }));
  ```
  Neither clears `submissions.current[taskId]`, whereas `PermanentChatView.tsx:192` and `IslandDrawer.tsx:253` reset `operation.current = null` / `request.current = null` on voice draft insertion.
- **Impact**: After a failed send on a task (`submissions.current[task.id]` still holds the old `text` and `requestId`), appending a voice draft or receiving a companion handoff with unchanged `stagedImageIds` causes `TaskComposer.tsx:136` to reuse the stale `PendingSubmission` — silently sending the old pre-edit text (or throwing `409` if the old `requestId` had applied).
- **Recommendation**: Delete `submissions.current[task.id]` inside `TaskComposer` when consuming a voice draft (or route through `update()`), and clear `submissions.current[explicitTaskId]` in `WorkbenchView`'s handoff handler.

### [S08-3] [P1] [MVP 遗留 / 能力阉割 / 定位偏移] `WorkbenchView` new-task draft (`localDraft`) omits `getTaskSubmission` reconciliation, `VoiceInputButton`, and `target`/`createTask` retry guards
- **Location**: `src/renderer/workbench/WorkbenchView.tsx:L155-L206`, `L344-L360` (verified-static)
- **Evidence**:
  - `L201-L203` only calls `setMainError(formatUiError(caught).message)` — no `getTaskSubmission` check on `INTERNAL_ERROR`/`null` (unlike `PermanentChatView.tsx:302-330`, `TaskComposer.tsx:179-212`, `IslandDrawer.tsx:527-546`).
  - `L197-L200` calls `setLocalDraft(null)` before `await refresh()` and `onSelectTask(taskId)`; if `refresh()` rejects, `onSelectTask(taskId)` never runs.
  - `L349` updates `localDraft.target` without rotating `requestId`, and if `createTask` had a lost response (`localDraft.taskId` still unset), editing `text` and retrying reuses the same `operationId` (`L185`), hitting `409 操作状态已变化` (`workbench.ts:214`).
  - `L344-L360` has no `<VoiceInputButton>`, breaking `CODING_STANDARDS.md` #10 parity across all 4 composers.
- **Impact**: Lost IPC responses on new task creation strand `localDraft` open with untracked `stagedImages` or lock retries behind `409`; post-commit refresh failure drops the user back into `Home` instead of the new task; new-task draft cannot use voice input.
- **Recommendation**: Extract the shared task-creation + `getTaskSubmission` reconciliation + `requestId`/`operationId` lifecycle into a shared helper/component used by both `WorkbenchView` and `TaskComposer`, and align `VoiceTarget` / toolbar parity for new-task drafts.

### [S08-4] [P1] [编码与生命周期缺陷] `PermanentChatView` & `WorkbenchView` silently swallow `Enter` when `workspace.busy` is true, and `PermanentChatView` loses `pending.taskId` / keeps `/task ` on retry
- **Location**: `src/renderer/workbench/PermanentChatView.tsx:L112-L115`, `L219`, `L252-L257`, `L482`, `L506-L508`, `L634`, `L639`; `src/renderer/workbench/WorkbenchView.tsx:L156`, `L357` (verified-static)
- **Evidence**:
  - `PermanentChatView.tsx:219` (`if (... || sending || workspace?.busy) return;`) and `WorkbenchView.tsx:156` (`if (... || creating || workspace?.busy) return;`) silently ignore `Enter` on an enabled `PromptInputTextarea` while another task runs (`workspace.busy === true`), with zero alert/explanation (unlike `TaskComposer` and `IslandDrawer`, which allow submission and display `409` busy controls). `PermanentChatView.tsx:464, 634, 639` also disable `ImageContextBar` and `VoiceInputButton`.
  - `PermanentChatView.tsx:114` (`setBrowserTarget`) and `L482` (`取消独立任务`) set `operation.current = null` even when `operation.current.taskId` is already created, and `L507` overwrites `operation.current.text` with raw `value` without stripping a leading `/task `.
- **Impact**: Users typing in `Home` or `新任务` while any task runs hit `Enter` and see nothing happen; after a failed `独立任务` send where `createTask` succeeded, changing the browser tab creates a duplicate blank Task on retry, and editing `/task a` → `/task b` sends the literal `'/task b'` prefix.
- **Recommendation**: Replace silent `workspace?.busy` early returns/disabling with explicit busy feedback (or server `409` handling matching `TaskComposer`), preserve `pending.taskId` across `setBrowserTarget`, and normalize `/task ` in `PermanentChatView` before updating `operation.current.text`.

### [S08-5] [P1] [信任边界、隐私与安全] Staged images leak across `'draft'` reset/switch and task deletion, and `TaskComposer` / `PermanentChatView` allow paste/drop while disabled/running
- **Location**: `src/renderer/workbench/WorkbenchView.tsx:L122-L130`, `L149-L153`, `L196-L200`; `src/renderer/workbench/TaskComposer.tsx:L231-L248`, `L257`; `src/renderer/workbench/PermanentChatView.tsx:L434-L451`; `src/renderer/workbench/TaskSidebar.tsx:L394-L403`; `src/renderer/workbench/TaskDetail.tsx:L258` (verified-static)
- **Evidence**:
  - Neither `openDraftComposer` (`WorkbenchView.tsx:122-130`) nor `handleSelectTask` (`L149-L153`) discards `localImages` or clears `screenContexts['draft']`; nor does `submitLocalDraft` (`L196-L200`) clear `'draft'` immediately on submit (reconciliation waits until the Run finishes).
  - Deleting a task (`TaskSidebar.tsx:394-403`, `TaskDetail.tsx:258`) leaves `screenContexts['task:${taskId}']` and its `ScreenCapability.#staged` buffers in memory.
  - `TaskComposer.tsx:231-248` (`onPaste`/`onDragOver`/`onDrop`) omits `if (busy || blocked || task.status === 'running') return;`, `ImageContextBar` at `L257` omits `task.status === 'running'`, and `PermanentChatView.tsx:434-451` omits `sending || workspace?.busy`. All 3 composers call `event.preventDefault()` unconditionally in `onDrop` even when no files are dropped.
- **Impact**: Abandoning `新建任务` (or starting a second `新建任务` while the first is still running) resurrects old screenshots/images into the new task draft and keeps up to 32 MiB/image staged in host memory; clicking `×` on an already-consumed image during `running` triggers a 404 from `ScreenCapability.discard`; dropping onto a blocked/archived composer still stages images, and native text drag-drop into the textarea is blocked.
- **Recommendation**: Extract a shared paste/drop helper gated by disabled/running state that only prevents default when `Files` are present; discard & clear `'draft'` staged images on draft cancel/reset and `'task:${taskId}'` staged images on task deletion; disable `ImageContextBar` and `VoiceInputButton` while `task.status === 'running'` in `TaskComposer`.

### [S08-6] [P1] [编码与生命周期缺陷] `TaskSidebar` keyboard navigation, FIFO queue order, search, resize listener cleanup, and delete error display defects
- **Location**: `src/renderer/workbench/TaskSidebar.tsx:L65-L88`, `L90-L101`, `L103-L114`, `L123-L133`, `L208-L218`, `L249-L263`, `L308-L311`, `L394-L403` (verified-static)
- **Evidence**:
  - `L90-L101`: `orderedIds = visible.map(task => task.id)` follows ungrouped `tasks` order while `L208-L218` renders 3 groups (`等你点头`, `进行中`, `已完成 / 待命`); `handleListKeyDown` also intercepts `ArrowUp`/`ArrowDown` inside `<Input aria-label="重命名任务">` (`L249`), and `TaskComposer.tsx:80` steals focus out of the sidebar on selection change.
  - `L208-L218`: `等你点头` is not sorted FIFO by `updatedAt` (diverging from `selectPendingInterventions` at `app-store.ts:45`), and `已完成 / 待命` stays in SQLite `rowid` creation order on 50+ lists.
  - `L65-L70`: skips `!task.archivedAt` (so body search never works on the `已归档` tab, and `app-store.ts:242` evicts archived `taskDetails`), fires up to 100 concurrent `getTask` calls on the first search character, and re-runs for every `taskDetails` update whenever any single task fails `refreshTask`.
  - `L103-L114`: `window.addEventListener('mousemove' / 'mouseup')` has no unmount cleanup if `TaskSidebar` collapses (`Cmd+\`) mid-drag.
  - `L123-L133, L249-L263`: inline rename lacks `> 160` length validation and IME `isComposing` `Enter` guard; `L394-L403`: failed `deleteTask` sets `actionError` in the sidebar *behind* the still-open `AlertDialog`.
  - `L308-L311`: row `...` button lacks `group-focus-within:pointer-events-auto group-focus-within:opacity-100`.
- **Impact**: Keyboard arrow navigation jumps out of visual order, breaks inline rename, and loses focus; FIFO queue order disagrees with the Island card; 50+ task search spams IPC and fails on archived tasks; failed deletion shows no error inside the confirmation modal.
- **Recommendation**: Derive `orderedIds` from rendered group order and ignore events inside `<input>`; align `等你点头` FIFO sort with `selectPendingInterventions` and sort `已完成 / 待命` by `updatedAt` desc; track failed/attempted search fetches and bound concurrency; clean up drag listeners on unmount; show delete errors inside the `AlertDialog`.

### [S08-7] [P2] [编码与生命周期缺陷] `PermanentChatView` `@mention` `Enter` on empty filter, uncleaned `onBlur` timer, missing `onCompositionEnd`, and missing stream auto-scroll
- **Location**: `src/renderer/workbench/PermanentChatView.tsx:L122`, `L312`, `L355`, `L509-L553` (verified-static)
- **Evidence**:
  - `L546-L552`: `else if (pickerOpen && event.key === 'Enter' && !event.nativeEvent.isComposing && filteredTasks[safeIndex])` falls through to `void send()` when `pickerOpen` is true and `filteredTasks` is empty (`@不存在`).
  - `L509-L522`: skips `@` matching while `isComposing === true` without an `onCompositionEnd` handler; `L529-L534` creates an uncleaned `setTimeout(..., 120)` in `onBlur`.
  - `L355`: `.permanent-stream` has no bottom-pinned auto-scroll on new messages (unlike `TaskDetail.tsx:69-74`).
  - `L312`: `getTaskSubmission` passes `messageBaseline: 0`, so an un-applied repeat message (`"继续"` or image-only prompt) matches historical user messages and returns `'ambiguous'` instead of `'not-applied'`. Also `voiceHint` (`L122`, and `TaskComposer.tsx:54`) is never cleared on edit/send.
- **Impact**: Pressing `Enter` on an unmatched `@query` prematurely submits raw `@query` text; long `Home` histories (50+ messages) do not scroll new replies into view; repeat-text lost responses are flagged ambiguous instead of not-applied.
- **Recommendation**: Block `Enter` from sending whenever `pickerOpen` is true; add `onCompositionEnd` and clear the `onBlur` timeout on unmount; share `TaskDetail`'s pinned-bottom scroll behavior; pass `details[taskId]?.messageCursor ?? 0` to `getTaskSubmission`.

### [S08-8] [P2] [编码与生命周期缺陷] `ExecutionTimeline` & `TaskDetail` status-icon/progress, legacy empty-text screenshot, scroll, and delete-dialog issues
- **Location**: `src/renderer/workbench/ExecutionTimeline.tsx:L25-L26`, `L45-L48`, `L61-L65`; `src/renderer/workbench/TaskDetail.tsx:L69-L74`, `L126`, `L149-L177`, `L257-L261` (verified-static)
- **Evidence**:
  - `ExecutionTimeline.tsx:25-26`: `const active = run?.status === 'running' || ...` stays `true` when `detail.task.status === 'waiting'` (since `agent_turns.status` remains `'running'` while waiting for Plan/Input), keeping the pulsing dot, `正在执行`, and `<Progress active />` running while blocked on user input.
  - `ExecutionTimeline.tsx:61-65`: non-active timelines always render a green `<Check className="text-[var(--status-green)]" />` even for `failed`, `cancelled`, or `interrupted` Runs.
  - `TaskDetail.tsx:126`: `detail?.events.some(event => event.runId === null && event.text.trim())` omits legacy (`runId: null`) events that have empty text and screenshots; `ExecutionTimeline.tsx:45-48` renders `已执行 0 步` with an empty `<details>` if an event has empty text and only `ephemeral` `screenAttachments` (`path: null`) or screenshot-less `browserAction`.
  - `TaskDetail.tsx:69-74`: auto-scroll watches only `[task.id, messageCount]`, ignoring streaming `detail.events.length` growth and `InterventionPanel` shrinking `.task-content`. `L257-L261` wraps Delete in `<AlertDialogAction asChild>` (closing the dialog before `deleteTask` resolves, with no `disabled={working}`); `L149-L177` title rename lacks an IME `isComposing` guard on `Enter`.
- **Impact**: Waiting/failed Runs show misleading active-progress or green-check indicators; legacy empty-text screenshots vanish; streaming steps scroll below the viewport; deletion closes the confirmation modal before async teardown finishes.
- **Recommendation**: Treat `active` as `false` when `task.status === 'waiting'`, map failed/cancelled/interrupted Run icons to semantic error/idle icons, include screenshot-bearing legacy events in `hasLegacyEvents`, update scroll-pin when `events.length` changes while active & pinned, and match `TaskSidebar`'s async delete `AlertDialog` pattern.

### [S08-9] [P2] [编码与生命周期缺陷] `InterventionPanel` `paused`/`archived` guards, `input`-with-options mismatch, missing 4000-char/IME validation, and stuck error state
- **Location**: `src/renderer/workbench/InterventionPanel.tsx:L52-L103`, `L105-L197`, `L209-L210`, `L227`, `L233-L256` (verified-static)
- **Evidence**:
  - `L209-L210`: `pendingBlocked = reviewNeeded || Boolean(task.archivedAt)` omits `task.status === 'paused'` (rejected with `409` by `InterventionCoordinator` -> `#assertWritable`), while `L246-L255` leaves `我已核对并确认` enabled with `variant="primary"` even when `task.archivedAt` is set.
  - `L52-L103`: shares one branch for `choice` and `input`; when an `input` request provides `options`, clicking an option without text submits `{ optionId }`, which `validateAnswer` (`intervention-coordinator.ts:256`) rejects (`'请输入回答内容。'`). Selected option pills (`L68`, `L161`) cannot be deselected.
  - `L88`, `L171`: omit `maxLength={4000}` (`userAnswerSchema` limit), and `kind === 'questions'` (`L106-L185`) `<Input>` inside `<form>` lacks an IME `isComposing` check on `Enter`.
  - `L227` & `L233-L237`: `if (!reviewNeeded && !task.pending.length && !error) return null;` keeps an undismissable error alert mounted forever if `task.pending` clears via background sync after a failed submission.
- **Impact**: Users can trigger avoidable `400`/`409` validation errors or end up with an orphan error banner after a Run is cancelled/timed out.
- **Recommendation**: Add `task.status === 'paused'` to `pendingBlocked`, guard `review-card` when archived, separate `input` vs `choice` submission validation (or require `text` when `kind === 'input'`), enforce 4000-char / IME guards, and add a dismiss button + empty-pending cleanup for `error`.

### [S08-10] [P2] [MVP 遗留 / 能力阉割 / 定位偏移] Stale `GLOSSARY.md` `_Avoid_` terminology and inconsistent `Home` title creation
- **Location**: `src/renderer/workbench/PermanentChatView.tsx:L74`, `L271`; `src/renderer/workbench/TaskComposer.tsx:L303`; `src/renderer/workbench/WorkbenchView.tsx:L14`, `L63` (verified-static)
- **Evidence**: `PermanentChatView.tsx:271` creates the `Home` task with `title: 'WALLA 常驻对话'` (persisted into SQLite and `usage_records`), whereas `TaskSidebar.tsx:158` and `IslandDrawer.tsx:60` use `'WALLA · 专属对话'`, `TaskDetail.tsx:143` uses `'返回专属对话'`, and `host-app.ts:964` uses `'新对话'`. `GLOSSARY.md` places `Permanent Chat` under `_Avoid_` for `Home`; `TaskComposer.tsx:303` also still says `请先处理上方待办。` instead of `待处理事项`.
- **Impact**: `WALLA 常驻对话` leaks into `设置 → 模型与用量` usage tables and `TaskSidebar` during creation races, conflicting with the standardized `WALLA · 专属对话` / `专属对话` vocabulary.
- **Recommendation**: Standardize the persisted `Home` title to `'WALLA · 专属对话'` across `PermanentChatView` and `host-app.ts`, and replace `待办` UI copy with `待处理事项`.

### [S08-11] [P2] [设计与坏味道] Heavy code duplication across the 3 workbench composers (plus `IslandDrawer`) and inline 4th composer in `WorkbenchView`
- **Location**: `src/renderer/workbench/WorkbenchView.tsx:L208-L215`, `L272-L364`; `src/renderer/workbench/PermanentChatView.tsx:L142-L152`, `L252-L330`, `L434-L451`; `src/renderer/workbench/TaskComposer.tsx:L62-L73`, `L136-L212`, `L231-L248`; `src/renderer/workbench/TaskSidebar.tsx:L22-L29` (verified-static)
- **Evidence**: `onPaste`/`onDragOver`/`onDrop` image-staging handlers, `browserChoices`/stale-target derivation, `unconfigured` predicates, and `getTaskSubmission` + `trackImageSubmission` reconciliation are copy-pasted across `PermanentChatView`, `TaskComposer`, `WorkbenchView`'s 92-line inline `localDraft` composer, and `IslandDrawer`; `relativeTime` is also duplicated between `TaskSidebar.tsx:22-29` and `IslandDrawer.tsx:106-113`.
- **Impact**: Every bug fix or capability addition (e.g., `getTaskSubmission`, `VoiceInputButton`, paste/drop disabled guards) has repeatedly drifted across the 4 surfaces.
- **Recommendation**: Extract shared hooks/helpers (`useComposerImageDrop`, `useBrowserChoices`, `reconcileTaskSubmission`, `formatRelativeTime`) and move `localDraft` into a dedicated component sharing submission logic with `TaskComposer`.

### [S08-12] [W3+] [Wave 3–7 演进陷阱] Ephemeral `taskReferenceIds`, `Home` creation race (`homeTaskId`), and global `workspace.busy` lock baked into workbench UI
- **Location**: `src/renderer/workbench/WorkbenchView.tsx:L68`, `L373-L376`; `src/renderer/workbench/PermanentChatView.tsx:L135`, `L154-L173`, `L219`, `L270-L278`, `L639`; `src/renderer/workbench/TaskComposer.tsx:L213-L218` (verified-static)
- **Evidence**:
  - `WorkbenchView.tsx:68` holds `taskReferenceIds` in volatile `useState<string[]>([])`; `PermanentChatView.tsx:270-277` creates `Home` via `createTask` (`syncScope: 'workspace'`) before `setAppPreferences({ homeTaskId })`.
  - `PermanentChatView.tsx:219, 464, 634, 639` and `WorkbenchView.tsx:156, 357` gate sending/voice/capture on global `workspace?.busy`, and `TaskComposer.tsx:214-216` looks up a single running/waiting task on `409`.
- **Impact**: Spawned task references in `Home` disappear on app restart; `createTask` → `workspace` sync races `homeTaskId` into `TaskSidebar` transiently (or permanently if `setAppPreferences` fails); global `workspace?.busy` gating will block concurrent `Home` + spawned `Task` execution in Wave 3 and unrestricted concurrency in Wave 6.
- **Recommendation**: Persist `Home` ↔ spawned `Task` links (and separate `Home` creation atomically) in Wave 3; replace global `workspace?.busy` UI gating with per-target state + `409` handling that supports multiple active tasks ahead of Wave 3 / Wave 6.

## Clean Areas / Notes
- **XSS / Trust Boundary**: Zero `Node`/`electron` imports, zero direct `@radix-ui/*` imports, zero bare `useEffect`, zero hardcoded theme colors or off-ramp font sizes in `src/renderer/workbench/`. All external links and markdown render through `SafeMarkdown` (HTTPS/HTTP only, `skipHtml`).
- **Screenshot Cache & Ephemeral Privacy**: `ArtifactGallery.tsx` + `src/renderer/lib/screenshot-cache.ts` enforce the 40-entry / 2 MiB char bound, never cache `.catch()` rejections, preserve in-flight loads when newer screenshots arrive, keep `<ArtifactGallery>` mounted across `ExecutionTimeline` collapse/expand, and skip `ephemeral` (`path: null`) attachments without requesting disk reads. (Tiny polish: `rememberScreenshot` runs before `<img>` decode, so an `onError` on a header-valid corrupt image does not evict that cache key.)
- **Single Primary Hierarchy (`InterventionPanel` + `TaskComposer` + `WorkbenchView`)**: `reviewBrowserOutcome` outranks `task.pending` items (`pendingBlocked`), `task.pending[0]` outranks subsequent pending items, `unconfigured` downgrades both Intervention and Composer Send to `secondary` in favor of `配置模型`, and blocked `TaskComposer` downgrades Send to `secondary`. (One minor edge case: in `PermanentChatView` when `stream.length > 0 && unconfigured`, both `WorkbenchView`'s `配置模型` banner button and Send are `secondary`, leaving no Primary button.)
- **`960×640` Layout**: `TaskSidebar` rows (`grid-cols-[minmax(0,1fr)_auto]`, `truncate`, `pr-8`), `max-w-[768px]` shared left baseline across `TaskDetail`/`InterventionPanel`/`TaskComposer`/`PermanentChatView`, and `flex-wrap` toolbars avoid horizontal overflow at `960×640` (though `InterventionPanel` `max-h-[34vh]` + expanded `ImageContextBar` compresses `.task-content` to ~125px at 640px height).
