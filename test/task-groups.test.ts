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
import { agentTaskId, projectId, taskGroupId } from '../src/domain.ts';
import type { TaskMutationResult } from '../src/domain.ts';

function groupValue(result: TaskMutationResult) {
  assert.equal(result.entity, 'group');
  if (result.entity !== 'group') throw new Error('expected group');
  return result.value;
}
function taskValue(result: TaskMutationResult) {
  assert.equal(result.entity, 'task');
  if (result.entity !== 'task') throw new Error('expected task');
  return result.value;
}

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'goallead-task-groups-'));
  const repo = join(root, 'repo'); await mkdir(repo);
  const db = join(root, 'data', 'state.sqlite');
  const store = new Store(db);
  const lead = new Workbench({ store, agent: new FakeRuntime(), settings, directory: join(root, 'data') });
  const project = await lead.addProject({ path: repo });
  return { root, repo, db, store, lead, project, async close() { await lead.shutdown(); store.close(); await rm(root, { recursive: true, force: true }); } };
}

test('历史任务规划原位保留，创建更新及依赖持久保存', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-10-26T00:00:00Z') });
  const f = await fixture();
  try {
    const group = groupValue(f.store.mutateTasks(f.project.id, { kind: 'create_group', title: '历史规划' }));
    const first = taskValue(f.store.mutateTasks(f.project.id, { kind: 'create_task', groupId: group.id, title: '领域模型', description: '旧任务', dependsOn: [] }));
    const second = taskValue(f.store.mutateTasks(f.project.id, { kind: 'create_task', groupId: group.id, title: '界面', description: '展示', dependsOn: [] }));
    // Keep timestamps equal and deliberately put the dependent task first by ID.
    const [dependent, prerequisite] = first.id < second.id ? [first, second] : [second, first];
    assert.equal(prerequisite.createdAt, dependent.createdAt);
    f.store.mutateTasks(f.project.id, { kind: 'update_task', taskId: dependent.id, title: '历史界面', dependsOn: [prerequisite.id] });
    const groups = f.lead.inspect(f.project.id).taskGroups;
    const savedTask = groups.find(item => item.id === group.id)?.tasks.find(task => task.id === dependent.id);
    assert.deepEqual(savedTask?.dependsOn, [prerequisite.id]);
    assert.equal(savedTask?.title, '历史界面');
    const reopened = new Store(f.db);
    try { assert.deepEqual(reopened.taskGroups(f.project.id), groups); }
    finally { reopened.close(); }
  } finally { await f.close(); }
});

test('切片 b：依赖与归属校验原子拒绝错误 ID、跨项目、跨组、自依赖和循环', async () => {
  const f = await fixture();
  try {
    const otherDir = join(f.root, 'other'); await mkdir(otherDir);
    const other = await f.lead.addProject({ path: otherDir });
    const group = groupValue(f.store.mutateTasks(f.project.id, { kind: 'create_group', title: '主组' }));
    const sibling = groupValue(f.store.mutateTasks(f.project.id, { kind: 'create_group', title: '同项目另一组' }));
    const foreignGroup = groupValue(f.store.mutateTasks(other.id, { kind: 'create_group', title: '另一项目组' }));
    const a = taskValue(f.store.mutateTasks(f.project.id, { kind: 'create_task', groupId: group.id, title: 'A', description: '', dependsOn: [] }));
    const siblingTask = taskValue(f.store.mutateTasks(f.project.id, { kind: 'create_task', groupId: sibling.id, title: '同项目异组', description: '', dependsOn: [] }));
    const foreignTask = taskValue(f.store.mutateTasks(other.id, { kind: 'create_task', groupId: foreignGroup.id, title: '其他项目任务', description: '', dependsOn: [] }));

    assert.throws(() => f.store.mutateTasks(f.project.id, {
      kind: 'create_task', groupId: taskGroupId.parse(randomUUID()), title: '不存在组', description: '', dependsOn: [],
    }), /找不到该任务组/);
    assert.throws(() => f.store.mutateTasks(f.project.id, {
      kind: 'create_task', groupId: foreignGroup.id, title: '跨项目组', description: '', dependsOn: [],
    }), /不属于当前项目/);
    assert.throws(() => f.store.mutateTasks(f.project.id, {
      kind: 'update_group', groupId: foreignGroup.id, title: '不能改其他项目组',
    }), /不属于当前项目/);
    assert.throws(() => f.store.mutateTasks(f.project.id, {
      kind: 'update_task', taskId: foreignTask.id, title: '不能改其他项目任务',
    }), /不属于当前项目/);
    assert.throws(() => f.store.mutateTasks(f.project.id, {
      kind: 'create_task', groupId: group.id, title: '跨项目依赖', description: '', dependsOn: [foreignTask.id],
    }), /其他项目/);
    assert.throws(() => f.store.mutateTasks(f.project.id, {
      kind: 'create_task', groupId: group.id, title: '跨组依赖', description: '', dependsOn: [siblingTask.id],
    }), /同一任务组/);
    assert.throws(() => f.store.mutateTasks(f.project.id, {
      kind: 'update_task', taskId: a.id, dependsOn: [a.id],
    }), /依赖自身/);
    assert.throws(() => f.store.mutateTasks(f.project.id, {
      kind: 'update_task', taskId: agentTaskId.parse(randomUUID()), title: '不存在',
    }), /找不到该任务/);

    const b = taskValue(f.store.mutateTasks(f.project.id, { kind: 'create_task', groupId: group.id, title: 'B', description: '', dependsOn: [a.id] }));
    const before = f.lead.inspect(f.project.id).taskGroups;
    assert.throws(() => f.store.mutateTasks(f.project.id, {
      kind: 'update_task', taskId: a.id, title: '不应部分写入', dependsOn: [b.id],
    }), /循环/);
    assert.deepEqual(f.lead.inspect(f.project.id).taskGroups, before);
    assert.equal(f.lead.inspect(f.project.id).taskGroups.find(item => item.id === group.id)?.tasks.find(task => task.id === a.id)?.title, 'A');

    const count = f.lead.inspect(f.project.id).taskGroups.find(item => item.id === group.id)?.tasks.length;
    assert.throws(() => f.store.mutateTasks(f.project.id, {
      kind: 'create_task', groupId: group.id, title: '重复依赖', description: '', dependsOn: [a.id, a.id],
    }), /重复引用/);
    assert.equal(f.lead.inspect(f.project.id).taskGroups.find(item => item.id === group.id)?.tasks.length, count);
    assert.equal(f.lead.inspect(other.id).taskGroups[0]?.tasks[0]?.title, '其他项目任务');
  } finally { await f.close(); }
});

test('切片 b：v3 原位升级到 v5 保留项目和对话，不触发旧库重建', async () => {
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
    const created = groupValue(store.mutateTasks(project, { kind: 'create_group', title: '升级后任务' }));
    assert.equal(created.title, '升级后任务');
    store.close();

    const check = new DatabaseSync(dbPath);
    assert.equal((check.prepare('PRAGMA user_version').get() as { user_version: number }).user_version, 5);
    assert.equal((check.prepare('SELECT count(*) AS n FROM projects').get() as { n: number }).n, 1);
    assert.equal((check.prepare('SELECT count(*) AS n FROM manager_messages').get() as { n: number }).n, 1);
    check.close();
  } finally { await rm(root, { recursive: true, force: true }); }
});
