import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Store } from '../src/store.ts';

async function legacy(table: 'projects' | 'sessions', data: unknown) {
  const directory = await mkdtemp(join(tmpdir(), 'goallead-upgrade-'));
  const path = join(directory, 'state.sqlite');
  const db = new DatabaseSync(path);
  db.exec(`PRAGMA user_version=${table === 'projects' ? 1 : 2}; CREATE TABLE ${table}(id TEXT PRIMARY KEY,data TEXT NOT NULL);`);
  db.prepare(`INSERT INTO ${table} VALUES(?,?)`).run('old-record', JSON.stringify(data)); db.close();
  return { path, async close() { await rm(directory, { recursive: true, force: true }); } };
}

for (const table of ['projects', 'sessions'] as const) {
  test(`BUG-0040：${table} 的存活遗留 PID 阻止重建且原库完整保留`, async () => {
    const f = await legacy(table, { runs: [{ status: 'interrupted', pid: process.pid }] });
    try {
      assert.throws(() => new Store(f.path), /旧执行进程/);
      const preserved = new DatabaseSync(f.path);
      try {
        assert.equal((preserved.prepare('PRAGMA user_version').get() as { user_version: number }).user_version, table === 'projects' ? 1 : 2);
        assert.ok(preserved.prepare(`SELECT data FROM ${table} WHERE id=?`).get('old-record'));
      } finally { preserved.close(); }
    } finally { await f.close(); }
  });
}

test('BUG-0040：确认 PID 已不存在后才重建，不发送终止信号', async t => {
  const f = await legacy('sessions', { runs: [{ status: 'running', pid: 12345 }] });
  const signals: (number | string | undefined)[] = [];
  t.mock.method(process, 'kill', (_pid: number, signal?: number | string) => {
    signals.push(signal); throw Object.assign(new Error('gone'), { code: 'ESRCH' });
  });
  try {
    const store = new Store(f.path);
    try { assert.deepEqual(store.activeRuns(), []); assert.deepEqual(store.list(), []); }
    finally { store.close(); }
    assert.deepEqual(signals, [0]);
  } finally { await f.close(); }
});

test('BUG-0040：无法确认 PID 状态时保留旧库，已结束运行不阻止重建', async t => {
  const f = await legacy('sessions', { runs: [{ status: 'running', pid: 12345 }] });
  t.mock.method(process, 'kill', () => { throw Object.assign(new Error('denied'), { code: 'EPERM' }); });
  try { assert.throws(() => new Store(f.path), /旧执行进程/); }
  finally { await f.close(); }
  const finished = await legacy('sessions', { runs: [{ status: 'succeeded', pid: process.pid }] });
  try { const store = new Store(finished.path); store.close(); }
  finally { await finished.close(); }
});

test('BUG-0040：旧运行 PID 损坏时拒绝重建，避免错误检查其他进程', async () => {
  const f = await legacy('sessions', { runs: [{ status: 'running', pid: -1 }] });
  try { assert.throws(() => new Store(f.path), /旧执行记录无法校验/); }
  finally { await f.close(); }
});
