# 02: 样式隔离基底、`44px` 顶栏、安全 Markdown 与共享 Quick Look 组件

**What to build:** Establish WALLA's clean CSS foundation, synchronous zero-flash theme initialization, minimal `44px` Main Window topbar (`@radix-ui/react-tabs` + `reicon-react`), XSS-safe `<SafeMarkdown>` renderer (`react-markdown` + `remark-gfm`), shared `<QuickLookView>` deliverable viewer (mounted inside `@radix-ui/react-dialog` in the Main Window and reused by Ticket `04` in Companion `'preview'` mode), and reusable `<ToggleSwitch>` (`@radix-ui/react-checkbox`). Eliminate the `.app-shell button` CSS leak that currently turns Workbench buttons into heavy grey boxes.

**Blocked by:** `01: 宿主 preview 模式、常驻 homeTaskId 与零闪烁首帧主题`

**Status:** ready-for-agent

**Scope & file ownership:**
- **Owned files:**
  - `package.json` and `package-lock.json` (add `react-markdown` and `remark-gfm`)
  - `src/renderer/main.tsx`
  - `src/renderer/styles/tokens.css`, `src/renderer/styles/base.css`, `src/renderer/styles/primitives.css`
  - `src/renderer/App.tsx`
  - `src/renderer/components/SafeMarkdown.tsx`, `src/renderer/components/QuickLookView.tsx`, `src/renderer/components/ToggleSwitch.tsx`
  - `src/renderer/settings/settings.css` (scope `.app-shell` / `.settings-layout` button rules so they never override `.workbench` or `.wb-topbar` buttons)
  - `test/ui/app.test.tsx`, `test/ui/safe-markdown.test.tsx`, `test/ui/quick-look.test.tsx`
- **Untouched areas:** `src/electron/*`, `src/storage/*`, `src/core/*`, `src/renderer/companion/*` (except font/token inheritance), `src/renderer/workbench/*` (except keeping `App.tsx` compatibility until Ticket `03` updates `WorkbenchView` props cleanly—if `WorkbenchView` accepts optional props temporarily, preserve compilation cleanly).

**Canonical contracts:**
```tsx
// src/renderer/components/SafeMarkdown.tsx
export interface SafeMarkdownProps {
  content: string;
  className?: string;
}
export function SafeMarkdown({ content, className }: SafeMarkdownProps): JSX.Element;

// src/renderer/components/QuickLookView.tsx
export interface QuickLookViewProps {
  taskId: string;
  onClose: () => void;
  onOpenInWorkbench?: (taskId: string) => void;
  onDraftDirtyChange?: (dirty: boolean) => void;
  showCloseButton?: boolean;
}
export function QuickLookView(props: QuickLookViewProps): JSX.Element;

// src/renderer/components/ToggleSwitch.tsx
export interface ToggleSwitchProps {
  id?: string;
  checked: boolean;
  disabled?: boolean;
  onCheckedChange: (checked: boolean) => void;
  ariaLabel?: string;
}
export function ToggleSwitch(props: ToggleSwitchProps): JSX.Element;
```

- **CSS & Startup Theme Contract**:
  - `src/renderer/main.tsx` imports `./styles/tokens.css`, `./styles/base.css`, `./styles/primitives.css` BEFORE `App.tsx`, and synchronously executes `applyDocumentTheme(window.goallead?.initialTheme ?? 'dark', false)` before `createRoot(...).render(...)`.
  - `primitives.css` defines shared `.btn`, `.btn-sm`, `.btn-icon`, `.btn-primary`, `.btn-secondary`, `.btn-ghost`, `.btn-danger`, `.status-pill` (`pill-run`, `pill-wait`, `pill-done`, `pill-idle`, `pill-error`) and desktop type ramp (`11/12/13/14/18/22px`), with calibrated dark & light disabled primary contrast (never washed-out tan/peach).
  - `settings.css` scopes card/form button styles strictly inside `.settings-layout button` so Main Topbar & Workbench controls are unaffected.
- **Topbar (`App.tsx`)**:
  - `44px` height macOS-style topbar with WALLA emblem (`CompanionIcon`/`Square`), `@radix-ui/react-tabs` segmented view switch (`data-testid="nav-workbench"`, `data-testid="nav-settings"`), green-dot browser status button (`浏览器 N` → opens `settings / browser`), Sun/Moon theme icon button (keeping `aria-label="切换浅色主题"` / `"切换深色主题"`), Todo panel toggle button (visible when `view === 'workbench'`), and summon companion icon button (`唤出投喂口`). Do NOT render a duplicate `配置模型` button in the topbar.
  - Shared Quick Look overlay inside `App.tsx` via `@radix-ui/react-dialog` triggered by `quickLookTaskId`.
- **`SafeMarkdown` Security Contract**:
  - Uses `react-markdown` + `remark-gfm` with raw HTML disabled (no `rehype-raw`). Links allow strictly `http:` / `https:` (unsafe `javascript:` / `data:` URLs render non-executable text or `#` fallback, external HTTP(S) links open safely or copyable without navigating Electron frame away). Code blocks include a one-click copy button using `reicon-react` icons.

## Acceptance Criteria

- [ ] **Zero-flash synchronous theme**: When `window.goallead.initialTheme === 'light'` on launch, `document.documentElement.dataset.theme` is `'light'` synchronously upon `App` mount before `bootstrap()` resolves.
- [ ] **CSS isolation & `44px` topbar**: Topbar does not render a `配置模型` button, uses Radix Tabs (`data-testid="nav-workbench"` / `data-testid="nav-settings"`), fits comfortably on a single row at `960px` width without horizontal overflow (`scrollWidth <= clientWidth`), and `.app-shell` no longer applies borders/backgrounds onto Workbench buttons.
- [ ] **`SafeMarkdown` GFM + XSS guard**: Renders headings, lists, GFM tables, links, and fenced code blocks with a working copy button; raw `<script>alert(1)</script>`, `<img src=x onerror=alert(1)>`, and `[bad](javascript:alert(1))` never inject executable DOM/attributes or `javascript:` `href`.
- [ ] **`QuickLookView` full workflow**: Renders Task title, status pill, `复制摘要` (shows copied feedback), `在工作台展开`, safe Markdown summary/latest assistant reply, and bottom single-line follow-up composer (`sendTaskMessage` or `interveneTask` if paused, honoring `needsBrowserOutcomeReview` / `archivedAt` / `busy` guards, invoking `onDraftDirtyChange(true)` when non-empty and `false` after send/clear).
- [ ] **`ToggleSwitch` accessibility**: Built atop `@radix-ui/react-checkbox`, exposes accessible checkbox/switch semantics (`role="checkbox"` with `aria-checked`), keyboard toggleable (`Space`), and never renders a raw browser square.
- [ ] **Verification commands pass**:
  - `npm run check` (exit 0)
  - `npm run build` (exit 0)
  - `npm run test:ui` (exit 0, all existing + new `safe-markdown.test.tsx`, `quick-look.test.tsx`, `app.test.tsx` pass)
