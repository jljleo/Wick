import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import { access, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import type { Server } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createBrowserWorker } from '../src/worker-runtime.ts';
import { createLocalBrowserExecutor, daemonEnvironmentIsLocalOnly, readDaemonRecord } from '../src/worker-local.ts';
import type { BrowserExecutionResult } from '../src/worker-runtime.ts';

const workerId = '11111111-1111-4111-8111-111111111111';
const executionId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const otherExecutionId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const input = (id = executionId) => ({ executionId: id, code: 'print(page_info())', session: 'task-a' });
const result = (outcome: BrowserExecutionResult['outcome'] = 'completed'): BrowserExecutionResult => ({
  outcome, exitCode: outcome === 'completed' ? 0 : null,
  stdout: outcome === 'completed' ? 'page ready\n' : '', stderr: '',
  screenshots: [], truncated: false, message: null,
});

test('契约：执行使用默认超时并保留身份和成功结果', async () => {
  let seen: { timeoutMs?: number } = {};
  const worker = createBrowserWorker({
    id: workerId,
    executor: async request => { seen = request; return result(); },
  });
  const executed = await worker.execute(input());
  assert.equal(seen.timeoutMs, 300_000);
  assert.deepEqual(executed, { executionId, ...result() });
  await worker.close();
});

test('契约：非法代码、session、ExecutionId 和超界超时在执行前拒绝', async () => {
  let calls = 0;
  const worker = createBrowserWorker({ id: workerId, executor: async () => { calls++; return result(); } });
  for (const value of [
    { ...input(), code: '' },
    { ...input(), code: 'x'.repeat(50_001) },
    { ...input(), session: '../other' },
    { ...input(), executionId: 'not-a-uuid' },
    { ...input(), timeoutMs: 0 },
    { ...input(), timeoutMs: 1_800_001 },
  ]) assert.throws(() => worker.execute(value));
  assert.equal(calls, 0);
  await worker.close();
});

test('生命周期：单 worker 不并发，取消后可继续执行', async () => {
  let aborted = false;
  const worker = createBrowserWorker({
    id: workerId,
    executor: async (_request, signal) => new Promise<BrowserExecutionResult>(resolve => {
      signal.addEventListener('abort', () => { aborted = true; resolve(result('cancelled')); }, { once: true });
    }),
  });
  const first = worker.execute(input());
  await worker.cancel(otherExecutionId);
  assert.equal(aborted, false);
  const busy = await worker.execute(input(otherExecutionId));
  assert.equal(busy.outcome, 'unavailable');
  assert.match(busy.message ?? '', /正在执行/);
  await worker.cancel(executionId);
  assert.equal((await first).outcome, 'cancelled');
  await worker.cancel(executionId);
  await worker.close();
});

test('生命周期：关闭等待活动执行清理，之后拒绝新执行', async () => {
  let cleaned = false;
  const worker = createBrowserWorker({
    id: workerId,
    executor: async (_request, signal) => new Promise<BrowserExecutionResult>(resolve => {
      signal.addEventListener('abort', () => { cleaned = true; resolve(result('cancelled')); }, { once: true });
    }),
  });
  const active = worker.execute(input());
  await worker.close();
  assert.equal((await active).outcome, 'cancelled');
  assert.equal(cleaned, true);
  const closed = await worker.execute(input(otherExecutionId));
  assert.equal(closed.outcome, 'unavailable');
  assert.match(closed.message ?? '', /已关闭/);
  await worker.close();
});

test('生命周期：执行器异常是 unavailable，不冒充代码失败', async () => {
  const worker = createBrowserWorker({ id: workerId, executor: async () => { throw new Error('合成执行环境故障'); } });
  const executed = await worker.execute(input());
  assert.equal(executed.outcome, 'unavailable');
  assert.match(executed.message ?? '', /合成执行环境故障/);
  await worker.close();
});

test('daemon 记录：读取 JSON 启动指纹并兼容旧裸 PID', async () => {
  const root = await mkdtemp(join(tmpdir(), 'goallead-daemon-record-'));
  try {
    await writeFile(join(root, 'bu.pid'), JSON.stringify({ pid: 42, started: 'synthetic-start' }));
    assert.deepEqual(await readDaemonRecord(root), { pid: 42, started: 'synthetic-start' });
    await writeFile(join(root, 'bu.pid'), '43\n');
    assert.deepEqual(await readDaemonRecord(root), { pid: 43, started: null });
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('daemon 归属：未知环境或远程标记都不视为本地', () => {
  assert.equal(daemonEnvironmentIsLocalOnly(null), false);
  assert.equal(daemonEnvironmentIsLocalOnly(['PATH=/usr/bin', 'BU_BROWSER_ID=remote-browser']), false);
  assert.equal(daemonEnvironmentIsLocalOnly(['PATH=/usr/bin']), true);
});

const fakeCli = fileURLToPath(new URL('./fixtures/fake-browser-cli.mjs', import.meta.url));
async function localFixture(withSpace = false, logFile?: string) {
  const root = await mkdtemp(join(tmpdir(), 'goallead-worker-'));
  const workspace = withSpace ? join(root, 'space in path') : root;
  const worker = createBrowserWorker({ id: workerId, executor: createLocalBrowserExecutor({ workspace, command: [process.execPath, fakeCli], ...(logFile ? { logFile } : {}) }) });
  return { workspace, worker, async close() { await worker.close(); await rm(root, { recursive: true, force: true }); } };
}

async function launcherPreflightFixture(mode: 'missing-browser' | 'missing-harness') {
  const root = await mkdtemp(join(tmpdir(), 'goallead-launcher-preflight-'));
  const logFile = join(root, 'browser.log');
  const project = fileURLToPath(new URL('../workers/browser', import.meta.url));
  const python = join(project, '.venv', process.platform === 'win32' ? 'Scripts' : 'bin', process.platform === 'win32' ? 'python.exe' : 'python');
  const probe = fileURLToPath(new URL('./fixtures/launcher-preflight.py', import.meta.url));
  const worker = createBrowserWorker({ id: workerId, executor: createLocalBrowserExecutor({
    workspace: root, command: [process.execPath, fakeCli], launcherCommand: [python, probe, mode, join(project, 'launcher.py')], logFile,
  }) });
  return { root, logFile, worker, async close() { await worker.close(); await rm(root, { recursive: true, force: true }); } };
}

test('本地执行：成功、非零失败和最小环境使用统一结果', async () => {
  const f = await localFixture();
  try {
    process.env.GOALLEAD_TEST_SECRET = 'synthetic-secret';
    assert.deepEqual((await f.worker.execute({ ...input(), code: 'ok' })).outcome, 'completed');
    const failed = await f.worker.execute({ ...input(), code: 'fail' });
    assert.equal(failed.outcome, 'failed'); assert.equal(failed.exitCode, 7); assert.match(failed.stderr, /synthetic failure/);
    const env = await f.worker.execute({ ...input(), code: 'env' });
    const value = JSON.parse(env.stdout);
    assert.equal(value.secret, null); assert.equal(value.telemetry, 'false'); assert.equal(value.session, 'task-a');
  } finally { delete process.env.GOALLEAD_TEST_SECRET; await f.close(); }
});

test('本地执行：向 Python worker 传递日志文件和执行身份', async () => {
  const logRoot = await mkdtemp(join(tmpdir(), 'goallead-worker-log-env-'));
  const logFile = join(logRoot, 'browser.log');
  const f = await localFixture(false, logFile);
  try {
    const env = await f.worker.execute({ ...input(), code: 'env' });
    const value = JSON.parse(env.stdout);
    assert.equal(value.logFile, logFile);
    assert.equal(value.executionId, executionId);
    assert.equal(value.session, 'task-a');
  } finally {
    await f.close();
    await rm(logRoot, { recursive: true, force: true });
  }
});

test('Python browser worker：传播 CLI 返回码，结构化日志只记录身份、结果和耗时', async () => {
  const root = await mkdtemp(join(tmpdir(), 'goallead-browser-log-'));
  const logFile = join(root, 'browser.log');
  const project = fileURLToPath(new URL('../workers/browser', import.meta.url));
  const python = join(project, '.venv', process.platform === 'win32' ? 'Scripts' : 'bin', process.platform === 'win32' ? 'python.exe' : 'python');
  const script = join(project, 'browser_use_cli.py');
  const fakeModules = fileURLToPath(new URL('./fixtures/fake-browser-use', import.meta.url));
  const run = async (fail: boolean, exitCode = 0) => {
    const child = spawn(python, [script], {
      env: { ...process.env, PYTHONPATH: fakeModules, GOALLEAD_LOG_FILE: logFile, GOALLEAD_WORKER_SESSION: 'task-a',
        GOALLEAD_WORKER_EXECUTION_ID: executionId, FAKE_BROWSER_EXIT_CODE: String(exitCode), ...(fail ? { FAKE_BROWSER_FAIL: '1' } : {}) },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    child.stdin.end('PRIVATE_BROWSER_CODE');
    return new Promise<number | null>(resolve => child.once('close', resolve));
  };
  try {
    assert.equal(await run(false), 0);
    assert.equal(await run(true), 1);
    assert.equal(await run(false, 7), 7, 'CLI main 返回非零整数时必须传递进程退出码');
    const raw = await readFile(logFile, 'utf8');
    assert.doesNotMatch(raw, /PRIVATE_BROWSER_CODE|PRIVATE browser detail/);
    const events = raw.trim().split('\n').map(line => JSON.parse(line));
    assert.equal(events.filter(event => event.event === 'worker.start').length, 3);
    assert.equal(events.filter(event => event.event === 'worker.end').length, 3);
    assert.equal(events.find(event => event.event === 'worker.failed')?.errorName, 'RuntimeError');
    assert.ok(events.every(event => event.service === 'browser-worker' && event.entryPoint === 'browser_use_cli'));
    assert.ok(events.every(event => event.session === 'task-a' && event.executionId === executionId));
    assert.ok(events.some(event => event.event === 'worker.end' && event.ok === true && event.exitCode === 0));
    assert.ok(events.some(event => event.event === 'worker.end' && event.ok === false && event.exitCode === 1));
    assert.ok(events.some(event => event.event === 'worker.end' && event.ok === false && event.exitCode === 7));
    assert.ok(events.filter(event => event.event === 'worker.end').every(event => typeof event.durationMs === 'number'));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('本地执行：输出有界且只接受工作区内截图', async () => {
  const f = await localFixture();
  try {
    const big = await f.worker.execute({ ...input(), code: 'big' });
    assert.equal(big.stdout.length, 64_000); assert.equal(big.stderr.length, 16_000); assert.equal(big.truncated, true);
    const screenshot = await f.worker.execute({ ...input(), code: 'screenshot' });
    assert.deepEqual(screenshot.screenshots, [`evidence/${executionId}/shot.png`]);
    assert.equal(await readFile(join(f.workspace, screenshot.screenshots[0]!), 'utf8'), 'synthetic image');
    await writeFile('/tmp/outside.png', 'outside');
    const outside = await f.worker.execute({ ...input(), code: 'outside' });
    assert.deepEqual(outside.screenshots, []);
  } finally { await f.close(); await rm('/tmp/outside.png', { force: true }); }
});

test('BUG-0019：每次执行返回不可变截图副本，后续同名截图不会改写旧证据', async () => {
  const f = await localFixture();
  try {
    const first = await f.worker.execute({ ...input(executionId), code: 'screenshot:first' });
    const firstPath = first.screenshots[0]!;
    assert.equal(await readFile(join(f.workspace, firstPath), 'utf8'), 'first');

    const second = await f.worker.execute({ ...input(otherExecutionId), code: 'screenshot:second' });
    const secondPath = second.screenshots[0]!;
    assert.notEqual(firstPath, secondPath);
    assert.equal(await readFile(join(f.workspace, secondPath), 'utf8'), 'second');
    assert.equal(await readFile(join(f.workspace, firstPath), 'utf8'), 'first');
  } finally { await f.close(); }
});

test('本地执行：取消和超时分类不同且清理进程组', async () => {
  const f = await localFixture();
  try {
    const active = f.worker.execute({ ...input(), code: 'sleep' });
    await new Promise(resolve => setTimeout(resolve, 100));
    await f.worker.cancel(executionId);
    assert.equal((await active).outcome, 'cancelled');

    const childPidFile = join(f.workspace, 'child.pid');
    const timed = await f.worker.execute({ ...input(), code: `spawn:${childPidFile}`, timeoutMs: 1000 });
    assert.equal(timed.outcome, 'timed_out');
    const childPid = Number(await readFile(childPidFile, 'utf8'));
    let stopped = false;
    for (let index = 0; index < 20 && !stopped; index++) {
      try { process.kill(childPid, 0); await new Promise(resolve => setTimeout(resolve, 25)); }
      catch { stopped = true; }
    }
    assert.equal(stopped, true, `子进程 ${childPid} 仍在运行`);
  } finally { await f.close(); }
});

test('BUG-0001：CLI 提前关闭 stdin 不崩溃宿主', async () => {
  const host = fileURLToPath(new URL('./fixtures/worker-epipe-host.mjs', import.meta.url));
  const child = spawn(process.execPath, [host], { stdio: ['ignore', 'pipe', 'pipe'] });
  let stdout = '', stderr = '';
  child.stdout.on('data', chunk => { stdout += chunk; });
  child.stderr.on('data', chunk => { stderr += chunk; });
  const exitCode = await new Promise(resolve => child.once('close', resolve));
  assert.equal(exitCode, 0, stderr);
  const result = JSON.parse(stdout);
  assert.equal(result.outcome, 'failed');
  assert.equal(result.exitCode, 0);
});

test('BUG-0002：准备期间取消后不再执行代码', async () => {
  const f = await localFixture();
  try {
    const active = f.worker.execute({ ...input(), code: 'screenshot' });
    await f.worker.cancel(executionId);
    assert.equal((await active).outcome, 'cancelled');
    await assert.rejects(access(join(f.workspace, 'shot.png')));
  } finally { await f.close(); }
});

test('BUG-0004：请求超时包含 launcher 启动时间', async () => {
  const f = await localFixture();
  const slowLauncher = fileURLToPath(new URL('./fixtures/fake-browser-launcher.mjs', import.meta.url));
  const worker = createBrowserWorker({ id: workerId, executor: createLocalBrowserExecutor({
    workspace: f.workspace, command: [process.execPath, fakeCli], launcherCommand: [process.execPath, slowLauncher],
  }) });
  try {
    const started = Date.now();
    const result = await worker.execute({ ...input(), code: 'ok', timeoutMs: 1000 });
    assert.equal(result.outcome, 'timed_out');
    assert.ok(Date.now() - started < 1800);
    assert.doesNotMatch(result.stdout, /page ready/);
  } finally { await worker.close(); await f.close(); }
});

test('BUG-0006：多个 session 的 launcher 并行关闭，总等待不随数量累加', async () => {
  const f = await localFixture();
  const slowLauncher = fileURLToPath(new URL('./fixtures/fake-browser-slow-close.mjs', import.meta.url));
  const worker = createBrowserWorker({ id: workerId, executor: createLocalBrowserExecutor({
    workspace: f.workspace, command: [process.execPath, fakeCli], launcherCommand: [process.execPath, slowLauncher],
  }) });
  try {
    await worker.execute({ ...input(), code: 'ok' });
    await worker.execute({ ...input(otherExecutionId), session: 'task-b', code: 'ok' });
    const started = Date.now(); await worker.close(); const elapsed = Date.now() - started;
    assert.ok(elapsed < 2100, `两个 1200ms launcher 串行关闭，耗时 ${elapsed}ms`);
  } finally { await worker.close(); await f.close(); }
});

function processAlive(pid: number | undefined) {
  if (pid === undefined) return false;
  try { process.kill(pid, 0); return true; }
  catch (error) { return !(error instanceof Error && 'code' in error && error.code === 'ESRCH'); }
}

async function daemonCleanupFixture(reload: string, options: {
  started?: string;
  bare?: boolean;
  runtime?: string;
  remote?: boolean;
  readDaemonEnvironment?: (pid: number) => Promise<string[] | null>;
} = {}) {
  const root = await mkdtemp(join(tmpdir(), 'goallead-worker-daemon-'));
  const session = 'acceptance';
  const digest = createHash('sha256').update(`${await realpath(root)}\0${session}`).digest('hex').slice(0, 20);
  const runtime = join('/tmp', `gw-${digest}`);
  await mkdir(runtime, { recursive: true });
  const daemonEnv = { ...process.env };
  if (options.bare) daemonEnv.BH_RUNTIME_DIR = options.runtime ?? runtime;
  if (options.remote) daemonEnv.BU_BROWSER_ID = 'remote-browser';
  else delete daemonEnv.BU_BROWSER_ID;
  const daemon = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)', 'x'.repeat(200), 'browser_harness.daemon'], {
    stdio: 'ignore',
    env: daemonEnv,
  });
  try {
    let started: string;
    if (process.platform === 'linux') {
      const raw = await readFile(`/proc/${daemon.pid}/stat`, 'utf8');
      started = raw.slice(raw.lastIndexOf(')') + 2).trim().split(/\s+/)[19] ?? '';
    } else {
      started = execFileSync('ps', ['-ww', '-p', String(daemon.pid), '-o', 'lstart='], {
        encoding: 'utf8',
        env: { ...process.env, LC_ALL: 'C', LANG: 'C' },
        timeout: 2000,
      }).trim();
    }
    await writeFile(join(runtime, 'bu.pid'), options.bare
      ? String(daemon.pid)
      : JSON.stringify({ pid: daemon.pid, started: options.started ?? started }));
    const hangingReload = fileURLToPath(new URL('./fixtures/fake-browser-hanging-reload.mjs', import.meta.url));
    const slowLauncher = fileURLToPath(new URL('./fixtures/fake-browser-slow-close.mjs', import.meta.url));
    const worker = createBrowserWorker({ id: workerId, executor: createLocalBrowserExecutor({
      workspace: root,
      command: [process.execPath, reload],
      launcherCommand: [process.execPath, slowLauncher],
      ...(options.readDaemonEnvironment ? { readDaemonEnvironment: options.readDaemonEnvironment } : {}),
    }) });
    return { root, runtime, daemon, worker, started };
  } catch (error) {
    daemon.kill('SIGKILL');
    await rm(runtime, { recursive: true, force: true }).catch(() => {});
    await rm(root, { recursive: true, force: true }).catch(() => {});
    throw error;
  }
}

async function daemonIpc(runtime: string, reply: string | null = '{"pong":true}\n') {
  const server = createServer(socket => {
    socket.setEncoding('utf8');
    let data = '';
    socket.on('data', chunk => {
      data += chunk;
      if (!data.includes('\n')) return;
      if (reply === null) socket.end();
      else socket.end(reply);
    });
  });
  await new Promise<void>(resolve => server.listen(join(runtime, 'bu.sock'), resolve));
  return server;
}

async function closeServer(server: Server) {
  await new Promise<void>(resolve => server.close(() => resolve()));
}

test('关闭兜底：reload 无响应时清理同一指纹的 daemon', { skip: process.platform === 'win32', timeout: 25_000 }, async () => {
  const hangingReload = fileURLToPath(new URL('./fixtures/fake-browser-hanging-reload.mjs', import.meta.url));
  const f = await daemonCleanupFixture(hangingReload);
  try {
    assert.equal((await f.worker.execute({ ...input(), session: 'acceptance', code: 'ok' })).outcome, 'completed');
    await f.worker.close();
    for (let attempt = 0; attempt < 60 && processAlive(f.daemon.pid); attempt++) await new Promise(resolve => setTimeout(resolve, 50));
    assert.equal(processAlive(f.daemon.pid), false, 'reload 超时后 daemon 仍存活');
  } finally {
    f.daemon.kill('SIGKILL');
    await f.worker.close();
    await rm(f.root, { recursive: true, force: true });
    await rm(f.runtime, { recursive: true, force: true });
  }
});

test('关闭兜底：reload 快速失败时也清理同一指纹的 daemon', { skip: process.platform === 'win32', timeout: 15_000 }, async () => {
  const failedReload = fileURLToPath(new URL('./fixtures/fake-browser-failed-reload.mjs', import.meta.url));
  const f = await daemonCleanupFixture(failedReload);
  try {
    assert.equal((await f.worker.execute({ ...input(), session: 'acceptance', code: 'ok' })).outcome, 'completed');
    await f.worker.close();
    assert.equal(processAlive(f.daemon.pid), false, 'reload 非零退出后 daemon 仍存活');
  } finally {
    f.daemon.kill('SIGKILL');
    await f.worker.close();
    await rm(f.root, { recursive: true, force: true });
    await rm(f.runtime, { recursive: true, force: true });
  }
});

test('关闭兜底：IPC 仍可用且 reload 正常退出但 daemon 仍存活时清理', { skip: process.platform === 'win32', timeout: 15_000 }, async () => {
  const zeroReload = fileURLToPath(new URL('./fixtures/fake-browser-zero-reload.mjs', import.meta.url));
  const f = await daemonCleanupFixture(zeroReload);
  let ipc: Server | undefined;
  try {
    ipc = await daemonIpc(f.runtime);
    assert.equal((await f.worker.execute({ ...input(), session: 'acceptance', code: 'ok' })).outcome, 'completed');
    await f.worker.close();
    assert.equal(processAlive(f.daemon.pid), false, 'reload 正常退出后 daemon 仍存活');
  } finally {
    f.daemon.kill('SIGKILL');
    await f.worker.close();
    if (ipc) await closeServer(ipc);
    await rm(f.root, { recursive: true, force: true });
    await rm(f.runtime, { recursive: true, force: true });
  }
});

test('关闭兜底：remote daemon 的 IPC 已消失时在 reload 正常退出后不抢杀', { skip: process.platform === 'win32', timeout: 15_000 }, async () => {
  const zeroReload = fileURLToPath(new URL('./fixtures/fake-browser-zero-reload.mjs', import.meta.url));
  const f = await daemonCleanupFixture(zeroReload, { remote: true });
  try {
    assert.equal((await f.worker.execute({ ...input(), session: 'acceptance', code: 'ok' })).outcome, 'completed');
    await f.worker.close();
    assert.equal(processAlive(f.daemon.pid), true, 'IPC 已消失时误杀了可能仍在收尾的 remote daemon');
  } finally {
    f.daemon.kill('SIGKILL');
    await f.worker.close();
    await rm(f.root, { recursive: true, force: true });
    await rm(f.runtime, { recursive: true, force: true });
  }
});

test('关闭兜底：本地 daemon IPC 不可用且 reload 正常退出时仍清理', { skip: process.platform === 'win32', timeout: 15_000 }, async () => {
  const zeroReload = fileURLToPath(new URL('./fixtures/fake-browser-zero-reload.mjs', import.meta.url));
  const f = await daemonCleanupFixture(zeroReload);
  try {
    assert.equal((await f.worker.execute({ ...input(), session: 'acceptance', code: 'ok' })).outcome, 'completed');
    await f.worker.close();
    for (let attempt = 0; attempt < 60 && processAlive(f.daemon.pid); attempt++) await new Promise(resolve => setTimeout(resolve, 50));
    assert.equal(processAlive(f.daemon.pid), false, 'IPC 不可用的本地 daemon 在 reload 正常退出后仍存活');
  } finally {
    f.daemon.kill('SIGKILL');
    await f.worker.close();
    await rm(f.root, { recursive: true, force: true });
    await rm(f.runtime, { recursive: true, force: true });
  }
});

test('关闭兜底：IPC 对端无响应关闭后清理本地 daemon', { skip: process.platform === 'win32', timeout: 15_000 }, async () => {
  const zeroReload = fileURLToPath(new URL('./fixtures/fake-browser-zero-reload.mjs', import.meta.url));
  const f = await daemonCleanupFixture(zeroReload);
  let ipc: Server | undefined;
  try {
    ipc = await daemonIpc(f.runtime, null);
    assert.equal((await f.worker.execute({ ...input(), session: 'acceptance', code: 'ok' })).outcome, 'completed');
    await Promise.race([
      f.worker.close(),
      new Promise((_, reject) => setTimeout(() => reject(new Error('worker.close() 未在对端关闭后返回')), 5000)),
    ]);
    for (let attempt = 0; attempt < 60 && processAlive(f.daemon.pid); attempt++) await new Promise(resolve => setTimeout(resolve, 50));
    assert.equal(processAlive(f.daemon.pid), false, 'IPC 对端无响应时本地 daemon 仍存活');
  } finally {
    f.daemon.kill('SIGKILL');
    await f.worker.close();
    if (ipc) await closeServer(ipc);
    await rm(f.root, { recursive: true, force: true });
    await rm(f.runtime, { recursive: true, force: true });
  }
});

test('关闭兜底：无法读取 daemon 环境时不强杀', { skip: process.platform === 'win32', timeout: 15_000 }, async () => {
  const zeroReload = fileURLToPath(new URL('./fixtures/fake-browser-zero-reload.mjs', import.meta.url));
  const f = await daemonCleanupFixture(zeroReload, { readDaemonEnvironment: async () => null });
  try {
    assert.equal((await f.worker.execute({ ...input(), session: 'acceptance', code: 'ok' })).outcome, 'completed');
    await f.worker.close();
    assert.equal(processAlive(f.daemon.pid), true, '环境归属未知时误杀了可能属于 remote 的 daemon');
  } finally {
    f.daemon.kill('SIGKILL');
    await f.worker.close();
    await rm(f.root, { recursive: true, force: true });
    await rm(f.runtime, { recursive: true, force: true });
  }
});

test('关闭兜底：reload 超时不强杀可能仍在 remote stop 的 daemon', { skip: process.platform === 'win32', timeout: 25_000 }, async () => {
  const hangingReload = fileURLToPath(new URL('./fixtures/fake-browser-hanging-reload.mjs', import.meta.url));
  const f = await daemonCleanupFixture(hangingReload, { remote: true });
  let ipc: Server | undefined;
  try {
    ipc = await daemonIpc(f.runtime);
    assert.equal((await f.worker.execute({ ...input(), session: 'acceptance', code: 'ok' })).outcome, 'completed');
    await f.worker.close();
    assert.equal(processAlive(f.daemon.pid), true, 'reload 超时后误杀了可能仍在 remote stop 的 daemon');
  } finally {
    f.daemon.kill('SIGKILL');
    await f.worker.close();
    if (ipc) await closeServer(ipc);
    await rm(f.root, { recursive: true, force: true });
    await rm(f.runtime, { recursive: true, force: true });
  }
});

test('关闭兜底：陈旧 bu.pid 指向另一 daemon 时不误杀', { skip: process.platform === 'win32', timeout: 15_000 }, async () => {
  const failedReload = fileURLToPath(new URL('./fixtures/fake-browser-failed-reload.mjs', import.meta.url));
  const f = await daemonCleanupFixture(failedReload, { started: 'Thu Jan  1 00:00:00 1970' });
  try {
    assert.equal((await f.worker.execute({ ...input(), session: 'acceptance', code: 'ok' })).outcome, 'completed');
    await f.worker.close();
    assert.equal(processAlive(f.daemon.pid), true, '启动指纹不匹配时误杀了另一 daemon');
  } finally {
    f.daemon.kill('SIGKILL');
    await f.worker.close();
    await rm(f.root, { recursive: true, force: true });
    await rm(f.runtime, { recursive: true, force: true });
  }
});

test('关闭兜底：旧版裸 PID 的环境归属一致时清理 daemon', { skip: process.platform === 'win32', timeout: 25_000 }, async () => {
  const hangingReload = fileURLToPath(new URL('./fixtures/fake-browser-hanging-reload.mjs', import.meta.url));
  const f = await daemonCleanupFixture(hangingReload, { bare: true });
  try {
    assert.equal((await f.worker.execute({ ...input(), session: 'acceptance', code: 'ok' })).outcome, 'completed');
    await f.worker.close();
    for (let attempt = 0; attempt < 60 && processAlive(f.daemon.pid); attempt++) await new Promise(resolve => setTimeout(resolve, 50));
    assert.equal(processAlive(f.daemon.pid), false, '旧版裸 PID 归属一致时 daemon 仍存活');
  } finally {
    f.daemon.kill('SIGKILL');
    await f.worker.close();
    await rm(f.root, { recursive: true, force: true });
    await rm(f.runtime, { recursive: true, force: true });
  }
});

test('关闭兜底：旧版裸 PID 属于其他 runtime 时不误杀', { skip: process.platform === 'win32', timeout: 15_000 }, async () => {
  const failedReload = fileURLToPath(new URL('./fixtures/fake-browser-failed-reload.mjs', import.meta.url));
  const f = await daemonCleanupFixture(failedReload, { bare: true, runtime: '/tmp/gw-another-runtime' });
  try {
    assert.equal((await f.worker.execute({ ...input(), session: 'acceptance', code: 'ok' })).outcome, 'completed');
    await f.worker.close();
    assert.equal(processAlive(f.daemon.pid), true, '环境归属不一致时误杀了另一 daemon');
  } finally {
    f.daemon.kill('SIGKILL');
    await f.worker.close();
    await rm(f.root, { recursive: true, force: true });
    await rm(f.runtime, { recursive: true, force: true });
  }
});

test('关闭兜底：旧版裸 PID 的注入环境不属于本 runtime 时不误杀', { skip: process.platform === 'win32', timeout: 15_000 }, async () => {
  const zeroReload = fileURLToPath(new URL('./fixtures/fake-browser-zero-reload.mjs', import.meta.url));
  const f = await daemonCleanupFixture(zeroReload, {
    bare: true,
    readDaemonEnvironment: async () => ['BH_RUNTIME_DIR=/tmp/gw-other-runtime'],
  });
  try {
    assert.equal((await f.worker.execute({ ...input(), session: 'acceptance', code: 'ok' })).outcome, 'completed');
    await f.worker.close();
    assert.equal(processAlive(f.daemon.pid), true, '注入环境不拥有本 runtime 时仍误杀了 daemon');
  } finally {
    f.daemon.kill('SIGKILL');
    await f.worker.close();
    await rm(f.root, { recursive: true, force: true });
    await rm(f.runtime, { recursive: true, force: true });
  }
});

test('关闭兜底：旧版裸 PID 的注入环境属于本 runtime 时清理 daemon', { skip: process.platform === 'win32', timeout: 25_000 }, async () => {
  const zeroReload = fileURLToPath(new URL('./fixtures/fake-browser-zero-reload.mjs', import.meta.url));
  let runtime = '';
  const f = await daemonCleanupFixture(zeroReload, {
    bare: true,
    runtime: '/tmp/gw-other-runtime',
    readDaemonEnvironment: async () => [`BH_RUNTIME_DIR=${runtime}`],
  });
  runtime = f.runtime;
  try {
    assert.equal((await f.worker.execute({ ...input(), session: 'acceptance', code: 'ok' })).outcome, 'completed');
    await f.worker.close();
    for (let attempt = 0; attempt < 60 && processAlive(f.daemon.pid); attempt++) await new Promise(resolve => setTimeout(resolve, 50));
    assert.equal(processAlive(f.daemon.pid), false, '注入环境确认属于本 runtime 时 daemon 仍存活');
  } finally {
    f.daemon.kill('SIGKILL');
    await f.worker.close();
    await rm(f.root, { recursive: true, force: true });
    await rm(f.runtime, { recursive: true, force: true });
  }
});

test('关闭兜底：旧版裸 PID 的注入环境未知时不强杀', { skip: process.platform === 'win32', timeout: 15_000 }, async () => {
  const zeroReload = fileURLToPath(new URL('./fixtures/fake-browser-zero-reload.mjs', import.meta.url));
  const f = await daemonCleanupFixture(zeroReload, { bare: true, readDaemonEnvironment: async () => null });
  try {
    assert.equal((await f.worker.execute({ ...input(), session: 'acceptance', code: 'ok' })).outcome, 'completed');
    await f.worker.close();
    assert.equal(processAlive(f.daemon.pid), true, '旧版裸 PID 环境未知时误杀了 daemon');
  } finally {
    f.daemon.kill('SIGKILL');
    await f.worker.close();
    await rm(f.root, { recursive: true, force: true });
    await rm(f.runtime, { recursive: true, force: true });
  }
});

test('BUG-0009：缺少 Chromium 时预检返回 unavailable，不构造 Browser 或调用安装回退', async () => {
  const f = await launcherPreflightFixture('missing-browser');
  try {
    const result = await f.worker.execute({ ...input(), code: 'ok' });
    assert.equal(result.outcome, 'unavailable');
    assert.match(result.message ?? '', /browser-use install/);
    assert.doesNotMatch(result.message ?? '', /FORBIDDEN_BROWSER_CONSTRUCTED/);
    const events = (await readFile(join(f.root, 'browser.log'), 'utf8')).trim().split('\n').map(line => JSON.parse(line));
    assert.equal(events.find(event => event.event === 'worker.failed')?.entryPoint, 'launcher');
    assert.equal(events.find(event => event.event === 'worker.failed')?.errorName, 'RuntimeError');
    assert.ok(events.some(event => event.event === 'worker.end' && event.ok === false));
  } finally { await f.close(); }
});

test('BUG-0010：CLI 必需模块缺失在 launcher 预检返回 unavailable，用户代码不执行', async () => {
  const f = await launcherPreflightFixture('missing-harness');
  try {
    const result = await f.worker.execute({ ...input(), code: 'ok' });
    assert.equal(result.outcome, 'unavailable');
    assert.match(result.message ?? '', /browser_harness/);
    assert.doesNotMatch(result.message ?? '', /FORBIDDEN_BROWSER_CONSTRUCTED/);
    assert.doesNotMatch(result.stdout, /page ready/);
  } finally { await f.close(); }
});

test('BUG-0005：含空格的工作目录仍返回截图引用', async () => {
  const f = await localFixture(true);
  try {
    const result = await f.worker.execute({ ...input(), code: 'screenshot' });
    assert.equal(result.outcome, 'completed');
    assert.deepEqual(result.screenshots, [`evidence/${executionId}/shot.png`]);
  } finally { await f.close(); }
});
