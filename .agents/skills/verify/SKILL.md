---
name: verify
description: "Verify Wick, the local-first Electron desktop assistant (dual window: companion island + workbench), by driving the real app through the repo's isolated Playwright/Electron smoke harness and capturing dark/light screenshots. Use when proving Wick UI behavior, checking a feature before code-review or PR, or capturing review evidence."
---

# Verify Wick

Drive the real built Wick Electron app (workbench main window + companion island) in an isolated temp profile via `scripts/ui-smoke.mjs` (`npm run smoke:ui`) and capture dark/light screenshot proof.

Before driving, read [features/README.md](features/README.md) (baseline preconditions, driving conventions, proof/skip reporting), then the matching feature file.

## Launch

Preconditions: Node.js `>= 24.0.0`, `node_modules/` installed, and a fresh build (`dist/electron/main.mjs` + `dist/native/wick-helper`):

```sh
npm run build
```

Launch **only** via the smoke harness — never `npm start` against the real profile, and **never** copy the host `data/pi/auth.json` into a smoke profile (OAuth refresh tokens are single-use):

```sh
RUN_ID=$(date +%Y%m%d-%H%M%S)
npm run smoke:ui -- --preset onboarding --theme dark --size 960x640 --out work/verify-evidence/$RUN_ID
```

The harness (`scripts/ui-smoke.mjs`) creates a disposable `wick-smoke-work-*` temp profile with fixture auth, ephemeral bridge port, and deterministic voice/desktop mocks, asserts both windows + `[data-testid=create-task]` + `surface === 'idle'` readiness before driving, and tears down both Electron and the temp profile in `finally`. Run **serially** on macOS (concurrent real Electron windows steal focus).

## Doctor

Two read-only checks, run in this order:

1. **Host health:** `npm run doctor` — redacted, read-only diagnosis of the host profile (profile data files, native helper health, desktop/speech permission probes, voice model/worker log warnings). It answers “is this machine/profile worth driving?” It does not launch any UI. Inspect its text output (resolved profile path/source, Pi SDK versions, git hooks path, native-helper readiness, permission states, redacted recent warnings); it can exit 0 while still reporting degraded items (e.g. a swiftc/module-map conflict with a ready binary, or denied desktop permissions), so read the lines rather than trusting the exit code. A `skipped`/degraded native-helper section on non-macOS is expected, not a failure.
2. **Instance readiness:** the build artifacts exist (`dist/electron/main.mjs`, and `dist/native/wick-helper` for any desktop-control journey), and the harness readiness asserts in Launch passed. A doctor pass with a stale or missing build is not a go signal.

Run `npm run doctor` first whenever anything looks off (helper missing, permissions denied, stale build).

## Drive

- Command: `npm run smoke:ui -- --preset <preset> --theme <theme> --size 960x640 --out <evidence-dir>` (`--preset`: `onboarding | workbench | settings | cognition | codex | all`; `--theme`: `dark | light | both`).
- For full coverage run `onboarding`, `all`, then [`codex`](features/codex.md) serially with separate output directories. Empty, normal and external-session fixtures require distinct profiles.
- Preset → feature map: `onboarding` → [new-task](features/new-task.md); `workbench`/`all` → [workbench-home](features/workbench-home.md), [island-drawer](features/island-drawer.md), [approval-delivery](features/approval-delivery.md), [task-artifacts](features/task-artifacts.md), [file-context](features/file-context.md); `settings`/`all` → [settings](features/settings.md) (also runs the Home reference-card block); `cognition`/`all` → [cognition](features/cognition.md).
- Driving handles, arrangement vs proof, and skip rules live in [features/README.md](features/README.md).

## Evidence

- Save artifacts under `work/verify-evidence/<run-id>/` (gitignored, outside the harness temp root) and capture stdout JSON + stderr. Create the evidence root first; the shell opens the redirect before the harness can create it. Use `--silent` so the capture is pure JSON (plain `npm run` prepends its script banner and breaks `JSON.parse`):
  `mkdir -p work/verify-evidence`
  `npm run --silent smoke:ui -- --preset onboarding --theme dark --size 960x640 --out work/verify-evidence/$RUN_ID > work/verify-evidence/$RUN_ID-smoke-stdout.json 2> work/verify-evidence/$RUN_ID-smoke-stderr.log`
- On failure the harness writes `failure-<theme>.json`, `failure-<theme>-main.png/.html/.txt` and the same for the island before closing Electron; read those first instead of re-running blindly.
- Valid proof requires exit code 0, stdout JSON `ok: true` with non-empty `shots` and empty `consoleErrors`/`pageErrors`, and surviving `<surface>-<theme>.png` files.
- Visually inspect full-resolution `*-dark.png` and `*-light.png` screenshots (delegate to a read-only sub-agent when >3 images, per `CODING_STANDARDS.md`) and cite the preset + feature file in your verification report.

## Cleanup

- Confirm the screenshots under `work/verify-evidence/` survived harness teardown and no `wick-smoke-work-*` temp dir remains before re-running.
- Never kill by process name (`pkill -f electron`, `killall Wick` can terminate the user's own app). If a shell-killed run strands a process, terminate only the PID whose command line contains your run's `wick-smoke-work-*` path.
- Keep evidence until the user asks to delete it or its findings are recorded in the PR/commit evidence.

## Related harnesses

See `package.json` / `README.md` for full flags: `npm run smoke:ui`, `npm run doctor`, `npm run smoke:desktop` (macOS helper handshake + dark settings walk), `npm run smoke:voice` (14-scenario isolated voice E2E), and `npm run package:smoke`.
