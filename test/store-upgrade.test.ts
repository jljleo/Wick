import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { Store } from '../src/store.ts';
import { createHash, randomUUID } from 'node:crypto';
import crypto from 'node:crypto';
import childProcess from 'node:child_process';
import net from 'node:net';
import http from 'node:http';
import https from 'node:https';
import { syncBuiltinESMExports } from 'node:module';
import { AGENT_SCHEMA, AgentRecords } from '../src/agent-store.ts';
import { WORKSPACE_SCHEMA, WorkspaceRecords } from '../src/workspace-store.ts';
import { BROWSER_EXECUTION_SCHEMA } from '../src/browser-execution-store.ts';

const oldTables = ['agents', 'agent_messages', 'agent_turns', 'agent_events', 'workspace_tasks', 'task_participants', 'usage_records'] as const;
function rawRows(db: DatabaseSync) {
  return oldTables.map(table => ({ table, rows: db.prepare(`SELECT rowid,* FROM ${table} ORDER BY rowid`).all() }));
}
async function legacyFixture() {
  const root = await mkdtemp(join(tmpdir(), 'browser-v8-upgrade-'));
  const path = join(root, 'tasks.sqlite');
  const db = new DatabaseSync(path);
  db.exec(AGENT_SCHEMA + WORKSPACE_SCHEMA + 'PRAGMA user_version=8');
  const agents = new AgentRecords(db);
  const workspace = new WorkspaceRecords(db, agents);
  const model = { provider: 'fixture', model: 'browser', thinkingLevel: 'medium' as const };
  const a = workspace.createTask({ title: 'old A', model });
  const b = workspace.createTask({ title: 'old B', model });
  const run = agents.startTurn(a.session.id, 'old synthetic task', null);
  agents.event(a.session.id, run.id, { kind: 'change', text: 'old screenshot', exitCode: 0,
    browser: { executionId: randomUUID(), workerId: a.session.id, session: 'research', phase: 'finished',
      outcome: 'completed', screenshots: ['screenshots/old.png'], truncated: false } });
  workspace.recordUsage(a.session.id, run.id, { entryId: 'old-entry', timestamp: '2026-11-02T00:00:00.000Z',
    provider: 'fixture', model: 'browser', input: 10, output: 5, cacheRead: 3, cacheWrite: 2, totalTokens: 20 });
  agents.finishTurn(a.session.id, run.id, 'failed', null, 'old result unknown');
  workspace.updateTask(a.task.id, { paused: true, browserOutcomeReviewedRunId: run.id });
  workspace.updateTask(b.task.id, { archivedAt: '2026-11-10T00:00:00.000Z' });
  const files = ['screenshots/old.png', 'session.jsonl', 'process.marker', 'pi/settings.json', 'pi/auth.json'];
  for (const file of files) {
    await mkdir(join(root, file, '..'), { recursive: true });
    await writeFile(join(root, file), `synthetic preserved ${file}\n`);
  }
  agents.save({ ...agents.get(a.session.id), sessionFile: join(root, 'session.jsonl') });
  // Preserve raw formatting as well as decoded values.
  db.prepare('UPDATE workspace_tasks SET data=? WHERE id=?').run(JSON.stringify(workspace.task(a.task.id), null, 2), a.task.id);
  const before = rawRows(db);
  const hashes = await Promise.all(files.map(async file => createHash('sha256').update(await readFile(join(root, file))).digest('hex')));
  db.close();
  return { root, path, before, files, hashes, a, b, run };
}

test('F1b real v8 upgrade and reopen preserve every raw old row, rowid, marker and external byte hash', async () => {
  const f = await legacyFixture();
  try {
    for (let repeat = 0; repeat < 2; repeat++) {
      const store = new Store(f.path);
      try {
        assert.equal(store.workspace.task(f.a.task.id).browserOutcomeReviewedRunId, f.run.id);
        assert.equal(store.workspace.task(f.b.task.id).archivedAt, '2026-11-10T00:00:00.000Z');
        assert.equal(store.workspace.usage().totals.totalTokens, 20);
      } finally { store.close(); }
      const db = new DatabaseSync(f.path, { readOnly: true });
      try {
        assert.deepEqual(rawRows(db), f.before);
        assert.equal(db.prepare('PRAGMA user_version').get()?.user_version, 9);
        for (const table of ['browser_execution_controls', 'browser_task_bindings', 'browser_action_requests', 'browser_target_requests']) {
          assert.equal(db.prepare(`SELECT count(*) AS count FROM ${table}`).get()?.count, 0);
        }
      } finally { db.close(); }
      assert.deepEqual(await Promise.all(f.files.map(async file => createHash('sha256').update(await readFile(join(f.root, file))).digest('hex'))), f.hashes);
    }
  } finally { await rm(f.root, { recursive: true, force: true }); }
});

test('F1b DDL failure after earlier CREATE rolls back actual Store transaction and retry succeeds', async () => {
  const f = await legacyFixture();
  try {
    const db = new DatabaseSync(f.path);
    // This name is intentionally the final migration index, after all CREATE TABLE statements.
    db.exec('CREATE TABLE browser_action_requests_run(sentinel TEXT)');
    db.prepare('INSERT INTO browser_action_requests_run VALUES(?)').run('keep conflict');
    db.close();
    assert.throws(() => new Store(f.path), /there is already a table named browser_action_requests_run/);
    const rolledBack = new DatabaseSync(f.path);
    try {
      assert.equal(rolledBack.prepare('PRAGMA user_version').get()?.user_version, 8);
      assert.equal(rolledBack.prepare("SELECT name FROM sqlite_master WHERE name='browser_execution_controls'").get(), undefined);
      assert.equal(rolledBack.prepare('SELECT sentinel FROM browser_action_requests_run').get()?.sentinel, 'keep conflict');
      assert.deepEqual(rawRows(rolledBack), f.before);
      rolledBack.exec('DROP TABLE browser_action_requests_run');
    } finally { rolledBack.close(); }
    new Store(f.path).close();
    const upgraded = new DatabaseSync(f.path, { readOnly: true });
    try { assert.equal(upgraded.prepare('PRAGMA user_version').get()?.user_version, 9); assert.deepEqual(rawRows(upgraded), f.before); }
    finally { upgraded.close(); }
  } finally { await rm(f.root, { recursive: true, force: true }); }
});

test('F1b malformed marked v8/v9 and nonempty v0 reject read-only without repairing objects', async () => {
  const root = await mkdtemp(join(tmpdir(), 'browser-schema-corrupt-'));
  try {
    for (const [name, ddl] of [
      ['v0', 'CREATE TABLE unknown_history(id TEXT)'],
      ['v8', 'PRAGMA user_version=8; CREATE TABLE agents(id TEXT PRIMARY KEY,data TEXT NOT NULL)'],
      ['missing', AGENT_SCHEMA + WORKSPACE_SCHEMA + 'PRAGMA user_version=9'],
      ['wrong', AGENT_SCHEMA + WORKSPACE_SCHEMA + BROWSER_EXECUTION_SCHEMA.replace('CHECK(state_version>=0)', '') + 'PRAGMA user_version=9'],
    ] as const) {
      const path = join(root, name + '.sqlite');
      const db = new DatabaseSync(path); db.exec(ddl); db.close();
      const bytes = await readFile(path);
      assert.throws(() => new Store(path));
      assert.deepEqual(await readFile(path), bytes, name);
    }
    const path = join(root, 'invalid.sqlite');
    await writeFile(path, 'not SQLite');
    const bytes = await readFile(path);
    assert.throws(() => new Store(path));
    assert.deepEqual(await readFile(path), bytes);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('F1b module evaluation and real migration do not start network, processes, timers or random key preparation', async t => {
  const f = await legacyFixture();
  const forbidden = () => { throw new Error('unexpected runtime side effect'); };
  try {
    t.mock.method(globalThis, 'fetch', forbidden);
    t.mock.method(globalThis, 'setTimeout', forbidden);
    t.mock.method(globalThis, 'setInterval', forbidden);
    t.mock.method(childProcess, 'spawn', forbidden);
    t.mock.method(childProcess, 'exec', forbidden);
    t.mock.method(childProcess, 'execFile', forbidden);
    t.mock.method(childProcess, 'fork', forbidden);
    t.mock.method(net, 'connect', forbidden);
    t.mock.method(net, 'createConnection', forbidden);
    t.mock.method(http, 'request', forbidden);
    t.mock.method(https, 'request', forbidden);
    t.mock.method(crypto, 'randomUUID', forbidden);
    t.mock.method(crypto, 'randomBytes', forbidden);
    syncBuiltinESMExports();
    await import(new URL('../src/browser-contract.ts?f1-import-probe', import.meta.url).href);
    await import(new URL('../src/browser-execution-store.ts?f1-import-probe', import.meta.url).href);
    const { Store: ProbeStore } = await import(new URL('../src/store.ts?f1-import-probe', import.meta.url).href);
    new ProbeStore(f.path).close();
  } finally {
    t.mock.restoreAll(); syncBuiltinESMExports();
    await rm(f.root, { recursive: true, force: true });
  }
});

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
    db.exec('PRAGMA user_version=10; CREATE TABLE future_projection(id TEXT PRIMARY KEY);');
    db.close();
    assert.throws(() => new Store(path), /更新版本/);
    assert.equal(await readFile(join(data, 'pi', 'settings.json'), 'utf8'), '{"model":"keep"}');
    assert.equal(await readFile(join(data, 'pi', 'auth.json'), 'utf8'), '{"token":"keep"}');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('全新任务库创建 v9 保留 agent/workspace schema', async () => {
  const root = await mkdtemp(join(tmpdir(), 'codelead-fresh-task-db-'));
  const path = join(root, 'tasks.sqlite');
  try {
    const store = new Store(path);
    store.close();
    const db = new DatabaseSync(path, { readOnly: true });
    try {
      assert.equal((db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version, 9);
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
