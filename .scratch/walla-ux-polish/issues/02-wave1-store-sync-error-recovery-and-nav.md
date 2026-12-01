# 02: 状态同步去风暴、后台刷新去锁、可恢复报错与导航防竞态

**Wave:** Wave 1  
**Covers:** `UX-04`, `UX-05`, `UX-06`, `UX-08`  
**Blocked by:** 01  
**Status:** ready-for-agent

**What to build:** Eliminate IPC sync storms, false locking during background provider refreshes, un-dismissable dead-end error banners, startup error traps, and cold-start navigation race conditions:
1. Fix `app-store.ts` `sync` pipeline so `windows.main` and `windows.companion` never launch `2 × (1 + N)` un-deduplicated `getTask` calls every 90ms streaming tick; prune deleted/archived `taskDetails`, deduplicate in-flight scope refreshes, and only refetch `getTask` when a task's `updatedAt` / `latestRun` actually changed (or it's currently open).
2. Fix `ModelUsageSection.tsx` so `agent.backgroundRefresh` no longer locks the entire Model & Usage form (`UX-04`), showing a subtle non-blocking refresh hint instead.
3. Make top-level `lastError` banner dismissible (`×` + Retry button) and auto-clear on successful refresh; add real Reconnect/Reload recovery buttons to `startupError` and `ErrorBoundary`, ensure `startupError` never traps the `124×124` companion frame, and report `"WALLA 正在退出。"` accurately when `closing || closed` in `main.ts:144`.
4. Fix on-demand Main Window `navigate` cold-start race (`pendingMainNavigation`) so `bootstrap()` pulls any pending initial navigation reliably without relying solely on early event timing, and auto-close any open `QuickLook` modal whenever `navigate` switches view/task.

**Scope & file ownership:**
- **Owned files:**
  - `src/electron/main.ts`
  - `src/electron/window-topology.ts` (expose pending navigation pull helper or include in `getCompanionState` / existing `openMainWindow` handoff without adding extra channels unless needed)
  - `src/renderer/store/app-store.ts`
  - `src/renderer/App.tsx`
  - `src/renderer/components/ErrorBoundary.tsx`
  - `src/renderer/settings/ModelUsageSection.tsx`
  - `src/renderer/workbench/PermanentChatView.tsx` (remove blind `for (const id of ids) refreshTask(id)` re-storm if already fetched or move selective hydration cleanly)
  - `test/window-topology.test.ts`
  - `test/ui/app-store.test.tsx`
  - `test/ui/app.test.tsx`
  - `test/ui/settings.test.tsx`
- **Untouched areas:** `src/electron/ipc-channels.ts` (keep 44 invoke channels), `src/core/*`, `src/storage/*`, `src/renderer/companion/CommandBar.tsx`, `src/renderer/companion/GlanceBubble.tsx`.

**Canonical contracts:**
```ts
// src/electron/window-topology.ts
// CompanionWindowState may optionally carry pendingNavigation?: { view: MainWindowView; taskId?: string; settingsSection?: SettingsSection } | null
// OR DualWindowController tracks pendingMainNavigation consumed once Main attaches/hydrates via existing getCompanionState().

// src/renderer/store/app-store.ts
interface AppStore {
  // ...existing fields
  clearError(): void;
  retryBootstrap(): Promise<() => void>;
}
```

**Requirements & edge cases:**
- **Selective `workspace` sync & single-flight coalescing (`UX-05`)**:
  - Maintain `inFlightSync` / `queuedSync` per scope (`'workspace' | 'agent' | 'browser' | 'preferences'`) inside `app-store.ts` so concurrent sync ticks coalesce rather than pile up out-of-order responses.
  - On `'workspace'` sync: fetch `getWorkspace()`, prune `taskDetails` keys no longer present or now archived (unless explicitly inspected), and only call `getTask({ taskId })` for cached tasks whose `updatedAt` or `latestRun?.id` / `latestRun?.status` / `pending` changed since cached `detail.task`!
- **`backgroundRefresh` non-blocking lock (`UX-04`)**:
  - In `ModelUsageSection.tsx`, compute `locked = agent.locked || (agent.configurationLocked === true && !agent.backgroundRefresh)`. When `agent.backgroundRefresh` is true, keep form controls enabled and show a calm muted status pill `"正在更新模型目录…"`.
- **Recoverable errors (`UX-06`)**:
  - Add `clearError()` to `useAppStore`; automatically clear `lastError` whenever `refreshWorkspace`, `refreshTask`, `refreshAgent`, `refreshBrowser`, `refreshCompanion`, or a `'sync'` refresh succeeds.
  - Render close (`×`) and `"重试"` buttons on the `.app-error` banner in `App.tsx`.
  - In `App.tsx` `startupError`, add `"重新连接"` (`bootstrap()` retry) + `"隐藏"` (or render companion-appropriate compact error if `role === 'companion'`) so neither window is stranded on an unrecoverable red page.
  - In `ErrorBoundary.tsx`, add a `"重置界面"` recovery action alongside `"重试"` (`window.location.reload()` when `typeof window !== 'undefined'`).
  - In `main.ts:144`, return `'WALLA 正在退出。'` whenever `closing || closed`.
- **Cold-start navigation race & QuickLook dismissal (`UX-08`)**:
  - Store pending initial navigation in `DualWindowController` (clear it once delivered or read) so if `bootstrap()` runs *after* `openMainWindowInstance` sent `{ kind: 'navigate' }`, `getCompanionState()` still delivers it reliably on mount.
  - In `App.tsx` `useEffect` on `navigation`, close `quickLookTaskId` (`setQuickLookTaskId(null); setQuickLookDraftDirty(false);`) before switching `view`/`taskId`/`section`, and clear `taskId` if the referenced task no longer exists in `workspace.tasks`.

**Acceptance criteria:**
- Streaming 20 events within 200ms triggers coalesced `workspace` refreshes and does NOT re-fetch `getTask` for unchanged idle tasks.
- Setting `agent.backgroundRefresh = true, configurationLocked = true` keeps Model & Usage dropdowns and Save button enabled.
- Triggering a transient `sync` error shows `.app-error` with `"重试"` and `"关闭"` buttons, and a subsequent successful `sync` clears it automatically.
- Navigating via `activeNavigation` while Quick Look Dialog is open closes Quick Look cleanly.

**Verification commands:**
- `npm run check && npm run build`
- `npm run test:ui -- test/ui/app-store.test.tsx test/ui/app.test.tsx test/ui/settings.test.tsx`
- `node --test test/window-topology.test.ts`
