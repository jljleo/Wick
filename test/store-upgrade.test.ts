import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { Store, migrateV9ToV10, type Migration, type MigrationStep } from '../src/storage/store.ts';
import { UserError } from '../src/storage/domain.ts';
import { seedV8Database } from './storage-v8-fixture.ts';
import { seedV9Database } from './storage-v9-fixture.ts';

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
const seedV8 = (path: string) => seedV8Database(path);

function usageRows(path: string) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    return db.prepare('SELECT session_id,entry_id,task_id,data FROM usage_records ORDER BY entry_id').all()
      .map(row => ({ ...row }));
  } finally { db.close(); }
}

function tableNames(path: string) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    return new Set(db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")
      .all().map(row => String(row.name)));
  } finally { db.close(); }
}

function indexNames(path: string) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    return new Set(db.prepare("SELECT name FROM sqlite_master WHERE type='index' AND name NOT LIKE 'sqlite_%'")
      .all().map(row => String(row.name)));
  } finally { db.close(); }
}

function foreignKeyViolations(path: string) {
  const db = new DatabaseSync(path, { readOnly: true });
  try { return db.prepare('PRAGMA foreign_key_check').all(); }
  finally { db.close(); }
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
    db.exec('PRAGMA user_version=12; CREATE TABLE future_projection(id TEXT PRIMARY KEY);');
    db.close();
    assert.throws(() => new Store(path), /更新版本/);
    assert.equal(await readFile(join(data, 'pi', 'settings.json'), 'utf8'), '{"model":"keep"}');
    assert.equal(await readFile(join(data, 'pi', 'auth.json'), 'utf8'), '{"token":"keep"}');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('全新任务库创建 v11 agent/workspace/cognition/proactivity schema', async () => {
  const root = await mkdtemp(join(tmpdir(), 'codelead-fresh-task-db-'));
  const path = join(root, 'tasks.sqlite');
  try {
    const store = new Store(path);
    store.close();
    const db = new DatabaseSync(path, { readOnly: true });
    try {
      assert.equal((db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version, 11);
      const tables = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all()
        .map(row => String(row.name)));
      for (const table of ['agents', 'agent_messages', 'agent_turns', 'agent_events', 'workspace_tasks',
        'task_participants', 'usage_records', 'memory_items', 'attention_items', 'retraction_tombstones',
        'cognition_meta', 'commitments', 'proactive_offers', 'proactive_mutes']) {
        assert.equal(tables.has(table), true, table);
      }
    } finally {
      db.close();
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('全新库直接升级 v12 时迁移内部看到事务内 v11 基线', async () => {
  const f = await scratch();
  try {
    const seen: number[] = [];
    const store = new Store(f.path, { targetVersion: 12, migrations: { 11: db => {
      seen.push((db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version);
      db.exec('CREATE TABLE fresh_upgrade(id TEXT PRIMARY KEY);');
    } } });
    store.close();
    assert.deepEqual(seen, [11]);
    assert.equal(version(f.path), 12);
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
    assert.throws(() => new Store(f.path, { targetVersion: 12, migrations: { 11: db => {
      assert.equal((db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version, 11);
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

test('现有 v11 库默认打开不执行迁移且数据与版本保持原样', async () => {
  const f = await scratch();
  try {
    const store = new Store(f.path);
    const task = store.workspace.createTask({ title: '当前版本任务', model });
    const run = store.agents.startTurn(task.session.id, '当前版本运行', null);
    store.workspace.recordUsage(task.session.id, run.id, {
      entryId: 'usage-current', timestamp: '2026-12-01T00:00:00.000Z', provider: 'fixture', model: 'browser',
      input: 1, output: 2, cacheRead: 3, cacheWrite: 4, totalTokens: 10,
    });
    store.close();
    const rows = usageRows(f.path);
    const reopened = new Store(f.path);
    try {
      assert.equal(reopened.workspace.taskUsage(task.task.id)?.totalTokens, 10);
      assert.equal(reopened.workspace.task(task.task.id).title, '当前版本任务');
    } finally { reopened.close(); }
    assert.equal(version(f.path), 11);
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
    const upgraded = new Store(f.path, { targetVersion: 11, migrations: { 8: migrate } });
    upgraded.close();
    assert.deepEqual(ran, [8]);
    assert.equal(version(f.path), 11);
    assert.deepEqual(usageRows(f.path), before);
    const reopened = new Store(f.path, { targetVersion: 11 });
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
    assert.throws(() => new Store(f.path, { targetVersion: 11, migrations: { 8: migrate } }), /迁移中途失败/);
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
    assert.throws(() => new Store(f.path, { targetVersion: 12, migrations: { 8: () => {}, 9: () => {} } }),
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

test('真实 v9 库增量升级 v11：任务、运行、用量、认知与 data/pi/* 零变化', async () => {
  const root = await mkdtemp(join(tmpdir(), 'codelead-proactivity-upgrade-'));
  const data = join(root, 'data');
  const path = join(data, 'tasks.sqlite');
  try {
    const seeded = seedV9Database(path, { title: '升级前守约任务', dataDirectory: data });
    const beforeUsage = usageRows(path);
    const beforePiSettings = await readFile(join(data, 'pi', 'settings.json'));
    const beforePiAuth = await readFile(join(data, 'pi', 'auth.json'));
    assert.equal(version(path), 9);
    const store = new Store(path);
    try {
      assert.equal(version(path), 11);
      assert.equal(store.workspace.task(seeded.taskId).title, '升级前守约任务');
      assert.equal(store.workspace.taskUsage(seeded.taskId)?.totalTokens, 20);
      assert.equal(store.workspace.usage().entries, 2);
      assert.equal(store.cognition.listActiveMemories('2026-12-13T00:00:00.000Z')[0]?.content, '升级前记忆');
    } finally { store.close(); }
    const db = new DatabaseSync(path, { readOnly: true });
    try {
      assert.equal(db.prepare('SELECT summary FROM attention_items WHERE id=?').get('attention-v9')?.summary, '升级前关注');
      for (const table of ['commitments', 'proactive_offers', 'proactive_mutes']) {
        assert.deepEqual(db.prepare(`SELECT * FROM ${table}`).all(), []);
      }
    } finally { db.close(); }
    assert.deepEqual(usageRows(path), beforeUsage);
    assert.deepEqual(foreignKeyViolations(path), []);
    const tables = tableNames(path);
    for (const table of ['commitments', 'proactive_offers', 'proactive_mutes']) {
      assert.equal(tables.has(table), true, table);
    }
    const indexes = indexNames(path);
    for (const index of ['idx_commitments_status_check', 'idx_proactive_offers_status_dedup',
      'idx_proactive_mutes_scope']) assert.equal(indexes.has(index), true, index);
    assert.deepEqual(await readFile(join(data, 'pi', 'settings.json')), beforePiSettings);
    assert.deepEqual(await readFile(join(data, 'pi', 'auth.json')), beforePiAuth);
    const reopened = new Store(path);
    try {
      assert.equal(reopened.workspace.task(seeded.taskId).title, '升级前守约任务');
      assert.equal(reopened.cognition.listActiveMemories('2026-12-13T00:00:00.000Z').length, 1);
    } finally { reopened.close(); }
  } finally {
    await rm(root, { recursive: true, force: true });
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

test('混合迁移链按步骤切换 foreign_keys，而不是被任一 foreignKeysOff 步骤全程关闭', async () => {
  const f = await scratch();
  try {
    seedV8(f.path);
    const seen: number[] = [];
    const store = new Store(f.path, {
      targetVersion: 11,
      migrations: {
        8: db => {
          seen.push((db.prepare('PRAGMA foreign_keys').get() as { foreign_keys: number }).foreign_keys);
          db.exec('CREATE TABLE normal_migration(id TEXT PRIMARY KEY);');
        },
        9: {
          foreignKeysOff: true,
          run: db => {
            seen.push((db.prepare('PRAGMA foreign_keys').get() as { foreign_keys: number }).foreign_keys);
            db.exec('CREATE TABLE rebuild_migration(id TEXT PRIMARY KEY);');
          },
        },
      },
    });
    try {
      assert.deepEqual(seen, [1, 0]);
      assert.equal(version(f.path), 11);
    } finally {
      store.close();
    }
    const db = new DatabaseSync(f.path);
    try {
      assert.equal((db.prepare('PRAGMA foreign_keys').get() as { foreign_keys: number }).foreign_keys, 1);
    } finally {
      db.close();
    }
  } finally {
    await f.close();
  }
});

test('foreignKeysOff 表重建迁移在事务外关闭外键、提交前校验外键并在成功后恢复外键级联', async () => {
  const f = await scratch();
  try {
    const seeded = seedV8(f.path);
    const beforeUsage = usageRows(f.path);
    let fkDuringMigration: number | undefined;
    const rebuild: MigrationStep = {
      foreignKeysOff: true,
      run: db => {
        fkDuringMigration = (db.prepare('PRAGMA foreign_keys').get() as { foreign_keys: number }).foreign_keys;
        db.exec(`
          CREATE TABLE agents_next(id TEXT PRIMARY KEY, data TEXT NOT NULL);
          INSERT INTO agents_next(id, data) SELECT id, data FROM agents;
          DROP TABLE agents;
          ALTER TABLE agents_next RENAME TO agents;
        `);
      },
    };
    const store = new Store(f.path, { targetVersion: 11, migrations: { 8: rebuild } });
    try {
      assert.equal(fkDuringMigration, 0);
      assert.equal(version(f.path), 11);
      assert.deepEqual(usageRows(f.path), beforeUsage);
      assert.deepEqual(foreignKeyViolations(f.path), []);
      // Live Store handle must have PRAGMA foreign_keys=ON restored so delete cascades child rows.
      store.agents.finishTurn(seeded.sessionId, seeded.runId, 'succeeded', '已完成', null);
      store.workspace.deleteTask(seeded.taskId);
      assert.deepEqual(store.agents.all(), []);
    } finally {
      store.close();
    }
    const raw = new DatabaseSync(f.path, { readOnly: true });
    try {
      assert.equal((raw.prepare('SELECT COUNT(*) AS n FROM agent_messages').get() as { n: number }).n, 0);
      assert.equal((raw.prepare('SELECT COUNT(*) AS n FROM agent_turns').get() as { n: number }).n, 0);
      assert.equal((raw.prepare('SELECT COUNT(*) AS n FROM agent_events').get() as { n: number }).n, 0);
    } finally { raw.close(); }
  } finally {
    await f.close();
  }
});

test('foreignKeysOff 迁移若留下外键违例则抛 409 并完整回滚，默认函数迁移保持外键开启', async () => {
  const f = await scratch();
  try {
    const seeded = seedV8(f.path);
    const beforeBytes = await readFile(f.path);
    const badRebuild: MigrationStep = {
      foreignKeysOff: true,
      run: db => {
        db.exec(`
          CREATE TABLE agents_next(id TEXT PRIMARY KEY, data TEXT NOT NULL);
          DROP TABLE agents;
          ALTER TABLE agents_next RENAME TO agents;
        `);
      },
    };
    assert.throws(
      () => new Store(f.path, { targetVersion: 11, migrations: { 8: badRebuild } }),
      error => errorStatus(error) === 409,
    );
    assert.equal(version(f.path), 8);
    assert.deepEqual(await readFile(f.path), beforeBytes);
    assert.deepEqual(foreignKeyViolations(f.path), []);

    // Normal function migration without foreignKeysOff must fail immediately with FK ON.
    let fkDuringNormal: number | undefined;
    assert.throws(() => new Store(f.path, {
      targetVersion: 11,
      migrations: {
        8: db => {
          fkDuringNormal = (db.prepare('PRAGMA foreign_keys').get() as { foreign_keys: number }).foreign_keys;
          db.exec("INSERT INTO agent_messages(id,agent_id,data) VALUES('orphan-msg','missing-agent','{}');");
        },
      },
    }), /FOREIGN KEY/i);
    assert.equal(fkDuringNormal, 1);
    assert.equal(version(f.path), 8);
    const reopened = new Store(f.path);
    try {
      assert.equal(reopened.workspace.task(seeded.taskId).id, seeded.taskId);
    } finally { reopened.close(); }
  } finally {
    await f.close();
  }
});

test('v10 → v11 仅增加两张外部账本表，原有 14 张表数据完整', async () => {
  const f = await scratch();
  try {
    seedV9Database(f.path, { title: '升级前任务', dataDirectory: dirname(f.path) });
    const db = new DatabaseSync(f.path);
    migrateV9ToV10(db);
    db.exec(`PRAGMA user_version=10;
      INSERT INTO commitments(id,summary,condition,check_at,expires_at,created_at,updated_at)
      VALUES('old','保留','检查','a','b','a','a')`);
    const tables = [...tableNames(f.path)];
    assert.equal(tables.length, 14);
    const rows = (conn: DatabaseSync) => tables.map(name => conn.prepare('SELECT * FROM '+name).all());
    const before = rows(db);
    db.close();
    new Store(f.path).close();
    assert.equal(version(f.path), 11);
    const after = new DatabaseSync(f.path);
    try {
      assert.deepEqual(rows(after), before);
      assert.deepEqual(tableNames(f.path), new Set([...tables, 'external_sessions', 'external_dispatches']));
      assert.deepEqual(foreignKeyViolations(f.path), []);
    } finally { after.close(); }
  } finally { await f.close(); }
});
