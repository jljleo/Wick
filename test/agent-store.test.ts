import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { Store } from '../src/store.ts';
import { projectId } from '../src/domain.ts';
import { newAgent } from '../src/agent-contract.ts';

test('平级 Agent 保存独立消息/请求，跨项目拒绝，重开保留身份和历史', async () => {
  const root = await mkdtemp(join(tmpdir(), 'goallead-agents-store-'));
  const db = join(root, 'state.sqlite'); let store = new Store(db);
  const project = { id: projectId.parse(randomUUID()), path: root, name: '项目', createdAt: new Date().toISOString() };
  store.add(project);
  const a = newAgent({ projectId: project.id, title: '研究', model: { provider: 'faux', model: 'faux-1', thinkingLevel: 'medium' } });
  const b = newAgent({ projectId: project.id, title: '审查', model: a.model });
  try {
    store.agents.create(a); store.agents.create(b);
    const run = store.agents.startTurn(project.id, a.id, '第一条', null);
    assert.throws(() => store.agents.startTurn(project.id, a.id, '重复', null), /正在处理/);
    store.agents.finishTurn(project.id, a.id, run.id, 'succeeded', '回复', null);
    assert.equal(store.agents.messages(project.id, a.id).length, 2);
    assert.equal(store.agents.messages(project.id, b.id).length, 0);
    assert.throws(() => store.agents.get(projectId.parse(randomUUID()), a.id), /找不到/);
    assert.throws(() => store.agents.save({ ...a, projectId: projectId.parse(randomUUID()) }), /归属/);
    store.close(); store = new Store(db);
    assert.equal(store.agents.list(project.id).length, 2);
    assert.equal(store.agents.messages(project.id, a.id)[1]?.text, '回复');
    assert.equal(store.agents.runs(project.id, a.id)[0]?.status, 'succeeded');
    assert.equal(store.agents.latestRun(project.id, a.id)?.result, '回复');
    assert.equal(store.agents.latestRun(project.id, b.id), null);
    assert.equal(store.agents.get(project.id, a.id).status, 'exited');
  } finally { store.close(); await rm(root, { recursive: true, force: true }); }
});

test('v4 原位升级保留项目、旧消息和任务，旧规划不自动变成 Agent', async () => {
  const root = await mkdtemp(join(tmpdir(), 'goallead-agents-upgrade-'));
  const file = join(root, 'state.sqlite');
  try {
    const initial = new Store(file);
    const p = initial.add({ id: projectId.parse(randomUUID()), path: root, name: '旧项目', createdAt: 'now' });
    initial.addMessage(p.id, { id: randomUUID(), role: 'user', text: '保留历史', at: 'now' }); initial.close();
    const db = new DatabaseSync(file);
    db.prepare('INSERT INTO task_groups VALUES(?,?,?,?,?)').run(randomUUID(), p.id, '旧任务组', 'now', 'now');
    db.exec('DROP TABLE agent_events; DROP TABLE agent_turns; DROP TABLE agent_messages; DROP TABLE agents; PRAGMA user_version=4;'); db.close();
    const upgraded = new Store(file);
    try {
      assert.equal(upgraded.get(p.id).name, '旧项目');
      assert.equal(upgraded.messages(p.id)[0]?.text, '保留历史');
      assert.equal(upgraded.taskGroups(p.id)[0]?.title, '旧任务组');
      assert.deepEqual(upgraded.agents.list(p.id), []);
      const check = new DatabaseSync(file); assert.equal(check.prepare('PRAGMA user_version').get()?.user_version, 6); check.close();
    } finally { upgraded.close(); }
  } finally { await rm(root, { recursive: true, force: true }); }
});
