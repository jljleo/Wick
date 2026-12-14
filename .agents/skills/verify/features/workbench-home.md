# Workbench Home

The workbench opens on the permanent Home conversation (`WALLA · 专属对话`), where tasks dispatched from Home appear as reference cards that stay fully inside the viewport at 960x640.

## Sub-features

- `home-open` opens the permanent Home conversation from the workbench navigation.
- `home-dispatch-cards` renders continued and newly spawned dispatch reference cards with their `改为新任务` action.
- `home-file-context` shows the read-only `文件`/`文件夹` picker and removable Context chips above the Home composer; sending forwards `stagedFileContextIds` (live chip/send is RTL-covered, not smoke-driven).
- `home-no-clipping` keeps every dispatch card fully on screen with no horizontal document overflow.

## How to get to it (user POV)

- In the main workbench window, choose the workbench navigation (`data-testid=nav-workbench`).
- Choose the `WALLA · 专属对话` button to open the permanent Home conversation.

## Driving it with smoke:ui

Preconditions:

- `npm run build` has succeeded and `dist/electron/main.mjs` exists.
- Preset is `workbench`, `settings`, or `all` (the seeded dispatch fixtures exist outside `onboarding`; the `settings` preset also runs this Home block before walking settings).

- **Open Home.** Run `npm run smoke:ui -- --preset workbench --theme dark --size 960x640 --out work/verify-evidence/$RUN_ID`. The harness clicks `[data-testid=nav-workbench]` then the `WALLA · 专属对话` button.
- **Dispatch cards render.** Both seeded dispatch cards (`[data-dispatch-id]` for the continued and spawned dispatches) become visible, and the `改为新任务` button appears on the continued card.
- **No clipping.** Every `[data-dispatch-id]` card's bounding rect lies within the viewport and `scrollWidth <= clientWidth + 1`; `workbench-home-refs-dark.png` captures the state. Run the same preset with `--theme light` (or `--theme both`) for the light proof.
- **File Context entry.** The Home composer renders `文件`/`文件夹` in the same row as the image tooling; the harness does not synthesize a path-backed file or open the native picker, so chip/remove/send is not live-proven here. `test/ui/file-context.test.tsx` covers the chip and send path, and the File Context feature file records the handoff limitation.
- **Proof.** Exit code 0, stdout JSON `ok: true` with `workbench-home-refs-<theme>.png` in `shots`, empty `consoleErrors`/`pageErrors`, screenshots retained after cleanup.

## Gotchas

- The dispatch cards are seeded by the harness store fixtures; this journey proves Home rendering of those cards, **not** creating a dispatch through chat — never report dispatch creation as verified by this file.
- This section is skipped inside the `onboarding` preset by design; a missing home screenshot under `onboarding` is expected, not a failure.
- Card measurements are taken after the theme switch settles (250ms in the harness); measuring mid-transition can false-fail the clipping assert.
- Do not claim Home file-Context send from the smoke run: synthetic `File` objects have no filesystem path, so only the picker entry is visible; use the RTL test for chips/send.
- Home also renders `InterventionPanel` and `ArtifactGallery`; File-only artifacts may appear only in Quick Look because the inline gallery is screenshot-gated. See [task-artifacts](task-artifacts.md).
