# 06 — Main Window 7-Section Settings, App Shell Integration & Phase 1 Verification

Status: ready-for-agent  
Blocked by: 04, 05  
Spec: [../spec.md](../spec.md)  
References: [DESIGN.md](../../../DESIGN.md), [GLOSSARY.md](../../../GLOSSARY.md), [tasks/todo.md](../../../tasks/todo.md), [walla-concept-prototype.html](../../walla-desktop-assistant/prototype/walla-concept-prototype.html)

## Scope & File Ownership

Implement the 7-section Grouped Settings view, wire `App.tsx` (dual-window role entry, top bar navigation, theme/companion toggles, `navigate` event listener, `ErrorBoundary`), verify the complete WALLA Phase 1 experience across all automated & security gates, and update `tasks/todo.md` with the fresh verification snapshot.

- **Create**: `src/renderer/settings/SettingsView.tsx`
- **Create**: `src/renderer/settings/ModelUsageSection.tsx`
- **Create**: `src/renderer/settings/GeneralSection.tsx`
- **Create**: `src/renderer/settings/HotkeyCompanionSection.tsx`
- **Create**: `src/renderer/settings/BrowserSection.tsx`
- **Create**: `src/renderer/settings/UpcomingCapabilitySection.tsx`
- **Create**: `src/renderer/settings/settings.css`
- **Modify**: `src/renderer/App.tsx`
- **Modify**: `src/renderer/main.tsx`
- **Modify**: `src/renderer/index.html` (ensure clean title `WALLA`)
- **Modify (Minimal Async Cross-Window Sync Invalidation Hooks Only)**:
  - `src/pi/pi-host.ts`: optional `onChange` hook invoked on async `inspect`/`refresh`/`startLogin` catalog, auth URL/code, prompt, and terminal auth state transitions.
  - `src/core/workbench.ts`: optional `onChange` hook invoked on async `Run` progress events, pending `Plan`/`Input` arrival, turn finish/failure/cancel, and worker exit.
  - `src/browser/browser-bridge.ts`: listener/notification hook invoked on incoming `pair_request` pending add/expire/resolve, browser connect/disconnect, and tab snapshot/remove/upsert changes.
  - `src/electron/main.ts`: subscribe all three hooks to existing `companion.broadcastSync('agent' | 'workspace' | 'browser')` (invalidation-only `{ kind: 'sync', scope }`, no new IPC channels, no sensitive payload; coalesce high-frequency workspace streaming events e.g. ~80–100ms trailing-edge while keeping intervention/terminal notifications immediate, and flush/cancel timers cleanly on shutdown).
- **Create / Modify Tests**: `test/ui/settings.test.tsx`, `test/ui/app.test.tsx`, plus async sync assertions in `test/pi-host.test.ts`, `test/browser-bridge.test.ts`, `test/workspace.test.ts`, and `test/electron-ipc.test.ts` (note: keep `electron-ipc.test.ts`'s inline `PiHost` mock compatible with any optional constructor field!).
- **Update after all checks pass**: `tasks/todo.md`

## Canonical Exported Contracts

```ts
// src/renderer/settings/SettingsView.tsx
import type { SettingsSection } from '../../electron/contract.ts';

export interface SettingsViewProps {
  section: SettingsSection;
  onSelectSection: (section: SettingsSection) => void;
}

export function SettingsView(props: SettingsViewProps): JSX.Element;
```

## Functional & Boundary Requirements

1. **`App.tsx` Dual-Window Router & Top Bar**:
   - Uses `resolveWindowRole(window.location.search)` inside `ErrorBoundary`:
     - `'companion'` -> mounts `<CompanionRoot />` directly with transparent root (zero Main Window chrome).
     - `'main'` -> mounts classic Main Window shell:
       - Top bar left: segmented mode toggle **工作台** / **设置** (`data-testid="nav-workbench"` / `"nav-settings"`).
       - Top bar right: active model status pill & paired browser pill (clicking jumps to `settings` `'model-usage'` / `'browser'`), theme toggle button (`setAppPreferences({ theme })`), and buddy quick-toggle / summon button (`setCompanionVisible` / `setCompanionMode`).
   - Listens to `activeNavigation` from `useAppStore`: receiving `{ kind: 'navigate', view, taskId, settingsSection }` updates active Main Window view (`workbench` / `settings`), selects `taskId` or `settingsSection`, and clears consumed navigation state.
2. **7-Section Grouped Settings Navigation (`SettingsView`)**:
   - Two visual sidebar groups:
     - **基础**:
       1. `model-usage` — `模型与用量`
       2. `general` — `通用`
       3. `hotkey-companion` — `快捷键与伴侣`
     - **WALLA 能力**:
       4. `browser` — `日常浏览器`
       5. `screen` — `按需看屏`
       6. `local-files` — `本地文件与授权`
       7. `commands-skills-mcp` — `命令、技能与 MCP`
   - Each navigation item pairs a rounded-square soft-tinted badge (`1.5px–1.6px` stroke SVG icon, never Emoji). Right content pane uses `.walla-dot-canvas`.
3. **4 Active Phase 1 Settings Sections**:
   - **`ModelUsageSection` (`model-usage`)**:
     - Selects provider, model, `thinkingLevel`, `timeoutMinutes` (`1–30`), `maxTurns` (`2–40`) and saves via `selectModel({ version: 3, agent, timeoutMinutes, maxTurns })`.
     - Disables saving / shows lock reason when `agentState.locked` or `configurationLocked === true`.
     - Provider catalog cards: `刷新` (`refreshProviders`), `API Key` / `OAuth` connect (`connectProvider`), active login flow (`openProviderAuth` when `auth.url` exists, code/secret prompt input -> `replyProviderAuth`, `cancelProviderAuth`, `dismissProviderAuth`), and `断开连接` (`disconnectProvider`).
     - Usage Ledger panel wired to `getUsage`: filterable by task/date range, rendering totals (`totalTokens`, `entries`) + `byDay`, `byTask` (displaying `已删除` muted pill when `available === false`), and `byModel`.
   - **`GeneralSection` (`general`)**:
     - Theme radio/cards (`深色石墨` `'dark'` / `温润浅色` `'light'`) wired to `setAppPreferences({ theme })`.
     - `减弱动态效果` toggle wired to `setAppPreferences({ reduceMotion })`.
   - **`HotkeyCompanionSection` (`hotkey-companion`)**:
     - Selector strictly limited to `COMPANION_HOTKEYS` (`Alt+Space`, `CommandOrControl+Shift+Space`, `CommandOrControl+Shift+K`, `Alt+Shift+Space`, `disabled`) calling `setCompanionHotkey`.
     - Displays prominent amber alert banner when `companionState?.hotkeyConflict === true`.
     - Toggle `在桌面显示 WALLA 小方盒` (`setCompanionVisible`), button `唤出投喂口` (`setCompanionMode({ mode: 'command', focus: true })`), and button `重置小方盒位置` (`resetCompanionPosition`).
   - **`BrowserSection` (`browser`)**:
     - Bridge info card (`running`, `port`, startup conflict `error` banner if non-null, `打开扩展目录` -> `revealBrowserExtension`; **strictly never displays `pairingToken`**).
     - Pending pairing request cards with 4-digit verification `code`, `允许配对` / `拒绝` calling `respondBrowserPairing`.
     - Paired browser list with `撤销配对` (`revokeBrowserPairing`), live open tab tree with `切换至此标签` (`focusBrowserTab`) and new URL opener (`openBrowserTab` checking URL non-empty).
     - Explicit browser-safety guarantee callout: pausing, cancelling, archiving, deleting, or quitting WALLA never closes the user's browser or existing tabs.
4. **3 Honest Phase 2 Preview Sections (`UpcomingCapabilitySection`)**:
   - `screen`, `local-files`, and `commands-skills-mcp` each render a structured capability overview card badged **`Phase 2 即将上线`** with **zero fake permission switches or write grants**.
   - `commands-skills-mcp` additionally renders a read-only list of the built-in `Skill`s returned by `getWorkspace().skills` (`browser-use`, `research`, `review`, `planning`).

## Acceptance Criteria (Verifiable Boundary Conditions)

1. **Dual-Window Entry & Navigation**:
   - Mounting `<App />` with `location.search = '?window=companion'` renders `<CompanionRoot />` with zero Main Window top bar/sidebar.
   - Mounting `<App />` with `location.search = '?window=main'` (or `''`) renders Main Window top bar (`工作台` / `设置`) + Workbench, and handles `{ kind: 'navigate', view: 'workbench', taskId }` / `{ kind: 'navigate', view: 'settings', settingsSection: 'browser' }` accurately.
2. **Top Bar Controls**:
   - Clicking Dark/Light toggle calls `setAppPreferences` toggling `'dark'` <-> `'light'`.
   - Switching tabs between `工作台` and `设置` preserves selected task ID cleanly.
3. **Settings Boundary Conditions**:
   - `ModelUsageSection`: validates `timeoutMinutes` in `1..30` and `maxTurns` in `2..40`; blocks mutations cleanly when `locked: true`; completes OAuth (`connectProvider` -> `openProviderAuth` -> `replyProviderAuth`) and `disconnectProvider`; renders deleted-task rows (`available: false`) in Usage Ledger without hiding them.
   - `HotkeyCompanionSection`: shows conflict alert when `hotkeyConflict === true`; clicking toggle/reset calls `setCompanionVisible` / `resetCompanionPosition`.
   - `BrowserSection`: displays 4-digit pairing approval (`respondBrowserPairing`), revokes browser (`revokeBrowserPairing`), opens tab (`openBrowserTab`), reveals extension (`revealBrowserExtension`), and never renders any `pairingToken`.
   - `screen` / `local-files` / `commands-skills-mcp`: show `Phase 2 即将上线`, expose 0 fake switches, and render the 4 read-only built-in `Skill`s from `getWorkspace().skills`.
3.5. **Async Cross-Window Sync (Invalidation-Only, Zero Polling & Zero New IPC Channels)**:
   - Async `PiHost` catalog/OAuth URL/prompt/auth-result updates broadcast `{ kind: 'sync', scope: 'agent' }` to both windows.
   - Async `Workbench` run events, `Plan`/`Input` arrivals, and run completions broadcast `{ kind: 'sync', scope: 'workspace' }` cleanly (without timer leaks after `before-quit` shutdown).
   - Async `BrowserBridgeServer` `pair_request` arrivals, expirations, disconnects, and tab updates broadcast `{ kind: 'sync', scope: 'browser' }`.
   - Zero new IPC invoke/event channels added (`IPC_CHANNELS` stays 42 invoke + 1 event `window:companion-event`), and zero sensitive URLs/tokens/prompts carried inside `{ kind: 'sync' }`.
4. **Full Phase 1 End-to-End Verification Gates (All Commands Must Pass After Final Edit)**:
   - `npm run check` (`tsc --noEmit && npm run check:pi-sdk`) passes with 0 errors.
   - `npm run build` (`scripts/install-oauth-page.mjs && electron-vite build`) passes cleanly.
   - `npm run test:ui` passes 100% (`app-store.test.tsx`, `companion.test.tsx`, `workbench.test.tsx`, `settings.test.tsx`, `app.test.tsx`).
   - `node --test --test-concurrency=1 test/*.test.ts test/*.test.js` passes 100% with 0 failed/skipped assertions.
   - Brand-hygiene scan scoped to Phase 1 added/modified UI & host static copy (`src/renderer/**`, `src/electron/window-topology.ts`, `src/electron/main.ts`, `test/ui/**`, `DESIGN.md`, `PRODUCT.md`, `README.md`) returns **0 matches** for any external desktop-companion reference product names and 0 user-facing `Browser Agent` / `CodeLead` / `GoalLead` strings (internal protocol/API identifiers such as `goallead://`, `window.goallead`, `GOALLEAD_*`, and `app.setName('GoalLead')` are preserved until Phase 4; frozen backend auth/OAuth compatibility files `src/pi/pi-auth.ts`, `test/pi-auth.test.ts`, `scripts/oauth-page.mjs`, `test/oauth-page.test.js`, `test/pi.test.ts` are excluded; real AI model provider/model names returned from `getAgentState().catalog` display as-is in Settings).
   - No unintended changes to `data/pi/*`, `GLOSSARY.md`, `docs/adr/*`, or Phase 2/3 stubs.
   - Update `tasks/todo.md` marking Phase 1 complete with observed test counts, and list the remaining manual macOS visual check (transparent `NSPanel` over fullscreen Space + live tray drag) in the final summary.
