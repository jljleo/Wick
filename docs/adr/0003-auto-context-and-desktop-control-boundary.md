---
status: accepted
---

# Auto-Context, Hybrid Desktop Control, Voice Privacy, and Guardrails

> **Implementation status**: This ADR defines the **frozen WALLA v2 target architecture** scheduled across Waves 2–4 of `tasks/todo.md`. Production code in `src/` currently still runs Phase 2A manual look-screen and `BrowserBridge` automation; this ADR is not yet implemented in `src/`.

To let WALLA feel effortless as a universal personal assistant without compromising user privacy, browser isolation, or safety, WALLA v2 replaces explicit pre-capture friction and continuous desktop nagging with **trigger-time ephemeral auto-context**, **capability-tiered routing (L2 -> L2.5 -> L3)**, **2-tier `Approval`**, **3-layer kill-switch/takeover**, and **zero-cost offline-first voice**.

## Considered Options

- **Always-on continuous screen recording / OCR daemon (rejected)**: Wastes battery/CPU, creates unacceptable privacy risk, and conflicts with macOS Screen Recording consent expectations.
- **Pure L3 pixel-coordinate clicking for all apps and web tasks (rejected)**: Brittle across DPI/theme/layout shifts, disrupts user foreground focus needlessly when read-only web fetch or Chrome Extension background execution suffices.
- **Bundling undocumented reverse-engineered online speech APIs or paid STT/TTS keys (rejected)**: Fragile, violates TOS, leaks voice audio off-device, and blocks offline / zero-cost onboarding.

## Consequences

- **Trigger-time silent auto-context (zero persistent noise)**:
  - No permanent "watching screen" status badge on the Dynamic Island.
  - Only when the user triggers a request (text submit or voice release in global `Home`), the host captures a single-shot context bundle (active app/window title, accessibility/URL metadata via `NSWorkspace` / `AXUIElement`, and `ScreenCaptureKit` zero-flicker frame with self-window `setOpacity(0)` avoidance).
  - Best-effort sensitive window / secure password-field masking is enforced in the host before image projection; ephemeral screen frames exist solely in the active `Run` payload and are stripped prior to `session.jsonl` persistence (preserving non-visual model guard). Users keep explicit opt-out / single-window override controls in Settings.
- **Auto-routing hierarchy & Foreground Desktop Mutex**:
  - `CapabilityRouter` selects the least-intrusive path automatically: `Read-only public web fetch` > `Connected Chrome Extension` (invisible background execution inside an isolated `WALLA` Tab Group; stops/cleanups close **only** WALLA-created temporary tabs, never user tabs or browser process) > `L2.5 Structured Accessibility/URL Control` (`AXUIElement` / deep links) > `L3 Pixel GUI Input` (`CGEvent` + clipboard save/paste/restore for CJK input).
  - Foreground mouse/keyboard actions acquire a host-managed **Foreground Desktop Mutex** so multiple background `Task`s never fight over the user's cursor or focus.
- **Simplified 2-tier `Approval` & 3-layer Kill-Switch / Takeover**:
  - Routine reversible local read/navigation executes without modal interruption (governed by `Folder Grant` / `ADR-0002`).
  - High-consequence external side effects (sending email/messages, payments/orders, destructive deletion/Trash, OS security/permission edits, untrusted commands) always block for per-action single-card FIFO `Approval`.
  - Any active desktop control renders a prominent Dynamic Island stop banner, arms a dynamic `Option+Esc` combo kill-switch (on-demand `.defaultTap` + private `CGEventSource` tag so WALLA synthetic input does not trip its own detector or demand extra `Input Monitoring` permission), and immediately pauses into `needs_review` if human mouse/keyboard takeover is detected.
- **Open-source zero-cost voice pipeline**（详细工程边界已由 [ADR-0004](./0004-zero-cost-voice-pipeline-and-audio-privacy.md) 细化并取代早期单热键表述）:
  - Tier 0 macOS native speech (`SpeechTranscriber`/`SFSpeechRecognizer` + `AVSpeechSynthesizer`) provides zero-download fallback; Tier 1 downloads MIT/Apache local `sherpa-onnx-node` models inside isolated `utilityProcess` (`Silero VAD` + `SenseVoice-small int8` STT + optional `Kokoro-82M v1.1-zh` TTS) with HuggingFace/ModelScope fallback while preserving strict CSP (`connect-src 'none'` on Renderer).
  - Dual-hotkey entry (`Alt+Space` text drawer + dedicated voice hotkey, macOS default Right `Option` for hold push-to-talk / short-press hands-free; instant `×` cancel and `↑` commit), "echo voice with voice" short-sentence TTS restraint, and zero raw audio disk persistence.
