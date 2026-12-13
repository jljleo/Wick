---
name: cognition-dreamer
description: Exhaustively model-check WALLA's Memory and idle Dreamer concurrency protocol (CAS writes, L1 retraction tombstones, abort-on-interrupt, settings disable, and daily cap rollover) with TLA+/TLC. Use whenever changing src/core/cognition-module.ts, src/storage/cognition-store.ts, src/electron/cognition-scheduler.ts, or HostApp's cognition settings wiring.
---

# Cognition & Dreamer Formal Verification

Checks every interleaving of WALLA's **Memory** write path (`applyUserAction`), async **Dreamer** inference (`consolidate` → `completeJson` → `#commit` / `#recordFailure`), settings toggles (`cognitionUpdateSettings`), and activity/power interrupts (`notifyUserActive` / `notifySuspend` / `stop`).

## Covered code & sync commit

- **Sync commit:** `27a8124` (+ uncommitted Stage A cognition working tree as of 2026-12-13; once Stage A is committed, re-verify the model matches the committed code and update this SHA)
- **Covered files & functions:**
  - `src/core/cognition-module.ts`: `applyUserAction` (`remember`, `correct`, `retract`), `consolidate`, `#commit`, `#recordFailure`
  - `src/storage/cognition-store.ts`: `upsertMemory`, `markMemoryRetractedWithTombstone`, `findTombstone`, `deleteTombstones`
  - `src/electron/cognition-scheduler.ts`: `check`, `triggerManual`, `notifyUserActive`, `notifySuspend`, `stop`
  - `src/electron/host-app.ts`: `cognition.updateSettings` wiring

Before trusting a pass, check whether any covered file changed since the sync commit (`git diff <sync-commit> -- src/core/cognition-module.ts src/storage/cognition-store.ts src/electron/cognition-scheduler.ts src/electron/host-app.ts`). Move the sync commit forward **only** after confirming that `.agents/skills/cognition-dreamer/CognitionDreamer.tla` still describes the code's exact atomic steps.

## Properties checked (in plain words)

| Invariant | Promise | User harm if broken |
| --- | --- | --- |
| `ExplicitNeverOverwritten` | Dreamer never overwrites or downgrades an explicit user preference. | User's explicit rule is silently replaced by a stale Dreamer guess. |
| `TombstoneNeverResurrected` | Dreamer never resurrects a retracted topic while its L1 tombstone exists. | A preference the user explicitly retracted keeps coming back after idle consolidation. |
| `AbortedDreamWritesNothing` | An aborted Dreamer (new send, suspend, or shutdown) commits zero memory writes. | Interrupted background work leaves partial or unexpected memories. |
| `DisabledDreamerNeverCommits` | Once the user disables cognition/Dreamer, an in-flight Dreamer does not commit new inferred memories. | Turning off cognition/Dreamer still results in newly inferred memories appearing seconds later. |
| `DailyBudgetResetsAcrossDays` | Rolling into a new UTC day resets both `dreamsToday` and `failedAttemptsToday`. | Prior-day failures or runs leak into today's quota and silently block automatic Dreamer runs. |
| `NoDeadlock` | Every reachable non-terminal state has a valid next step. | The scheduler or module gets stuck and stops consolidating. |

**Current status (2026-12-13):** TLC checked 3,214 states and all six invariants held. The first run of this model caught the disabled in-flight commit and cross-day quota carryover; both are now fixed in code and guarded by unit tests. Re-run after any covered-file change.

## How to run

Run the `/statechart` skill on the TLA+ model, config, and plain-English view in this directory:

- Model: `.agents/skills/cognition-dreamer/CognitionDreamer.tla`
- Config: `.agents/skills/cognition-dreamer/CognitionDreamer.cfg`
- View: `.agents/skills/cognition-dreamer/CognitionDreamer.view.mjs`

Always direct `/statechart` output to a scratch directory outside the repo so generated charts and reports stay out of `git status`. Read the resulting `report.md` and Mermaid chart to inspect either the passing state graph or the shortest counterexample path for each broken invariant.

## Reading results & updating the model

1. **Real bug vs. modeling error:**
   - Open the exact file and line referenced in the failing action comment inside `CognitionDreamer.tla`.
   - Trace each step of the shortest path from `/statechart` against the real code. If the code really allows that sequence of calls and produces that bad outcome, it is a **real bug** — report it in the code's terms and never weaken an invariant to make TLC pass.
   - If the real code has a guard that the model omitted (or treats two steps atomically that the model split), update `CognitionDreamer.tla` to match the code, re-run `/statechart`, and note why the model changed.
2. **When changing covered code intentionally:**
   - First update the matching action in `CognitionDreamer.tla` so every atomic step matches the new code.
   - Re-run `/statechart` and confirm all expected invariants hold (and test that removing your new guard makes the invariant fail).
   - Update `Sync commit` above only after confirming the model matches the committed code.

## Scope, bounds & known exclusions

- **Bounds:** `MaxVersion = 3`, `MaxDay = 2`, `MaxCap = 2`, `MaxMsg = 2` (1 representative topic slot; ~3,200 distinct states, completes in a few seconds).
- **Not covered by this model:** multi-topic interactions, SQLite `rowid` reuse after task deletion (covered by `test/cognition-module.test.ts`), Zod schema/length limits, prompt truncation, `data/cognition-settings.json` atomic file I/O, and real macOS `powerMonitor` OS signals.
