---
name: verify
description: "Run Wick V2 Electron window verification in the local Tart VM wick-test for island, settings and packaged macOS journeys, or run frozen V1 regressions. Use for user-facing acceptance, visual review, partial failures and build-specific evidence through isolated Electron smoke tests."
---

# Verify Wick

Choose the target first. For V2 use the [V2 acceptance map](features/README.md#v2-acceptance) and the steps below. The V1 presets only cover the frozen app.

## Plan V2 acceptance

- Before the first round, list the full scope and the observable pass condition for each scenario. Mark what automation covers, what needs a person and which checks are optional. Share the remaining manual steps and the finish line with the user. Reuse confirmed results unless a change or an evidence gap warrants a retest.
- Match manual steps to the user's actual keyboard, configured shortcuts and displays. Use known device details before asking. If a required key or display is missing, record the hardware case as untested and label any simulation separately.
- For interaction fixes, check the [same action across states and input methods](features/README.md#interaction-coverage). For screen questions, follow the [screen evidence checklist](features/README.md#screen-evidence).

## V2 preview and standalone package

For local V2 window tests, use the Tart commands below automatically. The runner owns the queue, hidden boot of `wick-test`, evidence and shutdown. Keep builds, checks and windowless tests on the host. Never launch Electron directly, start a second VM, stop a busy VM or fall back to the host desktop on failure. If Tart is unavailable or the scenario needs real devices, report the missing coverage. Host desktop tests require an explicit user request. A VM pass does not establish real macOS permissions or human acceptance.

From the repository root, follow the [V2 isolated regression commands](../../../v2/README.md#隔离回归). Use a fresh evidence directory and run macOS window tests serially. Keep credentials, callback URLs and unrelated desktop content out of evidence. Never import a real profile.

1. `npm run smoke:v2` builds and drives the preview. Keep its build output and smoke result together as a log.
2. For a new package, `npm run package:v2` replaces the local build. Preserve any running copy and unsaved work until a switch is authorized. To verify an existing package, skip rebuilding it.
3. Run `npm run smoke:package:v2` against the exact app to be delivered. For Pi, model and recovery checks use `npm run verify:v2 -- pi`, `models` or `recovery`. For cross-app focus use `npm run verify:v2 -- voice`. Never use the underlying journey scripts as local host commands. Save each command, exit status, stdout and stderr separately.
4. Check the smoke JSON for `ok: true`, empty `pageErrors` and `consoleErrors`, and nonempty `shots` that survived teardown. Inspect the full-size light and dark captures against the acceptance map. Report what the harness simulated separately from observed window behavior and human acceptance.

Record the app path and SHA-256 of its `Contents/Resources/app.asar` with the run. Match the delivered archive against it. Label older timings, screenshots and probes by their original build, even when the version string is unchanged. For signing or permission changes also verify the app signature and identify any real OS checks still pending.

### V2 package retention

- Reuse the default output of `npm run package:v2`. Do not archive each build in a new release folder. Keep extra builds only for an active comparison, a required rollback or an explicit user request. Reuse an existing copy when it matches the required build.
- Record screenshots, logs, build identifiers and hashes in the evidence directory. Keep temporary app copies and links in a separate directory owned by the run. Track what you create so cleanup also works after a failed test.
- At teardown, check which copies are still running or in use. Move only this run’s unused temporary copies and links to the Trash. Never follow a link to remove its target, empty the Trash or sweep other runs. List any extra copies retained, why they are needed and when they can be removed.

### V2 evidence and conclusions

- For each affected risk, link the evidence that tests it. State what the check proves and what remains untested. A count of request variants cannot establish a provider success rate. For model calls, use the [model evidence checklist](features/README.md#model-call-evidence).
- If you change the failure trigger, preserve the original steps, expected and observed behavior, and redacted logs. Report the substitute separately. A retry after HTTP 503 leaves an extra request after a socket reset unexplained. Keep the original finding open until you identify the cause and recheck the original trigger.
- For performance results, record the workload, sample count and which components started cold or stayed warm. Restarting Wick can leave the model loaded. Time service launch to readiness, request to first text received, and click to visible result separately. Measure generation throughput in tokens per second on sustained output. A one-word reply is too short.
- **Verify the scenario before timing it.** For a restored Home, confirm that recovery has finished and nothing blocks a follow-up. Visible history alone does not prove the conversation can continue. Check the expected result after the action. Discard a sample if either check fails. Keep the first interaction cold by avoiding a rehearsal on the measured instance.
- **Separate input delay, rendering and visible motion.** For a first expansion, report the wait from the actual trigger to animation start, the gaps between frame callbacks and the visible changes on screen separately. Label recording gaps as gaps in the recording. A callback timestamp cannot establish when a frame reached the display. Mark missing observations as unmeasured.
- **Retract conclusions drawn from invalid runs.** If a setup error invalidates earlier evidence, mark the affected runs in the evidence record and explicitly correct any results already reported to the user. Identify which findings still hold. After fixing the setup, distinguish the original scenarios you reran from those still awaiting verification.

## V1 regression only

Frozen V1 launch, doctor, drive, preset, evidence, dictation, cleanup and related harness steps live in [v1-regression.md](v1-regression.md) and [features/v1-map.md](features/v1-map.md).
