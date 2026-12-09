# Slice 06: Screen, Voice & macOS Native Helper
Revision: 0eba8ad

## File Coverage
| File | Total Lines Read | Status | Brief Note |
| --- | --- | --- | --- |
| `src/screen/screen-capability.ts` | 375 | 2 findings | Magic-byte, `0o600`, `realpath`, 32 MiB, zero `electron` imports OK; `consumeForRun`/`restoreOnAbort` race & `dispose()` unwired |
| `src/screen/screen-contract.ts` | 65 | OK | All IPC input/output schemas `.strict()`, bounded base64 cap |
| `src/screen/screen-preferences.ts` | 46 | OK | `0o600` atomic write, fails explicitly without overwriting corrupt config |
| `src/voice/voice-contract.ts` | 176 | OK | All public voice schemas `.strict()`, bounded ranges |
| `src/voice/voice-models.ts` | 471 | 3 findings | SHA-256 + mirror fallback OK; lacks HTTPS/redirect/size caps, `tar` cancel race & crash temp cleanup |
| `src/voice/voice-preferences.ts` | 57 | OK | Queued `0o600` atomic writes, preserves corrupt file on fallback |
| `src/voice/voice-service.ts` | 819 | 4 findings | Core timer/tier state machine covered; pre-await phase/gen races, stale `pushPcm`, Tier 1 VAD hang & UX ordering bugs |
| `src/voice/voice-summary.ts` | 49 | OK | Deterministic Markdown stripping & 120-char truncation with safe fallback |
| `src/voice/voice-worker-client.ts` | 265 | 1 finding | Lazy fork/idle recycle/timeout isolation solid; idle `shutdown` & stale-worker `#onMessage` races |
| `src/voice/voice-worker-contract.ts` | 76 | OK | Strict discriminated unions, zero `electron` imports |
| `src/voice/voice-worker.ts` | 418 | 1 finding | Zero-disk audio & `.fill(0)` buffer zeroing solid; `initStt` evicts cached Kokoro TTS |
| `native/macos-helper/Info.plist` | 18 | OK | Embedded TCC microphone & speech usage descriptions match bundle ID |
| `native/macos-helper/main.swift` | 1144 | 4 findings | `.dataPlayedBack`, `playerAttached`, `captureGeneration`, `!finalize` cancel OK; TTS delegate, hotplug reset, Option bitmask & tap thread bugs |

## Findings

### [S06-1] [P1] [Coding/Lifecycle] `VoiceService` async gaps in `startCapture`, `speakReply`, and `cancelCapture` allow overlapping calls to corrupt state
- **Location**: `src/voice/voice-service.ts:L180-L198`, `src/voice/voice-service.ts:L304-L321`, `src/voice/voice-service.ts:L327-L341` (verified-static)
- **Evidence**:
  ```ts
  // startCapture (L182-189)
  if (this.#phase === 'starting' || this.#phase === 'listening' || this.#phase === 'transcribing') return;
  await this.#stopPlaybackInternal();
  this.#session += 1; ... this.#phase = 'starting';
  ```
  `speakReply` (L333-335) reads `const gen = this.#playbackGeneration;` *after* `await this.#stopPlaybackInternal()` (which itself increments `#playbackGeneration` at L659). `cancelCapture` (L312-L316) assigns `this.#phase = 'idle'` *after* awaiting `audioPort.cancelCapture()` and `inferencePort.cancelStt()`.
- **Impact**: Rapid double-triggering `startCapture` during `stopPlayback()` runs two capture sessions concurrently; calling `cancelCapture()` or `shutdown()` while `startCapture` awaits `stopPlayback()` causes `startCapture` to resume afterward and open the mic anyway; a `startCapture`/`cancelCapture` during `speakReply`'s `stopPlayback()` await causes `speakReply` to capture the *new* generation token and overwrite `#phase = 'speaking'` on top of `'starting'`/`'idle'`; and during `cancelCapture`'s IPC awaits, `#phase` remains `'listening'`, causing immediate re-starts to no-op and late chunks/errors to push PCM or set `'error'`.
- **Recommendation**: Set `this.#phase = 'starting'` and capture `session` *before* `await this.#stopPlaybackInternal()` (checking `#shutdown` and `session === this.#session` afterward); capture `gen` *before* `await this.#stopPlaybackInternal()` in `speakReply` without letting `#stopPlaybackInternal` re-increment past the caller's token; and transition `#phase = 'idle'` (or a synchronous cancelling guard) before the cleanup awaits in `cancelCapture`.

### [S06-2] [P1] [Coding/Lifecycle] `VoiceService.handleAudioChunk` lacks session guard across `await pushPcm`
- **Location**: `src/voice/voice-service.ts:L425-L444` (verified-static)
- **Evidence**:
  ```ts
  const { vadState } = await this.#inferencePort.pushPcm(pcm16);
  this.#applyVadState(vadState);
  } catch {
    this.#fail('inference_failed', '本地语音识别中断，请再试一次。');
    return;
  }
  ```
- **Impact**: If `stopCapture()`, `cancelCapture()`, or `deleteModel()` runs while a `pushPcm` IPC request is in flight and that `pushPcm` resolves late or rejects (e.g., `invalid_request` after `releaseModels`/`cancelStt`), the catch block calls `#fail('inference_failed', ...)` without checking `session === this.#session` or `#phase === 'listening'`, clobbering `'transcribing'`, `'idle'`, or a newly started recording session.
- **Recommendation**: Snapshot `const session = this.#session` before `await this.#inferencePort.pushPcm(pcm16)` and return early in both `try` and `catch` if `session !== this.#session || this.#phase !== 'listening' || this.#cancelled`.

### [S06-3] [P1] [Security/Trust Boundary] `VoiceModelManager.#attempt` lacks HTTPS/redirect validation and a streaming download byte cap
- **Location**: `src/voice/voice-models.ts:L307-L376` (verified-static)
- **Evidence**:
  ```ts
  response = await this.#withTimeout(this.#fetchFn(url, { signal: attempt.signal }), ...);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  ...
  bytesDownloaded += chunk.length; // no max byte check
  ```
  And L364 (`!response.body` fallback): `const chunk = Buffer.from(await response.arrayBuffer());`.
- **Impact**: `net.fetch` follows redirects by default (`gh-proxy.com` or upstream mirrors). A hijacked mirror or malicious redirect can downgrade to `http://`, redirect to a private/loopback target, or serve an unbounded `Transfer-Encoding: chunked` / inflated payload that fills disk (`download.bin`) or memory (`arrayBuffer()`) before SHA-256 verification runs at L381.
- **Recommendation**: Enforce `https:` on request URLs and final `response.url` (and restrict redirects/hosts or reject downgrade), reject declared `Content-Length > entry.sizeBytes` (or an explicit manifest upper bound), and abort streaming immediately if `bytesDownloaded > maxAllowedBytes` instead of waiting for EOF.

### [S06-4] [P1] [Coding/Lifecycle] `VoiceModelManager.cancelDownload` and `deleteModel` race with `tar` extraction and `rename(staging, modelDir)`
- **Location**: `src/voice/voice-models.ts:L88-L92`, `src/voice/voice-models.ts:L261-L275`, `src/voice/voice-models.ts:L377-L406` (verified-static)
- **Evidence**:
  - L90: `execFile('tar', args, ...)` does not pass `signal`.
  - L261-267: `cancelDownload` calls `controller?.abort()`, deletes `.tmp-*` via `#cleanupTemps(modelId)`, and resets status to `'not_installed'` without awaiting the in-flight `download()` promise.
  - L377-401: `signal.aborted` is checked at L377 before `#extract`, not after `#extract` / before `rename(staging, modelDir)`.
- **Impact**: Cancelling during `verifying`/extraction deletes `tempDir` underneath the running `tar` process, keeps `#downloads.has(modelId)` true (causing immediate retry clicks to fail with `409`), or—if `#extract` finishes first—allows `rename(staging, modelDir)` to install the model *after* `cancelDownload()` or `deleteModel()` has already returned.
- **Recommendation**: Pass `{ signal }` to `execFile('tar', ...)` (via `ExtractArchiveInput`), store `{ controller, promise }` in `#downloads` so `cancelDownload` awaits settlement before `#cleanupTemps`, re-check `signal.aborted` before `rename(staging, modelDir)`, and add a `shutdown()` method wired into `HostApp` teardown.

### [S06-5] [P1] [Privacy/Lifecycle] `ScreenCapability.consumeForRun` races with `restoreOnAbort`/`cleanupSession` during persistent writes
- **Location**: `src/screen/screen-capability.ts:L201-L222`, `src/screen/screen-capability.ts:L224-L248` (verified-static)
- **Evidence**:
  ```ts
  this.#pending.set(run.runId, { sessionId: run.session.sessionId, files, entries });
  if (!options.ephemeral) {
    ... await writeFile(temporary, ...); ... await rename(temporary, file); ...
  }
  for (const id of ids) this.#staged.delete(id);
  ```
- **Impact**: `Workbench` wires `signal.addEventListener('abort', ... cleanupSession)` (`src/core/workbench.ts:L839`). If a persistent multi-image Run is aborted while `consumeForRun` is awaiting `writeFile`/`rename`, `restoreOnAbort(runId)` runs concurrently, unlinks only files written so far, restores `entries` to `#staged`, and deletes `this.#pending.delete(runId)` (L247). When `consumeForRun` resumes, it writes the remaining `screen-*` files into the detached `files` array and executes L220 `this.#staged.delete(id)`—permanently deleting the user's staged images and leaving orphaned `screen-*` files on disk because `finally`'s `restoreOnAbort` finds no `#pending` entry.
- **Recommendation**: Serialize `restoreOnAbort` against in-flight `consumeForRun` for the same `runId` (or move `#staged.delete` to after checking `!run.signal.aborted`), and if `run.signal.aborted` became true during the file loop, roll back all written files before returning or throwing `409`.

### [S06-6] [P1] [Coding/Lifecycle] `WallaHelper` `AVSpeechSynthesizerDelegate` lacks an utterance guard, letting delayed `didCancel` abort subsequent TTS
- **Location**: `native/macos-helper/main.swift:L433-L441`, `native/macos-helper/main.swift:L993-L1006`, `native/macos-helper/main.swift:L1119-L1134` (verified-static)
- **Evidence**:
  ```swift
  func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didCancel utterance: AVSpeechUtterance) {
      emitPlaybackEnded("interrupted")
  }
  ```
  `stopPlayback(emitEvent:)` also emits `playback_ended("interrupted")` whenever `!stoppedSpeaking` (including when idle), and `speak()` / `playPcm()` do not stop the opposite playback engine.
- **Impact**: On macOS, `AVSpeechSynthesizer.stopSpeaking(at: .immediate)` delivers `didCancel` asynchronously after returning. Interrupting utterance A with utterance B (either `stop_playback` + `speak_native`, or overlapping `speak_native`) causes the late `didCancel(utteranceA)` to emit `playback_ended("interrupted")`, immediately dropping `VoiceService.#phase` from `'speaking'` to `'idle'` while utterance B is actively speaking.
- **Recommendation**: Track `activeUtterance: AVSpeechUtterance?` on `WallaHelper` and guard both `didFinish` and `didCancel` with `guard utterance === activeUtterance else { return }`; stop `playerNode` inside `speak()` and stop `speechSynthesizer` inside `playPcm()`; and emit `"interrupted"` in `stopPlayback` only when `wasPcm || (wasSpeaking && !stoppedSpeaking)`.

### [S06-7] [P1] [Coding/Lifecycle] `WallaHelper.handleCaptureConfigurationChange` skips `audioEngine.reset()` when idle, breaking capture after hotplug
- **Location**: `native/macos-helper/main.swift:L927-L932` (verified-static)
- **Evidence**:
  ```swift
  private func handleCaptureConfigurationChange() {
      guard captureMode != "none" else { return }
      stopAudioCapture(finalize: false)
      audioEngine.reset()
      emitCaptureError("capture_failed", "音频输入设备已变化，请重试。")
  }
  ```
- **Impact**: Once `audioEngine.inputNode` has been accessed by a previous capture, connecting or disconnecting AirPods / USB microphones while `captureMode == "none"` fires `.AVAudioEngineConfigurationChange` and returns early without calling `audioEngine.reset()`. The next `startPcmCapture()` or `startNativeStt()` then reads a stale `inputNode.outputFormat(forBus: 0)` and can fail `audioEngine.start()` or raise an `AVAudioEngine` format mismatch exception.
- **Recommendation**: Unconditionally call `audioEngine.reset()` in `handleCaptureConfigurationChange()`, and gate only `stopAudioCapture(finalize: false)` and `emitCaptureError(...)` on `captureMode != "none"`.

### [S06-8] [P2] [Coding/Lifecycle] `WallaHelper.handleFlagsChanged` checks generic `.option`, sticking PTT if both Option keys are used
- **Location**: `native/macos-helper/main.swift:L512-L525` (verified-static)
- **Evidence**:
  ```swift
  if event.keyCode == configuredKeyCode {
      let isDown = voiceKey == "fn" ? flags.contains(.function) : flags.contains(.option)
  ```
- **Impact**: When `voiceKey` is `"right_option"` (`keyCode == 61`) and Left Option (`keyCode == 58`) is also held, releasing Right Option still reports `flags.contains(.option) == true`, so `endHotkeyPress()` never executes and PTT remains stuck active until Left Option is released; conversely, pressing Right Option while Left Option is already held starts capture unexpectedly.
- **Recommendation**: Inspect device-specific IOKit/CGEvent modifier masks (`NX_DEVICERALTKEYMASK` `0x40` vs `NX_DEVICELALTKEYMASK` `0x20` on `event.modifierFlags.rawValue`) so only the configured physical Option key triggers `isDown` and the opposite Option key acts as a disqualifying modifier.

### [S06-9] [P2] [Coding/Lifecycle] `WallaHelper` `finishNativeStt` leaks `recognitionTask` on start failure and `emitAudioLevel` races on tap thread
- **Location**: `native/macos-helper/main.swift:L56`, `native/macos-helper/main.swift:L873-L879`, `native/macos-helper/main.swift:L894-L923`, `native/macos-helper/main.swift:L950-L964` (verified-static)
- **Evidence**:
  - L873-879: `try audioEngine.start()` `catch` calls `finishNativeStt()`, which clears `recognitionTask = nil` (L913) without `recognitionTask?.cancel()` or `recognitionRequest?.endAudio()`.
  - L894-908: `emitAudioLevel(from:)` mutates `lastLevelEmit` on the CoreAudio tap thread without `audioLock` and calls `emit(...)` (`outputQueue.sync` + `FileHandle.standardOutput.write`) synchronously inside the realtime audio callback.
  - L52/719/964: `audioConverter` property is write-only dead state; L961-963 discards `<3200` bytes in `pendingPcm` on `stopAudioCapture(finalize: true)` in `pcm_stream` mode.
- **Impact**: A failed `audioEngine.start()` leaves an `SFSpeechRecognitionTask` running until OS timeout; blocking `FileHandle.write` on the realtime CoreAudio tap thread risks audio buffer underruns if stdout backpressures; and `pendingPcm` drops up to 99 ms of trailing utterance audio on normal PTT release.
- **Recommendation**: Call `recognitionRequest?.endAudio(); recognitionTask?.cancel()` in `finishNativeStt()` on error paths (or start `audioEngine` before creating `recognitionTask`); move stdout `emit` onto `outputQueue.async` (off the CoreAudio thread) and protect `lastLevelEmit` with `audioLock`; flush remaining `pendingPcm` when `finalize && mode == "pcm_stream"`; and drop unused `audioConverter` field.

### [S06-10] [P2] [Coding/Lifecycle] `VoiceService.#applyVadState` ignores `'silence'` after transient speech, stalling `hands_free` for 60 s
- **Location**: `src/voice/voice-service.ts:L582-L596` (verified-static)
- **Evidence**:
  ```ts
  if (vadState === 'speech') {
    this.#speechDetected = true;
    ...
    return;
  }
  if (vadState !== 'speech_end' || !this.#speechDetected || this.#triggerMode !== 'hands_free') return;
  ```
- **Impact**: In Tier 1 `hands_free`, if `SileroVad.isDetected()` flips `true` (`vadState === 'speech'`), clearing `#initialTimer`, and then resets back to `false` without emitting a segment (e.g., transient sound shorter than `minSpeechDuration: 0.25s`), subsequent chunks return `'silence'`. Because `#applyVadState` ignores `'silence'`, `#silenceTimer` is never armed and capture hangs in `'listening'` until the 60-second `#maxTimer` fires. Also, if `'speech_end'` arrived directly on a single chunk before `'speech'`, `!this.#speechDetected` would ignore it.
- **Recommendation**: When `this.#speechDetected && this.#triggerMode === 'hands_free'` and `vadState === 'silence'` (with `#silenceTimer === null`), schedule `#silenceTimer`; and on `vadState === 'speech_end'`, mark `#speechDetected = true` if not yet set.

### [S06-11] [P2] [Design/Smell] `VoiceService` UX/lifecycle rough edges in `downloadModel`, `deleteModel`, and `handleVoiceHotkey`
- **Location**: `src/voice/voice-service.ts:L370-L423` (verified-static)
- **Evidence**:
  - `downloadModel('stt-sensevoice-int8')` (L372-375) downloads `'vad-silero'` first, during which `stt-sensevoice-int8` reports `status: 'not_installed'` in `VoiceSettingsSection.tsx` (making progress invisible, re-clicks fail with `409`, and `cancelModelDownload('stt-sensevoice-int8')` unable to stop the `vad-silero` download).
  - `deleteModel` (L387-391) calls `await this.#inferencePort.releaseModels()` *before* `await this.cancelCapture()`.
  - `handleVoiceHotkey('hands_free_toggle')` (L418-422) only stops if `#phase === 'listening'`, falling through to a no-op `startCapture` if `#phase === 'starting'`.
- **Impact**: Deleting a model during active capture can let in-flight `pushPcm` emit `inference_failed` or `initStt` race with `rm`; pressing hands-free toggle during permission/init startup fails to cancel; and slow `vad-silero` downloads leave the STT card unresponsive/uncancellable.
- **Recommendation**: Call `cancelCapture()` before `releaseModels()` in `deleteModel`, cancel `'starting'` on `hands_free_toggle`, and reflect/track combined STT+VAD download state in `VoiceService` (or cancel `vad-silero` when cancelling `stt-sensevoice-int8`).

### [S06-12] [P2] [Design/Smell] `voice-worker.ts` `initStt` calls `releaseModels()`, evicting cached Kokoro TTS on every voice turn
- **Location**: `src/voice/voice-worker.ts:L170-L175`, `src/voice/voice-worker.ts:L216-L258`, `src/voice/voice-worker.ts:L295-L324` (verified-static)
- **Evidence**:
  ```ts
  // initStt (L223-L224)
  const sherpa = loadRuntime();
  releaseModels();
  ```
  `releaseModels()` (L170-L175) sets `stt = null; tts = null; ttsDir = null;`.
- **Impact**: Although `synthesizeTts` caches `tts` by `ttsDir` (L295), every subsequent voice input triggers `initStt`, which destroys the cached Kokoro `OfflineTts` instance and forces a synchronous reload of the ~147 MB TTS model on the next reply (on top of `initStt` synchronously reloading the ~163 MB SenseVoice `OfflineRecognizer` on every utterance).
- **Recommendation**: Have `initStt` clear only `stt` (not `tts`/`ttsDir`), and reuse the loaded `Vad`/`OfflineRecognizer` (calling `clearAudio()`) when `vadModelPath`, `sttModelDir`, and `languageHint` are unchanged.

### [S06-13] [P2] [Coding/Lifecycle] `VoiceWorkerClient` idle `shutdown` and stale `#onMessage` frames race against active requests
- **Location**: `src/voice/voice-worker-client.ts:L119-L142`, `src/voice/voice-worker-client.ts:L185-L215`, `src/voice/voice-worker-client.ts:L248-L258` (verified-static)
- **Evidence**:
  - L121-139: `shutdown()` keeps `this.#worker` non-null while awaiting `this.#send(worker, { type: 'shutdown' })` (up to 30 s) before killing `worker` in `finally`.
  - L185-190: `#onMessage(worker, raw)` runs `this.#recycle(worker, ...)` on invalid schema without verifying `this.#worker === worker`, and `#recycle` unconditionally invokes `this.#rejectPending(...)`.
- **Impact**: If the 5-minute idle timer invokes `shutdown()` right as the user starts a new voice turn, `#ensureWorker()` returns the shutting-down `worker`, sends `init_stt` to it, and `shutdown()`'s `finally` immediately kills it. Separately, a malformed message from a previously replaced worker before exit rejects the replacement worker's pending requests.
- **Recommendation**: Guard `#onMessage` with `if (this.#worker !== worker) return;` at entry, and detach `this.#worker = null` (or wait for `#shutdownPromise` before `#ensureWorker()` forks a fresh worker) as soon as `shutdown()` begins.

### [S06-14] [P2] [Security/Lifecycle] `VoiceModelManager` omits startup temp cleanup, `tar` pre-flight/hardlink checks, and wrapper self-name collision handling
- **Location**: `src/voice/voice-models.ts:L122-L135`, `src/voice/voice-models.ts:L195-L206` (verified-static)
- **Evidence**:
  - `init()` checks `requiredFilesPresent` without purging orphaned `.tmp-*` / `.old-*` directories from prior crashed runs.
  - `defaultExtractArchive` invokes `tar -xf` directly before calling `assertSafeTree` (which checks `isSymbolicLink()` but not `nlink > 1` hardlinks) and flattens single wrapper dirs via `rename(join(wrapperDir, name), join(destinationDir, name))` without handling `name === wrapper`.
- **Impact**: Aborted/crashed downloads leak 100+ MB `.tmp-*` / `.old-*` directories permanently; defense-in-depth against archive extraction hazards relies entirely on pre-extract SHA-256; and an archive with `foo/foo/...` fails flattening.
- **Recommendation**: Sweep `.tmp-*` / `.old-*` on `init()`, pre-validate archive members via `tar -tf` (rejecting `/`, `..`, symlinks/hardlinks) and pass `--no-same-owner`, and flatten via a staging/intermediate rename when `name === wrapper`.

### [S06-15] [W3+] [Design/Smell] `ScreenCapability` `dispose()`/`shutdown()` is unwired in `Workbench.shutdown()`, and `resolveArtifactPath` assumes POSIX `/` root
- **Location**: `src/screen/screen-capability.ts:L105-L108`, `src/screen/screen-capability.ts:L278`, `src/screen/screen-capability.ts:L361-L374` (verified-static)
- **Evidence**:
  - `ScreenCapability` starts a 30-min `setInterval` (`.unref?.()`) and exposes `dispose()`/`shutdown()`, but `Workbench.shutdown()` (`src/core/workbench.ts:L1093-L1106`) never calls `this.#screen?.shutdown()` (nor does `dispose()` clear `#staged`).
  - L278: `attachment.path !== resolve('/', attachment.path).slice(1)` evaluates to `C:\...` on Windows if ever ported.
- **Impact**: Retained `ScreenCapability` instances in multi-instance/test hosts hold staged image buffers via the unstopped interval closure; `resolve('/', ...)` breaks cross-platform artifact reads outside POSIX.
- **Recommendation**: Call `this.#screen?.shutdown()` in `Workbench.shutdown()` (clearing `#staged` in `dispose()`) and replace `resolve('/', ...)` with `posix.normalize` / `posix.resolve('/', ...)` for Wave 7+ portability.

## Clean Areas / Notes
- **Privacy & CSP invariants**: `src/screen/` has zero `electron` imports; `ephemeral: true` writes zero disk files; `screen-*` files are written atomically with `0o600` and verified on read via event/session ownership, `lstat` non-symlink, `realpath` root containment, 32 MiB size limit, and magic-byte MIME equality. Raw audio PCM stays strictly in memory across `main.swift`, `VoiceService`, and `voice-worker.ts` (zeroed with `.fill(0)` on finish/cancel/release), `src/electron/csp.mjs` retains `connect-src 'none'`, and `Info.plist` TCC descriptions are embedded into `walla-helper` (`__TEXT,__info_plist`).
- **Doc vs manifest mirror drift**: `docs/architecture.md:L85` and `docs/adr/0004-zero-cost-voice-pipeline-and-audio-privacy.md:L31` describe `hf-mirror` / `ModelScope` as the CN mirror, whereas `src/voice/voice-models.ts:L58,L69,L80` uses `https://gh-proxy.com/...`.
- **Cross-seam note (`src/core/workbench.ts:L684` vs `L876`)**: `#runResident` persists the `screenAttachments` event into SQLite immediately after `entry.process.run` resolves, *before* `captureMilestoneScreenshot('delivery')` and `this.#screen?.commit(turn.id)`. An abort during `captureMilestoneScreenshot('delivery')` causes `finally` -> `restoreOnAbort(turn.id)` to unlink persisted `screen-*` files that SQLite already references.
- **Cross-seam note (`src/electron/main.ts:L142`)**: `captureWindow` passes `source.name || '指定窗口'`, which lets whitespace-only window titles reach `ScreenCapability` `label()` and throw `'图片名称不能为空。'`.
- **Intentional Wave 3–7 deferrals respected**: `SpeechTranscriber` (macOS 26+ SDK, noted at `main.swift:L814-L815`), `Paraformer` streaming STT, Tier 2 cloud audio, and `ScreenCaptureKit`/`AXUIElement` auto-context remain cleanly deferred.
