import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createBrowserWorker } from '../src/worker-runtime.ts';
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
  const worker = createBrowserWorker({
    id: workerId,
    executor: async (_request, signal) => new Promise<BrowserExecutionResult>(resolve => {
      signal.addEventListener('abort', () => resolve(result('cancelled')), { once: true });
    }),
  });
  const first = worker.execute(input());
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
