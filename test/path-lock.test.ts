import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { PathPrefixLockManager, pathsOverlap } from '../src/local/path-lock.ts';

function deferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

test('pathsOverlap 严格按路径段边界判定祖先与后代，不误判兄弟前缀', () => {
  assert.equal(pathsOverlap('/tmp/foo', '/tmp/foo'), true);
  assert.equal(pathsOverlap('/tmp/foo', '/tmp/foo/bar'), true);
  assert.equal(pathsOverlap('/tmp/foo/bar', '/tmp/foo'), true);
  assert.equal(pathsOverlap('/tmp/foo', '/tmp/foobar'), false);
  assert.equal(pathsOverlap('/tmp/foobar', '/tmp/foo'), false);
  assert.equal(pathsOverlap('/', '/tmp/foo'), true);
});

test('读锁并发共享、写锁与重叠读写互斥，兄弟前缀互不阻塞', async () => {
  const root = await mkdtemp(join(tmpdir(), 'wick-path-lock-'));
  try {
    const dirFoo = join(root, 'foo');
    const dirFoobar = join(root, 'foobar');
    await mkdir(dirFoo, { recursive: true });
    await mkdir(dirFoobar, { recursive: true });
    const fileA = join(dirFoo, 'a.txt');
    const fileB = join(dirFoobar, 'b.txt');
    await writeFile(fileA, 'a');
    await writeFile(fileB, 'b');

    const locks = new PathPrefixLockManager();
    const r1Entered = deferred();
    const r2Entered = deferred();
    const releaseReads = deferred();
    let activeReads = 0;
    let maxConcurrentReads = 0;

    const r1 = locks.acquire([{ path: fileA, mode: 'read' }], async () => {
      activeReads += 1;
      maxConcurrentReads = Math.max(maxConcurrentReads, activeReads);
      r1Entered.resolve();
      await releaseReads.promise;
      activeReads -= 1;
      return 'r1';
    });
    const r2 = locks.acquire([{ path: dirFoo, mode: 'read' }], async () => {
      activeReads += 1;
      maxConcurrentReads = Math.max(maxConcurrentReads, activeReads);
      r2Entered.resolve();
      await releaseReads.promise;
      activeReads -= 1;
      return 'r2';
    });

    await Promise.all([r1Entered.promise, r2Entered.promise]);
    assert.equal(maxConcurrentReads, 2, '重叠路径读锁必须允许并发进入');

    // Sibling prefix write must not be blocked by active reads on /foo.
    const siblingResult = await locks.acquire([{ path: fileB, mode: 'write' }], async () => 'sibling-ok');
    assert.equal(siblingResult, 'sibling-ok');

    // Overlapping write on /foo/a.txt must wait until both reads release.
    let writerEntered = false;
    const w1 = locks.acquire([{ path: fileA, mode: 'write' }], async () => {
      writerEntered = true;
      assert.equal(activeReads, 0);
      return 'w1';
    });
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(writerEntered, false);

    releaseReads.resolve();
    assert.deepEqual(await Promise.all([r1, r2, w1]), ['r1', 'r2', 'w1']);
    assert.equal(writerEntered, true);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('等待写者不被新读者饿死；等待者被 AbortSignal 取消时立即释放后续排队请求', async () => {
  const root = await mkdtemp(join(tmpdir(), 'wick-path-lock-fair-'));
  try {
    const file = join(root, 'shared.txt');
    await writeFile(file, 'v0');
    const locks = new PathPrefixLockManager();
    const order: string[] = [];

    const r1Entered = deferred();
    const r1Release = deferred();
    const r1 = locks.acquire([{ path: file, mode: 'read' }], async () => {
      order.push('r1-start');
      r1Entered.resolve();
      await r1Release.promise;
      order.push('r1-end');
    });
    await r1Entered.promise;

    const w1Entered = deferred();
    const w1Release = deferred();
    const w1 = locks.acquire([{ path: file, mode: 'write' }], async () => {
      order.push('w1-start');
      w1Entered.resolve();
      await w1Release.promise;
      order.push('w1-end');
    });
    // Give w1 a microtask turn to enqueue after canonicalization.
    await new Promise(resolve => setTimeout(resolve, 15));

    const r2 = locks.acquire([{ path: file, mode: 'read' }], async () => {
      order.push('r2-start');
    });
    await new Promise(resolve => setTimeout(resolve, 15));
    assert.deepEqual(order, ['r1-start'], '等待写者存在时，后续新读者不得插队');

    r1Release.resolve();
    await w1Entered.promise;
    assert.deepEqual(order, ['r1-start', 'r1-end', 'w1-start']);

    // Queue an abortable writer behind w1, and a reader behind that abortable writer.
    const abortController = new AbortController();
    const abortedWriter = locks.acquire(
      [{ path: file, mode: 'write' }],
      async () => { order.push('aborted-writer'); },
      { signal: abortController.signal },
    );
    await new Promise(resolve => setTimeout(resolve, 15));
    const r3Entered = deferred();
    const r3 = locks.acquire([{ path: file, mode: 'read' }], async () => {
      order.push('r3-start');
      r3Entered.resolve();
    });
    await new Promise(resolve => setTimeout(resolve, 15));

    // Abort the queued writer before w1 releases: r2 and r3 should both proceed once w1 ends.
    abortController.abort(new Error('task-stopped'));
    await assert.rejects(abortedWriter, /task-stopped/);

    w1Release.resolve();
    await Promise.all([r1, w1, r2, r3]);
    assert.ok(order.includes('r2-start'));
    assert.ok(order.includes('r3-start'));
    assert.equal(order.includes('aborted-writer'), false);

    // Pre-aborted signal must reject immediately without invoking fn.
    const preAborted = new AbortController();
    preAborted.abort(new Error('already-aborted'));
    let called = false;
    await assert.rejects(
      locks.acquire([{ path: file, mode: 'write' }], async () => { called = true; }, { signal: preAborted.signal }),
      /already-aborted/,
    );
    assert.equal(called, false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('符号链接与不存在尾段按规范路径互斥，多路径双向写锁不死锁且异常自动释放', async () => {
  const root = await mkdtemp(join(tmpdir(), 'wick-path-lock-multi-'));
  try {
    const realDir = join(root, 'real');
    const linkDir = join(root, 'link');
    await mkdir(realDir, { recursive: true });
    await symlink(realDir, linkDir);
    const a = join(realDir, 'a.txt');
    const b = join(realDir, 'b.txt');
    const missingViaLink = join(linkDir, 'nested', 'new.txt');
    const missingViaReal = join(realDir, 'nested', 'new.txt');

    const locks = new PathPrefixLockManager();

    // Symlink + missing tail must conflict with canonical real path.
    const held = deferred();
    const releaseHeld = deferred();
    const holdReal = locks.acquire([{ path: missingViaReal, mode: 'write' }], async () => {
      held.resolve();
      await releaseHeld.promise;
      return 'real';
    });
    await held.promise;

    let linkEntered = false;
    const viaLink = locks.acquire([{ path: missingViaLink, mode: 'read' }], async () => {
      linkEntered = true;
      return 'link';
    });
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(linkEntered, false, '符号链接路径与真实路径必须命中同一规范锁');
    releaseHeld.resolve();
    assert.deepEqual(await Promise.all([holdReal, viaLink]), ['real', 'link']);

    // Bidirectional multi-path write locks ([a, b] vs [b, a]) never deadlock.
    const events: string[] = [];
    const m1 = locks.acquire(
      [{ path: a, mode: 'write' }, { path: b, mode: 'write' }],
      async () => {
        events.push('m1-in');
        await new Promise(resolve => setTimeout(resolve, 15));
        events.push('m1-out');
      },
    );
    const m2 = locks.acquire(
      [{ path: b, mode: 'write' }, { path: a, mode: 'write' }],
      async () => {
        events.push('m2-in');
        await new Promise(resolve => setTimeout(resolve, 15));
        events.push('m2-out');
      },
    );
    await Promise.all([m1, m2]);
    assert.ok(
      (events[0] === 'm1-in' && events[1] === 'm1-out' && events[2] === 'm2-in' && events[3] === 'm2-out')
      || (events[0] === 'm2-in' && events[1] === 'm2-out' && events[2] === 'm1-in' && events[3] === 'm1-out'),
      `多路径写锁必须严格串行而非交错: ${JSON.stringify(events)}`,
    );

    // Same path requested as read + write upgrades to write; throwing releases lock.
    await assert.rejects(
      locks.acquire([{ path: a, mode: 'read' }, { path: a, mode: 'write' }], async () => {
        throw new Error('boom');
      }),
      /boom/,
    );
    const afterThrow = await locks.acquire([{ path: a, mode: 'write' }], async () => 'recovered');
    assert.equal(afterThrow, 'recovered');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
