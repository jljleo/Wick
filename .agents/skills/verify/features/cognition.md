# Wick in my eyes (cognition panel)

The workbench exposes a transparent cognition panel where the user reviews, edits, adds, and retracts the preferences Wick carries into conversations, sees active attentions, and controls idle consolidation.

## Sub-features

- `cognition-open` opens the panel from the workbench sidebar without losing Home/Task drafts.
- `cognition-sources` separates 「你告诉我的」 from 「我推测的」 and exposes provenance under 「出处」.
- `cognition-attentions` lists active attentions with their linked task entry point and resolve/cancel actions.
- `cognition-dreamer` shows the last consolidation report and the enable/battery/threshold/daily-cap/model settings.
- `cognition-proactivity` shows commitments (window, status/result, cancel), active mute rules (remaining/永久, revoke, manual create), the enabled switch, task and commitment switches, an optional read-only MCP switch, the daily gate budget, and the saved read-only MCP signal sources with their paused/「待重新信任」state.
- `cognition-no-overflow` keeps the panel inside 960x640 with no horizontal document overflow in both themes, including the proactivity section.

## How to get to it (user POV)

- In the main workbench window, select the `Wick 眼中的我` sidebar button.
- Use `已解决` / `取消关注` on an attention, `编辑` / `移除` on a preference, or the 「现在整理」 button in the idle-consolidation section.
- In the「守约与主动提醒」section: use `取消` on a pending commitment, `撤销` on a mute rule, `新增静音`, the source switches, the daily budget select, and `新增信号源` / `编辑` / `移除` for read-only MCP bindings.

## Driving it with smoke:ui

Preconditions:

- `npm run build` has succeeded and `dist/electron/main.mjs` exists.
- Preset is `cognition` or `all` (the seeded preference, inference, attention, and last-report fixtures exist only for these presets).

- **Open the panel.** Run `npm run --silent smoke:ui -- --preset cognition --theme dark --size 960x640 --out work/verify-evidence/$RUN_ID`. The harness clicks `[data-testid=nav-workbench]` then the `Wick 眼中的我` button.
- **Sources and controls render.** `你告诉我的`, `我推测的`, and `现在整理` become visible; `cognition-<theme>.png` captures the panel.
- **Inferred view is reachable.** The harness selects the `我推测的` source tab, waits for the active tab state and the `清空推测` button, and captures `cognition-inferred-<theme>.png`; 52 seeded preference cards (mixed explicit/inferred) must not hide that entry point.
- **Controls are operable.** From the inferred view it opens the edit form, opens the remove confirmation (asserting the L1 wording), and opens `清空推测`, cancelling each during the theme loop. Afterwards edit an inference, check it becomes explicit, retract it, then clear inferences and capture `cognition-cleared-<last-theme>.png`.
- **Dreamer settings render.** The harness scrolls to the idle section, checks that it fits within the panel and captures `cognition-dreamer-<theme>.png` with the switches, threshold/daily-cap/model selects, and `现在整理`.
- **Proactivity section renders.** Below idle consolidation, `[data-testid=proactivity-section]`, `commitment-list`, `mute-rule-list` and `mcp-source-list` are present. The seeded pending commitment `复查登录材料`, the 24h mute `审阅提醒（24 小时）`, the permanent mute `登录材料（永久）`, and the paused binding `今日待办` with `待重新信任` are visible. `proactivity-<theme>.png` captures the section.
- **No clipping.** `document.documentElement.scrollWidth <= clientWidth + 1` at 960x640 for the top, bottom, and proactivity section; `.cognition-panel` itself must not overflow horizontally.
- **Both themes.** Run with `--theme light` (or `--theme both`) so `cognition-light.png` exists alongside `cognition-dark.png`.
- **Proof.** Exit code 0, stdout JSON `ok: true` with `cognition-<theme>.png` in `shots`, empty `consoleErrors`/`pageErrors`, screenshots retained after cleanup.

## Gotchas

- This journey proves rendering and section separation from seeded cognition rows. It does **not** prove the live conversation tool writing a preference, the Dreamer's model call, or version-conflict recovery — those live in `test/cognition-integration.test.ts`, `test/cognition-module.test.ts`, and `test/ui/cognition-panel.test.tsx`.
- Do not click 「现在整理」 in the smoke run: the disposable profile has no usable provider credentials and the seeded delta would attempt a real control-plane model call.
- Panel settings persist to `data/cognition-settings.json` in the disposable profile; never point this at the real profile.
- The proactivity section is seeded by `scripts/ui-smoke.mjs` after the initial idle check (commitments/mutes) and from `data/proactivity-settings.json` (legacy profile with polling off and one paused binding). It proves rendering and list handles, not a live model gate call or a real MCP poll — those live in `test/stage-c-integration.test.ts` and `test/proactivity-*.test.ts`.
- `新增信号源` is disabled when no MCP Server is both enabled and trusted; the smoke profile only has an unverified fixture server, so the saved paused binding is the expected proof.
- `proactivity-sources-<theme>.png` shows task and commitment reminders on and external polling off. The harness checks that the tier selector and Dreamer reminder switch are absent. MCP controls are hidden without a trusted enabled server, a binding, an active polling switch or a load error.
