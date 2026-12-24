import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import type { HostChildProcess } from '../src/electron/host-app.ts';
import {
  voiceWorkerRequestSchema,
  voiceWorkerResponseSchema,
} from '../src/voice/voice-worker-contract.ts';
import { VoiceWorkerClient } from '../src/voice/voice-worker-client.ts';

const dist = fileURLToPath(new URL('../dist/electron/', import.meta.url));

type Frame = Record<string, unknown>;
type WorkerControl = {
  emitMessage(message: unknown): void;
  exit(): void;
  readonly killed: boolean;
  readonly sent: Frame[];
};

type FakeWorker = WorkerControl & { child: HostChildProcess };

function createFakeWorker(options: {
  reply?: (message: Frame) => Frame | null;
  onPost?: (message: Frame, control: WorkerControl) => void;
} = {}): FakeWorker {
  const sent: Frame[] = [];
  const messageListeners: Array<(message: unknown) => void> = [];
  const exitListeners: Array<() => void> = [];
  let killed = false;
  const control: WorkerControl = {
    emitMessage(message) { for (const listener of [...messageListeners]) listener(message); },
    exit() { for (const listener of [...exitListeners]) listener(); },
    get killed() { return killed; },
    get sent() { return sent; },
  };
  const child: HostChildProcess = {
    postMessage(message) {
      const frame = message as Frame;
      sent.push(frame);
      if (options.onPost) {
        options.onPost(frame, control);
        return;
      }
      const response = options.reply
        ? options.reply(frame)
        : { id: frame['id'], ok: true, data: {} };
      if (response) queueMicrotask(() => control.emitMessage(response));
    },
    on(event: 'message', listener: (message: unknown) => void) {
      if (event === 'message') messageListeners.push(listener);
    },
    once(event: 'spawn' | 'exit', listener: (value: never) => void) {
      if (event === 'exit') exitListeners.push(() => listener(undefined as never));
    },
    pid: 4242,
    stdout: { resume() {} },
    stderr: { resume() {} },
    kill() { killed = true; },
  };
  return {
    child,
    emitMessage: control.emitMessage,
    exit: control.exit,
    get killed() { return control.killed; },
    get sent() { return control.sent; },
  };
}

function createClient(options: {
  idleTimeoutMs?: number;
  requestTimeoutMs?: number;
  reply?: (message: Frame) => Frame | null;
  onPost?: (message: Frame, control: WorkerControl, forkCount: number) => void;
}) {
  const workers: FakeWorker[] = [];
  const client = new VoiceWorkerClient({
    forkWorker: () => {
      const forkCount = workers.length + 1;
      const worker = createFakeWorker({
        ...(options.reply ? { reply: options.reply } : {}),
        ...(options.onPost
          ? { onPost: (message, control) => options.onPost?.(message, control, forkCount) }
          : {}),
      });
      workers.push(worker);
      return worker.child;
    },
    ...(options.idleTimeoutMs === undefined ? {} : { idleTimeoutMs: options.idleTimeoutMs }),
    ...(options.requestTimeoutMs === undefined ? {} : { requestTimeoutMs: options.requestTimeoutMs }),
  });
  return { client, workers };
}

async function settle(rounds = 6): Promise<void> {
  for (let index = 0; index < rounds; index += 1) {
    await new Promise<void>(resolvePromise => setImmediate(resolvePromise));
  }
}

const initInput = { vadModelPath: '/models/vad.onnx', sttModelDir: '/models/stt', languageHint: 'auto' as const };

test('语音 Worker 协议严格拒绝额外字段与非法帧', () => {
  assert.equal(voiceWorkerRequestSchema.safeParse({ id: 'a', type: 'cancel_stt' }).success, true);
  assert.equal(voiceWorkerRequestSchema.safeParse({ id: 'a', type: 'cancel_stt', extra: true }).success, false);
  assert.equal(
    voiceWorkerRequestSchema.safeParse({ id: 'a', type: 'cancel_stt', id2: 'b' }).success,
    false,
  );
  assert.equal(
    voiceWorkerRequestSchema.safeParse({ id: 'a', type: 'push_pcm', pcm16Base64: 'AAA=', sampleRate: 8000 }).success,
    false,
  );
  assert.equal(
    voiceWorkerRequestSchema.safeParse({ id: 'a', type: 'push_pcm', pcm16Base64: 'not base64!', sampleRate: 16000 }).success,
    false,
  );
  assert.equal(
    voiceWorkerRequestSchema.safeParse({ id: 'a', type: 'synthesize_tts', ttsModelDir: '/tts', text: '你好', speed: Number.NaN }).success,
    false,
  );
  assert.equal(voiceWorkerResponseSchema.safeParse({ id: 'a', ok: true, data: {}, extra: 1 }).success, false);
  assert.equal(voiceWorkerResponseSchema.safeParse({ id: 'a', ok: false, code: 'boom', message: 'x' }).success, false);
  assert.equal(voiceWorkerResponseSchema.safeParse({ id: 'a', ok: true, data: {} }).success, true);
});

test('客户端空闲不拉起 Worker，首次推理才 fork，空闲超时后回收', async () => {
  const { client, workers } = createClient({ idleTimeoutMs: 40, requestTimeoutMs: 500 });
  assert.equal(client.getStatus(), 'idle');
  await client.cancelStt();
  await client.releaseModels();
  await client.shutdown();
  assert.equal(workers.length, 0);
  assert.equal(client.getStatus(), 'idle');

  await client.initStt(initInput);
  assert.equal(workers.length, 1);
  assert.equal(client.getStatus(), 'ready');
  assert.ok(workers[0]?.sent.some(frame => frame['type'] === 'init_stt'));

  await new Promise<void>(resolvePromise => setTimeout(resolvePromise, 120));
  assert.ok(workers[0]?.sent.some(frame => frame['type'] === 'shutdown'), '空闲后应发送 shutdown');
  assert.equal(client.getStatus(), 'idle');
  assert.equal(workers[0]?.killed, true);
});

test('请求超时后拒绝并回收挂起的 Worker', async () => {
  const { client, workers } = createClient({ requestTimeoutMs: 40, reply: () => null });
  await assert.rejects(client.initStt(initInput), /超时|重启/);
  assert.equal(workers.length, 1);
  assert.equal(workers[0]?.killed, true);
  assert.equal(client.getStatus(), 'degraded');
});

test('Worker 崩溃时拒绝进行中的请求，并在下次请求时重建', async () => {
  const { client, workers } = createClient({
    requestTimeoutMs: 500,
    onPost: (message, control, forkCount) => {
      if (forkCount === 1 && message['type'] === 'init_stt') return;
      control.emitMessage({ id: message['id'], ok: true, data: {} });
    },
  });
  const pending = client.initStt(initInput);
  await settle();
  workers[0]?.exit();
  await assert.rejects(pending, /意外退出/);
  assert.equal(client.getStatus(), 'degraded');

  await client.initStt(initInput);
  assert.equal(workers.length, 2);
  assert.equal(client.getStatus(), 'ready');
});

test('Worker 返回非法响应时会话被拒绝并回收', async () => {
  const { client, workers } = createClient({
    reply: message => ({ id: message['id'], ok: true, data: {}, extra: true }),
  });
  await assert.rejects(client.initStt(initInput), /无效响应/);
  assert.equal(workers[0]?.killed, true);
  assert.equal(client.getStatus(), 'degraded');
});

test('runtime_unavailable 后客户端进入 unsupported 且不再拉起 Worker', async () => {
  const { client, workers } = createClient({
    reply: message => ({
      id: message['id'],
      ok: false,
      code: 'runtime_unavailable',
      message: '当前环境不支持本地语音推理。',
    }),
  });
  await assert.rejects(client.initStt(initInput), /不支持|不可用/);
  assert.equal(client.getStatus(), 'unsupported');
  await assert.rejects(client.initStt(initInput), /不可用/);
  assert.equal(workers.length, 1);
});

test('构建产物包含独立的 voice-worker 入口', async () => {
  await access(join(dist, 'voice-worker.mjs'));
});

test('主进程构建产物及其共享 chunk 不包含 sherpa-onnx-node 运行时依赖', async () => {
  const queue = [resolve(dist, 'main.mjs')];
  const visited = new Set<string>();
  const relImportRe = /(?:from\s+|import\s*\(\s*|require\s*\(\s*|import\s+)['"](\.\.?\/[^'"]+)['"]/g;
  const inferenceImportRe = /(?:from\s+|import\s*\(\s*|require\s*\(\s*|import\s+)['"](?:sherpa-onnx-node|sherpa-onnx-[^'"]+)['"]/;

  while (queue.length > 0) {
    const file = queue.shift();
    if (!file || visited.has(file)) continue;
    visited.add(file);
    const code = await readFile(file, 'utf8');
    assert.equal(inferenceImportRe.test(code), false, `${file} 不得包含 sherpa-onnx 运行时依赖`);
    for (const match of code.matchAll(relImportRe)) {
      queue.push(resolve(dirname(file), match[1] as string));
    }
  }
  assert.ok(visited.size >= 2, `期望检查 main.mjs 及至少一个共享 chunk，实际仅检查 ${visited.size} 个文件`);
});

test('S06-13：旧 Worker 的迟到消息不污染状态，关闭期间的新请求必须等待收尾', async () => {
  let releaseShutdown: (() => void) | undefined;
  const { client, workers } = createClient({
    requestTimeoutMs: 400,
    reply: message => ({ id: message['id'], ok: true, data: {} }),
    onPost: (message, control) => {
      if (message['type'] === 'shutdown') {
        releaseShutdown = () => control.emitMessage({ id: message['id'], ok: true, data: {} });
        return;
      }
      queueMicrotask(() => control.emitMessage({ id: message['id'], ok: true, data: {} }));
    },
  });
  await client.initStt(initInput);
  const stale = workers[0]!;
  const closing = client.shutdown();
  const pending = client.initStt(initInput);
  await settle();
  assert.equal(workers.length, 1, '收尾期间不得同时 fork 新 Worker');
  releaseShutdown?.();
  await closing;
  await pending;
  assert.equal(stale.killed, true);
  assert.equal(workers.length, 2, '收尾完成后新请求必须重启 Worker 而不是报错');

  await client.initStt(initInput);
  assert.equal(workers.length, 2);
  assert.equal(client.getStatus(), 'ready');
  stale.emitMessage({ id: 'voice-1', ok: false, code: 'boom', message: 'stale' });
  assert.equal(client.getStatus(), 'ready', '旧 Worker 的迟到错误不得改写当前状态');
});

test('S06-12：重复初始化识别引擎不会驱逐已缓存的 Kokoro TTS', { timeout: 30000 }, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'goallead-voice-reuse-'));
  const fakeModule = join(directory, 'sherpa-fake.cjs');
  const hook = join(directory, 'redirect.cjs');
  const capture = join(directory, 'capture.jsonl');
  await writeFile(hook, `
const Module = require('node:module');
const original = Module._resolveFilename;
Module._resolveFilename = function (request, ...rest) {
  if (request === 'sherpa-onnx-node') return ${JSON.stringify(fakeModule)};
  return original.call(this, request, ...rest);
};
`);
  await writeFile(fakeModule, `
const fs = require('node:fs');
const capture = process.env.VOICE_CAPTURE;
const record = value => fs.appendFileSync(capture, JSON.stringify(value) + '\\n');
class Vad {
  constructor() { record({ event: 'vad_init' }); }
  acceptWaveform() {}
  isEmpty() { return true; }
  isDetected() { return false; }
  front() { return undefined; }
  pop() {}
  flush() {}
  clear() {}
  reset() {}
}
class OfflineRecognizer {
  constructor() { record({ event: 'stt_init' }); }
  createStream() { return { acceptWaveform() {} }; }
  decode() {}
  getResult() { return { text: '' }; }
}
class OfflineTts {
  constructor() { record({ event: 'tts_init' }); this.numSpeakers = 4; }
  generate() { return { samples: new Float32Array(0), sampleRate: 24000 }; }
}
module.exports = { Vad, OfflineRecognizer, OfflineTts };
`);
  const stt = join(directory, 'stt');
  const tts = join(directory, 'tts');
  await mkdir(stt, { recursive: true });
  await mkdir(tts, { recursive: true });
  for (const name of ['model.int8.onnx', 'tokens.txt']) await writeFile(join(stt, name), name);
  for (const name of ['model.onnx', 'voices.bin', 'tokens.txt']) await writeFile(join(tts, name), name);
  const vadModel = join(directory, 'silero_vad.onnx');
  await writeFile(vadModel, 'vad');

  await writeFile(capture, '');
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    NODE_OPTIONS: `--require ${hook}`,
    VOICE_CAPTURE: capture,
  };
  delete env.ELECTRON_RUN_AS_NODE;
  const child = fork(join(dist, 'voice-worker.mjs'), [], { env, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
  let stderr = '';
  child.stderr?.setEncoding('utf8').on('data', chunk => { stderr += String(chunk); });
  const messages: Frame[] = [];
  child.on('message', message => { messages.push(message as Frame); });
  let seq = 0;
  const request = async (frame: Frame): Promise<Frame> => {
    const id = `reuse-${(seq += 1)}`;
    child.send({ ...frame, id });
    const started = Date.now();
    while (Date.now() - started < 20000) {
      const found = messages.find(message => message['id'] === id);
      if (found) return found;
      await new Promise<void>(resolvePromise => setTimeout(resolvePromise, 20));
    }
    throw new Error(`voice-worker 未响应 ${id}\n${stderr}`);
  };
  try {
    const first = await request({ type: 'init_stt', vadModelPath: vadModel, sttModelDir: stt, languageHint: 'auto' });
    assert.equal(first['ok'], true, stderr);
    assert.equal((await request({ type: 'synthesize_tts', ttsModelDir: tts, text: '你好', speed: 1 }))['ok'], true, stderr);
    assert.equal((await request({ type: 'init_stt', vadModelPath: vadModel, sttModelDir: stt, languageHint: 'auto' }))['ok'], true, stderr);
    assert.equal((await request({ type: 'synthesize_tts', ttsModelDir: tts, text: '再见', speed: 1 }))['ok'], true, stderr);
    const records = (await readFile(capture, 'utf8')).split('\n').filter(Boolean).map(line => JSON.parse(line) as Frame);
    assert.equal(records.filter(entry => entry['event'] === 'tts_init').length, 1, 'TTS 必须复用，不得被 initStt 驱逐');
    assert.equal(records.filter(entry => entry['event'] === 'stt_init').length, 2);
  } finally {
    if (child.exitCode === null && child.signalCode === null) {
      const exited = new Promise<void>(resolvePromise => { child.once('exit', () => resolvePromise()); });
      child.kill('SIGKILL');
      await exited;
    }
    await rm(directory, { recursive: true, force: true });
  }
});

test('真实 voice-worker 进程按协议返回结构化错误并在 shutdown 后退出 0', { timeout: 30000 }, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'goallead-voice-worker-'));
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const child = fork(join(dist, 'voice-worker.mjs'), [], { env, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
  let stdout = '';
  let stderr = '';
  child.stdout?.setEncoding('utf8').on('data', chunk => { stdout += String(chunk); });
  child.stderr?.setEncoding('utf8').on('data', chunk => { stderr += String(chunk); });
  const messages: Frame[] = [];
  child.on('message', message => { messages.push(message as Frame); });
  const waitFor = async (id: string): Promise<Frame> => {
    const started = Date.now();
    while (Date.now() - started < 20000) {
      const found = messages.find(message => message['id'] === id);
      if (found) return found;
      await new Promise<void>(resolvePromise => setTimeout(resolvePromise, 20));
    }
    throw new Error(`voice-worker 未响应 ${id}\n${stdout}\n${stderr}`);
  };
  try {
    child.send({ id: 'bad', type: 'unknown_message', extra: true });
    const invalid = await waitFor('bad');
    assert.equal(invalid['ok'], false);
    assert.equal(invalid['code'], 'invalid_request');

    child.send({ id: 'early', type: 'push_pcm', pcm16Base64: 'AAA=', sampleRate: 16000 });
    const early = await waitFor('early');
    assert.equal(early['code'], 'invalid_request');

    child.send({
      id: 'missing',
      type: 'init_stt',
      vadModelPath: join(directory, 'vad.onnx'),
      sttModelDir: join(directory, 'stt'),
      languageHint: 'auto',
    });
    const missing = await waitFor('missing');
    assert.equal(missing['ok'], false);
    assert.equal(missing['code'], 'model_missing');

    child.send({
      id: 'tts',
      type: 'synthesize_tts',
      ttsModelDir: join(directory, 'tts'),
      text: '你好',
      speed: 1,
    });
    const tts = await waitFor('tts');
    assert.equal(tts['code'], 'model_missing');

    child.send({ id: 'bye', type: 'shutdown' });
    const bye = await waitFor('bye');
    assert.equal(bye['ok'], true);
    const exitCode = await new Promise<number | null>(resolvePromise => {
      child.once('exit', code => resolvePromise(code));
    });
    assert.equal(exitCode, 0, `voice-worker 退出码异常\n${stdout}\n${stderr}`);
  } finally {
    if (child.exitCode === null && child.signalCode === null) {
      const exited = new Promise<void>(resolvePromise => { child.once('exit', () => resolvePromise()); });
      child.kill('SIGKILL');
      await exited;
    }
    await rm(directory, { recursive: true, force: true });
  }
});

test('尾随静音保留已结束的语音段，取消丢弃未结束的语音段', { timeout: 30000 }, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'goallead-voice-segment-'));
  const fakeModule = join(directory, 'sherpa-fake.cjs');
  const hook = join(directory, 'redirect.cjs');
  await writeFile(hook, `
const Module = require('node:module');
const original = Module._resolveFilename;
Module._resolveFilename = function (request, ...rest) {
  if (request === 'sherpa-onnx-node') return ${JSON.stringify(fakeModule)};
  return original.call(this, request, ...rest);
};
`);
  await writeFile(fakeModule, `
class Vad {
  constructor() { this.queue = []; this.detected = false; }
  acceptWaveform(samples) {
    if (samples.length > 0 && samples[0] > 0.4) this.queue.push(Float32Array.from(samples));
    else if (samples[0] > 0.2) this.partial = Float32Array.from(samples);
    this.detected = false;
  }
  isEmpty() { return this.queue.length === 0; }
  isDetected() { return this.detected; }
  front(enableExternalBuffer = true) {
    if (enableExternalBuffer !== false) throw new Error('External buffers are not allowed');
    return this.queue.length > 0 ? { samples: this.queue[0] } : undefined;
  }
  pop() { this.queue.shift(); }
  flush() {
    if (this.partial) this.queue.push(this.partial);
    this.partial = undefined;
  }
  reset() { this.partial = undefined; }
  clear() { this.queue.length = 0; }
}
class Stream {
  constructor() { this.samples = new Float32Array(0); }
  acceptWaveform(input) { this.samples = input.samples; }
}
class OfflineRecognizer {
  createStream() { return new Stream(); }
  decode() {}
  getResult(stream) {
    return { text: Array.from(stream.samples).some(sample => sample > 0.1) ? '第一段语音' : '' };
  }
}
class OfflineTts {
  generate() { return { samples: new Float32Array(0), sampleRate: 24000 }; }
}
module.exports = { Vad, OfflineRecognizer, OfflineTts };
`);
  const vad = join(directory, 'vad.onnx');
  await writeFile(vad, 'vad');
  const stt = join(directory, 'stt');
  await mkdir(stt, { recursive: true });
  await writeFile(join(stt, 'model.int8.onnx'), 'model');
  await writeFile(join(stt, 'tokens.txt'), 'tokens');

  const env: NodeJS.ProcessEnv = { ...process.env, NODE_OPTIONS: `--require ${hook}` };
  delete env.ELECTRON_RUN_AS_NODE;
  const child = fork(join(dist, 'voice-worker.mjs'), [], { env, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
  let stderr = '';
  child.stderr?.setEncoding('utf8').on('data', chunk => { stderr += String(chunk); });
  const messages: Frame[] = [];
  child.on('message', message => { messages.push(message as Frame); });
  let counter = 0;
  const request = async (frame: Frame): Promise<Frame> => {
    const id = `seg-${++counter}`;
    child.send({ ...frame, id });
    const started = Date.now();
    while (Date.now() - started < 20000) {
      const found = messages.find(message => message['id'] === id);
      if (found) return found;
      await new Promise<void>(resolvePromise => setTimeout(resolvePromise, 20));
    }
    throw new Error(`voice-worker 未响应 ${id}\n${stderr}`);
  };
  const pcm = (value: number): string => {
    const bytes = Buffer.alloc(320);
    bytes.writeInt16LE(value, 0);
    return bytes.toString('base64');
  };
  try {
    const init = await request({ type: 'init_stt', vadModelPath: vad, sttModelDir: stt, languageHint: 'auto' });
    assert.equal(init['ok'], true, stderr);

    const speech = await request({ type: 'push_pcm', pcm16Base64: pcm(20_000), sampleRate: 16_000 });
    assert.deepEqual(speech['data'], { vadState: 'speech_end' });

    const silence = await request({ type: 'push_pcm', pcm16Base64: pcm(0), sampleRate: 16_000 });
    assert.deepEqual(silence['data'], { vadState: 'silence' });

    const finish = await request({ type: 'finish_stt' });
    assert.equal(finish['ok'], true);
    assert.deepEqual(finish['data'], { text: '第一段语音' });

    assert.equal((await request({ type: 'push_pcm', pcm16Base64: pcm(10_000), sampleRate: 16_000 }))['ok'], true);
    assert.equal((await request({ type: 'cancel_stt' }))['ok'], true);
    assert.deepEqual((await request({ type: 'finish_stt' }))['data'], { text: '' });
    assert.equal((await request({ type: 'push_pcm', pcm16Base64: pcm(10_000), sampleRate: 16_000 }))['ok'], true);
    assert.deepEqual((await request({ type: 'finish_stt' }))['data'], { text: '第一段语音' });
  } finally {
    if (child.exitCode === null && child.signalCode === null) {
      const exited = new Promise<void>(resolvePromise => { child.once('exit', () => resolvePromise()); });
      child.kill('SIGKILL');
      await exited;
    }
    await rm(directory, { recursive: true, force: true });
  }
});

test('Kokoro TTS 使用官方 OfflineTtsConfig 结构、FST 规则与中文音色', { timeout: 30000 }, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'goallead-voice-tts-'));
  const fakeModule = join(directory, 'sherpa-fake.cjs');
  const hook = join(directory, 'redirect.cjs');
  const capture = join(directory, 'capture.jsonl');
  await writeFile(hook, `
const Module = require('node:module');
const original = Module._resolveFilename;
Module._resolveFilename = function (request, ...rest) {
  if (request === 'sherpa-onnx-node') return ${JSON.stringify(fakeModule)};
  return original.call(this, request, ...rest);
};
`);
  await writeFile(fakeModule, `
const fs = require('node:fs');
const capture = process.env.VOICE_CAPTURE;
const record = value => fs.appendFileSync(capture, JSON.stringify(value) + '\\n');
class Vad {
  constructor() {}
  acceptWaveform() {}
  isEmpty() { return true; }
  isDetected() { return false; }
  front() { return undefined; }
  pop() {}
  flush() {}
  clear() {}
  reset() {}
}
class OfflineRecognizer {
  createStream() { return { acceptWaveform() {} }; }
  decode() {}
  getResult() { return { text: '' }; }
}
class OfflineTts {
  constructor(config) {
    this.numSpeakers = Number(process.env.FAKE_NUM_SPEAKERS || 4);
    record({ event: 'config', config });
  }
  generate(input) {
    if (input.enableExternalBuffer !== false) throw new Error('External buffers are not allowed');
    record({ event: 'generate', input });
    return { samples: new Float32Array(0), sampleRate: 24000 };
  }
}
module.exports = { Vad, OfflineRecognizer, OfflineTts };
`);
  const tts = join(directory, 'tts');
  await mkdir(tts, { recursive: true });
  for (const name of ['model.onnx', 'voices.bin', 'tokens.txt', 'number-zh.fst', 'date-zh.fst', 'notes.txt']) {
    await writeFile(join(tts, name), name);
  }

  const run = async (text: string, speakers: number): Promise<Frame[]> => {
    await writeFile(capture, '');
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      NODE_OPTIONS: `--require ${hook}`,
      VOICE_CAPTURE: capture,
      FAKE_NUM_SPEAKERS: String(speakers),
    };
    delete env.ELECTRON_RUN_AS_NODE;
    const child = fork(join(dist, 'voice-worker.mjs'), [], { env, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
    let stderr = '';
    child.stderr?.setEncoding('utf8').on('data', chunk => { stderr += String(chunk); });
    const messages: Frame[] = [];
    child.on('message', message => { messages.push(message as Frame); });
    const request = async (frame: Frame): Promise<Frame> => {
      const id = `tts-${Date.now()}`;
      child.send({ ...frame, id });
      const started = Date.now();
      while (Date.now() - started < 20000) {
        const found = messages.find(message => message['id'] === id);
        if (found) return found;
        await new Promise<void>(resolvePromise => setTimeout(resolvePromise, 20));
      }
      throw new Error(`voice-worker 未响应 ${id}\n${stderr}`);
    };
    try {
      const result = await request({ type: 'synthesize_tts', ttsModelDir: tts, text, speed: 1 });
      assert.equal(result['ok'], true, stderr);
      return (await readFile(capture, 'utf8'))
        .split('\n')
        .filter(Boolean)
        .map(line => JSON.parse(line) as Frame);
    } finally {
      if (child.exitCode === null && child.signalCode === null) {
        const exited = new Promise<void>(resolvePromise => { child.once('exit', () => resolvePromise()); });
        child.kill('SIGKILL');
        await exited;
      }
    }
  };

  try {
    const chinese = await run('你好，欢迎使用。', 4);
    const config = chinese.find(entry => entry['event'] === 'config')?.['config'] as Frame;
    const model = config['model'] as Frame;
    assert.equal(model['numThreads'], 2);
    assert.equal(model['provider'], 'cpu');
    assert.equal(model['debug'], 0);
    assert.equal(config['numThreads'], undefined, 'numThreads 不得放在 OfflineTtsConfig 顶层');
    assert.equal(config['maxNumSentences'], 1);
    assert.equal(
      config['ruleFsts'],
      [join(tts, 'date-zh.fst'), join(tts, 'number-zh.fst')].join(','),
      'ruleFsts 应为排序后的 *.fst 完整路径',
    );
    const chineseSid = chinese.find(entry => entry['event'] === 'generate')?.['input'] as Frame;
    assert.equal(chineseSid['sid'], 3, '中文文本在 4 音色模型上应使用 zf_001');
    assert.equal(chineseSid['enableExternalBuffer'], false);

    const english = await run('hello world', 4);
    const englishSid = english.find(entry => entry['event'] === 'generate')?.['input'] as Frame;
    assert.equal(englishSid['sid'], 0);
    assert.equal(englishSid['enableExternalBuffer'], false);

    const small = await run('你好', 3);
    const smallSid = small.find(entry => entry['event'] === 'generate')?.['input'] as Frame;
    assert.equal(smallSid['sid'], 0, '音色数不足时回退到 sid 0');
    assert.equal(smallSid['enableExternalBuffer'], false);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('voice-worker 失败时将脱敏诊断写入 WICK_LOG_FILE 而不泄漏语音正文', { timeout: 30000 }, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'goallead-voice-log-'));
  const fakeModule = join(directory, 'sherpa-fake.cjs');
  const hook = join(directory, 'redirect.cjs');
  const logFile = join(directory, 'voice-worker.log');
  await writeFile(hook, `
const Module = require('node:module');
const original = Module._resolveFilename;
Module._resolveFilename = function (request, ...rest) {
  if (request === 'sherpa-onnx-node') return ${JSON.stringify(fakeModule)};
  return original.call(this, request, ...rest);
};
`);
  await writeFile(fakeModule, `
class Vad {
  acceptWaveform() { throw new Error('secret audio frame failed'); }
  isEmpty() { return true; }
  isDetected() { return false; }
  front() { return undefined; }
  pop() {}
  flush() {}
  clear() {}
  reset() {}
}
class OfflineRecognizer {}
class OfflineTts {
  generate() { throw new Error('secret tts text failed'); }
}
module.exports = { Vad, OfflineRecognizer, OfflineTts };
`);
  const vad = join(directory, 'vad.onnx');
  await writeFile(vad, 'vad');
  const stt = join(directory, 'stt');
  await mkdir(stt, { recursive: true });
  await writeFile(join(stt, 'model.int8.onnx'), 'model');
  await writeFile(join(stt, 'tokens.txt'), 'tokens');

  const env: NodeJS.ProcessEnv = {
    ...process.env,
    NODE_OPTIONS: `--require ${hook}`,
    WICK_LOG_FILE: logFile,
  };
  delete env.ELECTRON_RUN_AS_NODE;
  const child = fork(join(dist, 'voice-worker.mjs'), [], { env, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
  const messages: Frame[] = [];
  child.on('message', message => { messages.push(message as Frame); });
  let seq = 0;
  const request = async (frame: Frame): Promise<Frame> => {
    const id = `log-${++seq}`;
    child.send({ ...frame, id });
    const started = Date.now();
    while (Date.now() - started < 20000) {
      const found = messages.find(message => message['id'] === id);
      if (found) return found;
      await new Promise<void>(resolvePromise => setTimeout(resolvePromise, 20));
    }
    throw new Error(`voice-worker 未响应 ${id}`);
  };
  try {
    assert.equal((await request({ type: 'init_stt', vadModelPath: vad, sttModelDir: stt, languageHint: 'auto' }))['ok'], true);
    const failed = await request({ type: 'push_pcm', pcm16Base64: Buffer.alloc(320).toString('base64'), sampleRate: 16_000 });
    assert.equal(failed['ok'], false);
    assert.equal(failed['code'], 'inference_failed');
    await request({ type: 'shutdown' });

    const lines = (await readFile(logFile, 'utf8')).trim().split('\n').map(line => JSON.parse(line) as Frame);
    const warn = lines.find(entry => entry['event'] === 'worker.request_failed');
    assert.ok(warn, '失败请求必须写入 voice-worker.log');
    assert.equal(warn['service'], 'voice-worker');
    assert.equal(warn['level'], 40);
    assert.equal(warn['kind'], 'push_pcm');
    assert.equal(warn['code'], 'inference_failed');
    assert.equal(warn['errorName'], 'Error');
    const raw = await readFile(logFile, 'utf8');
    assert.equal(raw.includes('secret audio frame failed'), false);
  } finally {
    if (child.exitCode === null && child.signalCode === null) {
      const exited = new Promise<void>(resolvePromise => { child.once('exit', () => resolvePromise()); });
      child.kill('SIGKILL');
      await exited;
    }
    await rm(directory, { recursive: true, force: true });
  }
});
