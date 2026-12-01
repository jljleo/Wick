# 06: 工作台冷启动、真 `@` 过滤、草稿懒创建、智能滚底与待办近端锚定

**Wave:** Wave 2  
**Covers:** `UX-01`, `UX-07`, `UX-18`–`UX-29`  
**Blocked by:** 02, 03, 05  
**Status:** ready-for-agent

**What to build:** Transform Workbench (`PermanentChatView`, `TaskSidebar`, `TaskDetail`, `TaskComposer`, `InterventionPanel`) into a cohesive, calm, high-trust workspace without dummy states, dead ends, or layout amnesia:
1. **Unconfigured Cold-Start Onboarding (`UX-01`)**: When `!agent?.available || !agent.settings.agent.provider || !agent.settings.agent.model`, render a calm central "点亮 WALLA" card inside `PermanentChatView` with a clear `"前往配置模型"` CTA instead of broken starter cards; if the user attempts to create/send from anywhere (`新建任务` / Composer), surface errors visibly inside the main stage (never trapped inside a collapsed sidebar) with an inline `"去配置"` link.
2. **Draft Persistence, True `@` Search, Persistent Suggestion Dismissal & Chronological Clarity (`UX-19`, `UX-20`, `UX-21`, `UX-22`)**:
   - Lift `PermanentChatView` draft (`text`, `targetId`, `todo`, `operation`) into `WorkbenchView` so switching tasks and returning never drops unsent text or orphaned `createdTaskId`s.
   - Trigger `@` mention picker *only* at start of text or preceded by whitespace when `!isComposing` (never inside `name@email.com`); filter `workTasks` live by the substring after `@` up to caret; clamp keyboard index on filtered items; auto-close on whitespace or blur.
   - Persist suggestion dismissal (`suggestionDismissed` via `setAppPreferences`) and only show the suggestion banner contextually when `!todo && !targetId && home && (details[home.id]?.messages.length ?? 0) > 0`.
   - Stabilize the Permanent stream chronologically (anchor task entries cleanly instead of jumping whole cards to the bottom on background `updatedAt` ticks) and display live thinking state when `sending || home?.status === 'running'`, plus character count + limit feedback (`20,000` / `4,000`).
3. **Draft-First Task Creation & Enhanced `TaskSidebar` (`UX-23`)**:
   - Clicking `新建任务` (or `Cmd+N`) opens a clean local unsaved-task draft composer and **auto-focuses** its textarea—calling `createTask` in SQLite only when the first message is actually submitted (eliminating zombie `"新任务"` rows).
   - Search tasks across `title`, `action`, `error`, participant `model.model`, and cached `taskDetails` messages; make sidebar header/tabs sticky above an independent `overflow-y-auto` list; add hover `⋯` / right-click quick actions (Rename, Archive/Restore, Delete); merge duplicate `等你处理` banner into `'等你点头'` (and hide active alerts inside `已归档`); add a 60s tick so `relativeTime` stays live; support resizable sidebar (`240px–360px`) & keyboard `ArrowUp/ArrowDown` task switching.
4. **Spacious `TaskDetail`, `InterventionPanel`, `TaskComposer` & Execution Trace (`UX-07`, `UX-24`–`UX-29`)**:
   - Auto-focus `TaskComposer` textarea when opening a task (or newly created draft); fix inline title edit with subtle hover pencil affordance and revert empty/invalid titles on blur instead of leaving a broken blank field.
   - Anchor `InterventionPanel` immediately above `TaskComposer` (never hidden off-screen 2,000px up!), add smart auto-scroll-to-bottom on new messages + `"回到底部"` button when reading history, render a subtle thinking/working indicator while `task.status === 'running'`, and localize all `ExecutionTrace` enums (`kind`, `browser.phase`, `browser.outcome`) cleanly in Chinese.
   - Reconcile stale `draft.target` tabs in `TaskComposer` (detect closed tab instead of showing a blank Select), localize inline validation hints in `InterventionPanel` (`questions` required validation + hide/wire `options` cleanly on `confirmation`), and allow queuing/preempting or clearer status context on `GOALLEAD_409`.

**Scope & file ownership:**
- **Owned files:**
  - `src/electron/window-topology.ts` (`suggestionDismissed?: boolean` optional field on v2 prefs)
  - `src/renderer/workbench/WorkbenchView.tsx`
  - `src/renderer/workbench/PermanentChatView.tsx`
  - `src/renderer/workbench/TaskSidebar.tsx`
  - `src/renderer/workbench/TaskDetail.tsx`
  - `src/renderer/workbench/TaskComposer.tsx`
  - `src/renderer/workbench/InterventionPanel.tsx`
  - `test/ui/workbench.test.tsx`
  - `test/ui/helpers/fake-bridge.ts`
- **Untouched areas:** `src/electron/ipc-channels.ts` (keep 46), `src/storage/*`, `src/core/*`, `src/renderer/companion/*`, `src/renderer/settings/*`.

**Requirements & edge cases:**
- **Existing test contract protection**: Keep `data-testid="create-task"`, `aria-label="WALLA 消息"`, `aria-label="任务消息"`, `aria-label="任务标题"`, `aria-label="@ 指定任务"`, `role="progressbar"` on task cards, and `AlertDialog` delete confirmation copy intact. Where starter cards (`整理信息` / `调研网页` / `梳理计划`) open a draft instead of pre-creating a DB row, ensure clicking a starter enters the draft view with the title + initial prompt prefilled and creates the task upon Send (updating `test/ui/workbench.test.tsx` cleanly if starter tests assert immediate `createTask` vs draft-first).
- **Queue / `409` recovery**: Wait until current task finishes or offer `"停止当前任务并发送"` / `"查看当前任务"` cleanly inside `TaskComposer` notice.
- **No `scrollIntoView` crashes in JSDOM**: Guard `scrollTo` / `scrollIntoView` with `?.` checks since Vitest JSDOM may omit layout metrics.

**Acceptance criteria:**
- Switching away from Permanent Chat with typed text and clicking `"返回 WALLA"` preserves 100% of the unsent prompt and `@Task` selection.
- Typing `test@example.com` does NOT open the `@` popover; typing `@调研` filters live to matching tasks.
- Clicking `新建任务` opens a focused empty draft without writing `"新任务"` to `workspace.tasks` until the first message is sent.
- Opening an 8-turn task scrolls directly to the latest reply; active `InterventionPanel` sits right above `TaskComposer` and never strands the user off-screen.

**Verification commands:**
- `npm run check && npm run build`
- `npm run test:ui -- test/ui/workbench.test.tsx test/ui/app.test.tsx`
- Isolated real Electron verification covering: draft survival, `@` live filtering, lazy task creation, auto-focus, auto-scroll, localized execution trace, and unconfigured onboarding.
