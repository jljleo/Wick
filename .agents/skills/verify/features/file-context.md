# File Context

The island, Home and task composers show read-only files and folders alongside images in one row above the text. The document icon uses the file type. Rendering it requires no access to the contents.

## Sub-features

- `file-context-picker` uses one `添加文件` button in Home and existing task composers. Folders can still be dropped.
- `file-context-chips` shows removable file tiles. Each top-right `移除文件 <name>` button removes just that attachment and returns focus to the text.
- `file-context-rejection` shows `role=alert` reasons for hard-blocked/missing paths and the `无法获取这些文件的本地路径，请改用「选择文件」` guidance for pathless synthetic drops.
- `file-context-send` passes `stagedFileContextIds` to `sendHomeMessage`/`sendTaskMessage`/`interveneTask`; a Home dispatch forwards the same ids to the new Task.
- `file-context-handoff` carries `stagedFileContextIds` in `CompanionHandoff` and clears the island tiles only after the destination acknowledges receipt.
- `file-context-limit` enforces 20 items cumulatively per composer (not just per staging call); a picker result that would overflow is discarded with an explicit error.

## How to get to it (user POV)

- Click + or drag a local file or folder onto the island or workbench composer. Direct Codex follow-ups accept only text.
- Hover a file or focus its remove button to check the full name and `只读` status.
- In the island, `在工作台展开` transfers the draft and its attachments to the selected target.

## Driving it with smoke:ui

Preconditions:

- `npm run build` has succeeded and `dist/electron/main.mjs` exists.
- Use `workbench` or `all` for the island drawer and Home. Use `onboarding` for the first conversation.
- Run serially on macOS.

- **Mixed selection.** Run `npm run --silent smoke:ui -- --preset workbench --theme dark --size 960x640 --out work/verify-evidence/$RUN_ID`. Repeat with `light` in a new directory. Choose a PNG and `file-context-demo.md` in each composer. Verify both squares share one row above the text. Remove the image and check the file stays in the composer.
- **Removal.** Check the top-right button is reachable. Click it in Home and the island, then use Enter in the task. Focus returns to the same input and the draft text stays intact.
- **Keyboard.** Tab forward and backward through an overflowing row. Each focused remove button must be fully in view. Hold Enter to remove an item. Repeated keydowns after focus returns to the text must leave the draft unsent until a fresh Enter press.
- **Horizontal scrolling.** With ten pictures in the island, add a file. Focus its remove button, then scroll the file just outside the row. The name disappears even when the file is still inside the island window. Scroll back to see the name again without refocusing.
- **First conversation.** Under `onboarding`, attach a file to an empty Wick message. Verify that sending becomes available and removing the file restores voice input.
- **Handoff.** Transfer six images and one file. Check `island-handoff-<theme>.png` and confirm the island clears its attachments after acknowledgement.
- **Proof.** Exit code 0, stdout JSON `ok:true`, empty `consoleErrors`/`pageErrors`, screenshots retained after teardown.
- **Not live-proven.** Send/`stagedFileContextIds` forwarding, rejected-path alerts, the cumulative 20-item boundary, and drag/drop with a path-backed `File` are covered by `test/ui/file-context.test.tsx`, `test/local-file-capability.test.ts`, and `test/stage-b-integration.test.ts`. Do not claim a live send or drag from this smoke run.

## Gotchas

- A synthetic `DataTransfer`/clipboard `File` has no filesystem path; the composer shows `无法获取这些文件的本地路径，请改用「选择文件」。` This is the correct Stage B routing (`useImagePasteDrop` → `stageFileContextFiles`), not an image-only rejection.
- The harness stubs the OS dialog boundary (`dialog.showOpenDialog`) and passes a real temp path; the host still validates/stages it through `LocalFileCapability.pick`. Do not mistake the stub for a fake staging path.
- Playwright's `main.screenshot` can hang after a mocked native picker. Use viewport assertions for Home and inspect `island-file-context-<theme>.png` for the file-only layout.
