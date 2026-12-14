# Local-First Personal Companion: Cognition, Idle Dreamer, and Three-Way Proactivity

WALLA evolves into a local-first personal companion via three deep modules—`CognitionModule` and `ProactivityModule` in Electron-free `src/core/`, plus a pure `IslandSurfaceProjector`—enforcing tri-separation of **Facts** (`Task`/`Artifact`), **Cognition** (`Memory`/`Attention`/`RetractionTombstone`), and **Authorization** (`Approval`). Explicit preferences apply immediately in-turn through one unified write entry, idle `Dreamer` consolidates only post-watermark conversation deltas without ever blocking macOS sleep, and proactivity strictly separates blocking `Intervention`, persisted one-off `Commitment`, and ignorable `Offer` while replacing the single-card island ceiling with three-tier capacity (`focusCard` + `+N` badge + expandable non-FIFO `groupedQueue`).

## Considered Options

- **Cloud-hosted 24/7 companion backend**: Forces users to surrender personal transcripts and OAuth tokens to a cloud service, adds ongoing server cost, and loses direct local desktop/codebase access.
- **Full-history vector RAG + open-ended sleep-time answer pre-computation**: Naive RAG over uncurated transcripts causes noise and over-personalization; pre-computing open-ended answers wastes tokens.
- **Host-side regex/keyword preference extraction**: Brittle against natural speech and forces rigid command memorization.
- **Generic `SignalBus`, `MemoryRepository` abstraction, or shoehorning Cognition into `CapabilityAdapter`**: Adds speculative single-adapter seams; SQLite `Store` is directly testable in memory, and ports exist only where >=2 real adapters exist (`ModelInferencePort`, `SystemPowerPort`, `ClockPort`).
- **Reusing blocking `Intervention` for proactive offers or keeping ADR-0001's rigid single-card FIFO ceiling (dropped)**: Conflates optional offers with mandatory approvals and hides/drops concurrent items once multi-task and MCP sources scale up.

## Consequences

- `src/core/` stays free of `electron` and `src/renderer/` imports, and `powerSaveBlocker` is disallowed everywhere so WALLA never fights macOS lid-close sleep.
- `data/pi/*` and `usage_records` remain strictly untouched across additive SQLite migrations (`v8 → v9+`).
- **Known trade-offs**:
  - L1 `RetractionTombstone` host enforcement relies on normalized text fingerprints (`topicFingerprint`), which catches exact/punctuation-variant duplicates but relies on Dreamer prompt compliance to block semantically rephrased revivals.
  - Deleting the task/session containing the latest `watermarkMessageId` resets the Dreamer cursor to `0` so reused SQLite rowids are not skipped, which can cause a full re-scan of remaining historical messages.
