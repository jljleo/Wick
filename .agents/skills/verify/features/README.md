# Wick verification map

Choose the app generation before driving. Use the V2 paths below for current development. The preset recipes farther down cover V1.

## V2 acceptance

Use the [V2 launch and evidence steps](../SKILL.md#v2-preview-and-standalone-package). Pick the affected journeys and start at the entry point a user sees. A seeded state or direct IPC call can arrange a scenario. Show the visible action and its effect before marking the path covered.

| Journey | What to observe |
| --- | --- |
| Island → settings → provider | Reach the requested control from the island. For model availability, change a checkbox, save, inspect the picker, then reopen. Separately dismiss an uncommitted edit and verify the prior choice survives. |
| Permission guide → system window | Check the guide and target together, including after moving the target or reducing available space. Keep the target row, switch and drag path usable. A cropped guide cannot establish this. If only simulated geometry is available, record that limit and leave real placement for manual verification. |
| Connection → directory refresh | Exercise success followed by a downstream failure. For example, save a connection, fail directory loading, then retry just the directory. Confirm the saved connection remains visible and the recovery action addresses the failed step. |
| Settings → exit → reopen | Reuse only the test profile for this journey. Verify persisted choices through the reopened UI and distinguish them from transient drafts. |

Review full-window captures against [Wick design guidance](../../../../DESIGN.md#v2-操作与反馈). At the intended size, identify the primary action, flag duplicate instructions or competing controls, and inspect crowded lists with scrolling active. Compare idle, busy and result states for obscured targets or layout shifts. Check keyboard access and preserve essential cost, privacy and recovery cues.

## V1 regression map

The following preconditions, driving conventions and feature files belong to V1.

## Baseline preconditions

- Build succeeds: `npm run build` completes and `dist/electron/main.mjs` exists (the harness refuses to start otherwise).
- Launch via `npm run --silent smoke:ui -- --preset <preset> --theme <theme> --size 960x640 --out work/verify-evidence/<run-id>` — never `npm start` against the real profile. The harness creates a disposable temp profile (`WICK_USER_DATA_DIR`), fixture-only auth, ephemeral bridge port (`WICK_BRIDGE_PORT=0`), and deterministic voice/desktop mocks (`WICK_VOICE_SMOKE_MOCK=1`, `WICK_DESKTOP_SMOKE_MOCK=1`).
- Run `npm run doctor` first when host/helper health is in doubt (read-only, redacted).
- macOS runs are serial: one smoke run at a time, because real Electron windows steal focus. Never drive an instance not started by this verification run, and never copy the real host `data/pi/auth.json` into a smoke profile.
- With `--theme both`, the `workbench`, `codex` and `all` presets run dark and light in separate processes with fresh profiles. Check both sets of screenshots in the combined report.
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
- [Approval, delivery, and desktop emergency](./approval-delivery.md) covers approvals, unread results, the grouped queue and the desktop-control stop banner.
- [Desktop materials](./materials.md) covers opening answers, screenshots and Codex briefs, preserving drafts, focus, annotation, export and recovery.
- [Codex](./codex.md) covers uncertain delivery, manual retry and external briefs in both windows.
- [Settings](./settings.md) covers all nine settings groups, including the real `本地文件与授权` and `命令、技能与 MCP` pages, model/MCP/voice readiness controls, and the no-horizontal-overflow proof.
- [Task artifacts](./task-artifacts.md) covers screenshots, managed files, modified grant files, preview/reveal, and restore.
- [File Context](./file-context.md) covers read-only file and folder tiles, the cumulative 20-item limit and island handoff.
- [个人偏好](./cognition.md) covers the global preference switch, adding, editing and forgetting explicit preferences.
