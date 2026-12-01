# 04: 伴侣未读感知、动态尺寸浮窗、真实「继续追问」与防呆交付卡

**Wave:** Wave 2  
**Covers:** `UX-03`, `UX-11`, `UX-12`, `UX-13`, `UX-14`  
**Blocked by:** 01, 02  
**Status:** ready-for-agent

**What to build:** Overhaul the `NSPanel` companion's end-to-end usability so clicking Buddy, sending prompts, continuing an existing task, answering multi-question forms, and handling stale browser tabs all work reliably without clipping, dead ends, or hijacked clicks:
1. **Unread Delivery & Buddy Behavior (`UX-11`)**: Track `unreadTaskIds` (populated on background task completion/failure transitions, cleared when viewed in `GlanceBubble`, `QuickLook`, or `Workbench`). Left-click Buddy opens `bubble` (`focus: true` so `Esc` dismisses it immediately!) **only** when `pending.length > 0 || unreadTaskIds.length > 0`; otherwise opens `command` (`focus: true`). Fix `mood` precedence (`waiting > running > paused > recent_failed > idle`), separate `failed` vs `paused` visual signals, lower base buddy `alwaysOnTop` level from `'screen-saver'` to `'floating'`, add hover status pill showing active task title, increase drag threshold to `7px` (show `cursor: grabbing` only while dragging), and keep `.buddy-menu-trigger` subtly discoverable (`opacity: 0.48` idle).
2. **`CommandBar` Context Continuation, Auto-Grow, Draft Transfer & Safe Errors (`UX-12`, `UX-13`, `UX-14`)**:
   - Pass optional `taskId` into `setCompanionMode({ mode: 'command', taskId, focus: true })` so clicking `"继续追问"` in `GlanceBubble` attaches `"追问：<Task Title>"` directly inside `CommandBar` (and lets users switch between `"新任务"` vs recent active tasks), calling `sendTaskMessage` / `interveneTask` on that task instead of creating an amnesiac new task.
   - Add `resizeCompanion` IPC (`window:companion-resize`) so multiline input auto-grows `command` height cleanly (`196px–320px`) and `bubble` adapts dynamically (`168px–420px`) without crushing `questions` forms; flip `bubble` below Buddy when near top screen edge.
   - Reconcile stale `browserTarget` in `CommandBar` whenever `browserTree` updates: always allow clearing stale targets even when `tabs.length === 0`, and never create an orphan task before validating target availability.
   - Keep `error` banner dismissible **above** `<footer>` instead of deleting the Submit button; route auth/config locks (`409` with no running task) to `settings/model-usage`, and busy `409` to the running `taskId`.
   - Protect draft on first `Escape` (preserving `test/companion-window.test.ts:96`), showing `"再按一次 Esc 收起（草稿已保留）"` and collapsing on second `Escape`; hand off unsent `draft`/`target` when clicking `"在工作台展开"`.
3. **`GlanceBubble` Multi-Pending Queue, Reject Actions & Clean Layout (`UX-03`, `UX-13`)**:
   - Add `1 / N` header switcher for multiple pending tasks; add `"拒绝"` (`confirmed: false`) and `"暂不采用"` (`accepted: false`) buttons; show inline validation error when required `questions` are empty; show latest screenshot via `findLast`; place thumbnail in flex flow (never `position: absolute`); if `request.kind === 'questions'` has `>= 2` questions or rich descriptions, show concise prompt + `"在预览中完整填写"` handoff or expanded height via `resizeCompanion` so header and footer never clip.

**Scope & file ownership:**
- **Owned files:**
  - `src/electron/contract.ts`
  - `src/electron/ipc-channels.ts` (44 -> 45 invoke channels: add `resizeCompanion`)
  - `src/electron/ipc-actions.ts`
  - `src/electron/preload.ts`
  - `src/electron/window-topology.ts`
  - `src/electron/main.ts`
  - `src/renderer/companion/CompanionRoot.tsx`
  - `src/renderer/companion/CommandBar.tsx`
  - `src/renderer/companion/GlanceBubble.tsx`
  - `src/renderer/companion/WallaBuddySvg.tsx`
  - `src/renderer/companion/companion.css`
  - `src/renderer/store/app-store.ts`
  - `test/electron-ipc-channels.test.ts`
  - `test/electron-ipc.test.ts`
  - `test/window-topology.test.ts`
  - `test/companion-window.test.ts`
  - `test/ui/companion.test.tsx`
  - `test/ui/helpers/fake-bridge.ts`
- **Untouched areas:** `src/storage/*`, `src/core/*`, `src/renderer/settings/*`, `src/renderer/workbench/*`.

**Canonical contracts:**
```ts
// src/electron/window-topology.ts
export const resizeCompanionInputSchema = z.object({
  width: z.number().int().min(320).max(760),
  height: z.number().int().min(160).max(520),
}).strict();
export type ResizeCompanionInput = z.infer<typeof resizeCompanionInputSchema>;

// DualWindowController additions:
// - setCompanionModeInputSchema: taskId applies to BOTH 'preview' and 'command' (commandTaskId)
// - CompanionWindowState: add commandTaskId: string | null, unreadTaskIds: string[], pendingHandoff?: { text: string; target?: BrowserTarget } | null
// - resizeCompanion(input: ResizeCompanionInput): applies clamped height/width only when mode === 'command' || mode === 'bubble'

// src/electron/ipc-channels.ts
// resizeCompanion: 'window:companion-resize'  (total invoke channels = 45)
```

**Requirements & edge cases:**
- **Single vs double `Escape` in dirty `CommandBar`**: First `Escape` keeps `mode === 'command'` and displays a hint for `1.8s`; pressing `Escape` again within `1.8s` collapses to `'buddy'` (retaining in-memory draft in `CompanionRoot`).
- **Top-edge `bubble` placement**: In `window-topology.ts:setMode('bubble')`, if `this.anchor.y - size.height < area.y`, place bubble at `y: this.anchor.y + this.anchor.height` and align flex direction cleanly so it never jams off-screen.
- **Unconfigured check**: `CommandBar` must treat `!agent?.available || !agent.settings.agent.provider || !agent.settings.agent.model` as unconfigured (showing `"去配置模型"` CTA cleanly).

**Acceptance criteria:**
- Completing a background task marks it unread; opening `bubble` clears its unread state, after which clicking Buddy opens `command` directly.
- Clicking `"继续追问"` on a task bubble opens `command` pre-bound to that `taskId` and sends via `sendTaskMessage` (no new task created).
- A 3-question `questions` interaction inside `bubble` expands within screen bounds (or provides scroll + pinned footer) with zero clipped submit/close buttons.
- Closing an attached browser tab shows an explicit cleared/stale warning and keeps `"移除网页"` reachable even with 0 open tabs.

**Verification commands:**
- `npm run check && npm run build`
- `npm run test:ui -- test/ui/companion.test.tsx`
- `node --test test/electron-ipc-channels.test.ts test/electron-ipc.test.ts test/window-topology.test.ts test/companion-window.test.ts`
