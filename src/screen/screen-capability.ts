import { randomUUID } from 'node:crypto';
import { lstat, mkdir, open, realpath, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { UserError } from '../storage/domain.ts';
import type { AgentEvent } from '../storage/domain.ts';
import { eventSchema } from '../storage/domain.ts';
import type { AgentStoredEvent, AgentTurn, PromptImage } from '../core/agent-contract.ts';
import { MAX_IMAGE_BYTES } from '../core/agent-contract.ts';
import type { CapabilityAdapter, CapabilityOutcome, CapabilityPreparedAttachments, CapabilityRun, CapabilitySession } from '../core/capability-hub.ts';
import {
  captureScreenInputSchema,
  stagedImageSourceSchema,
  stagedImageViewSchema,
  type CaptureScreenInput,
  type ScreenOsPort,
  type ScreenPermissionStatus,
  type ScreenSettings,
  type ScreenSettingsPatch,
  type StagedImageSource,
  type StagedImageView,
  type ScreenWindowSource,
} from './screen-contract.ts';
import type { ScreenPreferences } from './screen-preferences.ts';
import { mapDesktopError, type DesktopOsPort } from '../desktop/desktop-os-port.ts';

type ImageMimeType = StagedImageView['mimeType'];
type ImageThumbnail = { bytes: Buffer; mimeType: ImageMimeType };
type StagedEntry = { view: StagedImageView; bytes: Buffer; stagedAt: number; auto?: true };
type PendingConsumption = {
  sessionId: string;
  files: Array<{ path: string; ino: bigint; ctimeNs: bigint }>;
  entries: Map<string, StagedEntry>;
};

const imageTypes = new Set<ImageMimeType>(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);

function detectImageMime(bytes: Buffer): ImageMimeType | null {
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return 'image/png';
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes.length >= 6) {
    const signature = bytes.subarray(0, 6).toString('ascii');
    if (signature === 'GIF87a' || signature === 'GIF89a') return 'image/gif';
  }
  if (bytes.length >= 12 && bytes.subarray(0, 4).toString('ascii') === 'RIFF'
    && bytes.subarray(8, 12).toString('ascii') === 'WEBP') return 'image/webp';
  return null;
}

function label(value: string) {
  const normalized = value.replace(/\s+/g, ' ').trim();
  if (!normalized) throw new UserError('图片名称不能为空。');
  return normalized.slice(0, 200);
}

function extensionFor(mimeType: ImageMimeType) {
  return {
    'image/png': 'png',
    'image/jpeg': 'jpg',
    'image/gif': 'gif',
    'image/webp': 'webp',
  }[mimeType];
}

async function readMagic(file: string) {
  const handle = await open(file, 'r');
  try {
    const bytes = Buffer.alloc(12);
    const { bytesRead } = await handle.read(bytes, 0, bytes.length, 0);
    return bytes.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}

export interface ScreenCapabilityOptions {
  port?: ScreenOsPort;
  /** ScreenCaptureKit-first desktop port; absent on hosts without the native helper. */
  desktop?: DesktopOsPort | null;
  preferences: ScreenPreferences;
  createThumbnail?: (bytes: Buffer, mimeType: ImageMimeType) => Promise<ImageThumbnail | null>;
  stagedTtlMs?: number;
}

const defaultStagedTtlMs = 30 * 60 * 1000;

export class ScreenCapability implements CapabilityAdapter {
  readonly id = 'screen';
  readonly preferences: ScreenPreferences;
  readonly #port: ScreenOsPort;
  readonly #desktop: DesktopOsPort | null;
  readonly #staged = new Map<string, StagedEntry>();
  readonly #pending = new Map<string, PendingConsumption>();
  // Run 已消费但尚未结算的附件事件：只有 succeeded 的 Run 才能把它落库。
  readonly #runEvents = new Map<string, { sessionId: string; event: AgentEvent }>();
  // One lock per Run: consume/restore must never interleave their disk writes.
  // 队列锁按 Run 串行化；测试也要能确认队尾会被回收，因此保持 TS private。
  private readonly locks = new Map<string, Promise<unknown>>();
  readonly #createThumbnail?: ScreenCapabilityOptions['createThumbnail'];
  readonly #stagedTtlMs: number;
  #cleanupTimer: ReturnType<typeof setInterval> | null = null;

  constructor(input: ScreenCapabilityOptions) {
    this.#port = input.port ?? {
      getPermissionStatus: () => 'unknown',
      openPermissionSettings: async () => {},
      listWindows: async () => [],
      captureCursorDisplay: async () => { throw new UserError('屏幕捕获服务不可用。', 503); },
      captureWindow: async () => { throw new UserError('屏幕捕获服务不可用。', 503); },
    };
    this.preferences = input.preferences;
    this.#desktop = input.desktop ?? null;
    this.#createThumbnail = input.createThumbnail;
    this.#stagedTtlMs = input.stagedTtlMs ?? defaultStagedTtlMs;
    if (this.#stagedTtlMs > 0) {
      this.#cleanupTimer = setInterval(() => this.#evictExpired(), this.#stagedTtlMs);
      this.#cleanupTimer.unref?.();
    }
  }

  async stageCapture(input: CaptureScreenInput): Promise<StagedImageView> {
    const capture = captureScreenInputSchema.parse(input);
    const result = capture.mode === 'cursor-display'
      ? await this.#port.captureCursorDisplay()
      : await this.#port.captureWindow(capture.sourceId);
    const mimeType = detectImageMime(result.png);
    if (mimeType !== 'image/png') throw new UserError('看屏服务没有返回有效 PNG。', 502);
    return this.#stage(capture.mode === 'cursor-display' ? 'screen' : 'window', result.label, result.png);
  }

  /**
   * One independent frame grab, decoupled from submit callbacks so the future voice
   * annotation canvas can reuse it. ScreenCaptureKit first, Electron captive path otherwise.
   */
  async captureSingleFrame(input: { excludePid?: number; maxLongEdge?: number; windowId?: number } = {}): Promise<{
    image: PromptImage;
    appName: string | null;
    windowTitle: string | null;
    windowId: number | null;
  }> {
    if (this.#desktop) {
      try {
        const shot = await this.#desktop.captureScreen({
          ...(input.windowId ? { target: 'window' as const, windowId: input.windowId } : { target: 'frontmost_window' as const }),
          ...(input.excludePid ? { excludePid: input.excludePid } : {}),
          maxLongEdge: input.maxLongEdge ?? 1600,
          format: 'jpeg',
        });
        return {
          image: { data: shot.dataBase64, mimeType: shot.mimeType },
          appName: shot.appName,
          windowTitle: shot.windowTitle,
          windowId: shot.windowId,
        };
      } catch (error) {
        const mapped = mapDesktopError(error);
        // macOS <14 or a sleeping helper falls back; permission and real failures must not.
        if (input.windowId || (mapped.code !== 'unsupported_os' && mapped.code !== 'helper_unavailable')) throw mapped;
      }
    }
    if (input.windowId) throw new UserError('无法确认原窗口，未抓取画面。', 409);
    const fallback = await this.#port.captureCursorDisplay();
    const mimeType = detectImageMime(fallback.png);
    if (mimeType !== 'image/png') throw new UserError('看屏服务没有返回有效 PNG。', 502);
    return { image: { data: fallback.png.toString('base64'), mimeType }, appName: null, windowTitle: null, windowId: null };
  }

  /** Auto-capture frames live only in memory: never staged as a task file, never persisted. */
  async stageEphemeralAutoFrame(image: PromptImage): Promise<StagedImageView> {
    const bytes = Buffer.from(image.data, 'base64');
    return this.#stage('screen', '自动看屏', bytes, true);
  }

  getSettings(): Promise<ScreenSettings> {
    return this.preferences.load();
  }

  setSettings(input: ScreenSettingsPatch): Promise<ScreenSettings> {
    return this.preferences.set(input);
  }

  getPermissionStatus(): ScreenPermissionStatus | Promise<ScreenPermissionStatus> {
    return this.#port.getPermissionStatus();
  }

  openPermissionSettings(): Promise<void> {
    return this.#port.openPermissionSettings();
  }

  listWindows(): Promise<ScreenWindowSource[]> {
    return this.#port.listWindows();
  }

  async stageRawImage(input: {
    source: StagedImageSource;
    label: string;
    mimeType?: string;
    bytes: Buffer;
  }): Promise<StagedImageView> {
    const source = stagedImageSourceSchema.parse(input.source);
    if (input.mimeType !== undefined && !imageTypes.has(input.mimeType as ImageMimeType)) {
      throw new UserError('不支持的图片格式。', 415);
    }
    return this.#stage(source, input.label, input.bytes);
  }

  listStaged(): StagedImageView[] {
    this.#evictExpired();
    return [...this.#staged.values()].map(entry => ({ ...entry.view }));
  }

  getStaged(ids: string[]): StagedImageView[] {
    const staged = this.listStaged();
    return ids.map(id => {
      const image = staged.find(item => item.id === id);
      if (!image) throw new UserError('暂存图片不存在或已被发送。', 404);
      return image;
    });
  }

  /** Handoff adoption: keep the requested ids, discard the caller's obsolete ones. */
  adopt(ids: string[], discardIds: string[]): StagedImageView[] {
    const images = this.getStaged(ids);
    const stagedIds = new Set(this.listStaged().map(image => image.id));
    const obsolete = [...new Set(discardIds)].filter(id => !ids.includes(id) && stagedIds.has(id));
    for (const id of obsolete) this.discard(id);
    return images;
  }

  discard(id: string): void {
    if (!this.#staged.delete(id)) throw new UserError('暂存图片不存在或已被发送。', 404);
  }

  async consumeForRun(
    run: CapabilityRun,
    ids: string[],
    options: { ephemeral: boolean },
  ): Promise<{ images: PromptImage[]; event: AgentEvent; ephemeral: boolean }> {
    return this.#serialize(run.runId, () => this.#consume(run, ids, options));
  }

  async #consume(
    run: CapabilityRun,
    ids: string[],
    options: { ephemeral: boolean },
  ): Promise<{ images: PromptImage[]; event: AgentEvent; ephemeral: boolean }> {
    if (run.signal.aborted) throw new UserError('本次请求已停止。', 409);
    this.#evictExpired();
    if (!run.active()) throw new UserError('当前任务已结束。', 409);
    if (!ids.length) throw new UserError('至少需要一张暂存图片。', 400);
    if (new Set(ids).size !== ids.length) throw new UserError('暂存图片编号不能重复。', 400);
    if (this.#pending.has(run.runId)) throw new UserError('本轮图片已经消费。', 409);

    const entries = new Map<string, StagedEntry>();
    for (const id of ids) {
      const entry = this.#staged.get(id);
      if (!entry) throw new UserError('有暂存图片不存在或已被发送，请重新添加后重试。', 404);
      entries.set(id, entry);
    }
    // 自动看屏帧强制整轮纯内存，无论用户是否开启 ephemeral 设置。
    const ephemeral = options.ephemeral || [...entries.values()].some(entry => entry.auto === true);

    const attachments = [...entries.values()].map(({ view }) => ({
      id: view.id,
      source: view.source,
      label: view.label,
      mimeType: view.mimeType,
      path: ephemeral ? null : `screen-${view.id}.${extensionFor(view.mimeType)}`,
      ephemeral,
    }));
    const event = eventSchema.parse({
      kind: 'status',
      text: `已附带 ${attachments.length} 张图片。`,
      exitCode: null,
      screenAttachments: attachments,
    });
    const images: PromptImage[] = [...entries.values()].map(({ view, bytes }) => ({
      data: bytes.toString('base64'),
      mimeType: view.mimeType,
    }));
    const files: Array<{ path: string; ino: bigint; ctimeNs: bigint }> = [];
    // Claim staged entries synchronously before any await so concurrent runs cannot double-consume the same image.
    for (const id of ids) this.#staged.delete(id);
    this.#pending.set(run.runId, { sessionId: run.session.sessionId, files, entries });

    if (!ephemeral) {
      try {
        await mkdir(run.session.directory, { recursive: true, mode: 0o700 });
        for (const attachment of attachments) {
          const file = join(run.session.directory, attachment.path!);
          const temporary = `${file}.${randomUUID()}.tmp`;
          await writeFile(temporary, entries.get(attachment.id)!.bytes, { flag: 'wx', mode: 0o600 });
          const tempInfo = await stat(temporary, { bigint: true });
          files.push({ path: temporary, ino: tempInfo.ino, ctimeNs: tempInfo.ctimeNs });
          await rename(temporary, file);
          const finalInfo = await stat(file, { bigint: true });
          const tracked = files.at(-1)!;
          tracked.path = file;
          tracked.ino = finalInfo.ino;
          tracked.ctimeNs = finalInfo.ctimeNs;
          this.#supersedePendingPath(run.runId, file);
        }
      } catch (error) {
        await this.#restorePending(run.runId);
        throw error;
      }
    }

    if (run.signal.aborted || !run.active()) {
      // Aborted while writing: undo this Run's files here, inside the lock, so nothing is orphaned.
      await this.#restorePending(run.runId);
      throw new UserError('本次请求已停止。', 409);
    }

    this.#runEvents.set(run.runId, { sessionId: run.session.sessionId, event });
    return { images, event, ephemeral };
  }

  async prepareRunAttachments(
    run: CapabilityRun,
    attachmentIds: string[],
    options: { ephemeral?: boolean } = {},
  ): Promise<CapabilityPreparedAttachments | null> {
    this.#evictExpired();
    // Return null when none of the ids are staged images so other capabilities can claim them.
    if (!attachmentIds.some(id => this.#staged.has(id))) return null;
    const ephemeral = options.ephemeral ?? (await this.preferences.load()).ephemeral;
    const consumed = await this.consumeForRun(run, attachmentIds, { ephemeral });
    return { images: consumed.images, event: consumed.event, ephemeral: consumed.ephemeral, consumedIds: [...attachmentIds] };
  }

  commitRunAttachments(runId: string): AgentEvent | null {
    const settled = this.#runEvents.get(runId) ?? null;
    if (!settled) return null;
    this.#runEvents.delete(runId);
    this.#pending.delete(runId);
    return settled.event;
  }

  async rollbackRunAttachments(runId: string): Promise<void> {
    this.#runEvents.delete(runId);
    await this.restoreOnAbort(runId);
  }

  restoreOnAbort(runId: string): Promise<void> {
    return this.#serialize(runId, () => this.#restorePending(runId));
  }

  #supersedePendingPath(ownerRunId: string, file: string): void {
    for (const [otherRunId, other] of this.#pending) {
      if (otherRunId === ownerRunId) continue;
      const remaining = other.files.filter(tracked => tracked.path !== file);
      if (remaining.length === other.files.length) continue;
      other.files = remaining;
      if (!other.files.length && !other.entries.size) this.#pending.delete(otherRunId);
    }
  }

  async #restorePending(runId: string): Promise<void> {
    this.#runEvents.delete(runId);
    const pending = this.#pending.get(runId);
    if (!pending) return;
    const results = await Promise.allSettled(pending.files.map(async tracked => {
      let info;
      try { info = await stat(tracked.path, { bigint: true }); }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
        throw error;
      }
      // A different regular file (even if the filesystem reused the same inode, e.g. ext4)
      // means ours is already gone and replaced.
      if (info.isFile() && (info.ino !== tracked.ino || info.ctimeNs !== tracked.ctimeNs)) return;
      await unlink(tracked.path);
    }));
    const failed = results.flatMap((result, index) => result.status === 'rejected' ? [pending.files[index]!] : []);
    if (failed.length) {
      // Keep only failed files for a later cleanup retry; the user can already retry the images.
      for (const [id, entry] of pending.entries) this.#staged.set(id, entry);
      pending.entries.clear();
      pending.files = failed;
      throw new UserError('图片文件清理失败，请重试。', 500);
    }
    for (const [id, entry] of pending.entries) this.#staged.set(id, entry);
    this.#pending.delete(runId);
  }

  async commit(runId: string): Promise<void> {
    this.#pending.delete(runId);
  }

  async execute(_run: CapabilityRun, _payload: unknown): Promise<CapabilityOutcome> {
    throw new UserError('看屏图片由用户主动暂存，不通过 Agent 外部动作执行。', 400);
  }

  formatContextPrompt(_context: unknown): string | null {
    return null;
  }

  async captureMilestone(_run: CapabilityRun, _reason: 'delivery' | 'user_input'): Promise<AgentEvent | null> {
    return null;
  }

  async resolveArtifactPath(input: {
    session: CapabilitySession;
    event: AgentStoredEvent;
    path: string;
  }): Promise<string | null> {
    if (!input.event.screenAttachments) return null;
    if (input.event.agentId !== input.session.sessionId) {
      throw new UserError('该看屏产物不属于当前任务。', 403);
    }
    const attachment = input.event.screenAttachments.find(item => item.path === input.path);
    if (!attachment?.path) throw new UserError('该看屏产物未登记在当前任务事件中。', 403);
    if (isAbsolute(attachment.path) || attachment.path.split(/[\\/]/).includes('..')
      || attachment.path !== resolve('/', attachment.path).slice(1)
      || !/^screen-[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.(png|jpg|gif|webp)$/i.test(attachment.path)) {
      throw new UserError('看屏产物路径无效。', 403);
    }

    let root: string;
    let fileInfo;
    try {
      root = await realpath(input.session.directory);
      fileInfo = await lstat(join(root, attachment.path));
    } catch {
      throw new UserError('看屏产物不存在或不可读取。', 404);
    }
    if (!fileInfo.isFile() || fileInfo.isSymbolicLink()) {
      throw new UserError('看屏产物不是任务目录内的普通文件。', 403);
    }

    let file: string;
    try {
      file = await realpath(join(root, attachment.path));
    } catch {
      throw new UserError('看屏产物不存在或不可读取。', 404);
    }
    const ownedPath = relative(root, file);
    if (!ownedPath || ownedPath === '..' || ownedPath.startsWith(`..${'/'}`)
      || ownedPath.startsWith(`..${'\\'}`) || isAbsolute(ownedPath)) {
      throw new UserError('看屏产物超出任务目录。', 403);
    }
    const info = await stat(file);
    if (!info.isFile()) throw new UserError('看屏产物不是普通文件。', 403);
    if (info.size > MAX_IMAGE_BYTES) throw new UserError('看屏产物超过 32 MiB 大小限制。', 413);
    const detected = detectImageMime(await readMagic(file));
    if (!detected || detected !== attachment.mimeType) {
      throw new UserError('看屏产物内容与登记格式不符。', 403);
    }
    return file;
  }

  isOutcomeUncertain(_run: AgentTurn | null | undefined, _events: AgentStoredEvent[] | undefined): boolean {
    return false;
  }

  async cleanupSession(sessionId: string): Promise<void> {
    for (const [runId, pending] of this.#pending) {
      if (pending.sessionId === sessionId) await this.restoreOnAbort(runId);
    }
    for (const [runId, settled] of this.#runEvents) {
      if (settled.sessionId === sessionId) this.#runEvents.delete(runId);
    }
  }

  async #stage(source: StagedImageSource, rawLabel: string, bytes: Buffer, auto = false): Promise<StagedImageView> {
    this.#evictExpired();
    if (!Buffer.isBuffer(bytes) || bytes.length === 0) throw new UserError('图片内容为空。', 415);
    if (bytes.length > MAX_IMAGE_BYTES) throw new UserError('单张图片超过 32 MiB 大小限制。', 413);
    const detected = detectImageMime(bytes);
    if (!detected) throw new UserError('图片内容与声明格式不符。', 415);
    let previewBytes = bytes;
    let previewMime: ImageMimeType = detected;
    if (this.#createThumbnail) {
      const thumbnail = await this.#createThumbnail(bytes, detected).catch(() => null);
      const thumbnailMime = thumbnail ? detectImageMime(thumbnail.bytes) : null;
      if (thumbnail && thumbnailMime) {
        previewBytes = thumbnail.bytes;
        previewMime = thumbnailMime;
      }
    }
    const view = stagedImageViewSchema.parse({
      id: randomUUID(),
      source,
      label: label(rawLabel),
      mimeType: detected,
      previewDataUrl: `data:${previewMime};base64,${previewBytes.toString('base64')}`,
      byteLength: bytes.length,
    });
    this.#staged.set(view.id, { view, bytes: Buffer.from(bytes), stagedAt: Date.now(), ...(auto ? { auto: true as const } : {}) });
    return { ...view };
  }

  #evictExpired(now = Date.now()): void {
    if (this.#stagedTtlMs <= 0) return;
    for (const [id, entry] of this.#staged) {
      if (now - entry.stagedAt >= this.#stagedTtlMs) this.#staged.delete(id);
    }
  }

  #serialize<T>(runId: string, task: () => Promise<T>): Promise<T> {
    const previous = this.locks.get(runId) ?? Promise.resolve();
    const next = previous.then(task, task);
    const tail = next.catch(() => {});
    this.locks.set(runId, tail);
    // 队尾按身份回收：若期间已有后继任务把同一个 Run 重新入队，就不能删掉它的锁。
    void tail.then(() => {
      if (this.locks.get(runId) === tail) this.locks.delete(runId);
    });
    return next;
  }

  dispose(): void {
    this.#stopCleanupTimer();
    this.#staged.clear();
  }

  shutdown(): void {
    this.dispose();
    this.#runEvents.clear();
    for (const pending of this.#pending.values()) {
      for (const file of pending.files) void unlink(file.path).catch(() => {});
    }
    this.#pending.clear();
  }

  #stopCleanupTimer(): void {
    if (this.#cleanupTimer !== null) {
      clearInterval(this.#cleanupTimer);
      this.#cleanupTimer = null;
    }
  }
}
