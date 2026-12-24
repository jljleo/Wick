# Task artifacts

After a Run, the task page and Quick Look render a `任务产物` section: screenshot thumbnails, managed artifact files, and modified Folder-Grant files, each with the actions the host allows (preview/reveal/restore). The gallery is the user's place to inspect and recover tangible output.

## Sub-features

- `artifact-screenshots` renders the `任务截图` grid and opens the nested `截图预览` dialog with previous/next/close controls.
- `artifact-files` lists `本地文件` rows (managed artifacts, modified grant files, and truncated command logs) with `在访达中显示` and `快速预览` actions.
- `artifact-restore` shows `恢复 <name> 的改前版本` only for rows carrying a `backupId`, and reports success/error feedback after restore.
- `artifact-layering` keeps the screenshot dialog above Quick Look and the workbench overlay.

## How to get to it (user POV)

- Workbench: open a task and expand the screenshot or file count for the relevant reply. Plain replies have no disclosure. Quick Look also lists the task’s artifacts.
- Island: `预览` opens Quick Look with the same gallery; file-only runs show `本地文件` inline as well as in Quick Look.

## Driving it with smoke:ui

Preconditions:

- `npm run build` has succeeded and `dist/electron/main.mjs` exists.
- Preset is `workbench` or `all`; the harness seeds a browser screenshot and Stage B managed artifacts (`weekly-report.md`, `command-demo.log`) for `双代码块长回复卡`.
- Run serially on macOS.

- **Replies and attachments.** In `整理购物清单` the fixture records 55 progress events and a separate turn with three internal events. Check `workbench-detail-<theme>.png` for one answer per request and no step counter. In `双代码块长回复卡`, expand the file count and verify `weekly-report.md` appears without moving the scroll position or exposing the event log.
- **Screenshot preview.** Run `npm run --silent smoke:ui -- --preset workbench --theme dark --size 960x640 --out work/verify-evidence/$RUN_ID`. After the island Quick Look opens, the harness asserts `任务截图` is rendered, clicks `预览截图`, and captures `workbench-artifact-<theme>.png` plus the layering assertion (artifact dialog above Quick Look/overlay).
- **Quick Look.** `workbench-quicklook-<theme>.png` captures the same task in the workbench preview; `island-quicklook-<theme>.png` captures the island path.
- **Proof.** Exit code 0, stdout JSON `ok: true` with the artifact/Quick Look screenshots in `shots`, empty `consoleErrors`/`pageErrors`, artifacts retained after teardown. Repeat with `--theme light` for the light proof.
- **Local files + restore (live).** The harness seeds a real backup (`data/backups/<taskId>/<id>.orig` + metadata) and a `localFileAction` grant event. In the Quick Look it scrolls `.quick-look-body` to `本地文件`, asserts `plan.md` plus `在访达中显示`/`快速预览`/`恢复改前版本`, clicks restore, waits for `已恢复 plan.md 的改前版本。`, asserts the file bytes returned to the original, and captures `workbench-artifact-files-<theme>.png` + `workbench-artifact-restored-<theme>.png`.
- **Not clicked live.** `在访达中显示` and `快速预览` are asserted present but not clicked (Finder/default app side effects); their mocked bridge calls are covered by `test/ui/artifact-gallery.test.tsx`. The restore click is live and byte-verified.

## Gotchas

- A file-only run shows `本地文件` when expanded. `test/event-artifacts.test.ts` covers truncated `commandAction.logPath` extraction.
- A truncated command's `command-*.log` appears as a `本地文件` row; reveal/Quick Look resolve the task-relative path through `assertRevealable`. The smoke journey shows the seeded `command-demo.log` but does not open it.
- Restore is only meaningful while the task-scoped Folder Grant is still effective; after task end/restart the restore action returns 403. The smoke fixture uses a persistent grant so restore is valid.
- The restore success feedback sits near the bottom of Quick Look; scroll it into view before screenshotting or it can be clipped by the composer.
- `快速预览` opens the file with the system default application, not a `qlmanage` process.
- Keep screenshot keys/cache stable: artifact screenshots share the same eviction/caching path as browser screenshots; don't assert a new cache key without checking `lib/screenshot-cache.ts`.
