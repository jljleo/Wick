---
name: verify
description: "Verify Wick V2 island, settings and packaged macOS journeys, or run frozen V1 regressions. Use for user-facing acceptance, visual review, partial failures and build-specific evidence through isolated Electron smoke tests."
---

# Verify Wick

Choose the target first. For V2 use the [V2 acceptance map](features/README.md#v2-acceptance) and the steps below. The V1 presets only cover the frozen app.

## V2 preview and standalone package

From the repository root, follow the [V2 isolated regression commands](../../../v2/README.md#隔离回归). Use a fresh evidence directory and run macOS window tests serially. Keep credentials, callback URLs and unrelated desktop content out of evidence. Never import a real profile.

1. `npm run smoke:v2` builds and drives the preview. Keep its build output and smoke result together as a log.
2. For a new package, `npm run package:v2` replaces the local build. Preserve any running copy and unsaved work until a switch is authorized. To verify an existing package, skip rebuilding it.
3. Run `npm run smoke:package:v2` against the exact app to be delivered. For Pi, model and recovery checks use the packaged probes in the linked recipe. Save each command, exit status, stdout and stderr separately.
4. Check the smoke JSON for `ok: true`, empty `pageErrors` and `consoleErrors`, and nonempty `shots` that survived teardown. Inspect the full-size light and dark captures against the acceptance map. Report what the harness simulated separately from observed window behavior and human acceptance.

Record the app path and SHA-256 of its `Contents/Resources/app.asar` with the run. Match the delivered archive against it. Label older timings, screenshots and probes by their original build, even when the version string is unchanged. For signing or permission changes also verify the app signature and identify any real OS checks still pending.

### V2 evidence and conclusions

- For each affected risk, link the evidence that tests it. State what the check proves and what remains untested. A count of request variants cannot establish a provider success rate. For model calls, use the [model evidence checklist](features/README.md#model-call-evidence).
- If you change the failure trigger, preserve the original steps, expected and observed behavior, and redacted logs. Report the substitute separately. A retry after HTTP 503 leaves an extra request after a socket reset unexplained. Keep the original finding open until you identify the cause and recheck the original trigger.
- For performance results, record the workload, sample count and which components started cold or stayed warm. Restarting Wick can leave the model loaded. Time service launch to readiness, request to first text received, and click to visible result separately. Measure generation throughput in tokens per second on sustained output. A one-word reply is too short.

## V1 regression only

The remaining sections apply to V1. Read [features/README.md](features/README.md) and the matching feature file before driving.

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

The harness (`scripts/ui-smoke.mjs`) creates a disposable `wick-smoke-work-*` temp profile with fixture auth, ephemeral bridge port, and deterministic voice/desktop mocks, asserts both windows + the `Wick · 专属对话` sidebar button + `surface === 'idle'` readiness before driving, and tears down both Electron and the temp profile in `finally`. Run **serially** on macOS (concurrent real Electron windows steal focus).

## Doctor

Two read-only checks, run in this order:

1. **Host health:** `npm run doctor` — redacted, read-only diagnosis of the host profile (profile data files, native helper health, desktop/speech permission probes, voice model/worker log warnings). It answers “is this machine/profile worth driving?” It does not launch any UI. Inspect its text output (resolved profile path/source, Pi SDK versions, git hooks path, native-helper readiness, permission states, redacted recent warnings); it can exit 0 while still reporting degraded items (e.g. a swiftc/module-map conflict with a ready binary, or denied desktop permissions), so read the lines rather than trusting the exit code. A `skipped`/degraded native-helper section on non-macOS is expected, not a failure.
2. **Instance readiness:** the build artifacts exist (`dist/electron/main.mjs`, and `dist/native/wick-helper` for any desktop-control journey), and the harness readiness asserts in Launch passed. A doctor pass with a stale or missing build is not a go signal.

Run `npm run doctor` first whenever anything looks off (helper missing, permissions denied, stale build).

## Drive

- Command: `npm run smoke:ui -- --preset <preset> --theme <theme> --size 960x640 --out <evidence-dir>` (`--preset`: `onboarding | workbench | settings | cognition | codex | materials | all`; `--theme`: `dark | light | both`).
- For full coverage run `onboarding`, `all`, [`codex`](features/codex.md) and [`materials`](features/materials.md) serially with separate output directories. Each fixture needs a distinct profile. The materials preset also relaunches its own profile to check drafts after restart.
- Preset → feature map: `onboarding` → [onboarding](features/onboarding.md); `workbench`/`all` → [workbench-home](features/workbench-home.md), [island-drawer](features/island-drawer.md), [permission-setup](features/permission-setup.md), [approval-delivery](features/approval-delivery.md), [task-artifacts](features/task-artifacts.md), [file-context](features/file-context.md); `settings`/`all` → [settings](features/settings.md) (also runs the Home reference-card block); `cognition`/`all` → [cognition](features/cognition.md).
- `permission-setup` is only partly observed in `smoke:ui`: the harness runs with mocked voice permissions (`WICK_VOICE_SMOKE_MOCK=1`) and `WICK_DESKTOP_SMOKE_MOCK=1`, so missing-permission / waiting / restart / dismiss states are proven by the unit/RTL tests named in that feature file, while the `workbench` journey asserts zero workbench permission banners in both themes.
- Driving handles, arrangement vs proof, and skip rules live in [features/README.md](features/README.md).

## Evidence

- Save artifacts under `work/verify-evidence/<run-id>/` (gitignored, outside the harness temp root) and capture stdout JSON + stderr. Create the evidence root first; the shell opens the redirect before the harness can create it. Use `--silent` so the capture is pure JSON (plain `npm run` prepends its script banner and breaks `JSON.parse`):
  `mkdir -p work/verify-evidence`
  `npm run --silent smoke:ui -- --preset onboarding --theme dark --size 960x640 --out work/verify-evidence/$RUN_ID > work/verify-evidence/$RUN_ID-smoke-stdout.json 2> work/verify-evidence/$RUN_ID-smoke-stderr.log`
- On failure the harness writes `failure-<theme>.json`, `failure-<theme>-main.png/.html/.txt` and the same for the island before closing Electron; read those first instead of re-running blindly.
- Valid proof requires exit code 0, stdout JSON `ok: true` with non-empty `shots` and empty `consoleErrors`/`pageErrors`, and surviving `<surface>-<theme>.png` files.
- Inspect each full-resolution `*-dark.png` and `*-light.png` screenshot. Delegate to a read-only sub-agent for more than three images. Cite the preset and feature file in your report.

For dictation on macOS, use `npm run smoke:dictation` with existing Accessibility permission. The controlled AppKit editors verify selection guards and insertion. This does not cover a physical key or microphone. Run it separately from all other desktop tests.

## Cleanup

- Confirm the screenshots under `work/verify-evidence/` survived harness teardown and no `wick-smoke-work-*` temp dir remains before re-running.
- Never kill by process name (`pkill -f electron`, `killall Wick` can terminate the user's own app). If a shell-killed run strands a process, terminate only the PID whose command line contains your run's `wick-smoke-work-*` path.
- Keep evidence until the user asks to delete it or its findings are recorded in the PR/commit evidence.

## Related harnesses

See `package.json` / `README.md` for full flags: `npm run smoke:ui`, `npm run doctor`, `npm run smoke:desktop` (macOS helper handshake + dark settings walk), `npm run smoke:voice` (14-scenario isolated voice E2E), and `npm run package:smoke`.
