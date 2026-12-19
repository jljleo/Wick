# Settings

All nine settings groups are reachable from the workbench settings navigation, render their heading, and never overflow horizontally — in either the document or the settings panel itself — at 960x640.

## Sub-features

- `settings-nav` reaches every group: `模型与用量`, `通用`, `日常浏览器`, `看屏与桌面操控`, `语音交互`, `本地文件与授权`, `灵动岛与快捷键`, `开发工具`, `命令、技能与 MCP`.
- `settings-screen` explains the possible full-display fallback and the desktop-control restriction to 专属对话.
- `settings-local-files` shows the managed artifact root, `长期文件夹授权` (seeded `granted-folder`), and the `安全边界` copy.
- `settings-commands` shows `受控命令` (master switch + Seatbelt/degraded badge + tier copy), `技能` (builtin/local/external sources, toggles, conflicts), and `MCP Server` (status/connection/tool badges, 40-tool counter, import/test/trust controls).
- `settings-voice-sections` shows the voice group's three sections: `权限状态`, `离线语音模型`, `识别与播报行为`.
- `settings-no-overflow` holds for every group in both themes.

## How to get to it (user POV)

- In the main workbench window, choose the settings navigation (`data-testid=nav-settings`).
- Choose each group label in the settings side navigation.

## Driving it with smoke:ui

Preconditions:

- `npm run build` has succeeded and `dist/electron/main.mjs` exists.
- Preset is `settings` or `all`.

- **Walk all groups.** Run `npm run --silent smoke:ui -- --preset settings --theme both --size 960x640 --out work/verify-evidence/$RUN_ID`. The harness clicks `[data-testid=nav-settings]`, then each `.settings-nav button` by its Chinese label; each group's `heading` becomes visible within 5s.
- **Screen and desktop.** Inspect `settings-screen-<theme>.png` for the full-display fallback, current-model disclosure, Home-only control and emergency stop actions. Verify switch changes separately in `test/ui/screen-settings.test.tsx`.
- **Local files page.** On `本地文件与授权` the headings `受管产物目录`, `长期文件夹授权`, and `安全边界` are visible, and the seeded grant path containing `granted-folder` is rendered; `settings-local-files-<theme>.png` is captured.
- **Commands/skills/MCP page.** On `命令、技能与 MCP` the headings `受控命令`, `技能`, and `MCP Server` are visible; seeded `周报整理` and `本地工具示例` rows render; the harness scrolls to the fixture rows, checks that the `启用 本地工具示例` switch fits inside the viewport, and captures `settings-commands-skills-<theme>.png` and `settings-commands-mcp-<theme>.png`, then `settings-commands-<theme>.png`.
- **Voice sections.** On `语音交互`, the headings `权限状态`, `离线语音模型`, and `识别与播报行为` are all visible; the harness scrolls the panel to the bottom and stores `settings-voice-permissions-<theme>.png` as evidence for `权限状态`.
- **No overflow.** For every group, both the document (`scrollWidth <= clientWidth`) and every `.settings-content` panel (`scrollWidth <= clientWidth + 1`) pass; a screenshot `settings-<slug>-<theme>.png` is captured per group (slugs: `settings-models`, `settings-general`, `settings-browser`, `settings-screen`, `settings-voice`, `settings-local-files`, `settings-hotkey`, `settings-external-agents`, `settings-commands`).
- **Developer tools.** Capture `settings-external-agents-consent-<theme>.png`, cancel and confirm the switch stays off. On the last theme consent in the disposable profile, promote Codex, refresh, restore Wick and disconnect. The fixture CLI cannot access a real account.
- **Proof.** Exit code 0, stdout JSON `ok: true` with all nine `settings-*-<theme>.png` files in `shots`, empty `consoleErrors`/`pageErrors`. Repeat or use `--theme both` for the light set. `npm run smoke:desktop` reuses this preset at `--theme dark` after its helper handshake.

## Gotchas

- Document-level overflow checks alone are insufficient: `.settings-content` scrolls internally, so panel-internal overflow must be asserted separately (the harness does exactly this).
- The `settings` preset is also the visual half of `smoke:desktop`; a desktop-smoke run produces only the dark settings screenshots — don't report light-theme settings as verified from it alone.
- The nav icon badges carry category colors. Use the `--icon-slate` / `--icon-blue` tokens for the slate/blue badges; fixed light-theme hexes drop to roughly 2:1 contrast on the light badge background.
- Stage B pages depend on the disposable profile's seeded `data/local-capabilities.json`, `data/skills/weekly-review/SKILL.md`, external skill dir, and unverified `data/mcp-servers.json`. Without those fixtures the pages render empty states and the recipe's waits fail, not the app.
- The seeded MCP server is unverified and there are no secrets on disk; the `活跃工具 N / 40` limit warning is not reachable with one server, and the master-switch toggle is present but not flipped by this smoke journey (see RTL `command-settings`/`skills-settings`/`mcp-settings` tests for mutation paths).
- For the skills scroll shot, scroll the seeded `周报整理` row into view, not the `技能` heading: at 960x640 the heading can already be at the fold, so a heading scroll is a no-op and duplicates the page-top shot.
