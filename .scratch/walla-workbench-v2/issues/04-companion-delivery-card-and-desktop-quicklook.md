# 04: 伴侣头顶紧凑交付卡与不开工作台的桌面 Quick Look 闭环

**What to build:** Upgrade the Companion window (`bubble` and `'preview'` modes) so users can inspect completed deliverables and request quick adjustments without ever opening the heavy Workbench Window: (1) upgrade `GlanceBubble` into a high-density Compact Delivery / Intervention Card anchored above the WALLA buddy (green `已完成` badge, executive conclusion, miniature artifact thumbnail, `直接预览`, `在工作台展开`, and `收起`), strictly excluding the Home `Task` (`homeTaskId`) from work badges and notifications; and (2) wire shared `<QuickLookView>` into `CompanionRoot` for `mode === 'preview'` (`680×560` centered on the active macOS Space) with inline follow-up and `Esc` draft protection.

**Blocked by:** `02: 样式隔离基底、44px 顶栏、安全 Markdown 与共享 Quick Look 组件`

**Status:** ready-for-agent

**Scope & file ownership:**
- **Owned files:**
  - `src/renderer/companion/CompanionRoot.tsx`
  - `src/renderer/companion/GlanceBubble.tsx`
  - `src/renderer/companion/companion.css`
  - `test/ui/companion.test.tsx`
- **Untouched areas:** `src/electron/*` (host `'preview'` mode already completed in Ticket `01`), `src/renderer/workbench/*`, `src/renderer/settings/*`, `src/renderer/store/app-store.ts` (note: Ticket `03` adds `selectWorkTasks`; if Ticket `04` runs in parallel with `03`, filter `task.id !== state?.homeTaskId` locally or consume `selectWorkTasks` once merged without editing `app-store.ts`).

**Canonical contracts:**
```tsx
// CompanionRoot (mode === 'preview')
<QuickLookView
  taskId={activePreviewTaskId}
  onClose={() => void getDesktopApi().setCompanionMode({ mode: 'buddy', focus: false })}
  onOpenInWorkbench={(taskId) => {
    void getDesktopApi().openMainWindow({ view: 'workbench', taskId });
    void getDesktopApi().setCompanionMode({ mode: 'buddy', focus: false });
  }}
  onDraftDirtyChange={(dirty) => void getDesktopApi().setCompanionDraftDirty({ dirty })}
/>
```

- **Work-Task Filtering in Buddy & Delivery Card**:
  - Exclude archived `Task`s AND `task.id === companionState?.homeTaskId` when computing pending badge count, `buddyMood`, and Delivery Card target selection.
  - Prioritize pending work `Task` `Intervention`s (`Plan`, `Input`, `needs_review`) via `selectPendingInterventions`; if none are pending, surface the most recently updated non-home `Task` with a completed `Artifact` or assistant reply (`GlanceBubble` Delivery Card).
- **Compact Delivery Card (`bubble` mode)**:
  - Preserves content-hugging height inside the `368×224` companion frame.
  - When showing a completed/recent work `Task` (no blocking `Intervention`), displays task title, semantic status pill (`已完成` green when `status === 'succeeded'`), concise 2-line conclusion summary, clickable miniature artifact thumbnail preview, primary `直接预览` button (`setCompanionMode({ mode: 'preview', taskId: task.id, focus: true })`), secondary `在工作台展开`, `继续追问`, and `收起`.
  - When zero work `Task`s exist, omits `继续追问` and `直接预览` and keeps compact ready layout.
- **Desktop Quick Look (`preview` mode)**:
  - Resolves `activePreviewTaskId = state?.previewTaskId ?? fallbackTask?.id ?? null`. If `activePreviewTaskId` exists, renders `<QuickLookView>` cleanly inside a centered rounded desktop surface (`width: 100%; height: 100%; padding: 6px;`) with `Esc` draftDirty sync; if missing/deleted, shows empty state with `回到小方盒` action.
  - Preserves Batch 1 buddy full-body drag (`moveCompanion` with 4px threshold), native `showCompanionMenu()`, cursor eye tracking, and `CommandBar` behavior intact.

## Acceptance Criteria

- [ ] **Home `Task` excluded from Companion badge & Delivery Card**: Seeding a `homeTaskId` message/task alongside work `Task`s never increments `companion-pending-badge` and never surfaces `homeTaskId` as the buddy Delivery Card.
- [ ] **Delivery Card → Desktop Quick Look without Main Window**: On a completed work `Task` inside `GlanceBubble`, clicking `直接预览` (or the miniature artifact thumbnail) calls `setCompanionMode({ mode: 'preview', taskId: task.id, focus: true })` and does NOT call `openMainWindow`.
- [ ] **Pending `Intervention` & `needs_review` parity**: When a work `Task` awaits `Plan`, `Input`, or `needs_review`, `GlanceBubble` continues to resolve actions accurately (`respondToTaskPlan`, `respondToTaskRequest`, `reviewBrowserOutcome`).
- [ ] **Companion Quick Look follow-up, draft protection & expand**: In `preview` mode, typing in the Quick Look follow-up bar invokes `setCompanionDraftDirty({ dirty: true })`, submitting calls `sendTaskMessage` / `interveneTask` on exact `taskId` and resets `dirty: false`, clicking `在工作台展开` calls `openMainWindow({ view: 'workbench', taskId })` + collapses to `'buddy'`, and closing collapses to `'buddy'`.
- [ ] **Empty bubble & Batch 1 drag/menu preserved**: Empty bubble omits `继续追问` and `直接预览`; dragging buddy >= 4px calls `moveCompanion(..., { commit: true })`; contextmenu/quick-action calls `showCompanionMenu()`.
- [ ] **Verification commands pass**:
  - `npm run check` (exit 0)
  - `npm run build` (exit 0)
  - `npm run test:ui` (exit 0, all `test/ui/companion.test.tsx` tests pass)
