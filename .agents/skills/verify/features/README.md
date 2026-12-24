# Wick verification map

This directory is the maintained source for verifying the user-facing behavior of Wick (the Electron desktop assistant: workbench, island and desktop materials). Read this index before driving the app, then use the matching feature file as the recipe.

## Baseline preconditions

- Build succeeds: `npm run build` completes and `dist/electron/main.mjs` exists (the harness refuses to start otherwise).
- Launch via `npm run --silent smoke:ui -- --preset <preset> --theme <theme> --size 960x640 --out work/verify-evidence/<run-id>` — never `npm start` against the real profile. The harness creates a disposable temp profile (`WICK_USER_DATA_DIR`), fixture-only auth, ephemeral bridge port (`WICK_BRIDGE_PORT=0`), and deterministic voice/desktop mocks (`WICK_VOICE_SMOKE_MOCK=1`, `WICK_DESKTOP_SMOKE_MOCK=1`).
- Run `npm run doctor` first when host/helper health is in doubt (read-only, redacted).
- macOS runs are serial: one smoke run at a time, because real Electron windows steal focus. Never drive an instance not started by this verification run, and never copy the real host `data/pi/auth.json` into a smoke profile.
- Stateful presets (`workbench`) should still prefer `--theme dark` and `--theme light` as separate invocations. `--theme both` reuses one app instance; the harness now clears the permanent-chat handoff draft between passes, but the shared window can lose OS key focus, so `:focus`/`:focus-within` styling may be missing in the second pass. Treat per-theme runs as the baseline for focus-dependent visuals.
- Evidence goes to `work/verify-evidence/<run-id>/` (gitignored via `work/`, outside the harness temp root so it survives cleanup).

## Driving conventions

- Start every recipe from the baseline state unless its preconditions say otherwise.
- Prefer ARIA roles/accessible names and `data-testid` handles over CSS structure, coordinates, or tab order — the recipes below name the exact handles `scripts/ui-smoke.mjs` uses.
- Playwright string locators are substring matches and strict-mode (one match) by default: repeated card/badge text needs `{ exact: true }` plus `.first()`, or a stable `data-testid`. A high-count seed turns an ambiguous locator into a late failure after Electron has already started.
- Before a screenshot or measurement, wait for `document.getAnimations()` to settle (or the recipe's explicit delay). A screenshot taken mid-transition shows the previous active tab/pill and invents a visual bug that is not in the app.
- Treat every command as literal. Keep quoted Chinese labels and flags unchanged.
- Run Electron journeys through `npm run smoke:ui` with the preset named in each feature file; run the read-only diagnosis through `npm run doctor`.
- `window.wick.*` IPC calls in the harness (surface switches, rename/archive arrangement) and `src/storage/store.ts` seeding are fixture arrangement, not proof. Proof is the rendered UI state and screenshots after the user-path actions.
- Restore/roll back seeded state after a mutation where the recipe says so. Do not remove proof artifacts during cleanup.

## Proof and skip reporting

- Capture the user action and the resulting state, not only the final screen.
- UI proof includes full-resolution screenshots (`*-dark.png` / `*-light.png`) with the app windows visible, plus the harness stdout JSON (`ok: true`, `shots[]`, empty `consoleErrors`/`pageErrors`) and exit code 0.
- Mutation proof includes a second user-facing view of the stored result (e.g. reopen the task/drawer), not just a success toast.
- Record the feature ID and entry point used with every artifact.
- Report an unreachable path with the attempted command and the unmet precondition.
- Do not report a skipped entry point as verified through a different path.

## Feature entry contract

Each feature file starts with an H1 title and one paragraph describing the user-visible behavior. It then uses exactly four H2 sections in this order.

1. `Sub-features` lists short IDs with one line for each behavior.
2. `How to get to it (user POV)` lists every user entry point.
3. `Driving it with <harness>` starts with `Preconditions:` and uses labeled bullets that pair each user action with an exact command and observable result.
4. `Gotchas` lists traps that can waste or invalidate a verification run.

Keep implementation details out of the map. Name only user paths, stable handles, required state, commands, and observable proof.

## Features

- [Onboarding](./onboarding.md) covers the empty Wick conversation, keyboard focus, attachments and long drafts.
- [Workbench Home](./workbench-home.md) covers the permanent Home conversation, work brief and dispatch reference cards.
- [Companion island drawer](./island-drawer.md) covers island idle, the chat/tasks drawer (single-`Escape` / focus-loss collapse with draft preservation), the model picker, the `未配置可用模型` voice auth card, and image handoff to the workbench.
- [Permission setup](./permission-setup.md) covers the island’s Accessibility, Screen Recording, Microphone, and default model steps. It includes waiting, restart, dismissal, completion, priority, and checks that the workbench has no setup banners.
- [Approval, delivery, and desktop emergency](./approval-delivery.md) covers plan/desktop/Folder-Grant/command/MCP approvals, the delivery card, the desktop-control stop banner, and Stage C offer cards / merged delivery+offer composite / pinned three-group queue.
- [Desktop materials](./materials.md) covers opening answers, screenshots and Codex briefs, preserving drafts, focus, annotation, export and recovery.
- [Codex](./codex.md) covers uncertain delivery, manual retry and external briefs in both windows.
- [Settings](./settings.md) covers all nine settings groups, including the real `本地文件与授权` and `命令、技能与 MCP` pages, model/MCP/voice readiness controls, and the no-horizontal-overflow proof.
- [Task artifacts](./task-artifacts.md) covers screenshots, managed files, modified grant files, preview/reveal, and restore.
- [File Context](./file-context.md) covers read-only file and folder tiles, the cumulative 20-item limit and island handoff.
- [Wick in my eyes](./cognition.md) covers the cognition panel, preference sources, attentions, idle-consolidation controls, and the Stage C commitments / mute rules / source switches / read-only MCP signal-source section.
