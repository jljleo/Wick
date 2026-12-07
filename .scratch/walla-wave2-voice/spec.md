# WALLA Wave 2 — 开源零付费语音链路接入

Status: ready-for-agent
Related ADRs: ADR-0001 Dual-Window Topology: Ambient Dynamic Island Companion + On-Demand Main Workbench; ADR-0003 Auto-Context, Hybrid Desktop Control, Voice Privacy, and Guardrails; ADR-0004 Zero-Cost Offline Voice Pipeline, Unified Host Audio, and Dual-Hotkey Routing
Domain vocabulary: GLOSSARY.md

## Problem Statement

Wave 1 已完成顶部灵动岛、`[对话 | 任务 N]` 抽屉、三段式底栏与共用 Swift Helper 底座，但语音链路仍处于占位态，存在五处关键缺口：

1. **缺少真正可用的零付费语音输入与短句语音反馈**：灵动岛三段式底栏的麦克风与播报按钮目前仅展示「Wave 2 接入」提示，主工作台 `Home` 与 `Task` 输入区亦无语音入口，用户无法像对话伙伴一样随时开口下达指令或听取简短口语回执。
2. **单热键无法同时承载文字唤出、免手按与长按对讲机**：`Alt+Space` 已被 Wave 1 绑定为唤出灵动岛文字抽屉，且 Electron `globalShortcut` 仅支持按下事件、无法监听松手事件，不能在不索要辅助功能/输入监控权限的前提下提供丝滑的「长按对讲机 + 短按免手按」体验。
3. **离线高精度模型体积与开源零门槛开箱存在张力**：如果将数百 MB 开源模型打进安装包会显著膨胀 `.dmg`，如果强制用户配置付费语音 API 又违背开源零成本定位，若依赖非官方逆向在线接口则存在断流、合规与隐私外泄风险。
4. **音频采集/播放与严格安全边界的冲突风险**：如果在渲染层使用 `getUserMedia` / WASM VAD 或放松 CSP，容易破坏生产态 `connect-src 'none'` / `script-src 'self'` 铁律，也会在透明无焦点灵动岛窗口下引入 Chromium 媒体权限与后台节流隐患，同时还必须严守原始录音纯内存零落盘与麦克风/系统语音识别权限门禁。
5. **语音触发目标归属不清会导致跨任务串台**：用户在灵动岛或主工作台可能随时切换查看不同后台 `Task`，若全局语音热键隐式跟着最近浏览过的 `Task` 走，随口一句问候或新需求就会误发进旧任务上下文中。

## Solution

以 **Wave 2** 落地一套**开源零付费、宿主统一音频、双热键清晰路由、首日零阻断**的完整语音 `Capability` 闭环，同时严守既有安全与数据红线（零改动 `csp.mjs`、SQLite 保持 v8、`data/pi/` 与 `usage_records` 零触碰、原始录音纯内存不落盘）：

1. **双热键分离与权限免扰的「一按两用」入口**：保留 `Alt+Space` 专门唤出灵动岛文字抽屉；新增独立语音快捷键（macOS 默认由 Swift Helper 经 `NSEvent.flagsChanged` 监听**右 `Option`**，零辅助功能/输入监控权限），支持**长按 ≥ 300 ms 对讲机**（松手即送识别）与**短按免手按**（开口后 1.2 s 静音自动收尾、60 s 安全上限）；同时打通灵动岛悬停轻控台、抽屉三段式底栏及主工作台 `Home` / `Task` 详情输入框旁的麦克风按钮。
2. **明确的 `Home` 默认归属与显式 `Task` 定向对话**：全局语音热键（右 `Option`）在任何桌面场景下一律投递给 **`Home`（WALLA · 专属对话）**；仅当用户主动点击灵动岛已绑定某 `Task` 的抽屉麦克风，或主工作台具体 `Task` 详情输入框旁的麦克风时，语音才定向投递给该 `Task`；若当前输入区已手动暂存图片或网页 `Context` 则一并携带。
3. **三层零付费架构中的 Wave 2 最小完整闭环（Tier 0 + Tier 1 主力）**：
   - **Tier 0（开箱零下载兜底）**：由共用 Swift Helper 调用 macOS 原生离线识别（优先 macOS 26+ `SpeechTranscriber`，回退 `SFSpeechRecognizer` 端侧模式）与 `AVSpeechSynthesizer`，确保安装后首日无需等待下载即可开口使用。
   - **Tier 1（推荐开源离线主力，按需下载）**：新增独立 Electron `utilityProcess` 隔离运行 `sherpa-onnx-node`（主进程零导入），承载 `Silero VAD` + `SenseVoice-small (int8)` 中英混说 STT 与可选 `Kokoro-82M (v1.1-zh)` TTS；模型权重零内嵌，由主进程经 `net.fetch` 按内置 SHA-256 校验、临时目录原子替换与国内镜像自动回退下载到 `userData/data/models/voice/`，支持取消下载与一键删除。
4. **Swift Helper 统一 macOS 音频 I/O 与确定性「以声回声」**：
   - macOS 上由 Swift Helper 的 `AVAudioEngine` 统一完成 16 kHz 单声道内存 PCM 采集、实时归一化音量推送与 Tier 1 合成 PCM 的 `AVAudioPlayerNode` 播放（Tier 0 走 `AVSpeechSynthesizer`），渲染层零 `getUserMedia`、零 WASM、零 `csp.mjs` 改动，原始 PCM 转写后立即内存销毁绝不落盘。
   - 仅当本轮由语音发起时，在回复完成后由主进程按**确定性本地规则**抽取 1–2 句干净口语摘要（剥离代码块/Markdown/URL，上限 ~120 字；纯代码或长报告播报极短指引，零额外 LLM 调用）；任何新语音触发、点击静音/灵动岛或新文字提交立即毫秒级打断播报。
5. **独立「语音交互」能力设置与打包权限合规**：
   - 在设置页「WALLA 能力」新增「语音交互」分组（与「灵动岛与快捷键」中的语音快捷键配置双向互链），管理麦克风/系统语音识别权限状态与系统设置直达、引擎层级、模型下载/镜像/清理、说完直发 vs 先核对开关及 TTS 开关与语速；配置独立存于 `data/voice-settings.json`（`0o600` 原子写入）。
   - 打包配置补齐 `NSMicrophoneUsageDescription`、`NSSpeechRecognitionUsageDescription` 与 macOS entitlements，同时保持本地免签名打包烟测畅通。

## User Stories

1. As a macOS user who just installed WALLA without downloading any extra models, I want pressing the voice hotkey to work immediately via macOS native on-device speech recognition (Tier 0), so that I can speak to WALLA on day one with zero setup friction and zero cost.
2. As a user pressing `Alt+Space`, I want the Dynamic Island text drawer to open reliably just like Wave 1 without conflicting with voice shortcuts, so that typing and speaking never get in each other's way.
3. As a macOS user holding Right `Option` for at least 300 ms, I want WALLA to enter push-to-talk listening immediately and stop capturing the instant I release the key—without asking me for Accessibility or Input Monitoring permissions—so that short spoken commands feel instantaneous and low-friction.
4. As a user short-pressing Right `Option` (under 300 ms) or clicking the microphone icon, I want hands-free listening to start, keep listening while I speak, and automatically finalize after 1.2 seconds of post-speech silence (or at a 60-second safety cap), so that I can dictate comfortably without holding a key.
5. As a user speaking during listening mode, I want the Dynamic Island to morph into the `voice_listening` surface (priority 2, above text drawer/approval/delivery and below desktop control kill-switch) with live amber audio-level bars driven by real microphone amplitude, so that I immediately know WALLA hears me.
6. As a user mid-utterance who changes their mind, I want clicking `×` or pressing `Esc` in `voice_listening` to discard all in-memory audio immediately and return to the prior ambient surface without sending anything, so that accidental triggers never fire requests.
7. As a user in hands-free mode who finished speaking and doesn't want to wait 1.2 seconds for silence detection, I want clicking `↑` or pressing the voice hotkey again to stop recording and transcribe right away, so that interactions feel snappy.
8. As a user pressing the global voice hotkey from any app—even if I recently inspected a background `Task`—I want my spoken request to always route to `Home`（WALLA · 专属对话）, so that casual voice prompts never accidentally pollute an unrelated `Task`.
9. As a user actively conversing with a specific `Task` in the Main Workbench `Task` detail view or an explicitly targeted `Task` inside the Dynamic Island drawer, I want clicking the microphone button next to that composer to route my spoken prompt directly to that `Task`, so that voice follow-ups work seamlessly per task.
10. As a user in the Main Workbench `Home` view, I want the same microphone button beside the `Home` composer so that voice input is consistent across both the Dynamic Island and Main Workbench.
11. As a user who already staged images or selected a browser tab `Context` in the composer before speaking, I want my spoken prompt to submit together with that staged `Context`, so that multimodal voice + visual/web workflows work naturally.
12. As a user with the default "auto-send after transcription" setting enabled, I want my transcribed speech to display briefly and submit immediately to the target conversation, so that voice feels truly hands-free.
13. As a user who prefers checking Chinese/English technical terms before sending, I want to toggle "review in composer before sending" in Voice settings so that transcribed text populates the composer draft and opens the input drawer/focuses the composer without auto-submitting.
14. As a user who spoke a question, I want WALLA to reply aloud ("echo voice with voice") with a concise 1–2 sentence spoken summary once the response finishes, while keeping long reports, lists, and code blocks silent on screen with only a brief spoken cue, so that voice replies feel natural without reading walls of text.
15. As a user who typed a question, I want WALLA to stay completely silent on reply unless I initiated that turn by voice, so that typed work never produces unexpected audio.
16. As a user listening to WALLA speak a reply, I want pressing the voice hotkey, clicking the Dynamic Island / mute speaker control, or submitting a new text message to interrupt and silence playback immediately, so that I always remain in control of audio output.
17. As a user who wants higher Chinese-English mixed recognition accuracy and punctuation offline, I want to click one button in Settings → 「语音交互」 to download the local `Silero VAD` + `SenseVoice-small (int8)` bundle (~232 MB) with live progress, SHA-256 integrity verification, and automatic mirror fallback if GitHub/HuggingFace is unreachable, so that offline local STT installs reliably in China and abroad.
18. As a user who wants warmer bilingual local TTS than default macOS voices, I want to optionally download `Kokoro-82M (v1.1-zh)` (~140 MB) from Settings → 「语音交互」 and switch between macOS native TTS and local Kokoro TTS (plus adjust speech speed or disable TTS entirely), so that spoken replies sound natural completely offline.
19. As a user managing disk space, I want to cancel an in-flight model download cleanly without leaving corrupted partial files and delete any downloaded voice model pack with one click (automatically falling back to Tier 0 if Tier 1 was active), so that storage remains transparent and reversible.
20. As a user whose microphone permission is `not-determined`, I want WALLA to request macOS microphone permission cleanly on first voice trigger, and if `denied` or `restricted`, show a clear one-line error with a button to open macOS Microphone privacy settings instead of recording silence.
21. As a user who denied Apple Speech Recognition permission (needed only by Tier 0) while granting Microphone permission, I want WALLA to explain that Tier 1 local STT does not require Apple Speech Recognition and offer a direct shortcut to download/use the local model, so that I am never trapped in a permission dead end.
22. As a privacy-conscious user, I want raw microphone PCM audio to live exclusively in memory during an active turn and be destroyed immediately after transcription with zero audio files written to disk, and I want Renderer CSP (`connect-src 'none'`, `script-src 'self'`) to remain untouched.
23. As a user configuring hotkeys in Settings → 「灵动岛与快捷键」, I want separate controls for the text drawer hotkey (`Alt+Space`) and the voice hotkey (default Right `Option`, plus optional hands-free combo fallbacks or `disabled`) with a cross-link to Settings → 「语音交互」, so that all shortcuts live in one predictable place.
24. As a user with `reduceMotion` enabled in WALLA or macOS Reduce Motion enabled, I want the `voice_listening` waveform and speaking indicator to degrade gracefully without distracting animation.
25. As a user whose local `voice-worker` (`utilityProcess`) crashes or runs on a non-macOS host without the Swift Helper, I want WALLA to recover cleanly with bounded restarts, fall back gracefully without crashing the app, and preserve all existing text/browser/screen workflows, `data/pi/` credentials, `usage_records`, and SQLite v8 data untouched.
26. As a user experiencing empty/silent speech (only background noise or < minimum speech duration) or missing configured LLM model when auto-sending, I want WALLA to surface a clear non-blocking status notice and preserve any transcribed text in the composer draft if sending fails, so that nothing is silently dropped.

## Implementation Decisions

### 1. 双热键路由、语音会话状态机与目标归属

- **热键分离与权限免扰**：
  - 文字抽屉热键保持 Wave 1 的 `hotkey`（默认 `Alt+Space`），职责不变。
  - 新增独立 `voiceHotkey`（默认 `'RightOption'`，可选 `'LeftOption'`、`'Fn'`、`'Alt+Shift+V'`、`'CommandOrControl+Shift+V'`、`'disabled'`；存储在 `data/voice-settings.json` 并投影到伴侣状态，不破坏 `window-state.json` v3）。
  - 修饰键类热键（`RightOption` / `LeftOption` / `Fn`）由 macOS Swift Helper 经 `NSEvent.flagsChanged` 监听按下与松手，**无需辅助功能或输入监控权限**：按住且未叠加其他键达到 **300 ms** 进入 `push_to_talk`（松手即停止采集并送转写）；未满 300 ms 松手进入 `hands_free`（再次短按或 1.2 s 静音自动停止；若按住期间叠加了其他键如 `Option+C`，Swift Helper 取消本次语音触发，绝不误伤系统快捷键或快捷输入）。
  - 组合键类热键（`Alt+Shift+V` 等）经 Electron `globalShortcut` 触发 `hands_free` 开关切换，冲突检测与备选提示沿用现有模式。
- **目标归属纪律**：
  - 全局语音热键与灵动岛悬停轻控台麦克风触发的会话，目标一律锁定为 `{ kind: 'home' }`（投递到 `Home` / `WALLA · 专属对话`）。
  - 灵动岛抽屉绑定具体 `Task` 时的麦克风按钮，以及主工作台单 `Task` 详情输入框旁的麦克风按钮，显式传入 `{ kind: 'task', taskId }`；主工作台 `Home` 输入框旁按钮传入 `{ kind: 'home' }`。
  - 若当前处于 `voice_listening` 时隐身（`stealth`）开启，显式按语音键自动退出隐身并展示 `voice_listening`（对齐 `Alt+Space` 显式唤醒规则）。
- **核心语音状态机契约（精简决策形态）**：

```ts
type VoiceTarget =
  | { kind: 'home' }
  | { kind: 'task'; taskId: string };

type VoiceTriggerMode = 'push_to_talk' | 'hands_free';

type VoicePhase =
  | 'idle'
  | 'starting'
  | 'listening'
  | 'transcribing'
  | 'speaking'
  | 'error';

type VoiceEngineTier = 'auto' | 'local' | 'native';

type VoiceStateSnapshot = {
  phase: VoicePhase;
  triggerMode: VoiceTriggerMode | null;
  target: VoiceTarget | null;
  activeSttTier: 'local' | 'native' | null;
  activeTtsTier: 'local' | 'native' | null;
  audioLevel: number;          // normalized 0..1 for waveform bars
  elapsedMs: number;
  partialTranscript: string;   // Tier 0 live partial or empty
  lastTranscript: string;
  error: { code: string; message: string; action?: 'open_mic_settings' | 'open_speech_settings' | 'open_voice_settings' } | null;
  permissions: {
    microphone: 'not-determined' | 'granted' | 'denied' | 'restricted' | 'unknown';
    speechRecognition: 'not-determined' | 'granted' | 'denied' | 'restricted' | 'unknown';
  };
  models: Record<'vad-silero' | 'stt-sensevoice-int8' | 'tts-kokoro-zh-en-int8', {
    installed: boolean;
    status: 'not_installed' | 'downloading' | 'verifying' | 'installed' | 'error';
    progress: number;          // 0..1
    bytesDownloaded: number;
    bytesTotal: number;
    sizeBytes: number;
    activeMirror: string | null;
    error: string | null;
  }>;
  settings: VoiceSettings;
  helperSpeechAvailable: boolean;
  workerStatus: 'idle' | 'ready' | 'degraded' | 'unsupported';
};
```

- **免手按断句与容错边界**：
  - `hands_free` 检测到有效人声后，尾部连续静音 **1200 ms** 自动结束录音送识别；若开口前持续静音超过 **8000 ms** 或整段录音达到 **60000 ms** 上限，则自动收尾（超时前已有人声则转写，全程静音则回 `idle` 并给轻提示，不发空消息）。
  - 若识别结果为空白，不触发发送，展示轻提示后回归静息；若自动直发时遇到未配置模型或任务锁定错误，将已识别文本回填到对应输入框草稿并给出清晰提示，绝不丢字。

### 2. 共用 Swift Helper 扩展（`native_speech` 统一音频 I/O 与 Tier 0 原生语音）

- **能力声明与零第三方依赖**：共用轻量 macOS Swift Helper 新增标准系统框架 `AVFoundation` 与 `Speech`，在 `ready` 事件的 `capabilities` 中按平台支持情况声明 `'native_speech'`（`display_geometry` / `drag_monitor` 保持完全向后兼容）。
- **NDJSON 语音扩展协议（全量 Zod `.strict()` 校验）**：
  - **热键监听**：新增请求 `set_voice_hotkey`（配置监听 `right_option` / `left_option` / `fn` / `none` 及长按阈值 `300 ms`），Helper 推送 `voice_hotkey` 事件（`{ action: 'ptt_start' | 'ptt_end' | 'hands_free_toggle' | 'cancel' }`）。
  - **权限探测**：新增请求 `get_speech_permissions`，返回 `microphone` 与 `speechRecognition` 状态（`AVCaptureDevice.authorizationStatus(for: .audio)` 与 `SFSpeechRecognizer.authorizationStatus()`）。
  - **统一内存采集**：新增请求 `start_audio_capture`（参数 `mode: 'pcm_stream' | 'native_stt'`、`locale: 'zh-CN' | 'en-US' | 'auto'`）与 `stop_audio_capture` / `cancel_audio_capture`。
    - `pcm_stream` 模式（供 Tier 1）：`AVAudioEngine` 采集并重采样为 16 kHz / 16-bit mono PCM，以有界分块（约 100 ms = 3200 B，经 base64 封装在受 `HELPER_MAX_LINE_BYTES` 保护的 `audio_chunk` 事件中，同时附带 `rmsLevel: 0..1`）推送给主进程转发至 `voice-worker`，绝不写任何临时音频文件。
    - `native_stt` 模式（供 Tier 0）：优先使用 macOS 26+ `SpeechTranscriber`（可用性运行时探测），否则回退 `SFSpeechRecognizer`（`requiresOnDeviceRecognition = true`），流式推送 `audio_level`、`native_stt_partial` 与结束时的 `native_stt_final`（或明确错误码如 `native_offline_unavailable` / `speech_permission_denied`）。
  - **统一音频播放与瞬时打断**：新增请求 `speak_native`（`text`, `rate` 走 `AVSpeechSynthesizer`，优先选用系统已装 enhanced/premium 语音）、`play_pcm`（接收 Tier 1 合成的采样率与内存 PCM 分块，由 `AVAudioPlayerNode` 播放）与 `stop_playback`（毫秒级打断任意播放并推送 `playback_ended` 事件）。
- **帧上限与内存安全**：所有 Helper 入站帧严守单行字节上限与 Zod `.strict()` 校验；采集或播放结束/取消/崩溃时立刻清空缓冲区与节点，确保原始音频只在活跃轮次驻留内存。

### 3. 隔离 `voice-worker`（`utilityProcess` + `sherpa-onnx-node`）与模型原子下载管理

- **独立 Worker 进程边界**：
  - 新增独立 Electron `utilityProcess` 入口 `voice-worker`（与 `pi-control-worker` / `pi-session-worker` 并列构建），作为全仓唯一允许加载 `sherpa-onnx-node` 的进程；机械护栏校验主进程及其共享 chunk 零 `sherpa-onnx-node` 运行时依赖，Renderer 亦零音频/推理依赖。
  - `voice-worker` 惰性拉起：仅在用户触发 Tier 1 录音或 Tier 1 TTS 且所需模型已就绪时启动，空闲超过可配置超时（默认 5 分钟）自动回收释放 RAM（约 400–600 MB），异常退出时向主进程回传错误并在允许时平滑降级 Tier 0。
  - Worker 消息协议（`postMessage` + Zod `.strict()`）：支持 `init_stt`（加载 `silero_vad.onnx` + `sensevoice-small` int8）、`push_pcm`（实时流式执行 C++ `Silero VAD`，回传 `vad_state: 'silence' | 'speech' | 'speech_end'` 供免手按 1.2 s 自动收尾）、`finish_stt`（对有效语音段一次性离线识别并立即清空内存缓冲，返回带标点文本）、`cancel_stt`（立即清缓冲）、`synthesize_tts`（加载 `kokoro-int8-multi-lang-v1_1` 按语速合成 Float32 PCM 块返回宿主转发播放）与 `shutdown`。
- **模型清单与原子下载管线**：
  - 三个独立受管模型包，存放在 `userData/data/models/voice/<modelId>/`：
    1. `vad-silero`（`silero_vad.onnx`，~2 MB，MIT，随 STT 包自动前置校验下载）
    2. `stt-sensevoice-int8`（`SenseVoice-small int8` + tokens，~230 MB，开源离线中英混说主力）
    3. `tts-kokoro-zh-en-int8`（`kokoro-int8-multi-lang-v1_1` + lexicon/voices，~140 MB，Apache-2.0，可选高质量中英 TTS）
  - 主进程使用 `net.fetch` 下载（完全在主进程完成，不触碰 Renderer CSP `connect-src 'none'`），每个模型声明主源（GitHub Releases / HuggingFace）与至少一个国内镜像（`hf-mirror` / ModelScope）以及固定 **SHA-256 校验值**；下载写入同盘临时目录，流式更新进度，校验通过后解压/核验必需文件并原子重命名就位；校验失败、取消或中断时立即清理临时目录，绝不留下半截坏包。
  - 支持一键删除单个模型包（删除前若 Worker 持有句柄先通知释放；若删除后当前活跃引擎为 `local`，自动切回可用 Tier 0 并刷新状态）；绝不触碰 `data/pi/`、`usage_records` 或任务目录。

### 4. 确定性「以声回声」摘要抽取、设置持久化与打包权限

- **确定性「以声回声」规则**：
  - 在 `Workbench` / `HostApp` 记录发起 `Run` 的输入来源标记（`origin: 'voice' | 'text'`，仅内存/会话运行期使用，**不修改 SQLite schema**，保持 `user_version = 8`）。
  - 仅当 `origin === 'voice'`、TTS 开关开启且对应 `Run` 正常完成（或进入需口头提醒的短交互结果）时，运行纯函数 `extractSpokenSummary(markdown)`：
    - 剔除围栏代码块、表格、图片、链接 URL 与 Markdown 符号，合并空白；
    - 若清洗后无有效自然语言正文（如纯代码块/纯链接），返回简短固定播报语（如「结果已整理好，可在灵动岛或工作台查看」）；
    - 否则按中英文句末标点提取前 1–2 句，硬上限约 **120 字**（超出时在自然边界截断，绝不朗读长文）。
  - 打断机制：用户按下语音键、点击灵动岛静音/播报状态、打开语音录音、提交新消息或应用退出时，主进程立即调用 `stopPlayback()` 打断当前 TTS。
- **独立持久化 `data/voice-settings.json`**：
  - 原子写入（`0o600` 权限，损坏/缺字段安全回退默认值），字段包含：`version: 1`、`voiceHotkey`（默认 `'RightOption'`）、`sttEngine`（`'auto' | 'local' | 'native'`，默认 `'auto'`：已装 Tier 1 优先用本地，否则无缝走 Tier 0）、`ttsEnabled`（默认 `true`，遵循「以声回声」仅语音轮播报）、`ttsEngine`（`'auto' | 'local' | 'native'`）、`ttsSpeed`（`0.8`–`1.4`，默认 `1.0`）、`autoSendAfterTranscription`（默认 `true`，关闭即为「识别后先核对」）、`downloadMirror`（`'auto' | 'global' | 'cn'`，默认 `'auto'`）、`languageHint`（`'auto' | 'zh' | 'en'`，默认 `'auto'`），以及面向后续增量的预留扩展位注释（不提前实现 Tier 2/`Paraformer`）。
  - 同步更新架构文档中的 `data/voice-settings.json` 数据字典。
- **声明式 IPC 契约（全部经 `IPC_MANIFEST` + Zod `.strict()`）**：
  - 新增通道（严守不含禁用词）：`getVoiceState`、`setVoiceSettings`、`startVoiceCapture`（`{ target, triggerMode }`）、`stopVoiceCapture`、`cancelVoiceCapture`、`stopVoicePlayback`、`downloadVoiceModel`、`cancelVoiceModelDownload`、`deleteVoiceModel`、`requestVoicePermission`、`openVoicePermissionSettings`；新增推送事件 `voice:state` 与 `voice:transcript-draft`（核对模式或发送失败兜底回填草稿）。
  - **严格保持 `src/electron/csp.mjs` 零改动**（继续维持 `connect-src 'none'` 与 `script-src 'self'`）。
- **UI 入口与设置页**：
  - **灵动岛 `voice_listening` 活态**：替换 Wave 1 的 `IslandReservedSlots` 语音占位，按 `notch` / `pill` 双形态与刘海避让铁律呈现左侧角色微像 + 实时音量驱动琥珀声波 + 状态/实时识别微字 + 右侧 `↑` 提前提交与 `×` 取消关闭（支持 `Esc` 取消、遵守 `reduceMotion`）；播报期间在抽屉/顶栏提供一键静音打断入口。
  - **全入口麦克风一致接入**：灵动岛悬停轻控台、灵动岛抽屉三段式底栏（移除「Wave 2 接入」提示，麦克风与播报按钮全部生效）、主工作台 `Home` 输入框与单 `Task` 详情输入框统一接入麦克风触发、录音/转写态反馈与静音控制；「识别后先核对」时将转写文本准确填入触发侧对应输入框并聚焦。
  - **设置页**：在「WALLA 能力」下新增独立分组「语音交互」（含权限状态与系统设置直达、Tier 0 / Tier 1 模型卡片及一键下载/进度/取消/镜像切换/删除、交互行为与 TTS 语速开关，以及跳转「灵动岛与快捷键」的快捷链接）；在「灵动岛与快捷键」新增「语音快捷键」选择器（含与文字热键同键冲突保护与跳回「语音交互」的链接）。
- **macOS 打包权限合规**：
  - 补齐 `NSMicrophoneUsageDescription`、`NSSpeechRecognitionUsageDescription` 与 macOS entitlements 文件（包含 `com.apple.security.device.audio-input` 及 Electron + `sherpa-onnx-node` 原生插件所需签名项），在 `asarUnpack` 覆盖 `sherpa-onnx` 原生二进制与动态库，同时保持本地 `package:dir` 默认 `identity: null` 可直接通过 `package:smoke`。

## Testing Decisions

测试原则：仅验证外部可观察行为、边界条件、错误码、降级链路与安全/隐私不变式，不耦合内部私有实现；复用 3 条现有高层接缝并只新增 1 条语音核心业务接缝：

1. **【新增核心 seam】`VoiceService` 宿主协调边界**
   - **覆盖范围**：通过注入薄端口（原生音频/语音端口、推理 Worker 端口、模型下载端口）测透：
     - 状态机完整流转（`idle → starting → listening [ptt / hands_free] → transcribing → idle/speaking/error`）、300 ms 长短按区分、1.2 s 静音自动收尾、8 s 无声超时、60 s 硬上限、`↑` 提前提交、`×`/`Esc` 立即取消并丢弃内存缓冲；
     - Tier 1 已安装优先 vs 未安装无缝降级 Tier 0 vs 无离线包/拒权时返回精确错误码与引导动作（含拒 Apple 语音识别但允许麦克风时引导切 Tier 1）；
     - 模型下载进度、SHA-256 校验通过后原子就位、哈希不匹配拒绝并清临时目录、主源失败自动切国内镜像、取消下载与一键删除回退 Tier 0；
     - `extractSpokenSummary` 确定性摘要（短句直读、剥离代码块/Markdown/URL、超长/纯代码改播短指引、仅语音轮触发、打字轮静音、抢话立即打断）；
     - `data/voice-settings.json` 原子写入、`0o600` 权限、损坏回退默认值，以及整个生命周期 **零音频文件落盘**断言。
   - **既有先例**：对标 `test/screen-capability.test.ts` 与 `test/screen-preferences` 的内存端口 + 临时目录隔离模式。

2. **【复用现有 seam】`HostApp` + `IPC_MANIFEST` + `DualWindowController` 宿主集成边界**
   - **覆盖范围**：
     - 全部新增语音 IPC 经 `IPC_MANIFEST` 精确双射、Zod `.strict()` 拒绝非法入参且通过禁用词检查；
     - 全局右 `Option` 始终路由至 `Home`，界面显式触发定向至目标 `Task`；隐身态按语音键自动退出隐身；`voice_listening` 占据灵动岛 8 级仲裁优先级 2（压过 `input`/`approval`/`delivery`，让位 `desktop_control`）；
     - 语音发起的 `Run` 完成后触发播报，新语音/新文本/点击静音立即打断；发送失败或核对模式推送草稿回填不丢字；`HostApp.shutdown()` 幂等清理音频采集、播放与 `voice-worker`；
     - `csp.mjs` 生产策略保持 `connect-src 'none'` 与 `script-src 'self'` 零变化，且 `data/pi/`、`usage_records`、SQLite v8 零修改。
   - **既有先例**：对标 `test/electron-ipc.test.ts`、`test/electron-ipc-channels.test.ts` 与 `test/window-topology.test.ts`。

3. **【复用现有 seam】双子进程协议与打包边界**
   - **覆盖范围**：
     - macOS 下真实编译并启动 `walla-helper`，验证 `ready` 声明 `native_speech`、`set_voice_hotkey`、`get_speech_permissions`、畸形帧 Zod `.strict()` 拒绝与 `shutdown` 优雅退出；非 macOS 自动跳过并由降级测试覆盖。
     - 独立 `voice-worker` 进程消息协议、崩溃/超时恢复、空闲回收，以及机械护栏断言主进程与共享构建产物 **零 `sherpa-onnx-node` 运行时导入**。
     - `electron-builder.yml` 权限声明与本地 `package:dir` + `package:smoke` 烟测全绿。
   - **既有先例**：对标 `test/macos-helper.test.ts`、`test/pi-worker-split.test.ts`、`test/pi-worker-runtime.test.js`、`test/ui-guardrails.test.js` 与 `scripts/package-smoke.mjs`。

4. **【复用现有 seam】Renderer `GoalLeadApi` UI 与双主题视觉烟测边界**
   - **覆盖范围**：
     - 通过 `fake-bridge.ts` 测试灵动岛 `voice_listening` 活态（`notch`/`pill` 避让、波形振幅、点击 `↑`/`×`、`Esc` 取消、核对模式草稿回填、TTS 静音打断、`reduceMotion`）、主工作台 `Home` 与 `Task` 详情麦克风按钮及状态同步、设置页「语音交互」（权限、下载进度、取消、镜像切换、删除、开关与互链）及「灵动岛与快捷键」语音热键配置；
     - `smoke:ui` 增补 `voice_listening`（双主题）与 `settings-voice`（双主题）截图与视口无裁切断言，满足非预览设置分组全覆盖护栏，并完成实际截图目检。
   - **既有先例**：对标 `test/ui/companion.test.tsx`、`test/ui/screen-settings.test.tsx`、`test/ui/screen-context.test.tsx` 与 `scripts/ui-smoke.mjs`。

5. **人工真机验收项（自动化无法替代，验收快照中如实列明）**
   - 真实物理麦克风收音质量、环境噪底与扬声器回声表现；
   - macOS 首次麦克风与 Apple 语音识别 TCC 系统弹窗、拒权后系统设置恢复；
   - 物理键盘右 `Option` 长按 ≥ 300 ms 对讲与短按免手按（含叠加 `Option+C` 不误触）手感；
   - 真实下载 `SenseVoice-small (int8)` 与 `Kokoro-82M (v1.1-zh)` 后的中英混说转写准确率、标点与 TTS 听感。

## Out of Scope

本规格严格限定于 **Wave 2**，以下内容明确排除：

- **额外语音引擎与云端旁路**：本波次不实现 `Paraformer` 逐字流式 STT 包、`whisper.cpp`、也不实现基于 `data/pi/auth.json` 的 Tier 2 云端 LLM 音频透传（仅保留配置/清单扩展位）。
- **常驻后台唤醒词**：绝不实现全时开麦离线唤醒词监听（如 "Hey WALLA"），也不落盘保存任何用户原始录音。
- **非官方逆向在线语音服务**：明确禁用 `edge-tts` 等非官方免费在线接口。
- **Wave 3 `Home` 自动拆任务与浏览器重审**：不实现 Agent 自动将语音或文字目标拆分为 1~N 并发 `Task`、近期任务自动续接或公开网页只读抓取/Chrome 扩展标签组改造。
- **Wave 4 静默自动看屏与桌面操控**：不实现停麦瞬间触发 `ScreenCaptureKit` 隐身抓屏、`NSWorkspace`/`AXUIElement` 前台上下文感知或 `CGEvent` 桌面操控（Wave 2 仅携带当前输入区已手动暂存的图片或网页 `Context`）。
- **Wave 5–7 后续波次**：不实施本地文件沙箱、不解除单任务并发锁、不执行 SQLite `v8 → v9` 迁移、不进行物理品牌重命名 `WALLA`，亦不引入定时任务调度。

## Further Notes

- **冻结依据**：本规格综合自 `ADR-0001`、`ADR-0003`、`ADR-0004`、`GLOSSARY.md`、v2 规划地图调研 03 与决策 07/08，以及两轮 `$grill-with-docs` 确认结论，可作为 `$to-tickets` 切分 Wave 2 垂直切片票据的唯一规格真源。
- **工作区前置提醒**：进入代码实施（`$implement` / `$implement-spec`）前，建议先确认并提交当前工作区中 14 个来自 Wave 1 `/retro` 的护栏加固改动，以确保 Wave 2 分支与 `$code-review` diff 边界干净。
- **全量验证门槛**：波次收口前必须跑通 `npm run check`（含 `tsc --noEmit`、`check:pi-sdk`、`check:ui`）、`npm run build`、`npm test`、`npm run smoke:ui -- --preset all --theme both --size 960x640`、`npm run package:dir && npm run package:smoke` 与 `git diff --check`（在 macOS 上串行执行 `npm test` 与 `smoke:ui` 避免真实窗口焦点互抢）。
