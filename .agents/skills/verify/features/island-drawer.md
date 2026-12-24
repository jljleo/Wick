# Companion island drawer

The companion island (灵动岛) expands into chat or a single task with two neighboring cards. Window screenshots show the contents. Use a physical display check for placement.

## Physical display check

- On a Mac with a notch, compare the display top (`bounds.y`), work area top (`workArea.y`) and actual panel top in the same coordinates. Use a case where the first two differ. Check the [intended placement](../../../../DESIGN.md#灵动岛如何展开) at rest, while listening and with the drawer open. Watch the transition on the device and confirm the menu items on both sides still respond to clicks.
- Move to a display without a notch and back. Check the pill below the menu bar, full-screen Spaces and click-through on transparent margins. Report which displays and states you actually tested. Mark unavailable hardware as unverified.

## Sub-features

- `island-idle` shows the idle island surface, visible alongside the focused main window.
- `island-compose` opens with a centered Wick mark. Previous messages stay hidden until the user opens 最近对话. Keep the microphone and workbench handoff on either side of the composer. Send stays disabled until there is content.
- `island-drawer-tasks` shows one selected task and its own follow-up composer. Neighbor cards show only the task identity and state.
- Neither the chat destination picker nor the task switcher offers `新建独立任务`. Send new requests to Wick in chat.
- In a full report or workbench task, Tab fills the first visible follow-up suggestion. An empty workbench task input showing `给「…」发消息…` can instead fill the task title. Check focus, editing and normal Tab navigation after accepting. No message should be sent.
- `island-drawer-dismiss` keeps a plain chat draft open on blur. A single `Escape` closes the drawer and reopening restores the draft.
- `island-model-picker` opens the model picker anchored inside the viewport and closes with Escape.
- `island-browser-target` selects the disposable `Chrome · Smoke 示例页` through `选择浏览器标签页` and captures the selected target in the chat composer.
- `island-chat-attachment` shows a thumbnail above the text. Escape closes the preview and keeps the draft open. Removing the image preserves the text and returns focus to the same input.
- `island-image-context`, `workbench-image-context` and `workbench-task-image` check six, eight and one thumbnail respectively. Each square has its own top-right remove button and a separate preview target. The image count and filenames remain available to assistive technology.
- `island-image-overflow` checks that ten thumbnails fit in one scrolling row, the newest remove button is visible and the count disappears when six images remain.
- With an image in the draft, the microphone fills in text for review even with voice auto-send enabled. Run `npm run smoke:voice` for S7b (draft only) and S8 (speech without an attachment).
- `island-file-context` places read-only file and folder tiles in the same scrolling row as images above the text. See [File Context](file-context.md).
- `island-auth-card` shows the compact `未配置可用模型` island card for a failed voice draft, preserving the speech text into the drawer draft without opening the workbench or drawer or overriding higher-priority surfaces.
- `island-grouped-queue` opens pending approvals, deliveries and offers from the pending count. Escape returns to the selected card.

## How to get to it (user POV)

- The island is the companion window (`window=companion`); click it to expand the drawer.
- Use `任务 <n>` to enter tasks. Click a side card or scroll over it. Use the task title to search, then choose a result or press Enter. Click Wick to return to chat.
- Press `Escape` to collapse the drawer. Click the island again to reopen with the typed draft intact. Moving focus away collapses an empty chat.
- In chat use `添加文件` (+) to pick a file. The model and browser controls are under Wick → `对话选项`.
- Drop non-image files or folders onto the island (idle drop zone or drawer) to stage them as Context.
- Choose `在工作台展开` to hand the draft over to the main workbench window.
- When a voice draft fails because no model is configured, the island shows the `未配置可用模型` auth card with `去认证模型` and a close `×`; `去认证模型` opens Settings → `模型与用量`, while close or `Escape` collapses the card and keeps the speech text for the chat draft.

## Driving it with smoke:ui

Preconditions:

- `npm run build` has succeeded and `dist/electron/main.mjs` exists.
- Preset is `workbench` or `all`; the harness's deterministic voice/desktop mocks are active (set by the harness itself).

- **Idle coexistence.** Run `npm run --silent smoke:ui -- --preset workbench --theme dark --size 960x640 --out work/verify-evidence/$RUN_ID`. Both windows load, the companion reports surface `idle`, the island `isVisible()` is true while the main window is focused, and the pair `island-main-coexistence-dark.png` (island pill) plus `island-main-coexistence-main-dark.png` (same moment, main window) is captured.
- **Open chat drawer.** Compare `island-compose`, `island-conversation` and `island-chat-attachment`. The space between header and composer grows for messages. Check the latest question and start of the answer. An attachment-only turn shows counts without paths. After a short follow-up, scroll up to the previous long answer and read for 13 seconds. The composer stays visible. Return to the bottom to restart the 12-second timer. Reopen to check privacy. The separate `island-drawer-chat` shot includes the disposable `Chrome · Smoke 示例页` target.
- **Escape collapse preserves draft.** The harness types `保留草稿` into `[data-testid=companion-command-input]`, moves the pointer out, blurs the input, checks the plain chat drawer stays open with its text, then presses `Escape`, asserts `drawerOpen === false` within 5s, reopens via `open_drawer`, asserts the input still has value `保留草稿`, then clears it (`fill('')`) so later steps are unaffected. The real Electron E2E `test/companion-window.test.ts` proves single-`Escape` collapse and draft preservation (and that composing Escape does not collapse); `test/window-topology.test.ts` covers plain chat, task-targeted chat, dictation, and main-window focus separately.
- **Task cards.** Open `任务 7`. Check one `island-current-task`, two visible `island-side-task` buttons outside the black shell and transparent gaps. Type a draft, switch by click and return by wheel. Check draft isolation, search across all seven tasks, keyboard selection, detail and return to chat.
- **Model picker.** Click `选择模型`; the first `option` appears, the popover stays inside the viewport anchored near its trigger (`island-model-picker-dark.png`), and pressing Escape hides it and restores the composer. The harness asserts attachment + `isVisible()` rather than `waitFor(visible)` because Playwright's visibility predicate is unreliable for this textarea after the popover closes.
- **Mixed selection.** Click `添加文件` to pick a temporary PNG and Markdown file. Removing the image restores text focus and leaves the file tile above the text in `island-file-context-<theme>.png`.
- **Image + file handoff.** Paste six images, add `file-context-demo.md` and choose `在工作台展开`. Check that the main window receives exactly those attachments and the island clears them after acknowledgement (`island-handoff-<theme>.png`).
- **Unconfigured-model voice auth card (not driven by smoke:ui).** `smoke:ui` has a configured model and mock voice, so this state is proven by `npm run test:ui -- test/ui/companion.test.tsx`: an unconfigured-model voice `send_failed` draft shows the compact `未配置可用模型` alert with `去认证模型` / `关闭认证提示`, does not mount the composer or auto-open the workbench, preserves the speech text into the draft after dismiss or when the model becomes available, and yields to desktop control / permission setup and other higher-priority surfaces.
- **Proof.** Exit code 0, stdout JSON `ok: true` listing the island screenshots, empty `consoleErrors`/`pageErrors`, artifacts retained after cleanup. Repeat with `--theme light` for the light set.

## Gotchas

- Measure island geometry only after expand animations finish — the harness waits for all document animations to stop (`saveIslandShot`); mid-animation rects are scaled/translated and false-fail clipping asserts.
- Image paste is driven as a clipboard `paste` event, not a file picker; the empty-MIME image must still preview (extension/MIME hardening is part of the behavior, not a fixture bug).
- IPC arranges the initial drawer. Assert the resulting selection, hit regions and draft contents after actual user input. A DOM hit test alone cannot prove macOS passes the click to another application.
- Only `hover_peek` collapses on pointer-leave; an expanded drawer closes via Escape/focus-loss — a pointer-leave collapse assertion would be a wrong expectation. Tier-1 offer auto-collapse is a 12s hover-paused timer calling `collapseCompanionOffer`, never a pointer-leave handler.
- On blur, plain chat stays open with unsent edits or attachments. Empty chat, unedited voice review, and chat opened with an explicit task ID can collapse. Allow 120ms for internal refocus. A single `Escape` or main-window focus still collapses the drawer and reopening restores the draft.
- The compact `未配置可用模型` auth card renders only on idle / hover_peek / live_tasks (as the compact voice-auth island shell) and must not override desktop_control, permission_setup, voice_listening, approval/delivery/offer, or the open drawer. Closing it or the model becoming available consumes the speech draft into the chat draft; it does not send a message or open the workbench by itself.
- The `+N` badge opens the grouped queue only when the host has pending items. Clear seeded offers before checking task counts.
- If the target draft already has attachments, the replace/keep confirmation applies to both images and files.
- The picker proof stubs only the OS dialog. It does not cover a live drag from Finder.
- Playwright `waitFor({state:'visible'})` can time out for `[data-testid=companion-command-input]` while `isVisible()` and `checkVisibility()` are true; the harness waits for attachment and asserts visibility directly.

See [Codex](codex.md) for external receipts, retry confirmation and shared unread briefs in a separate profile.
