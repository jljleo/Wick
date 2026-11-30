# 05 — Main Window Classic Workbench UI

Status: ready-for-agent  
Blocked by: 03  
Spec: [../spec.md](../spec.md)  
References: [DESIGN.md](../../../DESIGN.md), [GLOSSARY.md](../../../GLOSSARY.md), [ARCHITECTURE](../../../docs/architecture.md), [walla-concept-prototype.html](../../walla-desktop-assistant/prototype/walla-concept-prototype.html)

## Scope & File Ownership

Build the complete classic desktop Workbench experience for `?window=main` on top of Ticket `03` (`useAppStore`, tokens, linear icons, `FakeGoalLeadBridge`).

- **Create**: `src/renderer/workbench/WorkbenchView.tsx`
- **Create**: `src/renderer/workbench/TaskSidebar.tsx`
- **Create**: `src/renderer/workbench/TaskDetail.tsx`
- **Create**: `src/renderer/workbench/InterventionPanel.tsx`
- **Create**: `src/renderer/workbench/ArtifactGallery.tsx`
- **Create**: `src/renderer/workbench/TaskComposer.tsx`
- **Create**: `src/renderer/workbench/workbench.css`
- **Create**: `test/ui/workbench.test.tsx`
- **Do NOT modify** `src/renderer/companion/*`, `src/renderer/settings/*`, or `src/electron/*` in this ticket.

## Canonical Exported Contract

`src/renderer/App.tsx` (Ticket `06`) mounts:
```ts
// src/renderer/workbench/WorkbenchView.tsx
import type { SettingsSection } from '../../electron/contract.ts';

export interface WorkbenchViewProps {
  selectedTaskId: string | null;
  onSelectTask: (taskId: string | null) => void;
  onOpenSettings: (section?: SettingsSection) => void;
}

export function WorkbenchView(props: WorkbenchViewProps): JSX.Element;
```

## Functional & Boundary Requirements

1. **`TaskSidebar` (Unlimited Tasks & Global FIFO Queue)**:
   - `+ 新建任务` button creates a new active task via `createTask({ title, operationId })` and calls `onSelectTask(created.id)`. **Never enforce any numeric task limit** (must render cleanly with 6+ active/archived tasks).
   - Search input filters tasks case-insensitively by title; `活跃` / `已归档` segmented switch partitions `archivedAt === null` vs `archivedAt !== null`.
   - **Global FIFO `Intervention` Queue Strip**: consumes `selectPendingInterventions(workspace.tasks)`. When non-empty, lists pending `Plan` / `Input` / `needs_review` items across active tasks; clicking an item calls `onSelectTask(item.taskId)`.
2. **Onboarding & Empty States**:
   - When `!agentState?.available || agentState.settings.agent.provider === ''`, render a guided onboarding banner whose CTA button invokes `onOpenSettings('model-usage')`.
   - When no task is selected (`selectedTaskId === null`), render a clean WALLA empty-state with quick-start cards and `+ 新建任务`.
3. **`TaskDetail` Header, Conversation & Trace**:
   - Inline editable title (`renameTask`, trimming & validating `1..160` chars before calling IPC, reverting gracefully on error), status badge (`idle`, `running`, `waiting`, `paused`, `succeeded`, `failed`, `cancelled`, `interrupted`, plus `待核对浏览器结果` derived via `needsBrowserOutcomeReview(task)`), assigned model tag.
   - Header actions:
     - `归档` / `恢复` (`archiveTask({ taskId, archived })`).
     - `结束常驻会话` (`exitTask({ taskId })` shown when primary participant has live session status).
     - `删除` (`@radix-ui/react-alert-dialog` confirmation clearly stating historical usage records remain preserved before calling `deleteTask`).
   - Message stream labels user turns `你` and assistant turns **`WALLA`** (never `Browser Agent` or `CodeLead`).
   - Collapsible Execution Trace section renders `detail.events` (`status`, `change`, `error`, `message`, browser phase & outcome chips) clearly.
4. **`InterventionPanel` (Unified `Plan` / `Input` / `needs_review`)**:
   - `Plan` (`pending[].plan`): displays `summary`, `details`, `reason`, `basis`, revision tag, plus `批准执行` (`accepted: true`) and `暂不采用` (`accepted: false`) calling `respondToTaskPlan` -> refreshes task & workspace.
   - `Input` (`pending[].request`): renders `prompt`, selectable option chips (if `options.length > 0`) or free-text textarea (never submitting empty text unless an option is chosen) calling `respondToTaskRequest`.
   - `needs_review` (`needsBrowserOutcomeReview(task)` === `true`, i.e., `task.browserOutcomeUncertain && task.latestRun !== null && task.browserOutcomeReviewedRunId !== task.latestRun.id`): renders amber warning banner + `我已核对并确认` button calling `reviewBrowserOutcome({ taskId })` (note: reviewed state clears when `browserOutcomeReviewedRunId === latestRun.id`, even though `browserOutcomeUncertain` stays `true`).
5. **`ArtifactGallery` (Screenshots & Lightbox)**:
   - Scans `detail.events` for browser screenshots (`event.browser?.screenshots ?? []`), fetches each via `getTaskScreenshot({ taskId, sessionId, eventId, path })`.
   - Renders thumbnail grid under `交付物（Artifact）` section; clicking opens accessible lightbox Dialog (`@radix-ui/react-dialog`); rejected/corrupt paths (`GOALLEAD_403`/`404`) render per-item error pill instead of crashing Workbench.
6. **`TaskComposer` (Context, Send, Pause/Cancel/Intervene, Recovery & Busy Guard)**:
   - Optional `Browser Tab` `Context` picker (`getBrowserTree`) + `定位标签页` (`focusBrowserTab`) button.
   - Enforces max character limits cleanly (`<= 20,000` normal send; `<= 4,000` paused `interveneTask`) with clear validation message if exceeded.
   - State machine:
     - `running`: shows `暂停` (`pauseTask`) & `停止` (`cancelTask`) controls; disables normal `send`.
     - `paused`: changes submit action to `发送介入指令` (`interveneTask`).
     - `archivedAt !== null` or `needsBrowserOutcomeReview(task)` === `true`: disables send and shows exact reason (`恢复归档后可继续` / `请先确认上方浏览器结果`); once `browserOutcomeReviewedRunId === latestRun.id` matches, re-enables send even while `browserOutcomeUncertain` remains `true`.
   - **Idempotent lost-response recovery**: tracks `{ requestId, text, kind, messageBaseline }` on send; if `sendTaskMessage`/`interveneTask` rejects with `INTERNAL_ERROR`, calls `getTaskSubmission`:
     - `'applied'` -> clears draft & refreshes `TaskDetail`.
     - `'not-applied'` / `'ambiguous'` -> keeps draft intact and renders manual retry banner (never auto-resends blindly).
   - **Single-execution `busy` / `409` handling**: if `sendTaskMessage` rejects with `GOALLEAD_409` while another `Task` is running, preserves the user's composed draft and displays inline banner identifying the active task (if found) with a button calling `onSelectTask(activeTask.id)`.

## Acceptance Criteria (Verifiable Boundary Conditions)

1. Left sidebar renders **6+** simultaneous tasks without truncation or cap, filters accurately by search query, switches cleanly between `活跃` & `已归档`, and displays the FIFO `Intervention` queue strip clicking through to blocked tasks.
2. Unconfigured provider state shows onboarding banner navigating via `onOpenSettings('model-usage')`.
3. Inline rename trims whitespace, ignores empty/`>160`-char titles with feedback, and calls `renameTask` on valid submit; delete shows AlertDialog confirmation before invoking `deleteTask`.
4. Resolving `Plan`, `Input`, and `needs_review` calls exact IPC methods (`respondToTaskPlan`, `respondToTaskRequest`, `reviewBrowserOutcome`) and removes pending blocker UI + re-enables `TaskComposer` upon refresh—including when backend keeps `browserOutcomeUncertain: true` with `browserOutcomeReviewedRunId === latestRun.id`.
5. `ArtifactGallery` renders screenshot thumbnail when `getTaskScreenshot` returns a PNG data URL, opens preview modal on click, and handles a `GOALLEAD_403` failure on one screenshot without breaking other artifacts or the page.
6. `TaskComposer`:
   - Rejects empty/whitespace sends and displays inline limit error when intervention text `> 4,000` chars without hitting IPC.
   - During `running`, `暂停` & `停止` call `pauseTask` / `cancelTask`.
   - Lost-response recovery: mocked `INTERNAL_ERROR` + `getTaskSubmission() === 'applied'` clears draft; `'not-applied'` preserves draft for manual retry.
   - Mocked `GOALLEAD_409` preserves draft and shows jump CTA to the busy running task.
7. Zero occurrences of `Browser Agent` or competitor brand names in rendered text or code.
8. **Verification Commands**: `npm run check` and `npm run test:ui` pass 100%.
