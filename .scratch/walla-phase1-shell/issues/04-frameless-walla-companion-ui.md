# 04 — Frameless WALLA Companion Buddy, Command Bar & Glance Bubble UI

Status: ready-for-agent  
Blocked by: 03  
Spec: [../spec.md](../spec.md)  
References: [DESIGN.md](../../../DESIGN.md), [GLOSSARY.md](../../../GLOSSARY.md), [walla-concept-prototype.html](../../walla-desktop-assistant/prototype/walla-concept-prototype.html)

## Scope & File Ownership

Build the complete `?window=companion` frontend experience on top of the tokens, linear icons, and `useAppStore` from Ticket `03`.

- **Create**: `src/renderer/companion/CompanionRoot.tsx`
- **Create**: `src/renderer/companion/WallaBuddySvg.tsx`
- **Create**: `src/renderer/companion/CommandBar.tsx`
- **Create**: `src/renderer/companion/GlanceBubble.tsx`
- **Create**: `src/renderer/companion/companion.css`
- **Create**: `test/ui/companion.test.tsx`
- **Do NOT modify** `src/renderer/workbench/*`, `src/renderer/settings/*`, or `src/electron/*` in this ticket.

## Canonical Exported Contract

`src/renderer/App.tsx` (Ticket `06`) mounts:
```ts
// src/renderer/companion/CompanionRoot.tsx
export function CompanionRoot(): JSX.Element;
```

## Functional & Boundary Requirements

1. **`buddy` Mode (True Frameless Robot Silhouette)**:
   - Root container (`data-testid="companion-root"`) MUST render with completely transparent canvas (`background: transparent`, zero outer rectangle border, zero card shadow box).
   - `WallaBuddySvg` renders geometric binocular optical eyes, subtle tread base, soft grounded drop shadow under the robot silhouette, and 4 chest solar energy bars mapped to live state derived from active tasks (`idle`, `running`, `waiting_intervention` / `needs_review` warm amber glow + gentle head tilt, `paused`, `failed`).
   - Binocular eyes subtly track pointer offset (`mousemove`) clamped within eye sockets when `!reduceMotion`; when `reduceMotion === true` or `(prefers-reduced-motion: reduce)` matches, eye pupils stay centered and blink/pulse animations pause.
   - Top-right warm-amber badge (`data-testid="companion-pending-badge"`) renders ONLY when total active `Intervention` + `needs_review` count `> 0`, showing exact numeric count (`1`, `2`, ...). When `0`, badge is absent from DOM.
   - Clicking buddy: opens `bubble` (`setCompanionMode({ mode: 'bubble', focus: false })`) if `pendingInterventions.length > 0` or an active recent task reply exists; otherwise invokes `setCompanionMode({ mode: 'command', focus: true })`.
   - Buddy provides non-intrusive context menu or quick-action controls (`唤出投喂口`, `打开工作台`, `隐藏小方盒` calling `setCompanionVisible({ visible: false })`).
2. **`command` Mode (Compact Command Bar — `投喂口`)**:
   - Receiving `{ kind: 'summon', mode: 'command' }` focuses the prompt input (`data-testid="companion-command-input"`).
   - Shows connected `Browser Tab` `Context` picker populated from `browserTree` (with refresh button calling `refreshBrowser()` and clear chip). Zero fake Phase 2 local-file drop or screen-capture buttons.
   - Keyboard & Draft Guard discipline:
     - Entering non-empty text OR selecting a `Browser Tab` target calls `setCompanionDraftDirty({ dirty: true })`.
     - Clearing both prompt and selected target calls `setCompanionDraftDirty({ dirty: false })`.
     - Pressing `Esc` when draft is **empty** and no target is selected calls `setCompanionMode({ mode: 'buddy', focus: false })`.
     - Pressing `Esc` when draft or target is **non-empty** does NOT silently erase user input (keeps draft intact; exposes clear/collapse button).
     - `Enter` (without `Shift`) submits; `Shift+Enter` inserts newline.
   - Submission flow:
     - Derives concise task title (`<= 60` chars, fallback `'WALLA 新任务'`) and calls `createTask({ title, operationId })`, then `sendTaskMessage({ taskId, text, requestId, target })`.
     - On success: clears draft + calls `setCompanionDraftDirty({ dirty: false })` + refreshes workspace + switches to `bubble` (`setCompanionMode({ mode: 'bubble', focus: false })`).
     - On failure (e.g. `workspace.busy` / `GOALLEAD_409` or unconfigured provider): renders actionable inline error banner with CTA calling `openMainWindow({ view: 'workbench' | 'settings', settingsSection: 'model-usage' })` and **preserves the user's draft text intact**.
   - Header includes `在工作台展开` button -> `openMainWindow({ view: 'workbench' })`.
3. **`bubble` Mode (`纸条`)**:
   - Displays either the oldest pending `Intervention` from `selectPendingInterventions()` OR the most recent active/finished task status & short WALLA reply.
   - One-click inline actions wired to real backend APIs:
     - `Plan`: `接受方案` -> `respondToTaskPlan({ taskId, sessionId, planId, revision, accepted: true })`.
     - `Input`: renders first options (if provided) or compact quick-reply input -> `respondToTaskRequest({ taskId, sessionId, requestId, answer })`.
     - `needs_review`: `确认结果` -> `reviewBrowserOutcome({ taskId })`.
   - Footer actions: `在工作台展开` (`openMainWindow({ view: 'workbench', taskId })`), `继续追问` (`setCompanionMode({ mode: 'command', focus: true })`), and `收起` (`setCompanionMode({ mode: 'buddy', focus: false })`).

## Acceptance Criteria (Verifiable Boundary Conditions)

1. `buddy` mode root has transparent styling, zero outer border box, renders `WallaBuddySvg`, hides badge at count `0`, and renders exact badge count `2` when 2 active tasks await `Plan`/`Input`/`needs_review` (ignoring archived tasks and already-reviewed runs where `browserOutcomeReviewedRunId === latestRun?.id`).
2. Eye tracking updates pupil transform when `reduceMotion === false`, and locks pupils centered when `reduceMotion === true`.
3. `CommandBar`:
   - `summon` event moves focus to `companion-command-input`.
   - Typing `'查一下百度首页'` triggers `setCompanionDraftDirty({ dirty: true })`; clearing back to `''` triggers `setCompanionDraftDirty({ dirty: false })`.
   - `Esc` on empty input calls `setCompanionMode({ mode: 'buddy', focus: false })`; `Esc` with non-empty text preserves text in the textarea.
   - Attaching a `Browser Tab` and pressing `Enter` calls `createTask` + `sendTaskMessage` with matching `target: { browserId, tabId }`, then switches to `bubble`.
   - If `sendTaskMessage` fails with `GOALLEAD_409` or missing provider, error text appears, user's typed text remains in `companion-command-input`, and clicking the CTA calls `openMainWindow`.
   - Submitting while textarea contains whitespace only does NOT call `createTask` or `sendTaskMessage`.
4. `GlanceBubble`:
   - Accepting a `Plan` calls `respondToTaskPlan` with exact `{ taskId, sessionId, planId, revision, accepted: true }`.
   - Confirming a `needs_review` task (`latestRun !== null`, `browserOutcomeUncertain: true`, `browserOutcomeReviewedRunId: null`) calls `reviewBrowserOutcome({ taskId })`, after which the `needs_review` blocker disappears even though backend keeps `browserOutcomeUncertain: true` with `browserOutcomeReviewedRunId === latestRun.id`.
   - Clicking `在工作台展开` calls `openMainWindow({ view: 'workbench', taskId })`; clicking `收起` calls `setCompanionMode({ mode: 'buddy', focus: false })`.
5. No references to forbidden competitor brand names or `Browser Agent`.
6. **Verification Commands**: `npm run check` and `npm run test:ui` pass cleanly.
