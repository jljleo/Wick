import { createHash } from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import { copyFile, mkdir, readFile, realpath, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, relative } from 'node:path';
import type { BrowserExecutionResult, BrowserExecutor } from './worker-runtime.ts';

const CDP_MARKER = /GOALLEAD_CDP_URL=(\S+)/;
type Launched = { child: ChildProcessWithoutNullStreams; cdpUrl: string };

function capped(current: string, chunk: string, max: number) {
  const remaining = Math.max(0, max - current.length);
  return { value: current + chunk.slice(0, remaining), truncated: chunk.length > remaining };
}
function result(outcome: BrowserExecutionResult['outcome'], exitCode: number | null, stdout: string, stderr: string, truncated: boolean, message: string | null = null): BrowserExecutionResult {
  return { outcome, exitCode, stdout, stderr, screenshots: [], truncated, message };
}
function kill(child: ChildProcessWithoutNullStreams, signal: NodeJS.Signals = 'SIGKILL', group = true) {
  if (child.pid === undefined) return;
  try {
    if (process.platform !== 'win32' && group) process.kill(-child.pid, signal);
    else child.kill(signal);
  } catch { /* The process may already have exited. */ }
}
function environment(workspace: string, session: string, executionId?: string, logFile?: string): NodeJS.ProcessEnv {
  const harness = join(workspace, 'harness', session);
  const digest = createHash('sha256').update(`${workspace}\0${session}`).digest('hex').slice(0, 20);
  const runtime = process.platform === 'win32' ? join(harness, 'runtime') : join('/tmp', `gw-${digest}`);
  return {
    PATH: process.env.PATH, HOME: homedir(), TMPDIR: process.env.TMPDIR, SystemRoot: process.env.SystemRoot,
    ANONYMIZED_TELEMETRY: 'false', BH_TELEMETRY: '0', BROWSER_HARNESS_TELEMETRY: '0', BH_RECORD: '0',
    BU_NAME: session, BH_AGENT_WORKSPACE: workspace, BROWSER_WORKER_WORKSPACE: workspace,
    BH_HOME: join(workspace, 'harness-home'), BH_RUNTIME_DIR: runtime, BH_TMP_DIR: join(harness, 'tmp'),
    GOALLEAD_WORKER_SESSION: session,
    ...(logFile ? { GOALLEAD_LOG_FILE: logFile } : {}),
    ...(executionId ? { GOALLEAD_WORKER_EXECUTION_ID: executionId } : {}),
  };
}

export function createLocalBrowserExecutor(input: {
  workspace: string;
  command: string[];
  launcherCommand?: string[];
  logFile?: string;
  readDaemonEnvironment?: (pid: number) => Promise<string[] | null>;
}): BrowserExecutor {
  const command = input.command[0] ?? '';
  if (!command) throw new Error('缺少 Browser Use CLI 命令。');
  const args = input.command.slice(1);
  const logFile = input.logFile ?? process.env.GOALLEAD_LOG_FILE;
  const launchers = new Map<string, Promise<Launched>>();
  let canonicalWorkspace: string | undefined;

  async function launcher(session: string, workspace: string, executionId: string, signal: AbortSignal): Promise<Launched> {
    const existing = launchers.get(session);
    if (existing) return existing;
    if (!input.launcherCommand?.length) throw new Error('缺少隔离 Chromium launcher。');
    const promise = startLauncher(input.launcherCommand, workspace, session, executionId, logFile, signal);
    launchers.set(session, promise);
    try { return await promise; }
    catch (error) { launchers.delete(session); throw error; }
  }

  async function close() {
    const sessions = [...launchers.keys()];
    await Promise.allSettled(sessions.map(session => stopDaemon(
      command,
      args,
      environment(canonicalWorkspace ?? input.workspace, session, undefined, logFile),
      input.readDaemonEnvironment ?? daemonEnvironment,
    )));
    const running = await Promise.allSettled([...launchers.values()]);
    await Promise.all(running.map(async item => {
      if (item.status !== 'fulfilled') return;
      const { child } = item.value;
      if (child.exitCode !== null) return;
      const closed = new Promise(resolve => child.once('close', resolve));
      kill(child, 'SIGTERM', false);
      await Promise.race([closed, new Promise(resolve => setTimeout(() => { kill(child); resolve(undefined); }, 3000))]);
    }));
    launchers.clear();
  }

  const executor: BrowserExecutor = async (request, signal) => {
    if (signal.aborted) return result('cancelled', null, '', '', false);
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; controller.abort(); }, request.timeoutMs);
    const onAbort = () => controller.abort();
    signal.addEventListener('abort', onAbort, { once: true });
    try {
      const workspace = canonicalWorkspace ??= await realpath(await mkdir(input.workspace, { recursive: true, mode: 0o700 }).then(() => input.workspace));
      if (controller.signal.aborted) return result(timedOut ? 'timed_out' : 'cancelled', null, '', '', false);
      const env = environment(workspace, request.session, request.executionId, logFile);
      if (input.launcherCommand) env.BU_CDP_WS = (await launcher(request.session, workspace, request.executionId, controller.signal)).cdpUrl;
      if (controller.signal.aborted) return result(timedOut ? 'timed_out' : 'cancelled', null, '', '', false);
      const child = spawn(command, args, { cwd: workspace, env, shell: false, detached: process.platform !== 'win32', stdio: 'pipe' });
      let stdout = '', stderr = '', truncated = false, stdinFailed = false;
      const onChildAbort = () => kill(child);
      controller.signal.addEventListener('abort', onChildAbort, { once: true });
      child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8');
      child.stdout.on('data', chunk => { const next = capped(stdout, chunk, 64_000); stdout = next.value; truncated ||= next.truncated; });
      child.stderr.on('data', chunk => { const next = capped(stderr, chunk, 16_000); stderr = next.value; truncated ||= next.truncated; });
      child.stdin.on('error', error => { stdinFailed = true; if (!stderr) stderr = error.message; });
      child.stdin.end(request.code);

      return await new Promise<BrowserExecutionResult>(resolveResult => {
        let settled = false;
        const finish = (value: BrowserExecutionResult) => {
          if (settled) return;
          settled = true; controller.signal.removeEventListener('abort', onChildAbort); resolveResult(value);
        };
        child.once('error', error => finish(result('unavailable', null, stdout, stderr, truncated, error.message)));
        child.once('close', exitCode => {
          const outcome = timedOut ? 'timed_out' : controller.signal.aborted ? 'cancelled' : stdinFailed || exitCode !== 0 ? 'failed' : 'completed';
          const code = outcome === 'completed' || outcome === 'failed' ? exitCode : null;
          void screenshots(workspace, stdout, request.executionId).then(paths => {
            if (paths.length > 4) truncated = true;
            finish({ ...result(outcome, code, stdout, stderr, truncated), screenshots: paths.slice(0, 4) });
          }).catch(error => finish(result('unavailable', null, stdout, stderr, truncated, error instanceof Error ? error.message : '截图读取失败。')));
        });
      });
    } catch (error) {
      if (controller.signal.aborted) return result(timedOut ? 'timed_out' : 'cancelled', null, '', '', false);
      throw error;
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
    }
  };
  executor.close = close;
  return executor;
}

async function startLauncher(command: string[], workspace: string, session: string, executionId: string, logFile: string | undefined, signal: AbortSignal): Promise<Launched> {
  const [executable, ...args] = command;
  if (!executable) throw new Error('缺少隔离 Chromium launcher。');
  const child = spawn(executable, [...args, join(workspace, 'profiles', session)], {
    cwd: workspace, env: environment(workspace, session, executionId, logFile), shell: false, detached: process.platform !== 'win32', stdio: 'pipe',
  });
  child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8');
  return new Promise<Launched>((resolve, reject) => {
    let stdout = '', stderr = '', settled = false;
    const finish = (error?: Error, launched?: Launched) => {
      if (settled) return;
      settled = true; clearTimeout(timer); signal.removeEventListener('abort', onAbort);
      if (error) { kill(child); reject(error); } else if (launched) resolve(launched);
    };
    const timer = setTimeout(() => finish(new Error('隔离 Chromium 启动超时。')), 30_000);
    const onAbort = () => finish(new Error('隔离 Chromium 启动已取消。'));
    signal.addEventListener('abort', onAbort, { once: true });
    child.stdout.on('data', chunk => {
      stdout = capped(stdout, chunk, 16_000).value;
      const cdpUrl = CDP_MARKER.exec(stdout)?.[1];
      if (cdpUrl) finish(undefined, { child, cdpUrl });
    });
    child.stderr.on('data', chunk => { stderr = capped(stderr, chunk, 16_000).value; });
    child.once('error', error => finish(error));
    child.once('close', exitCode => { if (!settled) finish(new Error(`隔离 Chromium 启动失败（${exitCode ?? '未知'}）：${stderr}`)); });
  });
}

async function stopDaemon(command: string, args: string[], env: NodeJS.ProcessEnv, readEnvironment: (pid: number) => Promise<string[] | null>) {
  const runtime = env.BH_RUNTIME_DIR;
  const daemon = runtime ? await readDaemonRecord(runtime) : null;
  const identity = daemon ? await daemonIdentity(daemon.pid) : null;
  const child = spawn(command, [...args, '--reload'], { env, shell: false, detached: process.platform !== 'win32', stdio: 'pipe' });
  child.stdin.end();
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; kill(child); }, 10_000);
  const exitCode = await new Promise<number | null>(resolve => {
    child.once('error', () => resolve(null));
    child.once('close', code => resolve(code));
  });
  clearTimeout(timer);
  // A remote daemon may still be finishing billable cleanup; daemonIsLocalOnly() keeps it alive.
  if (daemon && identity && runtime && await sameDaemon(daemon, identity, runtime, readEnvironment)) {
    // reload 0 可能只表示 shutdown 已发出；给 PID 一个退出窗口再复核同一身份。
    if (!timedOut && exitCode === 0) await waitForExit(daemon.pid, 2000);
    const current = await daemonIdentity(daemon.pid);
    // remote stop can take 3×15s plus backoff; leave it alive rather than interrupt billing cleanup.
    if (current?.started === identity.started && current.command === identity.command
      && await daemonIsLocalOnly(daemon.pid, readEnvironment) && await sameDaemon(daemon, current, runtime, readEnvironment)) {
      try { process.kill(daemon.pid, 'SIGKILL'); } catch { /* 已退出。 */ }
    }
  }
}

export async function readDaemonRecord(runtime: string): Promise<{ pid: number; started: string | null } | null> {
  const raw = await readFile(join(runtime, 'bu.pid'), 'utf8').catch(() => '');
  try {
    const record = JSON.parse(raw) as { pid?: unknown; started?: unknown };
    const pid = Number(record.pid);
    if (Number.isSafeInteger(pid) && pid > 0) {
      return { pid, started: typeof record.started === 'string' && record.started ? record.started : null };
    }
  } catch { /* Legacy records contain only a PID. */ }
  const pid = Number(raw.trim().split(/\s+/)[0]);
  return Number.isSafeInteger(pid) && pid > 0 ? { pid, started: null } : null;
}

async function daemonIdentity(pid: number): Promise<{ started: string; command: string } | null> {
  const started = await daemonStarted(pid);
  const command = daemonCommand(pid);
  return started && command ? { started, command } : null;
}

function sameDaemon(
  daemon: { pid: number; started: string | null },
  identity: { started: string; command: string },
  runtime: string,
  readEnvironment: (pid: number) => Promise<string[] | null>,
) {
  return identity.command.includes('browser_harness.daemon')
    && (daemon.started ? identity.started === daemon.started : daemonOwnsRuntime(daemon.pid, runtime, readEnvironment));
}

async function waitForExit(pid: number, timeoutMs: number) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try { process.kill(pid, 0); } catch { return; }
    await new Promise(resolve => setTimeout(resolve, 50));
  }
}

async function daemonOwnsRuntime(pid: number, runtime: string, readEnvironment: (pid: number) => Promise<string[] | null>) {
  const owned = `BH_RUNTIME_DIR=${runtime}`;
  return (await readEnvironment(pid))?.includes(owned) ?? false;
}

async function daemonIsLocalOnly(pid: number, readEnvironment: (pid: number) => Promise<string[] | null>) {
  return daemonEnvironmentIsLocalOnly(await readEnvironment(pid));
}

export function daemonEnvironmentIsLocalOnly(environment: string[] | null) {
  // Unknown environment is unsafe to kill: it may hide a billable remote daemon.
  return environment !== null && !environment.some(value => value.startsWith('BU_BROWSER_ID='));
}

async function daemonEnvironment(pid: number): Promise<string[] | null> {
  if (process.platform === 'linux') {
    try { return (await readFile(`/proc/${pid}/environ`, 'utf8')).split('\0'); }
    catch { return null; }
  }
  if (process.platform !== 'darwin') return null;
  const raw = ps(['-wwE', '-p', String(pid), '-o', 'command=']);
  return raw ? raw.split(/\s+/) : null;
}

async function daemonStarted(pid: number) {
  if (process.platform === 'linux') {
    try {
      const raw = await readFile(`/proc/${pid}/stat`, 'utf8');
      const tail = raw.slice(raw.lastIndexOf(')') + 2).trim().split(/\s+/);
      return tail[19] ?? '';
    } catch { return ''; }
  }
  return process.platform === 'darwin' ? ps(['-ww', '-p', String(pid), '-o', 'lstart=']) : '';
}

function daemonCommand(pid: number) {
  return ps(['-ww', '-p', String(pid), '-o', 'command=']);
}

function ps(args: string[]) {
  try {
    return execFileSync('ps', args, {
      encoding: 'utf8',
      env: { ...process.env, LC_ALL: 'C', LANG: 'C' },
      timeout: 2000,
    }).trim();
  }
  catch { return ''; }
}

async function screenshots(workspace: string, stdout: string, executionId: string) {
  const paths: string[] = [];
  for (const line of stdout.split(/\r?\n/)) {
    const source = line.trim();
    if (!/^(?:[A-Za-z]:[\\/]|\/).+\.(?:png|jpe?g|webp)$/i.test(source)) continue;
    try {
      const canonical = await realpath(source);
      if (!(await stat(canonical)).isFile()) continue;
      const path = relative(workspace, canonical);
      if (!path || path === '..' || path.startsWith('../') || path.startsWith('..\\') || isAbsolute(path)) continue;
      const evidence = join('evidence', executionId, path).replaceAll('\\', '/');
      const destination = join(workspace, evidence);
      await mkdir(dirname(destination), { recursive: true, mode: 0o700 });
      await copyFile(canonical, destination);
      paths.push(evidence);
    } catch { /* Nonexistent or inaccessible output paths are not worker artifacts. */ }
  }
  return [...new Set(paths)];
}
