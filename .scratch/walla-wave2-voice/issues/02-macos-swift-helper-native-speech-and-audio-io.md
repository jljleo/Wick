# 02: Swift Helper `native_speech` 扩展与统一 macOS 音频 I/O

**What to build:** 在现有共用签名轻量 macOS Swift Helper 与主进程监管器上扩展 `native_speech` 能力，打通无需辅助功能权限的右 `Option`（及单修饰键）长按对讲/短按免手按监听、统一 `AVAudioEngine` 16 kHz 单声道内存 PCM 采集与音量推送、Tier 0 macOS 原生离线语音识别（`SpeechTranscriber` / `SFSpeechRecognizer`）以及 `AVSpeechSynthesizer` / `AVAudioPlayerNode` 毫秒级可打断播放。

**Blocked by:** `01: 语音契约、独立配置持久化与 VoiceService 编排内核`

**Status:** ready-for-agent

**Scope & file ownership:**
- **Owned files/dirs:** `native/macos-helper/main.swift`, `scripts/build-macos-helper.mjs`, `src/electron/macos-helper-contract.ts`, `src/electron/macos-helper.ts`, `test/macos-helper.test.ts`
- **Untouched areas:** `src/voice/voice-worker*`, `src/electron/host-app.ts`, `src/electron/ipc-manifest.ts`, `src/renderer/*`, `package.json`, `electron-builder.yml`

**Canonical contracts:**

```ts
// Extensions to HelperRequest in src/electron/macos-helper-contract.ts (v: 1, all .strict())
type HelperVoiceRequest =
  | { v: 1; id: string; cmd: 'set_voice_hotkey'; key: 'right_option' | 'left_option' | 'fn' | 'none'; holdMs: number }
  | { v: 1; id: string; cmd: 'get_speech_permissions' }
  | { v: 1; id: string; cmd: 'start_audio_capture'; mode: 'pcm_stream' | 'native_stt'; locale: 'auto' | 'zh' | 'en' }
  | { v: 1; id: string; cmd: 'stop_audio_capture' }
  | { v: 1; id: string; cmd: 'cancel_audio_capture' }
  | { v: 1; id: string; cmd: 'speak_native'; text: string; rate: number }
  | { v: 1; id: string; cmd: 'play_pcm'; sampleRate: number; pcmBase64: string; final: boolean }
  | { v: 1; id: string; cmd: 'stop_playback' };

// Extensions to HelperEvent (v: 1, kind: 'event', all .strict())
type HelperVoiceEvent =
  | { v: 1; kind: 'event'; event: 'voice_hotkey'; action: 'ptt_start' | 'ptt_end' | 'hands_free_toggle' | 'cancel' }
  | { v: 1; kind: 'event'; event: 'audio_chunk'; pcmBase64: string; sampleRate: 16000; rmsLevel: number }
  | { v: 1; kind: 'event'; event: 'audio_level'; rmsLevel: number }
  | { v: 1; kind: 'event'; event: 'native_stt_partial'; text: string }
  | { v: 1; kind: 'event'; event: 'native_stt_final'; text: string }
  | { v: 1; kind: 'event'; event: 'native_stt_error'; code: 'microphone_denied' | 'speech_recognition_denied' | 'native_offline_unavailable' | 'capture_failed'; message: string }
  | { v: 1; kind: 'event'; event: 'playback_ended'; reason: 'completed' | 'interrupted' | 'error' };
```

- [ ] `native/macos-helper/main.swift` 仅链接 macOS 系统框架（`AppKit` / `Foundation` / `AVFoundation` / `Speech`，零第三方 Swift 包），启动握手 `ready` 事件在 `capabilities` 中声明 `'native_speech'`，且保留既有 `'display_geometry'` 与 `'drag_monitor'` 行为 100% 兼容
- [ ] `set_voice_hotkey` 使用 `NSEvent.addGlobalMonitorForEvents(matching: .flagsChanged)` 监听单修饰键（`right_option` / `left_option` / `fn`）：按住达 `holdMs`（300 ms）发 `ptt_start`、松手发 `ptt_end`；短按松手发 `hands_free_toggle`；按住期间叠加其他修饰键或按键组合时立即取消本次语音触发（不误触 `Option+Space` / `Option+C` 等快捷键）
- [ ] `start_audio_capture` 在 `pcm_stream` 模式下通过 `AVAudioEngine` 输出 16 kHz / 16-bit mono PCM 分块（单帧受 `HELPER_MAX_LINE_BYTES` 限制）与 `0..1` 归一化 `rmsLevel`；`native_stt` 模式优先探测 macOS 26+ `SpeechTranscriber`，否则使用 `SFSpeechRecognizer`（`requiresOnDeviceRecognition = true`），若无离线听写包则返回 `native_offline_unavailable`；`stop_audio_capture` / `cancel_audio_capture` 均立刻停止音频引擎并清空内存缓冲、零音频落盘
- [ ] `speak_native` 走 `AVSpeechSynthesizer`（优先匹配已安装 enhanced/premium 语音）并支持 `rate`；`play_pcm` 走 `AVAudioPlayerNode` 顺序缓冲内存 PCM；`stop_playback` 毫秒级停止当前任意播报并推送 `playback_ended(reason: 'interrupted')`
- [ ] `MacosHelperSupervisor` 暴露适配 Ticket 01 `VoiceAudioPort` 的受控方法与事件订阅，所有新增帧经 Zod `.strict()` 校验；超长帧或畸形 JSON 仅记警告并丢弃，不导致主进程崩溃；Helper 崩溃退避重启后自动重下发当前 `set_voice_hotkey` 配置，非 macOS 或无 Helper 时优雅降级为 `isAvailable() === false`
- [ ] `test/macos-helper.test.ts` 在 macOS 下真实编译并启动 `walla-helper` 验证 `ready`（含 `native_speech`）、`get_speech_permissions`、`set_voice_hotkey`、`stop_playback`、非法帧容错与 `shutdown`；并在纯注入子进程测试中验证全部语音事件路由与降级逻辑
- [ ] Verification commands pass: `npm run check && node scripts/build-macos-helper.mjs && node --test test/macos-helper.test.ts`
