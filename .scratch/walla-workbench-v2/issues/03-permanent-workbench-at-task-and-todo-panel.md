# 03: 新版工作台（常驻 WALLA 主对话、`@Task` 路由、右侧 Todo 面板与单任务报告页）

**What to build:** Transform the Main Window Workbench into the validated WALLA v2 structure: centered **Permanent WALLA Chat** (dot-matrix canvas, lazy Home `Task` binding excluded from work Todo lists, warm inline Todo progress & delivery cards, UI-only proactive suggestion card slot, `@Task` popover mention routing with dual-side sync, lightweight `立项为任务 Todo` / `/task` creation, inline unconfigured-model onboarding) + collapsible **Right Task Todo Panel** (active vs. archived Radix Tabs, grouped Todo checklist, 3px left amber indicator, search) + spacious **Single-Task Report & Conversation View** (`← 返回 WALLA`, `直接预览` Quick Look trigger, aligned title header, `<SafeMarkdown>` report/conversation stream, `Intervention` & browser-outcome gates, destructive red Radix `AlertDialog` delete flow, clean WALLA terminology replacing legacy session jargon, and compact adaptive Composer with `@radix-ui/react-select`).

**Blocked by:** `02: 样式隔离基底、44px 顶栏、安全 Markdown 与共享 Quick Look 组件`

**Status:** ready-for-agent

**Scope & file ownership:**
- **Owned files:**
  - `src/renderer/store/app-store.ts`
  - `src/renderer/workbench/WorkbenchView.tsx`
  - `src/renderer/workbench/PermanentChatView.tsx` (new)
  - `src/renderer/workbench/TaskSidebar.tsx` (re-styled as Right Collapsible Todo Panel)
  - `src/renderer/workbench/TaskDetail.tsx`
  - `src/renderer/workbench/TaskComposer.tsx`
  - `src/renderer/workbench/InterventionPanel.tsx`
  - `src/renderer/workbench/ArtifactGallery.tsx`
  - `src/renderer/workbench/workbench.css`
  - `src/renderer/App.tsx`、`src/renderer/components/SafeMarkdown.tsx`（仅允许补充装饰性 `reicon-react` 图标的 `aria-hidden="true"` 属性，不做其他改动）
  - `test/ui/app-store.test.tsx`, `test/ui/workbench.test.tsx`
- **Untouched areas:** `src/electron/*`, `src/storage/*`, `src/core/*`, `src/renderer/settings/*`, `src/renderer/companion/*`.

**Canonical contracts:**
```ts
// src/renderer/store/app-store.ts
export function selectWorkTasks(tasks: TaskSummary[], homeTaskId: string | null): TaskSummary[];
export function selectPendingInterventions(tasks: TaskSummary[], homeTaskId?: string | null): PendingInterventionItem[];

// src/renderer/workbench/WorkbenchView.tsx
export interface WorkbenchViewProps {
  selectedTaskId: string | null;
  onSelectTask: (taskId: string | null) => void;
  onOpenSettings: (section?: SettingsSection) => void;
  todoPanelOpen?: boolean;
  onOpenQuickLook?: (taskId: string) => void;
}
```

- **Home `Task` & `@Task` Routing Rules**:
  - `selectWorkTasks(tasks, homeTaskId)` excludes `task.id === homeTaskId` (used by `TaskSidebar`, `selectPendingInterventions`, Permanent Chat inline Todo cards, and `@Task` picker).
  - Plain message in Permanent WALLA Chat (no `@Task`, no Todo toggle, no `/task `):
    - If `companionState?.homeTaskId` matches an existing unarchived `Task` in `workspace.tasks`, sends directly to it.
    - Otherwise lazily creates a `Task` (`title: 'WALLA 常驻对话'`, `operationId`), saves it via `setAppPreferences({ homeTaskId: created.id })`, and sends the message through `sendTaskMessage` (or `interveneTask` if `paused`), preserving `requestId` retry/idempotency.
  - Typing `@` (or clicking `@ 指定任务`) opens `@radix-ui/react-popover` listing `selectWorkTasks(...)` (`ArrowDown` / `ArrowUp` / `Enter` / `Escape` + click). Choosing a `Task` binds an `@Task` chip (`@任务标题`). Submitting sends to that exact `task.id` (`interveneTask` if `paused`, otherwise `sendTaskMessage` — keeping `needsBrowserOutcomeReview` & `409` guards intact).
  - Permanent WALLA Chat renders Home `Task` messages chronologically interleaved with warm sand/amber work `Task` progress cards (active/waiting work `Task`s) and delivery cards (`直接预览` / `完整报告与对话`), plus one dismissible/acceptable UI-only proactive suggestion slot (`一键立项执行`).
- **UI & Control Discipline**:
  - Right Todo Panel groups unarchived work `Task`s into `等你点头` (pending `Intervention` or `needsBrowserOutcomeReview`), `进行中` (`running`), `已完成 / 待命` (`succeeded` / `idle` / `paused` / `failed` / `cancelled` / `interrupted`) with `活跃 | 已归档` `@radix-ui/react-tabs`, search input, `+ 新建`, and 3px left amber stripe on selected item. When `todoPanelOpen === false`, panel hides cleanly.
  - Task Detail: `← 返回 WALLA` button calls `onSelectTask(null)`; `直接预览` button opens `onOpenQuickLook(task.id)`; title input aligns strictly with its subtitle metadata row; replace `结束常驻会话` with `停止后台驻留`; Delete `AlertDialog` renders bordered `取消` + destructive `.btn-danger` `确认删除`; render messages via `<SafeMarkdown>`; keep all `TaskComposer` retry/`getTaskSubmission`/`409` busy-jump reliability checks intact using `@radix-ui/react-select` (sentinel `'__none__'`) and `resize: none`.
  - Unconfigured model onboarding: show an inline banner/card directly in the center stage (`配置模型` → `onOpenSettings('model-usage')`); never dump unstyled plain-white errors into the sidebar.

## Acceptance Criteria

- [ ] **Permanent WALLA Home `Task` isolation**: Sending a plain message in Permanent Chat lazily creates `homeTaskId` once via `createTask` + `setAppPreferences({ homeTaskId })`, sends via `sendTaskMessage`, keeps the Home `Task` hidden from the Right Todo Panel and `selectPendingInterventions`, and reuses the same `homeTaskId` on subsequent plain messages.
- [ ] **`@Task` mention routing & dual-side sync**: Typing `@` or clicking `@ 指定任务` opens the `Task` picker (keyboard `ArrowDown`/`Enter`/`Escape` supported); selecting a `Task` and submitting routes `sendTaskMessage` (or `interveneTask` when `paused`) strictly to that target `taskId`, never mutates `homeTaskId` messages, and displays the synced card in Permanent Chat as well as inside that Task's Detail view.
- [ ] **Todo creation toggle & `/task` prefix**: Enabling `立项为任务 Todo` or prefixing `/task <prompt>` creates a new work `Task` (separate from `homeTaskId`), sends the message, and shows it in the Right Todo Panel.
- [ ] **Right Todo Panel & Single-Task Report navigation**: Todo panel excludes `homeTaskId`, groups active work `Task`s (`等你点头` / `进行中` / `其他`), supports search + `活跃 | 已归档` Radix Tabs, collapses when `todoPanelOpen === false`, and opens full Report + `<SafeMarkdown>` + `← 返回 WALLA` + `直接预览` when clicked.
- [ ] **Safety, onboarding & reliability invariants preserved**: Unconfigured model prompts display in center stage with `配置模型`; Delete `AlertDialog` retains `历史用量记录会保留` and destructive styling; `停止后台驻留` replaces `结束常驻会话`; browser review gate, plan/request answers, `getTaskSubmission` ambiguity handling, `409` busy jump, and draft preservation all pass without regression.
- [ ] **Migrate icon test to `reicon-react`**: Replace the legacy `icons.tsx` import and `>= 22` export check in `test/ui/app-store.test.tsx` with assertions verifying the actually-used `reicon-react` Outline icons render valid SVGs with `aria-hidden="true"` (without requiring synthetic `stroke-width` DOM attributes on expanded-path SVGs), and ensure decorative icons in `App.tsx` and `SafeMarkdown.tsx` carry `aria-hidden="true"`.
- [ ] **Verification commands pass**:
  - `npm run check` (exit 0)
  - `npm run build` (exit 0)
  - `npm run test:ui` (exit 0, all updated `app-store.test.tsx`, `workbench.test.tsx`, and existing UI suites pass)
