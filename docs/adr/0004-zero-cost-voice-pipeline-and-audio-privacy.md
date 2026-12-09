---
status: accepted
---

# Zero-Cost Offline Voice Pipeline, Unified Host Audio, and Dual-Hotkey Routing

> **Implementation status (2026-12-07; amended 2026-12-08)**: Wave 2 landed in `src/`. The host-owned `VoiceService`, isolated `utilityProcess` `voice-worker` (`sherpa-onnx-node`), Swift Helper `native_speech` Tier 0 fallback, `data/voice-settings.json`, the「语音交互」settings page, macOS entitlements/usage descriptions, redacted `doctor` voice diagnostics and dual-theme `voice_listening` smoke coverage are implemented and verified. **Not yet implemented (deferred, seams kept)**: `Paraformer` streaming STT, Tier 2 optional cloud audio bypass, signed/notarized distribution, and real-model accuracy/audio-quality acceptance on physical devices (see [tasks/todo.md](../../tasks/todo.md)). **Landed in the pre-Wave-3 remediation pack (2026-12-08)**: macOS Hardened Runtime entitlements are now split into three minimal plists — `build/entitlements.mac.plist` (main `.app`: `device.audio-input` + `allow-jit` + `disable-library-validation`, `allow-unsigned-executable-memory` removed), `build/entitlements.mac.inherit.plist` (Electron child processes: `allow-jit` + `disable-library-validation` only, no microphone), and `build/entitlements.helper.plist` (`device.audio-input` only). `scripts/mac-sign.mjs` wraps electron-builder's `optionsForFile` so `Contents/Resources/native/walla-helper` is the only binary signed with the helper entitlements, while `identity: null` keeps local `package:dir` ad-hoc. `scripts/check-ui-guardrails.mjs` enforces the three-file split statically and `npm run package:smoke` drives the packaged helper + `sherpa-onnx-node` for real.

To deliver zero-cost, offline-first voice interaction for WALLA without loosening Renderer CSP (`connect-src 'none'`), exposing microphone APIs to the Renderer, or requiring macOS Accessibility/Input Monitoring permissions just to speak, Wave 2 adopts a **host-owned 3-tier voice pipeline** with **unified Swift Helper audio I/O**, **isolated `utilityProcess` local inference (`sherpa-onnx-node`)**, **split text vs. voice hotkeys**, and **strict zero-disk raw audio retention**.

## Considered Options

- **Single `Alt+Space` key handling text drawer + hands-free voice + push-to-talk (rejected)**: Supersedes the early unified-hotkey note in [ADR-0003](./0003-auto-context-and-desktop-control-boundary.md). Short-pressing one key cannot unambiguously mean both "open text drawer" and "toggle hands-free listening", and Electron's `globalShortcut` emits key-down only (no key-up), whereas listening for arbitrary combo key-up in macOS requires Accessibility/Input Monitoring permission.
- **Renderer `AudioWorklet` (`getUserMedia`) + `AudioContext` for Tier 1 alongside Swift `AVAudioEngine` for Tier 0 (rejected)**: Splits macOS microphone capture and playback across two runtimes and two permission subjects, forces `goallead://` to enable `supportFetchAPI: true` and Chromium session audio permission handlers, and risks background/non-focused transparent window audio throttling on the Dynamic Island.
- **Renderer WASM VAD / STT (`onnxruntime-web`) or reverse-engineered online TTS (`edge-tts`) (rejected)**: WASM requires loosening `src/electron/csp.mjs` (`'wasm-unsafe-eval'`, `blob:` workers, `connect-src`), while unofficial online TTS violates TOS, breaks offline use, and leaks user text/audio.
- **Bundling model weights inside `.dmg` or requiring paid cloud STT/TTS APIs (rejected)**: Inflates installer size by ~370 MB or breaks WALLA's zero-cost open-source onboarding.
- **Calling a second LLM turn to summarize replies for TTS (rejected)**: Adds token cost and latency before speech begins; deterministic host-side summary extraction keeps "echo voice with voice" instant and free.

## Consequences

- **Split hotkeys & permission-free Push-to-Talk**:
  - `Alt+Space` remains the global text drawer hotkey (`Home` / `Task` drawer).
  - A dedicated **voice hotkey** (macOS default: **Right `Option`** monitored by Swift Helper via `NSEvent.flagsChanged`, requiring no Accessibility/Input Monitoring permission) handles both **hold ≥ 300 ms = Push-to-Talk** (release to commit) and **short press = hands-free toggle** (1.2 s post-speech silence auto-stop, 60 s hard cap; `↑` commit early, `×`/`Esc` cancel).
  - Global voice hotkey always routes to **`Home`（WALLA · 专属对话）** so background context never hijacks casual requests; clicking the microphone button inside an explicitly targeted `Task` drawer or Main Workbench `Task` detail composer routes to that `Task`.
- **Unified macOS host audio I/O & zero `csp.mjs` relaxation**:
  - Swift Helper owns macOS microphone capture (`AVAudioEngine`, 16 kHz mono PCM) and audio playback (`AVSpeechSynthesizer` for Tier 0, `AVAudioPlayerNode` for Tier 1 PCM) behind `AudioCapturePort` / `AudioPlaybackPort` seams (injectable in headless/non-macOS tests).
  - `src/electron/csp.mjs` keeps `connect-src 'none'` and `script-src 'self'` unchanged; Renderer never calls `getUserMedia`.
  - Raw microphone PCM exists solely in memory during an active turn and is discarded immediately after transcription—never written to disk.
- **3-tier zero-cost engine & atomic model downloads**:
  - **Tier 0 (zero-download day-one fallback)**: macOS native `SpeechTranscriber` (macOS 26+) → `SFSpeechRecognizer` (on-device) + `AVSpeechSynthesizer`. First-run voice works immediately without blocking download modals.
  - **Tier 1 (Wave 2 primary offline engine)**: Dedicated Electron `utilityProcess` running `sherpa-onnx-node` (`Silero VAD` + `SenseVoice-small int8` STT + optional `Kokoro-82M v1.1-zh` TTS). Only the native runtime is unpacked via `asarUnpack`; model weights are downloaded on demand by the main process via `net.fetch` into `userData/data/models/voice/<modelId>/` with pinned SHA-256 verification, atomic temp-dir swap, automatic mirror fallback (official `k2-fsa/sherpa-onnx` GitHub Releases + `gh-proxy.com` CN mirror), cancellation, and one-click cleanup.
  - **Deferred seams**: `Paraformer` streaming STT and Tier 2 optional cloud audio bypass (`data/pi/auth.json`) stay out of Wave 2 implementation scope with clean manifest/adapter extension points.
- **Deterministic "echo voice with voice" & isolated settings**:
  - Only voice-initiated turns trigger TTS on completion; the host deterministically extracts 1–2 spoken sentences (~120 CJK chars, stripping code blocks/Markdown/URLs, falling back to a brief pointer for pure code/long reports). Any new voice press, island/mute click, or text submit interrupts playback immediately.
  - Preferences persist in `data/voice-settings.json` (`0o600` atomic write) under a new **「语音交互」** capability section in Settings (cross-linked with **「灵动岛与快捷键」**); SQLite stays at `user_version = 8` and `data/pi/` / `usage_records` remain untouched.
  - `electron-builder.yml` adds `NSMicrophoneUsageDescription`, `NSSpeechRecognitionUsageDescription`, and wires `entitlements` / `entitlementsInherit` / `sign: ./scripts/mac-sign.mjs` (three-way split, see the status note above) while keeping local `package:dir` ad-hoc (`identity: null`) unblocked.
