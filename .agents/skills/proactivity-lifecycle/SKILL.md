---
name: proactivity-lifecycle
description: Exhaustively model-check Wick's Stage C proactivity gate lifecycle (one-off CommitmentDue gate, post-await stale-state guard, suspend/disable/shutdown abort, daily attempt budget, mute gate, zero-model sweep) with TLA+/TLC. Use whenever changing src/core/proactivity-module.ts, src/storage/proactivity-store.ts, src/electron/proactivity-scheduler.ts, or HostApp's proactivity enable/disable/shutdown wiring.
---

# Proactivity Gate Lifecycle Formal Verification

Checks every interleaving of Wick's **one-off Commitment gate** (`ProactivityModule.evaluateTrigger` → `#commitmentDue`), user cancellation (`cancelCommitment`), matched `Mute Rule`, daily `proactivity:gate` attempt budget, `SystemUnlocked` sweep, `ProactivityScheduler` tick/queue, and suspend/disable/shutdown abort paths.

## Covered code & sync commit

- **Sync commit:** `d68c496` (mute and expiry checked before unreadable evidence). If any covered file changes after this SHA, move the sync commit forward only after confirming the model still describes the code's exact atomic steps.
- **Covered files & functions:**
  - `src/core/proactivity-module.ts`: `evaluateTrigger` (enabled/suspended/sweep gates, `CommitmentDue` dispatch), `#commitmentDue` (mute, expiry, unreadable evidence, daily cap, `#recordAttempt`, `completeJson`, post-await re-read guard, verdict writes, offer insert, `offered` transition)
  - `src/storage/proactivity-store.ts`: `cancelCommitment`, `updateCommitmentStatus`, `insertOffer`, `listDueCommitments`, `listActiveOffers`
  - `src/electron/proactivity-scheduler.ts`: `tick`, `notifyUnlock`, `notifySuspend`, `stop`, `#enqueue`, `#ensureDrain`
  - `src/electron/host-app.ts`: `proactivityUpdateSettings` (`enabled` true→false / false→true), `#closeResources` proactivity-first shutdown
  - `src/electron/power-adapter.ts` / `src/core/cognition-contract.ts`: `suspend` / `unlock` / `user_active` surface (model treats `unlock` as wake, `suspend`/stop as abort)
  - `src/core/proactivity-evidence.ts`: evidence unreadable → `unverifiable` without a model call (modeled as the `Unreadable` action)

Before trusting a pass, check whether any covered file changed since the sync commit:

```sh
git diff d68c496 -- src/core/proactivity-module.ts src/storage/proactivity-store.ts \
  src/electron/proactivity-scheduler.ts src/electron/host-app.ts \
  src/electron/power-adapter.ts src/core/proactivity-evidence.ts
```

## Properties checked (in plain words)

| Invariant | Promise | User harm if broken |
| --- | --- | --- |
| `CancelledNeverOffered` | A Commitment cancelled while its gate call is in flight is never overwritten with a verdict or given an `Offer`. | "取消" loses the race: the card/offer appears anyway and the cancelled row changes behind the user's back. |
| `NoOfferForCancelled` | No active `Offer` exists for a commitment the user cancelled. | A cancelled follow-up keeps nagging from the island. |
| `AbortedStaysPending` | A gate aborted by suspend, global disable, or shutdown leaves the row `pending` (or later `cancelled`/`expired`); the abandoned verdict is never written. | Sleeping/reopening Wick silently resolves or offers stale material. |
| `BudgetBound` | Failed and successful gate calls both count; `attempts <= maxGateCallsPerDay` on every path. | Retry storms or repeated failures bypass the daily token cap. |
| `GateCallOnlyWhenAllowed` | No in-flight gate call survives disable, suspend, or shutdown (`gate ≠ idle` ⇒ enabled ∧ awake ∧ within cap). | Turning proactivity off or closing the lid still spends tokens in the background. |
| `OffersOnlyForOffered` | An active Offer always belongs to a commitment in `offered`. | UI/sweep sees an offer with no owning commitment, breaking invalidation and cancellation. |
| `NoDeadlock` | Every reachable state has a valid next step (structural). | The scheduler/module wedges and stops evaluating. |

**Current status (2026-12-19):** TLC checked 290 states and 1,091 steps; all seven invariants held. The chart draws 12 states / 31 arrows. Re-run after any covered-file change.

## Proven able to fail

Each property was exercised against a scratch copy of the model (never committed), at the same bounds:

- Remove the post-await `status == pending` guard in `GateOffers`/`GateResolved` → 4-step path: tick → gate starts → user cancels → `needs_offer`/`resolved`; `CancelledNeverOffered` and `NoOfferForCancelled` fail.
- Remove the `attempts < MaxCap` start guard → 5-step path: tick → gate fails → tick → gate starts; `BudgetBound` and `GateCallOnlyWhenAllowed` fail.
- Keep the gate active through `Suspend` (do not abort/idle it) → gate call while suspended; after wake a verdict writes an aborted commitment; `GateCallOnlyWhenAllowed` and `AbortedStaysPending` fail.
- Add an Offer without transitioning the commitment to `offered` → `OffersOnlyForOffered` fails on the first verdict.

When you change a guard, redo one of these breaks locally and confirm the matching invariant fails before trusting a green run.

## How to run

Run the `/statechart` skill on the model, config, and plain-English view in this directory:

- Model: `.agents/skills/proactivity-lifecycle/ProactivityLifecycle.tla`
- Config: `.agents/skills/proactivity-lifecycle/ProactivityLifecycle.cfg`
- View: `.agents/skills/proactivity-lifecycle/ProactivityLifecycle.view.mjs`

Always direct `/statechart` output to a scratch directory outside the repo so charts and reports stay out of `git status`. Read the resulting `report.md` and Mermaid chart to inspect either the passing state graph or the shortest counterexample path for each broken invariant.

## Model-to-code reading guide

| Model action | Real code step |
| --- | --- |
| `Tick` | `ProactivityScheduler.tick` → `listDueCommitments` → `#enqueue`; `gate = idle` is the serial queue |
| `MutedDrop` | `#commitmentDue` mute check, before `completeJson` |
| `CapDrop` | `#atDailyCap` → `daily_cap`, before `completeJson` |
| `StaleDrop` | a queued/evaluated row that is no longer `pending` → `deduplicated` |
| `Unreadable` | `after mute and expiry checks, !trigger.evidence.readable` → `unverifiable`, no model call, no budget spend |
| `StartGate` | `#recordAttempt()` then `await model.completeJson(..., usageTag: 'proactivity:gate')` |
| `GateResolved` / `GateOffers` / `GateUnverifiable` | post-await verdict writes; only while `status == pending` and `updatedAt` unchanged |
| `GateStale` | the post-await re-read finds a changed/cancelled row → `aborted`, no write |
| `GateFail` | `completeJson` rejects; attempt already counted; row stays `pending` |
| `Cancel` | `store.proactivity.cancelCommitment` (pending/offered → cancelled, terminal rows untouched) |
| `Disable` / `Enable` | `proactivityUpdateSettings` → `notifySuspend()` / `notifyUnlock()` |
| `Suspend` / `Unlock` / `Stop` | power `suspend`/`unlock`, `HostApp.shutdown()` → `ProactivityScheduler.stop()` |
| `MarkOverdue` / `Sweep` | clock crosses `expiresAt`; `#sweep` expires rows and withdraws bound offers with zero model calls |
| `Mute` / `ExpireMute` | matching `Mute Rule` active / expired or revoked (modeled as a boolean gate, not time math) |

`aborted` is a model-only history mark: `Suspend`/`Disable`/`Stop` add the in-flight commitment, and a later evaluation of any kind (`StartGate`, `Unreadable`) clears it. That is what lets `AbortedStaysPending` distinguish "aborted verdict written" from "a legitimate later retry changed the row".

## Reading results & updating the model

1. **Real bug vs. modeling error:**
   - Open the file and function named in the failing action's comment in `ProactivityLifecycle.tla` and trace the shortest path from `/statechart` one step per action.
   - If the real code allows the same sequence and outcome, it is a **real bug** — report it in the code's terms and never weaken an invariant to make TLC pass.
   - If the code has a guard the model omitted (or the model treats two code steps as one), fix the model, re-run, and note why it changed. The `Unreadable` retry path is a known example: an aborted mark must be cleared by any later evaluation that can write a verdict, not only by `StartGate`.
2. **When changing covered code intentionally:**
   - Update the matching action(s) so every atomic step matches the new code.
   - Run `/statechart`; confirm the expected invariants hold.
   - Remove the new guard in a scratch model copy and confirm the matching invariant fails (the sensitivity list above shows the four standard breaks).
   - Update the sync commit only after confirming the model describes the committed code.

## Scope, bounds & known exclusions

- **Bounds:** one representative `Commitment` (`Commitments = {"c1"}`; the model asserts this), `MaxCap = 1`, one in-flight gate slot, one offer set, one mute boolean. 290 states, 1,091 steps; a few seconds. Adding a second commitment requires generalizing the `status1`/`SetStatus` encoding first.
- **Not covered by this model:** deterministic `TaskSettled` offers, `ExternalFacts`, dedup/cooldown/`dismissOnce`/`ignore`/`accept`/`refine` offer responses, daily-cap rollover across UTC days, mute time math (24h expiry vs. revocation is a boolean here), SQLite transaction isolation / foreign-key checks / crash-durability, evidence file reads and MCP trust/poll paths, real macOS `powerMonitor` delivery, `ProactivityScheduler` external-source polling, and the island projector/UI.
- **Covered by tests, not this model:** `test/proactivity-module.test.ts`, `test/proactivity-scheduler.test.ts`, `test/proactivity-host-ipc.test.ts`, `test/proactivity-mcp-source.test.ts`, and `test/stage-c-integration.test.ts`.
