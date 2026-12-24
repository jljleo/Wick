# Desktop materials

Read and compare an answer, a task screenshot or a Codex brief on the current desktop. Only Wick answers support body edits. A quote goes to an unsent Home draft.

## Sub-features

- M01 — Open, move, pin, arrange, focus, close and return to a source.
- M02 — Edit an answer, save a copy, add notes and recover a version.
- M03 — Quote a selection and switch between task drafts without moving their attachments.
- M04 — Keep a result, reopen it, check revocation and recover after a restart.

## How to get to it (user POV)

- In the island or workbench, choose 放到桌面 on an answer or task screenshot. Use the same action on a completed Codex brief.
- In the island, open 资料 and search for a kept or open item. Open a result. Use the source name to return.
- From a focused document, select text or a region of a screenshot. Use the footer actions. Use 更多操作 for 并排展示, 专注阅读, 历史版本 or 另存为… when available.

## Driving it with smoke:ui

Preconditions: Complete the [baseline](README.md#baseline-preconditions). Use a fresh output path for each command. Run these serially.

- M01–M04. Run `npm run --silent smoke:ui -- --preset materials --theme both --size 960x640 --out work/verify-evidence/<run-id>/materials`. Check the two non-overlapping native windows, placement after Escape, the narrow editor, read-only 原文, image note, unsent 引用, separate attachment drafts and a removed target. A background window cannot return to a source. A save conflict must block dismissal. Confirm that the relaunched draft has the new text and retains the original.
- M01. Run `npm run --silent smoke:ui -- --preset codex --theme both --size 960x640 --out work/verify-evidence/<run-id>/codex`. Open 将简报放到桌面. The report is read-only, opens without activating the window and separates self-report, evidence and gaps. Closing it leaves the island delivery available.
- With an authorised test model, select a sentence in a Wick answer. Check 改短, 撤销 and 换种写法. Read the preview before choosing 采纳. Confirm unchanged text outside the selection. Record this separately from the fixture runs.

## Gotchas

The save dialog uses a temporary fixture destination. Neither the native picker nor real inference is proved by this preset. Use a separate test profile for either. Never grant new OS permissions to make a smoke pass. Inspect the paired full-resolution screenshots and the unpaired restart result.
