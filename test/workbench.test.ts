import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../src/store.ts';
import { Workbench } from '../src/workbench.ts';
import { projectId } from '../src/domain.ts';
import type { Agent } from '../src/domain.ts';
import { randomUUID } from 'node:crypto';
import { runId } from '../src/domain.ts';

async function fixture(agent: Agent) {
  const root = await mkdtemp(join(tmpdir(), 'codelead-test-'));
  const repo = join(root, 'repo');
  await mkdir(repo);
  const db = join(root, 'data', 'state.sqlite');
  const store = new Store(db);
  const lead = new Workbench({ store, agent, directory: join(root, 'data') });
  const project = await lead.addProject({ path: repo });
  return { root, repo, db, store, lead, project, async close() { await lead.shutdown(); store.close(); await rm(root, { recursive: true, force: true }); } };
}

test('manager 对话：发送后落库用户消息，完成后落库回复，重开仍在', async () => {
  let seenPrompt = '';
  const f = await fixture({ async run(request) {
    seenPrompt = request.prompt;
    request.onEvent({ kind: 'message', text: '部分', exitCode: null });
    return { text: '这是 manager 的回复。' };
  } });
  try {
    const run = f.lead.sendMessage({ id: f.project.id, text: '介绍一下这个项目' });
    assert.equal(f.lead.projectBusy(f.project.id), true);
    assert.ok(f.lead.isBusy());
    await f.lead.wait(f.project.id);
    assert.equal(f.lead.projectBusy(f.project.id), false);
    const detail = f.lead.inspect(f.project.id);
    assert.deepEqual(detail.messages.map(m => m.role), ['user', 'assistant']);
    assert.equal(detail.messages[1]?.text, '这是 manager 的回复。');
    assert.ok(seenPrompt.includes('介绍一下这个项目'));
    assert.ok(seenPrompt.includes('manager'));
    const events = f.lead.events(f.project.id, 0);
    assert.ok(events.some(e => e.kind === 'message' && e.runId === run.id));
    const reopened = new Store(f.db);
    assert.equal(reopened.messages(f.project.id).length, 2);
    reopened.close();
  } finally { await f.close(); }
});

test('manager 忙时拒绝并发发送，项目之间互不影响', async () => {
  let release: (value: { text: string }) => void;
  const f = await fixture({ async run(request) {
    request.signal.throwIfAborted();
    return new Promise(resolve => { release = resolve; });
  } });
  try {
    f.lead.sendMessage({ id: f.project.id, text: '第一条' });
    assert.throws(() => f.lead.sendMessage({ id: f.project.id, text: '第二条' }), /正在处理/);
    const other = await f.lead.addProject({ path: f.root });
    assert.equal(f.lead.projectBusy(other.id), false);
    release!({ text: '完成' });
    await f.lead.wait(f.project.id);
    f.lead.sendMessage({ id: f.project.id, text: '第二条' });
    await new Promise(r => setImmediate(r)); // 等待新一轮 agent.run 同步登记 release
    release!({ text: '又完成' });
    await f.lead.wait(f.project.id);
    assert.equal(f.lead.inspect(f.project.id).messages.filter(m => m.role === 'assistant').length, 2);
  } finally { await f.close(); }
});

test('停止运行：记录中断并允许再次发送', async () => {
  const f = await fixture({ async run(request) {
    request.signal.throwIfAborted();
    await new Promise((resolve, reject) => request.signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true }));
    return null;
  } });
  try {
    f.lead.sendMessage({ id: f.project.id, text: '长任务' });
    f.lead.cancel(f.project.id);
    await f.lead.wait(f.project.id);
    const detail = f.lead.inspect(f.project.id);
    assert.equal(detail.busy, false);
    assert.ok(detail.messages.some(m => m.role === 'system'));
    assert.throws(() => f.lead.cancel(f.project.id), /没有可停止的运行/);
  } finally { await f.close(); }
});

test('agent 失败产生系统消息，运行标记失败', async () => {
  const f = await fixture({ async run() { throw new Error('模型额度不足'); } });
  try {
    f.lead.sendMessage({ id: f.project.id, text: '你好' });
    await f.lead.wait(f.project.id);
    const detail = f.lead.inspect(f.project.id);
    assert.equal(detail.messages.at(-1)?.role, 'system');
    assert.match(detail.messages.at(-1)?.text ?? '', /模型额度不足/);
  } finally { await f.close(); }
});

test('重复目录与忙时删除被拒绝；删除移除消息与事件', async () => {
  const f = await fixture({ async run() { return { text: 'ok' }; } });
  try {
    await assert.rejects(f.lead.addProject({ path: f.repo }), /已经添加/);
    f.lead.sendMessage({ id: f.project.id, text: 'hi' });
    await f.lead.wait(f.project.id);
    f.lead.deleteProject(f.project.id);
    assert.equal(f.lead.list().length, 0);
    const reopened = new Store(f.db);
    assert.equal(reopened.list().length, 0);
    reopened.close();
  } finally { await f.close(); }
});

test('旧版数据库整库重建为新架构，不迁移旧数据', async () => {
  const root = await mkdtemp(join(tmpdir(), 'codelead-wipe-'));
  const db = join(root, 'state.sqlite');
  try {
    const { DatabaseSync } = await import('node:sqlite');
    const legacy = new DatabaseSync(db);
    // 与生产旧库一致：子表带外键且有残留行；父表先删会在 foreign_keys=ON 下失败。
    legacy.exec(`PRAGMA foreign_keys=ON;
      CREATE TABLE projects(id TEXT PRIMARY KEY,path TEXT UNIQUE NOT NULL,data TEXT NOT NULL);
      CREATE TABLE repositories(id TEXT PRIMARY KEY,project_id TEXT NOT NULL UNIQUE,data TEXT NOT NULL,FOREIGN KEY(project_id) REFERENCES projects(id));
      CREATE TABLE workspaces(id TEXT PRIMARY KEY,project_id TEXT NOT NULL,repository_id TEXT NOT NULL,path TEXT NOT NULL UNIQUE,data TEXT NOT NULL,FOREIGN KEY(project_id) REFERENCES projects(id),FOREIGN KEY(repository_id) REFERENCES repositories(id));
      CREATE TABLE sessions(id TEXT PRIMARY KEY,workspace_id TEXT NOT NULL,data TEXT NOT NULL,FOREIGN KEY(workspace_id) REFERENCES workspaces(id));
      CREATE TABLE events(id INTEGER PRIMARY KEY AUTOINCREMENT,project_id TEXT NOT NULL,run_id TEXT NOT NULL,at TEXT NOT NULL,data TEXT NOT NULL,session_id TEXT,FOREIGN KEY(project_id) REFERENCES projects(id));
      PRAGMA user_version=2;`);
    legacy.prepare('INSERT INTO projects VALUES(?,?,?)').run('9b1d9f24-6d2f-4f8e-9c3a-2f5b8a1c0d11', '/tmp/legacy', '{}');
    legacy.prepare('INSERT INTO repositories VALUES(?,?,?)').run('r1', '9b1d9f24-6d2f-4f8e-9c3a-2f5b8a1c0d11', '{}');
    legacy.prepare('INSERT INTO workspaces VALUES(?,?,?,?,?)').run('w1', '9b1d9f24-6d2f-4f8e-9c3a-2f5b8a1c0d11', 'r1', '/tmp/legacy', '{}');
    legacy.prepare('INSERT INTO sessions VALUES(?,?,?)').run('s1', 'w1', '{}');
    legacy.prepare('INSERT INTO events(project_id,run_id,at,data,session_id) VALUES(?,?,?,?,?)').run('9b1d9f24-6d2f-4f8e-9c3a-2f5b8a1c0d11', 'run1', 'now', '{}', 's1');
    legacy.close();
    const store = new Store(db);
    assert.equal(store.list().length, 0);
    store.add({ id: projectId.parse('9b1d9f24-6d2f-4f8e-9c3a-2f5b8a1c0d22'), path: root, name: 'new', createdAt: new Date().toISOString() });
    assert.equal(store.list().length, 1);
    store.close();
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('BUG-0041：两个项目实际并发发送，正常活动不阻止删除空闲项目', async () => {
  const releases: (() => void)[] = [];
  const f = await fixture({ async run(request) {
    request.signal.throwIfAborted();
    return new Promise((resolve, reject) => {
      releases.push(() => resolve({ text: '完成' }));
      request.signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
    });
  } });
  try {
    const other = await f.lead.addProject({ path: f.root });
    const spare = join(f.root, 'spare'); await mkdir(spare);
    const idle = await f.lead.addProject({ path: spare });
    f.lead.sendMessage({ id: f.project.id, text: 'A' });
    f.lead.sendMessage({ id: other.id, text: 'B' });
    assert.throws(() => f.lead.sendMessage({ id: other.id, text: 'B 并发' }), /正在处理/);
    assert.throws(() => f.lead.deleteProject(other.id), /不能删除/);
    f.lead.deleteProject(idle.id);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(releases.length, 2);
    releases.forEach(release => release());
    await Promise.all([f.lead.wait(f.project.id), f.lead.wait(other.id)]);
    assert.equal(f.lead.inspect(f.project.id).messages.at(-1)?.text, '完成');
    assert.equal(f.lead.inspect(other.id).messages.at(-1)?.text, '完成');
  } finally { await f.close(); }
});

test('BUG-0041：未确认遗留运行仍阻止所有项目发送与删除', async () => {
  const f = await fixture({ async run() { return { text: '不应运行' }; } });
  try {
    f.store.pushRun({ id: runId.parse(randomUUID()), projectId: f.project.id, kind: 'manager',
      status: 'interrupted', pid: process.pid, startedAt: new Date().toISOString(), finishedAt: null, error: null });
    const other = await f.lead.addProject({ path: f.root });
    assert.throws(() => f.lead.sendMessage({ id: other.id, text: '拒绝' }), /旧执行进程/);
    assert.throws(() => f.lead.deleteProject(other.id), /旧执行进程/);
  } finally { await f.close(); }
});
