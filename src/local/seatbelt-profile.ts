import { accessSync, constants, realpathSync, statSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import type { CommandSandboxState } from './command-contract.ts';

/** Everything the OS sandbox needs for one command invocation. */
export type CommandSandboxRequest = {
  artifactDir: string;
  writableGrants: string[];
  /** Per-command temp dir; the child gets it as TMPDIR and may write there. */
  tempDir: string;
  allowNetwork: boolean;
  dataDirectory: string;
  homeDirectory: string;
  extraCredentialPaths?: string[];
};

export type SeatbeltProfileInput = CommandSandboxRequest;

/** Prefix argv for `sandbox-exec`; the caller appends the real executable and its arguments. */
export type PreparedCommandSandbox = {
  executable: string;
  args: string[];
  cleanup(): Promise<void>;
};

export interface CommandSandboxPort {
  status(): Promise<CommandSandboxState>;
  prepare(request: CommandSandboxRequest): Promise<PreparedCommandSandbox>;
}

export const SEATBELT_BINARY = '/usr/bin/sandbox-exec';

// Seatbelt matches resolved vnode paths, so `/tmp` never covers `/tmp/x`; canonicalize every dir.
export function canonicalSandboxPath(path: string): string {
  const absolute = resolve(path);
  try {
    return realpathSync.native(absolute);
  } catch {
    const parent = dirname(absolute);
    if (parent === absolute) return absolute;
    return join(canonicalSandboxPath(parent), basename(absolute));
  }
}

/** Quoted SBPL string literal; only `\` and `"` can escape the quoted form. */
export function sandboxStringLiteral(path: string): string {
  if (typeof path !== 'string' || !path) throw new Error('sandbox: 路径为空');
  if (/[\0\n\r]/.test(path)) throw new Error('sandbox: 路径包含 NUL/CR/LF，拒绝写入策略');
  return `"${path.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

/** Write roots are directories by contract (created before the profile), so always use subpath. */
function subpathFilters(paths: string[]): string {
  return [...new Set(paths.map(canonicalSandboxPath))]
    .map(path => `(subpath ${sandboxStringLiteral(path)})`).join(' ');
}

type CredentialEntry = { path: string; kind: 'subpath' | 'literal' };

function credentialEntries(input: Pick<CommandSandboxRequest, 'dataDirectory' | 'homeDirectory' | 'extraCredentialPaths'>): CredentialEntry[] {
  const home = canonicalSandboxPath(input.homeDirectory);
  const data = canonicalSandboxPath(input.dataDirectory);
  return [
    { path: join(home, '.ssh'), kind: 'subpath' },
    { path: join(home, '.aws'), kind: 'subpath' },
    { path: join(home, '.gnupg'), kind: 'subpath' },
    { path: join(home, '.kube'), kind: 'subpath' },
    { path: join(home, 'Library', 'Keychains'), kind: 'subpath' },
    // Whole data/pi covers provider auth, settings and MCP fallback credentials.
    { path: join(data, 'pi'), kind: 'subpath' },
    { path: join(data, 'backups'), kind: 'subpath' },
    // Credential/backup parity with `PathBoundaryGuard` (system dirs stay readable so binaries can
    // run): the kernel fence must also cover the bridge token and the delete quarantine.
    { path: join(data, '.delete-quarantine'), kind: 'subpath' },
    { path: join(data, 'bridge.json'), kind: 'literal' },
    { path: join(data, 'mcp-servers.json'), kind: 'literal' },
    { path: join(data, 'local-capabilities.json'), kind: 'literal' },
    ...(input.extraCredentialPaths ?? []).map(path => ({
      path, kind: isDirectory(canonicalSandboxPath(path)) ? 'subpath' as const : 'literal' as const,
    })),
  ];
}

/** Credential/secret locations that stay unreadable and unwritable even inside a Folder Grant. */
export function credentialPaths(input: Pick<CommandSandboxRequest, 'dataDirectory' | 'homeDirectory' | 'extraCredentialPaths'>): string[] {
  return credentialEntries(input).map(entry => entry.path);
}

/**
 * Dynamic Seatbelt profile. Rule order is load-bearing: Seatbelt is last-matching-rule-wins, so
 * the global write deny comes first and grants/temp/devices are re-allowed afterwards. Credential
 * and `.env` denies then come last. `.env.example` / `.env.sample` are carved out inside the deny
 * itself (`require-all` + `require-not`) instead of a trailing global allow, which would otherwise
 * re-open unwritable directories and credential roots for those filenames.
 */
export function buildSeatbeltProfile(input: SeatbeltProfileInput): string {
  const artifact = canonicalSandboxPath(input.artifactDir);
  const grants = input.writableGrants.map(canonicalSandboxPath);
  const temps = [input.tempDir, '/private/tmp'].map(canonicalSandboxPath);
  const credentials = credentialEntries(input);
  const credentialFilter = credentials
    .map(entry => `(${entry.kind} ${sandboxStringLiteral(canonicalSandboxPath(entry.path))})`).join(' ');
  const writeRoots = subpathFilters([artifact, ...grants]);
  const lines = [
    '(version 1)',
    '(allow default)',
    '(deny file-write*)',
    `(allow file-write* ${writeRoots})`,
    `(allow file-write* ${subpathFilters(temps)})`,
    '(allow file-write* (literal "/dev/null") (literal "/dev/zero") (literal "/dev/tty"))',
    `(deny file-write* ${credentialFilter})`,
    `(deny file-read* ${credentialFilter})`,
    String.raw`(deny file-read* (regex #".*/\.(ssh|aws|gnupg|kube)(/.*)?$"))`,
    String.raw`(deny file-read* (regex #".*/\.env$"))`,
    String.raw`(deny file-read* (require-all (regex #".*/\.env\.[^/]+$") (require-not (regex #".*/\.env\.(example|sample)$"))))`,
    String.raw`(deny file-write* (regex #".*/\.env$"))`,
    String.raw`(deny file-write* (require-all (regex #".*/\.env\.[^/]+$") (require-not (regex #".*/\.env\.(example|sample)$"))))`,
    input.allowNetwork ? '(allow network*)' : '(deny network*)',
    '',
  ];
  return lines.join('\n');
}

/** Real macOS port over `/usr/bin/sandbox-exec`; non-macOS and missing binaries report unavailable. */
export class SeatbeltSandbox implements CommandSandboxPort {
  readonly #binary: string;

  constructor(input: { binaryPath?: string } = {}) {
    this.#binary = input.binaryPath ?? SEATBELT_BINARY;
  }

  async status(): Promise<CommandSandboxState> {
    if (process.platform !== 'darwin') {
      return { available: false, platform: process.platform, reason: '仅 macOS 提供 Seatbelt 内核沙箱' };
    }
    try {
      accessSync(this.#binary, constants.X_OK);
      return { available: true, platform: process.platform };
    } catch {
      return { available: false, platform: process.platform, reason: '未找到可执行的 sandbox-exec' };
    }
  }

  async prepare(request: CommandSandboxRequest): Promise<PreparedCommandSandbox> {
    // Fail closed: never hand the caller an unsandboxed argv when the binary cannot run.
    const state = await this.status();
    if (!state.available) throw new Error(state.reason ?? 'OS 沙箱不可用');
    const directory = await mkdtemp(join(tmpdir(), 'walla-sandbox-'));
    const profile = join(directory, 'profile.sb');
    try {
      await writeFile(profile, buildSeatbeltProfile(request), { mode: 0o600, flag: 'wx' });
    } catch (error) {
      await rm(directory, { recursive: true, force: true }).catch(() => {});
      throw error;
    }
    return {
      executable: this.#binary,
      args: ['-f', profile],
      cleanup: async () => { await rm(directory, { recursive: true, force: true }).catch(() => {}); },
    };
  }
}
