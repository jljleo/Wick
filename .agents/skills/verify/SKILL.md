---
name: verify
description: "Verify WALLA, the local-first Electron desktop assistant (dual window: companion island + workbench), by driving the real app through the repo's isolated Playwright/Electron smoke harness and capturing dark/light screenshots. Use when proving WALLA UI behavior, checking a feature before code-review or PR, or capturing review evidence."
---

# Verify WALLA

WALLA is a local-first supervised desktop app (Electron main process + React renderer, macOS-first). A verification run launches the real built app in an isolated temporary profile, drives the actual windows (workbench main window and companion island window) with Playwright role/testid selectors, and captures screenshots as evidence. The harness already exists in this repo as `scripts/ui-smoke.mjs` (invoked via `npm run smoke:ui`); this skill tells the next agent exactly how to launch, drive, prove, and clean up — read cold, without prior knowledge of the app.

Before driving anything, read [features/README.md](features/README.md) (baseline preconditions, driving conventions, proof/skip reporting) and then the feature file for the behavior under test.

## Launch

Preconditions: Node.js `>= 24.0.0` (see `engines` in `package.json`) and dependencies installed (`node_modules/` present; run `npm install` only if it is missing).

Build first — the smoke harness refuses to start without built output containing `dist/electron/main.mjs`:

```sh
npm run build
```

(`npm run build` runs `scripts/install-oauth-page.mjs`, then `electron-vite build`, then `scripts/build-macos-helper.mjs` which compiles `dist/native/walla-helper`.)

Launch for verification **only** through the smoke harness, never `npm start` against the real profile:

```sh
RUN_ID=$(date +%Y%m%d-%H%M%S)
npm run smoke:ui -- --preset onboarding --theme dark --size 960x640 --out work/verify-evidence/$RUN_ID
```

What that command does internally (all in `scripts/ui-smoke.mjs`):

- Creates a fresh temp work root (`mkdtemp` under the OS temp dir, `walla-smoke-work-*`) with a disposable profile; sets `GOALLEAD_USER_DATA_DIR` to that profile, `GOALLEAD_BRIDGE_PORT=0` (ephemeral loopback port), `GOALLEAD_VOICE_SMOKE_MOCK=1` and `GOALLEAD_DESKTOP_SMOKE_MOCK=1` (deterministic voice/desktop fakes; no microphone TCC prompt, no real accessibility input), and unsets `ELECTRON_RENDERER_URL`.
- Seeds the disposable profile from empty: fixture-only `data/pi/auth.json` (`sk-fixture-only`), `data/pi/settings.json` (version 3), and a fresh SQLite store via `src/storage/store.ts` — schema/migrations run as part of seeding. **Never copy the real host `data/pi/auth.json` into a smoke profile** (OAuth refresh tokens are single-use; consuming one invalidates the host login — the harness header warns about this too). The `onboarding` preset then deletes the seeded database files to prove the true empty first-run state.
- Copies `dist/` into the temp app dir, symlinks `node_modules`, and launches Electron via Playwright `_electron` with the repo's Electron binary.
- Teardown is built in: a `finally` block closes the Playwright Electron app and removes the temp work root, even when an assertion fails, so helpers/workers holding the profile are shut down.

Ready means **usable**, not merely “a process answered”. The harness itself asserts readiness before driving: the first window appears within 25s, both windows exist (`window=main` and `window=companion`), `[data-testid=create-task]` is present in the main window within 15s, the companion reports `surface === 'idle'` via `getCompanionState()`, and the island stays visible while the main window is focused. If any readiness assert times out, the run fails — do not drive anyway.

Isolation: each run gets its own profile, data dir, copied build, and ephemeral bridge port, so it never shares the user's real `~/Library/Application Support/WALLA` profile. Two smoke runs must still **not** run concurrently: real Electron windows steal focus on macOS and produce false failures (README mandate — serial only).

## Doctor

Two read-only checks, run in this order:

1. **Host health:** `npm run doctor` — redacted, read-only diagnosis of the host profile (profile data files, native helper health, desktop/speech permission probes, voice model/worker log warnings). It answers “is this machine/profile worth driving?” It does not launch any UI. Inspect its text output (resolved profile path/source, Pi SDK versions, git hooks path, native-helper readiness, permission states, redacted recent warnings); it can exit 0 while still reporting degraded items (e.g. a swiftc/module-map conflict with a ready binary, or denied desktop permissions), so read the lines rather than trusting the exit code. A `skipped`/degraded native-helper section on non-macOS is expected, not a failure.
2. **Instance readiness:** the build artifacts exist (`dist/electron/main.mjs`, and `dist/native/walla-helper` for any desktop-control journey), and the harness readiness asserts in Launch passed. A doctor pass with a stale or missing build is not a go signal.

Run `npm run doctor` first whenever anything looks off (helper missing, permissions denied, stale build).

## Drive

- Harness: `npm run smoke:ui -- --preset <preset> --theme <theme> --size 960x640 --out <evidence-dir>`, where `--preset` is one of `onboarding | workbench | settings | cognition | all` (default `all`) and `--theme` is `dark | light | both` (default `both`). Presets map to feature files: `onboarding` → [new-task](features/new-task.md); `workbench`/`all` → [workbench-home](features/workbench-home.md), [island-drawer](features/island-drawer.md), [approval-delivery](features/approval-delivery.md); `settings`/`all` → [settings](features/settings.md); `cognition`/`all` → [cognition](features/cognition.md).
- Drive through stable handles only, exactly as `scripts/ui-smoke.mjs` does: Playwright `getByRole('button', { name: '…' })`, `getByTestId('…')` (e.g. `create-task`, `nav-workbench`, `nav-settings`, `companion-command-input`, `island-approval-card`, `island-delivery-card`), and `getByLabel('…')`. Never coordinates or tab order.
- Some steps use `window.goallead.*` IPC via `page.evaluate` (e.g. `setCompanionSurface`, `renameTask`, `archiveTask`, `stopDesktopControl`). In this harness those are **arrangement** (arranging state) or lifecycle actions; the proof is always the rendered UI state and screenshots afterwards — never the evaluate call itself. Seeding via `src/storage/store.ts` is likewise fixture arrangement, clearly separated from the user-path driving that follows it.
- The voice and desktop-control emergency journeys rely on the harness's env mocks (`GOALLEAD_VOICE_SMOKE_MOCK=1`, `GOALLEAD_DESKTOP_SMOKE_MOCK=1`): fakes exist only where the production boundary already isolates the external system (microphone capture, accessibility input). Everything else is the real built app.

## Evidence

- Screenshots land in the `--out` directory you pass, named `<surface>-<theme>.png` (e.g. `workbench-empty-dark.png`, `island-idle-light.png`, `settings-voice-dark.png`). Use `work/verify-evidence/<run-id>/` inside the repo (gitignored via `work/`) so artifacts are easy to find and survive harness teardown.
- The harness prints one JSON object to stdout on success (`ok`, `outDir`, `size`, `themes`, `shots[]`, `consoleErrors`, `pageErrors`) and asserts `consoleErrors` and `pageErrors` are both empty. Capture stdout/stderr and the exit code alongside the screenshots:
  `npm run smoke:ui -- --preset onboarding --theme dark --size 960x640 --out work/verify-evidence/$RUN_ID > work/verify-evidence/$RUN_ID-smoke-stdout.json 2> work/verify-evidence/$RUN_ID-smoke-stderr.log`
  A run is proof only when the exit code is 0, stdout JSON has `ok: true` with non-empty `shots`, and the named screenshots exist.
- Proof standards: exercise the real user path (role/testid clicks and fills), capture the action **and the resulting state** (before/after surfaces, not just a final screen), and verify side effects in a second user-facing view where the feature mutates state. Do not weaken a journey to make it pass; if a precondition is unmet, report the failure and the reason (see the feature map's proof/skip reporting).
- Visual review: inspect full-resolution `*-dark.png` and `*-light.png` images (both themes for `all`); when a run produces many screenshots, delegate the image-by-image check to a read-only sub-agent and summarize (per `CODING_STANDARDS.md` §三.11).
- Record which feature file and preset produced each evidence set, e.g. in the commit/PR `Verified:` line and Evidence section.

## Cleanup

- The harness `finally` closes the Electron app (closing its helper/worker children) and deletes the temp work root and disposable profile — including on assertion failure. Evidence under `work/verify-evidence/` is outside that temp root and must survive; confirm the screenshots still exist after every run, failed or not.
- Never kill by process name (`pkill -f electron`, `killall WALLA` are forbidden — they can kill the user's own app). If a shell-killed run strands a process, identify the PID whose command line contains your run's `walla-smoke-work-*` temp path and terminate only that PID.
- After cleanup, verify no `walla-smoke-work-*` temp dir from your run remains before re-running; never stack a second smoke run on top of a stranded first one (serial macOS rule).
- Delete evidence only when the user asks, or after its contents have been copied into the PR/commit evidence. Cleanup never removes proof artifacts.

## Helpers

This skill directory ships no helper script of its own; the harness is the repo's existing scripts, invoked exactly as shown in this file and the feature files:

- `scripts/ui-smoke.mjs` via `npm run smoke:ui -- --preset <preset> --theme <theme> --size 960x640 --out <evidence-dir>` — the primary visual harness (Electron launch, seeding, driving, screenshots, console/page error asserts).
- `scripts/doctor.mjs` via `npm run doctor` — read-only host diagnosis (see Doctor).
- `scripts/desktop-smoke.mjs` via `npm run smoke:desktop` — real `walla-helper` NDJSON handshake (capabilities, ping, permission probe, zero leaked temp screenshots), then the `settings` preset visual walk (macOS only; prints `skipped` elsewhere).
- `scripts/voice-e2e.mjs` via `npm run smoke:voice` — 14-scenario voice end-to-end in an isolated dir (offline by default; `-- --with-network` additionally exercises the real model mirror download).
- `scripts/package-smoke.mjs` via `npm run package:smoke` — packaged-app smoke (run after `npm run package:dir`).

Any future helper added to this skill directory must be executable and have its exact invocation shown in this file; a helper the reader has to reverse-engineer is not a helper.
