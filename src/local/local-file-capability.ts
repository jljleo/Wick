import { createHash, randomUUID } from 'node:crypto';
import { constants, type Stats } from 'node:fs';
import { lstat, mkdir, open, readFile, readdir, realpath, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, isAbsolute, join } from 'node:path';
import { UserError, eventSchema } from '../storage/domain.ts';
import type { AgentEvent } from '../storage/domain.ts';
import { MAX_IMAGE_BYTES, promptImageMimeSchema, type AgentStoredEvent, type AgentTurn } from '../core/agent-contract.ts';
import type { StagedImageView } from '../screen/screen-contract.ts';
import type {
  CapabilityAdapter,
  CapabilityOutcome,
  CapabilityPreparedAttachments,
  CapabilityRun,
  CapabilitySession,
} from '../core/capability-hub.ts';
import {
  DEFAULT_LOCAL_CAPABILITIES_SETTINGS,
  LOCAL_FILE_READ_TOOL_IDS,
  LOCAL_FILES_CAPABILITY_ID,
  MAX_AUTO_BACKUP_BYTES,
  MAX_READ_BYTES,
  MAX_READ_LINES,
  fileBackupSchema,
  localCapabilitiesStateSchema,
  localFileToolActionSchema,
  pickLocalFilesInputSchema,
  restoreFileBackupResultSchema,
  stageFileContextInputSchema,
  stagedFileContextResultSchema,
  type FileBackup,
  type LocalCapabilitiesState,
  type LocalFileApprovalDecision,
  type LocalFileApprovalRequest,
  type PickLocalFilesInput,
  type PickLocalFilesResult,
  type RestoreFileBackupResult,
  type StageFileContextInput,
  type StagedFileContextResult,
  type StagedFileContextView,
} from './local-contract.ts';
import { PathBoundaryGuard } from './path-boundary.ts';
import { PathPrefixLockManager, type PathLockManager, type PathLockRequest } from './path-lock.ts';
import type { LocalCapabilitiesPreferences } from './local-preferences.ts';

type StagePickedImage = (label: string, bytes: Buffer) => Promise<StagedImageView>;

type StagedEntry = {
  view: StagedFileContextView;
  canonicalPath: string;
  isDirectory: boolean;
  stagedAt: number;
  scope: 'companion' | 'workbench' | 'task';
  taskId: string | null;
};

type WriteTarget = {
  path: string;
  scope: 'artifact' | 'grant';
  /** Artifact root for relative event paths, or the effective Folder Grant root. */
  root: string;
  artifactRoot: string;
};

type ApprovalHandler = (
  run: CapabilityRun,
  request: LocalFileApprovalRequest,
) => Promise<LocalFileApprovalDecision>;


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

async function readPickedImage(path: string, raw: string) {
  const selected = await lstat(raw);
  if (!selected.isFile()) throw new UserError('请选择普通图片文件。');
  if (selected.size > MAX_IMAGE_BYTES) throw new UserError('单张图片超过 32 MiB 大小限制。', 413);
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.dev !== selected.dev || info.ino !== selected.ino
      || info.size !== selected.size || await realpath(path) !== path) {
      throw new UserError('图片已变更，请重新选择。');
    }
    const bytes = Buffer.alloc(info.size + 1);
    const { bytesRead } = await handle.read(bytes, 0, bytes.length, 0);
    if (bytesRead !== info.size) throw new UserError('图片已变更，请重新选择。');
    return bytes.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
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
  pathLocks?: PathLockManager;
  stagedTtlMs?: number;
  /** OS Trash port; `fs_trash` fails closed when it is absent. Never replaced with rm/unlink. */
  trashItem?: (path: string) => Promise<void>;
}

const BACKUP_ID_PATTERN = /^[0-9a-f]{8,64}$/i;

/**
 * Main-process owner of read-only local file Context and per-Task managed artifacts.
 * All paths are canonicalized by `PathBoundaryGuard`; the renderer never supplies authority.
 */
export class LocalFileCapability implements CapabilityAdapter {
  readonly id = LOCAL_FILES_CAPABILITY_ID;
  readonly guard: PathBoundaryGuard;
  readonly preferences: LocalCapabilitiesPreferences | null;
  readonly pathLocks: PathLockManager;
  readonly #dataDirectory: string;
  readonly #staged = new Map<string, StagedEntry>();
  readonly #runEvents = new Map<string, { sessionId: string; event: AgentEvent }>();
  /** Task-scoped Folder Grants live only in memory and die with the Task or the app. */
  readonly #taskGrants = new Map<string, Set<string>>();
  /** File Context ids explicitly attached to a Task Run; commands may read only these. */
  readonly #taskContexts = new Map<string, Set<string>>();
  readonly #stagedTtlMs: number;
  readonly #trashItem: ((path: string) => Promise<void>) | null;
  #approvalHandler: ApprovalHandler | null = null;
  #grantMutations: Promise<unknown> = Promise.resolve();
  #cleanupTimer: ReturnType<typeof setInterval> | null = null;

  constructor(input: LocalFileCapabilityOptions) {
    this.#dataDirectory = input.dataDirectory;
    this.guard = input.guard ?? new PathBoundaryGuard({ dataDirectory: input.dataDirectory });
    this.preferences = input.preferences ?? null;
    this.pathLocks = input.pathLocks ?? new PathPrefixLockManager();
    this.#stagedTtlMs = input.stagedTtlMs ?? defaultStagedTtlMs;
    this.#trashItem = input.trashItem ?? null;
    if (this.#stagedTtlMs > 0) {
      this.#cleanupTimer = setInterval(() => this.#evictExpired(), this.#stagedTtlMs);
      this.#cleanupTimer.unref?.();
    }
  }

  /** Workbench bridges this to `InterventionCoordinator.awaitApproval`; no Electron import here. */
  setApprovalHandler(handler: ApprovalHandler | null): void {
    this.#approvalHandler = handler;
  }


  async stage(input: StageFileContextInput): Promise<StagedFileContextResult> {
    return this.#stage(input);
  }

  async #stage(input: StageFileContextInput, stageImage?: StagePickedImage): Promise<PickLocalFilesResult> {
    const parsed = parseOrThrow(() => stageFileContextInputSchema.parse(input), '附带的本地文件数量或格式无效。');
    this.#evictExpired();
    const items: StagedFileContextView[] = [];
    const images: StagedImageView[] = [];
    const rejected: Array<{ path: string; reason: string }> = [];
    const seen = new Set<string>();
    for (const raw of parsed.paths) {
      try {
        const canonical = await this.guard.canonicalizeTarget(raw);
        this.guard.assertNotHardBlocked(canonical.canonicalPath);
        if (!canonical.exists) throw new UserError('该路径不存在或不可读取。', 404);
        if (seen.has(canonical.canonicalPath)) throw new UserError('该路径已经附带。');
        seen.add(canonical.canonicalPath);
        if (stageImage && !canonical.isDirectory && promptImageMimeSchema.safeParse(mimeGuessFor(raw)).success) {
          const bytes = await readPickedImage(canonical.canonicalPath, raw);
          images.push(await stageImage(labelFor(canonical.canonicalPath), bytes));
          continue;
        }
        const info = await lstat(canonical.canonicalPath);
        const view: StagedFileContextView = {
          id: randomUUID(),
          label: labelFor(canonical.canonicalPath),
          kind: canonical.isDirectory ? 'directory' : 'file',
          ...(canonical.isDirectory ? {} : { byteSize: info.size }),
        };
        this.#staged.set(view.id, {
          view, canonicalPath: canonical.canonicalPath, isDirectory: canonical.isDirectory, stagedAt: Date.now(),
          scope: parsed.scope, taskId: parsed.scope === 'task' ? parsed.taskId ?? null : null,
        });
        items.push(view);
      } catch (error) {
        rejected.push({ path: raw, reason: error instanceof UserError ? error.message : '该路径不可读取。' });
      }
    }
    const result: PickLocalFilesResult = stagedFileContextResultSchema.parse({ items, rejected });
    if (images.length) result.images = images;
    return result;
  }

  listStaged(): StagedFileContextView[] {
    this.#evictExpired();
    return [...this.#staged.values()].map(entry => ({ ...entry.view }));
  }

  discard(id: string): void {
    if (!this.#staged.delete(id)) throw new UserError('暂存本地文件不存在或已被发送。', 404);
  }

  /**
   * Re-scope already validated staged ids for a Workbench handoff; never accepts raw paths.
   * Validate the whole batch before deleting/reassigning so a partial batch is a no-op.
   */
  adopt(ids: string[], discardIds: string[], scope: StagedEntry['scope'], taskId?: string): StagedFileContextView[] {
    this.#evictExpired();
    const unique = [...new Set(ids)];
    const entries = unique.map(id => {
      const entry = this.#staged.get(id);
      if (!entry) throw new UserError('附带的本地文件已失效，请重新添加。', 404);
      return entry;
    });
    for (const id of discardIds) if (!unique.includes(id)) this.#staged.delete(id);
    for (const entry of entries) {
      entry.scope = scope;
      entry.taskId = scope === 'task' ? taskId ?? null : null;
    }
    return entries.map(entry => ({ ...entry.view }));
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
  }) => Promise<string[]>, stageImage: StagePickedImage): Promise<PickLocalFilesResult> {
    const parsed = parseOrThrow(() => pickLocalFilesInputSchema.parse(input), '选择本地文件的参数无效。');
    const properties: Array<'openFile' | 'openDirectory' | 'multiSelections'> = parsed.mode === 'directory'
      ? ['openDirectory', 'multiSelections']
      : ['openFile', 'multiSelections'];
    const paths = await dialog({ title: parsed.mode === 'directory' ? '选择要附加的本地文件夹' : '选择要附加的本地文件', properties });
    if (!paths.length) return { items: [], rejected: [] };
    return this.#stage({ scope: parsed.scope, taskId: parsed.taskId, paths }, parsed.mode === 'file' ? stageImage : undefined);
  }

  /** Renderer-facing local settings snapshot; canonical paths only, never credentials. */
  async getState(): Promise<LocalCapabilitiesState> {
    const settings = this.preferences
      ? await this.preferences.load()
      : structuredClone(DEFAULT_LOCAL_CAPABILITIES_SETTINGS);
    return localCapabilitiesStateSchema.parse({
      artifactRoot: join(this.#dataDirectory, 'artifacts'),
      folderGrants: settings.folderGrants,
      commandsEnabled: settings.commandsEnabled,
      externalSkillDirs: settings.externalSkillDirs,
    });
  }

  /** Settings page: validates a picker path and persists it as a long-lived Folder Grant. */
  async addFolderGrant(rawPath: string): Promise<LocalCapabilitiesState> {
    await this.#grantMutation(async () => {
      const preferences = this.#requirePreferences();
      const canonical = await this.guard.canonicalizeTarget(rawPath);
      if (!canonical.exists) throw new UserError('请选择一个已存在的文件夹。', 400);
      if (!canonical.isDirectory) throw new UserError('只能授权文件夹，不能授权单个文件。', 400);
      this.guard.assertGrantableRoot(canonical.canonicalPath);
      this.guard.assertNotHardBlocked(canonical.canonicalPath);
      const settings = await preferences.load();
      if (settings.folderGrants.some(grant => grant.path === canonical.canonicalPath)) {
        throw new UserError('该文件夹已在授权列表中。', 409);
      }
      await preferences.set({
        folderGrants: [...settings.folderGrants, {
          id: randomUUID(), path: canonical.canonicalPath, addedAt: new Date().toISOString(),
        }],
      });
    });
    return this.getState();
  }

  async revokeFolderGrant(grantId: string): Promise<LocalCapabilitiesState> {
    await this.#grantMutation(async () => {
      const preferences = this.#requirePreferences();
      const settings = await preferences.load();
      if (!settings.folderGrants.some(grant => grant.id === grantId)) {
        throw new UserError('找不到该文件夹授权，可能已经撤销。', 404);
      }
      await preferences.set({ folderGrants: settings.folderGrants.filter(grant => grant.id !== grantId) });
    });
    return this.getState();
  }

  /** Task end / archive / delete / restart: task-scoped grants never linger. */
  clearTaskGrants(taskId: string): void {
    this.#taskGrants.delete(taskId);
    this.#taskContexts.delete(taskId);
  }

  clearAllTaskGrants(): void {
    this.#taskGrants.clear();
    this.#taskContexts.clear();
  }

  /** Read-only boundary query shared with `CommandCapability` (ticket 04). */
  async resolveTaskBoundaries(taskId: string, _sessionId: string): Promise<{
    artifactDir: string;
    writableGrants: string[];
    readableContexts: string[];
  }> {
    this.#evictExpired();
    const artifactDir = (await this.guard.canonicalizeTarget(this.#artifactRootPath(taskId))).canonicalPath;
    const writableGrants = await this.#effectiveGrantRoots(taskId);
    // Only Contexts attached to this Task's own Run are readable: a file merely staged in another
    // window (or never sent) must not widen an arbitrary Task's command boundary.
    const bound = this.#taskContexts.get(taskId);
    const readableContexts = [...new Set(
      [...(bound ?? [])]
        .map(id => this.#staged.get(id)?.canonicalPath)
        .filter((path): path is string => Boolean(path)),
    )];
    return { artifactDir, writableGrants, readableContexts };
  }

  /** Serialises mutations on a canonical path prefix via the shared PathLockManager. */
  withPathWriteLock<T>(
    canonicalPath: string,
    fn: () => Promise<T>,
    options?: { signal?: AbortSignal },
  ): Promise<T> {
    return this.pathLocks.acquire([{ path: canonicalPath, mode: 'write' }], fn, options);
  }

  /** One-click restore of the first-overwrite snapshot, re-validating ownership and boundaries. */
  async restoreBackup(taskId: string, backupId: string): Promise<RestoreFileBackupResult> {
    const record = await this.#readBackup(taskId, backupId);
    const canonical = await this.guard.canonicalizeTarget(record.canonicalPath);
    if (canonical.canonicalPath !== record.canonicalPath) {
      throw new UserError('备份目标已被符号链接替换，拒绝恢复。', 403);
    }
    this.guard.assertNotHardBlocked(canonical.canonicalPath);
    const grants = await this.#effectiveGrantRoots(taskId);
    if (!grants.some(root => this.guard.isWithinRoot(canonical.canonicalPath, root))) {
      throw new UserError('备份目标已不在有效文件夹授权范围内。', 403);
    }
    const existing = await lstat(canonical.canonicalPath).catch(() => null);
    if (existing?.isDirectory()) throw new UserError('备份目标现在是文件夹，无法恢复。', 409);
    const bytes = await readFile(this.#backupOriginalPath(taskId, backupId)).catch(() => null);
    if (!bytes) throw new UserError('备份原始副本不存在，无法恢复。', 404);
    if (bytes.length !== record.sizeBytes) throw new UserError('备份原始副本已损坏，拒绝恢复。', 500);
    const restoredAt = new Date().toISOString();
    const result = await this.withPathWriteLock(canonical.canonicalPath, async () => {
      await mkdir(dirname(canonical.canonicalPath), { recursive: true, mode: 0o700 });
      const temporary = `${canonical.canonicalPath}.${randomUUID()}.restore`;
      await writeFile(temporary, bytes, { flag: 'wx', mode: 0o600 });
      try {
        await rename(temporary, canonical.canonicalPath);
      } catch (error) {
        // Only our own temp file is ever unlinked; the capability never unlinks user files.
        await unlink(temporary).catch(() => {});
        throw error;
      }
      await writeFile(this.#backupMetadataPath(taskId, backupId),
        `${JSON.stringify({ ...record, restoredAt }, null, 2)}\n`, { mode: 0o600 });
      return restoreFileBackupResultSchema.parse({
        path: canonical.canonicalPath, sizeBytes: bytes.length, restoredAt,
      });
    });
    return result;
  }

  /** Reveal/Quick Look guard: managed artifact paths, registered artifacts or effective grants only. */
  async assertRevealable(input: { taskId?: string; path: string }): Promise<string> {
    // Artifact events store task-relative paths (e.g. `report.md`); resolve them against the task
    // root before the boundary check instead of letting them fall through to the home directory.
    const candidate = input.taskId && !isAbsolute(input.path) ? join(this.#artifactRootPath(input.taskId), input.path) : input.path;
    const canonical = await this.guard.canonicalizeTarget(candidate);
    this.guard.assertNotHardBlocked(canonical.canonicalPath);
    const artifactsRoot = (await this.guard.canonicalizeTarget(join(this.#dataDirectory, 'artifacts'))).canonicalPath;
    const insideArtifacts = this.guard.isWithinRoot(canonical.canonicalPath, artifactsRoot);
    if (input.taskId) {
      const taskRoot = (await this.guard.canonicalizeTarget(this.#artifactRootPath(input.taskId))).canonicalPath;
      if (insideArtifacts && this.guard.isWithinRoot(canonical.canonicalPath, taskRoot)) return canonical.canonicalPath;
      const grants = await this.#effectiveGrantRoots(input.taskId);
      if (grants.some(root => this.guard.isWithinRoot(canonical.canonicalPath, root))) return canonical.canonicalPath;
      throw new UserError('该路径不在当前任务的产物或有效授权目录内。', 403);
    }
    if (insideArtifacts) return canonical.canonicalPath;
    // Settings page reveal: any path inside a long-lived Folder Grant is managed by Wick, but the
    // stored list is re-validated exactly like the write boundary so hand-edited entries are inert.
    const persistent = this.preferences ? (await this.preferences.load()).folderGrants.map(grant => grant.path) : [];
    const roots = await this.#sanitizeGrantRoots(persistent);
    if (roots.some(root => this.guard.isWithinRoot(canonical.canonicalPath, root))) {
      return canonical.canonicalPath;
    }
    throw new UserError('只能打开受管产物目录或有效授权文件夹内的路径。', 403);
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
    } else if (run.role === 'task' && run.taskId) {
      const bound = this.#taskContexts.get(run.taskId) ?? new Set<string>();
      for (const id of ids) bound.add(id);
      this.#taskContexts.set(run.taskId, bound);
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
      case 'fs_trash': return this.#trash(run, request.path);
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
    if (action.scope === 'grant') return null;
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
    this.#taskGrants.clear();
    this.#taskContexts.clear();
    this.#approvalHandler = null;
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

  async #resolveReadPath(run: CapabilityRun, raw: string, operation: 'list' | 'read' | 'search'): Promise<string> {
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
    // Active Folder Grants are readable for Task reads, matching the write boundary; Home stays
    // Context-only because it has no Task identity.
    const grantRoots = run.role === 'task' && run.taskId
      ? await this.#effectiveGrantRoots(run.taskId)
      : [];
    const allowed = (artifactRoot && this.guard.isWithinRoot(canonical.canonicalPath, artifactRoot))
      || grantRoots.some(root => this.guard.isWithinRoot(canonical.canonicalPath, root))
      || contexts.some(entry => entry.isDirectory
        ? this.guard.isWithinRoot(canonical.canonicalPath, entry.canonicalPath)
        : canonical.canonicalPath === entry.canonicalPath);
    if (!allowed) {
      // Only an explicit directory can trigger a grant. Never infer a broader parent from a read.
      if (operation !== 'list' || run.role !== 'task' || !isAbsolute(raw) || !canonical.isDirectory) {
        throw new UserError('该路径不在本轮可读取的本地文件边界内。', 403);
      }
      await this.#ensureFolderGrant(run, canonical.canonicalPath, 'list');
    }
    return canonical.canonicalPath;
  }

  /**
   * Resolves a write target to the Artifact dir or an effective Folder Grant. A target outside both
   * opens a Folder Grant Approval; an over-broad root or hard-blocked path fails before any prompt.
   */
  async #resolveWriteTarget(run: CapabilityRun, raw: string): Promise<WriteTarget> {
    const artifactRoot = await this.#artifactRoot(run, true);
    const relative = !isAbsolute(raw);
    const candidate = relative ? join(artifactRoot, raw) : raw;
    const canonical = await this.guard.canonicalizeTarget(candidate);
    this.guard.assertNotHardBlocked(canonical.canonicalPath);
    if (this.guard.isWithinRoot(canonical.canonicalPath, artifactRoot)
      && canonical.canonicalPath !== artifactRoot) {
      return { path: canonical.canonicalPath, scope: 'artifact', root: artifactRoot, artifactRoot };
    }
    // A relative path is always Artifact-relative; only an explicit absolute path may leave it.
    if (relative) throw new UserError('相对路径只能写入当前任务的受管产物目录。', 403);
    // Grant roots are rejected before the hard-block list, so an over-broad root is always a 400.
    const targetInfo = await lstat(canonical.canonicalPath).catch(() => null);
    const directory = await this.guard.canonicalizeTarget(
      targetInfo?.isDirectory() ? canonical.canonicalPath : dirname(canonical.canonicalPath),
    );
    if (!directory.exists || !directory.isDirectory) {
      throw new UserError('目标目录不存在，无法申请文件夹授权。', 404);
    }
    this.guard.assertGrantableRoot(directory.canonicalPath);
    this.guard.assertNotHardBlocked(canonical.canonicalPath);
    const grantRoot = await this.#ensureFolderGrant(run, canonical.canonicalPath, 'write');
    return { path: canonical.canonicalPath, scope: 'grant', root: grantRoot, artifactRoot };
  }

  async #resolveTrashable(run: CapabilityRun, raw: string): Promise<WriteTarget> {
    const artifactRoot = await this.#artifactRoot(run, false);
    const candidate = isAbsolute(raw) ? raw : join(artifactRoot, raw);
    const canonical = await this.guard.canonicalizeTarget(candidate);
    this.guard.assertNotHardBlocked(canonical.canonicalPath);
    const info = await lstat(canonical.canonicalPath).catch(() => null);
    if (!info) throw new UserError('要删除的本地文件不存在。', 404);
    if (this.guard.isWithinRoot(canonical.canonicalPath, artifactRoot)
      && canonical.canonicalPath !== artifactRoot) {
      return { path: canonical.canonicalPath, scope: 'artifact', root: artifactRoot, artifactRoot };
    }
    const taskId = this.#requireTaskId(run);
    const grants = await this.#effectiveGrantRoots(taskId);
    const grantRoot = grants.find(root => canonical.canonicalPath !== root
      && this.guard.isWithinRoot(canonical.canonicalPath, root));
    if (!grantRoot) {
      throw new UserError('只能删除受管产物目录或已授权文件夹内的文件。', 403);
    }
    return { path: canonical.canonicalPath, scope: 'grant', root: grantRoot, artifactRoot };
  }

  async #ensureFolderGrant(run: CapabilityRun, target: string, operation: 'list' | 'write'): Promise<string> {
    const taskId = this.#requireTaskId(run);
    const roots = await this.#effectiveGrantRoots(taskId);
    const existing = roots.find(root => (operation === 'list' || target !== root) && this.guard.isWithinRoot(target, root));
    if (existing) return existing;
    const targetInfo = await lstat(target).catch(() => null);
    const folder = operation === 'list' || targetInfo?.isDirectory() ? target : dirname(target);
    const directory = await this.guard.canonicalizeTarget(folder);
    if (!directory.isDirectory || directory.canonicalPath !== folder) {
      throw new UserError('目标目录不存在，无法申请文件夹授权。', 404);
    }
    this.guard.assertGrantableRoot(directory.canonicalPath);
    this.guard.assertNotHardBlocked(directory.canonicalPath);
    const handler = this.#approvalHandler;
    if (!handler) throw new UserError('本地文件审批暂不可用。', 503);
    const decision = await handler(run, {
      actionSummary: `允许后台任务读写 ${labelFor(directory.canonicalPath)}`,
      targetApp: '访达',
      riskReason: '批准后，任务可以读取和修改该目录中的文件。命令仍按各自规则审批。',
      detailLines: [
        ...(operation === 'write' ? [`目标文件：${target.slice(0, 300)}`] : []),
        `授权目录：${directory.canonicalPath.slice(0, 300)}`,
        '仅本次任务：任务结束或 Wick 重启后自动失效。',
        '长期授权：写入设置页的授权列表，可随时撤销。',
      ],
      grantScopeOptions: ['task', 'persistent'],
    });
    run.signal.throwIfAborted();
    if (!decision.approved) throw new UserError('已拒绝本次文件夹授权，未修改任何文件。', 403);
    const current = await this.guard.canonicalizeTarget(folder);
    run.signal.throwIfAborted();
    if (!run.active() || !current.isDirectory || current.canonicalPath !== folder) {
      throw new UserError('任务已结束或授权目录已变化，授权未生效。', 409);
    }
    if (decision.grantScope === 'persistent') await this.#persistFolderGrant(directory.canonicalPath);
    else this.#addTaskGrant(taskId, directory.canonicalPath);
    return directory.canonicalPath;
  }

  async #persistFolderGrant(canonicalPath: string): Promise<void> {
    await this.#grantMutation(async () => {
      const preferences = this.#requirePreferences();
      const settings = await preferences.load();
      if (settings.folderGrants.some(grant => grant.path === canonicalPath)) return;
      await preferences.set({
        folderGrants: [...settings.folderGrants, {
          id: randomUUID(), path: canonicalPath, addedAt: new Date().toISOString(),
        }],
      });
    });
  }

  #addTaskGrant(taskId: string, canonicalPath: string): void {
    const grants = this.#taskGrants.get(taskId) ?? new Set<string>();
    grants.add(canonicalPath);
    this.#taskGrants.set(taskId, grants);
  }

  async #effectiveGrantRoots(taskId: string): Promise<string[]> {
    const stored = this.preferences
      ? (await this.preferences.load()).folderGrants.map(grant => grant.path)
      : [];
    // `data/local-capabilities.json` is user-editable and granted folders can be replaced later.
    // Re-validate every load so a hand-edited or symlink-swapped grant can never widen the
    // writable boundary; invalid roots are silently inert (no logger is available here).
    return this.#sanitizeGrantRoots([...stored, ...(this.#taskGrants.get(taskId) ?? [])]);
  }

  async #sanitizeGrantRoots(candidates: Iterable<string>): Promise<string[]> {
    const roots: string[] = [];
    for (const raw of candidates) {
      let root: string;
      try {
        root = (await this.guard.canonicalizeTarget(raw)).canonicalPath;
      } catch {
        continue;
      }
      try {
        this.guard.assertGrantableRoot(root);
        this.guard.assertNotHardBlocked(root);
      } catch {
        continue;
      }
      roots.push(root);
    }
    return [...new Set(roots)];
  }

  #requirePreferences(): LocalCapabilitiesPreferences {
    if (!this.preferences) throw new UserError('本地能力设置暂不可用。', 503);
    return this.preferences;
  }

  #requireTaskId(run: CapabilityRun): string {
    if (run.role !== 'task' || !run.taskId) throw new UserError('当前角色没有可写的受管目录。', 403);
    return run.taskId;
  }

  #grantMutation<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.#grantMutations.catch(() => {}).then(fn);
    this.#grantMutations = next.then(() => {}, () => {});
    return next;
  }

  async #approval(
    run: CapabilityRun,
    request: LocalFileApprovalRequest,
  ): Promise<LocalFileApprovalDecision> {
    const handler = this.#approvalHandler;
    if (!handler) throw new UserError('本地文件审批暂不可用。', 503);
    const decision = await handler(run, request);
    run.signal.throwIfAborted();
    return decision;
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
      ? [await this.#resolveReadPath(run, rawPath, 'list')]
      : run.role === 'task'
        ? [await this.#artifactRoot(run, true)]
        : this.#contextEntries(run).map(entry => entry.canonicalPath);
    return this.pathLocks.acquire(
      roots.map(path => ({ path, mode: 'read' as const })),
      async () => {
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
      },
      { signal: run.signal },
    );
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
      // Keep listing parity with reads: hard-blocked `.env`/credential entries never surface.
      try {
        this.guard.assertNotHardBlocked(path);
      } catch {
        continue;
      }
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
    const path = await this.#resolveReadPath(run, request.path, 'read');
    return this.pathLocks.acquire([{ path, mode: 'read' }], async () => {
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
    }, { signal: run.signal });
  }

  async #search(run: CapabilityRun, request: { query: string; path?: string; maxResults?: number }): Promise<CapabilityOutcome> {
    const maxResults = Math.min(request.maxResults ?? 50, MAX_SEARCH_RESULTS);
    const matches: Array<{ path: string; line: number; text: string }> = [];
    let truncated = false;
    const scan = async (path: string, depth: number): Promise<void> => {
      if (matches.length >= maxResults) { truncated = true; return; }
      // Every recursive child is re-checked: granting or attaching a parent directory must never
      // expose a hard-blocked `.env` or credential entry nested inside it.
      try {
        this.guard.assertNotHardBlocked(path);
      } catch {
        return;
      }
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
    const roots = request.path
      ? [await this.#resolveReadPath(run, request.path, 'search')]
      : run.role === 'task'
        ? [await this.#artifactRoot(run, true), ...this.#contextEntries(run).map(entry => entry.canonicalPath)]
        : this.#contextEntries(run).map(entry => entry.canonicalPath);
    return this.pathLocks.acquire(
      roots.map(path => ({ path, mode: 'read' as const })),
      async () => {
        for (const root of roots) await scan(root, MAX_SEARCH_DEPTH);
        return { event: null, data: { matches, truncated, query: request.query } };
      },
      { signal: run.signal },
    );
  }

  async #write(run: CapabilityRun, request: { path: string; content: string; overwrite?: boolean }): Promise<CapabilityOutcome> {
    const target = await this.#resolveWriteTarget(run, request.path);
    const preExisting = await lstat(target.path).catch(() => null);
    if (preExisting?.isDirectory()) throw new UserError('目标路径是目录，不能写入文件。', 400);
    if (preExisting && request.overwrite === false) throw new UserError('目标文件已存在。', 409);
    const bytes = Buffer.byteLength(request.content, 'utf8');
    return this.#withWriteLockAndOverwriteApproval(run, [{ path: target.path, mode: 'write' }], target, async largeFileApproved => {
      const existing = await lstat(target.path).catch(() => null);
      if (existing?.isDirectory()) throw new UserError('目标路径是目录，不能写入文件。', 400);
      if (existing && request.overwrite === false) throw new UserError('目标文件已存在。', 409);
      const backup = await this.#prepareOverwrite(run, target, existing, largeFileApproved);
      await mkdir(dirname(target.path), { recursive: true, mode: 0o700 });
      await this.#revalidate(target);
      await writeFile(target.path, request.content, { mode: 0o600 });
      const display = this.#displayPath(target);
      return {
        event: this.#actionEvent(target, 'write', `已写入本地文件 ${display}（${bytes} 字节）。`, {
          sizeBytes: bytes, ...backup,
        }),
        data: { path: display, bytes, scope: target.scope, ...backup },
      };
    });
  }

  async #edit(run: CapabilityRun, request: { path: string; oldText: string; newText: string; replaceAll?: boolean }): Promise<CapabilityOutcome> {
    const target = await this.#resolveWriteTarget(run, request.path);
    const initial = await stat(target.path).catch(() => null);
    if (!initial?.isFile()) throw new UserError('要编辑的本地文件不存在。', 404);
    if (initial.size > MAX_READ_BYTES * 4) throw new UserError('要编辑的文件过大，请拆分后再试。', 413);
    return this.#withWriteLockAndOverwriteApproval(run, [{ path: target.path, mode: 'write' }], target, async largeFileApproved => {
      const info = await stat(target.path).catch(() => null);
      if (!info?.isFile()) throw new UserError('要编辑的本地文件不存在。', 404);
      const bytes = await readFile(target.path);
      if (looksBinary(bytes)) throw new UserError('二进制文件不支持文本编辑。', 415);
      const text = bytes.toString('utf8');
      if (!text.includes(request.oldText)) throw new UserError('未找到要替换的原文。', 404);
      const next = request.replaceAll
        ? text.split(request.oldText).join(request.newText)
        : text.replace(request.oldText, request.newText);
      const backup = await this.#prepareOverwrite(run, target, info, largeFileApproved);
      await this.#revalidate(target);
      await writeFile(target.path, next, { mode: 0o600 });
      const replacements = request.replaceAll ? text.split(request.oldText).length - 1 : 1;
      const display = this.#displayPath(target);
      return {
        event: this.#actionEvent(target, 'edit', `已编辑本地文件 ${display}（${replacements} 处替换）。`, {
          sizeBytes: Buffer.byteLength(next, 'utf8'), ...backup,
        }),
        data: { path: display, replacements, bytes: Buffer.byteLength(next, 'utf8'), scope: target.scope, ...backup },
      };
    });
  }

  async #move(run: CapabilityRun, request: { from: string; to: string }): Promise<CapabilityOutcome> {
    const from = await this.#resolveWriteTarget(run, request.from);
    const to = await this.#resolveWriteTarget(run, request.to);
    const preInfo = await lstat(from.path).catch(() => null);
    if (!preInfo) throw new UserError('要移动的本地文件不存在。', 404);
    if (await lstat(to.path).then(() => true).catch(() => false)) {
      throw new UserError('目标路径已存在。', 409);
    }
    const backupTarget = from.scope === 'grant' && preInfo.isFile() ? from : null;
    return this.#withWriteLockAndOverwriteApproval(
      run,
      [{ path: from.path, mode: 'write' }, { path: to.path, mode: 'write' }],
      backupTarget,
      async largeFileApproved => {
        const info = await lstat(from.path).catch(() => null);
        if (!info) throw new UserError('要移动的本地文件不存在。', 404);
        if (await lstat(to.path).then(() => true).catch(() => false)) {
          throw new UserError('目标路径已存在。', 409);
        }
        const backup = from.scope === 'grant' && info.isFile()
          ? await this.#prepareOverwrite(run, from, info, largeFileApproved)
          : {};
        await mkdir(dirname(to.path), { recursive: true, mode: 0o700 });
        await this.#revalidate(to);
        await rename(from.path, to.path);
        const display = this.#displayPath(to);
        return {
          event: this.#actionEvent(to, 'move', `已移动本地文件到 ${display}。`, {
            sizeBytes: info.size, ...backup,
          }),
          data: { path: display, scope: to.scope, ...backup },
        };
      },
    );
  }

  async #trash(run: CapabilityRun, raw: string): Promise<CapabilityOutcome> {
    const target = await this.#resolveTrashable(run, raw);
    const trashItem = this.#trashItem;
    if (!trashItem) throw new UserError('系统废纸篓暂不可用。', 503);
    const info = await lstat(target.path).catch(() => null);
    if (!info) throw new UserError('要删除的本地文件不存在。', 404);
    const decision = await this.#approval(run, {
      actionSummary: `将 ${labelFor(target.path)} 移入废纸篓`,
      targetApp: '访达',
      riskReason: '删除文件不可直接撤销；本操作会把文件移入系统废纸篓。',
      detailLines: [
        `目标：${target.path.slice(0, 300)}`,
        '文件将从原位置移除；可在访达「废纸篓」中还原。',
      ],
    });
    if (!decision.approved) throw new UserError('已拒绝本次删除，文件未改动。', 403);
    const displayPath = target.path;
    return this.withPathWriteLock(displayPath, async () => {
      if (!run.active()) throw new UserError('当前任务已结束，删除未执行。', 409);
      // The human gate may have outlived the grant or been raced by a symlink swap. Re-resolve the
      // target and re-check the boundary under the same per-path lock used by every other write.
      const current = await this.#resolveTrashable(run, raw);
      if (current.path !== target.path) {
        throw new UserError('删除目标在审批期间发生变化，已阻止本次删除。', 403);
      }
      await this.#revalidate(current);
      const latest = await lstat(current.path).catch(() => null);
      if (!latest) throw new UserError('要删除的本地文件不存在。', 404);
      await trashItem(current.path);
      const display = this.#displayPath(current);
      return {
        event: this.#actionEvent(current, 'trash', `已将本地文件 ${display} 移入系统废纸篓。`, {
          sizeBytes: latest.size,
        }),
        data: { path: display, trashed: true, scope: current.scope },
      };
    }, { signal: run.signal });
  }

  async #approveLargeOverwrite(run: CapabilityRun, path: string, sizeBytes: number): Promise<void> {
    const decision = await this.#approval(run, {
      actionSummary: `覆写超过 50 MiB 的文件 ${labelFor(path)}`,
      targetApp: '访达',
      riskReason: '该文件超过自动备份阈值，覆写后无法一键恢复。',
      detailLines: [
        `目标文件：${path.slice(0, 300)}`,
        `文件大小：${sizeBytes} 字节`,
        '文件超过 50 MiB，无法自动备份，覆写不可一键恢复。',
      ],
    });
    if (!decision.approved) throw new UserError('已拒绝本次覆写，原文件未改动。', 403);
  }

  /**
   * Acquires path write locks while guaranteeing human approval for >50 MiB overwrites
   * never executes while holding any path lock (even if another writer grows the file mid-race).
   */
  async #withWriteLockAndOverwriteApproval<T>(
    run: CapabilityRun,
    requests: readonly PathLockRequest[],
    backupTarget: WriteTarget | null,
    fn: (largeFileApproved: boolean) => Promise<T>,
  ): Promise<T> {
    let largeFileApproved = false;
    while (true) {
      if (backupTarget && backupTarget.scope === 'grant' && !largeFileApproved) {
        const preInfo = await lstat(backupTarget.path).catch(() => null);
        if (preInfo?.isFile() && preInfo.size > MAX_AUTO_BACKUP_BYTES) {
          await this.#approveLargeOverwrite(run, backupTarget.path, preInfo.size);
          largeFileApproved = true;
        }
      }
      let needsLargeApprovalSize: number | null = null;
      const result = await this.pathLocks.acquire(requests, async () => {
        if (backupTarget && backupTarget.scope === 'grant' && !largeFileApproved) {
          const current = await lstat(backupTarget.path).catch(() => null);
          if (current?.isFile() && current.size > MAX_AUTO_BACKUP_BYTES) {
            needsLargeApprovalSize = current.size;
            return null;
          }
        }
        return fn(largeFileApproved);
      }, { signal: run.signal });
      if (needsLargeApprovalSize !== null && backupTarget) {
        await this.#approveLargeOverwrite(run, backupTarget.path, needsLargeApprovalSize);
        largeFileApproved = true;
        continue;
      }
      return result as T;
    }
  }

  /** First-overwrite snapshot; files above the limit were pre-approved outside the path lock. */
  async #prepareOverwrite(
    run: CapabilityRun,
    target: WriteTarget,
    info: Stats | null = null,
    largeFileApproved = false,
  ): Promise<{ backupId?: string }> {
    const taskId = this.#requireTaskId(run);
    const current = info ?? await lstat(target.path).catch(() => null);
    if (target.scope !== 'grant') return {};
    if (!current?.isFile()) {
      const existing = await this.#findBackup(taskId, target.path);
      return existing ? { backupId: existing.backupId } : {};
    }
    if (current.size > MAX_AUTO_BACKUP_BYTES) {
      if (!largeFileApproved) throw new UserError('超过 50 MiB 的文件需先经用户审批。', 403);
      return {};
    }
    const backup = await this.#ensureBackup(taskId, target.path, current.size);
    return { backupId: backup.backupId };
  }

  #displayPath(target: WriteTarget): string {
    if (target.scope === 'grant') return target.path;
    return relativeEventPath(this.guard.relativeWithinRoot(target.path, target.artifactRoot) ?? '');
  }

  #actionEvent(
    target: WriteTarget,
    action: 'write' | 'edit' | 'move' | 'trash' | 'restore',
    text: string,
    extra: { backupId?: string; sizeBytes?: number },
  ): AgentEvent {
    const display = this.#displayPath(target);
    const localFileAction = target.scope === 'grant'
      ? { action, outcome: 'completed' as const, scope: 'grant' as const, absolutePath: target.path, ...extra }
      : { action, outcome: 'completed' as const, scope: 'artifact' as const, path: display, ...extra };
    return eventSchema.parse({
      kind: 'status', text, exitCode: null,
      localFileAction: { ...localFileAction, summary: text.slice(0, 1000) },
    });
  }

  /** Re-checks the nearest existing ancestor after mkdir so a symlink swap cannot redirect a write. */
  async #revalidate(target: WriteTarget): Promise<void> {
    const canonical = await this.guard.canonicalizeTarget(target.path);
    if (canonical.canonicalPath !== target.path) {
      throw new UserError('目标路径在写入前发生变化，已阻止本次写入。', 403);
    }
    this.guard.assertNotHardBlocked(canonical.canonicalPath);
  }

  #backupRootPath(taskId: string): string {
    if (!/^[0-9a-f-]{36}$/i.test(taskId)) throw new UserError('任务归属无效。', 403);
    return join(this.#dataDirectory, 'backups', taskId);
  }

  #backupMetadataPath(taskId: string, backupId: string): string {
    if (!BACKUP_ID_PATTERN.test(backupId)) throw new UserError('备份标识无效。', 400);
    return join(this.#backupRootPath(taskId), `${backupId}.json`);
  }

  #backupOriginalPath(taskId: string, backupId: string): string {
    if (!BACKUP_ID_PATTERN.test(backupId)) throw new UserError('备份标识无效。', 400);
    return join(this.#backupRootPath(taskId), `${backupId}.orig`);
  }

  async #readBackup(taskId: string, backupId: string): Promise<FileBackup> {
    const raw = await readFile(this.#backupMetadataPath(taskId, backupId), 'utf8').catch(() => null);
    if (!raw) throw new UserError('备份不存在或已随任务清理。', 404);
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new UserError('备份元数据损坏，拒绝恢复。', 500);
    }
    const record = fileBackupSchema.safeParse(parsed);
    if (!record.success || record.data.backupId !== backupId) {
      throw new UserError('备份元数据损坏，拒绝恢复。', 500);
    }
    return record.data;
  }

  async #findBackup(taskId: string, canonicalPath: string): Promise<FileBackup | null> {
    const root = this.#backupRootPath(taskId);
    const names = await readdir(root).catch(() => [] as string[]);
    for (const name of names) {
      if (!name.endsWith('.json')) continue;
      const raw = await readFile(join(root, name), 'utf8').catch(() => null);
      if (!raw) continue;
      try {
        const record = fileBackupSchema.safeParse(JSON.parse(raw));
        if (record.success && record.data.canonicalPath === canonicalPath) return record.data;
      } catch {
        // A damaged sibling record must not block a fresh snapshot of this path.
      }
    }
    return null;
  }

  async #ensureBackup(taskId: string, canonicalPath: string, sizeBytes: number): Promise<FileBackup> {
    const existing = await this.#findBackup(taskId, canonicalPath);
    if (existing) return existing;
    const root = this.#backupRootPath(taskId);
    await mkdir(root, { recursive: true, mode: 0o700 });
    const backupId = createHash('sha256').update(canonicalPath).digest('hex').slice(0, 32);
    const bytes = await readFile(canonicalPath);
    const record = fileBackupSchema.parse({
      backupId, canonicalPath, sizeBytes: bytes.length, createdAt: new Date().toISOString(),
    });
    await writeFile(this.#backupOriginalPath(taskId, backupId), bytes, { flag: 'wx', mode: 0o600 })
      .catch(error => {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      });
    await writeFile(this.#backupMetadataPath(taskId, backupId), `${JSON.stringify(record, null, 2)}\n`,
      { flag: 'wx', mode: 0o600 }).catch(error => {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    });
    // Re-read so two racing snapshots converge on the record that actually won the `wx` write.
    const settled = await this.#findBackup(taskId, canonicalPath);
    return settled ?? { ...record, sizeBytes };
  }
}
