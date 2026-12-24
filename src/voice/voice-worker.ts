import { readdir, stat } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { createStructuredLogger } from '../core/logging.ts';
import {
  failureResponse,
  okResponse,
  voiceWorkerRequestSchema,
  type VoiceWorkerErrorCode,
  type VoiceWorkerRequest,
  type VoiceWorkerResponse,
} from './voice-worker-contract.ts';

/**
 * Isolated `utilityProcess` entry: the only module in the repo allowed to load
 * `sherpa-onnx-node`. It never imports Electron at runtime; frames arrive on
 * `process.parentPort` (Electron) or via the IPC channel (plain node tests).
 * Raw audio lives in memory only and is zeroed as soon as it is transcribed.
 */

type WorkerPort = {
  postMessage(message: VoiceWorkerResponse): void;
  on(event: 'message', listener: (event: { data: unknown }) => void): void;
};

const port = process.parentPort as unknown as WorkerPort | undefined;
const logger = process.env.WICK_LOG_FILE
  ? createStructuredLogger({ service: 'voice-worker', destination: process.env.WICK_LOG_FILE })
  : null;

function post(message: VoiceWorkerResponse): void {
  if (port) port.postMessage(message);
  else if (process.connected) process.send?.(message);
}

type SherpaVad = {
  acceptWaveform(samples: Float32Array): void;
  isEmpty(): boolean;
  isDetected(): boolean;
  front(enableExternalBuffer?: boolean): { samples: Float32Array } | undefined;
  pop(): void;
  flush(): void;
  clear(): void;
  reset(): void;
};

type SherpaStream = {
  acceptWaveform(input: { samples: Float32Array; sampleRate: number }): void;
};

type SherpaRecognizer = {
  createStream(): SherpaStream;
  decode(stream: SherpaStream): void;
  getResult(stream: SherpaStream): { text?: string };
};

type SherpaTts = {
  numSpeakers?: number;
  generate(input: { text: string; sid: number; speed: number; enableExternalBuffer?: boolean }): {
    samples: Float32Array;
    sampleRate: number;
  };
};

type SherpaRuntime = {
  Vad: new (config: unknown, bufferSizeInSeconds: number) => SherpaVad;
  OfflineRecognizer: new (config: unknown) => SherpaRecognizer;
  OfflineTts: new (config: unknown) => SherpaTts;
};

const SAMPLE_RATE = 16000;
const MAX_PENDING_SAMPLES = 60 * SAMPLE_RATE;
const requireNative = createRequire(import.meta.url);

let runtime: SherpaRuntime | null = null;

function loadRuntime(): SherpaRuntime {
  if (runtime) return runtime;
  try {
    runtime = requireNative('sherpa-onnx-node') as SherpaRuntime;
  } catch {
    throw new WorkerFailure('runtime_unavailable', '当前环境不支持本地语音推理，已切换系统语音识别。');
  }
  return runtime;
}

class WorkerFailure extends Error {
  code: VoiceWorkerErrorCode;

  constructor(code: VoiceWorkerErrorCode, message: string) {
    super(message);
    this.name = 'WorkerFailure';
    this.code = code;
  }
}

type SttState = {
  vad: SherpaVad;
  recognizer: SherpaRecognizer;
  segments: Float32Array[];
  pending: Float32Array[];
  pendingSamples: number;
};

let stt: SttState | null = null;
let tts: SherpaTts | null = null;
let ttsDir: string | null = null;

async function existingFile(path: string): Promise<string | null> {
  try {
    const info = await stat(path);
    return info.isFile() ? path : null;
  } catch {
    return null;
  }
}

async function existingDirectory(path: string): Promise<string | null> {
  try {
    const info = await stat(path);
    return info.isDirectory() ? path : null;
  } catch {
    return null;
  }
}

async function modelFile(directory: string, ...names: string[]): Promise<string | null> {
  for (const name of names) {
    const found = await existingFile(join(directory, name));
    if (found) return found;
  }
  return null;
}

function clearPending(state: SttState): void {
  for (const chunk of state.pending) chunk.fill(0);
  state.pending.length = 0;
  state.pendingSamples = 0;
}

function appendPending(state: SttState, samples: Float32Array): void {
  state.pending.push(samples);
  state.pendingSamples += samples.length;
  while (state.pendingSamples > MAX_PENDING_SAMPLES && state.pending.length > 1) {
    const dropped = state.pending.shift();
    if (!dropped) break;
    state.pendingSamples -= dropped.length;
    dropped.fill(0);
  }
}

function popSegments(state: SttState): number {
  let popped = 0;
  while (!state.vad.isEmpty()) {
    // Electron V8 沙箱禁止 N-API 外部 ArrayBuffer，必须禁用 enableExternalBuffer。
    const front = state.vad.front(false);
    if (front && front.samples.length > 0) {
      state.segments.push(Float32Array.from(front.samples));
      popped += 1;
    }
    state.vad.pop();
    clearPending(state);
  }
  return popped;
}

function clearAudio(): void {
  const state = stt;
  if (!state) return;
  for (const chunk of state.segments) chunk.fill(0);
  state.segments.length = 0;
  clearPending(state);
  state.vad.clear();
  // clear 只清空已结束的语音段，未结束的语音仍可能被迟到的 flush 取出。
  state.vad.reset();
}

function releaseStt(): void {
  clearAudio();
  stt = null;
}

function releaseModels(): void {
  releaseStt();
  tts = null;
  ttsDir = null;
}

function requireStt(): SttState {
  if (!stt) throw new WorkerFailure('invalid_request', '语音识别尚未初始化。');
  return stt;
}

function decodePcm16(base64: string): Float32Array {
  const bytes = Buffer.from(base64, 'base64');
  const samples = new Float32Array(Math.floor(bytes.length / 2));
  for (let index = 0; index < samples.length; index += 1) {
    samples[index] = bytes.readInt16LE(index * 2) / 32768;
  }
  return samples;
}

function concatSamples(chunks: Float32Array[]): Float32Array {
  let total = 0;
  for (const chunk of chunks) total += chunk.length;
  const merged = new Float32Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.length;
  }
  return merged;
}

function transcribe(state: SttState, segments: Float32Array[]): string {
  const texts: string[] = [];
  for (const samples of segments) {
    if (samples.length === 0) continue;
    const stream = state.recognizer.createStream();
    stream.acceptWaveform({ samples, sampleRate: SAMPLE_RATE });
    state.recognizer.decode(stream);
    const text = state.recognizer.getResult(stream).text;
    if (typeof text === 'string' && text.trim()) texts.push(text.trim());
  }
  return texts.join(' ').trim();
}

async function initStt(request: Extract<VoiceWorkerRequest, { type: 'init_stt' }>): Promise<void> {
  const vadModel = await existingFile(request.vadModelPath);
  const sttModel = await modelFile(request.sttModelDir, 'model.int8.onnx', 'model.onnx');
  const tokens = await modelFile(request.sttModelDir, 'tokens.txt');
  if (!vadModel || !sttModel || !tokens) {
    throw new WorkerFailure('model_missing', '本地语音模型文件不完整，请在设置中重新下载语音模型。');
  }
  const sherpa = loadRuntime();
  // 只换识别引擎：已缓存的 Kokoro TTS 继续复用，避免每次开麦都重加载上百 MB。
  releaseStt();
  stt = {
    vad: new sherpa.Vad({
      sileroVad: {
        model: vadModel,
        threshold: 0.5,
        minSilenceDuration: 0.25,
        minSpeechDuration: 0.25,
        windowSize: 512,
        maxSpeechDuration: 20,
      },
      sampleRate: SAMPLE_RATE,
      numThreads: 1,
      provider: 'cpu',
      debug: 0,
    }, 60),
    recognizer: new sherpa.OfflineRecognizer({
      featConfig: { sampleRate: SAMPLE_RATE, featureDim: 80 },
      modelConfig: {
        senseVoice: {
          model: sttModel,
          language: request.languageHint,
          useInverseTextNormalization: 1,
        },
        tokens,
        numThreads: 2,
        provider: 'cpu',
        debug: 0,
      },
    }),
    segments: [],
    pending: [],
    pendingSamples: 0,
  };
}

function pushPcm(request: Extract<VoiceWorkerRequest, { type: 'push_pcm' }>): 'silence' | 'speech' | 'speech_end' {
  const state = requireStt();
  const samples = decodePcm16(request.pcm16Base64);
  state.vad.acceptWaveform(samples);
  appendPending(state, samples);
  const popped = popSegments(state);
  if (popped > 0) return 'speech_end';
  return state.vad.isDetected() ? 'speech' : 'silence';
}

function finishStt(): string {
  const state = requireStt();
  try {
    state.vad.flush();
    popSegments(state);
    const segments = state.segments.length > 0
      ? [...state.segments]
      : state.pendingSamples > 0 ? [concatSamples(state.pending)] : [];
    return transcribe(state, segments);
  } finally {
    clearAudio();
  }
}

async function synthesizeTts(
  request: Extract<VoiceWorkerRequest, { type: 'synthesize_tts' }>,
): Promise<{ sampleRate: number; pcm16Base64: string }> {
  const directory = request.ttsModelDir;
  const model = await modelFile(directory, 'model.onnx', 'model.int8.onnx');
  const voices = await modelFile(directory, 'voices.bin');
  const tokens = await modelFile(directory, 'tokens.txt');
  if (!model || !voices || !tokens) {
    throw new WorkerFailure('model_missing', '本地语音合成模型文件不完整，请在设置中重新下载语音模型。');
  }
  const sherpa = loadRuntime();
  if (!tts || ttsDir !== directory) {
    tts = null;
    ttsDir = null;
    const lexicon = await findLexicon(directory);
    const dataDir = await existingDirectory(join(directory, 'espeak-ng-data'));
    const ruleFsts = await findRuleFsts(directory);
    tts = new sherpa.OfflineTts({
      model: {
        kokoro: {
          model,
          voices,
          tokens,
          ...(lexicon ? { lexicon } : {}),
          ...(dataDir ? { dataDir } : {}),
        },
        numThreads: 2,
        debug: 0,
        provider: 'cpu',
      },
      ...(ruleFsts ? { ruleFsts } : {}),
      maxNumSentences: 1,
    });
    ttsDir = directory;
  }
  const speed = Math.min(1.4, Math.max(0.8, request.speed));
  // Kokoro v1.1-zh ships 4 bilingual voices; sid 3 (zf_001) is the Chinese voice.
  const sid = /[\u4e00-\u9fff]/.test(request.text) && (tts.numSpeakers ?? 0) > 3 ? 3 : 0;
  // Electron V8 沙箱禁止 N-API 外部 ArrayBuffer，必须禁用 enableExternalBuffer。
  const audio = tts.generate({ text: request.text, sid, speed, enableExternalBuffer: false });
  return { sampleRate: audio.sampleRate, pcm16Base64: toPcm16Base64(audio.samples) };
}

async function findRuleFsts(directory: string): Promise<string | null> {
  try {
    const names = (await readdir(directory))
      .filter(name => name.endsWith('.fst'))
      .sort();
    if (names.length === 0) return null;
    return names.map(name => join(directory, name)).join(',');
  } catch {
    return null;
  }
}

async function findLexicon(directory: string): Promise<string | null> {
  try {
    const names = (await readdir(directory))
      .filter(name => name.startsWith('lexicon') && name.endsWith('.txt'))
      .sort();
    if (names.length === 0) return null;
    return names.map(name => join(directory, name)).join(',');
  } catch {
    return null;
  }
}

function toPcm16Base64(samples: Float32Array): string {
  const pcm = Buffer.alloc(samples.length * 2);
  for (let index = 0; index < samples.length; index += 1) {
    const sample = Math.max(-1, Math.min(1, samples[index] ?? 0));
    pcm.writeInt16LE(Math.round(sample * 32767), index * 2);
  }
  return pcm.toString('base64');
}

function readId(raw: unknown): string {
  if (raw && typeof raw === 'object' && 'id' in raw) {
    const id = (raw as { id?: unknown }).id;
    if (typeof id === 'string' && id) return id;
  }
  return 'invalid';
}

async function run(request: VoiceWorkerRequest): Promise<void> {
  switch (request.type) {
    case 'init_stt':
      await initStt(request);
      post(okResponse(request.id));
      return;
    case 'push_pcm':
      post(okResponse(request.id, { vadState: pushPcm(request) }));
      return;
    case 'finish_stt':
      post(okResponse(request.id, { text: finishStt() }));
      return;
    case 'cancel_stt':
      if (stt) clearAudio();
      post(okResponse(request.id));
      return;
    case 'synthesize_tts': {
      const audio = await synthesizeTts(request);
      post(okResponse(request.id, { ...audio }));
      return;
    }
    case 'release_models':
      releaseModels();
      post(okResponse(request.id));
      return;
    case 'shutdown':
      releaseModels();
      post(okResponse(request.id));
      setTimeout(() => process.exit(0), 20);
      return;
  }
}

async function handle(raw: unknown): Promise<void> {
  const parsed = voiceWorkerRequestSchema.safeParse(raw);
  if (!parsed.success) {
    post(failureResponse(readId(raw), 'invalid_request', '语音推理请求格式无效。'));
    return;
  }
  const request = parsed.data;
  try {
    await run(request);
  } catch (error) {
    const failure = error instanceof WorkerFailure
      ? error
      : new WorkerFailure('inference_failed', '本地语音推理失败，请稍后再试。');
    logger?.warn('worker.request_failed', {
      kind: request.type,
      code: failure.code,
      errorName: error instanceof Error ? error.name : typeof error,
    });
    post(failureResponse(request.id, failure.code, failure.message));
  }
}

if (port) port.on('message', event => { void handle(event.data); });
else process.on('message', raw => { void handle(raw); });
