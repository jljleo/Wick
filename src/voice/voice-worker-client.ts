import type { HostChildProcess } from '../electron/host-app.ts';
import type { VoiceInferencePort, VoiceLanguageHint } from './voice-contract.ts';
import {
  voiceWorkerRequestSchema,
  voiceWorkerResponseSchema,
  type VoiceWorkerRequestPayload,
} from './voice-worker-contract.ts';

const DEFAULT_IDLE_TIMEOUT_MS = 5 * 60 * 1000;
const DEFAULT_REQUEST_TIMEOUT_MS = 30_000;

export type VoiceWorkerStatus = 'idle' | 'ready' | 'degraded' | 'unsupported';

export type VoiceWorkerClientOptions = {
  forkWorker: () => HostChildProcess;
  idleTimeoutMs?: number;
  requestTimeoutMs?: number;
};

type PendingRequest = {
  resolve: (data: Record<string, unknown>) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
};

/**
 * Host-side handle for the isolated `voice-worker` utility process.
 * Lazily forked on first inference, recycled after `idleTimeoutMs` without
 * traffic, and rebuilt on the next request after an unexpected exit.
 */
export class VoiceWorkerClient implements VoiceInferencePort {
  readonly #forkWorker: () => HostChildProcess;
  readonly #idleTimeoutMs: number;
  readonly #requestTimeoutMs: number;
  readonly #pending = new Map<string, PendingRequest>();
  #worker: HostChildProcess | null = null;
  #status: VoiceWorkerStatus = 'idle';
  #idleTimer: ReturnType<typeof setTimeout> | null = null;
  #requestSeq = 0;
  #shutdownPromise: Promise<void> | null = null;
  #closingWorker: HostChildProcess | null = null;

  constructor(input: VoiceWorkerClientOptions) {
    this.#forkWorker = input.forkWorker;
    this.#idleTimeoutMs = input.idleTimeoutMs ?? DEFAULT_IDLE_TIMEOUT_MS;
    this.#requestTimeoutMs = input.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
  }

  getStatus(): VoiceWorkerStatus {
    return this.#status;
  }

  async initStt(input: {
    vadModelPath: string;
    sttModelDir: string;
    languageHint: VoiceLanguageHint;
  }): Promise<void> {
    const worker = await this.#ensureWorker();
    await this.#send(worker, {
      type: 'init_stt',
      vadModelPath: input.vadModelPath,
      sttModelDir: input.sttModelDir,
      languageHint: input.languageHint,
    });
  }

  async pushPcm(pcm16: Uint8Array): Promise<{ vadState: 'silence' | 'speech' | 'speech_end' }> {
    const worker = this.#requireWorker();
    const data = await this.#send(worker, {
      type: 'push_pcm',
      pcm16Base64: Buffer.from(pcm16).toString('base64'),
      sampleRate: 16000,
    });
    const vadState = data['vadState'];
    if (vadState !== 'silence' && vadState !== 'speech' && vadState !== 'speech_end') {
      throw new Error('语音引擎返回了无效响应。');
    }
    return { vadState };
  }

  async finishStt(): Promise<{ text: string }> {
    const worker = this.#requireWorker();
    const data = await this.#send(worker, { type: 'finish_stt' });
    const text = data['text'];
    if (typeof text !== 'string') throw new Error('语音引擎返回了无效响应。');
    return { text };
  }

  async cancelStt(): Promise<void> {
    const worker = this.#worker;
    if (!worker) return;
    await this.#send(worker, { type: 'cancel_stt' });
  }

  async synthesizeTts(input: {
    ttsModelDir: string;
    text: string;
    speed: number;
  }): Promise<{ sampleRate: number; pcm16: Uint8Array }> {
    const worker = await this.#ensureWorker();
    const data = await this.#send(worker, {
      type: 'synthesize_tts',
      ttsModelDir: input.ttsModelDir,
      text: input.text,
      speed: input.speed,
    });
    const sampleRate = data['sampleRate'];
    const pcm16Base64 = data['pcm16Base64'];
    if (typeof sampleRate !== 'number' || !Number.isFinite(sampleRate) || typeof pcm16Base64 !== 'string') {
      throw new Error('语音引擎返回了无效响应。');
    }
    return { sampleRate, pcm16: new Uint8Array(Buffer.from(pcm16Base64, 'base64')) };
  }

  async releaseModels(): Promise<void> {
    const worker = this.#worker;
    if (!worker) return;
    await this.#send(worker, { type: 'release_models' });
  }

  async shutdown(): Promise<void> {
    this.#shutdownPromise ??= this.#shutdownWorker().finally(() => { this.#shutdownPromise = null; });
    await this.#shutdownPromise;
  }

  async #shutdownWorker(): Promise<void> {
    this.#clearIdle();
    const worker = this.#worker;
    // 立刻摘掉句柄：关闭期间的新请求必须等收尾完成后再 fork 新 worker。
    this.#worker = null;
    this.#status = 'idle';
    if (!worker) return;
    this.#closingWorker = worker;
    try {
      await this.#send(worker, { type: 'shutdown' });
    } catch {
      // The worker may exit before answering shutdown; releasing the handle is enough.
    } finally {
      try {
        worker.kill();
      } catch {
        // Already exited.
      }
      if (this.#closingWorker === worker) this.#closingWorker = null;
      this.#clearIdle();
    }
  }

  #requireWorker(): HostChildProcess {
    const worker = this.#worker;
    if (worker) return worker;
    throw new Error(this.#status === 'unsupported' ? '本地语音推理在当前环境不可用。' : '语音引擎尚未启动。');
  }

  async #ensureWorker(): Promise<HostChildProcess> {
    if (this.#status === 'unsupported') throw new Error('本地语音推理在当前环境不可用。');
    if (this.#worker) return this.#worker;
    // 关闭收尾期间到达的请求排队等待，收尾结束后重新 fork，而不是让调用方失败。
    if (this.#shutdownPromise) await this.#shutdownPromise;
    if (this.#worker) return this.#worker;
    const worker = this.#forkWorker();
    this.#worker = worker;
    this.#status = 'ready';
    worker.on('message', message => { this.#onMessage(worker, message); });
    worker.once('exit', () => { this.#onExit(worker); });
    worker.stdout?.resume();
    worker.stderr?.resume();
    this.#clearIdle();
    return worker;
  }

  #send(worker: HostChildProcess, payload: VoiceWorkerRequestPayload): Promise<Record<string, unknown>> {
    const id = `voice-${(this.#requestSeq += 1)}`;
    const message = voiceWorkerRequestSchema.parse({ ...payload, id });
    return new Promise<Record<string, unknown>>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#pending.delete(id);
        this.#recycle(worker, 'degraded', '语音引擎响应超时，已重启。');
        reject(new Error('语音引擎响应超时。'));
      }, this.#requestTimeoutMs);
      (timer as unknown as { unref?: () => void }).unref?.();
      this.#pending.set(id, { resolve, reject, timer });
      try {
        worker.postMessage(message);
      } catch (error) {
        clearTimeout(timer);
        this.#pending.delete(id);
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }

  #onMessage(worker: HostChildProcess, raw: unknown): void {
    // 已被替换/回收的旧 worker 迟到的消息必须丢弃，不能改写当前状态或解决别人的请求。
    if (this.#worker !== worker && this.#closingWorker !== worker) return;
    const parsed = voiceWorkerResponseSchema.safeParse(raw);
    if (!parsed.success) {
      this.#recycle(worker, 'degraded', '语音引擎返回了无效响应，已重启。');
      return;
    }
    const response = parsed.data;
    const pending = this.#pending.get(response.id);
    if (!pending) return;
    this.#pending.delete(response.id);
    clearTimeout(pending.timer);
    if (response.ok) {
      if (this.#worker === worker) this.#status = 'ready';
      pending.resolve(response.data);
      this.#touch();
      return;
    }
    if (response.code === 'runtime_unavailable' && this.#worker === worker) {
      this.#worker = null;
      this.#status = 'unsupported';
      this.#rejectPending(new Error('本地语音推理不可用。'));
      try {
        worker.kill();
      } catch {
        // Already exited.
      }
    } else {
      this.#touch();
    }
    pending.reject(new Error(response.message));
  }

  #onExit(worker: HostChildProcess): void {
    if (this.#worker !== worker) return;
    this.#worker = null;
    if (this.#status !== 'unsupported') this.#status = 'degraded';
    this.#clearIdle();
    this.#rejectPending(new Error('语音引擎意外退出，请重试。'));
  }

  #recycle(worker: HostChildProcess, status: 'degraded', message: string): void {
    if (this.#worker === worker) {
      this.#worker = null;
      this.#status = status;
    }
    this.#clearIdle();
    this.#rejectPending(new Error(message));
    try {
      worker.kill();
    } catch {
      // Already exited.
    }
  }

  #rejectPending(error: Error): void {
    const pending = [...this.#pending.values()];
    this.#pending.clear();
    for (const entry of pending) {
      clearTimeout(entry.timer);
      entry.reject(error);
    }
  }

  #touch(): void {
    this.#clearIdle();
    if (!this.#worker) return;
    const timer = setTimeout(() => {
      this.#idleTimer = null;
      if (this.#pending.size > 0 || !this.#worker) return;
      void this.shutdown();
    }, this.#idleTimeoutMs);
    (timer as unknown as { unref?: () => void }).unref?.();
    this.#idleTimer = timer;
  }

  #clearIdle(): void {
    if (!this.#idleTimer) return;
    clearTimeout(this.#idleTimer);
    this.#idleTimer = null;
  }
}
