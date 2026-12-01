# 03: 顶栏 Tooltip、桌面快捷键与 Wave 1 实机验收

**Wave:** Wave 1  
**Covers:** `UX-10`（顶栏 Tooltip、快捷键、无障碍去重） + Wave 1 端到端集成门禁  
**Blocked by:** 01, 02  
**Status:** ready-for-agent

**What to build:** Polish Main Window chrome ergonomics using the already-installed `@radix-ui/react-tooltip` package, add essential macOS-native keyboard shortcuts inside the Workbench shell, clean up redundant screen-reader landmarks, and verify the entire Wave 1 bundle in live Electron:
1. Wrap the Main Window topbar icon-only controls (`切换浅色/深色主题`, `切换任务面板`, `唤出投喂口`) and browser pill in styled `@radix-ui/react-tooltip` tooltips showing action names + keyboard shortcuts (and dynamically reflecting `companion.hotkey` for `唤出投喂口`).
2. Add clean Main Window keyboard shortcuts (`Cmd/Ctrl+1` 工作台, `Cmd/Ctrl+2` 设置, `Cmd/Ctrl+\` or `Cmd/Ctrl+B` 切换右侧任务面板) that respect `isComposing` and open dialogs, alongside `Cmd+,` handled by the host menu from Ticket 01.
3. Deduplicate `<nav aria-label="主导航">` vs `<SegmentedTabsList>` accessible labels, mark `.browser-dot` `aria-hidden="true"` with clear text/aria state distinguishing disconnected bridge vs 0 paired browsers, and fix `initialTheme` fallback before store hydration.

**Scope & file ownership:**
- **Owned files:**
  - `src/renderer/components/ui/tooltip.tsx` (new reusable Radix Tooltip wrapper)
  - `src/renderer/App.tsx`
  - `test/ui/app.test.tsx`
  - `test/ui/app-store.test.tsx`
- **Untouched areas:** `src/electron/*`, `src/storage/*`, `src/core/*`, `src/renderer/companion/*`, `src/renderer/workbench/*`, `src/renderer/settings/*`.

**Canonical contracts:**
```tsx
// src/renderer/components/ui/tooltip.tsx
export interface AppTooltipProps {
  label: string;
  shortcut?: string;
  children: ReactNode;
}
```

**Requirements & edge cases:**
- **Radix Tooltip**: Wrap `AppContent` in `<Tooltip.Provider delayDuration={350}>` so quick pointer sweeps don't flicker tooltips; render styled dark/light floating tooltip with `z-90`, subtle hairline border, `--shadow-popover`, and optional `<kbd>` shortcut chip (`⌘\` / `⌥ Space`). Ensure zero interference with existing button `aria-label` attributes (`切换深色主题`, `切换浅色主题`, `切换任务面板`, `唤出投喂口`) used in tests.
- **Keyboard shortcuts**: Handle `keydown` on `window` for Main Window only (`role !== 'companion'`):
  - Ignore if `event.defaultPrevented`, `event.isComposing`, or `quickLookTaskId !== null`.
  - `MetaOrCtrl + 1` -> `setView('workbench')`; `MetaOrCtrl + 2` -> `setView('settings')`; `MetaOrCtrl + \\` -> toggle `todoPanelOpen` & persist via `setAppPreferences({ todoPanelOpen })` (only when `view === 'workbench'`).
- **Accessibility & initial state polish**:
  - Change `<SegmentedTabsList aria-label="视图切换">` (distinct from outer `<nav aria-label="主导航">`).
  - Add `aria-hidden="true"` on `.browser-dot` (preserving `.browser-dot` and `.is-online` classes tested by `test/ui/app-store.test.tsx:167-174`).
  - Derive effective theme via `companion?.theme ?? window.goallead?.initialTheme ?? 'dark'` so Theme button icon/aria-label never briefly flips between initial paint and store hydration.

**Acceptance criteria:**
- Hovering or keyboard-focusing each icon-only topbar button displays a crisp tooltip with label + shortcut.
- Pressing `Cmd+\` toggles the Right Todo Panel and persists `todoPanelOpen`; `Cmd+1` / `Cmd+2` switch tabs without colliding with open modals or IME input.
- Real isolated Electron check verifies: single 44px `hiddenInset` topbar on macOS, `WALLA` app menu (`Cmd+,` opens Settings, `Cmd+W` on Companion collapses to `buddy` without destroying window), zero `CodeLead`/`GoalLead` UI leaks, persistent Main Window resize bounds, and recoverable `.app-error`.

**Verification commands:**
- `npm run check && npm run build`
- `npm run test:ui`
- `node --test test/*.test.ts test/*.test.js`
- Isolated real Electron verification of Wave 1 features (`hiddenInset` bounds, `ApplicationMenu`, `Cmd+W` Companion, `Cmd+,`, `N+1` absence, scroll containment).
