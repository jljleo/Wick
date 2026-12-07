# 01: 语音契约、独立配置持久化与 `VoiceService` 编排内核

**What to build:** 建立 Wave 2 语音能力的共享边界契约、独立配置持久化与核心宿主编排状态机，使整套「长短按触发 → 权限门禁 → Tier 1 优先 / Tier 0 兜底 → 1.2s 静音收尾与 60s 上限 → `↑` 提前提交 / `×` 取消 → 原始 PCM 纯内存零落盘 → 确定性『以声回声』摘要 → SHA-256 原子模型下载与国内镜像回退」可在不依赖真机硬件或真实大文件下载的情况下通过薄端口注入完整验证。

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

**Scope & file ownership:**
- **Owned files/dirs:** `src/voice/voice-contract.ts`, `src/voice/voice-preferences.ts`, `src/voice/voice-models.ts`, `src/voice/voice-summary.ts`, `src/voice/voice-service.ts`, `test/voice-service.test.ts`
- **Untouched areas:** `native/macos-helper/*`, `src/electron/*`, `src/core/*`, `src/renderer/*`, `src/storage/*`, `src/pi/*`, `package.json`, `electron-builder.yml`

**Canonical contracts:**

```ts
export const VOICE_HOTKEYS = [
  'RightOption',
  'LeftOption',
  'Fn',
  'Alt+Shift+V',
  'CommandOrControl+Shift+V',
  'disabled',
] as const;
export type VoiceHotkey = (typeof VOICE_HOTKEYS)[number];

export const VOICE_MODEL_IDS = [
  'vad-silero',
  'stt-sensevoice-int8',
  'tts-kokoro-zh-en-int8',
] as const;
export type VoiceModelId = (typeof VOICE_MODEL_IDS)[number];

export type VoiceTarget = { kind: 'home' } | { kind: 'task'; taskId: string };
export type VoiceTriggerMode = 'push_to_talk' | 'hands_free';
export type VoicePhase = 'idle' | 'starting' | 'listening' | 'transcribing' | 'speaking' | 'error';
export type VoiceEnginePreference = 'auto' | 'local' | 'native';
export type VoiceMirrorPreference = 'auto' | 'global' | 'cn';
export type VoiceLanguageHint = 'auto' | 'zh' | 'en';
export type VoicePermissionState = 'not-determined' | 'granted' | 'denied' | 'restricted' | 'unknown';
export type VoiceErrorAction = 'open_mic_settings' | 'open_speech_settings' | 'open_voice_settings';

export type VoiceSettings = {
  version: 1;
  voiceHotkey: VoiceHotkey;
  sttEngine: VoiceEnginePreference;
  ttsEnabled: boolean;
  ttsEngine: VoiceEnginePreference;
  ttsSpeed: number; // 0.8..1.4, default 1.0
  autoSendAfterTranscription: boolean; // default true
  downloadMirror: VoiceMirrorPreference; // default 'auto'
  languageHint: VoiceLanguageHint; // default 'auto'
};

export type VoiceModelRuntimeState = {
  id: VoiceModelId;
  installed: boolean;
  status: 'not_installed' | 'downloading' | 'verifying' | 'installed' | 'error';
  progress: number; // 0..1
  bytesDownloaded: number;
  bytesTotal: number;
  sizeBytes: number;
  activeMirror: string | null;
  error: string | null;
};

export type VoiceStateSnapshot = {
  phase: VoicePhase;
  triggerMode: VoiceTriggerMode | null;
  target: VoiceTarget | null;
  activeSttTier: 'local' | 'native' | null;
  activeTtsTier: 'local' | 'native' | null;
  audioLevel: number; // 0..1
  elapsedMs: number;
  partialTranscript: string;
  lastTranscript: string;
  error: { code: string; message: string; action?: VoiceErrorAction } | null;
  permissions: {
    microphone: VoicePermissionState;
    speechRecognition: VoicePermissionState;
  };
  models: Record<VoiceModelId, VoiceModelRuntimeState>;
  settings: VoiceSettings;
  helperSpeechAvailable: boolean;
  workerStatus: 'idle' | 'ready' | 'degraded' | 'unsupported';
};

export type VoiceTranscriptDelivery = {
  text: string;
  target: VoiceTarget;
  autoSend: boolean;
};

// Thin ports injected into VoiceService (implemented by Ticket 02, 03, 04)
export interface VoiceAudioPort {
  isAvailable(): boolean;
  getPermissions(): Promise<{ microphone: VoicePermissionState; speechRecognition: VoicePermissionState }>;
  requestMicrophonePermission(): Promise<VoicePermissionState>;
  openPermissionSettings(kind: 'microphone' | 'speechRecognition'): Promise<void>;
  startCapture(input: { mode: 'pcm_stream' | 'native_stt'; locale: VoiceLanguageHint }): Promise<void>;
  stopCapture(): Promise<void>;
  cancelCapture(): Promise<void>;
  speakNative(input: { text: string; rate: number }): Promise<void>;
  playPcm(input: { sampleRate: number; pcm16: Uint8Array }): Promise<void>;
  stopPlayback(): Promise<void>;
}

export interface VoiceInferencePort {
  getStatus(): 'idle' | 'ready' | 'degraded' | 'unsupported';
  initStt(input: { vadModelPath: string; sttModelDir: string; languageHint: VoiceLanguageHint }): Promise<void>;
  pushPcm(pcm16: Uint8Array): Promise<{ vadState: 'silence' | 'speech' | 'speech_end' }>;
  finishStt(): Promise<{ text: string }>;
  cancelStt(): Promise<void>;
  synthesizeTts(input: { ttsModelDir: string; text: string; speed: number }): Promise<{ sampleRate: number; pcm16: Uint8Array }>;
  releaseModels(): Promise<void>;
  shutdown(): Promise<void>;
}
```

- [ ] `voice-contract.ts` 所有 Zod schema 均带 `.strict()` 校验；非法 `voiceHotkey`、超界 `ttsSpeed`（`< 0.8` 或 `> 1.4`）、空 `taskId` 或未知字段均抛出校验失败（400 级 `UserError`）
- [ ] `VoicePreferences` 读写 `data/voice-settings.json` 使用同盘临时文件原子重命名与 `0o600` 权限；文件缺失或 JSON 损坏时安全回退默认值且不崩溃
- [ ] `VoiceService` 正确执行状态机流转：`idle → starting → listening → transcribing → idle/speaking/error`；`push_to_talk` 收到 `stopCapture` 立即收尾；`hands_free` 在检测到人声后尾部静音达到 `1200 ms` 自动收尾、开口前静音超过 `8000 ms` 或总时长达到 `60000 ms` 自动截断（全程无声回 `idle` 且不投递空消息）
- [ ] 点击/调用 `cancelCapture` 时立刻中止采集并丢弃全部内存 PCM/转写缓冲，绝不触发 `onTranscriptReady`；识别结果为空白字符串时给出轻提示且不触发发送
- [ ] 引擎自动路由与权限门禁：`sttEngine: 'auto'` 在 `vad-silero` + `stt-sensevoice-int8` 均已安装且 `workerStatus !== 'unsupported'` 时优先走 Tier 1，否则无缝降级 Tier 0；麦克风为 `not-determined` 时触发请求，`denied`/`restricted` 返回 `code: 'microphone_denied'` + `action: 'open_mic_settings'`；Tier 0 遇 `speechRecognition === 'denied'` 但麦克风已授权时返回 `code: 'speech_recognition_denied'` + `action: 'open_voice_settings'` 并提示可切 Tier 1 本地包
- [ ] 模型管理（`voice-models.ts`）：下载写入 `userData/data/models/voice/.tmp-*`，实时上报进度；SHA-256 校验通过后原子重命名至 `<modelId>/`；SHA-256 不匹配或网络错误时清理临时目录并自动按镜像顺序回退；`cancelDownload` 立即中止并清理临时文件；`deleteModel` 先调用 `releaseModels()` 再删除目标目录，不触碰 `data/pi/` 或任务目录
- [ ] 确定性播报摘要 `extractSpokenSummary(markdown)`：剔除围栏代码块、Markdown 语法、表格与 URL；正常正文提取前 1–2 句且不超过 ~120 字；纯代码或清洗后无自然语言正文时返回短指引语（如「结果已整理好，可在灵动岛或工作台查看」）；`ttsEnabled: false` 时不触发播报，新录音/新消息/显式停止时立刻 `stopPlayback()`
- [ ] 原始音频零落盘断言：完整录音→转写→取消/完成周期结束后，检查临时 `userDataDir` 下零 `.wav`/`.pcm`/`.mp3`/`.m4a`/`.ogg` 音频文件残留
- [ ] Verification commands pass: `npm run check && node --test test/voice-service.test.ts`
