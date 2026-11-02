import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { writeFile, readFile, mkdir } from 'node:fs/promises';
import { Store } from '../src/store.ts';
import { projectId } from '../src/domain.ts';
import { newAgent } from '../src/agent-contract.ts';
import { BUILTIN_AGENTS } from '../src/workspace-contract.ts';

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

test('v5 原位升级 v6 保留旧会话身份、配置、消息、turn、event 及文件路径，重复打开幂等', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'workspace-v5-'));
  const path = join(directory, 'state.sqlite');
  try {
    let store = new Store(path);
    const project = store.add({ id: projectId.parse(randomUUID()), path: directory, name: '旧项目', createdAt: 'original-project-time' });
    const sessionDirectory = join(directory, 'agents', randomUUID());
    const sessionFile = join(sessionDirectory, 'session.jsonl'), browserFile = join(sessionDirectory, 'browser', 'marker');
    await mkdir(join(sessionDirectory, 'browser'), { recursive: true });
    await writeFile(sessionFile, '{"type":"session","id":"keep-session-header"}\n');
    await writeFile(browserFile, 'keep-browser');
    const agent = { ...newAgent({ projectId: project.id, title: '旧任务', instructions: '旧职责', model: { provider: 'faux', model: 'old-model', thinkingLevel: 'high' } }),
      sessionFile, createdAt: 'original-created-time', updatedAt: 'original-updated-time' };
    store.agents.create(agent);
    const turn = store.agents.startTurn(project.id, agent.id, '旧消息', null);
    store.agents.finishTurn(project.id, agent.id, turn.id, 'succeeded', '旧结果', null);
    store.agents.event(project.id, agent.id, turn.id, { kind: 'status', text: '旧事件', exitCode: null });
    const running = store.agents.startTurn(project.id, agent.id, '等待人工的旧执行', null);
    const requestId = randomUUID();
    store.agents.event(project.id, agent.id, running.id, { kind: 'status', text: '需要用户选择', exitCode: null,
      interaction: { requestId, phase: 'requested', request: { requestId, kind: 'choice', prompt: '是否继续？', options: [{ id: 'yes', label: '继续' }] }, answer: null, reason: null } });
    store.agents.save({ ...store.agents.get(project.id, agent.id), pid: process.pid });
    const record = store.agents.get(project.id, agent.id), messages = store.agents.messages(project.id, agent.id),
      turns = store.agents.runs(project.id, agent.id), events = store.agents.events(project.id);
    store.addMessage(project.id, { id: randomUUID(), role: 'user', text: '旧manager历史', at: 'original-time' });
    store.close();
    const legacyDb = new DatabaseSync(path);
    legacyDb.exec('DROP TABLE task_participants; DROP TABLE workspace_tasks; DROP TABLE agent_definitions; DROP TABLE usage_records; PRAGMA user_version=5;');
    legacyDb.close();
    for (let reopen = 0; reopen < 2; reopen++) {
      store = new Store(path);
      try {
        const task = store.workspace.task(agent.id), participant = store.workspace.participant(agent.id, agent.id);
        assert.equal(task.primarySessionId, agent.id);
        assert.equal(task.title, agent.title);
        assert.equal(task.createdAt, record.createdAt);
        assert.equal(task.updatedAt, record.updatedAt);
        assert.equal(participant.definitionId, BUILTIN_AGENTS.general);
        assert.equal(participant.definition.instructions, agent.instructions);
        assert.deepEqual(participant.definition.model, agent.model);
        assert.deepEqual(store.agents.get(project.id, agent.id), record);
        assert.deepEqual(store.agents.messages(project.id, agent.id), messages);
        assert.deepEqual(store.agents.runs(project.id, agent.id), turns);
        assert.deepEqual(store.agents.events(project.id), events);
        assert.equal(store.agents.pending(project.id)[0]?.interaction?.requestId, requestId);
        assert.equal(store.agents.latestRun(project.id, agent.id)?.status, 'running');
        assert.equal(store.messages(project.id)[0]?.text, '旧manager历史');
        assert.equal(store.workspace.tasks().length, 1);
        assert.equal(store.workspace.definitions().length, 4);
      } finally { store.close(); }
    }
    assert.equal(await readFile(sessionFile, 'utf8'), '{"type":"session","id":"keep-session-header"}\n');
    assert.equal(await readFile(browserFile, 'utf8'), 'keep-browser');
    const db = new DatabaseSync(path);
    assert.equal(db.prepare('PRAGMA user_version').get()?.user_version, 6); db.close();
  } finally { await rm(directory, { recursive: true, force: true }); }
});

for (const version of [3, 4]) {
  test(`v${version} 原位升级保留旧项目和规划，不凭旧taskGroup猜测新任务`, async () => {
    const directory = await mkdtemp(join(tmpdir(), 'workspace-old-'));
    const path = join(directory, 'state.sqlite');
    try {
      let store = new Store(path);
      const project = store.add({ id: projectId.parse(randomUUID()), path: directory, name: '历史', createdAt: 'original' });
      store.addMessage(project.id, { id: randomUUID(), role: 'user', text: '历史消息', at: 'original' }); store.close();
      const db = new DatabaseSync(path);
      db.prepare('INSERT INTO task_groups VALUES(?,?,?,?,?)').run(randomUUID(), project.id, '保留旧规划', 'original', 'original');
      db.exec(`DROP TABLE task_participants; DROP TABLE workspace_tasks; DROP TABLE agent_definitions; DROP TABLE usage_records;
        DROP TABLE agent_events; DROP TABLE agent_turns; DROP TABLE agent_messages; DROP TABLE agents; PRAGMA user_version=${version};`);
      db.close();
      store = new Store(path);
      try {
        assert.equal(store.get(project.id).name, '历史');
        assert.equal(store.messages(project.id)[0]?.text, '历史消息');
        assert.equal(store.taskGroups(project.id)[0]?.title, '保留旧规划');
        assert.deepEqual(store.workspace.tasks(), []);
      } finally { store.close(); }
    } finally { await rm(directory, { recursive: true, force: true }); }
  });
}

test('v5 映射损坏会话失败时整个升级回滚，未知更新版本拒绝打开且保留原库', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'workspace-failed-upgrade-'));
  const path = join(directory, 'state.sqlite');
  try {
    const store = new Store(path);
    const project = store.add({ id: projectId.parse(randomUUID()), path: directory, name: '保留', createdAt: 'original' }); store.close();
    let db = new DatabaseSync(path);
    db.exec('DROP TABLE task_participants; DROP TABLE workspace_tasks; DROP TABLE agent_definitions; DROP TABLE usage_records; PRAGMA user_version=5;');
    db.prepare('INSERT INTO agents VALUES(?,?,?)').run(randomUUID(), project.id, '{broken'); db.close();
    assert.throws(() => new Store(path));
    db = new DatabaseSync(path);
    assert.equal(db.prepare('PRAGMA user_version').get()?.user_version, 5);
    assert.equal(db.prepare("SELECT count(*) AS count FROM sqlite_master WHERE name IN ('workspace_tasks','agent_definitions','task_participants')").get()?.count, 0);
    assert.equal(db.prepare('SELECT data FROM agents').get()?.data, '{broken');
    db.exec('PRAGMA user_version=7'); db.close();
    assert.throws(() => new Store(path), /更新版本/);
    db = new DatabaseSync(path);
    assert.equal(db.prepare('PRAGMA user_version').get()?.user_version, 7);
    assert.equal(db.prepare('SELECT name FROM projects').get()?.name, '保留'); db.close();
  } finally { await rm(directory, { recursive: true, force: true }); }
});
