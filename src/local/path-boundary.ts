import { realpathSync } from 'node:fs';
import { lstat, realpath } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { homedir } from 'node:os';
import { UserError } from '../storage/domain.ts';

export type CanonicalTarget = {
  /** Fully resolved absolute path; symlinked ancestors are already expanded. */
  canonicalPath: string;
  exists: boolean;
  isDirectory: boolean;
};

const denyTooBroadRoots = [
  '/System', '/Library', '/Applications', '/usr', '/bin', '/sbin', '/opt',
  '/etc', '/private/etc', '/private/var/db', '/var/db', '/private/var/root',
];
const envFilePattern = /^\.env(?:\..+)?$/;

function within(path: string, root: string) {
  if (path === root) return true;
  const prefix = root.endsWith(sep) ? root : `${root}${sep}`;
  return path.startsWith(prefix);
}

function isBlockedEnvComponent(component: string) {
  const lower = component.toLowerCase();
  if (!envFilePattern.test(lower)) return false;
  return lower !== '.env.example' && lower !== '.env.sample';
}

function isEnoent(error: unknown) {
  return (error as NodeJS.ErrnoException).code === 'ENOENT';
}

/**
 * The single main-process path authority for Stage B: canonicalizes a target and its nearest
 * existing ancestor with `realpath`, then blocks symlink escapes, over-broad grant roots and the
 * hard credential/secret deny-list. Every file tool, staged Context and (later) command path
 * validator must share this instance.
 */
export class PathBoundaryGuard {
  readonly #dataDirectory: string;
  readonly #homeDirectory: string;
  readonly #blockedRoots: string[];

  constructor(input: { dataDirectory: string; homeDirectory?: string }) {
    this.#dataDirectory = this.#canonicalizeSync(resolve(input.dataDirectory));
    this.#homeDirectory = this.#canonicalizeSync(resolve(input.homeDirectory ?? homedir()));
    const home = this.#homeDirectory;
    const data = this.#dataDirectory;
    this.#blockedRoots = [
      join(home, '.ssh'), join(home, '.aws'), join(home, '.gnupg'), join(home, '.kube'),
      join(home, 'Library', 'Keychains'),
      '/System', '/Library', '/etc', '/private/etc', '/private/var/db',
      join(data, 'pi'), join(data, 'backups'), join(data, '.delete-quarantine'),
      join(data, 'bridge.json'), join(data, 'mcp-servers.json'), join(data, 'local-capabilities.json'),
    ].map(path => this.#canonicalizeSync(path));
  }

  #canonicalizeSync(path: string): string {
    try {
      return realpathSync(path);
    } catch {
      return resolve(path);
    }
  }

  /**
   * Resolves `rawPath` without trusting it: the nearest existing ancestor is realpath-expanded and
   * the (possibly missing) tail is appended, so a symlinked parent can never hide an escape.
   */
  async canonicalizeTarget(rawPath: string): Promise<CanonicalTarget> {
    if (typeof rawPath !== 'string' || !rawPath.trim() || rawPath.includes('\0')) {
      throw new UserError('本地文件路径无效。', 400);
    }
    const absolute = isAbsolute(rawPath) ? rawPath : resolve(this.#homeDirectory, rawPath);
    const normalized = resolve(absolute);
    let current = normalized;
    const missing: string[] = [];
    let info = await lstat(current).catch(error => {
      if (isEnoent(error)) return null;
      throw new UserError('无法读取该本地路径。', 403);
    });
    while (!info) {
      const parent = dirname(current);
      if (parent === current) break;
      missing.unshift(basename(current));
      current = parent;
      info = await lstat(current).catch(error => {
        if (isEnoent(error)) return null;
        throw new UserError('无法读取该本地路径。', 403);
      });
    }
    if (!info) return { canonicalPath: normalized, exists: false, isDirectory: false };

    let realBase: string;
    try {
      realBase = await realpath(current);
    } catch {
      throw new UserError('本地路径包含无法解析的符号链接。', 403);
    }
    const candidate = missing.length ? join(realBase, ...missing) : realBase;
    const candidateInfo = await lstat(candidate).catch(error => {
      if (isEnoent(error)) return null;
      throw new UserError('无法读取该本地路径。', 403);
    });
    if (!candidateInfo) return { canonicalPath: candidate, exists: false, isDirectory: false };
    let realTarget: string;
    try {
      realTarget = await realpath(candidate);
    } catch {
      throw new UserError('本地路径包含无法解析的符号链接。', 403);
    }
    const targetInfo = await lstat(realTarget).catch(error => {
      if (isEnoent(error)) return null;
      throw new UserError('无法读取该本地路径。', 403);
    });
    if (!targetInfo) return { canonicalPath: realTarget, exists: false, isDirectory: false };
    return { canonicalPath: realTarget, exists: true, isDirectory: targetInfo.isDirectory() };
  }

  /** Second-pass deny list: applies even inside an approved Folder Grant or through a symlink. */
  assertNotHardBlocked(canonicalPath: string): void {
    const path = this.#canonicalizeSync(canonicalPath);
    for (const blocked of this.#blockedRoots) {
      if (within(path, blocked)) {
        throw new UserError('该路径属于凭据、应用配置或系统敏感目录，已被安全边界阻止。', 403);
      }
    }
    const components = path.split(sep);
    if (components.some(isBlockedEnvComponent)) {
      throw new UserError('凭据文件 .env 不可读取或写入；如需样例请使用 .env.example。', 403);
    }
  }

  /** Rejects roots so broad that one mistake would expose the whole machine or WALLA's own data. */
  assertGrantableRoot(rawOrCanonicalPath: string): void {
    const path = this.#canonicalizeSync(rawOrCanonicalPath);
    const candidates = new Set([path, resolve(rawOrCanonicalPath)]);
    for (const candidate of candidates) {
      if (candidate === '/' || candidate === this.#homeDirectory || candidate === '/Users'
        || within(candidate, this.#dataDirectory) || within(this.#dataDirectory, candidate)) {
        throw new UserError('该目录范围过大，不能授权为本地文件根目录。', 400);
      }
      for (const broad of denyTooBroadRoots) {
        if (candidate === broad || within(candidate, broad)) {
          throw new UserError('系统目录不能授权为本地文件根目录。', 400);
        }
      }
    }
  }

  isWithinRoot(canonicalPath: string, canonicalRoot: string): boolean {
    const path = this.#canonicalizeSync(canonicalPath);
    const root = this.#canonicalizeSync(canonicalRoot);
    return within(path, root);
  }

  /** Relative path of `canonicalPath` inside `canonicalRoot`, or null when it escapes. */
  relativeWithinRoot(canonicalPath: string, canonicalRoot: string): string | null {
    const path = this.#canonicalizeSync(canonicalPath);
    const root = this.#canonicalizeSync(canonicalRoot);
    if (!within(path, root)) return null;
    return relative(root, path);
  }

  get dataDirectory(): string { return this.#dataDirectory; }
  get homeDirectory(): string { return this.#homeDirectory; }
}
