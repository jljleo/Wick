import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { copyFile, lstat, mkdir, open, readdir, realpath, rename, rm } from 'node:fs/promises';
import { dirname, join, sep } from 'node:path';
import {
  VOICE_MODEL_IDS,
  voiceModelIdSchema,
  parseVoiceInput,
  type VoiceMirrorPreference,
  type VoiceModelId,
  type VoiceModelRuntimeState,
} from './voice-contract.ts';
import { UserError } from '../storage/domain.ts';

export type VoiceModelManifestEntry = {
  id: VoiceModelId;
  sizeBytes: number;
  requiredFiles: string[];
  sha256: string;
  archive: 'file' | 'tar';
  globalUrl: string;
  cnUrl: string;
};

export type VoiceFetch = (url: string, init?: { signal?: AbortSignal; redirect?: RequestRedirect }) => Promise<Response>;

export type ExtractArchiveInput = {
  archivePath: string;
  destinationDir: string;
  entry: VoiceModelManifestEntry;
  signal?: AbortSignal;
};
export type ExtractArchive = (input: ExtractArchiveInput) => Promise<void>;

export type VoiceModelDownloadOptions = {
  mirror?: VoiceMirrorPreference;
  onProgress?: (state: VoiceModelRuntimeState) => void;
};

export type VoiceModelManagerOptions = {
  userDataDir: string;
  fetchFn: VoiceFetch;
  extractArchive?: ExtractArchive;
  manifest?: Partial<Record<VoiceModelId, VoiceModelManifestEntry>>;
  connectTimeoutMs?: number;
  stallTimeoutMs?: number;
};

export const VOICE_MODEL_MANIFEST: Record<VoiceModelId, VoiceModelManifestEntry> = {
  'vad-silero': {
    id: 'vad-silero',
    sizeBytes: 643_854,
    requiredFiles: ['silero_vad.onnx'],
    sha256: '9e2449e1087496d8d4caba907f23e0bd3f78d91fa552479bb9c23ac09cbb1fd6',
    archive: 'file',
    globalUrl:
      'https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/silero_vad.onnx',
    cnUrl:
      'https://gh-proxy.com/https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/silero_vad.onnx',
  },
  'stt-sensevoice-int8': {
    id: 'stt-sensevoice-int8',
    sizeBytes: 163_002_883,
    requiredFiles: ['model.int8.onnx', 'tokens.txt'],
    sha256: '7d1efa2138a65b0b488df37f8b89e3d91a60676e416f515b952358d83dfd347e',
    archive: 'tar',
    globalUrl:
      'https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2024-07-17.tar.bz2',
    cnUrl:
      'https://gh-proxy.com/https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2024-07-17.tar.bz2',
  },
  'tts-kokoro-zh-en-int8': {
    id: 'tts-kokoro-zh-en-int8',
    sizeBytes: 147_052_523,
    requiredFiles: ['model.int8.onnx', 'voices.bin', 'tokens.txt'],
    sha256: '259c9c8bc906d6078e4e0570421885dabb68b539c2f970fcbb890a58eeaf3e9c',
    archive: 'tar',
    globalUrl:
      'https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/kokoro-int8-multi-lang-v1_1.tar.bz2',
    cnUrl:
      'https://gh-proxy.com/https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/kokoro-int8-multi-lang-v1_1.tar.bz2',
  },
};

function mirrorOrder(preference: VoiceMirrorPreference): Array<'global' | 'cn'> {
  return preference === 'cn' ? ['cn', 'global'] : ['global', 'cn'];
}

function runTar(args: string[], signal?: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile('tar', args, { signal, maxBuffer: 16 * 1024 * 1024 }, (error, stdout) => (error ? reject(error) : resolve(String(stdout))));
  });
}

function isPrivateHostname(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (!host) return true;
  if (host === 'localhost' || host.endsWith('.localhost')) return true;
  if (host === '0.0.0.0' || host === '::' || host === '::1') return true;
  if (/^(?:127\.|10\.|192\.168\.|169\.254\.)/.test(host)) return true;
  if (/^172\.(?:1[6-9]|2\d|3[01])\./.test(host)) return true;
  return host.includes(':') && /^(?:fc|fd|fe8)/.test(host);
}

/** Downloads must be public HTTPS: no downgrade, no literal private/loopback host. */
function assertSafeDownloadUrl(raw: string): void {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error('下载地址无效。');
  }
  if (url.protocol !== 'https:') throw new Error('下载地址必须使用 HTTPS。');
  if (isPrivateHostname(url.hostname)) throw new Error('下载地址指向内网，已拒绝。');
}

async function assertSafeTree(realRoot: string, directory: string): Promise<void> {
  const entries = await readdir(directory, { withFileTypes: true });
  for (const entry of entries) {
    const full = join(directory, entry.name);
    if (entry.isSymbolicLink()) throw new Error('模型包包含不允许的符号链接。');
    if (entry.isDirectory()) {
      await assertSafeTree(realRoot, full);
      continue;
    }
    if (!entry.isFile()) continue;
    const resolved = await realpath(full);
    if (resolved !== realRoot && !resolved.startsWith(`${realRoot}${sep}`)) {
      throw new Error('模型包包含越界路径。');
    }
  }
}

async function defaultExtractArchive({ archivePath, destinationDir, entry, signal }: ExtractArchiveInput): Promise<void> {
  if (signal?.aborted) throw new Error('下载已取消。');
  await mkdir(destinationDir, { recursive: true, mode: 0o700 });
  if (entry.archive === 'file') {
    const file = entry.requiredFiles[0];
    if (!file) throw new Error('模型包缺少目标文件名。');
    const target = join(destinationDir, file);
    await mkdir(dirname(target), { recursive: true, mode: 0o700 });
    await copyFile(archivePath, target);
    return;
  }
  // List first: tar itself would happily follow a crafted hardlink out of the sandbox.
  const verbose = await runTar(['-tvf', archivePath], signal);
  for (const line of verbose.split('\n')) {
    if (!line.trim()) continue;
    const name = line.slice(line.search(/\S+\s+\S+\s+\S+\s+\S+\s+/) + 1).trim() || line.trim();
    if (/ link to /i.test(line) || /^-*h/.test(line)) throw new Error('模型包包含不允许的硬链接。');
    if (!name) continue;
    if (name.startsWith('/') || name.split('/').includes('..') || name.includes('\\')) {
      throw new Error('模型包包含越界路径。');
    }
  }
  // shortcut: relies on the system tar binary; swap for a bundled extractor if Windows support is ever required.
  await runTar(['-xf', archivePath, '-C', destinationDir], signal);
  const realRoot = await realpath(destinationDir);
  await assertSafeTree(realRoot, destinationDir);
  // Releases sometimes wrap the payload twice (`pkg/pkg/*`); unwrap until the top level is real content.
  for (;;) {
    const topLevel = await readdir(destinationDir, { withFileTypes: true });
    const only = topLevel[0];
    if (topLevel.length !== 1 || !only?.isDirectory()) break;
    const wrapperDir = join(destinationDir, only.name);
    const children = await readdir(wrapperDir);
    if (children.length === 1 && children[0] === only.name) {
      // `pkg/pkg/...`：同名目录无法原地 rename，先把内层提出去再删空壳。
      const lifted = join(destinationDir, `.lift-${only.name}`);
      await rename(join(wrapperDir, only.name), lifted);
      await rm(wrapperDir, { recursive: true, force: true });
      await rename(lifted, join(destinationDir, only.name));
      continue;
    }
    for (const name of children) {
      await rename(join(wrapperDir, name), join(destinationDir, name));
    }
    await rm(wrapperDir, { recursive: true, force: true });
  }
  await assertSafeTree(realRoot, destinationDir);
}

function initialState(id: VoiceModelId, sizeBytes: number): VoiceModelRuntimeState {
  return {
    id,
    installed: false,
    status: 'not_installed',
    progress: 0,
    bytesDownloaded: 0,
    bytesTotal: 0,
    sizeBytes,
    activeMirror: null,
    error: null,
  };
}

/** 跳转上限：镜像偶尔会连跳，但绝不允许无限跟。 */
const MAX_DOWNLOAD_REDIRECTS = 5;

export class VoiceModelManager {
  readonly #root: string;
  readonly #fetchFn: VoiceFetch;
  readonly #extract: ExtractArchive;
  readonly #manifest: Record<VoiceModelId, VoiceModelManifestEntry>;
  readonly #states: Record<VoiceModelId, VoiceModelRuntimeState>;
  readonly #downloads = new Map<VoiceModelId, AbortController>();
  readonly #inflight = new Map<VoiceModelId, Promise<unknown>>();
  readonly #connectTimeoutMs: number;
  readonly #stallTimeoutMs: number;

  constructor(options: VoiceModelManagerOptions) {
    this.#root = join(options.userDataDir, 'data', 'models', 'voice');
    this.#fetchFn = options.fetchFn;
    this.#extract = options.extractArchive ?? defaultExtractArchive;
    this.#manifest = { ...VOICE_MODEL_MANIFEST, ...options.manifest };
    this.#connectTimeoutMs = options.connectTimeoutMs ?? 15_000;
    this.#stallTimeoutMs = options.stallTimeoutMs ?? 30_000;
    this.#states = {
      'vad-silero': initialState('vad-silero', this.#manifest['vad-silero'].sizeBytes),
      'stt-sensevoice-int8': initialState('stt-sensevoice-int8', this.#manifest['stt-sensevoice-int8'].sizeBytes),
      'tts-kokoro-zh-en-int8': initialState('tts-kokoro-zh-en-int8', this.#manifest['tts-kokoro-zh-en-int8'].sizeBytes),
    };
  }

  get modelRoot(): string {
    return this.#root;
  }

  getModelDir(id: VoiceModelId): string {
    return join(this.#root, id);
  }

  isInstalled(id: VoiceModelId): boolean {
    return this.#states[id].installed;
  }

  getStates(): Record<VoiceModelId, VoiceModelRuntimeState> {
    return {
      'vad-silero': { ...this.#states['vad-silero'] },
      'stt-sensevoice-int8': { ...this.#states['stt-sensevoice-int8'] },
      'tts-kokoro-zh-en-int8': { ...this.#states['tts-kokoro-zh-en-int8'] },
    };
  }

  async init(): Promise<void> {
    for (const id of VOICE_MODEL_IDS) {
      // 上次异常退出留下的半成品目录必须先清掉，否则会被误判成已安装或撑爆磁盘。
      await this.#cleanupTemps(id, ['.tmp-', '.old-']);
      if (this.#states[id].status === 'downloading' || this.#states[id].status === 'verifying') continue;
      const installed = await this.#requiredFilesPresent(id);
      this.#states[id] = {
        ...this.#states[id],
        installed,
        status: installed ? 'installed' : 'not_installed',
        progress: installed ? 1 : 0,
      };
    }
  }

  async download(id: VoiceModelId, options: VoiceModelDownloadOptions = {}): Promise<VoiceModelRuntimeState> {
    const modelId = parseVoiceInput(voiceModelIdSchema, id, '未知的语音模型。');
    if (this.#downloads.has(modelId)) throw new UserError('该模型正在下载中。', 409);
    if (this.#states[modelId].installed) return { ...this.#states[modelId] };

    const entry = this.#manifest[modelId];
    const controller = new AbortController();
    const task = this.#runDownload(modelId, entry, controller, options);
    this.#downloads.set(modelId, controller);
    this.#inflight.set(modelId, task);
    try {
      return await task;
    } finally {
      this.#inflight.delete(modelId);
      this.#downloads.delete(modelId);
    }
  }

  async #runDownload(
    modelId: VoiceModelId,
    entry: VoiceModelManifestEntry,
    controller: AbortController,
    options: VoiceModelDownloadOptions,
  ): Promise<VoiceModelRuntimeState> {
    const sources = mirrorOrder(options.mirror ?? 'auto').map(label => ({
      label,
      url: label === 'cn' ? entry.cnUrl : entry.globalUrl,
    }));
    let lastError = '未知错误';
    for (const source of sources) {
      try {
        await this.#attempt(entry, source.label, source.url, controller.signal, options.onProgress);
        const state: VoiceModelRuntimeState = {
          ...this.#states[modelId],
          installed: true,
          status: 'installed',
          progress: 1,
          bytesDownloaded: this.#states[modelId].bytesTotal,
          activeMirror: source.label,
          error: null,
        };
        this.#states[modelId] = state;
        options.onProgress?.({ ...state });
        return { ...state };
      } catch (error) {
        await this.#cleanupTemps(modelId);
        if (controller.signal.aborted) break;
        lastError = error instanceof Error ? error.message : String(error);
      }
    }
    if (controller.signal.aborted) {
      this.#reset(modelId);
      throw new UserError('模型下载已取消。', 409);
    }
    this.#states[modelId] = {
      ...this.#states[modelId],
      installed: false,
      status: 'error',
      progress: 0,
      error: lastError,
      activeMirror: null,
    };
    throw new UserError(`模型下载失败：${lastError}`, 502);
  }

  async cancelDownload(id: VoiceModelId): Promise<void> {
    const modelId = parseVoiceInput(voiceModelIdSchema, id, '未知的语音模型。');
    this.#downloads.get(modelId)?.abort();
    // 先等下载链路（含 tar/extract）真正退出，再删临时目录，否则会被重新写回。
    await this.#inflight.get(modelId)?.catch(() => {});
    await this.#cleanupTemps(modelId);
    if (!this.#states[modelId].installed) this.#reset(modelId);
  }

  /** Host shutdown: stop every download, let the extractors exit, then drop leftovers. */
  async shutdown(): Promise<void> {
    for (const controller of this.#downloads.values()) controller.abort();
    await Promise.all([...this.#inflight.values()].map(task => task.catch(() => {})));
    for (const id of VOICE_MODEL_IDS) await this.#cleanupTemps(id, ['.tmp-', '.old-']);
  }

  async deleteModel(id: VoiceModelId): Promise<void> {
    const modelId = parseVoiceInput(voiceModelIdSchema, id, '未知的语音模型。');
    await this.cancelDownload(modelId);
    await rm(this.getModelDir(modelId), { recursive: true, force: true });
    await this.#cleanupTemps(modelId, ['.old-']);
    this.#reset(modelId);
  }

  async #attempt(
    entry: VoiceModelManifestEntry,
    label: 'global' | 'cn',
    url: string,
    signal: AbortSignal,
    onProgress?: (state: VoiceModelRuntimeState) => void,
  ): Promise<void> {
    assertSafeDownloadUrl(url);
    // Hard ceiling: a compressed payload can never legitimately be twice its declared size.
    const maxBytes = entry.sizeBytes * 2;
    const tempDir = join(this.#root, `.tmp-${entry.id}-${randomUUID()}`);
    await mkdir(tempDir, { recursive: true, mode: 0o700 });
    const attempt = new AbortController();
    const timeout: { message: string | null } = { message: null };
    const abortForTimeout = (message: string): void => {
      if (attempt.signal.aborted) return;
      timeout.message = message;
      attempt.abort();
    };
    const onOuterAbort = () => attempt.abort();
    if (signal.aborted) attempt.abort();
    else signal.addEventListener('abort', onOuterAbort, { once: true });
    try {
      this.#update(entry.id, {
        installed: false,
        status: 'downloading',
        progress: 0,
        bytesDownloaded: 0,
        bytesTotal: entry.sizeBytes,
        activeMirror: label,
        error: null,
      }, onProgress);

      let response: Response;
      let target = url;
      try {
        for (let hop = 0; ; hop += 1) {
          response = await this.#withTimeout(
            // 重定向必须自己跟：交给运行时跳转就等于先请求了未校验的目标。
            this.#fetchFn(target, { signal: attempt.signal, redirect: 'manual' }),
            this.#connectTimeoutMs,
            () => abortForTimeout('连接超时'),
          );
          const location = response.headers.get('location');
          const redirecting = response.type === 'opaqueredirect'
            || [301, 302, 303, 307, 308].includes(response.status);
          if (!redirecting || !location) break;
          if (hop >= MAX_DOWNLOAD_REDIRECTS) throw new Error('下载重定向次数过多，已拒绝。');
          let next: string;
          try {
            next = new URL(location, target).toString();
            assertSafeDownloadUrl(next);
          } catch {
            throw new Error('重定向后的下载地址不安全，已拒绝。');
          }
          target = next;
        }
      } catch (error) {
        if (timeout.message !== null) throw new Error(timeout.message);
        if (signal.aborted) throw new Error('下载已取消。');
        throw error;
      }
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      if (response.url && response.url !== target) {
        try {
          assertSafeDownloadUrl(response.url);
        } catch {
          throw new Error('重定向后的下载地址不安全，已拒绝。');
        }
      }
      const declared = Number(response.headers.get('content-length'));
      if (Number.isFinite(declared) && declared > maxBytes) throw new Error('模型包大小超出预期。');
      const bytesTotal = Number.isFinite(declared) && declared > 0 ? declared : entry.sizeBytes;
      const archivePath = join(tempDir, 'download.bin');
      const handle = await open(archivePath, 'wx', 0o600);
      const hash = createHash('sha256');
      let bytesDownloaded = 0;
      try {
        if (response.body) {
          const reader = response.body.getReader();
          const onAbort = () => { void reader.cancel().catch(() => {}); };
          attempt.signal.addEventListener('abort', onAbort, { once: true });
          const readChunk = async () => {
            try {
              return await this.#withTimeout(
                reader.read(),
                this.#stallTimeoutMs,
                () => abortForTimeout('下载超时'),
              );
            } catch (error) {
              if (timeout.message !== null) throw new Error(timeout.message);
              if (signal.aborted) throw new Error('下载已取消。');
              throw error;
            }
          };
          try {
            for (;;) {
              const { done, value } = await readChunk();
              if (done) break;
              if (signal.aborted) throw new Error('下载已取消。');
              if (!value) continue;
              const chunk = Buffer.from(value);
              if (bytesDownloaded + chunk.length > maxBytes) throw new Error('模型包大小超出预期。');
              hash.update(chunk);
              await handle.write(chunk);
              bytesDownloaded += chunk.length;
              this.#update(entry.id, {
                bytesDownloaded,
                bytesTotal,
                progress: Math.min(0.99, bytesDownloaded / Math.max(1, bytesTotal)),
              }, onProgress);
            }
          } finally {
            attempt.signal.removeEventListener('abort', onAbort);
          }
        } else {
          const chunk = Buffer.from(await response.arrayBuffer());
          if (chunk.length > maxBytes) throw new Error('模型包大小超出预期。');
          hash.update(chunk);
          await handle.write(chunk);
          bytesDownloaded = chunk.length;
          this.#update(entry.id, {
            bytesDownloaded,
            bytesTotal,
            progress: Math.min(0.99, bytesDownloaded / Math.max(1, bytesTotal)),
          }, onProgress);
        }
      } finally {
        await handle.close();
      }
      if (signal.aborted) throw new Error('下载已取消。');

      this.#update(entry.id, { status: 'verifying', progress: 1, bytesDownloaded }, onProgress);
      const digest = hash.digest('hex');
      if (digest !== entry.sha256) throw new Error('SHA-256 校验失败');

      const staging = join(tempDir, 'staging');
      await mkdir(staging, { recursive: true, mode: 0o700 });
      await this.#extract({ archivePath, destinationDir: staging, entry, signal: attempt.signal });
      for (const file of entry.requiredFiles) {
        const info = await lstat(join(staging, file));
        if (!info.isFile()) throw new Error(`缺少模型文件：${file}`);
      }

      if (signal.aborted) throw new Error('下载已取消。');
      const modelDir = this.getModelDir(entry.id);
      const oldDir = join(this.#root, `.old-${entry.id}-${randomUUID()}`);
      let movedOld = false;
      try {
        await rename(modelDir, oldDir);
        movedOld = true;
      } catch {
        // no previous installation to preserve
      }
      try {
        await rename(staging, modelDir);
      } catch (error) {
        if (movedOld) await rename(oldDir, modelDir).catch(() => {});
        throw error;
      }
      if (movedOld) await rm(oldDir, { recursive: true, force: true });
    } finally {
      signal.removeEventListener('abort', onOuterAbort);
      await rm(tempDir, { recursive: true, force: true });
    }
  }

  #withTimeout<T>(promise: Promise<T>, ms: number, onTimeout: () => void): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        onTimeout();
        reject(new Error('timeout'));
      }, ms);
      promise.then(
        value => {
          clearTimeout(timer);
          resolve(value);
        },
        error => {
          clearTimeout(timer);
          reject(error);
        },
      );
    });
  }

  async #requiredFilesPresent(id: VoiceModelId): Promise<boolean> {
    const entry = this.#manifest[id];
    try {
      for (const file of entry.requiredFiles) {
        const info = await lstat(join(this.getModelDir(id), file));
        if (!info.isFile()) return false;
      }
      return true;
    } catch {
      return false;
    }
  }

  #update(
    id: VoiceModelId,
    patch: Partial<VoiceModelRuntimeState>,
    onProgress?: (state: VoiceModelRuntimeState) => void,
  ): void {
    this.#states[id] = { ...this.#states[id], ...patch };
    onProgress?.({ ...this.#states[id] });
  }

  #reset(id: VoiceModelId): void {
    this.#states[id] = initialState(id, this.#manifest[id].sizeBytes);
  }

  async #cleanupTemps(id: VoiceModelId, prefixes = ['.tmp-']): Promise<void> {
    let entries;
    try {
      entries = await readdir(this.#root, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      if (!prefixes.some(prefix => entry.name.startsWith(`${prefix}${id}-`))) continue;
      await rm(join(this.#root, entry.name), { recursive: true, force: true });
    }
  }
}
