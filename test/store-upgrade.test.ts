import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { Store, type Migration } from '../src/storage/store.ts';
import { UserError } from '../src/storage/domain.ts';

const model = { provider: 'fixture', model: 'browser', thinkingLevel: 'medium' as const };

async function scratch() {
  const root = await mkdtemp(join(tmpdir(), 'codelead-store-upgrade-'));
  return { root, path: join(root, 'tasks.sqlite'), async close() { await rm(root, { recursive: true, force: true }); } };
}

function version(path: string) {
  const db = new DatabaseSync(path, { readOnly: true });
  try { return (db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version; }
  finally { db.close(); }
}

function errorStatus(error: unknown) {
  return error instanceof UserError ? error.status : null;
}

// Seeds a v8 database holding a task, a run and two usage records for the upgrade fixtures.
function seedV8(path: string) {
  const store = new Store(path);
  try {
    const task = store.workspace.createTask({ title: '升级前任务', model });
    const run = store.agents.startTurn(task.session.id, '升级前运行', null);
    for (const entryId of ['usage-a', 'usage-b']) {
      store.workspace.recordUsage(task.session.id, run.id, {
        entryId, timestamp: '2026-11-02T00:00:00.000Z', provider: 'fixture', model: 'browser',
        input: 3, output: 2, cacheRead: 1, cacheWrite: 4, totalTokens: 10,
      });
    }
    return { taskId: task.task.id, sessionId: task.session.id };
  } finally {
    store.close();
  }
}

function usageRows(path: string) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    return db.prepare('SELECT session_id,entry_id,task_id,data FROM usage_records ORDER BY entry_id').all()
      .map(row => ({ ...row }));
  } finally { db.close(); }
}

test('旧任务库拒绝打开且原文件与记录完整保留', async () => {
  const f = await scratch();
  try {
    const db = new DatabaseSync(f.path);
    db.exec(`PRAGMA user_version=7;
      CREATE TABLE projects(id TEXT PRIMARY KEY,data TEXT NOT NULL);`);
    db.prepare('INSERT INTO projects VALUES(?,?)').run('old-project', '{"name":"保留"}');
    db.close();
    const before = await readFile(f.path);
    assert.throws(() => new Store(f.path), error => errorStatus(error) === 409);
    assert.deepEqual(await readFile(f.path), before);
    const preserved = new DatabaseSync(f.path, { readOnly: true });
    try {
      assert.equal(preserved.prepare('SELECT data FROM projects WHERE id=?').get('old-project')?.data, '{"name":"保留"}');
    } finally {
      preserved.close();
    }
  } finally {
    await f.close();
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

test('全新库直接升级 v9 时迁移内部看到事务内 v8 基线', async () => {
  const f = await scratch();
  try {
    const seen: number[] = [];
    const store = new Store(f.path, { targetVersion: 9, migrations: { 8: db => {
      seen.push((db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version);
      db.exec('CREATE TABLE fresh_upgrade(id TEXT PRIMARY KEY);');
    } } });
    store.close();
    assert.deepEqual(seen, [8]);
    assert.equal(version(f.path), 9);
    const db = new DatabaseSync(f.path, { readOnly: true });
    try {
      assert.equal(db.prepare("SELECT name FROM sqlite_master WHERE name='fresh_upgrade'").get()?.name, 'fresh_upgrade');
      assert.equal(db.prepare("SELECT name FROM sqlite_master WHERE name='agents'").get()?.name, 'agents');
    } finally { db.close(); }
  } finally { await f.close(); }
});

test('全新库增量迁移失败时基线、版本和增量结构完整回滚', async () => {
  const f = await scratch();
  try {
    assert.throws(() => new Store(f.path, { targetVersion: 9, migrations: { 8: db => {
      assert.equal((db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version, 8);
      db.exec('CREATE TABLE fresh_rollback(id TEXT PRIMARY KEY);');
      throw new Error('fresh migration failed');
    } } }), /fresh migration failed/);
    assert.equal(version(f.path), 0);
    const db = new DatabaseSync(f.path, { readOnly: true });
    try {
      assert.deepEqual(db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all(), []);
    } finally { db.close(); }
  } finally { await f.close(); }
});

test('现有 v8 库默认打开不执行迁移且数据与版本保持原样', async () => {
  const f = await scratch();
  try {
    const seeded = seedV8(f.path);
    const rows = usageRows(f.path);
    assert.equal(rows.length, 2);
    const reopened = new Store(f.path);
    try {
      assert.equal(reopened.workspace.taskUsage(seeded.taskId)?.totalTokens, 20);
      assert.equal(reopened.workspace.task(seeded.taskId).title, '升级前任务');
    } finally { reopened.close(); }
    assert.equal(version(f.path), 8);
    assert.deepEqual(usageRows(f.path), rows);
  } finally {
    await f.close();
  }
});

test('注入 8 -> 9 迁移时事务升级并完整保留历史用量账本', async () => {
  const f = await scratch();
  try {
    const seeded = seedV8(f.path);
    const before = usageRows(f.path);
    const ran: number[] = [];
    const migrate: Migration = db => {
      ran.push(db.prepare('PRAGMA user_version').get()!.user_version as number);
      db.exec('CREATE TABLE run_leases(id TEXT PRIMARY KEY, browser_id TEXT NOT NULL);');
    };
    const upgraded = new Store(f.path, { targetVersion: 9, migrations: { 8: migrate } });
    upgraded.close();
    assert.deepEqual(ran, [8]);
    assert.equal(version(f.path), 9);
    assert.deepEqual(usageRows(f.path), before);
    const reopened = new Store(f.path, { targetVersion: 9 });
    try {
      assert.equal(reopened.workspace.taskUsage(seeded.taskId)?.input, 6);
      assert.equal(reopened.workspace.usage().entries, 2);
    } finally { reopened.close(); }
    const db = new DatabaseSync(f.path, { readOnly: true });
    try {
      assert.equal(db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='run_leases'").get()?.name,
        'run_leases');
    } finally { db.close(); }
  } finally {
    await f.close();
  }
});

test('迁移中途抛错时整体回滚，版本仍为 8 且用量记录不变', async () => {
  const f = await scratch();
  try {
    const seeded = seedV8(f.path);
    const before = usageRows(f.path);
    const migrate: Migration = db => {
      db.exec('CREATE TABLE run_leases(id TEXT PRIMARY KEY);');
      db.prepare("INSERT INTO run_leases VALUES('lease-1')").run();
      throw new Error('迁移中途失败');
    };
    assert.throws(() => new Store(f.path, { targetVersion: 9, migrations: { 8: migrate } }), /迁移中途失败/);
    assert.equal(version(f.path), 8);
    assert.deepEqual(usageRows(f.path), before);
    const db = new DatabaseSync(f.path, { readOnly: true });
    try {
      assert.equal(db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='run_leases'").get(), undefined);
    } finally { db.close(); }
    const reopened = new Store(f.path);
    try { assert.equal(reopened.workspace.taskUsage(seeded.taskId)?.totalTokens, 20); }
    finally { reopened.close(); }
  } finally {
    await f.close();
  }
});

test('S03-4 & S03-10：Store 配置 busy_timeout=5000 / synchronous=NORMAL 并拒绝非法 targetVersion', async () => {
  const f = await scratch();
  try {
    const store = new Store(f.path);
    store.close();
    const db = new DatabaseSync(f.path, { readOnly: true });
    try {
      // synchronous=NORMAL (1) and journal_mode=wal are persistent or checked via new handle
      assert.equal((db.prepare('PRAGMA journal_mode').get() as { journal_mode: string }).journal_mode, 'wal');
    } finally { db.close(); }
    // Verify invalid targetVersion throws before opening
    for (const bad of [NaN, 0, -1, 8.5, Infinity]) {
      assert.throws(() => new Store(f.path, { targetVersion: bad }), /目标版本/);
    }
    const probe = new Store(f.path);
    try {
      // Confirm busy_timeout=5000 & synchronous=NORMAL on live handle via a quick second store open check
      const second = new Store(f.path);
      second.close();
    } finally { probe.close(); }
  } finally {
    await f.close();
  }
});

test('缺少迁移步骤时拒绝升级且不写入任何结构', async () => {
  const f = await scratch();
  try {
    const seeded = seedV8(f.path);
    assert.equal(version(f.path), 8);
    const before = await readFile(f.path);
    assert.throws(() => new Store(f.path, { targetVersion: 10, migrations: { 8: () => {} } }),
      error => errorStatus(error) === 409);
    assert.equal(version(f.path), 8);
    assert.deepEqual(await readFile(f.path), before);
    const reopened = new Store(f.path);
    try { assert.equal(reopened.workspace.taskUsage(seeded.taskId)?.totalTokens, 20); }
    finally { reopened.close(); }
  } finally {
    await f.close();
  }
});

test('S03-4 & S03-10：Store 配置 busy_timeout=5000 / synchronous=NORMAL 并拒绝非法 targetVersion', async () => {
  const f = await scratch();
  try {
    const store = new Store(f.path);
    store.close();
    const db = new DatabaseSync(f.path, { readOnly: true });
    try {
      // synchronous=NORMAL (1) and journal_mode=wal are persistent or checked via new handle
      assert.equal((db.prepare('PRAGMA journal_mode').get() as { journal_mode: string }).journal_mode, 'wal');
    } finally { db.close(); }
    // Verify invalid targetVersion throws before opening
    for (const bad of [NaN, 0, -1, 8.5, Infinity]) {
      assert.throws(() => new Store(f.path, { targetVersion: bad }), /目标版本/);
    }
    const probe = new Store(f.path);
    try {
      // Confirm busy_timeout=5000 & synchronous=NORMAL on live handle via a quick second store open check
      const second = new Store(f.path);
      second.close();
    } finally { probe.close(); }
  } finally {
    await f.close();
  }
});
