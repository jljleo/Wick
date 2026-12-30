---
name: verify
description: "Run Wick V2 Electron window verification in the local Tart VM wick-test for island, settings and packaged macOS journeys, or run frozen V1 regressions. Use for user-facing acceptance, visual review, partial failures and build-specific evidence through isolated Electron smoke tests."
---

# Verify Wick

Choose the target first. For V2 use the [V2 acceptance map](features/README.md#v2-acceptance) and the steps below. The V1 presets only cover the frozen app.

## V2 preview and standalone package

For local V2 window tests, use the Tart commands below automatically. The runner owns the queue, hidden boot of `wick-test`, evidence and shutdown. Keep builds, checks and windowless tests on the host. Never launch Electron directly, start a second VM, stop a busy VM or fall back to the host desktop on failure. If Tart is unavailable or the scenario needs real devices, report the missing coverage. Host desktop tests require an explicit user request. A VM pass does not establish real macOS permissions or human acceptance.

From the repository root, follow the [V2 isolated regression commands](../../../v2/README.md#隔离回归). Use a fresh evidence directory and run macOS window tests serially. Keep credentials, callback URLs and unrelated desktop content out of evidence. Never import a real profile.

1. `npm run smoke:v2` builds and drives the preview. Keep its build output and smoke result together as a log.
2. For a new package, `npm run package:v2` replaces the local build. Preserve any running copy and unsaved work until a switch is authorized. To verify an existing package, skip rebuilding it.
3. Run `npm run smoke:package:v2` against the exact app to be delivered. For Pi, model and recovery checks use `npm run verify:v2 -- pi`, `models` or `recovery`. For cross-app focus use `npm run verify:v2 -- voice`. Never use the underlying journey scripts as local host commands. Save each command, exit status, stdout and stderr separately.
4. Check the smoke JSON for `ok: true`, empty `pageErrors` and `consoleErrors`, and nonempty `shots` that survived teardown. Inspect the full-size light and dark captures against the acceptance map. Report what the harness simulated separately from observed window behavior and human acceptance.

Record the app path and SHA-256 of its `Contents/Resources/app.asar` with the run. Match the delivered archive against it. Label older timings, screenshots and probes by their original build, even when the version string is unchanged. For signing or permission changes also verify the app signature and identify any real OS checks still pending.

### V2 evidence and conclusions

- For each affected risk, link the evidence that tests it. State what the check proves and what remains untested. A count of request variants cannot establish a provider success rate. For model calls, use the [model evidence checklist](features/README.md#model-call-evidence).
- If you change the failure trigger, preserve the original steps, expected and observed behavior, and redacted logs. Report the substitute separately. A retry after HTTP 503 leaves an extra request after a socket reset unexplained. Keep the original finding open until you identify the cause and recheck the original trigger.
- For performance results, record the workload, sample count and which components started cold or stayed warm. Restarting Wick can leave the model loaded. Time service launch to readiness, request to first text received, and click to visible result separately. Measure generation throughput in tokens per second on sustained output. A one-word reply is too short.

## V1 regression only

Frozen V1 launch, doctor, drive, preset, evidence, dictation, cleanup and related harness steps live in [v1-regression.md](v1-regression.md) and [features/v1-map.md](features/v1-map.md).
