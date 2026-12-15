import { spawn } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { mkdir, mkdtemp, rm, stat, unlink } from 'node:fs/promises';
import { constants as osConstants, tmpdir } from 'node:os';
import { basename, isAbsolute, join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { UserError, eventSchema } from '../storage/domain.ts';
import type { AgentEvent } from '../storage/domain.ts';
import type { AgentStoredEvent } from '../core/agent-contract.ts';
import type {
  CapabilityAdapter,
  CapabilityOutcome,
  CapabilityRun,
  CapabilitySession,
} from '../core/capability-hub.ts';
import type { PathBoundaryGuard } from './path-boundary.ts';
import { PathPrefixLockManager, type PathLockManager, type PathLockRequest } from './path-lock.ts';
import type { LocalCapabilitiesPreferences } from './local-preferences.ts';
import {
  COMMAND_CAPABILITY_ID,
  FIND_FORBIDDEN_FLAGS,
  GIT_BRANCH_MUTATION_FLAGS,
  GIT_BRANCH_QUERY_FLAGS,
  HARD_BLOCKED_EXECUTABLES,
  HARD_BLOCKED_REMOVAL_EXECUTABLES,
  MAX_COMMAND_OUTPUT_BYTES,
  TIER1_EXECUTABLES,
  TIER1_GIT_SUBCOMMANDS,
  commandActionSchema,
  runCommandActionSchema,
  runCommandInputSchema,
  type CommandApprovalDecision,
  type CommandApprovalRequest,
  type CommandSandboxState,
  type CommandTier,
  type RunCommandInput,
} from './command-contract.ts';
import {
  SeatbeltSandbox,
  type CommandSandboxPort,
  type CommandSandboxRequest,
  type PreparedCommandSandbox,
} from './seatbelt-profile.ts';

/** App-layer readable/writable boundary one Task may address from a command. */
export type CommandClassificationContext = {
  guard: PathBoundaryGuard;
  /** Artifact directory; also the default working directory. */
  artifactDir: string;
  writableGrants: string[];
  readableContexts: string[];
};

export type ClassifiedCommand = {
  tier: CommandTier;
  /** Actual program launched; `/bin/sh` for shell commands. */
  executable: string;
  args: string[];
  /**
   * Model-facing command recorded on the timeline. Tier 1 git actually launches the hardened
   * `args` built by `tier1GitArgv`, which adds deterministic safety flags but no model input.
   */
  displayCommand: string;
  cwd: string;
  shell: boolean;
  allowNetwork: boolean;
  writable: boolean;
  reason: string;
};

const tier1Set: ReadonlySet<string> = new Set(TIER1_EXECUTABLES);
const blockedSet: ReadonlySet<string> = new Set(HARD_BLOCKED_EXECUTABLES);
const removalSet: ReadonlySet<string> = new Set(HARD_BLOCKED_REMOVAL_EXECUTABLES);
const gitReadSet: ReadonlySet<string> = new Set(TIER1_GIT_SUBCOMMANDS);
const gitBranchQuery: ReadonlySet<string> = new Set(GIT_BRANCH_QUERY_FLAGS);
const gitBranchMutation: ReadonlySet<string> = new Set(GIT_BRANCH_MUTATION_FLAGS);
const interpreterWrappers: ReadonlySet<string> = new Set(['bash', 'sh', 'zsh', 'dash', 'env', 'xargs']);
/** Programs whose argv can carry a script payload; credential markers inside them are scanned. */
const credentialScanExecutables: ReadonlySet<string> = new Set([
  ...interpreterWrappers, 'node', 'python', 'python3', 'perl', 'ruby', 'php', 'osascript',
]);
/** Tier 1 git globals that override repo config capable of launching programs or paging. */
const TIER1_GIT_GLOBAL_ARGS = ['--no-pager', '-c', 'core.fsmonitor=false', '-c', 'core.pager=cat'];
/** Diff-producing git subcommands also disable repo-configured external diff and textconv. */
const TIER1_GIT_DIFF_SUBCOMMANDS: ReadonlySet<string> = new Set(['diff', 'log', 'show']);
const TIER1_GIT_DIFF_ARGS = ['--no-ext-diff', '--no-textconv'];
/**
 * Model-supplied git options that execute programs, load config from the environment or relocate
 * the repository; any of them forces the whole call to Approval instead of running unsandboxed.
 */
const TIER1_GIT_FORBIDDEN_FLAGS = [
  '-c', '--config', '--config-env', '--exec-path', '--upload-pack', '--receive-pack',
  // Globals that take a separated value make the classifier and git disagree about which token
  // is the subcommand (`--namespace status reset --hard`), so they always need Approval.
  '-C', '--git-dir', '--work-tree', '--namespace',
];
/**
 * Tier 1 only launches a bare whitelist name. A path (absolute, `./git`, `..`) could point at a
 * model-written script in the Task Artifact dir, so any path form must go through Approval.
 */
function isBareExecutableName(executable: string): boolean {
  return !executable.includes('/') && !executable.includes('\\') && !executable.startsWith('.');
}

/** Write-capable or program-launching flags on otherwise read-only Tier 1 programs. */
function tier1ForbiddenFlag(executable: string, argument: string): boolean {
  if (executable === 'find') {
    return FIND_FORBIDDEN_FLAGS.some(flag => argument === flag)
      || argument.startsWith('-fprint') || argument.startsWith('-fprintf') || argument.startsWith('-fls');
  }
  if (executable === 'git') {
    return argument === '--output' || argument.startsWith('--output=')
      || argument === '--ext-diff' || argument === '--textconv'
      || TIER1_GIT_FORBIDDEN_FLAGS.some(flag => argument === flag || argument.startsWith(`${flag}=`));
  }
  if (executable === 'rg') {
    return argument === '--pre' || argument.startsWith('--pre=')
      || argument === '--pre-glob' || argument.startsWith('--pre-glob=')
      || argument === '--files-from' || argument.startsWith('--files-from=');
  }
  return false;
}

function parseInput(payload: unknown): RunCommandInput {
  const parsed = runCommandInputSchema.safeParse(payload);
  if (!parsed.success) {
    throw new UserError(parsed.error.issues[0]?.message ?? '受控命令参数无效。', 400);
  }
  return parsed.data;
}

function stripQuotes(token: string) {
  return token.replace(/^[`'"]+/, '').replace(/[`'"]+$/, '');
}

/**
 * Hard-block any token whose basename is a blocked executable or a removal command. Shell commands
 * are scanned at every position, and wrapper argv (env/xargs/bash -c …) is split so quoted payloads
 * cannot hide `sudo` behind the first command position. Exact basename match only, so ordinary
 * words containing the name (e.g. `sudoku`) are untouched; a literal bare `sudo` token is always
 * blocked even when used as data (`echo sudo`), which is an intentional conservative false positive.
 */
function assertNoBlockedTokens(tokens: string[]): void {
  for (const raw of tokens) {
    const token = stripQuotes(raw);
    if (!token) continue;
    const name = basename(token);
    if (blockedSet.has(name)) throw forbiddenExecutable(name, token);
    if (removalSet.has(name)) throw removalDenied(name, token);
  }
}

function tokenLooksLikePath(token: string, guard: PathBoundaryGuard): boolean {
  if (!token || token === '-' || token.startsWith('-')) return false;
  if (token.startsWith('~')) return true;
  if (isAbsolute(token)) return true;
  // `.` and `..` are directory operands, not patterns; otherwise `rg secret ..` slips past the
  // readable-boundary check and enumerates above a Folder Grant.
  if (token === '.' || token === '..') return true;
  if (token.startsWith('./') || token.startsWith('../') || token.includes('/')) return true;
  const name = basename(token).toLowerCase();
  if (name === '.env' || name.startsWith('.env.')) return name !== '.env.example' && name !== '.env.sample';
  return false;
}

function expandHome(token: string, guard: PathBoundaryGuard) {
  if (token === '~') return guard.homeDirectory;
  if (token.startsWith('~/')) return resolve(guard.homeDirectory, token.slice(2));
  return token;
}

/** Arguments worth a path check: flags and `--flag=value` keys are skipped, values are inspected. */
function pathCandidates(tokens: string[]): string[] {
  const candidates: string[] = [];
  for (const raw of tokens) {
    const token = stripQuotes(raw);
    if (!token) continue;
    if (token.startsWith('--') && token.includes('=')) {
      candidates.push(token.slice(token.indexOf('=') + 1));
      continue;
    }
    if (token.startsWith('-')) continue;
    candidates.push(token);
  }
  return candidates;
}

const SSH_LIKE_MARKERS = /(?:~\/|\/)\.(?:ssh|aws|gnupg|kube)(?=$|[\/\\\s"')])/i;
const DATA_MARKERS = /(?:^|[\s"'=:(/\\])data[\/\\](?:pi|backups|mcp-servers\.json|local-capabilities\.json)(?=$|[\/\\\s"')])/i;
const KEYCHAIN_MARKER = /(?:^|[\s"'=:(/\\])Library[\/\\]Keychains(?=$|[\/\\\s"')])/i;
const ENV_MARKER = /(?:^|[\s"'=:(/\\])(\.env(?:\.[A-Za-z0-9_-]+)?)(?=$|[\/\\\s"')])/gi;

/**
 * Conservative lexical scan of a shell command or interpreter `-c`/`-e` payload. A hard-blocked
 * credential path hidden inside quotes is still a Tier 3 refusal, never an Approval. Markers are
 * path-segment based (`~/.ssh`, any `/.aws/`, `data/pi`, `Library/Keychains`, `.env` basenames) so
 * ordinary words such as `process.env` or `sudoku` are untouched; `.env.example`/`.env.sample` stay
 * readable. This deliberately over-blocks a literal credential segment used only as data.
 */
function assertNoCredentialMarkers(text: string, token: string): void {
  const envMatches = [...text.matchAll(ENV_MARKER)]
    .map(match => match[1]!.toLowerCase())
    .filter(name => name !== '.env.example' && name !== '.env.sample');
  if (envMatches.length || SSH_LIKE_MARKERS.test(text) || DATA_MARKERS.test(text) || KEYCHAIN_MARKER.test(text)) {
    throw new UserError(
      `命令或脚本引用了硬禁凭据路径（${token.slice(0, 200)}），已被安全边界阻止；不会弹出审批。`,
      403,
    );
  }
}

function forbiddenExecutable(name: string, token: string): UserError {
  return new UserError(
    `命令「${name}」（${token}）属于提权或系统安全工具，已被硬禁止；不会弹出审批。`,
    403,
  );
}

function removalDenied(name: string, token: string): UserError {
  return new UserError(
    `禁止通过受控命令直接执行 ${name}（${token}）删除文件；请改用 fs_trash 经逐次审批移入系统废纸篓。`,
    403,
  );
}

async function ensureNotCredentialPath(
  token: string,
  cwd: string,
  context: CommandClassificationContext,
): Promise<void> {
  const candidate = expandHome(token, context.guard);
  const absolute = isAbsolute(candidate) ? candidate : resolve(cwd, candidate);
  const canonical = await context.guard.canonicalizeTarget(absolute);
  try {
    context.guard.assertNotHardBlocked(canonical.canonicalPath);
  } catch (error) {
    if (error instanceof UserError) {
      throw new UserError(`命令参数触及硬禁凭据路径（${token.slice(0, 200)}），已被安全边界阻止。`, 403);
    }
    throw error;
  }
}

async function resolveCwd(raw: string | undefined, context: CommandClassificationContext): Promise<string> {
  const candidate = raw === undefined
    ? context.artifactDir
    : isAbsolute(raw) ? raw : resolve(context.artifactDir, raw);
  const canonical = await context.guard.canonicalizeTarget(candidate);
  if (!canonical.exists) throw new UserError('命令工作目录不存在。', 404);
  if (!canonical.isDirectory) throw new UserError('命令工作目录不是文件夹。', 400);
  try {
    context.guard.assertNotHardBlocked(canonical.canonicalPath);
  } catch {
    throw new UserError('命令工作目录属于硬禁凭据或系统目录。', 403);
  }
  const roots = [context.artifactDir, ...context.writableGrants, ...context.readableContexts];
  if (!roots.some(root => context.guard.isWithinRoot(canonical.canonicalPath, root))) {
    throw new UserError('命令工作目录不在当前任务的可读边界内。', 403);
  }
  return canonical.canonicalPath;
}

async function assertReadableArguments(
  tokens: string[],
  cwd: string,
  context: CommandClassificationContext,
): Promise<void> {
  const roots = [context.artifactDir, ...context.writableGrants, ...context.readableContexts];
  for (const raw of pathCandidates(tokens)) {
    const token = expandHome(raw, context.guard);
    if (!tokenLooksLikePath(raw, context.guard) && !tokenLooksLikePath(token, context.guard)) continue;
    const absolute = isAbsolute(token) ? token : resolve(cwd, token);
    const canonical = await context.guard.canonicalizeTarget(absolute);
    // A pure relative token that does not exist is far more likely a filter/pattern than a path.
    const traverses = token.includes('..');
    if (!canonical.exists && !isAbsolute(token) && !traverses) continue;
    if (!roots.some(root => context.guard.isWithinRoot(canonical.canonicalPath, root))) {
      throw new UserError(
        `路径参数「${raw.slice(0, 200)}」超出当前任务的可读边界，只读命令不得访问。`,
        403,
      );
    }
  }
}

/** `cat`/`head`/`tail` may only read regular files: devices and FIFOs can block or stream forever. */
async function assertTier1FileArguments(
  executable: string,
  args: string[],
  cwd: string,
  context: CommandClassificationContext,
): Promise<void> {
  if (executable !== 'cat' && executable !== 'head' && executable !== 'tail') return;
  const operands: string[] = [];
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index]!;
    if (argument === '-n' || argument === '-c' || argument === '--lines' || argument === '--bytes') {
      index += 1;
      continue;
    }
    if (argument.startsWith('-')) continue;
    operands.push(argument);
  }
  for (const operand of operands) {
    const token = expandHome(operand, context.guard);
    const absolute = isAbsolute(token) ? token : resolve(cwd, token);
    const canonical = await context.guard.canonicalizeTarget(absolute);
    if (!canonical.exists) continue;
    const info = await stat(canonical.canonicalPath).catch(() => null);
    if (!info) continue;
    if (canonical.canonicalPath === '/dev/null' || canonical.canonicalPath.startsWith('/dev/')
      || info.isFIFO() || info.isSocket() || info.isCharacterDevice() || info.isBlockDevice()) {
      throw new UserError(`只读命令 ${executable} 只能读取普通文件，不能读取设备或管道（${operand.slice(0, 200)}）。`, 403);
    }
    if (!info.isFile()) {
      throw new UserError(`只读命令 ${executable} 只能读取普通文件（${operand.slice(0, 200)} 不是文件）。`, 403);
    }
  }
}

function classifyGit(args: string[]): string | null {
  // A `--` before any subcommand means git treats the next token as a path, not a subcommand.
  const separator = args.indexOf('--');
  const scan = separator >= 0 ? args.slice(0, separator) : args;
  const positionals = scan.filter(argument => !argument.startsWith('-'));
  const subcommand = positionals[0];
  if (!subcommand || !gitReadSet.has(subcommand)) return 'git 子命令不在只读免批集合内';
  if (subcommand !== 'branch') return null;
  const flags = scan.filter(argument => argument.startsWith('-'));
  const mutates = flags.some(flag => {
    const base = flag.includes('=') ? flag.slice(0, flag.indexOf('=')) : flag;
    return gitBranchMutation.has(flag) || gitBranchMutation.has(base);
  });
  if (mutates) return 'git branch 的创建/删除/重命名参数需要逐次审批';
  const patterns = positionals.slice(1);
  if (patterns.length > 0 && !flags.some(flag => gitBranchQuery.has(flag))) {
    return 'git branch 仅允许只读查询参数（如 --list / -a / -v）';
  }
  return null;
}

/**
 * Actual Tier 1 git argv. Forced globals land before the subcommand; diff hardening lands right
 * after the subcommand and before model args, so `git diff -- <path>` keeps `--` as the separator.
 */
export function tier1GitArgv(rawArgs: string[]): string[] {
  const separator = rawArgs.indexOf('--');
  const scan = separator >= 0 ? rawArgs.slice(0, separator) : rawArgs;
  const index = scan.findIndex(argument => !argument.startsWith('-'));
  if (index < 0) return [...TIER1_GIT_GLOBAL_ARGS, ...rawArgs];
  const subcommand = rawArgs[index]!;
  const argv = [...TIER1_GIT_GLOBAL_ARGS, ...rawArgs.slice(0, index), subcommand];
  if (TIER1_GIT_DIFF_SUBCOMMANDS.has(subcommand)) argv.push(...TIER1_GIT_DIFF_ARGS);
  return [...argv, ...rawArgs.slice(index + 1)];
}

/**
 * Pure tier decision with app-layer path validation. Tier 3 throws a 403 before any Approval;
 * anything not provably read-only becomes Tier 2 instead of silently running without a gate.
 */
export async function classifyCommand(
  payload: unknown,
  context: CommandClassificationContext,
): Promise<ClassifiedCommand> {
  const input = parseInput(payload);
  const cwd = await resolveCwd(input.cwd, context);
  const shell = input.command !== undefined;
  const rawArgs = shell ? [] : [...(input.args ?? [])];
  const displayCommand = shell
    ? input.command!
    : [input.executable!, ...rawArgs].join(' ');
  const shellTokens = shell ? input.command!.split(/\s+/).filter(Boolean).map(stripQuotes) : [];
  const executableName = shell ? null : basename(input.executable!);

  if (executableName && blockedSet.has(executableName)) {
    throw forbiddenExecutable(executableName, displayCommand);
  }
  if (shell) {
    assertNoBlockedTokens(shellTokens);
    assertNoCredentialMarkers(input.command!, input.command!);
  } else {
    if (executableName && removalSet.has(executableName)) {
      throw removalDenied(executableName, displayCommand);
    }
    if (executableName && interpreterWrappers.has(executableName)) {
      assertNoBlockedTokens(rawArgs.flatMap(argument => argument.split(/\s+/).filter(Boolean)));
    }
    if (executableName && credentialScanExecutables.has(executableName)) {
      for (const argument of rawArgs) assertNoCredentialMarkers(argument, argument);
    }
  }

  for (const token of pathCandidates(shell ? shellTokens : rawArgs)) {
    if (!tokenLooksLikePath(token, context.guard)) continue;
    await ensureNotCredentialPath(token, cwd, context);
  }

  const tier2 = (reason: string): ClassifiedCommand => ({
    tier: 2,
    executable: shell ? '/bin/sh' : input.executable!,
    args: shell ? ['-c', input.command!] : rawArgs,
    displayCommand,
    cwd,
    shell,
    allowNetwork: input.allowNetwork === true,
    writable: input.writable === true,
    reason,
  });

  if (shell) return tier2('shell 管道与任意脚本解释器需要逐次审批');
  if (input.allowNetwork === true) return tier2('命令显式请求联网，需要逐次审批');
  if (input.writable === true) return tier2('命令显式请求写入变更，需要逐次审批');
  if (!isBareExecutableName(input.executable!)) {
    return tier2('路径形式的可执行程序需要逐次审批，并在 OS 沙箱内运行');
  }
  if (!tier1Set.has(executableName!)) return tier2('该可执行程序不在只读免批白名单内');
  if (rawArgs.some(argument => tier1ForbiddenFlag(executableName!, argument))) {
    return tier2(`${executableName} 的写入/外部程序参数需要逐次审批`);
  }
  if (executableName === 'git') {
    const demotion = classifyGit(rawArgs);
    if (demotion) return tier2(demotion);
  }
  await assertReadableArguments(rawArgs, cwd, context);
  await assertTier1FileArguments(executableName!, rawArgs, cwd, context);

  return {
    tier: 1,
    executable: input.executable!,
    args: executableName === 'git' ? tier1GitArgv(rawArgs) : rawArgs,
    displayCommand,
    cwd,
    shell: false,
    allowNetwork: false,
    writable: false,
    reason: '固定只读白名单，应用层边界内免批执行',
  };
}

/** App-layer boundaries owned by the ticket 03 local file capability. */
export type CommandBoundarySource = {
  readonly pathLocks?: PathLockManager;
  resolveTaskBoundaries(taskId: string, sessionId: string): Promise<{
    artifactDir: string;
    writableGrants: string[];
    readableContexts: string[];
  }>;
};

export type CommandCapabilityOptions = {
  dataDirectory: string;
  guard: PathBoundaryGuard;
  boundaries: CommandBoundarySource;
  pathLocks?: PathLockManager;
  preferences?: LocalCapabilitiesPreferences | null;
  sandbox?: CommandSandboxPort;
};

type ApprovalHandler = (
  run: CapabilityRun,
  request: CommandApprovalRequest,
) => Promise<CommandApprovalDecision>;

/** How long a SIGTERMed process group gets before SIGKILL; the Run itself has no short timeout. */
export const COMMAND_TERMINATE_GRACE_MS = 2_000;

const SENSITIVE_ENV = /^(?:OPENAI_|ANTHROPIC_|AWS_)|TOKEN|SECRET|KEY/i;

/** Minimal child environment: host credentials, provider keys and tokens never reach a command. */
export function commandEnvironment(base: NodeJS.ProcessEnv, tempDir: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(base)) {
    if (value === undefined) continue;
    const allowed = key === 'PATH' || key === 'HOME' || key === 'LANG' || key === 'TMPDIR'
      || key.startsWith('LC_');
    if (!allowed || SENSITIVE_ENV.test(key)) continue;
    env[key] = value;
  }
  env.TMPDIR = tempDir;
  env.NO_COLOR = '1';
  return env;
}

/**
 * Git children never read host/repo-independent config that can launch programs, never prompt and
 * never page. Repo-local config still works, but Tier 1 argv also overrides executable hooks.
 */
export function gitCommandEnvironment(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  env.GIT_CONFIG_GLOBAL = '/dev/null';
  env.GIT_CONFIG_SYSTEM = '/dev/null';
  env.GIT_CONFIG_NOSYSTEM = '1';
  env.GIT_PAGER = 'cat';
  env.GIT_TERMINAL_PROMPT = '0';
  // Read-only git commands must not refresh `.git/index` (or take index.lock) in a granted repo.
  env.GIT_OPTIONAL_LOCKS = '0';
  return env;
}

class TailBuffer {
  readonly #limit: number;
  #chunks: Buffer[] = [];
  #bytes = 0;
  #dropped = 0;

  constructor(limit: number) {
    this.#limit = limit;
  }

  push(chunk: Buffer): void {
    this.#chunks.push(chunk);
    this.#bytes += chunk.length;
    while (this.#bytes > this.#limit && this.#chunks.length > 0) {
      const first = this.#chunks[0]!;
      const overflow = this.#bytes - this.#limit;
      if (first.length <= overflow) {
        this.#chunks.shift();
        this.#bytes -= first.length;
        this.#dropped += first.length;
      } else {
        this.#chunks[0] = first.subarray(overflow);
        this.#bytes -= overflow;
        this.#dropped += overflow;
      }
    }
  }

  get truncated(): boolean { return this.#dropped > 0; }

  tail(): Buffer {
    const bytes = Buffer.concat(this.#chunks);
    // Never start the model-visible tail in the middle of a UTF-8 code point.
    let start = 0;
    while (start < bytes.length && start < 3 && (bytes[start]! & 0xc0) === 0x80) start += 1;
    return start ? bytes.subarray(start) : bytes;
  }
}

function exitCodeOf(code: number | null, signal: NodeJS.Signals | null): number | null {
  if (code !== null) return code;
  if (!signal) return null;
  const number = osConstants.signals[signal];
  return typeof number === 'number' ? 128 + number : null;
}

/**
 * Main-process owner of controlled commands: three-tier classification, per-action Approval for
 * anything not provably read-only, minimal env, process-group lifecycle, tail-truncated output and
 * the macOS Seatbelt gate. Tier 3 and a disabled master switch never spawn or prompt.
 */
export class CommandCapability implements CapabilityAdapter {
  readonly id = COMMAND_CAPABILITY_ID;
  readonly #dataDirectory: string;
  readonly #guard: PathBoundaryGuard;
  readonly #boundaries: CommandBoundarySource;
  readonly #pathLocks: PathLockManager;
  readonly #preferences: LocalCapabilitiesPreferences | null;
  readonly #sandbox: CommandSandboxPort;
  readonly #activeGroups = new Set<number>();
  #approvalHandler: ApprovalHandler | null = null;

  constructor(input: CommandCapabilityOptions) {
    this.#dataDirectory = input.dataDirectory;
    this.#guard = input.guard;
    this.#boundaries = input.boundaries;
    this.#pathLocks = input.pathLocks ?? input.boundaries.pathLocks ?? new PathPrefixLockManager();
    this.#preferences = input.preferences ?? null;
    this.#sandbox = input.sandbox ?? new SeatbeltSandbox();
  }

  /** Workbench bridges this to `InterventionCoordinator.awaitApproval`; no Electron import here. */
  setApprovalHandler(handler: ApprovalHandler | null): void {
    this.#approvalHandler = handler;
  }

  async sandboxStatus(): Promise<CommandSandboxState> {
    try {
      return await this.#sandbox.status();
    } catch {
      return { available: false, platform: process.platform, reason: 'OS 沙箱状态探测失败' };
    }
  }

  async setCommandsEnabled(enabled: boolean): Promise<void> {
    if (!this.#preferences) throw new UserError('受控命令设置暂不可用。', 503);
    await this.#preferences.set({ commandsEnabled: enabled });
  }

  async execute(run: CapabilityRun, payload: unknown): Promise<CapabilityOutcome> {
    run.signal.throwIfAborted();
    if (!run.active()) throw new UserError('当前任务已结束。', 409);
    const action = (() => {
      const parsed = runCommandActionSchema.safeParse(payload);
      if (!parsed.success) throw new UserError(parsed.error.issues[0]?.message ?? '受控命令参数无效。', 400);
      return parsed.data;
    })();
    if (run.role !== 'task' || !run.taskId) throw new UserError('只有后台任务可以执行受控命令。', 403);
    const settings = this.#preferences ? await this.#preferences.load() : null;
    if (settings && !settings.commandsEnabled) {
      throw new UserError('受控命令已在设置中关闭，未启动任何进程或审批。', 403);
    }
    const boundaries = await this.#boundaries.resolveTaskBoundaries(run.taskId, run.session.sessionId);
    // The Artifact dir may not exist yet on a brand-new Task; the command's default cwd needs it.
    await mkdir(boundaries.artifactDir, { recursive: true, mode: 0o700 });
    const context: CommandClassificationContext = {
      guard: this.#guard,
      artifactDir: boundaries.artifactDir,
      writableGrants: boundaries.writableGrants,
      readableContexts: boundaries.readableContexts,
    };
    const classification = await classifyCommand({
      executable: action.executable,
      command: action.command,
      args: action.args,
      cwd: action.cwd,
      shell: action.shell,
      allowNetwork: action.allowNetwork,
      writable: action.writable,
    }, context);
    const sandboxState = await this.sandboxStatus();

    if (classification.tier === 2) {
      const decision = await this.#approve(run, classification, sandboxState);
      run.signal.throwIfAborted();
      if (!decision.approved) {
        throw new UserError('已拒绝本次命令执行，未启动任何进程。', 403);
      }
      // The approval is a human gate, not a snapshot: re-read the global switch and the latest
      // grants before spawning. A revoked grant must not stay in the Seatbelt profile, and a
      // settings change during the wait must not start a process.
      const latestSettings = this.#preferences ? await this.#preferences.load() : null;
      if (latestSettings && !latestSettings.commandsEnabled) {
        throw new UserError('受控命令已在审批期间关闭，未启动任何进程。', 403);
      }
      if (!run.active()) throw new UserError('当前任务已结束，命令未执行。', 409);
      const latestBoundaries = await this.#boundaries.resolveTaskBoundaries(run.taskId, run.session.sessionId);
      await mkdir(latestBoundaries.artifactDir, { recursive: true, mode: 0o700 });
      const latestClassification = await classifyCommand({
        executable: action.executable,
        command: action.command,
        args: action.args,
        cwd: action.cwd,
        shell: action.shell,
        allowNetwork: action.allowNetwork,
        writable: action.writable,
      }, {
        guard: this.#guard,
        artifactDir: latestBoundaries.artifactDir,
        writableGrants: latestBoundaries.writableGrants,
        readableContexts: latestBoundaries.readableContexts,
      });
      const lockRequests = await this.#lockRequestsForCommand(
        latestClassification,
        action.args ?? [],
        latestBoundaries,
      );
      return this.#pathLocks.acquire(
        lockRequests,
        () => this.#spawnCommand(run, latestClassification, latestBoundaries.artifactDir,
          latestBoundaries.writableGrants, sandboxState),
        { signal: run.signal },
      );
    }

    const lockRequests = await this.#lockRequestsForCommand(classification, action.args ?? [], boundaries);
    return this.#pathLocks.acquire(
      lockRequests,
      () => this.#spawnCommand(run, classification, boundaries.artifactDir, boundaries.writableGrants, sandboxState),
      { signal: run.signal },
    );
  }

  async #lockRequestsForCommand(
    command: ClassifiedCommand,
    rawArgs: readonly string[],
    boundaries: { artifactDir: string; writableGrants: string[]; readableContexts: string[] },
  ): Promise<PathLockRequest[]> {
    const requests: PathLockRequest[] = [];
    const inArtifact = (path: string) => this.#guard.isWithinRoot(path, boundaries.artifactDir);
    if (command.tier === 2) {
      // Seatbelt allows writes to every shared Folder Grant (plus the Task-private artifactDir).
      // Lock all shared Folder Grants for write while explicitly excluding the Task's private artifactDir.
      for (const grant of boundaries.writableGrants) {
        if (!inArtifact(grant)) requests.push({ path: grant, mode: 'write' });
      }
      if (!inArtifact(command.cwd)
        && boundaries.readableContexts.some(root => this.#guard.isWithinRoot(command.cwd, root))) {
        requests.push({ path: command.cwd, mode: 'read' });
      }
      return requests;
    }

    const sharedRoots = [...boundaries.writableGrants, ...boundaries.readableContexts];
    if (!inArtifact(command.cwd) && sharedRoots.some(root => this.#guard.isWithinRoot(command.cwd, root))) {
      requests.push({ path: command.cwd, mode: 'read' });
    }
    for (const raw of pathCandidates([...rawArgs])) {
      const token = expandHome(raw, this.#guard);
      if (!tokenLooksLikePath(raw, this.#guard) && !tokenLooksLikePath(token, this.#guard)) continue;
      const absolute = isAbsolute(token) ? token : resolve(command.cwd, token);
      const canonical = await this.#guard.canonicalizeTarget(absolute);
      if (inArtifact(canonical.canonicalPath)) continue;
      if (sharedRoots.some(root => this.#guard.isWithinRoot(canonical.canonicalPath, root))) {
        requests.push({ path: canonical.canonicalPath, mode: 'read' });
      }
    }
    return requests;
  }

  async resolveArtifactPath(input: {
    session: CapabilitySession;
    event: AgentStoredEvent;
    path: string;
  }): Promise<string | null> {
    const action = input.event.commandAction;
    if (!action?.logPath || action.truncated !== true) return null;
    if (input.event.agentId !== input.session.sessionId) throw new UserError('该命令日志不属于当前任务。', 403);
    if (input.path !== action.logPath) throw new UserError('该命令日志未登记在当前任务事件中。', 403);
    const taskId = input.session.taskId;
    if (!taskId) throw new UserError('该命令日志缺少任务归属。', 403);
    const root = join(this.#dataDirectory, 'artifacts', taskId);
    const canonical = await this.#guard.canonicalizeTarget(join(root, action.logPath));
    this.#guard.assertNotHardBlocked(canonical.canonicalPath);
    if (!this.#guard.isWithinRoot(canonical.canonicalPath, root)) {
      throw new UserError('命令日志超出任务受管目录。', 403);
    }
    const info = await stat(canonical.canonicalPath).catch(() => null);
    if (!info?.isFile()) throw new UserError('命令日志不存在。', 404);
    return canonical.canonicalPath;
  }

  formatContextPrompt(): string | null { return null; }

  captureMilestone(): Promise<AgentEvent | null> { return Promise.resolve(null); }

  isOutcomeUncertain(): boolean { return false; }

  async cleanupSession(): Promise<void> {}

  shutdown(): void {
    // Host shutdown must not leave an approved batch job running without its Run.
    for (const pid of this.#activeGroups) {
      try { process.kill(-pid, 'SIGKILL'); } catch { /* group already gone */ }
    }
    this.#activeGroups.clear();
    this.#approvalHandler = null;
  }

  async #approve(
    run: CapabilityRun,
    command: ClassifiedCommand,
    sandboxState: CommandSandboxState,
  ): Promise<CommandApprovalDecision> {
    const handler = this.#approvalHandler;
    if (!handler) throw new UserError('受控命令审批暂不可用。', 503);
    const grants = await this.#boundaries.resolveTaskBoundaries(run.taskId!, run.session.sessionId);
    const request: CommandApprovalRequest = {
      actionSummary: `运行命令：${command.displayCommand}`.slice(0, 300),
      targetApp: '终端',
      riskReason: '该命令不属于固定只读白名单；获批后会在受控边界内执行。',
      detailLines: [
        `命令：${command.displayCommand}`.slice(0, 300),
        `工作目录：${command.cwd}`.slice(0, 300),
        `可写目录：${[grants.artifactDir, ...grants.writableGrants].join('；').slice(0, 280)}`,
        `网络：${command.allowNetwork ? '已申请联网（仅本次）' : '默认断网'}`,
        `OS 沙箱：${sandboxState.available ? 'macOS Seatbelt 已启用' : '不可用（无内核隔离）'}`,
      ],
      ...(sandboxState.available
        ? {}
        : { sandboxWarning: '当前环境没有可用的 OS 沙箱；获批后命令将以无内核隔离方式运行。' }),
    };
    const decision = await handler(run, request);
    run.signal.throwIfAborted();
    return decision;
  }

  async #spawnCommand(
    run: CapabilityRun,
    command: ClassifiedCommand,
    artifactDir: string,
    writableGrants: string[],
    sandboxState: CommandSandboxState,
  ): Promise<CapabilityOutcome> {
    run.signal.throwIfAborted();
    await mkdir(artifactDir, { recursive: true, mode: 0o700 });
    const id = randomUUID();
    const logRelative = `command-${id}.log`;
    const logPath = join(artifactDir, logRelative);
    const log = createWriteStream(logPath, { flags: 'wx', mode: 0o600 });
    let logBroken = false;
    log.on('error', () => { logBroken = true; });
    const tempDir = await mkdtemp(join(tmpdir(), 'walla-command-'));
    let keepLog = false;
    let sandboxed: PreparedCommandSandbox | null = null;
    let executable = command.executable;
    let args = [...command.args];
    try {
      if (command.tier === 2 && sandboxState.available) {
        const request: CommandSandboxRequest = {
          artifactDir,
          writableGrants,
          tempDir,
          allowNetwork: command.allowNetwork,
          dataDirectory: this.#dataDirectory,
          homeDirectory: this.#guard.homeDirectory,
        };
        try {
          sandboxed = await this.#sandbox.prepare(request);
        } catch {
          throw new UserError('OS 沙箱无法启动，已按 fail-closed 阻止本次执行。', 503);
        }
        executable = sandboxed.executable;
        args = [...sandboxed.args, command.executable, ...command.args];
      }

      run.signal.throwIfAborted();
      const env = commandEnvironment(process.env, tempDir);
      if (!command.shell && basename(command.executable) === 'git') gitCommandEnvironment(env);
      const tail = new TailBuffer(MAX_COMMAND_OUTPUT_BYTES);
      let child: ReturnType<typeof spawn>;
      try {
        child = spawn(executable, args, {
          cwd: command.cwd,
          env,
          detached: true,
          stdio: ['ignore', 'pipe', 'pipe'],
        });
      } catch {
        throw new UserError('无法启动该命令，请检查可执行程序与参数。', 400);
      }
      const pid = child.pid ?? null;
      if (pid) this.#activeGroups.add(pid);
      let aborted = false;
      let killTimer: ReturnType<typeof setTimeout> | null = null;
      const terminate = (signal: NodeJS.Signals) => {
        if (!pid) return;
        try { process.kill(-pid, signal); }
        catch {
          try { process.kill(pid, signal); } catch { /* already gone */ }
        }
      };
      const onAbort = () => {
        if (aborted) return;
        aborted = true;
        terminate('SIGTERM');
        killTimer = setTimeout(() => terminate('SIGKILL'), COMMAND_TERMINATE_GRACE_MS);
        killTimer.unref?.();
      };
      run.signal.addEventListener('abort', onAbort, { once: true });
      if (run.signal.aborted) onAbort();
      child.stdout?.on('data', (chunk: Buffer) => { tail.push(chunk); log.write(chunk); });
      child.stderr?.on('data', (chunk: Buffer) => { tail.push(chunk); log.write(chunk); });

      let spawnError: NodeJS.ErrnoException | null = null;
      const exited = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>(resolveExit => {
        child.once('error', error => {
          spawnError = error as NodeJS.ErrnoException;
          resolveExit({ code: null, signal: null });
        });
        child.once('close', (code, signal) => resolveExit({ code, signal }));
      });
      try {
        const result = await exited;
        if (pid) this.#activeGroups.delete(pid);
        if (child.stdout) child.stdout.destroy();
        if (child.stderr) child.stderr.destroy();
        if (aborted || run.signal.aborted) throw new UserError('命令已随任务停止，整组进程已终止。', 409);
        if (spawnError) {
          if (sandboxed) {
            throw new UserError('OS 沙箱进程无法启动，已按 fail-closed 阻止本次执行。', 503);
          }
          throw new UserError('无法启动该命令，请检查可执行程序是否存在。', 400);
        }
        const output = tail.tail().toString('utf8');
        const stderrTail = output;
        if (sandboxed && (result.code === 65 || result.code === 71) && /^sandbox-exec:/m.test(stderrTail)) {
          throw new UserError('OS 沙箱加载策略失败，已阻止本次执行。', 503);
        }
        const exitCode = exitCodeOf(result.code, result.signal);
        await finishLog(log);
        let keptLogPath: string | undefined;
        if (tail.truncated && !logBroken) {
          const info = await stat(logPath).catch(() => null);
          if (info?.isFile()) {
            keptLogPath = logRelative;
            keepLog = true;
          }
        }
        const commandAction = commandActionSchema.parse({
          command: command.displayCommand.slice(0, 2000),
          cwd: command.cwd.slice(0, 2000),
          tier: command.tier,
          network: command.allowNetwork,
          writable: command.writable,
          exitCode,
          truncated: tail.truncated,
          ...(keptLogPath ? { logPath: keptLogPath } : {}),
        });
        const text = `命令已结束（退出码 ${exitCode ?? '无'}）${tail.truncated ? '；输出已截断，完整日志见任务产物。' : ''}`;
        return {
          event: eventSchema.parse({ kind: 'command', text, exitCode, commandAction }),
          data: {
            command: command.displayCommand,
            cwd: command.cwd,
            tier: command.tier,
            network: command.allowNetwork,
            writable: command.writable,
            exitCode,
            signal: result.signal,
            truncated: tail.truncated,
            output,
            ...(keptLogPath ? { logPath: keptLogPath } : {}),
          },
        };
      } finally {
        run.signal.removeEventListener('abort', onAbort);
        if (killTimer) clearTimeout(killTimer);
        if (pid) this.#activeGroups.delete(pid);
      }
    } finally {
      await finishLog(log);
      if (!keepLog) await unlink(logPath).catch(() => {});
      await sandboxed?.cleanup();
      await rm(tempDir, { recursive: true, force: true }).catch(() => {});
    }
  }
}

function finishLog(log: ReturnType<typeof createWriteStream>): Promise<void> {
  if (log.closed || log.destroyed) return Promise.resolve();
  return new Promise(resolveFinish => {
    log.once('close', () => resolveFinish());
    log.once('error', () => resolveFinish());
    log.end();
  });
}
