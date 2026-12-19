# Companion island drawer

The companion island (灵动岛) idles at the notch, expands into a drawer with chat and task tabs, hosts the model picker plus image and read-only file/folder Context attachments, and hands its draft context — images included — over to the workbench without mixing in stale context.

## Sub-features

- `island-idle` shows the idle island surface, visible alongside the focused main window.
- `island-drawer-chat` opens the chat tab with the command composer fully in viewport.
- `island-drawer-tasks` switches to the task tab, hiding the composer and listing task cards.
- `island-model-picker` opens the model picker anchored inside the viewport and closes with Escape.
- `island-browser-target` selects the disposable `Chrome · Smoke 示例页` through `选择浏览器标签页` and captures the selected target in the chat composer.
- `island-image-handoff` accepts pasted images in the island and moves exactly those chips to the workbench on expand.
- `island-file-context` shows `文件`/`文件夹` picker buttons in the chat composer, renders staged read-only file/folder chips (`只读`, `移除文件 <name>`), and hands them to the workbench with the images.
- `island-grouped-queue` pins the Stage C 待看队列 above the task list in the `任务` tab, with independent 审批 / 交付 / 请缨 groups and no third tab.

## How to get to it (user POV)

- The island is the companion window (`window=companion`); click it to expand the drawer.
- In the drawer, use the `灵动岛视图` tab group: `对话` for chat, `任务 <n>` for the task list.
- The chat composer is labeled `告诉 Wick 你想做什么`; its model trigger is `选择模型`; `文件`/`文件夹` open the native picker and staged items render as read-only chips.
- Drop non-image files or folders onto the island (idle drop zone or drawer) to stage them as Context.
- Choose `在工作台展开` to hand the draft over to the main workbench window.

## Driving it with smoke:ui

Preconditions:

- `npm run build` has succeeded and `dist/electron/main.mjs` exists.
- Preset is `workbench` or `all`; the harness's deterministic voice/desktop mocks are active (set by the harness itself).

- **Idle coexistence.** Run `npm run --silent smoke:ui -- --preset workbench --theme dark --size 960x640 --out work/verify-evidence/$RUN_ID`. Both windows load, the companion reports surface `idle`, the island `isVisible()` is true while the main window is focused, and the pair `island-main-coexistence-dark.png` (island pill) plus `island-main-coexistence-main-dark.png` (same moment, main window) is captured.
- **Open chat drawer.** The harness opens the drawer (`chat` tab, focused); `[data-testid=companion-command-input]` is visible and fully inside the viewport (width ≥ 260, height ≥ 28), captured as `island-drawer-chat-dark.png` after selecting the disposable `Chrome · Smoke 示例页` in `选择浏览器标签页`.
- **Task tab.** Click the `任务 <n>` tab in the `灵动岛视图` group: its `aria-pressed` becomes `true`, the `对话` tab's becomes `false`, `.island-task-list[aria-label="工作任务"]` shows task cards, and the composer disappears (`island-drawer-tasks-dark.png`). Click `对话` to return.
- **Model picker.** Click `选择模型`; the first `option` appears, the popover stays inside the viewport anchored near its trigger (`island-model-picker-dark.png`), and pressing Escape hides it and restores the composer. The harness asserts attachment + `isVisible()` rather than `waitFor(visible)` because Playwright's visibility predicate is unreliable for this textarea after the popover closes.
- **File Context picker + chip.** After reopening the chat tab, the composer shows enabled `文件`/`文件夹` buttons. The harness stubs only `dialog.showOpenDialog` to return a real temp `file-context-demo.md`, clicks `文件`, and asserts the chip label, `只读`, and `移除文件 file-context-demo.md`, then removes it; `island-file-context-<theme>.png` captures the chip. Drag/drop with a path-backed `File` is not driven.
- **Image + file handoff.** Paste six images into the island composer (harness synthesizes a `ClipboardEvent` `paste` with `DataTransfer` files) and stage a real `file-context-demo.md` chip; the last image's `预览图片 <name>` and the file chip appear (`island-image-context-dark.png`, `island-file-context-dark.png`). Choose `在工作台展开`: the island receives a successful handoff acknowledgement, the same six images and the file chip appear in the main window, the island chip count drops to 0, and no stale workbench image appears (`island-handoff-dark.png`). The harness clears the permanent-chat draft after the image and rejected-path checks so a shared `--theme both` instance cannot stop at the replace-draft confirmation.
- **Proof.** Exit code 0, stdout JSON `ok: true` listing the island screenshots, empty `consoleErrors`/`pageErrors`, artifacts retained after cleanup. Repeat with `--theme light` for the light set.

## Gotchas

- Measure island geometry only after expand animations finish — the harness waits for all document animations to stop (`saveIslandShot`); mid-animation rects are scaled/translated and false-fail clipping asserts.
- Image paste is driven as a clipboard `paste` event, not a file picker; the empty-MIME image must still preview (extension/MIME hardening is part of the behavior, not a fixture bug).
- Opening the drawer and switching surfaces are arranged in the harness via `setCompanionSurface` IPC; the proof remains the rendered tabs, composer visibility, and screenshots — don't report the IPC call as the user action. Browser pairing is also fixture arrangement; the user-facing proof is the rendered label selected in each composer, not a live browser Run.
- Only `hover_peek` collapses on pointer-leave; an expanded drawer closes via Escape/focus-loss — a pointer-leave collapse assertion would be a wrong expectation. Tier-1 offer auto-collapse is a 12s hover-paused timer calling `collapseCompanionOffer`, never a pointer-leave handler.
- The Stage C grouped queue appears only when the host projection has pending items; its `+N` badge on the island opens the `任务` tab directly. Seeded offers must be cleaned up after the queue screenshot or later task-list counts change.
- `在工作台展开` now sends `stagedFileContextIds` too; the main window adopts them via `adoptFileContext` and the island clears the chips only after the ACK. If the target draft already has file chips, the existing replace/keep confirmation applies to both images and files.
- The picker proof stubs only the OS dialog; synthetic `DataTransfer` files still resolve to `''` through `getPathForFile`, so do not claim a live drag/drop from the chip journey.
- Playwright `waitFor({state:'visible'})` can time out for `[data-testid=companion-command-input]` while `isVisible()` and `checkVisibility()` are true; the harness waits for attachment and asserts visibility directly.

See [Codex](codex.md) for external receipts, retry confirmation and shared unread briefs in a separate profile.
