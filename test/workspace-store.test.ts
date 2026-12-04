import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { BROWSER_AGENT_SKILL_IDS, BROWSER_AGENT_TOOL_IDS } from '../src/storage/workspace-contract.ts';
import { Store } from '../src/storage/store.ts';

const model = { provider: 'fixture', model: 'browser', thinkingLevel: 'medium' as const };

async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), 'codelead-workspace-store-'));
  const path = join(directory, 'tasks.sqlite');
  const store = new Store(path);
  return {
    store,
    path,
    async close() {
      store.close();
      await rm(directory, { recursive: true, force: true });
    },
  };
}

test('任务与固定 Browser Agent 会话原子创建，身份和工具权限不可串用', async () => {
  const f = await fixture();
  try {
    const a = f.store.workspace.createTask({ title: '查询价格', model });
    const b = f.store.workspace.createTask({ title: '整理竞品', model });
    assert.notEqual(a.task.id, a.session.id);
    assert.equal(a.task.primarySessionId, a.session.id);
    assert.notEqual(a.session.id, b.session.id);

    const participant = f.store.workspace.participant(a.task.id, a.session.id);
    assert.equal(participant.agent.name, 'Browser Agent');
    assert.deepEqual(participant.agent.toolIds, BROWSER_AGENT_TOOL_IDS);
    assert.deepEqual(participant.agent.skillIds, BROWSER_AGENT_SKILL_IDS);
    assert.equal(f.store.workspace.forSession(a.session.id)?.taskId, a.task.id);
    assert.throws(() => f.store.workspace.participant(b.task.id, a.session.id), /参与会话|找不到/);
    assert.equal(f.store.workspace.forSession(randomUUID()), null);
  } finally {
    await f.close();
  }
});

test('任务标题在持久化边界接受 160 字并拒绝 161 字', async () => {
  const f = await fixture();
  try {
    const created = f.store.workspace.createTask({ title: '任'.repeat(160), model });
    assert.equal(created.task.title.length, 160);
    assert.throws(() => f.store.workspace.createTask({ title: '任'.repeat(161), model }));
    assert.equal(f.store.workspace.tasks().length, 1);
  } finally {
    await f.close();
  }
});

test('新任务与首会话写入失败时整体回滚', async () => {
  const f = await fixture();
  const db = new DatabaseSync(f.path);
  try {
    db.exec(`CREATE TRIGGER reject_task BEFORE INSERT ON workspace_tasks
      BEGIN SELECT RAISE(ABORT, 'reject task'); END;`);
    assert.throws(() => f.store.workspace.createTask({ title: '不应留下半成品', model }), /reject task/);
    assert.deepEqual(f.store.agents.all(), []);
    assert.deepEqual(f.store.workspace.tasks(), []);
  } finally {
    db.close();
    await f.close();
  }
});

test('任务重命名、暂停和归档字段可持久化', async () => {
  const f = await fixture();
  try {
    const created = f.store.workspace.createTask({ title: '旧标题', model });
    const reviewedRunId = randomUUID();
    f.store.workspace.updateTask(created.task.id, {
      title: '新标题',
      paused: true,
      archivedAt: '2026-11-11T08:00:00.000Z',
      browserOutcomeReviewedRunId: reviewedRunId,
    });
    const task = f.store.workspace.task(created.task.id);
    assert.equal(task.title, '新标题');
    assert.equal(task.paused, true);
    assert.equal(task.archivedAt, '2026-11-11T08:00:00.000Z');
    assert.equal(task.browserOutcomeReviewedRunId, reviewedRunId);
  } finally {
    await f.close();
  }
});

test('删除任务清理会话及历史，忙碌会话必须先结束执行', async () => {
  const f = await fixture();
  try {
    const created = f.store.workspace.createTask({ title: '可清理任务', model });
    const run = f.store.agents.startTurn(created.session.id, '执行中', null);
    f.store.agents.event(created.session.id, run.id, { kind: 'status', text: '进行中', exitCode: null });
    assert.throws(() => f.store.workspace.deleteTask(created.task.id), /未结束/);
    f.store.agents.finishTurn(created.session.id, run.id, 'cancelled', null, '用户停止');
    f.store.workspace.deleteTask(created.task.id);
    assert.deepEqual(f.store.workspace.tasks(), []);
    assert.deepEqual(f.store.agents.all(), []);
  } finally {
    await f.close();
  }
});

test('用量按 entry 去重、校验执行归属，删除任务后保留快照', async () => {
  const f = await fixture();
  try {
    const task = f.store.workspace.createTask({ title: '可追溯任务', model });
    const run = f.store.agents.startTurn(task.session.id, '执行', null);
    const entry = {
      entryId: 'entry-1',
      timestamp: '2026-11-02T00:00:00.000Z',
      provider: 'fixture',
      model: 'browser',
      input: 10,
      output: 5,
      cacheRead: 3,
      cacheWrite: 2,
      totalTokens: 20,
    };
    f.store.workspace.recordUsage(task.session.id, run.id, { ...entry, timestamp: '2026-11-02T00:00:00Z' });
    f.store.workspace.recordUsage(task.session.id, run.id, entry);
    assert.equal(f.store.workspace.usage().entries, 1);
    assert.equal(f.store.workspace.usage().totals.totalTokens, 20);
    assert.throws(() => f.store.workspace.recordUsage(task.session.id, randomUUID(), entry), /执行归属/);
    f.store.agents.finishTurn(task.session.id, run.id, 'cancelled', null, '用户停止');
    f.store.workspace.deleteTask(task.task.id);
    const usage = f.store.workspace.usage();
    assert.equal(usage.entries, 1);
    assert.equal(usage.totals.totalTokens, 20);
    assert.equal(usage.byTask[0]?.available, false);
    assert.equal(usage.byTask[0]?.title, '可追溯任务');
  } finally {
    await f.close();
  }
});

test('单任务用量直接 SQL 聚合，无记录返回 null 且不经过全量统计', async () => {
  const f = await fixture();
  try {
    const task = f.store.workspace.createTask({ title: '单任务用量', model });
    assert.equal(f.store.workspace.taskUsage(task.task.id), null);
    const entry = (entryId: string, input: number, output: number) => ({
      entryId, timestamp: '2026-11-02T00:00:00.000Z', provider: 'fixture', model: 'browser',
      input, output, cacheRead: 1, cacheWrite: 2, totalTokens: input + output,
    });
    f.store.workspace.recordUsage(task.session.id, null, entry('usage-1', 3, 4));
    f.store.workspace.recordUsage(task.session.id, null, entry('usage-2', 5, 6));
    const other = f.store.workspace.createTask({ title: '其他任务', model });
    f.store.workspace.recordUsage(other.session.id, null, entry('usage-3', 7, 8));
    const aggregated = f.store.workspace.taskUsage(task.task.id);
    assert.deepEqual(aggregated, f.store.workspace.usage({ taskId: task.task.id }).totals);
    assert.deepEqual(aggregated, { input: 8, output: 10, cacheRead: 2, cacheWrite: 4, totalTokens: 18 });
    const { workspace } = f.store;
    const original = workspace.usage;
    workspace.usage = () => { throw new Error('taskUsage 不得调用全量用量统计'); };
    try { assert.deepEqual(workspace.taskUsage(task.task.id), aggregated); }
    finally { workspace.usage = original; }
  } finally {
    await f.close();
  }
});

test('本地日期筛选与聚合使用同一 IANA 时区，原始时间仍按 UTC 保存', async () => {
  const f = await fixture();
  try {
    const task = f.store.workspace.createTask({ title: '日期任务', model });
    f.store.workspace.recordUsage(task.session.id, null, {
      entryId: 'local-day',
      timestamp: '2026-11-02T00:30:00.000Z',
      provider: 'fixture',
      model: 'browser',
      input: 3,
      output: 2,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 5,
    });
    const local = f.store.workspace.usage({
      from: '2026-11-01T07:00:00.000Z',
      to: '2026-11-02T08:00:00.000Z',
      timeZone: 'America/Los_Angeles',
    });
    assert.equal(local.entries, 1);
    assert.deepEqual(local.byDay.map(day => day.date), ['2026-11-01']);
    assert.deepEqual(f.store.workspace.usage().byDay.map(day => day.date), ['2026-11-02']);
    assert.throws(() => f.store.workspace.usage({ timeZone: 'not-a-time-zone' }), /时区|Invalid/);
  } finally {
    await f.close();
  }
});

test('旧版 SQLite task_participants 快照向下兼容并规范化为固定原子工具集', async () => {
  const f = await fixture();
  try {
    const created = f.store.workspace.createTask({ title: '旧版任务', model });
    const db = new DatabaseSync(f.path);
    try {
      const legacy = JSON.stringify({
        taskId: created.task.id,
        sessionId: created.session.id,
        agent: {
          name: 'Browser Agent',
          instructions: '旧版说明',
          model,
          toolIds: ['legacy_tool', 'submit_plan', 'request_user_input', 'load_skill'],
          skillIds: BROWSER_AGENT_SKILL_IDS,
        },
      });
      db.prepare('UPDATE task_participants SET data=? WHERE task_id=? AND session_id=?')
        .run(legacy, created.task.id, created.session.id);
    } finally {
      db.close();
    }
    const [participant] = f.store.workspace.participants(created.task.id);
    assert.deepEqual(participant?.agent.toolIds, [...BROWSER_AGENT_TOOL_IDS]);
  } finally {
    await f.close();
  }
});
