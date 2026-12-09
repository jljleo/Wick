import assert from 'node:assert/strict';
import test from 'node:test';
import { InMemoryForegroundDesktopMutex } from '../src/desktop/desktop-mutex.ts';
import type { DesktopMutexHolder } from '../src/desktop/desktop-mutex.ts';

const holder = (sessionId: string, taskId = `task-${sessionId}`): DesktopMutexHolder => ({
  taskId, sessionId, runId: `run-${sessionId}`, targetApp: 'Keynote', actionSummary: '点击导出',
});

test('同一时刻仅一个 Task 持锁，第二个 Task FIFO 排队并在释放后接棒', async () => {
  const mutex = new InMemoryForegroundDesktopMutex();
  const seen: Array<string | null> = [];
  mutex.onChange(current => seen.push(current?.sessionId ?? null));
  await mutex.acquire(holder('s1'), new AbortController().signal);
  let secondHasLock = false;
  const second = mutex.acquire(holder('s2'), new AbortController().signal).then(() => { secondHasLock = true; });
  await Promise.resolve();
  assert.equal(secondHasLock, false, '前序未释放时不得接棒');
  assert.equal(mutex.current()?.sessionId, 's1');
  mutex.release('s1');
  await second;
  assert.equal(mutex.current()?.sessionId, 's2');
  assert.deepEqual(seen, ['s1', 's2']);
});

test('等待期间 AbortSignal 中止即刻出队，不泄漏也不抢锁', async () => {
  const mutex = new InMemoryForegroundDesktopMutex();
  await mutex.acquire(holder('s1'), new AbortController().signal);
  const controller = new AbortController();
  const waiting = mutex.acquire(holder('s2'), controller.signal);
  controller.abort();
  await assert.rejects(waiting);
  assert.equal(mutex.current()?.sessionId, 's1');
  mutex.release('s1');
  assert.equal(mutex.current(), null, '中止的等待者不得在释放后接棒');
});

test('元数据更新随持有者广播，非持有者释放与更新都不影响当前锁', async () => {
  const mutex = new InMemoryForegroundDesktopMutex();
  const seen: Array<string | null> = [];
  mutex.onChange(current => seen.push(current?.actionSummary ?? null));
  await mutex.acquire(holder('s1'), new AbortController().signal);
  mutex.updateMetadata('s2', { actionSummary: '越权更新' });
  mutex.release('s2');
  assert.equal(mutex.current()?.actionSummary, '点击导出');
  mutex.updateMetadata('s1', { actionSummary: '输入文件名', targetApp: 'Finder' });
  assert.deepEqual(mutex.current(), {
    ...holder('s1'), actionSummary: '输入文件名', targetApp: 'Finder',
  });
  mutex.release('s1');
  assert.equal(mutex.current(), null);
  assert.deepEqual(seen, ['点击导出', '输入文件名', null]);
});
