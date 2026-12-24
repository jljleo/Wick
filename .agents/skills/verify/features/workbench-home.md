# Workbench Home

The workbench opens on the permanent Home conversation (`Wick · 专属对话`), where tasks dispatched from Home appear as reference cards that stay fully inside the viewport at 960x640.

## Sub-features

- `home-open` opens the permanent Home conversation from the workbench navigation.
- `home-brief` opens a pending decision from 工作简报 in the correct task.
- `home-dispatch-cards` renders continued and newly spawned dispatch reference cards with their `改为新任务` action.
- `home-file-context` opens a file picker with + and shows removable read-only file tiles alongside images. Sending the IDs is covered in RTL.
- `home-browser-target` keeps the browser picker hidden until a browser target is attached.
- `home-no-clipping` keeps every dispatch card fully on screen with no horizontal document overflow.

## How to get to it (user POV)

- In the main workbench window, choose the workbench navigation (`data-testid=nav-workbench`).
- Choose the `Wick · 专属对话` button to open the permanent Home conversation.

## Driving it with smoke:ui

Preconditions:

- `npm run build` has succeeded and `dist/electron/main.mjs` exists.
- Use a normal seeded preset (`workbench`, `settings`, `cognition`, or `all`); the seeded dispatch fixtures exist outside `onboarding`, and `settings`/`cognition` also run this Home block before their own journey.

- **Open Home.** Run `npm run --silent smoke:ui -- --preset workbench --theme dark --size 960x640 --out work/verify-evidence/$RUN_ID`. The harness clicks `[data-testid=nav-workbench]` then the `Wick · 专属对话` button.
- **Dispatch cards render.** Both seeded dispatch cards (`[data-dispatch-id]` for the continued and spawned dispatches) become visible, and the `改为新任务` button appears on the continued card.
- **Work brief (workbench/all only).** In `工作简报`, check that the `工作台方案确认` row shows `整理并输出报告` (`workbench-brief-<theme>.png`). Open the row and check that `批准执行` appears in the target task. The fixture verifies navigation, not an external Agent result.
- **Browser context.** The fixture pairs over loopback. Home keeps the picker hidden when no target is selected. Use the island journey to select a tab.
- **No clipping.** Every `[data-dispatch-id]` card's bounding rect lies within the viewport and `scrollWidth <= clientWidth + 1`; `workbench-home-refs-dark.png` captures the state. Run the same preset with `--theme light` (or `--theme both`) for the light proof.
- **File picker.** Check that the Markdown file sits beside the image. Remove both independently and check focus returns to the text. See [File Context](file-context.md) for the fixture and viewport checks.
- **Proof.** Exit code 0, stdout JSON `ok: true` with `workbench-home-refs-<theme>.png` in `shots`, empty `consoleErrors`/`pageErrors`, screenshots retained after cleanup.

## Gotchas

- The dispatch cards are seeded by the harness store fixtures; this journey proves Home rendering of those cards, **not** creating a dispatch through chat — never report dispatch creation as verified by this file. The browser-target step proves selecting the live fixture tab, not browser control or a real model Run.
- This section is skipped in `onboarding` and `codex` by design; a missing home screenshot under `onboarding` is expected, not a failure.
- Card measurements are taken after the theme switch settles (250ms in the harness); measuring mid-transition can false-fail the clipping assert.
- This smoke run covers selection and removal. See the integration tests for attachment forwarding.
- Home also renders `InterventionPanel` and `ArtifactGallery`; file-only Runs now mount the inline gallery too (no screenshots required). See [task-artifacts](task-artifacts.md).

See [Codex](codex.md) for external receipts, retry confirmation and shared unread briefs in a separate profile.
