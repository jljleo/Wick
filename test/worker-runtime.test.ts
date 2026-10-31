import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { access, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createBrowserWorker } from '../src/worker-runtime.ts';
import { createLocalBrowserExecutor } from '../src/worker-local.ts';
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

const fakeCli = fileURLToPath(new URL('./fixtures/fake-browser-cli.mjs', import.meta.url));
async function localFixture(withSpace = false) {
  const root = await mkdtemp(join(tmpdir(), 'goallead-worker-'));
  const workspace = withSpace ? join(root, 'space in path') : root;
  const worker = createBrowserWorker({ id: workerId, executor: createLocalBrowserExecutor({ workspace, command: [process.execPath, fakeCli] }) });
  return { workspace, worker, async close() { await worker.close(); await rm(root, { recursive: true, force: true }); } };
}

async function launcherPreflightFixture(mode: 'missing-browser' | 'missing-harness') {
  const root = await mkdtemp(join(tmpdir(), 'goallead-launcher-preflight-'));
  const project = fileURLToPath(new URL('../workers/browser', import.meta.url));
  const python = join(project, '.venv', process.platform === 'win32' ? 'Scripts' : 'bin', process.platform === 'win32' ? 'python.exe' : 'python');
  const probe = fileURLToPath(new URL('./fixtures/launcher-preflight.py', import.meta.url));
  const worker = createBrowserWorker({ id: workerId, executor: createLocalBrowserExecutor({
    workspace: root, command: [process.execPath, fakeCli], launcherCommand: [python, probe, mode, join(project, 'launcher.py')],
  }) });
  return { root, worker, async close() { await worker.close(); await rm(root, { recursive: true, force: true }); } };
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

test('BUG-0009：缺少 Chromium 时预检返回 unavailable，不构造 Browser 或调用安装回退', async () => {
  const f = await launcherPreflightFixture('missing-browser');
  try {
    const result = await f.worker.execute({ ...input(), code: 'ok' });
    assert.equal(result.outcome, 'unavailable');
    assert.match(result.message ?? '', /browser-use install/);
    assert.doesNotMatch(result.message ?? '', /FORBIDDEN_BROWSER_CONSTRUCTED/);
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
