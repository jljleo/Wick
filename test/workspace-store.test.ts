import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { BROWSER_AGENT_INSTRUCTIONS, BROWSER_AGENT_SKILL_IDS, BROWSER_AGENT_TOOL_IDS, TASK_AGENT_INSTRUCTIONS, TASK_AGENT_TOOL_IDS, TASK_SKILL_IDS, WALLA_AGENT_NAME } from '../src/storage/workspace-contract.ts';
import { Store } from '../src/storage/store.ts';
import { taskSummary } from '../src/storage/workspace-view.ts';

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
    assert.equal(participant.agent.name, WALLA_AGENT_NAME);
    assert.deepEqual(participant.agent.toolIds, TASK_AGENT_TOOL_IDS);
    assert.deepEqual(participant.agent.skillIds, BROWSER_AGENT_SKILL_IDS);
    assert.equal(f.store.workspace.forSession(a.session.id)?.taskId, a.task.id);
    assert.throws(() => f.store.workspace.participant(b.task.id, a.session.id), /参与会话|找不到/);
    assert.equal(f.store.workspace.forSession(randomUUID()), null);
  } finally {
    await f.close();
  }
});

test('D6：历史行含额外字段或超长 text 时读取不得失败', async () => {
  const f = await fixture();
  try {
    const { session } = f.store.workspace.createTask({ title: '历史兼容', model });
    const raw = new DatabaseSync(f.path);
    try {
      raw.prepare('INSERT INTO agent_messages(id,agent_id,data) VALUES(?,?,?)').run(
        randomUUID(), session.id,
        JSON.stringify({ id: randomUUID(), role: 'user', text: '旧消息', at: '2024-01-01T00:00:00.000Z', legacyField: true }),
      );
      raw.prepare('INSERT INTO agent_events(agent_id,run_id,at,data) VALUES(?,?,?,?)').run(
        session.id, null, '2024-01-01T00:00:00.000Z',
        JSON.stringify({ kind: 'message', text: 'x'.repeat(20000), exitCode: null, legacyField: true }),
      );
    } finally {
      raw.close();
    }
    const messages = f.store.agents.messages(session.id);
    assert.equal(messages.length, 1, '含额外字段的历史消息必须仍可读取');
    assert.equal(messages[0]?.text, '旧消息');
    const events = f.store.agents.events([session.id]);
    assert.equal(events.length, 1, '含额外字段与超长 text 的历史事件必须仍可读取');
    assert.equal(events[0]?.text.length, 16000, '超长历史事件文本读取时截断到上限');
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

test('动态 Skill 与 mcp__server__tool 工具快照原样落库并投影，不再裁回 4 技能/24 工具', async () => {
  const f = await fixture();
  try {
    const created = f.store.workspace.createTask({ title: '动态能力任务', model });
    const dynamicTools = Array.from({ length: 30 }, (_, index) => `mcp__local__tool-${index}`);
    const dynamicSkills = ['browser-use', 'team-review', 'customer-brief'];
    const db = new DatabaseSync(f.path);
    try {
      const snapshot = JSON.stringify({
        taskId: created.task.id,
        sessionId: created.session.id,
        agent: {
          name: WALLA_AGENT_NAME,
          instructions: TASK_AGENT_INSTRUCTIONS,
          model,
          toolIds: dynamicTools,
          skillIds: dynamicSkills,
        },
      });
      db.prepare('UPDATE task_participants SET data=? WHERE task_id=? AND session_id=?')
        .run(snapshot, created.task.id, created.session.id);
    } finally {
      db.close();
    }
    const [participant] = f.store.workspace.participants(created.task.id);
    assert.deepEqual(participant?.agent.toolIds, dynamicTools);
    assert.deepEqual(participant?.agent.skillIds, dynamicSkills);
    const summary = taskSummary(f.store, created.task.id, () => false);
    assert.deepEqual(summary.participants[0]?.toolIds, dynamicTools);
    assert.deepEqual(summary.participants[0]?.skillIds, dynamicSkills);
  } finally {
    await f.close();
  }
});

test('S03-3：失败、取消与恢复中断任务的 taskSummary.action 展示真实状态而非「尚未执行」', async () => {
  const f = await fixture();
  const review = () => false;
  try {
    const failedTask = f.store.workspace.createTask({ title: '失败任务', model });
    const failedRun = f.store.agents.startTurn(failedTask.session.id, '触发失败', null);
    f.store.agents.finishTurn(failedTask.session.id, failedRun.id, 'failed', null, '模型连接超时');
    const failedSummary = taskSummary(f.store, failedTask.task.id, review);
    assert.equal(failedSummary.status, 'failed');
    assert.notEqual(failedSummary.action, '尚未执行');
    assert.match(failedSummary.action, /模型连接超时|请求未完成/);

    const cancelledTask = f.store.workspace.createTask({ title: '取消任务', model });
    const cancelledRun = f.store.agents.startTurn(cancelledTask.session.id, '触发取消', null);
    f.store.agents.finishTurn(cancelledTask.session.id, cancelledRun.id, 'cancelled', null, '任务已停止。');
    const cancelledSummary = taskSummary(f.store, cancelledTask.task.id, review);
    assert.equal(cancelledSummary.status, 'cancelled');
    assert.notEqual(cancelledSummary.action, '尚未执行');
    assert.match(cancelledSummary.action, /任务已停止|本次请求已停止/);

    const interruptedTask = f.store.workspace.createTask({ title: '崩溃恢复任务', model });
    f.store.agents.save({
      ...f.store.agents.get(interruptedTask.session.id),
      status: 'interrupted',
      action: '已中断，可重新启动',
      exitReason: 'crash',
    });
    const interruptedSummary = taskSummary(f.store, interruptedTask.task.id, review);
    assert.equal(interruptedSummary.status, 'interrupted');
    assert.equal(interruptedSummary.action, '已中断，可重新启动');
  } finally {
    await f.close();
  }
});

test('S05-2：Home 以持久化标记隔离于工作区任务，重启后恢复且不计入普通任务', async () => {
  const root = await mkdtemp(join(tmpdir(), 'codelead-home-store-'));
  const path = join(root, 'tasks.sqlite');
  const first = new Store(path);
  let homeId = '';
  try {
    const home = first.workspace.createTask({ title: 'WALLA · 专属对话', model, home: true });
    assert.equal(home.task.home, true);
    assert.equal(first.workspace.home()?.id, home.task.id);
    assert.deepEqual(first.workspace.workTasks(), []);
    assert.throws(() => first.workspace.createTask({ title: '第二个 Home', model, home: true }), /专属对话/);
    assert.equal(first.workspace.participants(home.task.id)[0]?.agent.name, 'WALLA');
    assert.deepEqual(first.workspace.participants(home.task.id)[0]?.agent.toolIds,
      ['web_fetch', 'manage_memory', 'dispatch_tasks', 'continue_task', 'list_tasks', 'submit_plan', 'request_user_input']);
    homeId = home.task.id;
  } finally {
    first.close();
  }
  const second = new Store(path);
  try {
    assert.equal(second.workspace.home()?.id, homeId);
    assert.equal(second.workspace.workTasks().length, 0);
  } finally {
    second.close();
    await rm(root, { recursive: true, force: true });
  }
});

test('新建后台任务写入通用 TASK_AGENT_INSTRUCTIONS 与 TASK_SKILL_IDS，而非旧浏览器人设', async () => {
  const f = await fixture();
  try {
    const created = f.store.workspace.createTask({ title: '通用任务', model });
    const participant = f.store.workspace.participants(created.task.id)[0]!;
    assert.equal(created.session.instructions, TASK_AGENT_INSTRUCTIONS);
    assert.equal(participant.agent.name, WALLA_AGENT_NAME);
    assert.equal(participant.agent.instructions, TASK_AGENT_INSTRUCTIONS);
    assert.notEqual(participant.agent.instructions, BROWSER_AGENT_INSTRUCTIONS);
    assert.deepEqual(participant.agent.skillIds, [...TASK_SKILL_IDS]);
  } finally {
    await f.close();
  }
});
