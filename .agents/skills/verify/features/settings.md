# Settings

All nine settings groups are reachable from the workbench settings navigation, render their heading, and never overflow horizontally — in either the document or the settings panel itself — at 960x640; model, MCP, voice, and local-file pages expose their readiness and action controls without losing labels or paths.

## Sub-features

- `settings-nav` reaches every group: `模型与用量`, `通用`, `日常浏览器`, `看屏与桌面操控`, `语音交互`, `本地文件与授权`, `灵动岛与快捷键`, `开发工具`, `命令、技能与 MCP`.
- `settings-models` shows the current-model summary (`思考强度：<level>` badge when the model has multiple thinking levels), the unified `选择模型` picker with embedded `思考强度` control, and collapsed `运行限制（高级）` auto-saving on blur.
- `settings-screen` explains the possible full-display fallback and the desktop-control restriction to 专属对话.
- `settings-local-files` shows the managed artifact root, `长期文件夹授权` with the full wrapped `granted-folder` path (basename intact), and the `安全边界` copy.
- `settings-commands` shows `命令权限` (master switch + Seatbelt/degraded badge + readable safety boundaries), `技能` (builtin/local/external sources, toggles, conflicts), and `MCP Server` (status/connection/tool badges, header `已启用 N / 40 个工具` counter, always-visible `刷新` button, add/import/test/trust controls).
- `settings-voice-sections` shows the voice group's three sections: `权限状态` (`麦克风`, `辅助功能`, `语音识别（Apple）` rows), `离线语音模型`, `识别与播报行为`, plus a header readiness badge that reflects microphone and engine state.
- `settings-no-overflow` holds for every group in both themes.

## How to get to it (user POV)

- In the main workbench window, choose the settings navigation (`data-testid=nav-settings`).
- Choose each group label in the settings side navigation.
- On `模型与用量`, use `选择模型` (with embedded `思考强度`) and expand `运行限制（高级）` to edit timeout/max turns.
- On `语音交互`, scroll to `权限状态` to review `麦克风`, `辅助功能`, and `语音识别（Apple）`; on `本地文件与授权` review the long-term grant path inline; on `命令、技能与 MCP` use the `MCP Server` header's `刷新`/`添加 MCP`/`导入配置` actions.

## Driving it with smoke:ui

Preconditions:

- `npm run build` has succeeded and `dist/electron/main.mjs` exists.
- Preset is `settings` or `all`.

- **Walk all groups.** Run `npm run --silent smoke:ui -- --preset settings --theme both --size 960x640 --out work/verify-evidence/$RUN_ID`. The harness clicks `[data-testid=nav-settings]`, then each `.settings-nav button` by its Chinese label; each group's `heading` becomes visible within 5s.
- **Models and usage.** On `模型与用量`, the harness asserts the `运行限制（高级）` summary is visible (collapsed by default; only invalid limits open it automatically) and the `选择模型` button is visible; `settings-models-<theme>.png` is captured. The `思考强度` summary badge, the picker's embedded `思考强度` control, and blur auto-save of `单轮超时（分钟）`/`最大轮次` are proven by `test/ui/settings.test.tsx` and `test/ui/app.test.tsx`.
- **Screen and desktop.** Inspect `settings-screen-<theme>.png` for the full-display fallback, current-model disclosure, Home-only control and emergency stop actions. Verify switch changes separately in `test/ui/screen-settings.test.tsx`.
- **Local files page.** On `本地文件与授权` the headings `受管产物目录`, `长期文件夹授权`, and `安全边界` are visible; the seeded `granted-folder` path renders in full with its folder basename at the end, wraps without horizontal overflow (`scrollWidth <= clientWidth + 1`) and has no ellipsis truncation; `settings-local-files-<theme>.png` is captured.
- **Commands/skills/MCP page.** On `命令、技能与 MCP` the headings `命令权限`, `技能`, and `MCP Server` are visible; the `MCP Server` header shows `已启用 N / 40 个工具` and an always-visible `刷新` button (the harness asserts both); seeded `周报整理` and `本地工具示例` rows render; the harness scrolls to the fixture rows, checks that the `启用 本地工具示例` switch fits inside the viewport, and captures `settings-commands-skills-<theme>.png` and `settings-commands-mcp-<theme>.png`, then `settings-commands-<theme>.png`.
- **Voice sections.** On `语音交互`, the headings `权限状态`, `离线语音模型`, and `识别与播报行为` are all visible; `权限状态` includes the `辅助功能` row (asserted visible by the harness) alongside `麦克风` and `语音识别（Apple）`; the harness scrolls the panel to the bottom and stores `settings-voice-permissions-<theme>.png` as evidence for `权限状态`. The header readiness badge (`语音输入可用` / `本地识别可用` / `待配置识别引擎` / `需要麦克风授权`) is verified accurate by `test/ui/voice-settings.test.tsx` (Apple speech denied without a local model must not report `语音输入可用`) and `test/ui/settings.test.tsx` (Accessibility refresh).
- **No overflow.** For every group, both the document (`scrollWidth <= clientWidth`) and every `.settings-content` panel (`scrollWidth <= clientWidth + 1`) pass; a screenshot `settings-<slug>-<theme>.png` is captured per group (slugs: `settings-models`, `settings-general`, `settings-browser`, `settings-screen`, `settings-voice`, `settings-local-files`, `settings-hotkey`, `settings-external-agents`, `settings-commands`).
- **Developer tools.** Capture `settings-external-agents-consent-<theme>.png`, cancel and confirm the switch stays off. On the last theme consent in the disposable profile, promote Codex, refresh, restore Wick and disconnect. The fixture CLI cannot access a real account.
- **Proof.** Exit code 0, stdout JSON `ok: true` with all nine `settings-*-<theme>.png` files in `shots`, empty `consoleErrors`/`pageErrors`. Repeat or use `--theme both` for the light set. `npm run smoke:desktop` reuses this preset at `--theme dark` after its helper handshake.

## Gotchas

- Document-level overflow checks alone are insufficient: `.settings-content` scrolls internally, so panel-internal overflow must be asserted separately (the harness does exactly this).
- `运行限制（高级）` starts collapsed, so assert the summary or open it before reading the numeric inputs. The `选择模型` trigger's accessible name stays `选择模型` while its visible text is the model name; `思考强度` is both the summary badge prefix (`思考强度：<level>`) and the picker control label.
- The MCP `刷新` button lives in the `MCP Server` header beside `已启用 N / 40 个工具`, so it must stay visible when add/edit/import panels are collapsed; it is not inside the add form.
- The `辅助功能` row is always rendered in `权限状态`; its `开启辅助功能` button only appears for single-modifier/Custom-modifier voice hotkeys when Accessibility is neither granted nor unknown. The voice page is taller than 960x640, so scroll before capturing `settings-voice-permissions-<theme>.png`.
- The local-file grant path must be fully readable: text presence alone would miss CSS truncation, so keep the wrap/no-ellipsis/overflow check (the harness asserts `granted-folder` is the visible basename and the element does not overflow).
- The `settings` preset is also the visual half of `smoke:desktop`; a desktop-smoke run produces only the dark settings screenshots — don't report light-theme settings as verified from it alone.
- The nav icon badges carry category colors. Use the `--icon-slate` / `--icon-blue` tokens for the slate/blue badges; fixed light-theme hexes drop to roughly 2:1 contrast on the light badge background.
- Stage B pages depend on the disposable profile's seeded `data/local-capabilities.json`, `data/skills/weekly-review/SKILL.md`, external skill dir, and unverified `data/mcp-servers.json`. Without those fixtures the pages render empty states and the recipe's waits fail, not the app.
- The seeded MCP server is unverified and there are no secrets on disk; the 40-tool limit warning is not reachable with one server, and the master-switch toggle is present but not flipped by this smoke journey (see RTL `command-settings`/`skills-settings`/`mcp-settings` tests for mutation paths).
- For the skills scroll shot, scroll the seeded `周报整理` row into view, not the `技能` heading: at 960x640 the heading can already be at the fold, so a heading scroll is a no-op and duplicates the page-top shot.
