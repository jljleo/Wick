import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { PathPrefixLockManager, pathsOverlap, type PathLockRequest } from '../src/local/path-lock.ts';

function lcg(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

function delay(ms: number) {
  return new Promise<void>(resolve => setTimeout(resolve, ms));
}

test('PathPrefixLockManager 随机并发交错保持读写互斥、取消有效且队列最终排空', { timeout: 20_000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'wick-path-lock-pbt-'));
  try {
    await mkdir(join(root, 'foo', 'bar'), { recursive: true });
    await mkdir(join(root, 'foobar'), { recursive: true });
    const candidates = [join(root, 'foo'), join(root, 'foo', 'bar'), join(root, 'foobar')];

    for (let seed = 1; seed <= 30; seed += 1) {
      const random = lcg(seed);
      const locks = new PathPrefixLockManager();
      const active: Array<{ id: number; requests: PathLockRequest[] }> = [];
      const unexpected: unknown[] = [];
      let aborted = 0;
      let completed = 0;

      const assertNoConflict = (id: number, requests: PathLockRequest[]) => {
        for (const other of active) {
          if (other.id === id) continue;
          for (const left of requests) {
            for (const right of other.requests) {
              if ((left.mode === 'read' && right.mode === 'read') || !pathsOverlap(left.path, right.path)) continue;
              unexpected.push(new Error(`seed ${seed}: overlapping write/read critical sections: ${JSON.stringify({ requests, other })}`));
            }
          }
        }
      };

      const operations = Array.from({ length: 18 }, async (_, id) => {
        const first = candidates[Math.floor(random() * candidates.length)]!;
        const second = candidates[Math.floor(random() * candidates.length)]!;
        const requests: PathLockRequest[] = [
          { path: first, mode: random() < 0.5 ? 'read' : 'write' },
          ...(random() < 0.25 ? [{ path: second, mode: random() < 0.5 ? 'read' : 'write' } as PathLockRequest] : []),
        ];
        const controller = new AbortController();
        const reason = new Error(`abort-${seed}-${id}`);
        const aborts = random() < 0.2;
        const startDelay = Math.floor(random() * 4);
        const workDelay = Math.floor(random() * 3);
        if (aborts) setTimeout(() => controller.abort(reason), startDelay + 1);
        await delay(startDelay);
        try {
          await locks.acquire(requests, async () => {
            active.push({ id, requests });
            assertNoConflict(id, requests);
            await delay(workDelay);
            assertNoConflict(id, requests);
            const index = active.findIndex(item => item.id === id);
            assert.ok(index >= 0);
            active.splice(index, 1);
            completed += 1;
          }, { signal: controller.signal });
        } catch (error) {
          if (error === reason) {
            aborted += 1;
            return;
          }
          unexpected.push(error);
        }
      });

      await Promise.all(operations);
      assert.deepEqual(unexpected, [], `seed ${seed}`);
      assert.deepEqual(active, [], `seed ${seed}: critical section leaked`);
      assert.ok(completed > 0, `seed ${seed}: no successful critical section`);
      assert.ok(aborted > 0, `seed ${seed}: abort path was not exercised`);
      await locks.acquire([{ path: join(root, 'foo'), mode: 'write' }], async () => {});
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
