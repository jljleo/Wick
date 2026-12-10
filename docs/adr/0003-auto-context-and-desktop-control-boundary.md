---
status: accepted
---

# Auto-Context, Hybrid Desktop Control, Voice Privacy, and Guardrails

> **Implementation status**: **Wave 2–4 are all implemented in `src/`** (voice pipeline, `Home` / `web_fetch` / background `WALLA` Chrome Tab Group, vision-only catalog, silent trigger-time auto-context, L2.5/L3 hybrid desktop control, unified `Approval`, and 3-layer kill-switch/takeover). Remaining multi-wave milestones (`Folder Grant`/commands/MCP, unlimited concurrency, rename) live in Waves 5–7 of `tasks/todo.md`.

To let WALLA feel effortless as a universal personal assistant without compromising user privacy, browser isolation, or safety, WALLA v2 replaces explicit pre-capture friction and continuous desktop nagging with **vision-only model curation**, **trigger-time ephemeral auto-context**, **capability-tiered routing (L2 -> L2.5 -> L3)**, **lightweight 2-tier `Approval`**, **3-layer kill-switch/takeover**, and **zero-cost offline-first voice**.

## Considered Options

- **Always-on continuous screen recording / OCR daemon (rejected)**: Wastes battery/CPU, creates unacceptable privacy risk, and conflicts with macOS Screen Recording consent expectations.
- **Pure L3 pixel-coordinate clicking for all apps and web tasks (rejected)**: Brittle across DPI/theme/layout shifts, disrupts user foreground focus needlessly when read-only web fetch or Chrome Extension background execution suffices.
- **Bundling undocumented reverse-engineered online speech APIs or paid STT/TTS keys (rejected)**: Fragile, violates TOS, leaks voice audio off-device, and blocks offline / zero-cost onboarding.

## Consequences

- **Vision-only model catalog & trigger-time silent auto-context (zero persistent noise)**:
  - WALLA exposes only vision-capable models (`supportsImage === true`) in its catalog and model selectors so auto-context, L3 desktop control, and future voice screen annotation work uniformly without degraded text-only UX (while retaining the backend `supportsImage` guard in session execution as defense-in-depth).
  - No permanent "watching screen" status badge on the Dynamic Island.
  - Only when initiated from global surfaces (Dynamic Island text drawer or global voice hotkey; never auto-captured inside the main Workbench window), summon/voice-press records the last external frontmost app/window metadata with zero pixel capture, and actual **text submit or voice release** performs the single-shot context capture (app/window metadata via `NSWorkspace`/`AXUIElement` and a `ScreenCaptureKit` zero-flicker frame over pure-memory helper IPC, falling back to `desktopCapturer` on macOS <14). If the turn already carries explicit staged images or a future voice screen-annotation image, silent auto-capture yields automatically.
  - Auto-captured frames are always strictly ephemeral in memory and stripped prior to `session.jsonl` persistence (zero temp files on disk). Privacy control relies on the Settings auto-context toggle, ephemeral-only retention, and macOS native OS protections (`SecurityAgent` injection blocking and `kCGWindowSharingNone`) rather than complex custom password-field/blocklist heuristics in Wave 4.
- **Auto-routing hierarchy & Foreground Desktop Mutex**:
  - `CapabilityRouter` selects the least-intrusive path automatically: `Read-only public web fetch` > `Connected Chrome Extension` (invisible background execution inside an isolated `WALLA` Tab Group; stops/cleanups close **only** WALLA-created temporary tabs, never user tabs or browser process) > `L2.5 Structured Accessibility/URL Control` (`AXUIElement` / deep links) > `L3 Pixel GUI Input` (`CGEvent` + clipboard save/paste/restore for CJK input). Desktop control tools are exposed only to background `Task` runs, never directly to `Home`.
  - Foreground mouse/keyboard actions acquire a host-managed **Foreground Desktop Mutex** for the active manipulation span (releasing immediately on wait, idle, completion, or stop) so multiple background `Task`s never fight over the user's cursor or focus.
- **Lightweight 2-tier `Approval` & 3-layer Kill-Switch / Takeover**:
  - Routine reversible actions (app switching, normal navigation, drafting/typing) execute without modal interruption (guarded by kill-switch and takeover).
  - High-consequence external side effects (sending email/messages, payments/orders, destructive deletion/Trash, OS security/permission edits, and future Wave 5 local deletes/commands) block for per-action single-card FIFO `Approval` via the unified `InterventionCoordinator` `approval` channel (model-declared `requiresApproval` in Wave 4; never permanently exempted; automatically cancelled on app crash/restart rather than resumed).
  - Any active desktop control renders a prominent Priority-1 Dynamic Island stop banner (visible even over stealth, non-focus-stealing), arms a dynamic `Option+Esc` combo kill-switch via the unified host Hotkey Arbiter (falling back to `CommandOrControl+Shift+Escape` if occupied; on-demand `.defaultTap` + private `CGEventSource` tag so WALLA synthetic input does not trip its own detector or demand extra `Input Monitoring` permission), and immediately pauses into `needs_review` if human mouse/keyboard takeover is detected.
- **Open-source zero-cost voice pipeline**（详细工程边界已由 [ADR-0004](./0004-zero-cost-voice-pipeline-and-audio-privacy.md) 细化并取代早期单热键表述）:
  - Tier 0 macOS native speech (`SpeechTranscriber`/`SFSpeechRecognizer` + `AVSpeechSynthesizer`) provides zero-download fallback; Tier 1 downloads MIT/Apache local `sherpa-onnx-node` models inside isolated `utilityProcess` (`Silero VAD` + `SenseVoice-small int8` STT + optional `Kokoro-82M v1.1-zh` TTS) with HuggingFace/ModelScope fallback while preserving strict CSP (`connect-src 'none'` on Renderer).
  - Dual-hotkey entry (`Alt+Space` text drawer + dedicated voice hotkey, macOS default Right `Option` for hold push-to-talk / short-press hands-free; instant `×` cancel and `↑` commit), "echo voice with voice" short-sentence TTS restraint, and zero raw audio disk persistence.
