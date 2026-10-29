import { spawn } from 'node:child_process';
import { mkdir, realpath, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, relative } from 'node:path';
import type { BrowserExecutionResult, BrowserExecutor } from './worker-runtime.ts';

const IMAGE_PATH = /((?:[A-Za-z]:[\\/]|\/)[^\s"']+?\.(?:png|jpe?g|webp))/gi;
function capped(current: string, chunk: string, max: number) {
  const remaining = Math.max(0, max - current.length);
  return { value: current + chunk.slice(0, remaining), truncated: chunk.length > remaining };
}
function result(outcome: BrowserExecutionResult['outcome'], exitCode: number | null, stdout: string, stderr: string, truncated: boolean, message: string | null = null): BrowserExecutionResult {
  return { outcome, exitCode, stdout, stderr, screenshots: [], truncated, message };
}

export function createLocalBrowserExecutor(input: { workspace: string; command: string[] }): BrowserExecutor {
  const [command, ...args] = input.command;
  if (!command) throw new Error('缺少 Browser Use CLI 命令。');
  return async (request, signal) => {
    if (signal.aborted) return result('cancelled', null, '', '', false);
    const workspace = await realpath(await mkdir(input.workspace, { recursive: true, mode: 0o700 }).then(() => input.workspace));
    const env: NodeJS.ProcessEnv = {
      PATH: process.env.PATH, HOME: homedir(), TMPDIR: process.env.TMPDIR, SystemRoot: process.env.SystemRoot,
      ANONYMIZED_TELEMETRY: 'false', BU_NAME: request.session,
      BH_AGENT_WORKSPACE: workspace, BROWSER_WORKER_WORKSPACE: workspace,
    };
    const child = spawn(command, args, {
      cwd: workspace, env, shell: false, detached: process.platform !== 'win32', stdio: 'pipe',
    });
    let stdout = '', stderr = '', truncated = false, timedOut = false, cancelled = false;
    const terminate = () => {
      if (child.pid === undefined) return;
      try {
        if (process.platform === 'win32') child.kill('SIGKILL');
        else process.kill(-child.pid, 'SIGKILL');
      } catch { /* The process may already have exited. */ }
    };
    const timer = setTimeout(() => { timedOut = true; terminate(); }, request.timeoutMs);
    const onAbort = () => { cancelled = true; terminate(); };
    signal.addEventListener('abort', onAbort, { once: true });
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', chunk => { const next = capped(stdout, chunk, 64_000); stdout = next.value; truncated ||= next.truncated; });
    child.stderr.on('data', chunk => { const next = capped(stderr, chunk, 16_000); stderr = next.value; truncated ||= next.truncated; });
    child.stdin.end(request.code);

    const completed = new Promise<BrowserExecutionResult>(resolveResult => {
      let settled = false;
      const finish = (value: BrowserExecutionResult) => {
        if (settled) return;
        settled = true; clearTimeout(timer); signal.removeEventListener('abort', onAbort); resolveResult(value);
      };
      child.once('error', error => finish(result('unavailable', null, stdout, stderr, truncated, error.message)));
      child.once('close', exitCode => {
        const outcome = timedOut ? 'timed_out' : cancelled || signal.aborted ? 'cancelled' : exitCode === 0 ? 'completed' : 'failed';
        const code = outcome === 'completed' || outcome === 'failed' ? exitCode : null;
        void screenshots(workspace, stdout).then(paths => {
          if (paths.length > 4) truncated = true;
          finish({ ...result(outcome, code, stdout, stderr, truncated), screenshots: paths.slice(0, 4) });
        }).catch(error => finish(result('unavailable', null, stdout, stderr, truncated, error instanceof Error ? error.message : '截图读取失败。')));
      });
    });
    return completed;
  };
}

async function screenshots(workspace: string, stdout: string) {
  const paths: string[] = [];
  for (const match of stdout.matchAll(IMAGE_PATH)) {
    const source = match[1];
    if (!source) continue;
    try {
      const canonical = await realpath(source);
      if (!(await stat(canonical)).isFile()) continue;
      const path = relative(workspace, canonical);
      if (!path || path === '..' || path.startsWith('../') || path.startsWith('..\\') || isAbsolute(path)) continue;
      paths.push(path.replaceAll('\\', '/'));
    } catch { /* Nonexistent or inaccessible output paths are not worker artifacts. */ }
  }
  return [...new Set(paths)];
}
