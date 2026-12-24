import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  DEFAULT_VOICE_SETTINGS,
  parseVoiceInput,
  startVoiceCaptureInputSchema,
  voiceModelIdInputSchema,
  voiceModelIdSchema,
  voiceSettingsSchema,
  type VoiceAudioPort,
  type VoiceInferencePort,
  type VoiceLanguageHint,
  type VoiceModelId,
  type VoiceModelRuntimeState,
  type VoicePermissionState,
  type VoiceSettings,
  type VoiceTranscriptDelivery,
} from '../src/voice/voice-contract.ts';
import {
  VoiceModelManager,
  type ExtractArchive,
  type VoiceFetch,
  type VoiceModelManifestEntry,
} from '../src/voice/voice-models.ts';
import { VoicePreferences } from '../src/voice/voice-preferences.ts';
import { tidyDictation } from '../src/voice/dictation.ts';
import { VoiceService } from '../src/voice/voice-service.ts';
import { extractSpokenSummary, SPOKEN_SUMMARY_FALLBACK } from '../src/voice/voice-summary.ts';

type FakeTimer = { id: number; at: number; handler: () => void };

function createClock() {
  let time = 0;
  let nextId = 0;
  const timers = new Map<number, FakeTimer>();
  return {
    now: () => time,
    setTimeout(handler: () => void, ms: number): unknown {
      const id = ++nextId;
      timers.set(id, { id, at: time + ms, handler });
      return id;
    },
    clearTimeout(handle: unknown): void {
      timers.delete(handle as number);
    },
    advance(ms: number): void {
      const target = time + ms;
      for (;;) {
        let next: FakeTimer | null = null;
        for (const timer of timers.values()) {
          if (timer.at > target) continue;
          if (!next || timer.at < next.at || (timer.at === next.at && timer.id < next.id)) next = timer;
        }
        if (!next) break;
        timers.delete(next.id);
        time = next.at;
        next.handler();
      }
      time = target;
    },
    pending: () => timers.size,
  };
}

async function settle(rounds = 8): Promise<void> {
  for (let index = 0; index < rounds; index += 1) {
    await new Promise<void>(resolve => setImmediate(resolve));
  }
}

type AudioConfig = {
  available?: boolean;
  microphone?: VoicePermissionState;
  speechRecognition?: VoicePermissionState;
  requestResult?: VoicePermissionState;
  failStart?: boolean;
  failPlayPcm?: boolean;
  permissionGate?: Promise<void>;
  stopPlaybackGate?: Promise<void>;
  stopCaptureGate?: Promise<void>;
};

function createAudio(config: AudioConfig = {}) {
  const calls = {
    starts: [] as Array<{ mode: 'pcm_stream' | 'native_stt'; locale: VoiceLanguageHint }>,
    stopCapture: 0,
    cancelCapture: 0,
    speakNative: [] as Array<{ text: string; rate: number }>,
    playPcm: 0,
    stopPlayback: 0,
    requestMicrophonePermission: 0,
    openPermissionSettings: [] as string[],
  };
  const port: VoiceAudioPort = {
    isAvailable: () => config.available ?? true,
    getPermissions: async () => {
      await config.permissionGate;
      return {
        microphone: config.microphone ?? 'granted',
        speechRecognition: config.speechRecognition ?? 'granted',
      };
    },
    requestMicrophonePermission: async () => {
      calls.requestMicrophonePermission += 1;
      return config.requestResult ?? 'granted';
    },
    openPermissionSettings: async kind => {
      calls.openPermissionSettings.push(kind);
    },
    startCapture: async input => {
      if (config.failStart) throw new Error('microphone failed');
      calls.starts.push(input);
    },
    stopCapture: async () => {
      calls.stopCapture += 1;
      if (config.stopCaptureGate) await config.stopCaptureGate;
    },
    cancelCapture: async () => {
      calls.cancelCapture += 1;
    },
    speakNative: async input => {
      calls.speakNative.push(input);
    },
    playPcm: async () => {
      calls.playPcm += 1;
      if (config.failPlayPcm) throw new Error('pcm playback failed');
    },
    stopPlayback: async () => {
      calls.stopPlayback += 1;
      if (config.stopPlaybackGate) await config.stopPlaybackGate;
    },
  };
  return { port, calls, config };
}

type InferenceConfig = {
  status?: 'idle' | 'ready' | 'degraded' | 'unsupported';
  finishText?: string;
  vadState?: 'silence' | 'speech' | 'speech_end';
  synthesizeError?: boolean;
  initSttError?: boolean;
  synthesizeGate?: Promise<void>;
  pushPcmGate?: Promise<void>;
};

function createInference(config: InferenceConfig = {}) {
  const calls = {
    initStt: [] as Array<{ vadModelPath: string; sttModelDir: string; languageHint: VoiceLanguageHint }>,
    pcm: [] as Uint8Array[],
    order: [] as string[],
    finishStt: 0,
    cancelStt: 0,
    synthesizeTts: [] as Array<{ ttsModelDir: string; text: string; speed: number }>,
    releaseModels: 0,
    shutdown: 0,
  };
  const port: VoiceInferencePort = {
    getStatus: () => config.status ?? 'ready',
    initStt: async input => {
      calls.initStt.push(input);
      if (config.initSttError) throw new Error('local model failed');
    },
    pushPcm: async pcm16 => {
      calls.pcm.push(pcm16);
      calls.order.push('pcm');
      if (config.pushPcmGate) await config.pushPcmGate;
      return { vadState: config.vadState ?? 'speech' };
    },
    finishStt: async () => {
      calls.finishStt += 1;
      calls.order.push(`finish:${calls.pcm.length}`);
      return { text: config.finishText ?? '默认转写。' };
    },
    cancelStt: async () => {
      calls.cancelStt += 1;
    },
    synthesizeTts: async input => {
      calls.synthesizeTts.push(input);
      await config.synthesizeGate;
      if (config.synthesizeError) throw new Error('tts failed');
      return { sampleRate: 24000, pcm16: new Uint8Array([1, 2, 3]) };
    },
    releaseModels: async () => {
      calls.releaseModels += 1;
    },
    shutdown: async () => {
      calls.shutdown += 1;
    },
  };
  return { port, calls, config };
}

async function installModelFiles(root: string, ids: VoiceModelId[]): Promise<void> {
  for (const id of ids) {
    const directory = join(root, 'data', 'models', 'voice', id);
    await mkdir(directory, { recursive: true });
    const files: Record<VoiceModelId, string[]> = {
      'vad-silero': ['silero_vad.onnx'],
      'stt-sensevoice-int8': ['model.int8.onnx', 'tokens.txt'],
      'tts-kokoro-zh-en-int8': ['model.int8.onnx', 'voices.bin', 'tokens.txt'],
    };
    for (const file of files[id]) await writeFile(join(directory, file), 'model');
  }
}

type SetupOptions = {
  audio?: AudioConfig;
  inference?: InferenceConfig;
  install?: VoiceModelId[];
  manifest?: Partial<Record<VoiceModelId, VoiceModelManifestEntry>>;
  fetchFn?: VoiceFetch;
  extractArchive?: ExtractArchive;
  nativeSpeechRequiresPackagedApp?: boolean;
  transcribingTimeoutMs?: number;
  errorAutoClearMs?: number;
  modelOptions?: { connectTimeoutMs?: number; stallTimeoutMs?: number };
};

async function setup(options: SetupOptions = {}) {
  const root = await mkdtemp(join(tmpdir(), 'codelead-voice-'));
  const dataDirectory = join(root, 'data');
  const clock = createClock();
  const audio = createAudio(options.audio);
  const inference = createInference(options.inference);
  if (options.install) await installModelFiles(root, options.install);
  const models = new VoiceModelManager({
    userDataDir: root,
    fetchFn: options.fetchFn ?? (async () => {
      throw new Error('fetch not configured');
    }),
    ...(options.manifest ? { manifest: options.manifest } : {}),
    ...(options.extractArchive ? { extractArchive: options.extractArchive } : {}),
    ...(options.modelOptions ?? {}),
  });
  await models.init();
  const deliveries: VoiceTranscriptDelivery[] = [];
  const service = new VoiceService({
    audioPort: audio.port,
    inferencePort: inference.port,
    preferences: new VoicePreferences(dataDirectory),
    models,
    onTranscriptReady: delivery => {
      deliveries.push(delivery);
    },
    timers: clock,
    ...(options.nativeSpeechRequiresPackagedApp ? { nativeSpeechRequiresPackagedApp: true } : {}),
    ...(options.transcribingTimeoutMs !== undefined ? { transcribingTimeoutMs: options.transcribingTimeoutMs } : {}),
    ...(options.errorAutoClearMs !== undefined ? { errorAutoClearMs: options.errorAutoClearMs } : {}),
  });
  await service.load();
  return {
    root,
    dataDirectory,
    clock,
    audio,
    inference,
    models,
    service,
    deliveries,
    async close() {
      await rm(root, { recursive: true, force: true });
    },
  };
}

async function listFiles(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true }).catch(() => []);
  const files: string[] = [];
  for (const entry of entries) {
    const full = join(directory, entry.name);
    if (entry.isDirectory()) files.push(...await listFiles(full));
    else if (entry.isFile()) files.push(full);
  }
  return files;
}

function sha256(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

test('语音契约拒绝非法热键、语速、空任务与未知字段', () => {
  const valid = { ...DEFAULT_VOICE_SETTINGS };
  assert.deepEqual(parseVoiceInput(voiceSettingsSchema, valid), valid);
  assert.deepEqual(parseVoiceInput(voiceSettingsSchema, {
    ...valid,
    voiceHotkey: 'Custom',
    recordedVoiceHotkey: { accelerator: 'Control', label: '⌃', keyCode: 59, modifier: 'control' },
  }).recordedVoiceHotkey, { accelerator: 'Control', label: '⌃', keyCode: 59, modifier: 'control' });
  assert.throws(
    () => parseVoiceInput(voiceSettingsSchema, { ...valid, voiceHotkey: 'Custom', recordedVoiceHotkey: { accelerator: 'Control', label: '⌃', modifier: 'control' } }),
    error => (error as { status?: number }).status === 400,
  );
  assert.throws(
    () => parseVoiceInput(voiceSettingsSchema, { ...valid, voiceHotkey: 'Space' }),
    error => (error as { status?: number }).status === 400,
  );
  assert.throws(
    () => parseVoiceInput(voiceSettingsSchema, { ...valid, ttsSpeed: 0.79 }),
    error => (error as { status?: number }).status === 400,
  );
  assert.throws(
    () => parseVoiceInput(voiceSettingsSchema, { ...valid, ttsSpeed: 1.41 }),
    error => (error as { status?: number }).status === 400,
  );
  assert.throws(
    () => parseVoiceInput(voiceSettingsSchema, { ...valid, extra: true }),
    error => (error as { status?: number }).status === 400,
  );
  assert.throws(
    () => parseVoiceInput(startVoiceCaptureInputSchema, { target: { kind: 'task', taskId: '   ' } }),
    error => (error as { status?: number }).status === 400,
  );
  assert.throws(
    () => parseVoiceInput(startVoiceCaptureInputSchema, { target: { kind: 'home', extra: 1 } }),
    error => (error as { status?: number }).status === 400,
  );
  assert.throws(
    () => parseVoiceInput(voiceModelIdInputSchema, { modelId: 'unknown' }),
    error => (error as { status?: number }).status === 400,
  );
  assert.equal(parseVoiceInput(voiceModelIdSchema, 'vad-silero'), 'vad-silero');
});

test('语音偏好在缺失与损坏时回退默认值，写入保持 0600 原子权限', async () => {
  const root = await mkdtemp(join(tmpdir(), 'codelead-voice-prefs-'));
  const dataDirectory = join(root, 'data');
  const preferences = new VoicePreferences(dataDirectory);
  try {
    assert.deepEqual(await preferences.get(), DEFAULT_VOICE_SETTINGS);
    const saved: VoiceSettings = { ...DEFAULT_VOICE_SETTINGS, voiceHotkey: 'Fn', ttsSpeed: 1.25 };
    assert.deepEqual(await preferences.set(saved), saved);
    assert.deepEqual(await preferences.get(), saved);
    const file = join(dataDirectory, 'voice-settings.json');
    assert.equal((await stat(file)).mode & 0o777, 0o600);

    const corrupt = '{"version":1,"ttsSpeed":9}\n';
    await writeFile(file, corrupt);
    assert.deepEqual(await preferences.get(), DEFAULT_VOICE_SETTINGS);
    assert.equal(await readFile(file, 'utf8'), corrupt);

    await assert.rejects(
      preferences.set({ ...DEFAULT_VOICE_SETTINGS, ttsSpeed: 2 } as VoiceSettings),
      error => (error as { status?: number }).status === 400,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('确定性播报摘要剥离 Markdown 并限制在 120 字以内的 1-2 句', () => {
  assert.equal(extractSpokenSummary('```ts\nconst value = 1;\n```'), SPOKEN_SUMMARY_FALLBACK);
  assert.equal(extractSpokenSummary('~~~\ncode only\n~~~'), SPOKEN_SUMMARY_FALLBACK);
  assert.equal(extractSpokenSummary('！！？。。'), SPOKEN_SUMMARY_FALLBACK);
  assert.equal(extractSpokenSummary('| 项 | 值 |\n| --- | --- |\n| 1 | 2 |'), SPOKEN_SUMMARY_FALLBACK);
  assert.equal(
    extractSpokenSummary('## 标题\n\n这是**第一句**。这是第二句。这是第三句。'),
    '标题 这是第一句。这是第二句。',
  );
  assert.equal(
    extractSpokenSummary('请看 [文档](https://example.com/a) 获取详情。'),
    '请看 文档 获取详情。',
  );
  assert.equal(extractSpokenSummary('![图](https://example.com/a.png)'), SPOKEN_SUMMARY_FALLBACK);
  const long = extractSpokenSummary(`${'甲'.repeat(200)}。`);
  assert.ok(long.length <= 120);
  assert.ok(long.endsWith('…'));
});

test('播报保留短数字答复，优先读出后文中的失败、未确认与验证缺口', () => {
  assert.equal(extractSpokenSummary('31'), '31');
  assert.equal(extractSpokenSummary('3.14'), '3.14');
  assert.equal(extractSpokenSummary('修改已完成。测试通过。还没有实际点击验证。'), '修改已完成。还没有实际点击验证。');
  const brief = extractSpokenSummary('Codex 自报「桌面能用」。\nCodex 还提到「手机端尚未测试」。\n实际效果还需验证。');
  assert.match(brief, /手机端尚未测试/);
  assert.match(brief, /实际效果还需验证/);
  assert.equal(extractSpokenSummary('已提交请求。后台有记录。当前投递未确认，勿重发。'), '已提交请求。当前投递未确认，勿重发。');
  assert.equal(extractSpokenSummary('Codex 说登录已修好。它修改了后端接口。移动端未测试。'), '它修改了后端接口。移动端未测试。');
  assert.match(extractSpokenSummary('结果' + '很长'.repeat(100) + '。但移动端尚未核实。'), /移动端尚未核实/);
  assert.equal(extractSpokenSummary('3 项已完成，2 项未能启动。摘要见卡片。'), '3 项已完成，2 项未能启动。摘要见卡片。');
});

test('工作台开始录音时的草稿身份贯穿转写，非法身份在开始前被拒绝', async () => {
  const fixture = await setup();
  try {
    const target = { kind: 'new_task' as const, operationId: crypto.randomUUID() };
    await assert.rejects(fixture.service.startCapture({ target: { ...target, operationId: 'other' } }));
    assert.equal(fixture.audio.calls.starts.length, 0);
    await fixture.service.startCapture({ target, triggerMode: 'hands_free' });
    assert.deepEqual(fixture.service.getState().target, target);
    await fixture.service.stopCapture();
    await fixture.service.handleNativeSttFinal('记到原草稿');
    assert.deepEqual(fixture.deliveries[0]?.target, target);
  } finally { await fixture.close(); }
});

test('push_to_talk 状态机串起采集、停止与最终投递', async () => {
  const fixture = await setup();
  try {
    await fixture.service.startCapture({ target: { kind: 'home' }, triggerMode: 'push_to_talk' });
    assert.equal(fixture.service.getState().phase, 'listening');
    assert.equal(fixture.service.getState().activeSttTier, 'native');
    assert.deepEqual(fixture.audio.calls.starts, [{ mode: 'native_stt', locale: 'auto' }]);

    fixture.service.handleNativeSttPartial('你');
    assert.equal(fixture.service.getState().partialTranscript, '你');
    fixture.service.handleAudioLevel(0.4);
    assert.ok(fixture.service.getState().audioLevel > 0);

    await fixture.service.stopCapture();
    assert.equal(fixture.service.getState().phase, 'transcribing');
    assert.equal(fixture.audio.calls.stopCapture, 1);

    await fixture.service.handleNativeSttFinal('你好。');
    assert.equal(fixture.service.getState().phase, 'idle');
    assert.equal(fixture.service.getState().lastTranscript, '你好。');
    assert.deepEqual(fixture.deliveries, [{ text: '你好。', target: { kind: 'home' }, autoSend: true }]);
  } finally {
    await fixture.close();
  }
});

test('hands_free 在 1.2 秒尾部静音后自动收尾并转写', async () => {
  const fixture = await setup();
  try {
    await fixture.service.startCapture({ target: { kind: 'home' }, triggerMode: 'hands_free' });
    fixture.service.handleAudioLevel(0.5);
    fixture.service.handleAudioLevel(0.01);
    assert.equal(fixture.service.getState().phase, 'listening');

    fixture.clock.advance(1200);
    await settle();
    assert.equal(fixture.service.getState().phase, 'transcribing');
    assert.equal(fixture.audio.calls.stopCapture, 1);

    await fixture.service.handleNativeSttFinal('说完了。');
    assert.deepEqual(fixture.deliveries.map(item => item.text), ['说完了。']);
  } finally {
    await fixture.close();
  }
});

test('hands_free 开口前 8 秒静音与 60 秒硬上限安静回归 idle 不投递', async () => {
  const fixture = await setup();
  try {
    await fixture.service.startCapture({ target: { kind: 'home' }, triggerMode: 'hands_free' });
    fixture.clock.advance(8000);
    await settle();
    assert.equal(fixture.service.getState().phase, 'error');
    assert.equal(fixture.service.getState().error?.code, 'no_speech');
    assert.equal(fixture.deliveries.length, 0);
    assert.ok(fixture.audio.calls.cancelCapture >= 1);
    assert.ok(fixture.inference.calls.cancelStt >= 1);
    fixture.clock.advance(2500);
    await settle();
    assert.equal(fixture.service.getState().phase, 'idle');
    assert.equal(fixture.service.getState().error, null);

    await fixture.service.startCapture({ target: { kind: 'home' }, triggerMode: 'hands_free' });
    fixture.service.handleAudioLevel(0.6);
    fixture.clock.advance(60000);
    await settle();
    assert.equal(fixture.service.getState().phase, 'transcribing');
    assert.equal(fixture.audio.calls.stopCapture, 1);
    await fixture.service.handleNativeSttFinal('上限内说完。');
    assert.deepEqual(fixture.deliveries.map(item => item.text), ['上限内说完。']);
  } finally {
    await fixture.close();
  }
});

test('cancelCapture 丢弃内存缓冲、取消识别且绝不投递', async () => {
  const fixture = await setup();
  try {
    await fixture.service.startCapture({ target: { kind: 'task', taskId: 'task-1' }, triggerMode: 'hands_free' });
    await fixture.service.handleAudioChunk({ pcm16: new Uint8Array([1, 2, 3]), sampleRate: 16000, rmsLevel: 0.6 });
    const snapshot = fixture.service.getState();
    assert.deepEqual(snapshot.target, { kind: 'task', taskId: 'task-1' });

    await fixture.service.cancelCapture();
    assert.equal(fixture.service.getState().phase, 'idle');
    assert.equal(fixture.service.getState().target, null);
    assert.equal(fixture.service.getState().partialTranscript, '');
    assert.equal(fixture.audio.calls.cancelCapture, 1);
    assert.equal(fixture.inference.calls.cancelStt, 1);
    assert.equal(fixture.deliveries.length, 0);

    fixture.clock.advance(120000);
    await settle();
    assert.equal(fixture.deliveries.length, 0);
  } finally {
    await fixture.close();
  }
});

test('转写超时投递部分文本时取消旧识别，迟到的原生结果不得污染下一个任务', async () => {
  const fixture = await setup({
    install: ['vad-silero', 'stt-sensevoice-int8'],
    inference: { status: 'unsupported' },
    transcribingTimeoutMs: 500,
  });
  try {
    await fixture.service.startCapture({ target: { kind: 'task', taskId: 'task-1' }, triggerMode: 'push_to_talk' });
    assert.equal(fixture.service.getState().activeSttTier, 'native');
    fixture.service.handleNativeSttPartial('旧任务片段');
    await fixture.service.stopCapture();

    fixture.clock.advance(500);
    await settle();
    assert.deepEqual(fixture.deliveries, [{ text: '旧任务片段', target: { kind: 'task', taskId: 'task-1' }, autoSend: true }]);
    assert.equal(fixture.audio.calls.cancelCapture, 1);
    assert.equal(fixture.inference.calls.cancelStt, 1);

    // 新任务走本地 Tier 1，旧的原生识别回调必须被彻底忽略。
    fixture.inference.config.status = 'ready';
    await fixture.service.startCapture({ target: { kind: 'task', taskId: 'task-2' }, triggerMode: 'hands_free' });
    assert.equal(fixture.service.getState().activeSttTier, 'local');
    fixture.service.handleNativeSttPartial('残留片段');
    assert.equal(fixture.service.getState().partialTranscript, '');
    await fixture.service.handleNativeSttFinal('残留转写。');
    assert.deepEqual(fixture.deliveries.map(item => item.text), ['旧任务片段']);
    assert.equal(fixture.service.getState().phase, 'listening');

    await fixture.service.stopCapture();
    await settle();
    assert.deepEqual(fixture.deliveries.map(item => item.text), ['旧任务片段', '默认转写。']);
    assert.deepEqual(fixture.deliveries[1]!.target, { kind: 'task', taskId: 'task-2' });
  } finally {
    await fixture.close();
  }
});

test('空白转写只给轻提示且不触发发送', async () => {
  const fixture = await setup();
  try {
    await fixture.service.startCapture({ target: { kind: 'home' }, triggerMode: 'push_to_talk' });
    await fixture.service.stopCapture();
    await fixture.service.handleNativeSttFinal('   ');
    assert.equal(fixture.service.getState().phase, 'error');
    assert.equal(fixture.service.getState().error?.code, 'empty_transcript');
    assert.equal(fixture.deliveries.length, 0);
    fixture.clock.advance(2500);
    await settle();
    assert.equal(fixture.service.getState().phase, 'idle');
  } finally {
    await fixture.close();
  }
});

test('本地模型齐全且 worker 可用时优先 Tier 1 并走 pcm 推理', async () => {
  const fixture = await setup({
    install: ['vad-silero', 'stt-sensevoice-int8'],
    inference: { status: 'ready', finishText: '本地结果。', vadState: 'speech' },
  });
  try {
    await fixture.service.startCapture({ target: { kind: 'home' }, triggerMode: 'hands_free' });
    assert.equal(fixture.service.getState().activeSttTier, 'local');
    assert.deepEqual(fixture.audio.calls.starts, [{ mode: 'pcm_stream', locale: 'auto' }]);
    assert.equal(fixture.inference.calls.initStt.length, 1);
    assert.ok(fixture.inference.calls.initStt[0]!.vadModelPath.endsWith('silero_vad.onnx'));
    assert.ok(fixture.inference.calls.initStt[0]!.sttModelDir.endsWith('stt-sensevoice-int8'));

    await fixture.service.handleAudioChunk({ pcm16: new Uint8Array([1, 2]), sampleRate: 16000, rmsLevel: 0.5 });
    assert.equal(fixture.inference.calls.pcm.length, 1);
    fixture.inference.config.vadState = 'speech_end';
    await fixture.service.handleAudioChunk({ pcm16: new Uint8Array([3, 4]), sampleRate: 16000, rmsLevel: 0.0 });
    fixture.clock.advance(1200);
    await settle();
    assert.equal(fixture.inference.calls.finishStt, 1);
    assert.deepEqual(fixture.deliveries.map(item => item.text), ['本地结果。']);
  } finally {
    await fixture.close();
  }
});

test('worker 不可用时即使模型齐全也无缝降级 Tier 0', async () => {
  const fixture = await setup({
    install: ['vad-silero', 'stt-sensevoice-int8'],
    inference: { status: 'unsupported' },
  });
  try {
    await fixture.service.startCapture({ target: { kind: 'home' }, triggerMode: 'push_to_talk' });
    assert.equal(fixture.service.getState().activeSttTier, 'native');
    assert.deepEqual(fixture.audio.calls.starts, [{ mode: 'native_stt', locale: 'auto' }]);
    assert.equal(fixture.inference.calls.initStt.length, 0);
  } finally {
    await fixture.close();
  }
});

test('麦克风拒权返回 open_mic_settings，未决定时主动请求', async () => {
  const denied = await setup({ audio: { microphone: 'denied' } });
  try {
    await denied.service.startCapture({ target: { kind: 'home' }, triggerMode: 'push_to_talk' });
    assert.equal(denied.service.getState().phase, 'error');
    assert.equal(denied.service.getState().error?.code, 'microphone_denied');
    assert.equal(denied.service.getState().error?.action, 'open_mic_settings');
    assert.equal(denied.audio.calls.starts.length, 0);
  } finally {
    await denied.close();
  }

  const undetermined = await setup({ audio: { microphone: 'not-determined', requestResult: 'granted' } });
  try {
    await undetermined.service.startCapture({ target: { kind: 'home' }, triggerMode: 'push_to_talk' });
    assert.equal(undetermined.audio.calls.requestMicrophonePermission, 1);
    assert.equal(undetermined.service.getState().phase, 'listening');
  } finally {
    await undetermined.close();
  }

  const refused = await setup({ audio: { microphone: 'not-determined', requestResult: 'denied' } });
  try {
    await refused.service.startCapture({ target: { kind: 'home' }, triggerMode: 'push_to_talk' });
    assert.equal(refused.service.getState().error?.code, 'microphone_denied');
  } finally {
    await refused.close();
  }
});

test('Tier 0 遇系统语音识别拒权时引导切换到本地 Tier 1', async () => {
  const fixture = await setup({ audio: { microphone: 'granted', speechRecognition: 'denied' } });
  try {
    await fixture.service.startCapture({ target: { kind: 'home' }, triggerMode: 'push_to_talk' });
    assert.equal(fixture.service.getState().phase, 'error');
    assert.equal(fixture.service.getState().error?.code, 'speech_recognition_denied');
    assert.equal(fixture.service.getState().error?.action, 'open_voice_settings');
    assert.match(fixture.service.getState().error?.message ?? '', /Tier 1/);
    assert.equal(fixture.audio.calls.starts.length, 0);
  } finally {
    await fixture.close();
  }
});

test('开发模式未决定系统语音权限时拒绝 Tier 0 且不启动原生采集', async () => {
  const fixture = await setup({
    audio: { microphone: 'granted', speechRecognition: 'not-determined' },
    nativeSpeechRequiresPackagedApp: true,
  });
  try {
    await fixture.service.startCapture({ target: { kind: 'home' }, triggerMode: 'push_to_talk' });
    assert.equal(fixture.service.getState().phase, 'error');
    assert.equal(fixture.service.getState().error?.code, 'native_speech_requires_packaged_app');
    assert.equal(fixture.service.getState().error?.action, 'open_voice_settings');
    assert.equal(fixture.audio.calls.starts.length, 0);
  } finally {
    await fixture.close();
  }
});

test('开发模式已授权系统语音或本地模型就绪时仍可正常采集', async () => {
  const granted = await setup({
    audio: { microphone: 'granted', speechRecognition: 'granted' },
    nativeSpeechRequiresPackagedApp: true,
  });
  try {
    await granted.service.startCapture({ target: { kind: 'home' }, triggerMode: 'push_to_talk' });
    assert.equal(granted.service.getState().phase, 'listening');
    assert.deepEqual(granted.audio.calls.starts, [{ mode: 'native_stt', locale: 'auto' }]);
  } finally {
    await granted.close();
  }

  const local = await setup({
    audio: { microphone: 'granted', speechRecognition: 'not-determined' },
    install: ['vad-silero', 'stt-sensevoice-int8'],
    inference: { status: 'ready' },
    nativeSpeechRequiresPackagedApp: true,
  });
  try {
    await local.service.startCapture({ target: { kind: 'home' }, triggerMode: 'push_to_talk' });
    assert.equal(local.service.getState().activeSttTier, 'local');
    assert.deepEqual(local.audio.calls.starts, [{ mode: 'pcm_stream', locale: 'auto' }]);
  } finally {
    await local.close();
  }
});

test('权限查询、请求与跳转设置均经薄端口转发', async () => {
  const fixture = await setup({ audio: { microphone: 'not-determined', requestResult: 'granted' } });
  try {
    assert.deepEqual(await fixture.service.getPermissions(), { microphone: 'not-determined', speechRecognition: 'granted' });
    assert.equal(await fixture.service.requestPermission(), 'granted');
    assert.equal(fixture.audio.calls.requestMicrophonePermission, 1);
    await fixture.service.openPermissionSettings('speechRecognition');
    assert.deepEqual(fixture.audio.calls.openPermissionSettings, ['speechRecognition']);
  } finally {
    await fixture.close();
  }
});

test('语音设置经服务持久化并拒绝非法值', async () => {
  const fixture = await setup();
  try {
    const next: VoiceSettings = { ...DEFAULT_VOICE_SETTINGS, voiceHotkey: 'CommandOrControl+Shift+V', ttsSpeed: 1.3 };
    assert.deepEqual(await fixture.service.setSettings(next), next);
    assert.equal(fixture.service.getState().settings.ttsSpeed, 1.3);
    assert.deepEqual(await new VoicePreferences(fixture.dataDirectory).get(), next);
    await assert.rejects(
      fixture.service.setSettings({ ...next, ttsSpeed: 0.5 } as VoiceSettings),
      error => (error as { status?: number }).status === 400,
    );
  } finally {
    await fixture.close();
  }
});

test('TTS 仅在开启时播报，新采集与显式停止立即打断', async () => {
  const fixture = await setup();
  try {
    await fixture.service.speakReply('## 标题\n\n这是**回复**。');
    assert.equal(fixture.service.getState().phase, 'speaking');
    assert.equal(fixture.audio.calls.speakNative[0]?.text, '标题 这是回复。');

    const stopBaseline = fixture.audio.calls.stopPlayback;
    await fixture.service.startCapture({ target: { kind: 'home' }, triggerMode: 'push_to_talk' });
    assert.equal(fixture.service.getState().phase, 'listening');
    assert.equal(fixture.service.getState().activeTtsTier, null);
    assert.ok(fixture.audio.calls.stopPlayback > stopBaseline);

    await fixture.service.cancelCapture();
    await fixture.service.speakReply('播报内容。');
    assert.equal(fixture.service.getState().phase, 'speaking');
    const newMessageBaseline = fixture.audio.calls.stopPlayback;
    await fixture.service.speakReply('新消息。');
    assert.ok(fixture.audio.calls.stopPlayback > newMessageBaseline);
    assert.equal(fixture.service.getState().phase, 'speaking');
    await fixture.service.stopPlayback();
    assert.equal(fixture.service.getState().phase, 'idle');

    const speakCount = fixture.audio.calls.speakNative.length;
    await fixture.service.setSettings({ ...DEFAULT_VOICE_SETTINGS, ttsEnabled: false });
    await fixture.service.speakReply('不应播报。');
    assert.equal(fixture.audio.calls.speakNative.length, speakCount);
  } finally {
    await fixture.close();
  }
});

test('提交后保持回复准备态，并允许取消后继续正常播报', async () => {
  const fixture = await setup();
  try {
    fixture.service.beginReply();
    assert.equal(fixture.service.getState().phase, 'replying');
    await fixture.service.cancelCapture();
    assert.equal(fixture.service.getState().phase, 'idle');

    fixture.service.beginReply();
    await fixture.service.speakReply('你好。');
    assert.equal(fixture.service.getState().phase, 'speaking');
  } finally {
    await fixture.close();
  }
});

test('本地 TTS 模型就绪时走合成 PCM 并可在播放结束后回 idle', async () => {
  const fixture = await setup({ install: ['tts-kokoro-zh-en-int8'] });
  try {
    await fixture.service.speakReply('你好，世界。');
    assert.equal(fixture.service.getState().activeTtsTier, 'local');
    assert.equal(fixture.inference.calls.synthesizeTts.length, 1);
    assert.equal(fixture.audio.calls.playPcm, 1);
    fixture.service.handlePlaybackEnded('completed');
    assert.equal(fixture.service.getState().phase, 'idle');

    await fixture.service.speakReply('再次播报。');
    fixture.service.handlePlaybackEnded('error');
    assert.equal(fixture.service.getState().phase, 'error');
    assert.equal(fixture.service.getState().error?.code, 'tts_failed');
  } finally {
    await fixture.close();
  }
});

test('热键入口始终把全局语音投递到 Home，并支持取消与提前提交', async () => {
  const fixture = await setup();
  try {
    fixture.service.handleVoiceHotkey('hands_free_toggle');
    await settle();
    assert.equal(fixture.service.getState().triggerMode, 'hands_free');
    assert.deepEqual(fixture.service.getState().target, { kind: 'home' });

    fixture.service.handleVoiceHotkey('hands_free_toggle');
    await settle();
    assert.equal(fixture.service.getState().phase, 'transcribing');
    await fixture.service.handleNativeSttFinal('提交。');
    assert.deepEqual(fixture.deliveries[0]?.target, { kind: 'home' });

    fixture.service.handleVoiceHotkey('ptt_start');
    await settle();
    assert.equal(fixture.service.getState().triggerMode, 'push_to_talk');
    fixture.service.handleVoiceHotkey('cancel');
    await settle();
    assert.equal(fixture.service.getState().phase, 'idle');

    fixture.service.handleVoiceHotkey('ptt_start');
    await settle();
    fixture.service.handleVoiceHotkey('ptt_end');
    await settle();
    assert.equal(fixture.service.getState().phase, 'transcribing');
    fixture.service.handleVoiceHotkey('cancel');
    await settle();
    assert.equal(fixture.service.getState().phase, 'transcribing');
    await fixture.service.handleNativeSttFinal('提前提交。');
    assert.equal(fixture.deliveries.length, 2);
    assert.deepEqual(fixture.deliveries[1]?.target, { kind: 'home' });
  } finally {
    await fixture.close();
  }
});

test('热键 cancel 只取消 push_to_talk 采集，不打断转写、回复、播报或 hands_free', async () => {
  const fixture = await setup();
  try {
    fixture.service.handleVoiceHotkey('ptt_start');
    await settle();
    fixture.service.handleVoiceHotkey('ptt_end');
    await settle();
    assert.equal(fixture.service.getState().phase, 'transcribing');
    const cancelBeforeTranscribing = fixture.audio.calls.cancelCapture;
    fixture.service.handleVoiceHotkey('cancel');
    await settle();
    assert.equal(fixture.service.getState().phase, 'transcribing');
    assert.equal(fixture.audio.calls.cancelCapture, cancelBeforeTranscribing);
    await fixture.service.handleNativeSttFinal('继续完成。');
    assert.deepEqual(fixture.deliveries.at(-1), { text: '继续完成。', target: { kind: 'home' }, autoSend: true });

    fixture.service.beginReply();
    assert.equal(fixture.service.getState().phase, 'replying');
    fixture.service.handleVoiceHotkey('cancel');
    await settle();
    assert.equal(fixture.service.getState().phase, 'replying');
    fixture.service.endReply();

    await fixture.service.speakReply('正在播报。');
    assert.equal(fixture.service.getState().phase, 'speaking');
    const stopPlaybackBefore = fixture.audio.calls.stopPlayback;
    fixture.service.handleVoiceHotkey('cancel');
    await settle();
    assert.equal(fixture.service.getState().phase, 'speaking');
    assert.equal(fixture.audio.calls.stopPlayback, stopPlaybackBefore);
    fixture.service.handlePlaybackEnded('completed');

    await fixture.service.startCapture({ target: { kind: 'home' }, triggerMode: 'hands_free' });
    assert.equal(fixture.service.getState().phase, 'listening');
    const cancelBeforeHandsFree = fixture.audio.calls.cancelCapture;
    fixture.service.handleVoiceHotkey('cancel');
    await settle();
    assert.equal(fixture.service.getState().phase, 'listening');
    assert.equal(fixture.audio.calls.cancelCapture, cancelBeforeHandsFree);
    await fixture.service.cancelCapture();
    assert.equal(fixture.service.getState().phase, 'idle');
  } finally {
    await fixture.close();
  }
});

test('模型下载按镜像顺序回退、校验 SHA-256 并原子安装', async () => {
  const bytes = Buffer.from('vad-model-bytes');
  const digest = sha256(bytes);
  const entry: VoiceModelManifestEntry = {
    id: 'vad-silero',
    sizeBytes: bytes.length,
    requiredFiles: ['silero_vad.onnx'],
    sha256: digest,
    archive: 'file',
    globalUrl: 'https://global.example/vad',
    cnUrl: 'https://cn.example/vad',
  };
  const urls: string[] = [];
  const fixture = await setup({
    manifest: { 'vad-silero': entry },
    fetchFn: async url => {
      urls.push(url);
      if (url === entry.globalUrl) return new Response('not found', { status: 500 });
      return new Response(bytes);
    },
  });
  try {
    const progress: number[] = [];
    const state = await fixture.models.download('vad-silero', {
      mirror: 'auto',
      onProgress: snapshot => progress.push(snapshot.progress),
    });
    assert.deepEqual(urls, [entry.globalUrl, entry.cnUrl]);
    assert.equal(state.installed, true);
    assert.equal(state.status, 'installed');
    assert.equal(state.activeMirror, 'cn');
    assert.ok(progress.some(value => value > 0 && value < 1));
    assert.equal(await readFile(join(fixture.root, 'data', 'models', 'voice', 'vad-silero', 'silero_vad.onnx'), 'utf8'), bytes.toString());
    const leftovers = (await readdir(join(fixture.root, 'data', 'models', 'voice'))).filter(name => name.startsWith('.tmp-'));
    assert.deepEqual(leftovers, []);
  } finally {
    await fixture.close();
  }
});

test('SHA-256 不匹配时切换镜像，全部失败则清理临时目录并报错', async () => {
  const good = Buffer.from('good-model');
  const entry: VoiceModelManifestEntry = {
    id: 'vad-silero',
    sizeBytes: good.length,
    requiredFiles: ['silero_vad.onnx'],
    sha256: sha256(good),
    archive: 'file',
    globalUrl: 'https://global.example/vad',
    cnUrl: 'https://cn.example/vad',
  };
  const urls: string[] = [];
  const fallback = await setup({
    manifest: { 'vad-silero': entry },
    fetchFn: async url => {
      urls.push(url);
      return new Response(url === entry.globalUrl ? Buffer.from('corrupt') : good);
    },
  });
  try {
    const state = await fallback.models.download('vad-silero');
    assert.deepEqual(urls, [entry.globalUrl, entry.cnUrl]);
    assert.equal(state.activeMirror, 'cn');
    assert.equal(state.installed, true);
  } finally {
    await fallback.close();
  }

  const broken = await setup({
    manifest: { 'vad-silero': entry },
    fetchFn: async () => new Response(Buffer.from('corrupt')),
  });
  try {
    await assert.rejects(
      broken.models.download('vad-silero'),
      error => (error as { status?: number }).status === 502,
    );
    const state = broken.models.getStates()['vad-silero'];
    assert.equal(state.status, 'error');
    assert.equal(state.installed, false);
    const leftovers = (await readdir(join(broken.root, 'data', 'models', 'voice'))).filter(name => name.startsWith('.tmp-'));
    assert.deepEqual(leftovers, []);
  } finally {
    await broken.close();
  }
});

test('取消下载立即中止并清理临时文件', async () => {
  const entry: VoiceModelManifestEntry = {
    id: 'vad-silero',
    sizeBytes: 1024,
    requiredFiles: ['silero_vad.onnx'],
    sha256: 'a'.repeat(64),
    archive: 'file',
    globalUrl: 'https://global.example/vad',
    cnUrl: 'https://cn.example/vad',
  };
  const fixture = await setup({
    manifest: { 'vad-silero': entry },
    fetchFn: async () => new Response(new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array([1, 2, 3, 4]));
      },
    })),
  });
  try {
    const download = fixture.models.download('vad-silero').then(
      () => null,
      error => error,
    );
    for (let index = 0; index < 50 && fixture.models.getStates()['vad-silero'].bytesDownloaded === 0; index += 1) {
      await settle(1);
    }
    await fixture.models.cancelDownload('vad-silero');
    const error = await download;
    assert.equal((error as { status?: number } | null)?.status, 409);
    assert.equal(fixture.models.getStates()['vad-silero'].status, 'not_installed');
    const leftovers = (await readdir(join(fixture.root, 'data', 'models', 'voice'))).filter(name => name.startsWith('.tmp-'));
    assert.deepEqual(leftovers, []);
  } finally {
    await fixture.close();
  }
});

test('删除模型先释放推理句柄，且不触碰 data/pi 用户数据', async () => {
  const fixture = await setup({ install: ['vad-silero'] });
  try {
    const piFile = join(fixture.root, 'data', 'pi', 'settings.json');
    await mkdir(join(fixture.root, 'data', 'pi'), { recursive: true });
    await writeFile(piFile, '{"keep":true}\n');

    await fixture.service.deleteModel('vad-silero');
    assert.equal(fixture.inference.calls.releaseModels, 1);
    assert.equal(fixture.models.getStates()['vad-silero'].installed, false);
    await assert.rejects(stat(join(fixture.root, 'data', 'models', 'voice', 'vad-silero')));
    assert.equal(await readFile(piFile, 'utf8'), '{"keep":true}\n');
  } finally {
    await fixture.close();
  }
});

test('下载 STT 包时自动前置安装 VAD 包', async () => {
  const vad = Buffer.from('vad');
  const stt = Buffer.from('stt');
  const entries: Record<'vad-silero' | 'stt-sensevoice-int8', VoiceModelManifestEntry> = {
    'vad-silero': {
      id: 'vad-silero', sizeBytes: vad.length, requiredFiles: ['silero_vad.onnx'], sha256: sha256(vad),
      archive: 'file', globalUrl: 'https://global.example/vad', cnUrl: 'https://cn.example/vad',
    },
    'stt-sensevoice-int8': {
      id: 'stt-sensevoice-int8', sizeBytes: stt.length, requiredFiles: ['model.int8.onnx', 'tokens.txt'],
      sha256: sha256(stt), archive: 'tar', globalUrl: 'https://global.example/stt', cnUrl: 'https://cn.example/stt',
    },
  };
  const urls: string[] = [];
  const fixture = await setup({
    manifest: entries,
    fetchFn: async url => {
      urls.push(url);
      return new Response(url.endsWith('/vad') ? vad : stt);
    },
    extractArchive: async ({ destinationDir, entry }) => {
      for (const file of entry.requiredFiles) await writeFile(join(destinationDir, file), 'extracted');
    },
  });
  try {
    const state = await fixture.service.downloadModel('stt-sensevoice-int8');
    assert.equal(state.installed, true);
    assert.deepEqual(urls, [entries['vad-silero'].globalUrl, entries['stt-sensevoice-int8'].globalUrl]);
    assert.equal(fixture.models.isInstalled('vad-silero'), true);
    assert.equal(fixture.models.isInstalled('stt-sensevoice-int8'), true);
    const models = fixture.service.getState().models;
    assert.equal(models['vad-silero'].status, 'installed');
    assert.equal(models['stt-sensevoice-int8'].status, 'installed');
  } finally {
    await fixture.close();
  }
});

test('删除本地模型时活跃采集被取消并刷回非本地层级', async () => {
  const fixture = await setup({
    install: ['vad-silero', 'stt-sensevoice-int8'],
    inference: { status: 'ready' },
  });
  try {
    await fixture.service.startCapture({ target: { kind: 'home' }, triggerMode: 'hands_free' });
    assert.equal(fixture.service.getState().activeSttTier, 'local');
    await fixture.service.deleteModel('stt-sensevoice-int8');
    assert.equal(fixture.inference.calls.releaseModels, 1);
    assert.equal(fixture.service.getState().phase, 'idle');
    assert.equal(fixture.service.getState().activeSttTier, null);
    assert.equal(fixture.service.getState().models['stt-sensevoice-int8'].installed, false);
  } finally {
    await fixture.close();
  }
});

test('完整录音、取消与播报周期后 userDataDir 下零音频文件落盘', async () => {
  const fixture = await setup();
  try {
    await fixture.service.startCapture({ target: { kind: 'home' }, triggerMode: 'hands_free' });
    await fixture.service.handleAudioChunk({ pcm16: new Uint8Array([1, 2, 3]), sampleRate: 16000, rmsLevel: 0.6 });
    await fixture.service.cancelCapture();

    await fixture.service.startCapture({ target: { kind: 'home' }, triggerMode: 'push_to_talk' });
    fixture.service.handleAudioLevel(0.4);
    await fixture.service.stopCapture();
    await fixture.service.handleNativeSttFinal('整理完成。');

    await fixture.service.speakReply('整理完成。');
    fixture.service.handlePlaybackEnded('completed');

    const audioFiles = (await listFiles(fixture.root)).filter(file => /\.(?:wav|pcm|mp3|m4a|ogg)$/i.test(file));
    assert.deepEqual(audioFiles, []);
  } finally {
    await fixture.close();
  }
});

test('shutdown 幂等释放采集、播报与推理资源', async () => {
  const fixture = await setup({ install: ['tts-kokoro-zh-en-int8'] });
  try {
    await fixture.service.speakReply('退出前播报。');
    await fixture.service.startCapture({ target: { kind: 'home' }, triggerMode: 'push_to_talk' });
    await fixture.service.shutdown();
    await fixture.service.shutdown();
    assert.equal(fixture.service.getState().phase, 'idle');
    assert.equal(fixture.inference.calls.shutdown, 1);
    assert.ok(fixture.audio.calls.cancelCapture >= 1);
  } finally {
    await fixture.close();
  }
});

test('模型运行时状态保留尺寸与下载进度字段', () => {
  const state: VoiceModelRuntimeState = {
    id: 'vad-silero',
    installed: false,
    status: 'downloading',
    progress: 0.5,
    bytesDownloaded: 50,
    bytesTotal: 100,
    sizeBytes: 100,
    activeMirror: 'cn',
    error: null,
  };
  assert.equal(state.progress, 0.5);
});

test('默认解压器把单根目录归档摊平到模型根目录', async () => {
  const work = await mkdtemp(join(tmpdir(), 'codelead-tar-'));
  const wrapper = 'kokoro-int8-multi-lang-v1_1';
  const files = ['model.int8.onnx', 'voices.bin', 'tokens.txt'];
  const source = join(work, 'source', wrapper);
  await mkdir(source, { recursive: true });
  for (const file of files) await writeFile(join(source, file), `payload-${file}`);
  const archivePath = join(work, 'kokoro.tar');
  execFileSync('tar', ['-cf', archivePath, '-C', join(work, 'source'), wrapper]);
  const archive = await readFile(archivePath);
  const fixture = await setup({
    manifest: {
      'tts-kokoro-zh-en-int8': {
        id: 'tts-kokoro-zh-en-int8',
        sizeBytes: archive.length,
        requiredFiles: files,
        sha256: sha256(archive),
        archive: 'tar',
        globalUrl: 'https://global.example/kokoro',
        cnUrl: 'https://cn.example/kokoro',
      },
    },
    fetchFn: async () => new Response(archive),
  });
  try {
    const state = await fixture.models.download('tts-kokoro-zh-en-int8');
    assert.equal(state.installed, true);
    const directory = join(fixture.root, 'data', 'models', 'voice', 'tts-kokoro-zh-en-int8');
    assert.deepEqual((await readdir(directory)).sort(), [...files].sort());
    assert.equal(await readFile(join(directory, 'voices.bin'), 'utf8'), 'payload-voices.bin');
    await assert.rejects(stat(join(directory, wrapper)));
  } finally {
    await fixture.close();
    await rm(work, { recursive: true, force: true });
  }
});

test('S06-3 & S06-14：下载只接受公共 HTTPS、超限即中止，连续包装目录逐层摊平', async () => {
  const bytes = Buffer.from('vad-model-bytes');
  const digest = sha256(bytes);
  const unsafe = await setup({
    manifest: {
      'vad-silero': {
        id: 'vad-silero',
        sizeBytes: bytes.length,
        requiredFiles: ['silero_vad.onnx'],
        sha256: digest,
        archive: 'file',
        globalUrl: 'http://insecure.example/vad',
        cnUrl: 'https://192.168.1.9/vad',
      },
    },
    fetchFn: async () => {
      throw new Error('不得发起请求');
    },
  });
  try {
    await assert.rejects(unsafe.models.download('vad-silero'), /下载失败/);
    assert.equal(unsafe.models.getStates()['vad-silero'].status, 'error');
  } finally {
    await unsafe.close();
  }

  const oversized = await setup({
    manifest: {
      'vad-silero': {
        id: 'vad-silero',
        sizeBytes: 8,
        requiredFiles: ['silero_vad.onnx'],
        sha256: digest,
        archive: 'file',
        globalUrl: 'https://global.example/vad',
        cnUrl: 'https://cn.example/vad',
      },
    },
    fetchFn: async () => new Response(new Uint8Array(64)),
  });
  try {
    await assert.rejects(oversized.models.download('vad-silero'), /大小超出预期/);
    const leftovers = (await readdir(join(oversized.root, 'data', 'models', 'voice'))).filter(name => name.startsWith('.tmp-'));
    assert.deepEqual(leftovers, []);
  } finally {
    await oversized.close();
  }

  const work = await mkdtemp(join(tmpdir(), 'codelead-tar-'));
  const files = ['model.int8.onnx', 'tokens.txt'];
  const nested = join(work, 'source', 'pkg', 'pkg');
  await mkdir(nested, { recursive: true });
  for (const file of files) await writeFile(join(nested, file), `payload-${file}`);
  const archivePath = join(work, 'nested.tar');
  execFileSync('tar', ['-cf', archivePath, '-C', join(work, 'source'), 'pkg']);
  const archive = await readFile(archivePath);
  const nestedSetup = await setup({
    manifest: {
      'stt-sensevoice-int8': {
        id: 'stt-sensevoice-int8',
        sizeBytes: archive.length,
        requiredFiles: files,
        sha256: sha256(archive),
        archive: 'tar',
        globalUrl: 'https://global.example/stt',
        cnUrl: 'https://cn.example/stt',
      },
    },
    fetchFn: async () => new Response(archive),
  });
  try {
    const state = await nestedSetup.models.download('stt-sensevoice-int8');
    assert.equal(state.installed, true);
    const directory = join(nestedSetup.root, 'data', 'models', 'voice', 'stt-sensevoice-int8');
    assert.deepEqual((await readdir(directory)).sort(), [...files].sort());
  } finally {
    await nestedSetup.close();
    await rm(work, { recursive: true, force: true });
  }
});

test('⑦：下载重定向逐跳校验目标后再请求，并限制跳转次数', async () => {
  const work = await mkdtemp(join(tmpdir(), 'codelead-redirect-'));
  await writeFile(join(work, 'silero_vad.onnx'), 'vad-payload');
  const archivePath = join(work, 'vad.tar');
  execFileSync('tar', ['-cf', archivePath, '-C', work, 'silero_vad.onnx']);
  const archive = await readFile(archivePath);
  const entry = {
    id: 'vad-silero' as const,
    sizeBytes: archive.length,
    requiredFiles: ['silero_vad.onnx'],
    sha256: sha256(archive),
    archive: 'tar' as const,
    globalUrl: 'https://global.example/vad',
    cnUrl: 'https://cn.example/vad',
  };
  const requested: string[] = [];
  const unsafe = await setup({
    manifest: { 'vad-silero': entry },
    fetchFn: async url => {
      requested.push(url);
      return new Response(null, { status: 302, headers: { location: 'http://127.0.0.1/secret.tar' } });
    },
  });
  try {
    await assert.rejects(unsafe.models.download('vad-silero'), error => /不安全/.test((error as Error).message));
    // 全局镜像被拒后会退到镜像二，但内网目标一次都不能被请求。
    assert.deepEqual(requested, [entry.globalUrl, entry.cnUrl], '内网跳转目标绝不能被真正请求');
  } finally {
    await unsafe.close();
  }

  const looped: string[] = [];
  const looping = await setup({
    manifest: { 'vad-silero': entry },
    fetchFn: async url => {
      looped.push(url);
      return new Response(null, { status: 302, headers: { location: `https://global.example/hop-${looped.length}` } });
    },
  });
  try {
    await assert.rejects(looping.models.download('vad-silero'), error => /次数/.test((error as Error).message));
    // 每个镜像最多跟 5 跳（两个镜像合计 10），再多就说明上限失效了。
    const hops = looped.filter(url => url.includes('/hop-')).length;
    assert.ok(hops <= 10, `跳转必须被限制，实际跟了 ${hops} 跳`);
  } finally {
    await looping.close();
  }
});

test('S06-14：启动清理半成品目录，shutdown 中止下载并清空临时文件', async () => {
  const root = await mkdtemp(join(tmpdir(), 'codelead-voice-init-'));
  try {
    const modelRoot = join(root, 'data', 'models', 'voice');
    await mkdir(join(modelRoot, '.tmp-vad-silero-stale'), { recursive: true });
    await mkdir(join(modelRoot, '.old-tts-kokoro-zh-en-int8-stale'), { recursive: true });
    let release!: () => void;
    const models = new VoiceModelManager({
      userDataDir: root,
      fetchFn: async () => new Response(new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new Uint8Array([1, 2, 3, 4]));
          release = () => { try { controller.close(); } catch {} };
        },
      })),
    });
    await models.init();
    assert.deepEqual((await readdir(modelRoot)).filter(name => name.startsWith('.')), []);
    const download = models.download('vad-silero').then(() => null, error => error);
    for (let index = 0; index < 50 && models.getStates()['vad-silero'].bytesDownloaded === 0; index += 1) {
      await settle(1);
    }
    await models.shutdown();
    const error = await download;
    assert.equal((error as { status?: number } | null)?.status, 409);
    assert.deepEqual((await readdir(modelRoot)).filter(name => !name.startsWith('.')), []);
    release?.();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('按住说话在 starting 阶段松手会立即取消而不打开麦克风', async () => {
  let release!: () => void;
  const fixture = await setup();
  fixture.audio.config.permissionGate = new Promise<void>(resolve => { release = resolve; });
  try {
    const starting = fixture.service.startCapture({ target: { kind: 'home' }, triggerMode: 'push_to_talk' });
    await settle(2);
    assert.equal(fixture.service.getState().phase, 'starting');
    await fixture.service.handleVoiceHotkey('ptt_end');
    release();
    await starting;
    assert.equal(fixture.service.getState().phase, 'idle');
    assert.equal(fixture.audio.calls.starts.length, 0);
    assert.equal(fixture.audio.calls.cancelCapture, 1);
  } finally {
    await fixture.close();
  }
});

test('播报合成中取消后旧 TTS 结果与错误都不再落到播放或状态', async () => {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const fixture = await setup({ install: ['tts-kokoro-zh-en-int8'], inference: { synthesizeGate: gate } });
  try {
    const speaking = fixture.service.speakReply('第一段播报。');
    await settle(2);
    assert.equal(fixture.service.getState().phase, 'speaking');
    await fixture.service.cancelCapture();
    release();
    await speaking;
    assert.equal(fixture.audio.calls.playPcm, 0);
    assert.equal(fixture.service.getState().phase, 'idle');
    assert.equal(fixture.service.getState().error, null);
  } finally {
    await fixture.close();
  }
});

test('播报在采集进行中直接跳过，不打断正在进行的识别', async () => {
  const fixture = await setup();
  try {
    await fixture.service.startCapture({ target: { kind: 'home' }, triggerMode: 'hands_free' });
    await fixture.service.speakReply('旧任务播报。');
    assert.equal(fixture.service.getState().phase, 'listening');
    assert.equal(fixture.audio.calls.speakNative.length, 0);
    assert.equal(fixture.audio.calls.playPcm, 0);
    assert.equal(fixture.service.getState().error, null);
  } finally {
    await fixture.close();
  }
});

test('auto 模式本地初始化失败时自动回退系统语音识别', async () => {
  const fixture = await setup({
    install: ['vad-silero', 'stt-sensevoice-int8'],
    inference: { status: 'ready', initSttError: true },
  });
  try {
    await fixture.service.startCapture({ target: { kind: 'home' }, triggerMode: 'hands_free' });
    const state = fixture.service.getState();
    assert.equal(state.phase, 'listening');
    assert.equal(state.activeSttTier, 'native');
    assert.deepEqual(fixture.audio.calls.starts, [{ mode: 'native_stt', locale: 'auto' }]);
  } finally {
    await fixture.close();
  }
});

test('显式 local 模式本地初始化失败时保持本地错误而不静默改走系统识别', async () => {
  const fixture = await setup({
    install: ['vad-silero', 'stt-sensevoice-int8'],
    inference: { status: 'ready', initSttError: true },
  });
  try {
    await fixture.service.setSettings({ ...DEFAULT_VOICE_SETTINGS, sttEngine: 'local' });
    await fixture.service.startCapture({ target: { kind: 'home' }, triggerMode: 'hands_free' });
    const state = fixture.service.getState();
    assert.equal(state.phase, 'error');
    assert.equal(state.error?.code, 'local_model_error');
    assert.equal(state.activeSttTier, null);
    assert.equal(fixture.audio.calls.starts.length, 0);
  } finally {
    await fixture.close();
  }
});

test('Tier 0 转写超时且有部分结果时直接投递部分转写', async () => {
  const fixture = await setup();
  try {
    await fixture.service.startCapture({ target: { kind: 'home' }, triggerMode: 'push_to_talk' });
    fixture.service.handleNativeSttPartial('半句话');
    await fixture.service.stopCapture();
    assert.equal(fixture.service.getState().phase, 'transcribing');
    fixture.clock.advance(10_000);
    await settle();
    assert.deepEqual(fixture.deliveries.map(item => item.text), ['半句话']);
    assert.equal(fixture.service.getState().phase, 'idle');
  } finally {
    await fixture.close();
  }
});

test('Tier 0 转写超时且无结果时报 transcription_timeout 并自动消失', async () => {
  const fixture = await setup();
  try {
    await fixture.service.startCapture({ target: { kind: 'home' }, triggerMode: 'push_to_talk' });
    await fixture.service.stopCapture();
    fixture.clock.advance(10_000);
    await settle();
    assert.equal(fixture.service.getState().phase, 'error');
    assert.equal(fixture.service.getState().error?.code, 'transcription_timeout');
    assert.equal(fixture.service.getState().error?.action, undefined);
    assert.ok(fixture.audio.calls.cancelCapture >= 1);
    fixture.clock.advance(2_500);
    await settle();
    assert.equal(fixture.service.getState().phase, 'idle');
    assert.equal(fixture.service.getState().error, null);
  } finally {
    await fixture.close();
  }
});

test('开发模式系统语音识别不可用时显示语音设置引导并自动收回', async () => {
  const fixture = await setup({
    nativeSpeechRequiresPackagedApp: true,
    audio: { speechRecognition: 'not-determined' },
  });
  try {
    await fixture.service.startCapture({ target: { kind: 'home' }, triggerMode: 'push_to_talk' });
    const state = fixture.service.getState();
    assert.equal(state.phase, 'error');
    assert.equal(state.error?.code, 'native_speech_requires_packaged_app');
    assert.equal(state.error?.action, 'open_voice_settings');
    assert.equal(state.error?.message, '开发模式无法请求系统语音识别，请下载本地模型或运行打包版');
    fixture.clock.advance(3_999);
    await settle();
    assert.equal(fixture.service.getState().phase, 'error');
    fixture.clock.advance(1);
    await settle();
    assert.equal(fixture.service.getState().phase, 'idle');
    assert.equal(fixture.service.getState().error, null);
  } finally {
    await fixture.close();
  }
});

test('未安装离线听写包时显示语音设置引导并自动收回', async () => {
  const fixture = await setup();
  try {
    await fixture.service.startCapture({ target: { kind: 'home' }, triggerMode: 'push_to_talk' });
    fixture.service.handleNativeSttError({ code: 'native_offline_unavailable', message: 'missing' });
    await settle();
    const state = fixture.service.getState();
    assert.equal(state.phase, 'error');
    assert.equal(state.error?.code, 'native_offline_unavailable');
    assert.equal(state.error?.action, 'open_voice_settings');
    assert.equal(state.error?.message, '系统未安装离线听写包，可在「语音交互」中下载本地离线模型。');
    fixture.clock.advance(2_500);
    await settle();
    assert.equal(fixture.service.getState().phase, 'error', '带引导按钮的错误须保留足够阅读和点击时间');
    fixture.clock.advance(1_500);
    await settle();
    assert.equal(fixture.service.getState().phase, 'idle');
    assert.equal(fixture.service.getState().error, null);
  } finally {
    await fixture.close();
  }
});

test('Tier 1 背景噪声 RMS 不触发尾部静音，VAD 才是唯一权威', async () => {
  const fixture = await setup({
    install: ['vad-silero', 'stt-sensevoice-int8'],
    inference: { status: 'ready', finishText: '安静结果。', vadState: 'silence' },
  });
  try {
    await fixture.service.startCapture({ target: { kind: 'home' }, triggerMode: 'hands_free' });
    assert.equal(fixture.service.getState().activeSttTier, 'local');
    for (let index = 0; index < 4; index += 1) {
      await fixture.service.handleAudioChunk({ pcm16: new Uint8Array([1]), sampleRate: 16000, rmsLevel: 0.05 });
      fixture.clock.advance(1_000);
      await settle();
    }
    assert.equal(fixture.service.getState().phase, 'listening');
    assert.equal(fixture.audio.calls.stopCapture, 0);
    assert.equal(fixture.inference.calls.finishStt, 0);

    fixture.inference.config.vadState = 'speech';
    await fixture.service.handleAudioChunk({ pcm16: new Uint8Array([2]), sampleRate: 16000, rmsLevel: 0.05 });
    fixture.inference.config.vadState = 'speech_end';
    await fixture.service.handleAudioChunk({ pcm16: new Uint8Array([3]), sampleRate: 16000, rmsLevel: 0.0 });
    fixture.clock.advance(1_200);
    await settle();
    assert.equal(fixture.inference.calls.finishStt, 1);
    assert.deepEqual(fixture.deliveries.map(item => item.text), ['安静结果。']);
  } finally {
    await fixture.close();
  }
});

test('auto 模式本地 TTS 失败时回退系统语音，显式 local 仍报错', async () => {
  const fixture = await setup({
    install: ['tts-kokoro-zh-en-int8'],
    inference: { synthesizeError: true },
  });
  try {
    await fixture.service.speakReply('你好。');
    assert.equal(fixture.service.getState().phase, 'speaking');
    assert.equal(fixture.service.getState().activeTtsTier, 'native');
    assert.equal(fixture.service.getState().error, null);
    assert.deepEqual(fixture.audio.calls.speakNative.map(item => item.text), ['你好。']);
    fixture.service.handlePlaybackEnded('completed');
    assert.equal(fixture.service.getState().phase, 'idle');

    await fixture.service.setSettings({ ...DEFAULT_VOICE_SETTINGS, ttsEngine: 'local' });
    await fixture.service.speakReply('再次播报。');
    assert.equal(fixture.service.getState().phase, 'error');
    assert.equal(fixture.service.getState().error?.code, 'tts_failed');
  } finally {
    await fixture.close();
  }
});

test('helper 不可用错误自动消失', async () => {
  const fixture = await setup();
  try {
    await fixture.service.startCapture({ target: { kind: 'home' }, triggerMode: 'push_to_talk' });
    fixture.service.handleNativeSttError({ code: 'helper_unavailable', message: 'gone' });
    await settle();
    assert.equal(fixture.service.getState().phase, 'error');
    assert.equal(fixture.service.getState().error?.code, 'helper_unavailable');
    fixture.clock.advance(2_500);
    await settle();
    assert.equal(fixture.service.getState().phase, 'idle');
  } finally {
    await fixture.close();
  }
});

function manifestEntry(bytes: Buffer): VoiceModelManifestEntry {
  return {
    id: 'vad-silero',
    sizeBytes: bytes.length,
    requiredFiles: ['silero_vad.onnx'],
    sha256: sha256(bytes),
    archive: 'file',
    globalUrl: 'https://global.example/vad',
    cnUrl: 'https://cn.example/vad',
  };
}

test('主镜像连接超时后自动回退备用镜像', async () => {
  const bytes = Buffer.from('vad-connect-fallback');
  const entry = manifestEntry(bytes);
  const urls: string[] = [];
  const fixture = await setup({
    manifest: { 'vad-silero': entry },
    modelOptions: { connectTimeoutMs: 40 },
    fetchFn: url => {
      urls.push(url);
      if (url === entry.globalUrl) return new Promise<Response>(() => {});
      return Promise.resolve(new Response(bytes));
    },
  });
  try {
    const state = await fixture.models.download('vad-silero');
    assert.deepEqual(urls, [entry.globalUrl, entry.cnUrl]);
    assert.equal(state.installed, true);
    assert.equal(state.activeMirror, 'cn');
  } finally {
    await fixture.close();
  }
});

test('主镜像下载中途卡住时超时并回退备用镜像', async () => {
  const bytes = Buffer.from('vad-stall-fallback');
  const entry = manifestEntry(bytes);
  const urls: string[] = [];
  const fixture = await setup({
    manifest: { 'vad-silero': entry },
    modelOptions: { stallTimeoutMs: 40 },
    fetchFn: url => {
      urls.push(url);
      if (url === entry.globalUrl) {
        const body = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new Uint8Array([1, 2, 3]));
          },
        });
        return Promise.resolve(new Response(body));
      }
      return Promise.resolve(new Response(bytes));
    },
  });
  try {
    const state = await fixture.models.download('vad-silero');
    assert.deepEqual(urls, [entry.globalUrl, entry.cnUrl]);
    assert.equal(state.installed, true);
    assert.equal(state.activeMirror, 'cn');
  } finally {
    await fixture.close();
  }
});

test('⑧：上一轮 pushPcm 的迟到拒绝不得取消新一轮录音', async () => {
  let rejectFirst: (error: Error) => void = () => {};
  const gate = new Promise<void>((_resolve, reject) => { rejectFirst = reject; });
  const f = await setup({ install: ['stt-sensevoice-int8', 'vad-silero'], inference: { pushPcmGate: gate } });
  try {
    await f.service.startCapture({ target: { kind: 'home' } });
    const first = f.service.handleAudioChunk({ rmsLevel: 0.4, pcm16: Buffer.from([1, 2]), sampleRate: 16000 });
    await settle();
    assert.equal(f.inference.calls.pcm.length, 1, '必须走本地识别档才会经过 pushPcm');
    await f.service.cancelCapture();
    await f.service.startCapture({ target: { kind: 'home' } });
    assert.equal(f.service.getState().phase, 'listening');

    rejectFirst(new Error('inference died'));
    await first;
    await settle();

    const state = f.service.getState();
    assert.equal(state.phase, 'listening', '新录音不能被上一轮的推理失败打断');
    assert.equal(state.error, null);
  } finally {
    await f.service.cancelCapture();
    await f.close();
  }
});

test('⑨：旧播报在等待 stopPlayback 期间不得覆盖新录音', async () => {
  let release: () => void = () => {};
  const gate = new Promise<void>(resolve => { release = resolve; });
  const f = await setup({ audio: { stopPlaybackGate: gate } });
  try {
    const speaking = f.service.speakReply('# 你好，正在播报。');
    await settle();
    const capturing = f.service.startCapture({ target: { kind: 'home' } });
    await settle();

    release();
    await Promise.all([speaking, capturing]);
    await settle();

    const state = f.service.getState();
    assert.equal(state.phase, 'listening', '新录音已经占住麦克风，旧播报不得把状态改回去');
    assert.equal(f.audio.calls.speakNative.length + f.audio.calls.playPcm, 0, '旧播报不得在新录音开始后发出声音');
  } finally {
    await f.service.cancelCapture();
    await f.close();
  }
});

test('⑩：停麦尾帧必须按本轮顺序送进推理后才结束转写', async () => {
  let release: () => void = () => {};
  const gate = new Promise<void>(resolve => { release = resolve; });
  const f = await setup({ install: ['stt-sensevoice-int8', 'vad-silero'], audio: { stopCaptureGate: gate } });
  try {
    await f.service.startCapture({ target: { kind: 'home' } });
    await f.service.handleAudioChunk({ rmsLevel: 0.5, pcm16: Buffer.from([1, 2]), sampleRate: 16000 });
    assert.equal(f.inference.calls.pcm.length, 1);

    const stopping = f.service.stopCapture();
    await settle();
    assert.equal(f.service.getState().phase, 'transcribing');
    // helper 在 stop_capture 响应之前吐出的最后一帧，必须仍然进入本轮推理。
    const tail = f.service.handleAudioChunk({ rmsLevel: 0.5, pcm16: Buffer.from([3, 4]), sampleRate: 16000 });
    release();
    await Promise.all([stopping, tail]);
    await settle();

    assert.equal(f.inference.calls.pcm.length, 2, '尾帧不得因进入转写阶段被丢弃');
    assert.equal(f.inference.calls.finishStt, 1);
    assert.deepEqual(f.inference.calls.order, ['pcm', 'pcm', 'finish:2'], 'finishStt 必须在尾帧之后');
  } finally {
    await f.service.cancelCapture();
    await f.close();
  }
});

test('dismissError 立即清除错误横幅并取消自动清理定时器，不影响活跃采集与播报', async () => {
  let releasePermission: () => void = () => {};
  const permissionGate = new Promise<void>(resolve => { releasePermission = resolve; });
  const f = await setup({
    nativeSpeechRequiresPackagedApp: true,
    audio: { speechRecognition: 'not-determined' },
  });
  const phases: string[] = [];
  const unsubscribe = f.service.subscribe(snapshot => phases.push(snapshot.phase));
  try {
    assert.equal(f.service.dismissError(), false);
    await f.service.startCapture({ target: { kind: 'home' }, triggerMode: 'hands_free' });
    assert.equal(f.service.getState().phase, 'error');
    assert.equal(f.service.getState().error?.code, 'native_speech_requires_packaged_app');

    phases.length = 0;
    assert.equal(f.service.dismissError(), true);
    assert.equal(f.service.getState().phase, 'idle');
    assert.equal(f.service.getState().error, null);
    assert.deepEqual(phases, ['idle']);
    assert.equal(f.service.dismissError(), false);

    // 自动清理定时器已被取消，后续时钟推进不得重复触发。
    f.clock.advance(10_000);
    await settle();
    assert.deepEqual(phases, ['idle']);

    // 活跃录音期间（listening / transcribing）及播报期间（speaking），dismissError 必须返回 false 且不打断。
    const fActive = await setup({ audio: { speechRecognition: 'granted' } });
    fActive.audio.config.permissionGate = permissionGate;
    try {
      const starting = fActive.service.startCapture({ target: { kind: 'home' }, triggerMode: 'push_to_talk' });
      await settle(2);
      assert.equal(fActive.service.getState().phase, 'starting');
      assert.equal(fActive.service.dismissError(), false);
      releasePermission();
      await starting;
      assert.equal(fActive.service.getState().phase, 'listening');
      assert.equal(fActive.service.dismissError(), false);
      assert.equal(fActive.service.getState().phase, 'listening');

      await fActive.service.stopCapture();
      assert.equal(fActive.service.getState().phase, 'transcribing');
      assert.equal(fActive.service.dismissError(), false);
      assert.equal(fActive.service.getState().phase, 'transcribing');
      await fActive.service.cancelCapture();

      const speaking = fActive.service.speakReply('正在播报内容。');
      await settle();
      assert.equal(fActive.service.getState().phase, 'speaking');
      assert.equal(fActive.service.dismissError(), false);
      assert.equal(fActive.service.getState().phase, 'speaking');
      await fActive.service.stopPlayback();
      await speaking;
    } finally {
      await fActive.close();
    }
  } finally {
    unsubscribe();
    await f.close();
  }
});

test('听写偏好兼容 LeftOption，拒绝重复物理键、伪造目的地和未知整理模式', () => {
  const old = { ...DEFAULT_VOICE_SETTINGS, voiceHotkey: 'LeftOption' };
  assert.deepEqual(voiceSettingsSchema.parse(old), old);
  const next = { ...old, dictationHotkey: 'RightOption', dictationMode: 'raw' };
  assert.deepEqual(voiceSettingsSchema.parse(next), next);
  assert.equal(voiceSettingsSchema.safeParse({ ...next, dictationHotkey: 'LeftOption' }).success, false);
  assert.equal(voiceSettingsSchema.safeParse({ ...next, dictationMode: 'send' }).success, false);
  assert.equal(voiceSettingsSchema.safeParse({ ...next, voiceHotkey: 'Custom',
    recordedVoiceHotkey: { accelerator: 'Option', label: '右', modifier: 'option', keyCode: 61 } }).success, false);
  assert.equal(startVoiceCaptureInputSchema.safeParse({ target: { kind: 'dictation' } }).success, false);
});

test('听写等待原键松开，仅回填一次，命令句与其他热键不进对话', async t => {
  const { service, deliveries, close } = await setup();
  t.after(close);
  const writes: string[] = [];
  await service.startDictation({ token: 'one', appName: '文本编辑', insert: async text => { writes.push(text); return true; } });
  assert.equal(service.getState().target, null);
  assert.deepEqual(service.getState().dictation, { appName: '文本编辑' });
  service.handleVoiceHotkey('ptt_end');
  await service.stopCapture();
  service.handleNativeSttPartial('那个，明天两点，不对，三点开会');
  await service.endDictation('other');
  assert.equal(service.getState().phase, 'listening');
  assert.equal(writes.length, 0);
  await service.endDictation('one');
  await service.handleNativeSttFinal('那个，明天两点，不对，三点开会');
  assert.deepEqual(writes, ['明天三点开会。']);
  assert.equal(service.getState().dictation, undefined);
  await service.startDictation({ token: 'two', appName: '文本编辑', insert: async text => { writes.push(text); return false; } });
  await service.endDictation('two');
  await service.handleNativeSttFinal('帮我把这段话翻译成英文');
  assert.deepEqual(writes, ['明天三点开会。', '帮我把这段话翻译成英文。']);
  assert.deepEqual(deliveries, []);
});

test('听写原文回填失败只提供临时复制，取消或超时不把残缺文本写回', async t => {
  const { service, clock, deliveries, close } = await setup();
  t.after(close);
  await service.setSettings({ ...DEFAULT_VOICE_SETTINGS, dictationMode: 'raw' });
  let attempts = 0;
  const session = { token: 'one', appName: '文本编辑', insert: async () => { attempts++; throw Error('disconnect'); } };
  await service.startDictation(session);
  await service.endDictation('one');
  await service.handleNativeSttFinal('  嗯，我，我要发消息  ');
  clock.advance(60000);
  assert.equal(service.getState().dictation?.uninsertedText, '  嗯，我，我要发消息  ');
  assert.equal(service.getState().error?.code, 'dictation_unconfirmed');
  assert.equal(service.getState().lastTranscript, '');
  service.dismissError();
  assert.equal(service.getState().dictation, undefined);
  await service.startDictation(session);
  service.handleNativeSttPartial('部分文字');
  await service.endDictation('one');
  clock.advance(12000);
  assert.equal(service.getState().dictation?.uninsertedText, '部分文字');
  service.dismissError();
  await service.startDictation(session);
  await service.cancelCapture();
  await service.handleNativeSttFinal('迟到结果');
  assert.equal(attempts, 1);
  assert.deepEqual(deliveries, []);
});

test('听写本地识别取消使待授权回填失效，旧回执不能污染下一轮', async t => {
  const { service, deliveries, close } = await setup({ install: ['vad-silero', 'stt-sensevoice-int8'] });
  t.after(close);
  const gate = Promise.withResolvers<boolean>();
  const begun = Promise.withResolvers<AbortSignal>();
  await service.startDictation({ token: 'one', appName: '文本编辑', insert: async (_, signal) => {
    begun.resolve(signal);
    return gate.promise;
  } });
  const stopping = service.endDictation('one');
  const signal = await begun.promise;
  await service.cancelCapture();
  assert.equal(signal.aborted, true);
  assert.equal(service.getState().dictation?.uninsertedText, '默认转写。');
  service.dismissError();
  await service.startCapture({ target: { kind: 'home' } });
  gate.resolve(true);
  await stopping;
  assert.equal(service.getState().phase, 'listening');
  assert.deepEqual(deliveries, []);
});

test('停麦回执前原生识别完成再取消，保留文本且禁止提前回填', async t => {
  const gate = Promise.withResolvers<void>();
  const { service, deliveries, close } = await setup({ audio: { stopCaptureGate: gate.promise } });
  t.after(close);
  let writes = 0;
  await service.startDictation({ token: 'one', appName: '文本编辑', insert: async () => { writes++; return true; } });
  const stopping = service.endDictation('one');
  await service.handleNativeSttFinal('请删除这封邮件');
  await service.cancelCapture();
  gate.resolve();
  await stopping;
  assert.equal(writes, 0);
  assert.equal(service.getState().dictation?.uninsertedText, '请删除这封邮件');
  assert.deepEqual(deliveries, []);
});

test('听写断连保留部分文字，下一次明确关闭可清除', async t => {
  const { service, close } = await setup();
  t.after(close);
  await service.startDictation({ token: 'one', appName: '文本编辑', insert: async () => true });
  service.handleNativeSttPartial('暂存的文字');
  service.handleNativeSttError({ code: 'helper_unavailable', message: '断开' });
  assert.equal(service.getState().dictation?.uninsertedText, '暂存的文字');
  await service.cancelCapture();
  assert.equal(service.getState().dictation, undefined);
});

test('听写授权未返回时松键或权限拒绝都不启动麦克风', async t => {
  const { service, audio, deliveries, close } = await setup();
  t.after(close);
  const gate = Promise.withResolvers<boolean>();
  const session = { token: 'one', appName: '文本编辑', insert: async () => true };
  const starting = service.startDictation({ ...session, canStart: () => gate.promise });
  await settle();
  await service.endDictation('one');
  gate.resolve(true);
  await starting;
  assert.equal(service.getState().phase, 'idle');
  await service.startDictation({ ...session, canStart: async () => false });
  assert.equal(service.getState().error?.code, 'dictation_unavailable');
  assert.equal(audio.calls.starts.length, 0);
  assert.deepEqual(deliveries, []);
});

test('智能整理保留含糊人名、数字、引文和不同词，只折叠明确重复', () => {
  assert.equal(tidyDictation('嗯，我，我要下午两点，不对，三点出发'), '我要下午三点出发。');
  assert.equal(tidyDictation('那个，明天两点，不对，三点开会'), '明天三点开会。');
  assert.equal(tidyDictation('张伟，不对，张玮'), '张伟，不对，张玮。');
  assert.equal(tidyDictation('一万二千点，不对，两点'), '一万二千点，不对，两点。');
  assert.equal(tidyDictation('12.3点，不对，4点'), '12.3点，不对，4点。');
  assert.equal(tidyDictation('“我，我想一想”'), '“我，我想一想”');
  assert.equal(tidyDictation('我，我们都要参加'), '我，我们都要参加。');
  assert.equal(tidyDictation('然后，然后继续吗'), '然后继续吗？');
});

test('听写按下时取消旧的免提录音并丢弃旧结果，防止误交办和误触发命令', async t => {
  const { service, deliveries, close } = await setup();
  t.after(close);
  for (const target of [{ kind: 'home' }, { kind: 'task', taskId: 'other' }] as const) {
    await service.startCapture({ target, triggerMode: 'hands_free' });
    service.handleNativeSttPartial('不要发送');
    assert.equal(service.interruptForDictation(), true);
    await service.handleNativeSttFinal('打开静音模式');
    assert.equal(service.getState().error?.code, 'dictation_conflict');
    assert.equal(service.getState().target, null);
    assert.equal(service.getState().partialTranscript, '');
    assert.equal(service.isCapturing(), false);
    assert.deepEqual(deliveries, []);
    service.dismissError();
  }
});

test('听写尚未松键时原生识别已结束，明确中断并仅供复制，普通麦克风入口不能覆盖它', async t => {
  const { service, deliveries, audio, close } = await setup();
  t.after(close);
  let attempts = 0;
  await service.startDictation({ token: 'one', appName: '文稿', insert: async () => { attempts++; return true; } });
  await service.handleNativeSttFinal('只听到开头');
  assert.equal(service.getState().error?.code, 'dictation_interrupted');
  assert.equal(service.getState().phase, 'error');
  await service.endDictation('one');
  await service.startCapture({ target: { kind: 'home' }, triggerMode: 'hands_free' });
  service.handleVoiceHotkey('ptt_start');
  assert.equal(audio.calls.starts.length, 1);
  assert.equal(service.getState().dictation?.uninsertedText, '只听到开头');
  assert.equal(attempts, 0);
  assert.deepEqual(deliveries, []);
});

test('听写纠正数字要求明确停顿，避免合并数量、论点和时间', () => {
  for (const text of ['这两点不对，三点以后再说', '这两点，不对，三点以后再说', '两点不对三点见', '会议持续十分钟不对，五分钟']) {
    assert.equal(tidyDictation(text), text + '。');
  }
});

test('听写收到空白终稿仅保留部分识别供复制，不自动填入残缺结果', async t => {
  const { service, close } = await setup();
  t.after(close);
  for (const released of [false, true]) {
    let attempts = 0;
    await service.startDictation({ token: 'first', appName: '文稿', insert: async () => { attempts++; return true; } });
    service.handleNativeSttPartial('只听到开头');
    if (released) await service.endDictation('first');
    await service.handleNativeSttFinal('  ');
    assert.equal(attempts, 0);
    assert.equal(service.getState().dictation?.uninsertedText, '只听到开头');
    service.dismissError();
  }
  for (const text of ['一点五小时，不对，两小时', '以上两点，不对，三点以后再说', '十点，不对，五点是观点数量']) {
    assert.equal(tidyDictation(text), text + '。');
  }
});
