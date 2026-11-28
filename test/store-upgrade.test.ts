import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { Store } from '../src/storage/store.ts';

test('旧任务库拒绝打开且原文件与记录完整保留', async () => {
  const root = await mkdtemp(join(tmpdir(), 'codelead-legacy-task-db-'));
  const path = join(root, 'tasks.sqlite');
  try {
    const db = new DatabaseSync(path);
    db.exec(`PRAGMA user_version=7;
      CREATE TABLE projects(id TEXT PRIMARY KEY,data TEXT NOT NULL);`);
    db.prepare('INSERT INTO projects VALUES(?,?)').run('old-project', '{"name":"保留"}');
    db.close();
    const before = await readFile(path);
    assert.throws(() => new Store(path), /无项目改造前结构|旧版/);
    assert.deepEqual(await readFile(path), before);
    const preserved = new DatabaseSync(path, { readOnly: true });
    try {
      assert.equal(preserved.prepare('SELECT data FROM projects WHERE id=?').get('old-project')?.data, '{"name":"保留"}');
    } finally {
      preserved.close();
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('更新版本数据库拒绝打开，开发配置与认证文件不受影响', async () => {
  const root = await mkdtemp(join(tmpdir(), 'codelead-newer-task-db-'));
  const data = join(root, 'data');
  const path = join(data, 'tasks.sqlite');
  await mkdir(join(data, 'pi'), { recursive: true });
  await writeFile(join(data, 'pi', 'settings.json'), '{"model":"keep"}');
  await writeFile(join(data, 'pi', 'auth.json'), '{"token":"keep"}');
  try {
    const db = new DatabaseSync(path);
    db.exec('PRAGMA user_version=9; CREATE TABLE future_projection(id TEXT PRIMARY KEY);');
    db.close();
    assert.throws(() => new Store(path), /更新版本/);
    assert.equal(await readFile(join(data, 'pi', 'settings.json'), 'utf8'), '{"model":"keep"}');
    assert.equal(await readFile(join(data, 'pi', 'auth.json'), 'utf8'), '{"token":"keep"}');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('全新任务库创建 v8 agent/workspace schema', async () => {
  const root = await mkdtemp(join(tmpdir(), 'codelead-fresh-task-db-'));
  const path = join(root, 'tasks.sqlite');
  try {
    const store = new Store(path);
    store.close();
    const db = new DatabaseSync(path, { readOnly: true });
    try {
      assert.equal((db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version, 8);
      const tables = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all()
        .map(row => String(row.name)));
      for (const table of ['agents', 'agent_messages', 'agent_turns', 'agent_events', 'workspace_tasks',
        'task_participants', 'usage_records']) assert.equal(tables.has(table), true, table);
    } finally {
      db.close();
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
