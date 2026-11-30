# 03 — WALLA Design Tokens, Linear Icons, App Store & Fake Bridge

Status: ready-for-agent  
Blocked by: 02  
Spec: [../spec.md](../spec.md)  
References: [DESIGN.md](../../../DESIGN.md), [GLOSSARY.md](../../../GLOSSARY.md), [walla-concept-prototype.html](../../walla-desktop-assistant/prototype/walla-concept-prototype.html)

## Scope & File Ownership

Build the shared WALLA design system (Dark Graphite default + Warm Light theme, dot-matrix canvas, SVG linear icons, error boundary), window-role router, reactive renderer store, and stateful in-memory `GoalLeadApi` fake bridge for parallel UI development & testing in Tickets `04`, `05`, and `06`.

- **Create**: `src/renderer/styles/tokens.css`
- **Create**: `src/renderer/styles/base.css`
- **Create**: `src/renderer/lib/window-role.ts`
- **Create**: `src/renderer/lib/bridge.ts`
- **Create**: `src/renderer/lib/errors.ts`
- **Create**: `src/renderer/store/app-store.ts`
- **Create**: `src/renderer/components/icons.tsx`
- **Create**: `src/renderer/components/ErrorBoundary.tsx`
- **Create**: `test/ui/helpers/fake-bridge.ts`
- **Create**: `test/ui/app-store.test.tsx`
- **Do NOT create or modify** `src/renderer/companion/*`, `src/renderer/workbench/*`, or `src/renderer/settings/*` in this ticket.

## Canonical Tokens, Selectors & Store Contracts

### 1. Theme Tokens (`src/renderer/styles/tokens.css`)

Drive theme via `[data-theme="dark"]` (default) and `[data-theme="light"]`, and motion via `[data-reduce-motion="true"]` + `@media (prefers-reduced-motion: reduce)`:

- **Dark Graphite (`data-theme="dark"`)**:
  - `--bg-app: #171719`
  - `--bg-sidebar: #131315`
  - `--bg-card: #1F1F23`
  - `--bg-hover: #26262B`
  - `--bg-elevated: #232328`
  - `--border-subtle: #2C2C32`
  - `--border-strong: #3C3C44`
  - `--text-primary: #F2EFE9`
  - `--text-secondary: #ABA59B`
  - `--text-muted: #847E75`
  - `--accent-solid: #D98416`
  - `--accent-hover: #BD6F0D`
  - `--accent-text: #F4B44B`
  - `--accent-soft: rgba(217, 132, 22, 0.16)`
  - `--status-green: #3CC587`
  - `--status-amber: #F4B44B`
  - `--status-red: #F06E7B`
  - `--dot-matrix-color: rgba(255, 255, 255, 0.055)`
- **Warm Light (`data-theme="light"`)**:
  - `--bg-app: #FAF8F4`
  - `--bg-sidebar: #F2EEE6`
  - `--bg-card: #FFFFFF`
  - `--bg-hover: #EAE3D5`
  - `--bg-elevated: #F6F2EA`
  - `--border-subtle: #DDD5C8`
  - `--border-strong: #CCC2B2`
  - `--text-primary: #1B1814`
  - `--text-secondary: #544D43`
  - `--text-muted: #70675C`
  - `--accent-solid: #C87810`
  - `--accent-hover: #A86209`
  - `--accent-text: #854C04`
  - `--accent-soft: rgba(200, 120, 16, 0.14)`
  - `--status-green: #166844`
  - `--status-amber: #945106`
  - `--status-red: #A32938`
  - `--dot-matrix-color: rgba(27, 24, 20, 0.055)`
- Utility surface class `.walla-dot-canvas`: `background-image: radial-gradient(var(--dot-matrix-color) 1px, transparent 1px); background-size: 16px 16px;`

### 2. Window Role & Global Helpers

```ts
// src/renderer/lib/window-role.ts
import type { WindowRole } from '../../electron/contract.ts';
export function resolveWindowRole(search: string): WindowRole {
  const params = new URLSearchParams(search);
  return params.get('window') === 'companion' ? 'companion' : 'main';
}

// src/renderer/lib/bridge.ts
export function getDesktopApi(): GoalLeadApi;
export function applyDocumentTheme(theme: AppTheme, reduceMotion: boolean): void;

// src/renderer/lib/errors.ts
export function formatUiError(error: unknown): { code: string | null; message: string };
```

### 3. FIFO Pending `Intervention` Selector & Store Contract (`src/renderer/store/app-store.ts`)

```ts
export interface PendingInterventionItem {
  taskId: string;
  taskTitle: string;
  sessionId: string;
  kind: 'plan' | 'input' | 'needs_review';
  updatedAt: string;
  summary: string;
  requestId?: string;
  planId?: string;
  revision?: number;
}

export function needsBrowserOutcomeReview(
  task: Pick<TaskSummary, 'browserOutcomeUncertain' | 'latestRun' | 'browserOutcomeReviewedRunId'>,
): boolean;

export function selectPendingInterventions(tasks: TaskSummary[]): PendingInterventionItem[];
```

`useAppStore` (Zustand store) holds & exposes:
- State:
  - `hydrated: boolean`
  - `companionState: CompanionWindowState | null`
  - `workspace: WorkspaceSnapshot | null`
  - `agentState: AgentState | null`
  - `browserTree: BrowserTreeSnapshot | null`
  - `browserBridgeInfo: BrowserBridgeInfo | null`
  - `taskDetails: Record<string, TaskDetail>`
  - `activeNavigation: { view: MainWindowView; taskId?: string; settingsSection?: SettingsSection } | null`
  - `lastError: string | null`
- Actions:
  - `bootstrap(): Promise<() => void>` (loads initial snapshots, applies `theme` & `reduceMotion` to `document.documentElement`, subscribes to `onCompanionEvent` handling `state`, `navigate`, and `sync`, returns cleanup unsubscribe)
  - `refreshWorkspace(): Promise<WorkspaceSnapshot>`
  - `refreshTask(taskId: string): Promise<TaskDetail>`
  - `refreshAgent(): Promise<AgentState>`
  - `refreshBrowser(): Promise<void>`
  - `refreshCompanion(): Promise<CompanionWindowState>`
  - `clearNavigation(): void`
  - `resetForTest(): void`

### 4. `FakeGoalLeadBridge` Contract (`test/ui/helpers/fake-bridge.ts`)

Implements **every** method in `GoalLeadApi` (all 42 invoke methods + `onCompanionEvent` + `cspNonce: 'test-nonce'`) backed by realistic in-memory mutable state, plus test helpers:
- `installAsWindowGlobal(): () => void` (sets `window.goallead` and restores on cleanup)
- `emitCompanionEvent(event: CompanionEvent): void`
- `seedTask(summary: Partial<TaskSummary>, detail?: Partial<TaskDetail>): TaskSummary`
- `seedPendingPairing(pairing: { requestId: string; browserId: string; browserName: string; code: string }): void`
- `setAgentState(patch: Partial<AgentState>): void`
- `setNextCallError(method: keyof GoalLeadApi, error: { code?: string; message: string }): void`
- `recordCalls(method: keyof GoalLeadApi): unknown[][]`

## Acceptance Criteria (Verifiable Boundary Conditions)

1. **Window Role Resolution**:
   - `resolveWindowRole('?window=companion') === 'companion'`
   - `resolveWindowRole('?window=main') === 'main'`
   - `resolveWindowRole('') === 'main'`
   - `resolveWindowRole('?window=other&foo=bar') === 'main'`
2. **Theme, Reduced Motion & Dot Canvas**:
   - `bootstrap()` hydrates `companionState`, `workspace`, `agentState`, `browserTree`, `browserBridgeInfo` and writes `document.documentElement.dataset.theme` (`'dark'` | `'light'`) and `document.documentElement.dataset.reduceMotion` (`'true'` | `'false'`).
   - Receiving `{ kind: 'state', state: { ..., theme: 'light', reduceMotion: true } }` updates `document.documentElement.dataset.theme === 'light'` and `dataset.reduceMotion === 'true'` immediately without manual refresh.
3. **Cross-Window `sync` & `navigate` Event Handling**:
   - Receiving `{ kind: 'sync', scope: 'workspace' }` triggers `getWorkspace()` and refreshes currently cached `taskDetails` for active tasks.
   - Receiving `{ kind: 'sync', scope: 'agent' }` calls `getAgentState()`; `{ kind: 'sync', scope: 'browser' }` calls `getBrowserTree()` + `getBrowserBridgeInfo()`.
   - Receiving `{ kind: 'navigate', view: 'settings', settingsSection: 'browser' }` stores `activeNavigation` cleanly; cleanup returned by `bootstrap()` unsubscribes listener so subsequent events do not mutate state after unmount.
4. **Deterministic FIFO Pending `Intervention` Selector & Browser Review Predicate**:
   - Export `needsBrowserOutcomeReview(task)` returning `true` iff `task.browserOutcomeUncertain === true && task.latestRun !== null && task.browserOutcomeReviewedRunId !== task.latestRun.id` (matching real `Workbench` / `workspace-view.ts` semantics where `browserOutcomeUncertain` stays `true` even after review).
   - `selectPendingInterventions(tasks)` excludes archived tasks (`task.archivedAt !== null`).
   - Collects `pending[].plan` (`kind: 'plan'`), `pending[].request` (`kind: 'input'`), and tasks where `needsBrowserOutcomeReview(task)` is `true` (`kind: 'needs_review'`).
   - Verifies that a task with `browserOutcomeUncertain: true`, `latestRun !== null`, and `browserOutcomeReviewedRunId === latestRun.id` does **not** emit a `needs_review` item.
   - Orders deterministically oldest-first by `task.updatedAt` ascending (tie-breaking by `task.createdAt` ascending, then `task.id`).
5. **Privacy-Safe `ErrorBoundary` & Zero-Emoji Linear Icons**:
   - Throwing inside a child component renders a recoverable fallback UI (with a `重新加载` / `重试` button) and calls `window.goallead.reportRendererEvent({ event: 'renderer.error', errorName })` containing ONLY `error.name` (NEVER `error.message`, stack trace, or prompt text).
   - `icons.tsx` exports typed SVG React components (at least: companion/bot icon, workbench, settings, browser, screen, folder, terminal/mcp, send, pause, stop, archive, trash, sun, moon, search, plus, check, alert, external-link, refresh, eye, keyboard) with `strokeWidth={1.5}` or `{1.6}`, `aria-hidden="true"`, and zero Emoji characters.
6. **`FakeGoalLeadBridge` Fidelity**:
   - Every `GoalLeadApi` key exists on `FakeGoalLeadBridge` and satisfies TypeScript type `GoalLeadApi & { cspNonce: string }`.
   - `reviewBrowserOutcome({ taskId })` mirrors real `Workbench` (`src/core/workbench.ts`): preserves `task.browserOutcomeUncertain = true`, sets `task.browserOutcomeReviewedRunId = task.latestRun.id`, and throws `GOALLEAD_409` if `!task.browserOutcomeUncertain || !task.latestRun`.
   - `sendTaskMessage` / `interveneTask` reject with `GOALLEAD_409` when `needsBrowserOutcomeReview(task)` is `true`, and succeed once `browserOutcomeReviewedRunId === latestRun.id`.
   - Seeded tasks with `browserOutcomeUncertain: true` in `FakeGoalLeadBridge` / `test/ui/app-store.test.tsx` include a non-null `latestRun` matching real backend invariants.
7. **Verification Commands**:
   - `npm run check` passes.
   - `npm run build` passes.
   - `npm run test:ui` runs `test/ui/app-store.test.tsx` and passes 100%.
