# First Wick conversation

Open an empty workbench and ask Wick directly. Wick can dispatch a task from this conversation.

## Sub-features

- `home-empty` shows the Wick mark, the Home heading and a single composer.
- `home-draft` keeps the text and focus in Home across ⌘N and Ctrl+N.
- `home-file-only` enables send with just a read-only attachment.
- `home-long-draft` keeps long Chinese text accessible when the window narrows.

## How to get to it (user POV)

Open the workbench from the island. Choose `Wick · 专属对话` and type in `Wick 消息`. Use + to attach a file.

## Driving it with smoke:ui

Preconditions:

- Run `npm run build`. Run one Electron journey at a time on macOS.
- Run `npm run --silent smoke:ui -- --preset onboarding --theme dark --size 960x640 --out work/verify-evidence/$RUN_ID`. Repeat with `light` and a fresh output directory.

- **Empty state.** Check the mark and heading in `workbench-empty-<theme>.png`. Search sits below the Home button. There is no manual task button.
- **Focus.** Check `workbench-home-input-<theme>.png`. Focus the empty input and type a draft. Press ⌘N and Ctrl+N. The draft retains focus, text and its destination in `workbench-home-draft-<theme>.png`.
- **File.** Clear the text and choose `添加文件`. The file tile appears above the text and enables send. Use the top-right remove button to restore voice input and text focus.
- **Resize.** Type 156 Chinese characters at 1440×900 and return to 960×640. The entire text must remain readable by scrolling the input if needed.
- **Proof.** Expect exit code 0, `ok: true`, three screenshots and no page or console errors.

## Gotchas

Only the onboarding preset starts with an empty test database. The native picker returns a real temporary file through a stub. The harness checks send availability without sending a message to a model.
