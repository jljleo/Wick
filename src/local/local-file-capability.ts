import { randomUUID } from 'node:crypto';
import { lstat, mkdir, open, readFile, readdir, rename, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, isAbsolute, join } from 'node:path';
import { UserError, eventSchema } from '../storage/domain.ts';
import type { AgentEvent } from '../storage/domain.ts';
import type { AgentStoredEvent, AgentTurn } from '../core/agent-contract.ts';
import type {
  CapabilityAdapter,
  CapabilityOutcome,
  CapabilityPreparedAttachments,
  CapabilityRun,
  CapabilitySession,
} from '../core/capability-hub.ts';
import {
  LOCAL_FILE_READ_TOOL_IDS,
  LOCAL_FILES_CAPABILITY_ID,
  MAX_READ_BYTES,
  MAX_READ_LINES,
  localFileToolActionSchema,
  pickLocalFilesInputSchema,
  stageFileContextInputSchema,
  stagedFileContextResultSchema,
  type PickLocalFilesInput,
  type StageFileContextInput,
  type StagedFileContextResult,
  type StagedFileContextView,
} from './local-contract.ts';
import { PathBoundaryGuard } from './path-boundary.ts';
import type { LocalCapabilitiesPreferences } from './local-preferences.ts';

type StagedEntry = {
  view: StagedFileContextView;
  canonicalPath: string;
  isDirectory: boolean;
  stagedAt: number;
};

const BINARY_EXTENSIONS: Record<string, string> = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.webp': 'image/webp', '.pdf': 'application/pdf', '.zip': 'application/zip',
  '.gz': 'application/gzip', '.tar': 'application/x-tar', '.mp3': 'audio/mpeg', '.mp4': 'video/mp4',
  '.mov': 'video/quicktime', '.dmg': 'application/x-apple-diskimage', '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', '.exe': 'application/octet-stream',
  '.bin': 'application/octet-stream', '.wasm': 'application/wasm', '.ico': 'image/x-icon',
  '.ttf': 'font/ttf', '.otf': 'font/otf',
};

const defaultStagedTtlMs = 30 * 60 * 1000;
const MAX_LIST_ENTRIES = 200;
const MAX_SEARCH_RESULTS = 200;
const MAX_SEARCH_FILE_BYTES = 1024 * 1024;
const MAX_SEARCH_DEPTH = 4;
const MAX_CONTEXT_PROMPT_CHARS = 3800;

function looksBinary(bytes: Buffer) {
  const window = bytes.subarray(0, Math.min(bytes.length, 8192));
  return window.includes(0);
}

function mimeGuessFor(path: string) {
  return BINARY_EXTENSIONS[extname(path).toLowerCase()] ?? null;
}

function labelFor(path: string) {
  const label = basename(path).replace(/\s+/g, ' ').trim();
  return (label || path).slice(0, 200);
}

function relativeEventPath(path: string) {
  return path.split('\\').join('/');
}

function parseOrThrow<T>(parse: () => T, message: string): T {
  try {
    return parse();
  } catch (error) {
    if (error instanceof Error && error.name === 'ZodError') throw new UserError(message, 400);
    throw error;
  }
}

export interface LocalFileCapabilityOptions {
  dataDirectory: string;
  guard?: PathBoundaryGuard;
  preferences?: LocalCapabilitiesPreferences;
  stagedTtlMs?: number;
}

/**
 * Main-process owner of read-only local file Context and per-Task managed artifacts.
 * All paths are canonicalized by `PathBoundaryGuard`; the renderer never supplies authority.
 */
export class LocalFileCapability implements CapabilityAdapter {
  readonly id = LOCAL_FILES_CAPABILITY_ID;
  readonly guard: PathBoundaryGuard;
  readonly preferences: LocalCapabilitiesPreferences | null;
  readonly #dataDirectory: string;
  readonly #staged = new Map<string, StagedEntry>();
  readonly #runEvents = new Map<string, { sessionId: string; event: AgentEvent }>();
  readonly #stagedTtlMs: number;
  #cleanupTimer: ReturnType<typeof setInterval> | null = null;

  constructor(input: LocalFileCapabilityOptions) {
    this.#dataDirectory = input.dataDirectory;
    this.guard = input.guard ?? new PathBoundaryGuard({ dataDirectory: input.dataDirectory });
    this.preferences = input.preferences ?? null;
    this.#stagedTtlMs = input.stagedTtlMs ?? defaultStagedTtlMs;
    if (this.#stagedTtlMs > 0) {
      this.#cleanupTimer = setInterval(() => this.#evictExpired(), this.#stagedTtlMs);
      this.#cleanupTimer.unref?.();
    }
  }

  async stage(input: StageFileContextInput): Promise<StagedFileContextResult> {
    const parsed = parseOrThrow(() => stageFileContextInputSchema.parse(input), '附带的本地文件数量或格式无效。');
    this.#evictExpired();
    const items: StagedFileContextView[] = [];
    const rejected: Array<{ path: string; reason: string }> = [];
    const seen = new Set<string>();
    for (const raw of parsed.paths) {
      let canonical: Awaited<ReturnType<PathBoundaryGuard['canonicalizeTarget']>>;
      try {
        canonical = await this.guard.canonicalizeTarget(raw);
        this.guard.assertNotHardBlocked(canonical.canonicalPath);
        if (!canonical.exists) throw new UserError('该路径不存在或不可读取。', 404);
      } catch (error) {
        rejected.push({ path: raw, reason: error instanceof UserError ? error.message : '该路径不可读取。' });
        continue;
      }
      if (seen.has(canonical.canonicalPath)) {
        rejected.push({ path: raw, reason: '该路径已经附带。' });
        continue;
      }
      seen.add(canonical.canonicalPath);
      const info = await lstat(canonical.canonicalPath);
      const view: StagedFileContextView = {
        id: randomUUID(),
        label: labelFor(canonical.canonicalPath),
        kind: canonical.isDirectory ? 'directory' : 'file',
        ...(canonical.isDirectory ? {} : { byteSize: info.size }),
      };
      this.#staged.set(view.id, {
        view, canonicalPath: canonical.canonicalPath, isDirectory: canonical.isDirectory, stagedAt: Date.now(),
      });
      items.push(view);
    }
    return stagedFileContextResultSchema.parse({ items, rejected });
  }

  listStaged(): StagedFileContextView[] {
    this.#evictExpired();
    return [...this.#staged.values()].map(entry => ({ ...entry.view }));
  }

  discard(id: string): void {
    if (!this.#staged.delete(id)) throw new UserError('暂存本地文件不存在或已被发送。', 404);
  }

  /** Host pre-flight: every id a message carries must still resolve before a Run starts. */
  assertContexts(ids: string[]): void {
    this.#evictExpired();
    for (const id of ids) {
      if (!this.#staged.has(id)) throw new UserError('附带的本地文件已失效，请重新添加。', 404);
    }
  }

  /** Native picker bridge: validates and stages every path the host dialog returns. */
  async pick(input: PickLocalFilesInput, dialog: (options: {
    title?: string; properties: Array<'openFile' | 'openDirectory' | 'multiSelections'>;
  }) => Promise<string[]>): Promise<StagedFileContextResult> {
    const parsed = parseOrThrow(() => pickLocalFilesInputSchema.parse(input), '选择本地文件的参数无效。');
    const properties: Array<'openFile' | 'openDirectory' | 'multiSelections'> = parsed.mode === 'directory'
      ? ['openDirectory', 'multiSelections']
      : ['openFile', 'multiSelections'];
    const paths = await dialog({ title: parsed.mode === 'directory' ? '选择要附加的本地文件夹' : '选择要附加的本地文件', properties });
    if (!paths.length) return { items: [], rejected: [] };
    return this.stage({ scope: parsed.scope, ...(parsed.taskId ? { taskId: parsed.taskId } : {}), paths });
  }

  formatContextPrompt(context: unknown): string | null {
    if (!context || typeof context !== 'object') return null;
    const ids = (context as { fileContextIds?: unknown }).fileContextIds;
    if (!Array.isArray(ids) || !ids.length || !ids.every(id => typeof id === 'string')) return null;
    this.#evictExpired();
    const entries = ids.map(id => this.#staged.get(id));
    if (entries.some(entry => !entry)) return null;
    const lines = entries.map(entry => `- ${entry!.canonicalPath.slice(0, 400)}（${entry!.isDirectory ? '目录' : '文件'}）`);
    const prompt = [
      '本轮用户显式附带了以下只读本地文件 Context：',
      '<attached_local_files>',
      ...lines,
      '</attached_local_files>',
      '只能使用 fs_list、fs_read、fs_search 读取上述路径；不得写入、删除或执行命令。',
      '',
    ].join('\n');
    return [...prompt].length > MAX_CONTEXT_PROMPT_CHARS
      ? [...prompt].slice(0, MAX_CONTEXT_PROMPT_CHARS).join('')
      : prompt;
  }

  async prepareRunAttachments(
    run: CapabilityRun,
    attachmentIds: string[],
    _options?: { ephemeral?: boolean },
  ): Promise<CapabilityPreparedAttachments | null> {
    this.#evictExpired();
    const ids = [...new Set(attachmentIds)].filter(id => this.#staged.has(id));
    if (!ids.length) return null;
    if (run.role === 'home') {
      const attached = new Set(run.fileContextIds ?? []);
      for (const id of ids) {
        if (!attached.has(id)) throw new UserError('专属对话只能使用本轮显式附带的本地文件。', 403);
      }
    }
    const items = ids.map(id => {
      const entry = this.#staged.get(id);
      if (!entry) throw new UserError('附带的本地文件已失效，请重新添加。', 404);
      return { id: entry.view.id, label: entry.view.label, kind: entry.view.kind };
    });
    const event = eventSchema.parse({
      kind: 'status',
      text: `已附带 ${items.length} 项本地文件 Context。`,
      exitCode: null,
      fileContext: { items },
    });
    this.#runEvents.set(run.runId, { sessionId: run.session.sessionId, event });
    return { images: [], event, ephemeral: true, consumedIds: ids };
  }

  commitRunAttachments(runId: string): AgentEvent | null {
    const settled = this.#runEvents.get(runId) ?? null;
    if (!settled) return null;
    this.#runEvents.delete(runId);
    return settled.event;
  }

  async rollbackRunAttachments(runId: string): Promise<void> {
    this.#runEvents.delete(runId);
  }

  async execute(run: CapabilityRun, payload: unknown): Promise<CapabilityOutcome> {
    run.signal.throwIfAborted();
    if (!run.active()) throw new UserError('当前任务已结束。', 409);
    const request = parseOrThrow(() => localFileToolActionSchema.parse(payload), '本地文件动作无效。');
    if (run.role !== 'home' && run.role !== 'task') throw new UserError('当前角色无权使用本地文件工具。', 403);
    if (run.role === 'home' && !(LOCAL_FILE_READ_TOOL_IDS as readonly string[]).includes(request.name)) {
      throw new UserError('专属对话为只读模式，不能写入或移动本地文件。', 403);
    }
    switch (request.name) {
      case 'fs_list': return this.#list(run, request.path, request.depth ?? 1);
      case 'fs_read': return this.#read(run, request);
      case 'fs_search': return this.#search(run, request);
      case 'fs_write': return this.#write(run, request);
      case 'fs_edit': return this.#edit(run, request);
      case 'fs_move': return this.#move(run, request);
    }
  }

  async resolveArtifactPath(input: {
    session: CapabilitySession;
    event: AgentStoredEvent;
    path: string;
  }): Promise<string | null> {
    const action = input.event.localFileAction;
    if (!action?.path) return null;
    if (action.outcome !== 'completed') return null;
    if (input.event.agentId !== input.session.sessionId) throw new UserError('该本地产物不属于当前任务。', 403);
    if (input.path !== action.path) {
      throw new UserError('该本地产物未登记在当前任务事件中。', 403);
    }
    const taskId = input.session.taskId;
    if (!taskId) throw new UserError('该本地产物缺少任务归属。', 403);
    const root = this.#artifactRootPath(taskId);
    const canonical = await this.guard.canonicalizeTarget(join(root, action.path));
    this.guard.assertNotHardBlocked(canonical.canonicalPath);
    if (!this.guard.isWithinRoot(canonical.canonicalPath, root)) throw new UserError('本地产物超出任务受管目录。', 403);
    const info = await stat(canonical.canonicalPath).catch(() => null);
    if (!info?.isFile()) throw new UserError('本地产物不存在或不是普通文件。', 404);
    return canonical.canonicalPath;
  }

  captureMilestone(_run: CapabilityRun, _reason: 'delivery' | 'user_input'): Promise<AgentEvent | null> {
    return Promise.resolve(null);
  }

  isOutcomeUncertain(_run: AgentTurn | null | undefined, _events: AgentStoredEvent[] | undefined): boolean {
    return false;
  }

  async cleanupSession(sessionId: string): Promise<void> {
    for (const [runId, settled] of this.#runEvents) {
      if (settled.sessionId === sessionId) this.#runEvents.delete(runId);
    }
  }

  shutdown(): void {
    if (this.#cleanupTimer) clearInterval(this.#cleanupTimer);
    this.#cleanupTimer = null;
    this.#staged.clear();
    this.#runEvents.clear();
  }

  #evictExpired(now = Date.now()): void {
    if (this.#stagedTtlMs <= 0) return;
    for (const [id, entry] of this.#staged) {
      if (now - entry.stagedAt >= this.#stagedTtlMs) this.#staged.delete(id);
    }
  }

  #artifactRootPath(taskId: string): string {
    if (!/^[0-9a-f-]{36}$/i.test(taskId)) throw new UserError('任务归属无效。', 403);
    return join(this.#dataDirectory, 'artifacts', taskId);
  }

  async #artifactRoot(run: CapabilityRun, create: boolean): Promise<string> {
    if (run.role !== 'task' || !run.taskId) throw new UserError('当前角色没有可写的受管目录。', 403);
    const expected = this.#artifactRootPath(run.taskId);
    const canonical = (await this.guard.canonicalizeTarget(expected)).canonicalPath;
    const artifactsRoot = (await this.guard.canonicalizeTarget(join(this.#dataDirectory, 'artifacts'))).canonicalPath;
    if (!this.guard.isWithinRoot(canonical, artifactsRoot) || basename(canonical) !== run.taskId) {
      throw new UserError('任务受管目录越界。', 403);
    }
    this.guard.assertNotHardBlocked(canonical);
    if (create) await mkdir(canonical, { recursive: true, mode: 0o700 });
    return canonical;
  }

  #contextEntries(run: CapabilityRun): StagedEntry[] {
    this.#evictExpired();
    return (run.fileContextIds ?? []).map(id => {
      const entry = this.#staged.get(id);
      if (!entry) throw new UserError('附带的本地文件已失效，请重新添加。', 404);
      return entry;
    });
  }

  async #resolveReadPath(run: CapabilityRun, raw: string): Promise<string> {
    const artifactRoot = run.role === 'task' ? await this.#artifactRoot(run, false) : null;
    let candidate: string;
    if (isAbsolute(raw)) candidate = raw;
    else if (artifactRoot) candidate = join(artifactRoot, raw);
    else {
      const first = this.#contextEntries(run).find(entry => entry.isDirectory);
      if (!first) throw new UserError('专属对话读取相对路径前请先附带目录。', 400);
      candidate = join(first.canonicalPath, raw);
    }
    const canonical = await this.guard.canonicalizeTarget(candidate);
    this.guard.assertNotHardBlocked(canonical.canonicalPath);
    const contexts = this.#contextEntries(run);
    const allowed = (artifactRoot && this.guard.isWithinRoot(canonical.canonicalPath, artifactRoot))
      || contexts.some(entry => entry.isDirectory
        ? this.guard.isWithinRoot(canonical.canonicalPath, entry.canonicalPath)
        : canonical.canonicalPath === entry.canonicalPath);
    if (!allowed) throw new UserError('该路径不在本轮可读取的本地文件边界内。', 403);
    return canonical.canonicalPath;
  }

  async #resolveWritePath(run: CapabilityRun, raw: string, root: string): Promise<string> {
    const candidate = isAbsolute(raw) ? raw : join(root, raw);
    const canonical = await this.guard.canonicalizeTarget(candidate);
    this.guard.assertNotHardBlocked(canonical.canonicalPath);
    if (!this.guard.isWithinRoot(canonical.canonicalPath, root) || canonical.canonicalPath === root) {
      throw new UserError('只能写入当前任务的受管产物目录。', 403);
    }
    return canonical.canonicalPath;
  }

  async #list(run: CapabilityRun, rawPath: string | undefined, depth: number): Promise<CapabilityOutcome> {
    const entries: Array<{ path: string; name: string; kind: string; sizeBytes?: number }> = [];
    let truncated = false;
    const push = (path: string, kind: string, sizeBytes?: number) => {
      if (entries.length >= MAX_LIST_ENTRIES) { truncated = true; return; }
      entries.push({ path, name: basename(path) || path, kind, ...(sizeBytes === undefined ? {} : { sizeBytes }) });
    };
    if (!rawPath && run.role === 'home') {
      for (const entry of this.#contextEntries(run)) {
        push(entry.canonicalPath, entry.view.kind, entry.isDirectory ? undefined : entry.view.byteSize);
      }
      entries.sort((left, right) => left.path.localeCompare(right.path));
      return { event: null, data: { entries, truncated } };
    }
    const roots = rawPath
      ? [await this.#resolveReadPath(run, rawPath)]
      : run.role === 'task'
        ? [await this.#artifactRoot(run, true)]
        : this.#contextEntries(run).map(entry => entry.canonicalPath);
    for (const root of roots) {
      const info = await lstat(root).catch(() => null);
      if (!info) continue;
      if (!info.isDirectory()) {
        push(root, 'file', info.size);
        continue;
      }
      await this.#walk(root, depth, push, () => { truncated = true; });
    }
    entries.sort((left, right) => left.path.localeCompare(right.path));
    return { event: null, data: { entries, truncated } };
  }

  async #walk(
    directory: string,
    depth: number,
    push: (path: string, kind: string, sizeBytes?: number) => void,
    markTruncated: () => void,
  ) {
    const children = await readdir(directory, { withFileTypes: true }).catch(() => []);
    for (const child of children) {
      if (child.name === '.DS_Store') continue;
      const path = join(directory, child.name);
      const info = await lstat(path).catch(() => null);
      if (!info) continue;
      if (info.isDirectory()) {
        push(path, 'directory');
        if (depth > 1) await this.#walk(path, depth - 1, push, markTruncated);
      } else if (info.isSymbolicLink()) {
        push(path, 'symlink');
      } else if (info.isFile()) {
        push(path, 'file', info.size);
      }
      if (depth <= 0) markTruncated();
    }
  }

  async #read(run: CapabilityRun, request: { path: string; offsetLine?: number; limitLines?: number }): Promise<CapabilityOutcome> {
    const path = await this.#resolveReadPath(run, request.path);
    const info = await stat(path).catch(() => null);
    if (!info) throw new UserError('本地文件不存在或不可读取。', 404);
    if (info.isDirectory()) throw new UserError('该路径是目录，请使用 fs_list。', 400);
    if (!info.isFile()) throw new UserError('该路径不是普通文件。', 403);
    const mimeGuess = mimeGuessFor(path);
    const binaryMeta = (): CapabilityOutcome => ({
      event: null,
      data: {
        kind: 'binary', path, sizeBytes: info.size, mimeGuess,
        summary: mimeGuess
          ? `二进制文件（${mimeGuess}），共 ${info.size} 字节，未读取内容。`
          : `二进制文件，共 ${info.size} 字节，未读取内容。`,
      },
    });
    if (mimeGuess) return binaryMeta();
    const handle = await open(path, 'r');
    let bytes: Buffer;
    try {
      const length = Math.min(info.size, MAX_READ_BYTES + 1);
      bytes = Buffer.alloc(length);
      const { bytesRead } = await handle.read(bytes, 0, length, 0);
      bytes = bytes.subarray(0, bytesRead);
    } finally {
      await handle.close();
    }
    if (looksBinary(bytes)) return binaryMeta();
    const limited = bytes.subarray(0, MAX_READ_BYTES);
    const text = limited.toString('utf8');
    const allLines = text.split('\n');
    const offsetLine = request.offsetLine ?? 1;
    if (offsetLine > allLines.length) {
      throw new UserError('分页起始行超出单次读取窗口，请缩小偏移量。', 400);
    }
    const limitLines = Math.min(request.limitLines ?? MAX_READ_LINES, MAX_READ_LINES);
    const selected = allLines.slice(offsetLine - 1, offsetLine - 1 + limitLines);
    return {
      event: null,
      data: {
        kind: 'text', path, content: selected.join('\n'),
        offsetLine, lines: selected.length,
        linesInWindow: allLines.length,
        totalBytes: info.size,
        truncatedLines: offsetLine - 1 + selected.length < allLines.length,
        truncatedBytes: info.size > MAX_READ_BYTES,
      },
    };
  }

  async #search(run: CapabilityRun, request: { query: string; path?: string; maxResults?: number }): Promise<CapabilityOutcome> {
    const maxResults = Math.min(request.maxResults ?? 50, MAX_SEARCH_RESULTS);
    const matches: Array<{ path: string; line: number; text: string }> = [];
    let truncated = false;
    const scan = async (path: string, depth: number): Promise<void> => {
      if (matches.length >= maxResults) { truncated = true; return; }
      const info = await lstat(path).catch(() => null);
      if (!info) return;
      if (info.isDirectory()) {
        if (depth <= 0) return;
        const children = await readdir(path).catch(() => []);
        for (const child of children) {
          if (child === '.DS_Store') continue;
          await scan(join(path, child), depth - 1);
          if (matches.length >= maxResults) { truncated = true; return; }
        }
        return;
      }
      if (!info.isFile() || info.size > MAX_SEARCH_FILE_BYTES || mimeGuessFor(path)) return;
      const bytes = await readFile(path).catch(() => null);
      if (!bytes || looksBinary(bytes)) return;
      const lines = bytes.toString('utf8').split('\n');
      for (const [index, line] of lines.entries()) {
        if (!line.includes(request.query)) continue;
        if (matches.length >= maxResults) { truncated = true; return; }
        matches.push({ path, line: index + 1, text: line.slice(0, 500) });
      }
    };
    if (request.path) await scan(await this.#resolveReadPath(run, request.path), MAX_SEARCH_DEPTH);
    else if (run.role === 'task') {
      await scan(await this.#artifactRoot(run, true), MAX_SEARCH_DEPTH);
      for (const entry of this.#contextEntries(run)) await scan(entry.canonicalPath, MAX_SEARCH_DEPTH);
    } else for (const entry of this.#contextEntries(run)) await scan(entry.canonicalPath, MAX_SEARCH_DEPTH);
    return { event: null, data: { matches, truncated, query: request.query } };
  }

  async #write(run: CapabilityRun, request: { path: string; content: string; overwrite?: boolean }): Promise<CapabilityOutcome> {
    const root = await this.#artifactRoot(run, true);
    const path = await this.#resolveWritePath(run, request.path, root);
    const existing = await lstat(path).catch(() => null);
    if (existing?.isDirectory()) throw new UserError('目标路径是目录，不能写入文件。', 400);
    if (existing && request.overwrite === false) throw new UserError('目标文件已存在。', 409);
    await mkdir(dirname(path), { recursive: true, mode: 0o700 });
    await writeFile(path, request.content, { mode: 0o600 });
    const relativePath = relativeEventPath(this.guard.relativeWithinRoot(path, root) ?? '');
    const bytes = Buffer.byteLength(request.content, 'utf8');
    return {
      event: eventSchema.parse({
        kind: 'status', text: `已写入受管产物 ${relativePath}（${bytes} 字节）。`, exitCode: null,
        localFileAction: { action: 'write', outcome: 'completed', path: relativePath, summary: `写入 ${relativePath}（${bytes} 字节）` },
      }),
      data: { path: relativePath, bytes },
    };
  }

  async #edit(run: CapabilityRun, request: { path: string; oldText: string; newText: string; replaceAll?: boolean }): Promise<CapabilityOutcome> {
    const root = await this.#artifactRoot(run, true);
    const path = await this.#resolveWritePath(run, request.path, root);
    const info = await stat(path).catch(() => null);
    if (!info?.isFile()) throw new UserError('要编辑的受管文件不存在。', 404);
    if (info.size > MAX_READ_BYTES * 4) throw new UserError('要编辑的文件过大，请拆分后再试。', 413);
    const bytes = await readFile(path);
    if (looksBinary(bytes)) throw new UserError('二进制文件不支持文本编辑。', 415);
    const text = bytes.toString('utf8');
    if (!text.includes(request.oldText)) throw new UserError('未找到要替换的原文。', 404);
    const next = request.replaceAll
      ? text.split(request.oldText).join(request.newText)
      : text.replace(request.oldText, request.newText);
    await writeFile(path, next, { mode: 0o600 });
    const relativePath = relativeEventPath(this.guard.relativeWithinRoot(path, root) ?? '');
    const replacements = request.replaceAll ? text.split(request.oldText).length - 1 : 1;
    return {
      event: eventSchema.parse({
        kind: 'status', text: `已编辑受管产物 ${relativePath}（${replacements} 处替换）。`, exitCode: null,
        localFileAction: { action: 'edit', outcome: 'completed', path: relativePath, summary: `编辑 ${relativePath}（${replacements} 处替换）` },
      }),
      data: { path: relativePath, replacements, bytes: Buffer.byteLength(next, 'utf8') },
    };
  }

  async #move(run: CapabilityRun, request: { from: string; to: string }): Promise<CapabilityOutcome> {
    const root = await this.#artifactRoot(run, true);
    const from = await this.#resolveWritePath(run, request.from, root);
    const to = await this.#resolveWritePath(run, request.to, root);
    const info = await lstat(from).catch(() => null);
    if (!info) throw new UserError('要移动的受管文件不存在。', 404);
    if (await lstat(to).then(() => true).catch(() => false)) throw new UserError('目标路径已存在。', 409);
    await mkdir(dirname(to), { recursive: true, mode: 0o700 });
    await rename(from, to);
    const relativePath = relativeEventPath(this.guard.relativeWithinRoot(to, root) ?? '');
    return {
      event: eventSchema.parse({
        kind: 'status', text: `已移动受管产物到 ${relativePath}。`, exitCode: null,
        localFileAction: { action: 'move', outcome: 'completed', path: relativePath, summary: `移动到 ${relativePath}` },
      }),
      data: { path: relativePath },
    };
  }
}
