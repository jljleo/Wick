# 05: Track 2 — 语音状态机、模型下载、Worker 与 Swift Helper 加固

**What to build:** 修复 `VoiceService`、`VoiceModelManager`、`voice-worker`、`VoiceWorkerClient` 与 `native/macos-helper/main.swift` 的全部 P1/P2 缺陷：`await` 前置抢占与代际守卫、迟到 `pushPcm`/`native_stt_error` 隔离、HTTPS 重定向校验与流式字节上限、`tar` 信号取消与等待收尾、启动清理残留临时目录与硬链接/同名嵌套解压、`initStt` 不驱逐 Kokoro TTS、空闲 `shutdown` 竞态隔离、Swift `activeUtterance` TTS 隔离与空闲输出事件抑制、无条件 `audioEngine.reset()` 防热插拔失败、左右 Option 设备掩码分离、CoreAudio tap 线程去同步写 stdout 及尾音 flush。

**Blocked by:** 04

**Status:** done

**Item IDs covered:** `S06-1`, `S06-2`, `S06-3`, `S06-4`, `S06-6`, `S06-7`, `S06-8`, `S06-9`, `S06-10`, `S06-11`, `S06-12`, `S06-13`, `S06-14`, `[X-3]` (VoiceService 侧)

**Scope & file ownership:**
- **Owned files/dirs:** `src/voice/voice-service.ts`, `src/voice/voice-models.ts`, `src/voice/voice-worker.ts`, `src/voice/voice-worker-client.ts`, `native/macos-helper/main.swift`, `src/electron/host-app.ts` (`voiceModelManager.shutdown()` 接入 Phase 2 收尾), `test/voice-service.test.ts`, `test/voice-worker.test.ts`, `test/macos-helper.test.ts`, `docs/architecture.md` (Track 2 收口同步第 70 通道)
- **Untouched areas:** `src/voice/voice-preferences.ts`、`src/voice/voice-summary.ts`、`native/macos-helper/Info.plist`

**Acceptance criteria:**
- `S06-1`, `S06-2`, `[X-3]`：`startCapture`、`speakReply`、`cancelCapture` 全部在首个 `await` 前同步推进状态/代际并校验返还一致性；`cancelCapture` 同步复位状态并可清除 `'error'`；`handleAudioChunk` 在 `await pushPcm` 前后核对 `session` 与 `#phase === 'listening'`；`handleNativeSttError` 校验 `activeSttTier === 'native'` 与有效采集阶段，绝不中断 TTS。
- `S06-10`, `S06-11`：`#applyVadState` 对短促声音后转 `'silence'` 调度 `#silenceTimer` 且单块 `'speech_end'` 自动设 `#speechDetected`；`deleteModel` 先 `cancelCapture()` 再 `releaseModels()`；`hands_free_toggle` 在 `'starting'` 可取消；取消 `'stt-sensevoice-int8'` 同步取消下载中的 `'vad-silero'`。
- `S06-3`, `S06-4`, `S06-14`：`VoiceModelManager.#attempt` 强制 `https:` 与安全重定向（拒私有/回环字面量与降级），校验 `Content-Length` 与流式/`arrayBuffer` 双字节上限；`cancelDownload`/`deleteModel` 给 `tar` 传 `AbortSignal`、等待下载 Promise 收尾后清理临时目录、并在 `rename` 前复检 `aborted`；`shutdown()` 接入宿主关闭；`init()` 清理 `.tmp-*`/`.old-*`；`tar -tf` 预检越界与硬链接检查并兼容 `foo/foo/` 嵌套包装目录。
- `S06-12`, `S06-13`：`voice-worker.ts` `initStt` 仅释放/复用 STT 而不驱逐已缓存 Kokoro TTS；`VoiceWorkerClient` 在 `#onMessage` 入口核对 `this.#worker === worker`，`shutdown()` 立即剥离 `#worker` 并令新请求等待 `#shutdownPromise` 完成再重启。
- `S06-6`, `S06-7`, `S06-8`, `S06-9`：`main.swift` 增加 `activeUtterance` 校验与跨引擎互停、`stopPlayback` 空闲不发 `interrupted`；`handleCaptureConfigurationChange` 无条件 `audioEngine.reset()`；`handleFlagsChanged` 用 `NX_DEVICERALTKEYMASK` (`0x40`) / `NX_DEVICELALTKEYMASK` (`0x20`) 隔离左右 Option；`startNativeStt` 失败取消 `recognitionTask`、tap 回调保护 `lastLevelEmit` 并异步写 `outputQueue`、正常停麦 flush 尾部不足 3200 字节的 `pendingPcm`、删除死字段 `audioConverter`。

**Verification commands:**
- `node --test test/voice-service.test.ts test/voice-worker.test.ts test/macos-helper.test.ts`
- Track 2 门禁：`npm run check && SWIFTC=/private/tmp/walla-tc/bin/swiftc GOALLEAD_FORCE_HELPER_BUILD=1 npm run build && npm test`
- 同步 `docs/architecture.md`（IPC `69 → 70` 与 `selectTaskModel` 单任务隔离）及核销 `docs/bugs.md` Track 2。
