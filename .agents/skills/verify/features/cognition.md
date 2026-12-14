# WALLA in my eyes (cognition panel)

The workbench exposes a transparent cognition panel where the user reviews, edits, adds, and retracts the preferences WALLA carries into conversations, sees active attentions, and controls idle consolidation.

## Sub-features

- `cognition-open` opens the panel from the workbench sidebar without losing Home/Task drafts.
- `cognition-sources` separates 「你告诉我的」 from 「我推测的」 and exposes provenance under 「出处」.
- `cognition-attentions` lists active attentions with their linked task entry point and resolve/cancel actions.
- `cognition-dreamer` shows the last consolidation report and the enable/battery/threshold/daily-cap/model settings.
- `cognition-no-overflow` keeps the panel inside 960x640 with no horizontal document overflow in both themes.

## How to get to it (user POV)

- In the main workbench window, select the `WALLA 眼中的我` sidebar button.
- Use `已解决` / `取消关注` on an attention, `编辑` / `移除` on a preference, or the 「现在整理」 button in the idle-consolidation section.

## Driving it with smoke:ui

Preconditions:

- `npm run build` has succeeded and `dist/electron/main.mjs` exists.
- Preset is `cognition` or `all` (the seeded preference, inference, attention, and last-report fixtures exist only for these presets).

- **Open the panel.** Run `npm run --silent smoke:ui -- --preset cognition --theme dark --size 960x640 --out work/verify-evidence/$RUN_ID`. The harness clicks `[data-testid=nav-workbench]` then the `WALLA 眼中的我` button.
- **Sources and controls render.** `你告诉我的`, `我推测的`, and `现在整理` become visible; `cognition-<theme>.png` captures the panel.
- **Inferred view is reachable.** The harness selects the `我推测的` source tab, waits for the active tab state and the `清空推测` button, and captures `cognition-inferred-<theme>.png`; 52 explicit cards must not hide that entry point.
- **Controls are operable.** From the inferred view it opens the edit form, opens the remove confirmation (asserting the L1 wording), and opens `清空推测`, cancelling each without mutating the seeded rows.
- **Dreamer settings render.** The harness scrolls `.cognition-panel` to the bottom and captures `cognition-dreamer-<theme>.png` with the switches, threshold/daily-cap/model selects, and `现在整理`.
- **No clipping.** `document.documentElement.scrollWidth <= clientWidth + 1` at 960x640 for both the top and bottom of the panel.
- **Both themes.** Run with `--theme light` (or `--theme both`) so `cognition-light.png` exists alongside `cognition-dark.png`.
- **Proof.** Exit code 0, stdout JSON `ok: true` with `cognition-<theme>.png` in `shots`, empty `consoleErrors`/`pageErrors`, screenshots retained after cleanup.

## Gotchas

- This journey proves rendering and section separation from seeded cognition rows. It does **not** prove the live conversation tool writing a preference, the Dreamer's model call, or version-conflict recovery — those live in `test/cognition-integration.test.ts`, `test/cognition-module.test.ts`, and `test/ui/cognition-panel.test.tsx`.
- Do not click 「现在整理」 in the smoke run: the disposable profile has no usable provider credentials and the seeded delta would attempt a real control-plane model call.
- Panel settings persist to `data/cognition-settings.json` in the disposable profile; never point this at the real profile.
