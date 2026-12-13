# Settings

All eight settings groups are reachable from the workbench settings navigation, render their heading, and never overflow horizontally — in either the document or the settings panel itself — at 960x640.

## Sub-features

- `settings-nav` reaches every group: `模型与用量`, `通用`, `日常浏览器`, `看屏与桌面操控`, `语音交互`, `本地文件与授权`, `灵动岛与快捷键`, `命令、技能与 MCP`.
- `settings-voice-sections` shows the voice group's three sections: `权限状态`, `离线语音模型`, `识别与播报行为`.
- `settings-no-overflow` holds for every group in both themes.

## How to get to it (user POV)

- In the main workbench window, choose the settings navigation (`data-testid=nav-settings`).
- Choose each group label in the settings side navigation.

## Driving it with smoke:ui

Preconditions:

- `npm run build` has succeeded and `dist/electron/main.mjs` exists.
- Preset is `settings` or `all`.

- **Walk all groups.** Run `npm run smoke:ui -- --preset settings --theme dark --size 960x640 --out work/verify-evidence/$RUN_ID`. The harness clicks `[data-testid=nav-settings]`, then each `.settings-nav button` by its Chinese label; each group's `heading` becomes visible within 5s.
- **Voice sections.** On `语音交互`, the headings `权限状态`, `离线语音模型`, and `识别与播报行为` are all visible; the harness scrolls the panel to the bottom and stores `settings-voice-permissions-<theme>.png` as evidence for `权限状态`.
- **No overflow.** For every group, both the document (`scrollWidth <= clientWidth`) and every `.settings-content` panel (`scrollWidth <= clientWidth + 1`) pass; a screenshot `settings-<slug>-<theme>.png` is captured per group (slugs: `settings-models`, `settings-general`, `settings-browser`, `settings-screen`, `settings-voice`, `settings-local-files`, `settings-hotkey`, `settings-commands`).
- **Proof.** Exit code 0, stdout JSON `ok: true` with all eight `settings-*-<theme>.png` files in `shots`, empty `consoleErrors`/`pageErrors`. Repeat or use `--theme both` for the light set. `npm run smoke:desktop` reuses this preset at `--theme dark` after its helper handshake.

## Gotchas

- Document-level overflow checks alone are insufficient: `.settings-content` scrolls internally, so panel-internal overflow must be asserted separately (the harness does exactly this).
- The `settings` preset is also the visual half of `smoke:desktop`; a desktop-smoke run produces only the dark settings screenshots — don't report light-theme settings as verified from it alone.
- The nav icon badges carry category colors. Use the `--icon-slate` / `--icon-blue` tokens for the slate/blue badges; fixed light-theme hexes drop to roughly 2:1 contrast on the light badge background.
