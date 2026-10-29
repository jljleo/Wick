import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { Store } from '../src/store.ts';
import { Workbench } from '../src/workbench.ts';
import { FakeRuntime, settings } from './agent-fixture.ts';
import { projectId } from '../src/domain.ts';

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'goallead-task-groups-'));
  const repo = join(root, 'repo'); await mkdir(repo);
  const db = join(root, 'data', 'state.sqlite');
  const store = new Store(db);
  const lead = new Workbench({ store, agent: new FakeRuntime(), settings, directory: join(root, 'data') });
  const project = await lead.addProject({ path: repo });
  return { root, repo, db, store, lead, project, async close() { await lead.shutdown(); store.close(); await rm(root, { recursive: true, force: true }); } };
}

test('历史任务规划只读保留，依赖顺序和升级前数据可在重开后读取', async () => {
  const f = await fixture();
  try {
    const group = randomUUID();
    const dependent = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const prerequisite = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    const at = '2026-10-26T00:00:00.000Z';
    const db = new DatabaseSync(f.db);
    db.prepare('INSERT INTO task_groups VALUES(?,?,?,?,?)').run(group, f.project.id, '历史规划', at, at);
    const insert = db.prepare('INSERT INTO agent_tasks VALUES(?,?,?,?,?,?,?,?,?)');
    insert.run(dependent, f.project.id, group, '历史界面', '旧任务', 'pending', JSON.stringify([prerequisite]), at, at);
    insert.run(prerequisite, f.project.id, group, '领域模型', '旧任务', 'pending', '[]', at, at);
    db.close();

    const groups = f.lead.inspect(f.project.id).taskGroups;
    assert.deepEqual(groups.find(item => item.id === group)?.tasks.map(task => task.id), [dependent, prerequisite]);
    assert.deepEqual(groups[0]?.tasks[0]?.dependsOn, [prerequisite]);
    const reopened = new Store(f.db);
    try { assert.deepEqual(reopened.taskGroups(f.project.id), groups); }
    finally { reopened.close(); }
  } finally { await f.close(); }
});

test('v3 原位升级到 v5 保留项目和对话，历史规划表继续只读可用', async () => {
  const root = await mkdtemp(join(tmpdir(), 'goallead-v3-upgrade-'));
  const dbPath = join(root, 'state.sqlite');
  const project = projectId.parse(randomUUID());
  const message = randomUUID();
  try {
    const db = new DatabaseSync(dbPath);
    db.exec(`PRAGMA foreign_keys=ON;
      CREATE TABLE projects(id TEXT PRIMARY KEY, path TEXT UNIQUE NOT NULL, name TEXT NOT NULL, created_at TEXT NOT NULL);
      CREATE TABLE manager_messages(id TEXT PRIMARY KEY, project_id TEXT NOT NULL, role TEXT NOT NULL, text TEXT NOT NULL, at TEXT NOT NULL, FOREIGN KEY(project_id) REFERENCES projects(id));
      CREATE INDEX manager_messages_project ON manager_messages(project_id);
      CREATE TABLE runs(id TEXT PRIMARY KEY, project_id TEXT NOT NULL, kind TEXT NOT NULL, status TEXT NOT NULL, started_at TEXT NOT NULL, finished_at TEXT, pid INTEGER, error TEXT, FOREIGN KEY(project_id) REFERENCES projects(id));
      CREATE TABLE events(id INTEGER PRIMARY KEY AUTOINCREMENT, project_id TEXT NOT NULL, run_id TEXT, at TEXT NOT NULL, data TEXT NOT NULL, FOREIGN KEY(project_id) REFERENCES projects(id));
      CREATE INDEX events_project ON events(project_id, id);
      PRAGMA user_version=3;`);
    db.prepare('INSERT INTO projects VALUES(?,?,?,?)').run(project, root, '现有项目', '2026-10-23T00:00:00.000Z');
    db.prepare('INSERT INTO manager_messages VALUES(?,?,?,?,?)').run(message, project, 'user', '必须保留的对话', '2026-10-23T00:01:00.000Z');
    db.close();

    const store = new Store(dbPath);
    assert.equal(store.get(project).name, '现有项目');
    assert.equal(store.messages(project)[0]?.text, '必须保留的对话');
    assert.deepEqual(store.taskGroups(project), []);
    const group = randomUUID();
    const historical = new DatabaseSync(dbPath);
    historical.prepare('INSERT INTO task_groups VALUES(?,?,?,?,?)').run(group, project, '升级前历史任务', '2026-10-23T00:02:00.000Z', '2026-10-23T00:02:00.000Z');
    historical.close();
    assert.equal(store.taskGroups(project)[0]?.title, '升级前历史任务');
    store.close();

    const check = new DatabaseSync(dbPath);
    assert.equal((check.prepare('PRAGMA user_version').get() as { user_version: number }).user_version, 5);
    assert.equal((check.prepare('SELECT count(*) AS n FROM projects').get() as { n: number }).n, 1);
    assert.equal((check.prepare('SELECT count(*) AS n FROM manager_messages').get() as { n: number }).n, 1);
    check.close();
  } finally { await rm(root, { recursive: true, force: true }); }
});
