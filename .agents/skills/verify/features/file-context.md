# File Context

Users can attach non-image local files or folders as read-only Context in the island, workbench task, and Home composers. The host validates each path, renders removable `只读` chips, rejects credential/`.env` paths and missing paths with reasons, caps a message at 20 items, and forwards the ids when a Home message dispatches or continues a Task.

## Sub-features

- `file-context-picker` shows `文件` and `文件夹` buttons in the island, task, and Home composers; the new-task draft does not have them.
- `file-context-chips` renders `只读` chips with `移除文件 <name>` and clears them after a successful send.
- `file-context-rejection` shows `role=alert` reasons for hard-blocked/missing paths and the `无法获取这些文件的本地路径，请改用「选择文件」` guidance for pathless synthetic drops.
- `file-context-send` passes `stagedFileContextIds` to `sendHomeMessage`/`sendTaskMessage`/`interveneTask`; a Home dispatch forwards the same ids to the new Task.
- `file-context-handoff` is not implemented: `在工作台展开` carries text + image ids only, so staged file/folder chips stay in the island (known product gap).

## How to get to it (user POV)

- Drag a non-image file or folder onto the island idle drop zone or drawer, the workbench task composer, or the Home composer; or use the `文件`/`文件夹` buttons to open the native picker.
- Hover a chip to read its label; use `移除文件 <name>` to discard it, and send to consume it.
- In the island, `在工作台展开` currently hands off text/images only.

## Driving it with smoke:ui

Preconditions:

- `npm run build` has succeeded and `dist/electron/main.mjs` exists.
- Preset is `workbench`, `settings`, or `all`; the harness opens the island drawer and Home composer.
- Run serially on macOS.

- **Entry points.** Run `npm run --silent smoke:ui -- --preset workbench --theme dark --size 960x640 --out work/verify-evidence/$RUN_ID`. In `island-image-context-<theme>.png`, the composer shows `文件` and `文件夹` buttons next to the image tooling. The Home block runs in the `settings` preset too; its screenshot shows the same buttons above `WALLA 消息`.
- **Proof.** Exit code 0, stdout JSON `ok:true`, empty `consoleErrors`/`pageErrors`, screenshots retained after teardown.
- **Not live-proven.** The harness cannot synthesize a path-backed `File` (`getPathForFile` resolves to `''`) and has no native-dialog mock, so it does not stage a chip, remove it, or send it. Chips/removal/rejection/20-item cap and `stagedFileContextIds` forwarding are covered by `test/ui/file-context.test.tsx`, `test/local-file-capability.test.ts`, and `test/stage-b-integration.test.ts`. Do not claim a live chip/drop from this smoke run.

## Gotchas

- A synthetic `DataTransfer`/clipboard `File` has no filesystem path; the composer shows `无法获取这些文件的本地路径，请改用「选择文件」。` This is the correct Stage B routing (`useImagePasteDrop` → `stageFileContextFiles`), not an image-only rejection.
- The 20-item limit is enforced per `stageFileContext` call and again on send; the renderer currently concatenates multiple staging calls, so a composer can accumulate >20 chips and only fail at send. Treat that as a product gap, not a verification failure.
- Island handoff drops file ids (see `file-context-handoff`); only image handoff is proven by `island-drawer.md`.
- The new-task draft composer has `ImageContextBar` only; file Context is on the existing-task, Home, and island composers.
