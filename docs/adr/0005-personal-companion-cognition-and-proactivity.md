---
status: accepted
---

# Local-First Personal Companion Architecture: Cognition, Idle Consolidation, and Three-Way Proactivity

> **Implementation status (2026-12-13)**: **Not yet implemented** — accepted architectural baseline (see [2026-12-13-walla-companion-architecture.md](../design/2026-12-13-walla-companion-architecture.md) and [tasks/todo.md](../../tasks/todo.md)). `src/` currently remains on Wave 1–4 (`SCHEMA_VERSION = 8`, single-slot background `Task`, reactive execution only). SQLite `v8 → v9+` migration and module implementation will enter via stage-scoped specs starting with Stage A (`CognitionModule`).

To evolve WALLA from a purely reactive desktop executor into a local-first personal companion that learns from collaboration without sacrificing privacy, predictability, or host trust boundaries, WALLA introduces three deep modules (`CognitionModule`, `ProactivityModule`, and `IslandSurfaceProjector`) alongside `Workbench`, governed by strict tri-separation of **Facts**, **Cognition**, and **Authorization**.

## Considered Options

- **Cloud-hosted 24/7 companion backend polling external inboxes (rejected)**: Requires users to hand OAuth tokens, mail/calendar data, and personal transcripts to a cloud service, creates server operating costs unsuitable for a personal open-source project, and loses native access to local codebases and desktop context.
- **Full-history vector RAG + open-ended sleep-time answer pre-computation (rejected)**: Naive RAG over uncurated transcripts causes over-personalization and high noise/token overhead; pre-computing answers to unpredictable open-ended personal queries wastes inference budget. Daily active cognition instead stays small, structured, and continuously consolidated.
- **Host-side regex/keyword classification for preference extraction and injection (rejected)**: Brittle against natural spoken phrasing and forces users to memorize rigid commands; natural-language judgment belongs to the main model behind host-validated Tools and bounded conditional context injection.
- **Standalone generic `SignalBus` event bus + `MemoryRepository` abstraction + shoehorning Cognition into `CapabilityAdapter` (rejected)**: Fails the deletion test and creates hypothetical single-adapter seams. `CapabilityAdapter` models external side-effecting capabilities (13 methods); SQLite `Store` is local-substitutable via in-memory SQLite in tests.
- **Blocking `Intervention` queue reused for proactive suggestions, or rigid single-card ceiling that drops extra items (rejected)**: Conflating optional offers with blocking approvals breaks user agency; dropping or hiding concurrent items breaks down once multi-task concurrency and MCP sources scale up.

## Consequences

- **Local-First & Electron-free core modules**:
  - `CognitionModule` and `ProactivityModule` live in `src/core/` with zero imports from `electron`, `src/electron/`, or `src/renderer/`. This makes them directly testable today and keeps future headless/self-hosted reuse possible without introducing speculative RPC seams now.
  - Explicit ports are introduced only where >= 2 real adapters exist (production + deterministic test): `ModelInferencePort`, `SystemPowerPort` (macOS `powerMonitor`), and `ClockPort`. `ProactiveSourceAdapter` opens in Stage C when external MCP sources join internal task sources. SQLite `Store` is used directly and tested with in-memory SQLite.
  - WALLA never wakes a sleeping Mac or fights macOS hardware lid-close sleep via `powerSaveBlocker`. Idle consolidation runs only when the device is awake, user idle/screen-locked, foreground work is absent, and new watermarked conversation delta exists; missed windows defer cleanly.
- **Deep `CognitionModule` (4-method external interface)**:
  - Exposes `buildTurnContext`, `applyUserAction`, `inspect`, and `consolidate(signal)` while hiding three isolated SQLite tables (`memory_items`, `attention_items`, `retraction_tombstones`) and Dreamer watermarks.
  - **Facts stay on `Task` / `Artifact`**: Task status and deliverables are never duplicated into memory tables.
  - **Locality**: Both in-conversation cognitive Tool calls and the Workbench「WALLA 眼中的我」panel write exclusively through `applyUserAction`, enforcing Zod `.strict()` validation, CAS versioning, `temporary > explicit > inferred` precedence, and automatic tombstone creation in one place.
  - **Dual-track learning**: Explicit user instructions and retractions apply immediately in-turn; idle `Dreamer` consolidation processes only post-watermark delta (0 model calls when unchanged), narrows over-generalized inferences using counter-examples, expires stale attentions, respects CAS & tombstones, and silently activates verified `inferred` items with transparent provenance and one-click revocation.
  - **Two-tier forgetting**: L1 default ("stop using") deletes active `MemoryItem`, writes `RetractionTombstone`, and injects a minimal per-session revocation guard via `buildTurnContext` to prevent assistant history echoes from re-biasing the model while honestly disclosing original transcripts remain; L2 performs explicit transcript deletion/context reset.
- **Deep `ProactivityModule` & Three-Way Proactivity Split**:
  - Strictly separates existing blocking **`Intervention`** (`InterventionCoordinator`), persisted one-off **`Commitment`** (survives restart; silently expires if macOS sleeps past validity; silently resolves if condition already cleared), and ephemeral **`Offer`** (actionable next step with evidence and expiry; `accept` returns a dispatch intent only and never bypasses host `Approval`).
  - Default shipping posture is **Tier A (Restrained Default)**: internal task/commitment triggers and wake-unlock handoff enabled by default; Dreamer casual-chat offer extraction and external MCP sources default off and opt-in per source.
  - All triggers pass deterministic host gates (source toggle, mute rules, dedupe/freshness/expiry) before any model call.
- **Pure `IslandSurfaceProjector` & Three-Tier Capacity**:
  - Unifies `DeliveryObserver` and `island-machine.ts` projection into a single pure function outputting `{ surface, priority, focusCard, pendingCount, groupedQueue }`.
  - Priority remains `desktop_control > stealth > voice_listening / drop_zone > input > approval > delivery > offer > live_tasks > hover_peek > idle`.
  - **Three-tier capacity**: automatic popup shows only the top `focusCard` + `+N` badge (retreating quietly to a subtle count indicator without dropping queued items); user click/expansion reveals the full `groupedQueue` (approvals / deliveries / offers) for non-FIFO selection; heavy evidence/artifacts open in Workbench. Same-source `delivery + offer` merges into one card.
- **User data isolation & roadmap alignment**:
  - `data/pi/*` and `usage_records` remain strictly preserved across all future migrations (`v8 → v9+`, adhering to `PRAGMA foreign_keys=OFF` outside transactions and `PRAGMA foreign_key_check`).
  - Execution order re-sequenced to: baseline settle → **Stage A** (`CognitionModule` +「WALLA 眼中的我」) → **Stage B** (local capability sandbox + Skill + MCP, formerly Wave 5) → **Stage C** (`ProactivityModule` + `IslandSurfaceProjector` + MCP signal sources) → **Stage D** (unlimited concurrency + `WALLA` rename + packaging, formerly Wave 6–7).
