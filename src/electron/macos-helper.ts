import { spawn as nodeSpawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import {
  HELPER_MAX_EVENT_LINE_BYTES,
  HELPER_MAX_RESPONSE_LINE_BYTES,
  HELPER_PROTOCOL_VERSION,
  helperDisplaysDataSchema,
  helperInboundMessageSchema,
  helperRequestSchema,
  helperSpeechPermissionsSchema,
  helperVoiceHotkeyResultSchema,
  helperVoiceKeySchema,
} from './macos-helper-contract.ts';
import type {
  HelperCapability,
  HelperDisplayMetrics,
  HelperDragState,
  HelperDragZone,
  HelperPermissionState,
  HelperPlaybackEndedReason,
  HelperUserTakeoverEvent,
  HelperRect,
  HelperRequest,
  HelperSpeechPermissions,
  HelperStatus,
  HelperSttErrorCode,
  HelperVoiceHotkeyAction,
  DictationEvent,
  HelperHotkeyInput,
} from './macos-helper-contract.ts';
import type { VoiceAudioPort } from '../voice/voice-contract.ts';

/** Plain-object failures must never reach main.log as "[object Object]". */
function describeFailure(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === 'string') return error;
  try {
    return JSON.stringify(error) ?? String(error);
  } catch {
    return String(error);
  }
}

export type MacosHelperAudioChunk = {
  pcmBase64: string;
  pcm16: Uint8Array;
  sampleRate: 16_000;
  rmsLevel: number;
};

export type MacosHelperVoiceOsActions = {
  requestMicrophonePermission: () => Promise<HelperPermissionState>;
  openPermissionSettings: (kind: 'microphone' | 'speechRecognition') => Promise<void>;
};

export type MacosHelperLogEvent = {
  level: 'info' | 'warn' | 'error';
  message: string;
  details?: Record<string, unknown>;
};

export type MacosHelperLogger = (event: MacosHelperLogEvent) => void;

export type MacosHelperSpawnOptions = {
  stdio: ['pipe', 'pipe', 'pipe'];
  windowsHide: boolean;
};

export interface MacosHelperChildProcess {
  stdin: NodeJS.WritableStream | null;
  stdout: NodeJS.ReadableStream | null;
  stderr: NodeJS.ReadableStream | null;
  on(event: 'exit', listener: (code: number | null, signal: NodeJS.Signals | null) => void): unknown;
  on(event: 'error', listener: (error: Error) => void): unknown;
  removeAllListeners?(event?: string): unknown;
  kill(signal?: NodeJS.Signals | number): boolean;
}

export type MacosHelperSpawn = (
  command: string,
  args: string[],
  options: MacosHelperSpawnOptions,
) => MacosHelperChildProcess;

export interface MacosHelperSupervisorOptions {
  binaryPath: string;
  platform?: NodeJS.Platform;
  exists?: (path: string) => boolean | Promise<boolean>;
  spawn?: MacosHelperSpawn;
  maxRestarts?: number;
  baseBackoffMs?: number;
  requestTimeoutMs?: number;
  shutdownTimeoutMs?: number;
  healthyResetMs?: number;
  onDisplaysChanged?: (displays: HelperDisplayMetrics[]) => void;
  onDragState?: (state: HelperDragState) => void;
  onStatusChanged?: (status: HelperStatus) => void;
  onVoiceHotkey?: (action: HelperVoiceHotkeyAction) => void;
  onAudioChunk?: (chunk: MacosHelperAudioChunk) => void;
  onAudioLevel?: (rmsLevel: number) => void;
  onNativeSttPartial?: (text: string) => void;
  onNativeSttFinal?: (text: string) => void;
  onNativeSttError?: (error: { code: HelperSttErrorCode; message: string }) => void;
  onPlaybackEnded?: (reason: HelperPlaybackEndedReason) => void;
  onUserTakeover?: (event: HelperUserTakeoverEvent['data']) => void;
  onOutsideClick?: (cursor: { x: number; y: number }) => void;
  onAccessibilityChanged?: (state: { accessibility: HelperPermissionState; tapActive: boolean }) => void;
  logger?: MacosHelperLogger;
}

type PendingRequest = {
  resolve: (data: unknown) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
};

const defaultSpawn: MacosHelperSpawn = (command, args, options) =>
  nodeSpawn(command, args, options) as unknown as MacosHelperChildProcess;

function defaultLogger(event: MacosHelperLogEvent): void {
  if (event.level === 'info') return;
  const method = event.level === 'error' ? console.error : console.warn;
  method(`[macos-helper] ${event.message}`, event.details ?? '');
}

export function resolveMacosHelperBinaryPath(input: {
  isPackaged: boolean;
  resourcesPath?: string;
  appPath: string;
}): string {
  const baseDir = input.isPackaged
    ? join(input.resourcesPath ?? input.appPath, 'native')
    : join(input.appPath, 'dist', 'native');
  return join(baseDir, 'wick-helper');
}

export class MacosHelperSupervisor {
  readonly #binaryPath: string;
  readonly #platform: NodeJS.Platform;
  readonly #exists: (path: string) => boolean | Promise<boolean>;
  readonly #spawn: MacosHelperSpawn;
  readonly #maxRestarts: number;
  readonly #baseBackoffMs: number;
  readonly #requestTimeoutMs: number;
  readonly #shutdownTimeoutMs: number;
  readonly #healthyResetMs: number;
  readonly #onDisplaysChanged?: (displays: HelperDisplayMetrics[]) => void;
  readonly #onDragState?: (state: HelperDragState) => void;
  readonly #onStatusChanged?: (status: HelperStatus) => void;
  readonly #onVoiceHotkey?: (action: HelperVoiceHotkeyAction) => void;
  readonly #onAudioChunk?: (chunk: MacosHelperAudioChunk) => void;
  readonly #onAudioLevel?: (rmsLevel: number) => void;
  readonly #onNativeSttPartial?: (text: string) => void;
  readonly #onNativeSttFinal?: (text: string) => void;
  readonly #onNativeSttError?: (error: { code: HelperSttErrorCode; message: string }) => void;
  readonly #onPlaybackEnded?: (reason: HelperPlaybackEndedReason) => void;
  readonly #onUserTakeover?: (event: HelperUserTakeoverEvent['data']) => void;
  readonly #onOutsideClick?: (cursor: { x: number; y: number }) => void;
  readonly #onAccessibilityChanged?: (state: { accessibility: HelperPermissionState; tapActive: boolean }) => void;
  readonly #dictationListeners = new Set<(event: DictationEvent) => void>();
  readonly #voiceHotkeyListeners = new Set<(action: HelperVoiceHotkeyAction) => void>();
  readonly #audioChunkListeners = new Set<(chunk: MacosHelperAudioChunk) => void>();
  readonly #audioLevelListeners = new Set<(rmsLevel: number) => void>();
  readonly #nativeSttPartialListeners = new Set<(text: string) => void>();
  readonly #nativeSttFinalListeners = new Set<(text: string) => void>();
  readonly #nativeSttErrorListeners = new Set<(error: { code: HelperSttErrorCode; message: string }) => void>();
  readonly #playbackEndedListeners = new Set<(reason: HelperPlaybackEndedReason) => void>();
  readonly #userTakeoverListeners = new Set<(event: HelperUserTakeoverEvent['data']) => void>();
  readonly #outsideClickListeners = new Set<(cursor: { x: number; y: number }) => void>();
  #voiceHotkey: HelperHotkeyInput | null = null;
  readonly #logger: MacosHelperLogger;

  #status: HelperStatus;
  #capabilities: HelperCapability[] = [];
  #child: MacosHelperChildProcess | null = null;
  #childExitResolve: (() => void) | null = null;
  #pending = new Map<string, PendingRequest>();
  #startPromise: Promise<HelperStatus> | null = null;
  #startResolve: ((status: HelperStatus) => void) | null = null;
  #attemptInFlight = false;
  #restartCount = 0;
  #restartTimer: ReturnType<typeof setTimeout> | null = null;
  #healthyTimer: ReturnType<typeof setTimeout> | null = null;
  #handshakeTimer: ReturnType<typeof setTimeout> | null = null;
  #shutdownPromise: Promise<void> | null = null;
  #shuttingDown = false;
  #playbackGeneration = 0;
  #terminal = false;
  #recoverable = false;
  #lineBuffer = '';
  #discardingLine = false;

  constructor(options: MacosHelperSupervisorOptions) {
    this.#binaryPath = options.binaryPath;
    this.#platform = options.platform ?? process.platform;
    this.#exists = options.exists ?? existsSync;
    this.#spawn = options.spawn ?? defaultSpawn;
    this.#maxRestarts = options.maxRestarts ?? 3;
    this.#baseBackoffMs = options.baseBackoffMs ?? 250;
    this.#requestTimeoutMs = options.requestTimeoutMs ?? 2_000;
    this.#shutdownTimeoutMs = options.shutdownTimeoutMs ?? 2_000;
    this.#healthyResetMs = options.healthyResetMs ?? 30_000;
    this.#onDisplaysChanged = options.onDisplaysChanged;
    this.#onDragState = options.onDragState;
    this.#onStatusChanged = options.onStatusChanged;
    this.#onVoiceHotkey = options.onVoiceHotkey;
    this.#onAudioChunk = options.onAudioChunk;
    this.#onAudioLevel = options.onAudioLevel;
    this.#onNativeSttPartial = options.onNativeSttPartial;
    this.#onNativeSttFinal = options.onNativeSttFinal;
    this.#onNativeSttError = options.onNativeSttError;
    this.#onPlaybackEnded = options.onPlaybackEnded;
    this.#onUserTakeover = options.onUserTakeover;
    this.#onOutsideClick = options.onOutsideClick;
    this.#onAccessibilityChanged = options.onAccessibilityChanged;
    this.#logger = options.logger ?? defaultLogger;
    this.#status = this.#platform === 'darwin' ? 'degraded' : 'unsupported';
  }

  start(): Promise<HelperStatus> {
    if (this.#status === 'ready') return Promise.resolve('ready');
    if (this.#status === 'unsupported') return Promise.resolve('unsupported');
    if (this.#startPromise) return this.#startPromise;
    if (this.#terminal) return Promise.resolve('degraded');
    this.#openStartRequest();
    void this.#beginStartAttempt();
    return this.#startPromise!;
  }

  getStatus(): HelperStatus {
    return this.#status;
  }

  /** Recover from a transient restart-budget exhaustion; missing binaries stay terminal. */
  async recover(): Promise<HelperStatus> {
    if (this.#platform !== 'darwin' || this.#shuttingDown) return this.#status;
    if (!this.#terminal) return this.start();
    if (!this.#recoverable) return this.#status;
    this.#terminal = false;
    this.#recoverable = false;
    this.#restartCount = 0;
    this.#setStatus('degraded');
    return this.start();
  }

  getCapabilities(): HelperCapability[] {
    return [...this.#capabilities];
  }

  async getDisplays(): Promise<HelperDisplayMetrics[]> {
    await this.#requireReady();
    const data = await this.#request(this.#requestWithId('get_displays'));
    const parsed = helperDisplaysDataSchema.safeParse(data);
    if (!parsed.success) {
      throw new Error('macOS helper returned invalid display geometry');
    }
    return parsed.data;
  }

  async setDragZones(zones: HelperDragZone[]): Promise<void> {
    await this.#requireReady();
    const request: HelperRequest = {
      v: HELPER_PROTOCOL_VERSION,
      id: randomUUID(),
      cmd: 'set_drag_zones',
      zones,
    };
    await this.#request(request);
  }

  async setOutsideClickGuard(input: { active: boolean; excludeRect?: HelperRect }): Promise<void> {
    await this.#requireReady();
    await this.#request({
      v: HELPER_PROTOCOL_VERSION,
      id: randomUUID(),
      cmd: 'set_outside_click_guard',
      active: input.active,
      ...(input.excludeRect ? { excludeRect: input.excludeRect } : {}),
    });
  }

  async ping(): Promise<boolean> {
    try {
      await this.#requireReady();
      await this.#request(this.#requestWithId('ping'));
      return true;
    } catch {
      return false;
    }
  }

  hasNativeSpeech(): boolean {
    return this.#status === 'ready' && this.#capabilities.includes('native_speech');
  }

  isAvailable(): boolean {
    return this.#platform === 'darwin' && this.hasNativeSpeech();
  }

  onDictationHotkey(listener: (event: DictationEvent) => void): () => void {
    this.#dictationListeners.add(listener);
    return () => { this.#dictationListeners.delete(listener); };
  }

  async finishDictation(token: string, text: string): Promise<boolean> {
    const data = await this.#request({ v: HELPER_PROTOCOL_VERSION, id: randomUUID(), cmd: 'finish_dictation', token, text });
    return z.object({ inserted: z.literal(true) }).strict().safeParse(data).success;
  }

  onVoiceHotkey(listener: (action: HelperVoiceHotkeyAction) => void): () => void {
    this.#voiceHotkeyListeners.add(listener);
    return () => { this.#voiceHotkeyListeners.delete(listener); };
  }

  onAudioChunk(listener: (chunk: MacosHelperAudioChunk) => void): () => void {
    this.#audioChunkListeners.add(listener);
    return () => { this.#audioChunkListeners.delete(listener); };
  }

  onAudioLevel(listener: (rmsLevel: number) => void): () => void {
    this.#audioLevelListeners.add(listener);
    return () => { this.#audioLevelListeners.delete(listener); };
  }

  onNativeSttPartial(listener: (text: string) => void): () => void {
    this.#nativeSttPartialListeners.add(listener);
    return () => { this.#nativeSttPartialListeners.delete(listener); };
  }

  onNativeSttFinal(listener: (text: string) => void): () => void {
    this.#nativeSttFinalListeners.add(listener);
    return () => { this.#nativeSttFinalListeners.delete(listener); };
  }

  onNativeSttError(listener: (error: { code: HelperSttErrorCode; message: string }) => void): () => void {
    this.#nativeSttErrorListeners.add(listener);
    return () => { this.#nativeSttErrorListeners.delete(listener); };
  }

  onPlaybackEnded(listener: (reason: HelperPlaybackEndedReason) => void): () => void {
    this.#playbackEndedListeners.add(listener);
    return () => { this.#playbackEndedListeners.delete(listener); };
  }

  onUserTakeover(listener: (event: HelperUserTakeoverEvent['data']) => void): () => void {
    this.#userTakeoverListeners.add(listener);
    return () => { this.#userTakeoverListeners.delete(listener); };
  }

  onOutsideClick(listener: (cursor: { x: number; y: number }) => void): () => void {
    this.#outsideClickListeners.add(listener);
    return () => { this.#outsideClickListeners.delete(listener); };
  }

  /** Sends one desktop-control command and enforces the reply shape at the trust boundary. */
  async requestDesktop<T>(request: HelperRequest, schema: z.ZodType<T>): Promise<T> {
    await this.#requireReady();
    const data = await this.#request(request);
    const parsed = schema.safeParse(data);
    if (!parsed.success) {
      throw new Error(`macOS helper returned an invalid ${request.cmd} payload`);
    }
    return parsed.data;
  }

  async setVoiceHotkey(input: HelperHotkeyInput): Promise<import('./macos-helper-contract.ts').HelperVoiceHotkeyResult> {
    await this.#requireReady();
    const data = await this.#request({
      ...input,
      v: HELPER_PROTOCOL_VERSION,
      id: randomUUID(),
      cmd: 'set_voice_hotkey',
    });
    const parsed = helperVoiceHotkeyResultSchema.safeParse(data);
    const legacy = z.object({ key: helperVoiceKeySchema, holdMs: z.number().int().nonnegative() }).strict().safeParse(data);
    if (!parsed.success && !legacy.success) throw new Error('macOS helper returned invalid voice hotkey state');
    this.#voiceHotkey = { ...input };
    return parsed.success ? parsed.data : { key: legacy.data!.key, holdMs: legacy.data!.holdMs, tapActive: false, accessibility: 'unknown' };
  }

  async getSpeechPermissions(): Promise<HelperSpeechPermissions> {
    await this.#requireReady();
    const data = await this.#request({
      v: HELPER_PROTOCOL_VERSION,
      id: randomUUID(),
      cmd: 'get_speech_permissions',
    });
    const parsed = helperSpeechPermissionsSchema.safeParse(data);
    if (!parsed.success) throw new Error('macOS helper returned invalid speech permissions');
    return parsed.data;
  }

  async startAudioCapture(input: { mode: 'pcm_stream' | 'native_stt'; locale: 'auto' | 'zh' | 'en' }): Promise<void> {
    await this.#requireReady();
    await this.#request({
      v: HELPER_PROTOCOL_VERSION,
      id: randomUUID(),
      cmd: 'start_audio_capture',
      mode: input.mode,
      locale: input.locale,
    });
  }

  async stopAudioCapture(): Promise<void> {
    await this.#requireReady();
    await this.#request({ v: HELPER_PROTOCOL_VERSION, id: randomUUID(), cmd: 'stop_audio_capture' });
  }

  async cancelAudioCapture(): Promise<void> {
    await this.#requireReady();
    await this.#request({ v: HELPER_PROTOCOL_VERSION, id: randomUUID(), cmd: 'cancel_audio_capture' });
  }

  async speakNative(input: { text: string; rate: number }): Promise<void> {
    await this.#requireReady();
    await this.#request({
      v: HELPER_PROTOCOL_VERSION,
      id: randomUUID(),
      cmd: 'speak_native',
      text: input.text,
      rate: input.rate,
    });
  }

  async playPcm(input: { sampleRate: number; pcm16: Uint8Array }): Promise<void> {
    // Claim the generation before waiting for readiness: a stopPlayback() issued while we wait
    // must invalidate this utterance instead of being swallowed by a later bump.
    this.#playbackGeneration += 1;
    const gen = this.#playbackGeneration;
    await this.#requireReady();
    if (gen !== this.#playbackGeneration) return;
    const chunkBytes = 64 * 1024;
    if (input.pcm16.length === 0) {
      if (gen !== this.#playbackGeneration) return;
      await this.#request({
        v: HELPER_PROTOCOL_VERSION,
        id: randomUUID(),
        cmd: 'play_pcm',
        sampleRate: input.sampleRate,
        pcmBase64: '',
        final: true,
      });
      return;
    }
    for (let offset = 0; offset < input.pcm16.length; offset += chunkBytes) {
      if (gen !== this.#playbackGeneration) return;
      const end = Math.min(offset + chunkBytes, input.pcm16.length);
      const chunk = input.pcm16.subarray(offset, end);
      await this.#request({
        v: HELPER_PROTOCOL_VERSION,
        id: randomUUID(),
        cmd: 'play_pcm',
        sampleRate: input.sampleRate,
        pcmBase64: Buffer.from(chunk).toString('base64'),
        final: end >= input.pcm16.length,
      });
      if (gen !== this.#playbackGeneration) return;
    }
  }

  async stopPlayback(): Promise<void> {
    this.#playbackGeneration += 1;
    await this.#requireReady();
    await this.#request({ v: HELPER_PROTOCOL_VERSION, id: randomUUID(), cmd: 'stop_playback' });
  }

  createVoiceAudioPort(osActions: MacosHelperVoiceOsActions): VoiceAudioPort {
    return {
      isAvailable: () => this.isAvailable(),
      getPermissions: () => this.getSpeechPermissions(),
      requestMicrophonePermission: () => osActions.requestMicrophonePermission(),
      openPermissionSettings: kind => osActions.openPermissionSettings(kind),
      startCapture: input => this.startAudioCapture(input),
      stopCapture: () => this.stopAudioCapture(),
      cancelCapture: () => this.cancelAudioCapture(),
      speakNative: input => this.speakNative(input),
      playPcm: input => this.playPcm(input),
      stopPlayback: () => this.stopPlayback(),
    };
  }

  shutdown(): Promise<void> {
    if (this.#shutdownPromise) return this.#shutdownPromise;
    this.#playbackGeneration += 1;
    this.#shuttingDown = true;
    this.#terminal = true;
    if (this.#restartTimer) {
      clearTimeout(this.#restartTimer);
      this.#restartTimer = null;
    }
    this.#clearHealthyResetTimer();
    this.#clearHandshakeTimer();
    this.#shutdownPromise = this.#performShutdown();
    return this.#shutdownPromise;
  }

  #openStartRequest(): void {
    if (this.#startPromise || this.#terminal || this.#shuttingDown || this.#status === 'ready') return;
    this.#startPromise = new Promise(resolve => {
      this.#startResolve = resolve;
    });
  }

  #settleStart(status: HelperStatus): void {
    const resolve = this.#startResolve;
    this.#startResolve = null;
    this.#startPromise = null;
    resolve?.(status);
  }

  async #beginStartAttempt(): Promise<void> {
    if (this.#attemptInFlight || this.#child || this.#restartTimer || this.#terminal || this.#shuttingDown) return;
    this.#attemptInFlight = true;
    try {
      let exists: boolean;
      try {
        exists = await this.#exists(this.#binaryPath);
      } catch (error) {
        this.#failTerminal('macOS helper binary could not be inspected', error);
        return;
      }
      if (!exists) {
        this.#failTerminal('macOS helper binary is missing', { binaryPath: this.#binaryPath });
        return;
      }
      if (this.#terminal || this.#shuttingDown) return;

      let child: MacosHelperChildProcess;
      try {
        child = this.#spawn(this.#binaryPath, [], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
      } catch (error) {
        this.#scheduleRestart('macOS helper failed to spawn', error);
        return;
      }
      this.#child = child;
      this.#lineBuffer = '';
      this.#discardingLine = false;
      this.#attachChild(child);
      this.#handshakeTimer = setTimeout(() => {
        this.#handshakeTimer = null;
        this.#handleChildFailure(child, new Error('macOS helper handshake timed out'), true);
      }, this.#requestTimeoutMs);
    } finally {
      this.#attemptInFlight = false;
    }
  }

  #attachChild(child: MacosHelperChildProcess): void {
    child.stdout?.setEncoding('utf8');
    child.stderr?.setEncoding('utf8');
    child.stdout?.on('data', chunk => this.#consumeStdout(child, chunk));
    child.stderr?.on('data', chunk => {
      if (this.#child !== child) return;
      const message = String(chunk).trim();
      if (message) this.#log('info', 'macOS helper stderr', { message: message.slice(0, 500) });
    });
    child.stdin?.on?.('error', error => {
      if (this.#child === child) this.#handleChildFailure(child, error as Error, true);
    });
    child.stdout?.on('error', error => {
      if (this.#child === child) this.#handleChildFailure(child, error as Error, true);
    });
    child.on('error', error => {
      if (this.#child === child) this.#handleChildFailure(child, error, true);
    });
    child.on('exit', (code, signal) => {
      if (this.#child !== child) return;
      const exit = new Error(`macOS helper exited (code ${code ?? 'null'}, signal ${signal ?? 'null'})`);
      this.#child = null;
      this.#capabilities = [];
      this.#childExitResolve?.();
      this.#childExitResolve = null;
      this.#clearHandshakeTimer();
      this.#detachChild(child);
      this.#rejectPending(exit);
      if (this.#shuttingDown) return;
      this.#scheduleRestart('macOS helper exited unexpectedly', exit);
    });
  }

  #consumeStdout(child: MacosHelperChildProcess, chunk: string | Uint8Array): void {
    if (this.#child !== child) return;
    const text = typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8');
    let offset = 0;
    while (offset < text.length) {
      const newline = text.indexOf('\n', offset);
      if (this.#discardingLine) {
        if (newline < 0) return;
        this.#discardingLine = false;
        offset = newline + 1;
        continue;
      }
      if (newline < 0) {
        this.#appendLinePart(text.slice(offset));
        return;
      }
      this.#appendLinePart(text.slice(offset, newline));
      if (this.#discardingLine) {
        this.#discardingLine = false;
      } else {
        const line = this.#lineBuffer.endsWith('\r') ? this.#lineBuffer.slice(0, -1) : this.#lineBuffer;
        this.#lineBuffer = '';
        if (line.trim()) this.#handleLine(line);
      }
      offset = newline + 1;
    }
  }

  #appendLinePart(part: string): void {
    if (this.#discardingLine) return;
    const line = this.#lineBuffer + part;
    if (Buffer.byteLength(line) > HELPER_MAX_RESPONSE_LINE_BYTES) {
      // A reply that cannot fit the frame budget must fail its caller with a protocol
      // error: truncating it would hand back a corrupt screen capture instead.
      this.#rejectOversizedResponse(line);
      this.#lineBuffer = '';
      this.#discardingLine = true;
      this.#log('warn', 'macOS helper emitted an oversized NDJSON line', { limit: HELPER_MAX_RESPONSE_LINE_BYTES });
      return;
    }
    this.#lineBuffer = line;
  }

  #rejectOversizedResponse(line: string): void {
    const id = /"id"\s*:\s*"([^"]+)"/.exec(line)?.[1];
    if (!id) return;
    const pending = this.#pending.get(id);
    if (!pending) return;
    this.#pending.delete(id);
    clearTimeout(pending.timer);
    pending.reject(new Error(`oversized_response: macOS helper response exceeds ${HELPER_MAX_RESPONSE_LINE_BYTES} bytes`));
  }

  #handleLine(line: string): void {
    if (this.#shuttingDown || this.#terminal) return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      this.#log('warn', 'macOS helper emitted invalid NDJSON', { line: line.slice(0, 200) });
      return;
    }
    if (
      Buffer.byteLength(line) > HELPER_MAX_EVENT_LINE_BYTES
      && (parsed as { kind?: unknown } | null)?.kind !== 'response'
    ) {
      this.#log('warn', 'macOS helper emitted an oversized event frame', { limit: HELPER_MAX_EVENT_LINE_BYTES });
      return;
    }
    const result = helperInboundMessageSchema.safeParse(parsed);
    if (!result.success) {
      this.#log('warn', 'macOS helper emitted an invalid protocol message', {
        issues: result.error.issues.map(issue => issue.message),
      });
      return;
    }
    const message = result.data;
    if (message.kind === 'response') {
      this.#handleResponse(message);
      return;
    }
    if (message.event === 'ready') {
      this.#capabilities = [...message.capabilities];
      this.#clearHandshakeTimer();
      this.#setStatus('ready');
      this.#armHealthyReset();
      this.#redispatchVoiceHotkey();
      this.#settleStart('ready');
      return;
    }
    if (message.event === 'displays_changed') {
      this.#notify('onDisplaysChanged', this.#onDisplaysChanged, message.displays);
      return;
    }
    if (message.event === 'drag_state') {
      this.#notify('onDragState', this.#onDragState, {
        active: message.active,
        hasFiles: message.hasFiles,
        displayId: message.displayId,
        cursor: message.cursor,
        inWakeZone: message.inWakeZone,
      });
      return;
    }
    if (message.event === 'dictation_hotkey') {
      this.#dispatch('onDictationHotkey', undefined, this.#dictationListeners, message);
      return;
    }
    if (message.event === 'voice_hotkey') {
      this.#dispatch('onVoiceHotkey', this.#onVoiceHotkey, this.#voiceHotkeyListeners, message.action);
      return;
    }
    if (message.event === 'accessibility_changed') {
      this.#log('info', 'macOS accessibility permission changed', message);
      this.#onAccessibilityChanged?.({ accessibility: message.accessibility, tapActive: message.tapActive });
      return;
    }
    if (message.event === 'audio_chunk') {
      const pcm16 = new Uint8Array(Buffer.from(message.pcmBase64, 'base64'));
      this.#dispatch('onAudioChunk', this.#onAudioChunk, this.#audioChunkListeners, {
        pcmBase64: message.pcmBase64,
        pcm16,
        sampleRate: message.sampleRate,
        rmsLevel: message.rmsLevel,
      });
      return;
    }
    if (message.event === 'audio_level') {
      this.#dispatch('onAudioLevel', this.#onAudioLevel, this.#audioLevelListeners, message.rmsLevel);
      return;
    }
    if (message.event === 'native_stt_partial') {
      this.#dispatch('onNativeSttPartial', this.#onNativeSttPartial, this.#nativeSttPartialListeners, message.text);
      return;
    }
    if (message.event === 'native_stt_final') {
      this.#dispatch('onNativeSttFinal', this.#onNativeSttFinal, this.#nativeSttFinalListeners, message.text);
      return;
    }
    if (message.event === 'native_stt_error') {
      this.#dispatch('onNativeSttError', this.#onNativeSttError, this.#nativeSttErrorListeners, {
        code: message.code,
        message: message.message,
      });
      return;
    }
    if (message.event === 'user_takeover') {
      this.#dispatch('onUserTakeover', this.#onUserTakeover, this.#userTakeoverListeners, message.data);
      return;
    }
    if (message.event === 'outside_click') {
      this.#dispatch('onOutsideClick', this.#onOutsideClick, this.#outsideClickListeners, message.cursor);
      return;
    }
    this.#dispatch('onPlaybackEnded', this.#onPlaybackEnded, this.#playbackEndedListeners, message.reason);
  }

  #redispatchVoiceHotkey(): void {
    const config = this.#voiceHotkey;
    if (!config || !this.#capabilities.includes('native_speech')) return;
    void this.#request({
      ...config,
      v: HELPER_PROTOCOL_VERSION,
      id: randomUUID(),
      cmd: 'set_voice_hotkey',
    }).catch(() => {
      this.#log('warn', 'macOS helper voice hotkey could not be restored', { key: config.key });
    });
  }

  #handleResponse(message: Extract<import('./macos-helper-contract.ts').HelperInboundMessage, { kind: 'response' }>): void {
    const pending = this.#pending.get(message.id);
    if (!pending) {
      this.#log('warn', 'macOS helper returned a response for an unknown request', { id: message.id });
      return;
    }
    this.#pending.delete(message.id);
    clearTimeout(pending.timer);
    if (message.ok) pending.resolve(message.data);
    else pending.reject(new Error(`${message.error.code}: ${message.error.message}`));
  }

  async #requireReady(): Promise<void> {
    const status = await this.start();
    if (status !== 'ready' || !this.#child) {
      throw new Error(`macOS helper is ${status}`);
    }
  }

  #requestWithId(cmd: 'ping' | 'get_displays'): HelperRequest {
    return { v: HELPER_PROTOCOL_VERSION, id: randomUUID(), cmd };
  }

  #request(request: HelperRequest): Promise<unknown> {
    const child = this.#child;
    if (!child?.stdin || this.#status !== 'ready') {
      return Promise.reject(new Error('macOS helper is unavailable'));
    }
    const validated = helperRequestSchema.parse(request);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (!this.#pending.delete(request.id)) return;
        this.#log('warn', 'macOS helper request timed out', { id: request.id, cmd: request.cmd });
        reject(new Error(`macOS helper request timed out: ${request.cmd}`));
      }, this.#requestTimeoutMs);
      this.#pending.set(request.id, { resolve, reject, timer });
      try {
        child.stdin!.write(`${JSON.stringify(validated)}\n`);
      } catch (error) {
        this.#pending.delete(request.id);
        clearTimeout(timer);
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }

  #handleChildFailure(child: MacosHelperChildProcess, error: unknown, kill: boolean): void {
    if (this.#child !== child) return;
    this.#child = null;
    this.#capabilities = [];
    this.#clearHandshakeTimer();
    if (kill) {
      try {
        child.kill('SIGKILL');
      } catch {
        // The process may already be gone.
      }
    }
    this.#detachChild(child);
    this.#childExitResolve?.();
    this.#childExitResolve = null;
    this.#rejectPending(error);
    if (this.#shuttingDown) return;
    this.#scheduleRestart('macOS helper failed', error);
  }

  #scheduleRestart(reason: string, error: unknown): void {
    if (this.#shuttingDown || this.#terminal || this.#restartTimer) return;
    const detail = error instanceof Error ? error.message : String(error);
    if (this.#restartCount >= this.#maxRestarts) {
      this.#failTerminal('macOS helper restart budget exhausted', `${reason}: ${detail}`, true);
      return;
    }
    const restart = this.#restartCount;
    this.#restartCount += 1;
    const delay = this.#baseBackoffMs * (2 ** restart);
    this.#setStatus('degraded');
    this.#openStartRequest();
    this.#log('warn', 'macOS helper restart scheduled', { attempt: restart + 1, delay, reason, error: detail });
    this.#restartTimer = setTimeout(() => {
      this.#restartTimer = null;
      void this.#beginStartAttempt();
    }, delay);
  }

  #failTerminal(message: string, error: unknown, recoverable = false): void {
    this.#terminal = true;
    this.#recoverable = recoverable;
    this.#capabilities = [];
    this.#clearHandshakeTimer();
    this.#clearHealthyResetTimer();
    if (this.#restartTimer) {
      clearTimeout(this.#restartTimer);
      this.#restartTimer = null;
    }
    this.#setStatus(this.#platform === 'darwin' ? 'degraded' : 'unsupported');
    const failure = error instanceof Error ? error : new Error(describeFailure(error));
    this.#rejectPending(failure);
    this.#log('error', message, { error: failure.message });
    this.#settleStart(this.#status);
  }

  #rejectPending(error: unknown): void {
    const reason = error instanceof Error ? error : new Error(String(error));
    for (const pending of this.#pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(reason);
    }
    this.#pending.clear();
  }

  async #performShutdown(): Promise<void> {
    const child = this.#child;
    if (!child) {
      this.#rejectPending(new Error('macOS helper shut down'));
      this.#finishShutdown();
      return;
    }
    const exited = new Promise<void>(resolve => {
      this.#childExitResolve = resolve;
    });
    try {
      child.stdin?.write(`${JSON.stringify({
        v: HELPER_PROTOCOL_VERSION,
        id: randomUUID(),
        cmd: 'shutdown',
      } satisfies HelperRequest)}\n`);
    } catch (error) {
      this.#log('warn', 'macOS helper shutdown request could not be written', {
        error: error instanceof Error ? error.message : String(error),
      });
    }
    if (!await this.#waitForExit(exited, this.#shutdownTimeoutMs)) {
      try {
        child.kill('SIGKILL');
      } catch {
        // It exited between the timeout and the kill.
      }
      await this.#waitForExit(exited, Math.min(this.#shutdownTimeoutMs, 1_000));
    }
    if (this.#child === child) {
      this.#child = null;
      this.#clearHandshakeTimer();
      this.#detachChild(child);
      this.#rejectPending(new Error('macOS helper shut down'));
    }
    this.#finishShutdown();
  }

  async #waitForExit(exited: Promise<void>, timeoutMs: number): Promise<boolean> {
    let timer: ReturnType<typeof setTimeout> | null = null;
    try {
      return await Promise.race([
        exited.then(() => true),
        new Promise<boolean>(resolve => {
          timer = setTimeout(() => resolve(false), timeoutMs);
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  #finishShutdown(): void {
    this.#childExitResolve = null;
    this.#capabilities = [];
    if (this.#restartTimer) {
      clearTimeout(this.#restartTimer);
      this.#restartTimer = null;
    }
    this.#clearHandshakeTimer();
    this.#rejectPending(new Error('macOS helper shut down'));
    this.#setStatus(this.#platform === 'darwin' ? 'degraded' : 'unsupported');
    this.#settleStart(this.#status);
  }

  #clearHandshakeTimer(): void {
    if (!this.#handshakeTimer) return;
    clearTimeout(this.#handshakeTimer);
    this.#handshakeTimer = null;
  }

  #detachChild(child: MacosHelperChildProcess): void {
    // Detached children may still emit EPIPE/EBADF after we stop reading; a no-op sink keeps
    // those events from becoming uncaught exceptions on the main process.
    const sink = () => {};
    child.stdout?.removeAllListeners('data');
    child.stderr?.removeAllListeners('data');
    child.removeAllListeners?.('exit');
    for (const stream of [child.stdout, child.stderr, child.stdin]) {
      if (!stream) continue;
      stream.removeAllListeners('error');
      stream.on('error', sink);
    }
    child.removeAllListeners?.('error');
    child.on?.('error', sink);
  }

  #setStatus(status: HelperStatus): void {
    if (this.#status === status) return;
    this.#status = status;
    if (status !== 'ready') this.#clearHealthyResetTimer();
    this.#notify('onStatusChanged', this.#onStatusChanged, status);
  }

  #armHealthyReset(): void {
    this.#clearHealthyResetTimer();
    this.#healthyTimer = setTimeout(() => {
      this.#healthyTimer = null;
      if (this.#status !== 'ready') return;
      this.#restartCount = 0;
    }, this.#healthyResetMs);
    (this.#healthyTimer as { unref?: () => void }).unref?.();
  }

  #clearHealthyResetTimer(): void {
    if (!this.#healthyTimer) return;
    clearTimeout(this.#healthyTimer);
    this.#healthyTimer = null;
  }

  #notify<Argument>(
    name: string,
    callback: ((argument: Argument) => void) | undefined,
    argument: Argument,
  ): void {
    if (!callback) return;
    try {
      callback(argument);
    } catch (error) {
      this.#log('warn', `macOS helper ${name} callback failed`, {
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  #dispatch<Argument>(
    name: string,
    callback: ((argument: Argument) => void) | undefined,
    listeners: Set<(argument: Argument) => void>,
    argument: Argument,
  ): void {
    this.#notify(name, callback, argument);
    for (const listener of [...listeners]) this.#notify(name, listener, argument);
  }

  #log(level: MacosHelperLogEvent['level'], message: string, details?: Record<string, unknown>): void {
    try {
      this.#logger({ level, message, ...(details ? { details } : {}) });
    } catch {
      // Logging must never break process supervision.
    }
  }
}
