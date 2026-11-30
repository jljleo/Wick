# 05: 设置页 7 分组精修、旧图标清理与全量实机双窗 E2E 验收

**What to build:** Complete the visual & UX overhaul across all 7 Grouped Settings sections using mature Radix UI primitives and `reicon-react` icons, delete the superseded hand-drawn `icons.tsx` module once unused, run all automated test suites cleanly, and execute a full live macOS Electron E2E & visual screenshot audit across Dark Graphite, Warm Paper Light, Permanent WALLA + `@Task`, Companion Delivery Card + desktop Quick Look over hidden Main Window, all 7 Settings sections, and the `960×640` minimum viewport.

**Blocked by:**
- `03: 新版工作台（常驻 WALLA 主对话、@Task 路由、右侧 Todo 面板与单任务报告页）`
- `04: 伴侣头顶紧凑交付卡与不开工作台的桌面 Quick Look 闭环`

**Status:** ready-for-agent

**Scope & file ownership:**
- **Owned files:**
  - `src/renderer/settings/SettingsView.tsx`
  - `src/renderer/settings/ModelUsageSection.tsx`
  - `src/renderer/settings/GeneralSection.tsx`
  - `src/renderer/settings/HotkeyCompanionSection.tsx`
  - `src/renderer/settings/BrowserSection.tsx`
  - `src/renderer/settings/UpcomingCapabilitySection.tsx`
  - `src/renderer/settings/settings.css`
  - `src/renderer/workbench/workbench.css`（仅允许修复实机截图发现的报告操作裸文字按钮与禁用态发送按钮浅棕色问题）
  - `src/renderer/companion/GlanceBubble.tsx`、`src/renderer/companion/companion.css`（仅允许修复实机截图发现的交付卡摘要换行过多与底栏按钮折行问题）
  - `src/renderer/components/QuickLookView.tsx`、`test/ui/quick-look.test.tsx`（仅允许接入现有 `ArtifactGallery` 任务截图展示与加载失败回退，并补齐对应测试）
  - Delete `src/renderer/components/icons.tsx` (verify zero imports across `src/` and `test/` first)
  - `test/ui/settings.test.tsx`
  - `tasks/todo.md` (update verification snapshot after all gates pass)
- **Untouched areas:** `src/electron/*`, `src/storage/*`, `src/core/*`, `src/pi/*`, `src/browser/*`, `scripts/oauth-page.mjs`.

**Canonical contracts & section behavior:**
- **`SettingsView.tsx`**:
  - Preserves all 7 `SettingsSection` routes under `基础` (`model-usage`, `general`, `hotkey-companion`) and `WALLA 能力` (`browser`, `screen`, `local-files`, `commands-skills-mcp`).
  - Uses `reicon-react` icons inside 5 distinct soft badge palettes (`ic-amber`, `ic-slate`, `ic-blue`, `ic-green`, `ic-rose`) with unified active nav pill styling across Dark and Light themes.
- **`ModelUsageSection.tsx`**:
  - Clean 2-column form grid with `@radix-ui/react-select` for `供应商`, `模型`, and `思考强度` (mapping localized labels `极简`/`低`/`中`/`高`/`极高` safely to Pi `ThinkingLevel` values while preserving exact underlying values sent to `selectModel`).
  - Moves `保存模型设置` out of the 2-column grid into a compact right-aligned card footer primary button (`btn-primary`). Preserves `1–30` min & `2–40` turns validation and `configurationLocked` guard.
  - **Searchable & Collapsible Provider Catalog**: Add a real-time provider search input (`aria-label="搜索供应商"`). When search is empty, pin configured providers + top primary providers (up to 6 visible rows in compact single-row layout) and place remaining providers inside a toggleable collapsed drawer (`展开全部 N 个供应商`) so `用量记录` sits immediately reachable without scrolling past 43 tall cards. Full OAuth/API Key connect, reply prompt, cancel, dismiss, and disconnect flows stay intact.
- **`GeneralSection.tsx` & `HotkeyCompanionSection.tsx`**:
  - Replace raw `<input type="checkbox">` with shared `<ToggleSwitch>` (`@radix-ui/react-checkbox` styled as solar-amber macOS switch) for `减弱动态效果` and `在桌面显示 WALLA 小方盒`.
  - Replace hotkey `<select>` with `@radix-ui/react-select` displaying readable macOS shortcut notation (e.g. `⌥ Space (Alt+Space)`, `⌘ ⇧ Space`, `⌘ ⇧ K`, `⌥ ⇧ Space`, `关闭`) while invoking `setCompanionHotkey({ hotkey })` with exact valid schema literals.
- **`BrowserSection.tsx` & `UpcomingCapabilitySection.tsx`**:
  - Show a green live status indicator (`● 已运行 · 端口 ...`) when running, concise pairing guidance beside `打开扩展目录`, and consolidated cards (no bottom clipping).
  - Left-align Built-in `Skill` titles with muted secondary descriptions stacked or cleanly tabular (no 350px center chasm).
- **Cleanup**: Delete `src/renderer/components/icons.tsx` and confirm zero remaining references.

## Acceptance Criteria

- [ ] **Mature controls across all Settings sections**: Zero raw `<input type="checkbox">` or unstyled `<select>` elements remain anywhere inside `src/renderer/settings/`.
- [ ] **Model & Usage layout & searchability**: `保存模型设置` sits compactly in the card footer (`height <= 40px`); searching `搜索供应商` filters the catalog by name/id; unconfigured non-primary providers collapse cleanly by default when unsearched so Usage summary sits near the fold; invalid `timeoutMinutes` (`0`/`31`) / `maxTurns` (`1`/`41`) and `configurationLocked` still disable saving.
- [ ] **macOS shortcut display & Preferences sync**: Hotkey selector uses Radix Select with `aria-label="快捷键"` and passes exact `CompanionHotkey` values; `<ToggleSwitch>` toggles `reduceMotion` and companion `visible` cleanly.
- [ ] **Icon cleanup & hygiene**: `src/renderer/components/icons.tsx` is deleted with zero broken imports, zero third-party competitor brand names appear in modified/new code or tests, and zero console/page errors occur during live run.
- [ ] **Full automated gates pass after final edit**:
  - `npm run check` (exit 0)
  - `npm run build` (exit 0)
  - `npm run test:ui` (exit 0, all Vitest suites pass)
  - `node --test --test-concurrency=1 test/*.test.ts test/*.test.js` (exit 0, 0 failed, 0 skipped)
- [ ] **Live macOS Electron E2E & Visual Screenshot Audit passes**: Run live built Electron in an isolated temp profile capturing and visually inspecting screenshots across: Dark & Light Permanent WALLA + `@Task` routing, Task Report + Markdown table + Delete `AlertDialog`, hidden Main Window + Buddy Delivery Card + Desktop Quick Look + inline follow-up, all Settings sections, and `960×640` minimum viewport (zero horizontal overflow, zero bare-text buttons, zero theme launch flash, `Geist Variable` loaded). Record verified snapshot in `tasks/todo.md`.
