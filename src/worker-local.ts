import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import { copyFile, mkdir, realpath, stat } from 'node:fs/promises';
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
function environment(workspace: string, session: string): NodeJS.ProcessEnv {
  const harness = join(workspace, 'harness', session);
  const digest = createHash('sha256').update(`${workspace}\0${session}`).digest('hex').slice(0, 20);
  const runtime = process.platform === 'win32' ? join(harness, 'runtime') : join('/tmp', `gw-${digest}`);
  return {
    PATH: process.env.PATH, HOME: homedir(), TMPDIR: process.env.TMPDIR, SystemRoot: process.env.SystemRoot,
    ANONYMIZED_TELEMETRY: 'false', BH_TELEMETRY: '0', BROWSER_HARNESS_TELEMETRY: '0', BH_RECORD: '0',
    BU_NAME: session, BH_AGENT_WORKSPACE: workspace, BROWSER_WORKER_WORKSPACE: workspace,
    BH_HOME: join(workspace, 'harness-home'), BH_RUNTIME_DIR: runtime, BH_TMP_DIR: join(harness, 'tmp'),
  };
}

export function createLocalBrowserExecutor(input: { workspace: string; command: string[]; launcherCommand?: string[] }): BrowserExecutor {
  const command = input.command[0] ?? '';
  if (!command) throw new Error('缺少 Browser Use CLI 命令。');
  const args = input.command.slice(1);
  const launchers = new Map<string, Promise<Launched>>();
  let canonicalWorkspace: string | undefined;

  async function launcher(session: string, workspace: string, signal: AbortSignal): Promise<Launched> {
    const existing = launchers.get(session);
    if (existing) return existing;
    if (!input.launcherCommand?.length) throw new Error('缺少隔离 Chromium launcher。');
    const promise = startLauncher(input.launcherCommand, workspace, session, signal);
    launchers.set(session, promise);
    try { return await promise; }
    catch (error) { launchers.delete(session); throw error; }
  }

  async function close() {
    const sessions = [...launchers.keys()];
    await Promise.allSettled(sessions.map(session => stopDaemon(command, args, environment(canonicalWorkspace ?? input.workspace, session))));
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
      const env = environment(workspace, request.session);
      if (input.launcherCommand) env.BU_CDP_WS = (await launcher(request.session, workspace, controller.signal)).cdpUrl;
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

async function startLauncher(command: string[], workspace: string, session: string, signal: AbortSignal): Promise<Launched> {
  const [executable, ...args] = command;
  if (!executable) throw new Error('缺少隔离 Chromium launcher。');
  const child = spawn(executable, [...args, join(workspace, 'profiles', session)], {
    cwd: workspace, env: environment(workspace, session), shell: false, detached: process.platform !== 'win32', stdio: 'pipe',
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

async function stopDaemon(command: string, args: string[], env: NodeJS.ProcessEnv) {
  const child = spawn(command, [...args, '--reload'], { env, shell: false, detached: process.platform !== 'win32', stdio: 'pipe' });
  child.stdin.end();
  const timer = setTimeout(() => kill(child), 10_000);
  await new Promise<void>(resolve => { child.once('error', () => resolve()); child.once('close', () => resolve()); });
  clearTimeout(timer);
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
