---------------------------- MODULE ProactivityLifecycle ----------------------------
EXTENDS Naturals, FiniteSets

\* Bounded model of WALLA's Stage C proactivity gate lifecycle:
\*   - src/core/proactivity-module.ts (evaluateTrigger, #commitmentDue, #sweep)
\*   - src/storage/proactivity-store.ts (cancelCommitment, updateCommitmentStatus, insertOffer)
\*   - src/electron/proactivity-scheduler.ts (tick, notifyUnlock, notifySuspend, stop, #ensureDrain)
\*   - src/electron/host-app.ts (proactivityUpdateSettings disable/enable, #closeResources shutdown order)
\*
\* One representative one-off Commitment, one serial gate slot, one daily attempt budget slot.

CONSTANTS
  Commitments,   \* one representative id, e.g. {"c1"}
  MaxCap         \* daily gate attempt cap, e.g. 1

ASSUME Commitments = {"c1"}

VARIABLES
  settings,      \* "enabled" | "disabled"   (data/proactivity-settings.json enabled)
  power,         \* "awake" | "suspended" | "stopped"
  gate,          \* "idle" | c               (one in-flight ModelInferencePort call)
  queued,        \* subset of Commitments     (ProactivityScheduler #jobs)
  attempts,      \* 0..MaxCap                 (cognition_meta proactivity:gate-budget)
  status1,       \* commitment status for "c1"
  offers,        \* subset of Commitments with an active proactive_offers row
  muted,         \* BOOLEAN                  (matching Mute Rule active)
  overdue,       \* subset of Commitments     (expiresAt passed while still open)
  aborted,       \* subset of Commitments     (a gate call for c was aborted; cleared by retry)
  wasCancelled   \* subset of Commitments     (user cancelled c at least once)

Statuses == {"pending", "resolved", "offered", "unverifiable", "expired", "cancelled"}

vars == <<settings, power, gate, queued, attempts, status1, offers, muted, overdue, aborted, wasCancelled>>

Status(c) == IF c = "c1" THEN status1 ELSE "pending"

SetStatus(c, value) ==
  /\ status1' = IF c = "c1" THEN value ELSE status1

Init ==
  /\ settings = "enabled"
  /\ power = "awake"
  /\ gate = "idle"
  /\ queued = {}
  /\ attempts = 0
  /\ status1 = "pending"
  /\ offers = {}
  /\ muted = FALSE
  /\ overdue = {}
  /\ aborted = {}
  /\ wasCancelled = {}

\* ProactivityScheduler.tick: due, non-overdue pending commitments enter the single queue.
Tick ==
  /\ settings = "enabled"
  /\ power = "awake"
  /\ gate = "idle"
  /\ \E c \in Commitments :
       /\ Status(c) = "pending"
       /\ c \notin queued
       /\ c \notin overdue
       /\ queued' = queued \cup {c}
  /\ UNCHANGED <<settings, power, gate, attempts, status1, offers, muted, overdue, aborted, wasCancelled>>

\* Gate 1 (mute) and the daily-cap check drop queued work before completeJson.
MutedDrop ==
  /\ muted
  /\ \E c \in queued : queued' = queued \ {c}
  /\ UNCHANGED <<settings, power, gate, attempts, status1, offers, muted, overdue, aborted, wasCancelled>>

CapDrop ==
  /\ attempts >= MaxCap
  /\ \E c \in queued : queued' = queued \ {c}
  /\ UNCHANGED <<settings, power, gate, attempts, status1, offers, muted, overdue, aborted, wasCancelled>>

StaleDrop ==
  /\ \E c \in queued :
       /\ Status(c) /= "pending"
       /\ queued' = queued \ {c}
  /\ UNCHANGED <<settings, power, gate, attempts, status1, offers, muted, overdue, aborted, wasCancelled>>

\* #commitmentDue records the attempt before awaiting completeJson; a retry clears the abort mark.
\* Evidence collection fails (missing file/denied path/MCP unavailable): mark unverifiable, no model call.
Unreadable ==
  /\ settings = "enabled"
  /\ power = "awake"
  /\ gate = "idle"
  /\ ~muted
  /\ \E c \in queued :
       /\ Status(c) = "pending"
       /\ c \notin overdue
       /\ SetStatus(c, "unverifiable")
       /\ queued' = queued \ {c}
       /\ aborted' = aborted \ {c}
  /\ UNCHANGED <<settings, power, gate, attempts, offers, muted, overdue, wasCancelled>>

StartGate ==
  /\ settings = "enabled"
  /\ power = "awake"
  /\ gate = "idle"
  /\ ~muted
  /\ attempts < MaxCap
  /\ \E c \in queued :
       /\ Status(c) = "pending"
       /\ c \notin overdue
       /\ gate' = c
       /\ queued' = queued \ {c}
       /\ attempts' = attempts + 1
       /\ aborted' = aborted \ {c}
  /\ UNCHANGED <<settings, power, status1, offers, muted, overdue, wasCancelled>>

\* Post-await verdicts: only write while the commitment is still pending (the stale-state guard).
GateResolved ==
  /\ gate /= "idle"
  /\ settings = "enabled" /\ power = "awake"
  /\ Status(gate) = "pending"
  /\ SetStatus(gate, "resolved")
  /\ gate' = "idle"
  /\ offers' = offers
  /\ UNCHANGED <<settings, power, queued, attempts, muted, overdue, aborted, wasCancelled>>

GateOffers ==
  /\ gate /= "idle"
  /\ settings = "enabled" /\ power = "awake"
  /\ Status(gate) = "pending"
  /\ SetStatus(gate, "offered")
  /\ gate' = "idle"
  /\ offers' = offers \cup {gate}
  /\ UNCHANGED <<settings, power, queued, attempts, muted, overdue, aborted, wasCancelled>>

GateUnverifiable ==
  /\ gate /= "idle"
  /\ settings = "enabled" /\ power = "awake"
  /\ Status(gate) = "pending"
  /\ SetStatus(gate, "unverifiable")
  /\ gate' = "idle"
  /\ offers' = offers
  /\ UNCHANGED <<settings, power, queued, attempts, muted, overdue, aborted, wasCancelled>>

\* The user cancelled (or a sweep expired) the commitment while inference was in flight.
GateStale ==
  /\ gate /= "idle"
  /\ settings = "enabled" /\ power = "awake"
  /\ Status(gate) /= "pending"
  /\ gate' = "idle"
  /\ UNCHANGED <<settings, power, queued, attempts, status1, offers, muted, overdue, aborted, wasCancelled>>

\* A failed model call leaves the commitment pending; the attempt already counts against the budget.
GateFail ==
  /\ gate /= "idle"
  /\ gate' = "idle"
  /\ UNCHANGED <<settings, power, queued, attempts, status1, offers, muted, overdue, aborted, wasCancelled>>

\* proactivity:commitment:cancel / store.cancelCommitment: pending or offered only, terminal otherwise.
Cancel ==
  /\ power /= "stopped"
  /\ \E c \in Commitments :
       /\ Status(c) \in {"pending", "offered"}
       /\ SetStatus(c, "cancelled")
       /\ offers' = offers \ {c}
       /\ wasCancelled' = wasCancelled \cup {c}
       /\ queued' = queued \ {c}
  /\ UNCHANGED <<settings, power, gate, attempts, muted, overdue, aborted>>

\* Host settings enable/disable; disable maps to ProactivityScheduler.notifySuspend (abort + drop queue).
Disable ==
  /\ power /= "stopped"
  /\ settings = "enabled"
  /\ settings' = "disabled"
  /\ queued' = {}
  /\ gate' = "idle"
  /\ aborted' = IF gate = "idle" THEN aborted ELSE aborted \cup {gate}
  /\ UNCHANGED <<power, attempts, status1, offers, muted, overdue, wasCancelled>>

Enable ==
  /\ power /= "stopped"
  /\ settings = "disabled"
  /\ settings' = "enabled"
  /\ UNCHANGED <<power, gate, queued, attempts, status1, offers, muted, overdue, aborted, wasCancelled>>

\* macOS suspend / HostApp shutdown abort the in-flight gate and drop queued work.
Suspend ==
  /\ power = "awake"
  /\ power' = "suspended"
  /\ queued' = {}
  /\ gate' = "idle"
  /\ aborted' = IF gate = "idle" THEN aborted ELSE aborted \cup {gate}
  /\ UNCHANGED <<settings, attempts, status1, offers, muted, overdue, wasCancelled>>

Unlock ==
  /\ power = "suspended"
  /\ power' = "awake"
  /\ UNCHANGED <<settings, gate, queued, attempts, status1, offers, muted, overdue, aborted, wasCancelled>>

Stop ==
  /\ power /= "stopped"
  /\ power' = "stopped"
  /\ queued' = {}
  /\ gate' = "idle"
  /\ aborted' = IF gate = "idle" THEN aborted ELSE aborted \cup {gate}
  /\ UNCHANGED <<settings, attempts, status1, offers, muted, overdue, wasCancelled>>

\* Clock crosses checkAt/expiresAt. listDueCommitments stops returning an overdue window.
MarkOverdue ==
  /\ power /= "stopped"
  /\ \E c \in Commitments :
       /\ Status(c) \in {"pending", "offered"}
       /\ c \notin overdue
       /\ overdue' = overdue \cup {c}
  /\ UNCHANGED <<settings, power, gate, queued, attempts, status1, offers, muted, aborted, wasCancelled>>

\* SystemUnlocked / startup sweep: zero model calls, zero attempt-budget spend.
Sweep ==
  /\ settings = "enabled"
  /\ power = "awake"
  /\ gate = "idle"
  /\ \E c \in overdue :
       /\ \/ (Status(c) = "pending" /\ SetStatus(c, "expired") /\ offers' = offers)
          \/ (Status(c) = "offered" /\ SetStatus(c, "expired") /\ offers' = offers \ {c})
  /\ gate' = "idle"
  /\ queued' = queued
  /\ UNCHANGED <<settings, power, attempts, muted, overdue, aborted, wasCancelled>>

Mute ==
  /\ power /= "stopped"
  /\ ~muted
  /\ muted' = TRUE
  /\ UNCHANGED <<settings, power, gate, queued, attempts, status1, offers, overdue, aborted, wasCancelled>>

ExpireMute ==
  /\ power /= "stopped"
  /\ muted
  /\ muted' = FALSE
  /\ UNCHANGED <<settings, power, gate, queued, attempts, status1, offers, overdue, aborted, wasCancelled>>

Done ==
  /\ power = "stopped"
  /\ gate = "idle"
  /\ queued = {}
  /\ UNCHANGED vars

Next ==
  \/ Tick
  \/ MutedDrop
  \/ CapDrop
  \/ StaleDrop
  \/ Unreadable
  \/ StartGate
  \/ GateResolved
  \/ GateOffers
  \/ GateUnverifiable
  \/ GateStale
  \/ GateFail
  \/ Cancel
  \/ Disable
  \/ Enable
  \/ Suspend
  \/ Unlock
  \/ Stop
  \/ MarkOverdue
  \/ Sweep
  \/ Mute
  \/ ExpireMute
  \/ Done

Spec == Init /\ [][Next]_vars

\* A cancelled commitment is never overwritten or given an offer.
CancelledNeverOffered ==
  \A c \in wasCancelled : Status(c) = "cancelled" /\ c \notin offers

NoOfferForCancelled ==
  \A c \in offers : c \notin wasCancelled

\* A gate aborted by suspend/disable/shutdown leaves the row pending (or later cancelled/expired);
\* it must never write the pre-abort verdict. A legitimate retry clears the mark in StartGate.
AbortedStaysPending ==
  \A c \in aborted : Status(c) \in {"pending", "cancelled", "expired"}

\* Failed calls count against the attempt budget; no path exceeds the daily cap.
BudgetBound == attempts <= MaxCap

\* No in-flight gate call survives disable, suspend, or shutdown.
GateCallOnlyWhenAllowed ==
  gate = "idle" \/ (settings = "enabled" /\ power = "awake" /\ attempts <= MaxCap)

\* An active offer always belongs to an offered commitment.
OffersOnlyForOffered ==
  \A c \in offers : Status(c) = "offered"

================================================================================
