---------------------------- MODULE CognitionDreamer ----------------------------
EXTENDS Naturals

\* Bounded model of Wick's Stage A Memory & Dreamer concurrency protocol:
\*   - src/core/cognition-module.ts (applyUserAction, consolidate, #commit, #recordFailure)
\*   - src/storage/cognition-store.ts (upsertMemory, markMemoryRetractedWithTombstone, findTombstone)
\*   - src/electron/cognition-scheduler.ts (check, triggerManual, notifyUserActive, notifySuspend, stop)
\*   - src/electron/host-app.ts (cognition.updateSettings)
\*
\* One representative topic slot with bounded version, day, daily cap, and message delta.

CONSTANTS
  MaxVersion,
  MaxDay,
  MaxCap,
  MaxMsg

VARIABLES
  memState,                  \* "none" | "inferred" | "explicit" | "retracted"
  memVersion,                \* 0..MaxVersion (memory_items.version)
  tombstone,                 \* BOOLEAN (retraction_tombstones has topic fingerprint)
  enabled,                   \* BOOLEAN (settings.enabled /\ settings.dreamerEnabled)
  dreamPhase,                \* "idle" | "inferring" (CognitionIdleScheduler.#running)
  dreamAborted,              \* BOOLEAN (AbortController.signal.aborted)
  dreamManual,               \* BOOLEAN (options.manual)
  dreamTarget,               \* "add" | "narrow" (Dreamer candidate action)
  dreamSnapVersion,          \* 0..MaxVersion (candidate.expectedVersion from pre-inference snapshot)
  day,                       \* 1..MaxDay (ClockPort.now() UTC day)
  metaDay,                   \* 0..MaxDay (cognition_meta['dreamer'].day)
  dreamsToday,               \* 0..MaxCap (cognition_meta['dreamer'].dreamsToday)
  failedToday,               \* 0..MaxCap (cognition_meta['dreamer'].failedAttemptsToday)
  watermark,                 \* 0..MaxMsg (cognition_meta['dreamer'].watermarkRowId)
  \* Observer flags set only on the transition that violates a user promise:
  overwroteExplicit,
  resurrectedTombstone,
  committedAfterAbort,
  committedWhileDisabled,
  priorDayQuotaCarried

vars == <<
  memState, memVersion, tombstone, enabled,
  dreamPhase, dreamAborted, dreamManual, dreamTarget, dreamSnapVersion,
  day, metaDay, dreamsToday, failedToday, watermark,
  overwroteExplicit, resurrectedTombstone, committedAfterAbort,
  committedWhileDisabled, priorDayQuotaCarried
>>

Min(a, b) == IF a < b THEN a ELSE b

ClearObservers ==
  /\ overwroteExplicit' = FALSE
  /\ resurrectedTombstone' = FALSE
  /\ committedAfterAbort' = FALSE
  /\ committedWhileDisabled' = FALSE
  /\ priorDayQuotaCarried' = FALSE

Init ==
  /\ memState = "none"
  /\ memVersion = 0
  /\ tombstone = FALSE
  /\ enabled = TRUE
  /\ dreamPhase = "idle"
  /\ dreamAborted = FALSE
  /\ dreamManual = FALSE
  /\ dreamTarget = "add"
  /\ dreamSnapVersion = 0
  /\ day = 1
  /\ metaDay = 0
  /\ dreamsToday = 0
  /\ failedToday = 0
  /\ watermark = 0
  /\ overwroteExplicit = FALSE
  /\ resurrectedTombstone = FALSE
  /\ committedAfterAbort = FALSE
  /\ committedWhileDisabled = FALSE
  /\ priorDayQuotaCarried = FALSE

\* src/core/cognition-module.ts — applyUserAction, case 'remember'
\* Explicit user re-add clears any prior L1 tombstone for the same topic in one transaction.
UserRemember ==
  /\ enabled = TRUE
  /\ memState /= "explicit"
  /\ memVersion < MaxVersion
  /\ memState' = "explicit"
  /\ memVersion' = memVersion + 1
  /\ tombstone' = FALSE
  /\ UNCHANGED <<enabled, dreamPhase, dreamAborted, dreamManual, dreamTarget, dreamSnapVersion,
                 day, metaDay, dreamsToday, failedToday, watermark>>
  /\ ClearObservers

\* src/core/cognition-module.ts — applyUserAction, case 'correct'
\* Promotes inferred to explicit (or updates explicit) with CAS version bump.
UserCorrect ==
  /\ enabled = TRUE
  /\ memState \in {"inferred", "explicit"}
  /\ memVersion < MaxVersion
  /\ memState' = "explicit"
  /\ memVersion' = memVersion + 1
  /\ UNCHANGED <<tombstone, enabled, dreamPhase, dreamAborted, dreamManual, dreamTarget, dreamSnapVersion,
                 day, metaDay, dreamsToday, failedToday, watermark>>
  /\ ClearObservers

\* src/core/cognition-module.ts — applyUserAction, case 'retract'
\* Atomically marks memory retracted and writes tombstone (markMemoryRetractedWithTombstone).
UserRetract ==
  /\ enabled = TRUE
  /\ memState \in {"inferred", "explicit"}
  /\ memVersion < MaxVersion
  /\ memState' = "retracted"
  /\ memVersion' = memVersion + 1
  /\ tombstone' = TRUE
  /\ UNCHANGED <<enabled, dreamPhase, dreamAborted, dreamManual, dreamTarget, dreamSnapVersion,
                 day, metaDay, dreamsToday, failedToday, watermark>>
  /\ ClearObservers

\* src/electron/host-app.ts — cognition.updateSettings assigns #cognitionSettings
\* Updates #cognitionSettings without aborting an in-flight CognitionIdleScheduler run.
UserToggleEnabled ==
  /\ enabled' = ~enabled
  /\ UNCHANGED <<memState, memVersion, tombstone, dreamPhase, dreamAborted, dreamManual,
                 dreamTarget, dreamSnapVersion, day, metaDay, dreamsToday, failedToday, watermark>>
  /\ ClearObservers

\* CognitionIdleScheduler.check + consolidate(signal, {manual: false})
\* src/electron/cognition-scheduler.ts check → src/core/cognition-module.ts consolidate
StartAutoDream ==
  /\ dreamPhase = "idle"
  /\ enabled = TRUE
  /\ watermark < MaxMsg
  /\ ~(metaDay = day /\ dreamsToday + failedToday >= MaxCap)
  /\ dreamPhase' = "inferring"
  /\ dreamAborted' = FALSE
  /\ dreamManual' = FALSE
  /\ \/ /\ dreamTarget' = "add"
        /\ dreamSnapVersion' = 0
     \/ /\ memState = "inferred"
        /\ dreamTarget' = "narrow"
        /\ dreamSnapVersion' = memVersion
  /\ UNCHANGED <<memState, memVersion, tombstone, enabled, day, metaDay, dreamsToday, failedToday, watermark>>
  /\ ClearObservers

\* CognitionIdleScheduler.triggerManual + consolidate(signal, {manual: true})
\* src/electron/cognition-scheduler.ts — triggerManual bypasses the daily cap
StartManualDream ==
  /\ dreamPhase = "idle"
  /\ enabled = TRUE
  /\ watermark < MaxMsg
  /\ dreamPhase' = "inferring"
  /\ dreamAborted' = FALSE
  /\ dreamManual' = TRUE
  /\ \/ /\ dreamTarget' = "add"
        /\ dreamSnapVersion' = 0
     \/ /\ memState = "inferred"
        /\ dreamTarget' = "narrow"
        /\ dreamSnapVersion' = memVersion
  /\ UNCHANGED <<memState, memVersion, tombstone, enabled, day, metaDay, dreamsToday, failedToday, watermark>>
  /\ ClearObservers

\* src/electron/cognition-scheduler.ts — notifyUserActive / notifySuspend / stop
InterruptDream ==
  /\ dreamPhase = "inferring"
  /\ dreamAborted = FALSE
  /\ dreamAborted' = TRUE
  /\ UNCHANGED <<memState, memVersion, tombstone, enabled, dreamPhase, dreamManual,
                 dreamTarget, dreamSnapVersion, day, metaDay, dreamsToday, failedToday, watermark>>
  /\ ClearObservers

\* src/core/cognition-module.ts — consolidate checks signal.aborted after completeJson
DreamFinishAborted ==
  /\ dreamPhase = "inferring"
  /\ dreamAborted = TRUE
  /\ dreamPhase' = "idle"
  /\ dreamAborted' = FALSE
  /\ UNCHANGED <<memState, memVersion, tombstone, enabled, dreamManual, dreamTarget, dreamSnapVersion,
                 day, metaDay, dreamsToday, failedToday, watermark>>
  /\ ClearObservers

\* src/core/cognition-module.ts — consolidate calls #recordFailure
\* Mirrors exact code: sets day=today, resets dreamsToday to 0 on a new day,
\* and sets failedAttemptsToday=(same day ? +1 : 1).
DreamFinishFailed ==
  /\ dreamPhase = "inferring"
  /\ dreamAborted = FALSE
  /\ dreamPhase' = "idle"
  /\ metaDay' = day
  /\ failedToday' = IF metaDay = day THEN Min(failedToday + 1, MaxCap) ELSE 1
  /\ dreamsToday' = IF metaDay = day THEN dreamsToday ELSE 0
  /\ overwroteExplicit' = FALSE
  /\ resurrectedTombstone' = FALSE
  /\ committedAfterAbort' = FALSE
  /\ committedWhileDisabled' = FALSE
  /\ priorDayQuotaCarried' = (metaDay /= 0 /\ metaDay /= day /\ dreamsToday' > 0)
  /\ UNCHANGED <<memState, memVersion, tombstone, enabled, dreamAborted, dreamManual,
                 dreamTarget, dreamSnapVersion, day, watermark>>

\* src/core/cognition-module.ts — consolidate checks settings before #commit
\* Mirrors exact code:
\*   - re-reads settings after the await; a disabled toggle blocks the commit
\*   - checks tombstone via indexed findTombstone(fp)
\*   - for narrow, checks target.origin === 'inferred' && target.version === expectedVersion
\*   - on a new UTC day, resets dreamsToday to 1 and failedAttemptsToday to 0
DreamCommit ==
  /\ dreamPhase = "inferring"
  /\ dreamAborted = FALSE
  /\ enabled
  /\ LET canAdd ==
           /\ dreamTarget = "add"
           /\ ~tombstone
           /\ memState \in {"none", "retracted"}
           /\ memVersion < MaxVersion
         canNarrow ==
           /\ dreamTarget = "narrow"
           /\ ~tombstone
           /\ memState = "inferred"
           /\ memVersion = dreamSnapVersion
           /\ memVersion < MaxVersion
         didMutate == canAdd \/ canNarrow
         isConflict ==
           /\ dreamTarget = "narrow"
           /\ ~tombstone
           /\ ~(memState = "inferred" /\ memVersion = dreamSnapVersion)
         statusCommitted == ~isConflict
         countsAutomatic == statusCommitted /\ ~dreamManual
     IN
     /\ dreamPhase' = "idle"
     /\ IF didMutate
        THEN /\ memState' = "inferred"
             /\ memVersion' = memVersion + 1
        ELSE UNCHANGED <<memState, memVersion>>
     /\ watermark' = Min(watermark + 1, MaxMsg)
     /\ metaDay' = IF countsAutomatic \/ metaDay /= day THEN day ELSE metaDay
     /\ dreamsToday' = IF countsAutomatic
                       THEN (IF metaDay = day THEN Min(dreamsToday + 1, MaxCap) ELSE 1)
                       ELSE (IF metaDay = day THEN dreamsToday ELSE 0)
     /\ failedToday' = IF metaDay = day THEN failedToday ELSE 0
     /\ overwroteExplicit' = (didMutate /\ memState = "explicit")
     /\ resurrectedTombstone' = (didMutate /\ tombstone)
     /\ committedAfterAbort' = (didMutate /\ dreamAborted)
     /\ committedWhileDisabled' = (didMutate /\ ~enabled)
     /\ priorDayQuotaCarried' = (metaDay /= 0 /\ metaDay /= day
                                 /\ (failedToday' > 0 \/ (~countsAutomatic /\ dreamsToday' > 0)))
     /\ UNCHANGED <<tombstone, enabled, dreamAborted, dreamManual, dreamTarget, dreamSnapVersion, day>>

\* Clock moves to next UTC day
NextDay ==
  /\ day < MaxDay
  /\ day' = day + 1
  /\ UNCHANGED <<memState, memVersion, tombstone, enabled, dreamPhase, dreamAborted, dreamManual,
                 dreamTarget, dreamSnapVersion, metaDay, dreamsToday, failedToday, watermark>>
  /\ ClearObservers

\* Terminal stutter so valid finished states do not trigger deadlock
Done ==
  /\ dreamPhase = "idle"
  /\ watermark = MaxMsg
  /\ day = MaxDay
  /\ UNCHANGED vars

Next ==
  \/ UserRemember
  \/ UserCorrect
  \/ UserRetract
  \/ UserToggleEnabled
  \/ StartAutoDream
  \/ StartManualDream
  \/ InterruptDream
  \/ DreamFinishAborted
  \/ DreamFinishFailed
  \/ DreamCommit
  \/ NextDay
  \/ Done

Spec == Init /\ [][Next]_vars

\* ---------------- Invariants (user promises) ----------------

ExplicitNeverOverwritten == ~overwroteExplicit
TombstoneNeverResurrected == ~resurrectedTombstone
AbortedDreamWritesNothing == ~committedAfterAbort
DisabledDreamerNeverCommits == ~committedWhileDisabled
DailyBudgetResetsAcrossDays == ~priorDayQuotaCarried

=============================================================================
