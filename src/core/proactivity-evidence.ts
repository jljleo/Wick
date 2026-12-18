import { createHash } from 'node:crypto';
import { lstat, open } from 'node:fs/promises';
import { basename } from 'node:path';
import type { Store } from '../storage/store.ts';
import { UserError } from '../storage/domain.ts';
import { browserOutcomeUncertain } from '../browser/browser-capability.ts';
import { readTaskOutcome } from '../storage/workspace-view.ts';
import type { PathBoundaryGuard } from '../local/path-boundary.ts';
import type { CommitmentRecord } from './proactivity-contract.ts';
import { parseMcpSourceRef } from './proactivity-source.ts';

/** Same shape as the `CommitmentDue` trigger's evidence payload; never carries write intent. */
export type CommitmentEvidence = {
  readable: boolean;
  summary?: string;
  reason?: string;
  fingerprint?: string;
};

/**
 * `entityRefs` entry `mcp:<sourceId>` names an enabled, read-only `mcpSources` binding; the host
 * resolves it through the same read-only validation path as polling.
 */
export type CommitmentMcpSourceReader = (
  sourceId: string,
  signal: AbortSignal,
) => Promise<CommitmentEvidence>;

/**
 * Read-only boundary for local `entityRefs`: the host resolves the canonical path through the same
 * Folder Grant / artifacts authority as `LocalFileCapability` reads. A rejected path must throw
 * (`UserError`), which makes the whole Commitment `unverifiable` instead of reading outside the grant.
 */
export type CommitmentReadBoundary = (input: {
  taskId: string | null;
  path: string;
}) => Promise<string>;

export type CommitmentEvidenceDeps = {
  store: Store;
  guard: PathBoundaryGuard;
  /** Required: local evidence may only read inside an effective Folder Grant or managed artifacts. */
  assertReadablePath: CommitmentReadBoundary;
  /** Injectable for tests; defaults to the Stage B read-only task-outcome projection. */
  readOutcome?: (taskId: string) => ReturnType<typeof readTaskOutcome>;
  /** Absent when no MCP signal source is configured: `mcp:` refs then stay unreadable. */
  readMcpSource?: CommitmentMcpSourceReader;
  maxTotalChars?: number;
  maxFileChars?: number;
  maxFileBytes?: number;
};

const DEFAULT_MAX_TOTAL_CHARS = 6000;
const DEFAULT_MAX_FILE_CHARS = 2000;
const DEFAULT_MAX_FILE_BYTES = 256 * 1024;
/**
 * Second-pass credential filter for entity references. `.env`, `~/.ssh`, keychains and Wick's own
 * secrets are already hard-blocked by `PathBoundaryGuard`; this catches the obvious per-project files.
 */
const SECRET_FILE_RE = /(?:^|[._-])(?:credentials?|secrets?|tokens?|passwords?|id_rsa|id_ed25519|private[-_]?key)(?:$|[._-])|\.(?:pem|key|p12|pfx|keystore)$/i;

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function slice(text: string, max: number): string {
  return text.length <= max ? text : text.slice(0, Math.max(0, max - 1)) + '…';
}

async function readBoundedText(path: string, maxBytes: number): Promise<string | null> {
  const handle = await open(path, 'r');
  try {
    const info = await handle.stat();
    const length = Math.min(info.size, maxBytes);
    const buffer = Buffer.alloc(length);
    const { bytesRead } = await handle.read(buffer, 0, length, 0);
    const sliceBuffer = buffer.subarray(0, bytesRead);
    if (sliceBuffer.includes(0)) return null;
    return sliceBuffer.toString('utf8');
  } finally {
    await handle.close();
  }
}

/**
 * Deterministic read-only evidence collection for a due `Commitment`: the linked Task's Stage B
 * outcome plus bound local files that pass the shared `PathBoundaryGuard` and the banned-secret
 * checks. Any unreadable/denied input returns `readable: false` with a reason so the caller marks the
 * Commitment `unverifiable` without a model call. No Task/Run, write tool or Approval is ever started.
 */
export async function collectCommitmentEvidence(
  commitment: Pick<CommitmentRecord, 'taskId' | 'entityRefs' | 'condition'>,
  signal: AbortSignal,
  deps: CommitmentEvidenceDeps,
): Promise<CommitmentEvidence> {
  const maxTotalChars = deps.maxTotalChars ?? DEFAULT_MAX_TOTAL_CHARS;
  const maxFileChars = deps.maxFileChars ?? DEFAULT_MAX_FILE_CHARS;
  const maxFileBytes = deps.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES;
  const parts: string[] = [];

  signal.throwIfAborted();
  if (commitment.taskId) {
    try {
      const outcome = deps.readOutcome?.(commitment.taskId)
        ?? readTaskOutcome(deps.store, commitment.taskId, browserOutcomeUncertain);
      parts.push(`任务「${outcome.title}」（${outcome.status}）最新轮：${outcome.outcomeSummary}`);
      if (outcome.pendingReason) parts.push(`待处理：${outcome.pendingReason}`);
      const evidence = outcome.runEvidence;
      if (evidence?.artifactCount) {
        parts.push(`本轮产物记录：${evidence.artifacts.map(item => item.name).join('、')}（共 ${evidence.artifactCount} 项）`);
      }
      if (!evidence?.hasFileWrites) {
        parts.push('未找到本轮写入记录。');
      }
    } catch (error) {
      if (error instanceof UserError && error.status === 404) {
        return { readable: false, reason: '关联任务已不存在，无法核对。' };
      }
      return { readable: false, reason: slice(`关联任务读取失败：${errorMessage(error)}`, 1000) };
    }
  }

  for (const ref of commitment.entityRefs) {
    signal.throwIfAborted();
    const sourceId = parseMcpSourceRef(ref);
    if (sourceId !== null) {
      if (!deps.readMcpSource) {
        return { readable: false, reason: slice(`外部只读信号源「${sourceId}」当前不可用。`, 1000) };
      }
      const evidence = await deps.readMcpSource(sourceId, signal);
      if (!evidence.readable) {
        return { readable: false, reason: slice(evidence.reason ?? `外部只读信号源「${sourceId}」不可读。`, 1000) };
      }
      parts.push(`外部只读信号（${sourceId}）：\n${evidence.summary ?? ''}`);
      continue;
    }
    const label = basename(ref) || ref;
    let readablePath: string;
    try {
      readablePath = await deps.assertReadablePath({ taskId: commitment.taskId ?? null, path: ref });
    } catch (error) {
      return {
        readable: false,
        reason: slice(`文件不在可读边界内（${label}）：${errorMessage(error)}`, 1000),
      };
    }
    try {
      // Defense in depth: the host boundary already canonicalized and hard-blocked; keep the
      // second check local so a mis-wired boundary can never bypass Wick's secret roots.
      deps.guard.assertNotHardBlocked(readablePath);
    } catch (error) {
      return { readable: false, reason: slice(`文件被安全边界拒绝（${label}）：${errorMessage(error)}`, 1000) };
    }
    if (SECRET_FILE_RE.test(basename(readablePath))) {
      return { readable: false, reason: slice(`凭据类文件不可读取：${label}`, 1000) };
    }
    try {
      const info = await lstat(readablePath).catch(error => {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
        throw error;
      });
      if (!info) return { readable: false, reason: slice(`文件不存在：${label}`, 1000) };
      if (!info.isFile()) return { readable: false, reason: slice(`不是常规文件：${label}`, 1000) };
      if (info.size > maxFileBytes) {
        return { readable: false, reason: slice(`文件过大，无法安全读取：${label}`, 1000) };
      }
      const text = await readBoundedText(readablePath, maxFileBytes);
      if (text === null) return { readable: false, reason: slice(`二进制文件不可读取：${label}`, 1000) };
      parts.push(`文件 ${label}：\n${slice(text, maxFileChars)}`);
    } catch (error) {
      if (signal.aborted) throw error;
      return { readable: false, reason: slice(`读取 ${label} 失败：${errorMessage(error)}`, 1000) };
    }
  }

  if (!parts.length) {
    return { readable: false, reason: '这次守约没有可读取的本地证据或关联任务。' };
  }
  const summary = slice(parts.join('\n\n'), maxTotalChars);
  return {
    readable: true,
    summary,
    fingerprint: `evidence:${createHash('sha256').update(summary).digest('hex').slice(0, 48)}`,
  };
}
