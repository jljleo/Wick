# New task (onboarding)

A first-run user lands in an empty workbench Home conversation, opens the new-task composer from the create entrance, and can type a draft — including a very long one — without the composer clipping or jumping.

## Sub-features

- `new-task-empty` shows the empty Home state (`Wick · 专属对话` heading and buddy illustration) with no horizontal overflow.
- `new-task-open` opens the composer with focus in the task-message field and no separate title field.
- `new-task-draft` enables the primary send action for text, images or a file, and disables it again when the draft is emptied.
- `new-task-longdraft` keeps a long CJK draft scrollable inside the composer instead of clipping it.
- `new-task-file-context` shows the read-only `文件`/`文件夹` picker and lets a file chip join the draft; a file-only draft can be sent.

## How to get to it (user POV)

- In the main workbench window, open the workbench view, then the permanent Home conversation (`Wick · 专属对话`); on a first run its stream is empty and the `Wick · 专属对话` heading shows with the buddy illustration (an unconfigured profile instead shows `尚未配置模型`).
- Choose the create-task entrance (`data-testid=create-task`) to open the composer.

## Driving it with smoke:ui

Preconditions:

- `npm run build` has succeeded and `dist/electron/main.mjs` exists.
- The `onboarding` preset's empty database is in effect (the harness deletes its seeded DB for this preset only).
- No other smoke run is active (serial macOS rule).

- **Empty state.** Run `npm run --silent smoke:ui -- --preset onboarding --theme dark --size 960x640 --out work/verify-evidence/$RUN_ID`. The `Wick · 专属对话` heading and the `walla-buddy-svg` illustration are visible, the document has no horizontal overflow, and `workbench-empty-dark.png` is captured.
- **Open composer.** The harness clicks `[data-testid=create-task]`; the `任务消息` textarea appears and is the focused element, and no `任务标题` field exists (`workbench-new-task-dark.png`).
- **Draft enables send.** Fill the composer with `整理当前页面的重点与行动项`; the `.workbench-primary` button becomes enabled (`workbench-new-task-active-dark.png`). Sending is not driven in this preset — enablement is the observable end state.
- **File Context entry.** The composer shows `文件`/`文件夹`; the harness stubs only `dialog.showOpenDialog` to return a real temp `file-context-demo.md`, clicks `文件`, asserts the chip label/`只读` and the remove button inside the viewport, then removes it. No new-task screenshot is taken after the mocked picker (Playwright main-window screenshot can hang); the DOM/viewport assertion is the live proof and RTL covers file-only send.
- **Long draft scrolls.** Replace the draft with `中文` repeated 78 times at a widened 1440×900 viewport, then restore 960x640; the textarea remeasures and scrolls internally (`scrollHeight <= clientHeight` or `overflowY: auto`) instead of clipping, with no document overflow.
- **Proof.** The run exits 0, stdout JSON reports `ok: true` with the three screenshots listed, `consoleErrors` and `pageErrors` are empty, and the PNG files still exist under `work/verify-evidence/$RUN_ID` after harness cleanup.

## Gotchas

- Only the `onboarding` preset deletes the seeded database; other presets start with seeded tasks, so an empty state must never be asserted there.
- Wait for the send button's enabled state (`waitForFunction` on `.workbench-primary`), never a fixed sleep.
- The composer label is `任务消息`; there is deliberately no `任务标题` input — asserting its presence invalidates the proof.
- The mocked native picker makes a main-window screenshot hang after the chip appears; use DOM/viewport assertions for this draft (the island file-context shot covers pixels).
