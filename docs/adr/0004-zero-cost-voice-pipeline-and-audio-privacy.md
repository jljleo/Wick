# Zero-Cost Offline Voice Pipeline, Unified Host Audio, and Split Hotkeys

WALLA keeps Renderer CSP locked (`connect-src 'none'`, no `getUserMedia`) and avoids paid cloud speech APIs by owning the entire voice pipeline in the host: **Swift Helper** unifies macOS audio capture/playback and provides **Tier 0** zero-download native speech fallback, while an isolated Electron `utilityProcess` runs **Tier 1** local `sherpa-onnx-node` models (`Silero VAD`, `SenseVoice-small int8`, optional `Kokoro` TTS) downloaded on demand with SHA-256 verification. Text (`Alt+Space`) and voice (macOS default Right `Option`: hold = push-to-talk, tap = hands-free) use separate hotkeys so short-press never conflicts.

## Considered Options

- **Single `Alt+Space` key for text drawer + hands-free + push-to-talk (dropped from early ADR-0003 draft)**: One short-press cannot unambiguously mean both "open text drawer" and "toggle hands-free listening", and Electron's `globalShortcut` emits key-down only.
- **Renderer `AudioWorklet` (`getUserMedia`) alongside Swift `AVAudioEngine`**: Splits microphone capture and TCC permissions across two runtimes, weakens custom protocol/CSP boundaries, and risks background throttling on the transparent Dynamic Island.
- **Renderer WASM inference (`onnxruntime-web`) or reverse-engineered online TTS (`edge-tts`)**: WASM loosens `src/electron/csp.mjs`, while unofficial online TTS breaks offline use, violates TOS, and leaks user audio/text.
- **Bundling ~370 MB of model weights inside the installer or requiring paid STT/TTS keys**: Bloats distribution or breaks zero-cost offline onboarding.
- **Second LLM turn to summarize replies for TTS**: Adds latency and token cost; deterministic host-side short-sentence extraction keeps voice replies instant and free.

## Consequences

- Raw microphone PCM stays strictly in memory for the active turn and is never written to disk; only voice-initiated turns trigger TTS.
- macOS Hardened Runtime entitlements are split three ways (main `.app`, Electron child processes without microphone, and `walla-helper` with microphone only).
- **Known trade-offs**:
  - While `NSEvent.flagsChanged` detects Right `Option` without Accessibility permission, cancelling `Right Option + <key>` combinations in other apps relies on a global `.keyDown` monitor that macOS only delivers with Accessibility/Input Monitoring permission—meaning combo misfires remain possible when that permission is absent.
  - Using a third-party CN GitHub proxy mirror (`gh-proxy.com`) protects integrity via pinned SHA-256 hashes, but remains availability-fragile compared to first-party mirrors or user-configurable endpoints.
