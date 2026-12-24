import {
  DEFAULT_VOICE_SETTINGS,
  openVoicePermissionSettingsInputSchema,
  parseVoiceInput,
  startVoiceCaptureInputSchema,
  voiceModelIdSchema,
  type VoiceAudioPort,
  type VoiceErrorAction,
  type VoiceInferencePort,
  type VoiceModelId,
  type VoiceModelRuntimeState,
  type VoicePermissionState,
  type VoiceSettings,
  type VoiceStateSnapshot,
  type VoiceTarget,
  type VoiceTranscriptDelivery,
  type VoiceTriggerMode,
} from './voice-contract.ts';
import type { VoiceModelManager } from './voice-models.ts';
import type { VoicePreferences } from './voice-preferences.ts';
import { tidyDictation, type Dictation } from './dictation.ts';
import { extractSpokenSummary } from './voice-summary.ts';

export type VoiceTimers = {
  setTimeout(handler: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
  now(): number;
};

export type VoiceServiceOptions = {
  audioPort: VoiceAudioPort;
  inferencePort: VoiceInferencePort;
  preferences: VoicePreferences;
  models: VoiceModelManager;
  onTranscriptReady?: (delivery: VoiceTranscriptDelivery) => Promise<void> | void;
  onStateChanged?: (snapshot: VoiceStateSnapshot) => void;
  timers?: VoiceTimers;
  silenceStopMs?: number;
  initialSilenceTimeoutMs?: number;
  maxCaptureMs?: number;
  holdMs?: number;
  nativeSpeechRequiresPackagedApp?: boolean;
  transcribingTimeoutMs?: number;
  errorAutoClearMs?: number;
  actionErrorAutoClearMs?: number;
};

export type VoiceAudioChunkInput = {
  pcm16?: Uint8Array;
  pcm16Base64?: string;
  sampleRate: number;
  rmsLevel: number;
};

const SPEECH_LEVEL_THRESHOLD = 0.05;

const defaultTimers: VoiceTimers = {
  setTimeout: (handler, ms) => setTimeout(handler, ms),
  clearTimeout: handle => clearTimeout(handle as ReturnType<typeof setTimeout>),
  now: () => Date.now(),
};

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

function cloneTarget(target: VoiceTarget): VoiceTarget {
  return { ...target };
}

export class VoiceService {
  readonly holdMs: number;
  readonly #audioPort: VoiceAudioPort;
  readonly #inferencePort: VoiceInferencePort;
  readonly #preferences: VoicePreferences;
  readonly #models: VoiceModelManager;
  readonly #onTranscriptReady?: VoiceServiceOptions['onTranscriptReady'];
  readonly #onStateChanged?: VoiceServiceOptions['onStateChanged'];
  readonly #timers: VoiceTimers;
  readonly #silenceStopMs: number;
  readonly #initialSilenceTimeoutMs: number;
  readonly #maxCaptureMs: number;
  readonly #nativeSpeechRequiresPackagedApp: boolean;
  readonly #transcribingTimeoutMs: number;
  readonly #errorAutoClearMs: number;
  readonly #actionErrorAutoClearMs: number;
  readonly #listeners = new Set<(snapshot: VoiceStateSnapshot) => void>();

  #settings: VoiceSettings = { ...DEFAULT_VOICE_SETTINGS };
  #phase: VoiceStateSnapshot['phase'] = 'idle';
  #triggerMode: VoiceTriggerMode | null = null;
  #target: VoiceTarget | null = null;
  #dictation?: Dictation & { controller: AbortController; raw: boolean; stage: 'held' | 'stopping' | 'stopped'; final?: string; pending?: string };
  #uninserted?: { appName: string; uninsertedText: string };
  #activeSttTier: 'local' | 'native' | null = null;
  #activeTtsTier: 'local' | 'native' | null = null;
  #audioLevel = 0;
  #startedAt = 0;
  #elapsedMs = 0;
  #partialTranscript = '';
  #lastTranscript = '';
  #error: VoiceStateSnapshot['error'] = null;
  #permissions: VoiceStateSnapshot['permissions'] = { microphone: 'unknown', speechRecognition: 'unknown' };
  #helperSpeechAvailable = false;
  #workerStatus: VoiceStateSnapshot['workerStatus'] = 'idle';
  #playbackGeneration = 0;
  #speechDetected = false;
  #lastSpeechAt = 0;
  #session = 0;
  /** Serializes local PCM pushes so a stop can wait for the tail frames of this run. */
  #pcmQueue: Promise<unknown> = Promise.resolve();
  #cancelled = false;
  #shutdown = false;
  #initialTimer: unknown = null;
  #silenceTimer: unknown = null;
  #maxTimer: unknown = null;
  #transcribeTimer: unknown = null;
  #errorClearTimer: unknown = null;

  constructor(options: VoiceServiceOptions) {
    this.#audioPort = options.audioPort;
    this.#inferencePort = options.inferencePort;
    this.#preferences = options.preferences;
    this.#models = options.models;
    this.#onTranscriptReady = options.onTranscriptReady;
    this.#onStateChanged = options.onStateChanged;
    this.#timers = options.timers ?? defaultTimers;
    this.#silenceStopMs = options.silenceStopMs ?? 1200;
    this.#initialSilenceTimeoutMs = options.initialSilenceTimeoutMs ?? 8000;
    this.#maxCaptureMs = options.maxCaptureMs ?? 60000;
    this.holdMs = options.holdMs ?? 300;
    this.#nativeSpeechRequiresPackagedApp = options.nativeSpeechRequiresPackagedApp ?? false;
    this.#transcribingTimeoutMs = options.transcribingTimeoutMs ?? 10_000;
    this.#errorAutoClearMs = options.errorAutoClearMs ?? 2_500;
    this.#actionErrorAutoClearMs = options.actionErrorAutoClearMs ?? Math.max(this.#errorAutoClearMs, 4_000);
  }

  subscribe(listener: (snapshot: VoiceStateSnapshot) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  getState(): VoiceStateSnapshot {
    return this.#snapshot();
  }

  async load(options: { skipPreferences?: boolean } = {}): Promise<VoiceStateSnapshot> {
    if (!options.skipPreferences) await this.loadPreferences();
    try {
      this.#permissions = await this.#audioPort.getPermissions();
    } catch {
      this.#permissions = { microphone: 'unknown', speechRecognition: 'unknown' };
    }
    await this.#models.init();
    this.#workerStatus = this.#safeWorkerStatus();
    this.#helperSpeechAvailable = this.#safeAvailable();
    this.#emit();
    return this.#snapshot();
  }

  async loadPreferences(): Promise<VoiceSettings> {
    this.#settings = await this.#preferences.get();
    this.#emit();
    return { ...this.#settings };
  }

  async setSettings(input: VoiceSettings): Promise<VoiceSettings> {
    const settings = await this.#preferences.set(input);
    this.#settings = settings;
    if (!settings.ttsEnabled && this.#phase === 'speaking') await this.#stopPlaybackInternal();
    this.#emit();
    return settings;
  }

  async getPermissions(): Promise<VoiceStateSnapshot['permissions']> {
    this.#permissions = await this.#audioPort.getPermissions();
    this.#emit();
    return { ...this.#permissions };
  }

  async requestPermission(): Promise<VoicePermissionState> {
    const microphone = await this.#audioPort.requestMicrophonePermission();
    this.#permissions = { ...this.#permissions, microphone };
    this.#emit();
    return microphone;
  }

  async openPermissionSettings(kind: 'microphone' | 'speechRecognition'): Promise<void> {
    const input = parseVoiceInput(openVoicePermissionSettingsInputSchema, { kind }, '权限设置参数无效。');
    await this.#audioPort.openPermissionSettings(input.kind);
  }

  /** Single source of truth for "a capture owns the microphone right now". */
  isCapturing(): boolean {
    return this.#phase === 'starting' || this.#phase === 'listening' || this.#phase === 'transcribing';
  }

  /** Keeps the island alive while the submitted voice turn waits for its reply. */
  beginReply(): void {
    if (this.#uninserted || this.isCapturing() || this.#phase === 'speaking') return;
    this.#clearErrorClearTimer();
    this.#phase = 'replying';
    this.#triggerMode = null;
    this.#target = null;
    this.#activeTtsTier = null;
    this.#error = null;
    this.#emit();
  }

  endReply(): void {
    if (this.#phase !== 'replying') return;
    this.#phase = 'idle';
    this.#emit();
  }

  async startCapture(input: { target: VoiceTarget; triggerMode?: VoiceTriggerMode }): Promise<void> {
    const parsed = parseVoiceInput(startVoiceCaptureInputSchema, input, '语音采集参数无效。');
    await this.#start(cloneTarget(parsed.target), parsed.triggerMode ?? 'push_to_talk');
  }

  dictationUnavailable(): void {
    if (this.#phase === 'idle') this.#fail('dictation_unavailable', '请先将光标放在可编辑的非密码文本框内。');
  }

  interruptForDictation(): boolean {
    if (!this.isCapturing() || this.#dictation) return false;
    this.#partialTranscript = '';
    this.#fail('dictation_conflict', '已取消上一段录音，没有发送。请重新按住听写键。');
    return true;
  }

  async startDictation(session: Dictation): Promise<void> {
    if (this.isCapturing() || this.#uninserted || this.#shutdown) return;
    this.#dictation = { ...session, controller: new AbortController(), raw: this.#settings.dictationMode === 'raw', stage: 'held' };
    await this.#start(null, 'push_to_talk');
  }

  async endDictation(token: string, cancelled = false): Promise<void> {
    const active = this.#dictation;
    if (!active || active.token !== token) return;
    if (cancelled || this.#phase === 'starting') return this.cancelCapture();
    if (active.stage !== 'held') return;
    active.stage = 'stopping';
    await this.stopCapture();
  }

  async #start(target: VoiceTarget | null, mode: VoiceTriggerMode): Promise<void> {
    if (this.isCapturing() || this.#shutdown || this.#uninserted) return;
    // 先进代际与状态再 await：并发调用与取消都能在第一个挂起点之前看到新会话。
    this.#session += 1;
    const session = this.#session;
    this.#cancelled = false;
    this.#clearErrorClearTimer();
    this.#phase = 'starting';
    this.#triggerMode = mode;
    this.#target = target;
    this.#activeSttTier = null;
    this.#activeTtsTier = null;
    this.#error = null;
    this.#lastTranscript = '';
    this.#resetCaptureMetrics();
    this.#emit();

    await this.#stopPlaybackInternal();
    if (session !== this.#session) return;

    if (this.#dictation?.canStart) {
      const allowed = await this.#dictation.canStart().catch(() => false);
      if (session !== this.#session) return;
      if (!allowed) {
        this.#fail('dictation_unavailable', '请检查辅助功能权限与桌面操控开关。', 'open_voice_settings');
        return;
      }
    }
    const microphone = await this.#ensureMicrophone();
    if (session !== this.#session) return;
    if (microphone !== 'granted') {
      this.#fail('microphone_denied', '麦克风权限未开启，请在系统设置中允许 Wick 使用麦克风。', 'open_mic_settings');
      return;
    }

    this.#workerStatus = this.#safeWorkerStatus();
    let tier = this.#selectSttTier();
    if (tier === 'native' && (this.#permissions.speechRecognition === 'denied' || this.#permissions.speechRecognition === 'restricted')) {
      this.#fail(
        'speech_recognition_denied',
        '系统语音识别权限被拒绝。可在「语音交互」设置中下载本地语音模型（Tier 1），无需系统语音识别权限。',
        'open_voice_settings',
      );
      return;
    }
    if (tier === 'local' && !this.#localSttReady()) {
      this.#fail('local_model_missing', '本地语音模型尚未下载，请先在「语音交互」中下载。', 'open_voice_settings');
      return;
    }

    if (tier === 'local') {
      try {
        await this.#inferencePort.initStt({
          vadModelPath: this.#vadModelPath(),
          sttModelDir: this.#models.getModelDir('stt-sensevoice-int8'),
          languageHint: this.#settings.languageHint,
        });
      } catch {
        if (session !== this.#session) return;
        this.#workerStatus = this.#safeWorkerStatus();
        if (this.#settings.sttEngine !== 'auto') {
          this.#fail('local_model_error', '本地语音模型加载失败，可稍后重试或切换到系统语音识别。', 'open_voice_settings');
          return;
        }
        if (this.#permissions.speechRecognition === 'denied' || this.#permissions.speechRecognition === 'restricted') {
          this.#fail(
            'speech_recognition_denied',
            '系统语音识别权限被拒绝。可在「语音交互」设置中下载本地语音模型（Tier 1），无需系统语音识别权限。',
            'open_voice_settings',
          );
          return;
        }
        tier = 'native';
      }
    }
    if (session !== this.#session) return;
    // Under `npm start` macOS attributes the TCC prompt to the launching terminal and aborts the helper.
    if (
      tier === 'native'
      && this.#nativeSpeechRequiresPackagedApp
      && this.#permissions.speechRecognition === 'not-determined'
    ) {
      this.#fail(
        'native_speech_requires_packaged_app',
        '开发模式无法请求系统语音识别，请下载本地模型或运行打包版',
        'open_voice_settings',
      );
      return;
    }

    try {
      await this.#audioPort.startCapture({
        mode: tier === 'local' ? 'pcm_stream' : 'native_stt',
        locale: this.#settings.languageHint,
      });
    } catch {
      if (session !== this.#session) return;
      this.#fail('capture_failed', '无法启动麦克风采集，请稍后重试。', 'open_mic_settings');
      return;
    }
    if (session !== this.#session) return;

    this.#activeSttTier = tier;
    this.#phase = 'listening';
    this.#startedAt = this.#timers.now();
    this.#scheduleCaptureTimers();
    this.#emit();
  }

  async stopCapture(): Promise<void> {
    if (this.#phase !== 'listening' || (this.#dictation && this.#dictation.stage !== 'stopping')) return;
    const session = this.#session;
    this.#clearTimers();
    this.#phase = 'transcribing';
    this.#elapsedMs = Math.max(0, this.#timers.now() - this.#startedAt);
    this.#audioLevel = 0;
    this.#emit();
    if (this.#activeSttTier === 'native') this.#scheduleTranscribeTimeout();

    const stopped = await this.#audioPort.stopCapture().then(() => true, () => false);
    if (session !== this.#session) return;
    if (this.#dictation && !stopped) {
      this.#fail('dictation_interrupted', '听写中断，请重试。');
      return;
    }
    if (this.#dictation) this.#dictation.stage = 'stopped';
    if (this.#dictation?.final !== undefined) return this.#deliver(this.#dictation.final);
    if (this.#activeSttTier === 'local') {
      // 停麦响应可能晚于尾帧事件：先等本轮所有分块送达推理，再收口转写。
      await this.#pcmQueue;
    }
    if (session !== this.#session || this.#cancelled) return;
    if (this.#activeSttTier !== 'local') return;

    try {
      const { text } = await this.#inferencePort.finishStt();
      if (session !== this.#session || this.#cancelled) return;
      await this.#deliver(text);
    } catch {
      if (session !== this.#session) return;
      this.#fail('transcription_failed', '语音识别失败，请再试一次。');
    }
  }

  async cancelCapture(): Promise<void> {
    const wasActive = this.isCapturing();
    const pending = this.#dictation && (this.#dictation.pending ?? this.#dictation.final ?? this.#partialTranscript);
    this.#uninserted = undefined;
    if (pending?.trim()) {
      this.#fail('dictation_cancelled', '听写已取消。');
      return;
    }
    this.#dictation?.controller.abort();
    this.#dictation = undefined;
    const wasSpeaking = this.#phase === 'speaking';
    // 同步复位状态与错误横幅，再等待端口收尾：调用者立刻能看到「已取消」。
    this.#session += 1;
    this.#cancelled = true;
    this.#clearTimers();
    this.#resetCaptureMetrics();
    this.#activeSttTier = null;
    this.#activeTtsTier = null;
    this.#phase = 'idle';
    this.#triggerMode = null;
    this.#target = null;
    this.#error = null;
    this.#emit();
    if (wasSpeaking) await this.#stopPlaybackInternal();
    if (wasActive) {
      await this.#audioPort.cancelCapture().catch(() => {});
      await this.#inferencePort.cancelStt().catch(() => {});
    }
  }

  /** Immediately dismisses a visible voice error banner without affecting active capture or TTS playback. */
  dismissError(): boolean {
    if (this.#phase !== 'error' || !this.#error) return false;
    this.#uninserted = undefined;
    this.#clearErrorClearTimer();
    this.#phase = 'idle';
    this.#error = null;
    this.#emit();
    return true;
  }

  async stopPlayback(): Promise<void> {
    await this.#stopPlaybackInternal();
  }

  async speakReply(markdown: string): Promise<void> {
    if (this.isCapturing() || this.#uninserted) return;
    const text = extractSpokenSummary(markdown);
    if (!text || !this.#settings.ttsEnabled) {
      this.endReply();
      return;
    }
    this.#clearErrorClearTimer();
    // 守住本次播报的代号：等待 stopPlayback 期间可能已经有新录音/新播报接管。
    const gen = ++this.#playbackGeneration;
    await this.#stopPlaybackInternal(false);
    if (gen !== this.#playbackGeneration || this.isCapturing()) return;
    const tier = this.#selectTtsTier();
    this.#activeTtsTier = tier;
    this.#phase = 'speaking';
    this.#error = null;
    this.#emit();
    try {
      if (tier === 'local') {
        const { sampleRate, pcm16 } = await this.#inferencePort.synthesizeTts({
          ttsModelDir: this.#models.getModelDir('tts-kokoro-zh-en-int8'),
          text,
          speed: this.#settings.ttsSpeed,
        });
        if (gen !== this.#playbackGeneration || this.#phase !== 'speaking') return;
        await this.#audioPort.playPcm({ sampleRate, pcm16 });
      } else {
        if (gen !== this.#playbackGeneration || this.#phase !== 'speaking') return;
        await this.#audioPort.speakNative({ text, rate: this.#settings.ttsSpeed });
      }
    } catch {
      if (gen !== this.#playbackGeneration || this.#phase !== 'speaking') return;
      if (tier === 'local' && this.#settings.ttsEngine === 'auto') {
        this.#activeTtsTier = 'native';
        this.#emit();
        try {
          await this.#audioPort.speakNative({ text, rate: this.#settings.ttsSpeed });
          return;
        } catch {
          if (gen !== this.#playbackGeneration || this.#phase !== 'speaking') return;
        }
      }
      this.#fail('tts_failed', '语音播报失败。');
    }
  }

  async downloadModel(id: VoiceModelId): Promise<VoiceModelRuntimeState> {
    const modelId = parseVoiceInput(voiceModelIdSchema, id, '未知的语音模型。');
    if (modelId === 'stt-sensevoice-int8' && !this.#models.isInstalled('vad-silero')) {
      await this.#downloadOne('vad-silero');
    }
    return this.#downloadOne(modelId);
  }

  async cancelModelDownload(id: VoiceModelId): Promise<void> {
    const modelId = parseVoiceInput(voiceModelIdSchema, id, '未知的语音模型。');
    await this.#models.cancelDownload(modelId);
    // STT 与它依赖的 VAD 是同一份下载进度，取消一个必须停下另一个。
    if (modelId === 'stt-sensevoice-int8') await this.#models.cancelDownload('vad-silero');
    this.#emit();
  }

  async deleteModel(id: VoiceModelId): Promise<void> {
    const modelId = parseVoiceInput(voiceModelIdSchema, id, '未知的语音模型。');
    const reliedOnLocal = this.#activeSttTier === 'local' || this.#activeTtsTier === 'local';
    // 先停采集再卸载模型：反序会让正在用的 worker 在释放后继续收尾。
    if (this.isCapturing()) await this.cancelCapture();
    await this.#inferencePort.releaseModels().catch(() => {});
    await this.#models.deleteModel(modelId);
    if (reliedOnLocal) {
      this.#activeSttTier = null;
      this.#activeTtsTier = null;
    }
    this.#workerStatus = this.#safeWorkerStatus();
    this.#emit();
  }

  handleVoiceHotkey(action: 'ptt_start' | 'ptt_end' | 'hands_free_toggle' | 'cancel'): void {
    if (this.#dictation) return;
    if (action === 'cancel') {
      if (this.#triggerMode === 'push_to_talk' && (this.#phase === 'starting' || this.#phase === 'listening')) {
        void this.cancelCapture();
      }
      return;
    }
    if (action === 'ptt_start') {
      void this.startCapture({ target: { kind: 'home' }, triggerMode: 'push_to_talk' });
      return;
    }
    if (action === 'ptt_end') {
      if (this.#triggerMode !== 'push_to_talk') return;
      if (this.#phase === 'listening') {
        void this.stopCapture();
      } else if (this.#phase === 'starting') {
        void this.cancelCapture();
      }
      return;
    }
    if (this.#phase === 'listening') {
      void this.stopCapture();
      return;
    }
    if (this.#phase === 'starting' || this.#phase === 'transcribing') {
      void this.cancelCapture();
      return;
    }
    void this.startCapture({ target: { kind: 'home' }, triggerMode: 'hands_free' });
  }

  async handleAudioChunk(input: VoiceAudioChunkInput): Promise<void> {
    // helper 在 stop_capture 响应前吐出尾帧；转写阶段仍属于本次录音，不能直接丢掉。
    const tailFrame = this.#phase === 'transcribing' && this.#activeSttTier === 'local';
    if (this.#phase !== 'listening' && !tailFrame) return;
    const pcm16 = input.pcm16 ?? (input.pcm16Base64 ? Buffer.from(input.pcm16Base64, 'base64') : null);
    const session = this.#session;
    if (this.#activeSttTier === 'local') {
      // Tier 1 波形只取 RMS 电平；语音/静音判定全权交给 VAD，避免背景噪声触发尾部静音。
      this.#audioLevel = clamp01(input.rmsLevel);
      if (pcm16) {
        try {
          // 顺序队列：尾帧可能与 stopCapture 并发抵达，finishStt 前必须先等它落完。
          const push = this.#pcmQueue.then(() => this.#inferencePort.pushPcm(pcm16));
          this.#pcmQueue = push.catch(() => {});
          const { vadState } = await push;
          // 迟到分块属于已结束的会话，不能改写新一轮的 VAD 状态。
          if (session !== this.#session) return;
          if (this.#phase !== 'listening') return;
          this.#applyVadState(vadState);
        } catch {
          // 上一轮会话被取消/替换后，迟到的推理失败属于旧录音，不能把新录音打成错误态。
          if (session !== this.#session || this.#phase !== 'listening') return;
          this.#fail('inference_failed', '本地语音识别中断，请再试一次。');
          return;
        }
      }
    } else {
      this.#observeLevel(input.rmsLevel);
    }
    this.#emit();
  }

  handleAudioLevel(rmsLevel: number): void {
    if (this.#phase !== 'listening') return;
    this.#observeLevel(rmsLevel);
    this.#emit();
  }

  handleNativeSttPartial(text: string): void {
    if (this.#activeSttTier !== 'native') return;
    if (this.#phase !== 'listening' && this.#phase !== 'transcribing') return;
    this.#partialTranscript = text;
    if (text.trim()) {
      this.#speechDetected = true;
      this.#lastSpeechAt = this.#timers.now();
      this.#clearInitialTimer();
      this.#clearSilenceTimer();
    }
    this.#emit();
  }

  async handleNativeSttFinal(text: string): Promise<void> {
    if (this.#activeSttTier !== 'native') return;
    if (this.#phase !== 'listening' && this.#phase !== 'transcribing') return;
    if (this.#dictation && this.#dictation.stage !== 'stopped') {
      this.#dictation.final = text;
      if (this.#dictation.stage === 'held') {
        this.#fail('dictation_interrupted', '识别提前结束，可能只听到部分内容。未回填。');
      }
      return;
    }
    const session = this.#session;
    this.#clearTimers();
    if (this.#phase === 'listening') {
      this.#phase = 'transcribing';
      this.#emit();
      await this.#audioPort.stopCapture().catch(() => {});
    }
    if (session !== this.#session || this.#cancelled) return;
    await this.#deliver(text);
  }

  handleNativeSttError(error: { code: string; message: string }): void {
    if (this.#dictation && error.code === 'helper_unavailable') {
      this.#fail(error.code, error.message);
      return;
    }
    // 只处理仍在进行的原生识别：播报中/空闲时的迟到错误不能打断 TTS 或清空状态。
    if (this.#activeSttTier !== 'native') return;
    if (this.#phase !== 'listening' && this.#phase !== 'transcribing') return;
    this.#clearTimers();
    void this.#audioPort.cancelCapture().catch(() => {});
    void this.#inferencePort.cancelStt().catch(() => {});
    const needsSettings = /permission|denied/i.test(error.code) || error.code === 'native_offline_unavailable';
    const action: VoiceErrorAction | undefined = needsSettings ? 'open_voice_settings' : undefined;
    const message = error.code === 'native_offline_unavailable'
      ? '系统未安装离线听写包，可在「语音交互」中下载本地离线模型。'
      : error.message || '系统语音识别失败。';
    this.#fail(error.code || 'native_stt_failed', message, action);
  }

  handlePlaybackEnded(reason: 'completed' | 'interrupted' | 'error'): void {
    if (this.#phase !== 'speaking') return;
    this.#activeTtsTier = null;
    if (reason === 'error') {
      this.#fail('tts_failed', '语音播报失败。');
      return;
    }
    this.#phase = 'idle';
    this.#emit();
  }

  async shutdown(): Promise<void> {
    if (this.#shutdown) return;
    this.#shutdown = true;
    this.#dictation?.controller.abort();
    this.#dictation = undefined;
    this.#uninserted = undefined;
    this.#session += 1;
    this.#clearTimers();
    await this.#stopPlaybackInternal();
    await this.#audioPort.cancelCapture().catch(() => {});
    await this.#inferencePort.cancelStt().catch(() => {});
    await this.#inferencePort.shutdown().catch(() => {});
    this.#activeSttTier = null;
    this.#activeTtsTier = null;
    this.#phase = 'idle';
    this.#emit();
    this.#listeners.clear();
  }

  async #ensureMicrophone(): Promise<VoicePermissionState> {
    this.#permissions = await this.#audioPort.getPermissions().catch(() => this.#permissions);
    if (this.#permissions.microphone === 'not-determined') {
      const result = await this.#audioPort.requestMicrophonePermission().catch(() => 'unknown' as const);
      this.#permissions = { ...this.#permissions, microphone: result };
    }
    return this.#permissions.microphone;
  }

  #localSttReady(): boolean {
    return this.#models.isInstalled('vad-silero') && this.#models.isInstalled('stt-sensevoice-int8');
  }

  #selectSttTier(): 'local' | 'native' {
    const localAvailable = this.#localSttReady() && this.#workerStatus !== 'unsupported';
    if (this.#settings.sttEngine === 'native') return 'native';
    if (this.#settings.sttEngine === 'local') return 'local';
    return localAvailable ? 'local' : 'native';
  }

  #selectTtsTier(): 'local' | 'native' {
    const localAvailable = this.#models.isInstalled('tts-kokoro-zh-en-int8') && this.#workerStatus !== 'unsupported';
    if (this.#settings.ttsEngine === 'local') return localAvailable ? 'local' : 'native';
    if (this.#settings.ttsEngine === 'native') return 'native';
    return localAvailable ? 'local' : 'native';
  }

  #vadModelPath(): string {
    return `${this.#models.getModelDir('vad-silero')}/silero_vad.onnx`;
  }

  #scheduleCaptureTimers(): void {
    this.#maxTimer = this.#timers.setTimeout(() => {
      this.#maxTimer = null;
      if (this.#phase !== 'listening') return;
      if (this.#dictation) this.#fail('dictation_limit', '听写已达到录音时限。');
      else if (this.#speechDetected) void this.stopCapture();
      else void this.#abortSilent();
    }, this.#maxCaptureMs);
    if (this.#triggerMode !== 'hands_free') return;
    this.#initialTimer = this.#timers.setTimeout(() => {
      this.#initialTimer = null;
      if (this.#phase === 'listening' && !this.#speechDetected) void this.#abortSilent();
    }, this.#initialSilenceTimeoutMs);
  }

  #observeLevel(level: number): void {
    const clamped = clamp01(level);
    this.#audioLevel = clamped;
    if (clamped >= SPEECH_LEVEL_THRESHOLD) {
      this.#speechDetected = true;
      this.#lastSpeechAt = this.#timers.now();
      this.#clearInitialTimer();
      this.#clearSilenceTimer();
      return;
    }
    if (!this.#speechDetected || this.#triggerMode !== 'hands_free' || this.#silenceTimer !== null) return;
    this.#silenceTimer = this.#timers.setTimeout(() => {
      this.#silenceTimer = null;
      void this.#onTrailingSilence();
    }, this.#silenceStopMs);
  }

  #applyVadState(vadState: 'silence' | 'speech' | 'speech_end'): void {
    if (vadState === 'speech') {
      this.#speechDetected = true;
      this.#lastSpeechAt = this.#timers.now();
      this.#clearInitialTimer();
      this.#clearSilenceTimer();
      return;
    }
    // 单块短促语音也可能直接给出 speech_end；它本身就是一次有效检测。
    if (vadState === 'speech_end' && !this.#speechDetected) {
      this.#speechDetected = true;
      this.#lastSpeechAt = this.#timers.now();
      this.#clearInitialTimer();
    }
    if (!this.#speechDetected || this.#triggerMode !== 'hands_free') return;
    if (this.#silenceTimer !== null) return;
    this.#silenceTimer = this.#timers.setTimeout(() => {
      this.#silenceTimer = null;
      void this.#onTrailingSilence();
    }, this.#silenceStopMs);
  }

  async #onTrailingSilence(): Promise<void> {
    if (this.#phase !== 'listening' || !this.#speechDetected) return;
    if (this.#timers.now() - this.#lastSpeechAt < this.#silenceStopMs) return;
    await this.stopCapture();
  }

  async #abortSilent(): Promise<void> {
    if (this.#phase !== 'listening') return;
    this.#session += 1;
    this.#cancelled = true;
    this.#clearTimers();
    this.#resetCaptureMetrics();
    this.#phase = 'error';
    this.#triggerMode = null;
    this.#target = null;
    this.#activeSttTier = null;
    this.#error = { code: 'no_speech', message: '没有听到说话，请再试一次。' };
    this.#scheduleErrorClear();
    await this.#audioPort.cancelCapture().catch(() => {});
    await this.#inferencePort.cancelStt().catch(() => {});
    this.#emit();
  }

  async #deliver(text: string): Promise<void> {
    const trimmed = text.trim();
    const active = this.#dictation;
    if (active) {
      if (active.pending) return;
      if (!trimmed) return this.#fail('empty_transcript', '没有听清，请再说一次。');
      this.#clearTimers();
      this.#activeSttTier = null;
      active.pending = active.raw ? text : tidyDictation(text);
      const confirmed = await active.insert(active.pending, active.controller.signal).catch(() => false);
      if (this.#dictation !== active) return;
      if (!confirmed) return this.#fail('dictation_unconfirmed', '无法确认回填，请检查原编辑框。');
      this.#dictation = undefined;
      this.#partialTranscript = '';
      this.#phase = 'idle';
      this.#triggerMode = null;
      this.#emit();
      return;
    }
    this.#partialTranscript = '';
    this.#audioLevel = 0;
    this.#elapsedMs = Math.max(this.#elapsedMs, this.#timers.now() - this.#startedAt);
    if (!trimmed) {
      this.#clearErrorClearTimer();
      this.#phase = 'error';
      this.#triggerMode = null;
      this.#target = null;
      this.#activeSttTier = null;
      this.#error = { code: 'empty_transcript', message: '没有听清，请再说一次。' };
      this.#scheduleErrorClear();
      this.#emit();
      return;
    }
    if (!this.#target) return;
    const target = this.#target;
    const delivery: VoiceTranscriptDelivery = {
      text: trimmed,
      target,
      autoSend: this.#settings.autoSendAfterTranscription,
    };
    this.#lastTranscript = trimmed;
    this.#phase = 'idle';
    this.#triggerMode = null;
    this.#target = null;
    this.#activeSttTier = null;
    this.#error = null;
    this.#emit();
    try {
      await this.#onTranscriptReady?.(delivery);
    } catch {
      this.#error = { code: 'transcript_delivery_failed', message: '语音已识别，但发送失败，文本已保留。' };
      this.#emit();
    }
  }

  async #stopPlaybackInternal(bumpGeneration = true): Promise<void> {
    if (bumpGeneration) this.#playbackGeneration += 1;
    if (this.#phase === 'speaking') {
      this.#phase = 'idle';
      this.#activeTtsTier = null;
      this.#emit();
    }
    await this.#audioPort.stopPlayback().catch(() => {});
  }

  #fail(code: string, message: string, action?: VoiceErrorAction): void {
    this.#clearTimers();
    if (this.#phase === 'starting' || this.#phase === 'listening' || this.#phase === 'transcribing') {
      this.#session += 1;
      this.#cancelled = true;
      void this.#audioPort.cancelCapture().catch(() => {});
      void this.#inferencePort.cancelStt().catch(() => {});
    }
    this.#phase = 'error';
    this.#triggerMode = null;
    this.#target = null;
    this.#activeSttTier = null;
    this.#activeTtsTier = null;
    this.#audioLevel = 0;
    this.#error = { code, message, ...(action ? { action } : {}) };
    if (this.#dictation) {
      const { controller, appName, pending, final } = this.#dictation;
      controller.abort();
      this.#dictation = undefined;
      const text = pending ?? (final?.trim() ? final : this.#partialTranscript);
      this.#partialTranscript = '';
      if (text.trim()) {
        this.#uninserted = { appName, uninsertedText: text };
        if (code !== 'dictation_interrupted') {
          this.#error = { code: 'dictation_unconfirmed', message: '无法确认回填，请检查原编辑框。' };
        }
      }
    }
    if (!this.#uninserted) this.#scheduleErrorClear();
    this.#emit();
  }

  #scheduleTranscribeTimeout(): void {
    this.#clearTranscribeTimer();
    this.#transcribeTimer = this.#timers.setTimeout(() => {
      this.#transcribeTimer = null;
      if (this.#phase !== 'transcribing') return;
      const text = this.#partialTranscript.trim();
      if (text && !this.#dictation) {
        // Abandon the still-running native/local recognition so a late final cannot hit the next task.
        this.#session += 1;
        void this.#audioPort.cancelCapture().catch(() => {});
        void this.#inferencePort.cancelStt().catch(() => {});
        void this.#deliver(text);
        return;
      }
      this.#fail('transcription_timeout', '语音转写超时，请再试一次。');
    }, this.#transcribingTimeoutMs);
  }

  #scheduleErrorClear(): void {
    this.#clearErrorClearTimer();
    const delayMs = this.#error?.action ? this.#actionErrorAutoClearMs : this.#errorAutoClearMs;
    this.#errorClearTimer = this.#timers.setTimeout(() => {
      this.#errorClearTimer = null;
      if (this.#phase !== 'error' || !this.#error) return;
      this.#phase = 'idle';
      this.#error = null;
      this.#emit();
    }, delayMs);
  }

  #clearTimers(): void {
    this.#clearInitialTimer();
    this.#clearSilenceTimer();
    this.#clearTranscribeTimer();
    this.#clearErrorClearTimer();
    if (this.#maxTimer !== null) {
      this.#timers.clearTimeout(this.#maxTimer);
      this.#maxTimer = null;
    }
  }

  #clearTranscribeTimer(): void {
    if (this.#transcribeTimer === null) return;
    this.#timers.clearTimeout(this.#transcribeTimer);
    this.#transcribeTimer = null;
  }

  #clearErrorClearTimer(): void {
    if (this.#errorClearTimer === null) return;
    this.#timers.clearTimeout(this.#errorClearTimer);
    this.#errorClearTimer = null;
  }

  #clearInitialTimer(): void {
    if (this.#initialTimer === null) return;
    this.#timers.clearTimeout(this.#initialTimer);
    this.#initialTimer = null;
  }

  #clearSilenceTimer(): void {
    if (this.#silenceTimer === null) return;
    this.#timers.clearTimeout(this.#silenceTimer);
    this.#silenceTimer = null;
  }

  #resetCaptureMetrics(): void {
    this.#audioLevel = 0;
    this.#elapsedMs = 0;
    this.#partialTranscript = '';
    this.#speechDetected = false;
    this.#lastSpeechAt = 0;
  }

  #safeWorkerStatus(): VoiceStateSnapshot['workerStatus'] {
    try {
      return this.#inferencePort.getStatus();
    } catch {
      return 'unsupported';
    }
  }

  #safeAvailable(): boolean {
    try {
      return this.#audioPort.isAvailable();
    } catch {
      return false;
    }
  }

  async #downloadOne(id: VoiceModelId): Promise<VoiceModelRuntimeState> {
    const state = await this.#models.download(id, {
      mirror: this.#settings.downloadMirror,
      onProgress: () => this.#emit(),
    });
    this.#workerStatus = this.#safeWorkerStatus();
    this.#emit();
    return state;
  }

  #snapshot(): VoiceStateSnapshot {
    return {
      phase: this.#phase,
      ...(this.#dictation ? { dictation: { appName: this.#dictation.appName } }
        : this.#uninserted ? { dictation: { ...this.#uninserted } } : {}),
      triggerMode: this.#triggerMode,
      target: this.#target ? cloneTarget(this.#target) : null,
      activeSttTier: this.#activeSttTier,
      activeTtsTier: this.#activeTtsTier,
      audioLevel: this.#audioLevel,
      elapsedMs: this.#phase === 'listening' ? Math.max(0, this.#timers.now() - this.#startedAt) : this.#elapsedMs,
      partialTranscript: this.#partialTranscript,
      lastTranscript: this.#lastTranscript,
      error: this.#error ? { ...this.#error } : null,
      permissions: { ...this.#permissions },
      models: this.#models.getStates(),
      settings: { ...this.#settings },
      helperSpeechAvailable: this.#helperSpeechAvailable,
      workerStatus: this.#workerStatus,
    };
  }

  #emit(): void {
    const snapshot = this.#snapshot();
    try {
      this.#onStateChanged?.(snapshot);
    } catch {
      // listener failures must never break voice orchestration
    }
    for (const listener of this.#listeners) {
      try {
        listener(snapshot);
      } catch {
        // listener failures must never break voice orchestration
      }
    }
  }
}
