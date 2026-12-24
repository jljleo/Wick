import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { BROWSER_AGENT_INSTRUCTIONS, BROWSER_AGENT_SKILL_IDS, BROWSER_AGENT_TOOL_IDS, HOME_AGENT_TOOL_IDS, TASK_AGENT_INSTRUCTIONS, TASK_AGENT_TOOL_IDS, TASK_SKILL_IDS, WALLA_AGENT_NAME, WICK_AGENT_NAME, type UsageOwnerSnapshot } from '../src/storage/workspace-contract.ts';
import { Store } from '../src/storage/store.ts';
import { UserError } from '../src/storage/domain.ts';
import { homeDetail, readTaskOutcome, taskDetail, taskSummaries, taskSummary } from '../src/storage/workspace-view.ts';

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
    assert.equal(participant.agent.name, WICK_AGENT_NAME);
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
    const home = first.workspace.createTask({ title: 'Wick · 专属对话', model, home: true });
    assert.equal(home.task.home, true);
    assert.equal(first.workspace.home()?.id, home.task.id);
    assert.deepEqual(first.workspace.workTasks(), []);
    assert.throws(() => first.workspace.createTask({ title: '第二个 Home', model, home: true }), /专属对话/);
    assert.equal(first.workspace.participants(home.task.id)[0]?.agent.name, WICK_AGENT_NAME);
    assert.deepEqual(first.workspace.participants(home.task.id)[0]?.agent.toolIds, [...HOME_AGENT_TOOL_IDS]);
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
    assert.equal(participant.agent.name, WICK_AGENT_NAME);
    assert.equal(participant.agent.instructions, TASK_AGENT_INSTRUCTIONS);
    assert.notEqual(participant.agent.instructions, BROWSER_AGENT_INSTRUCTIONS);
    assert.deepEqual(participant.agent.skillIds, [...TASK_SKILL_IDS]);
  } finally {
    await f.close();
  }
});

test('recordUsage 支持显式 UsageOwnerSnapshot 脱耦写入，runId 归属不符仍返 409', async () => {
  const f = await fixture();
  try {
    const baseEntry = (entryId: string) => ({
      entryId, timestamp: '2026-12-15T00:00:00.000Z', provider: 'fixture', model: 'browser',
      input: 4, output: 6, cacheRead: 0, cacheWrite: 0, totalTokens: 10,
    });
    const detachedOwner: UsageOwnerSnapshot = {
      taskId: 'synthetic:batch-worker',
      taskTitle: '独立归属快照',
      agentName: 'BatchWorker',
    };
    // Explicit owner must not require a workspace_tasks or task_participants lookup.
    f.store.workspace.recordUsage('synthetic:session-1', null, baseEntry('u-detached'), detachedOwner);
    const afterDetached = f.store.workspace.usage();
    const detachedTask = afterDetached.byTask.find(item => item.taskId === detachedOwner.taskId);
    assert.deepEqual(detachedTask, {
      taskId: detachedOwner.taskId,
      title: detachedOwner.taskTitle,
      available: false,
      totals: { input: 4, output: 6, cacheRead: 0, cacheWrite: 0, totalTokens: 10 },
    });

    const created = f.store.workspace.createTask({ title: '真任务', model });
    const run = f.store.agents.startTurn(created.session.id, '执行', null);
    const taskOwner: UsageOwnerSnapshot = {
      taskId: created.task.id,
      taskTitle: '快照任务名',
      agentName: WALLA_AGENT_NAME,
    };
    f.store.workspace.recordUsage(created.session.id, run.id, baseEntry('u-valid-run'), taskOwner);
    assert.throws(
      () => f.store.workspace.recordUsage(created.session.id, randomUUID(), baseEntry('u-bad-run'), taskOwner),
      (error: unknown) => error instanceof UserError && error.status === 409,
    );
  } finally {
    await f.close();
  }
});

test('活跃任务重命名后 usage().byTask 展示最新标题，已删除与合成归属保留快照标题', async () => {
  const f = await fixture();
  try {
    const entry = (entryId: string, tokens: number) => ({
      entryId, timestamp: '2026-12-15T01:00:00.000Z', provider: 'fixture', model: 'browser',
      input: tokens, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: tokens,
    });
    const active = f.store.workspace.createTask({ title: '旧活跃标题', model });
    f.store.workspace.recordUsage(active.session.id, null, entry('e-active-1', 12));
    f.store.workspace.updateTask(active.task.id, { title: '新活跃标题' });
    f.store.workspace.recordUsage(active.session.id, null, entry('e-active-2', 8));

    const deleted = f.store.workspace.createTask({ title: '历史快照标题', model });
    f.store.workspace.recordUsage(deleted.session.id, null, entry('e-deleted-1', 15));
    f.store.workspace.deleteTask(deleted.task.id);

    // Older installations still have background usage, even though no new rows are billed.
    const db = new DatabaseSync(f.path);
    try {
      const insert = db.prepare('INSERT INTO usage_records VALUES(?,?,?,?,?,?,?,?,?,?)');
      for (const [id, label, agent, value] of [
        ['cognition:dreamer', 'Wick 认知整理', 'Dreamer', entry('e-dreamer', 5)],
        ['proactivity:gate', 'Wick 主动提醒', 'Proactivity', entry('e-proactivity', 7)],
      ] as const) {
        insert.run(id, value.entryId, id, label, agent, null, value.timestamp, value.provider, value.model, JSON.stringify(value));
      }
    } finally { db.close(); }

    const usage = f.store.workspace.usage();
    const activeRow = usage.byTask.find(item => item.taskId === active.task.id);
    assert.equal(activeRow?.available, true);
    assert.equal(activeRow?.title, '新活跃标题');
    assert.equal(activeRow?.totals.totalTokens, 20);

    const deletedRow = usage.byTask.find(item => item.taskId === deleted.task.id);
    assert.equal(deletedRow?.available, false);
    assert.equal(deletedRow?.title, '历史快照标题');

    const dreamerRow = usage.byTask.find(item => item.taskId === 'cognition:dreamer');
    assert.equal(dreamerRow?.available, false);
    assert.equal(dreamerRow?.title, 'Wick 认知整理');

    const proactiveRow = usage.byTask.find(item => item.taskId === 'proactivity:gate');
    assert.equal(proactiveRow?.available, false);
    assert.equal(proactiveRow?.title, 'Wick 主动提醒');
  } finally {
    await f.close();
  }
});

test('D2 Compat：新写入使用 Wick 名称与合成用量标签，历史 Browser Agent / WALLA / GoalLead 快照无损可读', async () => {
  const f = await fixture();
  try {
    const created = f.store.workspace.createTask({ title: '新任务', model });
    assert.equal(f.store.workspace.participants(created.task.id)[0]?.agent.name, 'Wick');

    // 验证历史快照（Browser Agent / WALLA / GoalLead）均可通过宽读契约无损读取
    const rawDb = new DatabaseSync(f.path);
    try {
      for (const legacyName of ['Browser Agent', 'WALLA', 'GoalLead'] as const) {
        const legacyTask = f.store.workspace.createTask({ title: `历史-${legacyName}`, model });
        const rawParticipant = rawDb.prepare('SELECT data FROM task_participants WHERE task_id = ?')
          .get(legacyTask.task.id) as { data: string };
        const parsed = JSON.parse(rawParticipant.data) as { agent: { name: string } };
        parsed.agent.name = legacyName;
        rawDb.prepare('UPDATE task_participants SET data = ? WHERE task_id = ?')
          .run(JSON.stringify(parsed), legacyTask.task.id);
        const reloaded = f.store.workspace.participants(legacyTask.task.id);
        assert.equal(reloaded[0]?.agent.name, legacyName);
      }
    } finally {
      rawDb.close();
    }
  } finally {
    await f.close();
  }
});

test('taskSummaries / homeDetail / taskDetail 批量查询与单任务查询等价，且不循环单查或重复扫描 eventsForRun', async () => {
  const f = await fixture();
  try {
    const home = f.store.workspace.createTask({ title: 'Wick · 专属对话', model, home: true });
    const tSuccess = f.store.workspace.createTask({ title: '成功任务', model });
    const tFailed = f.store.workspace.createTask({ title: '失败待核对', model });
    const tWaiting = f.store.workspace.createTask({ title: '等待审批', model });
    const tPaused = f.store.workspace.createTask({ title: '已暂停', model });

    const rSuccess = f.store.agents.startTurn(tSuccess.session.id, '跑成功', null);
    f.store.agents.finishTurn(tSuccess.session.id, rSuccess.id, 'succeeded', '执行完毕', null);

    const rFailed = f.store.agents.startTurn(tFailed.session.id, '跑失败', null);
    f.store.agents.event(tFailed.session.id, rFailed.id, {
      kind: 'change', text: '点击按钮', exitCode: 0,
      browserAction: { name: 'click', browserId: 'b1', tabId: 1, outcome: 'completed', summary: '已点击' },
    });
    f.store.agents.finishTurn(tFailed.session.id, rFailed.id, 'failed', null, '页面超时');

    const rWait = f.store.agents.startTurn(tWaiting.session.id, '等审批', null);
    f.store.agents.event(tWaiting.session.id, rWait.id, {
      kind: 'status', text: '需要批准', exitCode: null,
      approval: {
        approvalId: randomUUID(), phase: 'requested', capability: 'fs_write',
        actionSummary: '写入报告', targetApp: 'Wick', riskReason: '写文件',
      },
    });

    f.store.workspace.setPaused(tPaused.task.id, true);
    f.store.workspace.recordUsage(tSuccess.session.id, rSuccess.id, {
      entryId: 'batch-u1', timestamp: '2026-12-15T02:00:00.000Z', provider: 'fixture', model: 'browser',
      input: 10, output: 20, cacheRead: 0, cacheWrite: 0, totalTokens: 30,
    });

    const homeRun = f.store.agents.startTurn(home.session.id, '派发后台任务', null);
    f.store.agents.event(home.session.id, homeRun.id, {
      kind: 'status', text: '已派发', exitCode: null,
      taskDispatch: {
        dispatchId: randomUUID(), kind: 'spawned',
        taskIds: [tSuccess.task.id, tFailed.task.id, tWaiting.task.id, tPaused.task.id],
      },
    });
    f.store.agents.finishTurn(home.session.id, homeRun.id, 'succeeded', '已安排', null);

    const review = (run: { status: string } | null, events: Array<{ browserAction?: unknown }> | undefined) =>
      Boolean(run && run.status === 'failed' && events?.some(e => e.browserAction));

    const allTasks = f.store.workspace.tasks();
    const usage = f.store.workspace.taskUsageAll();
    const expected = allTasks.map(task => taskSummary(f.store, task.id, review, {
      task, usage: usage.get(task.id) ?? null,
    }));

    // Verify taskSummaries matches per-task summaries without per-task single-item queries.
    const { agents, workspace } = f.store;
    const origParticipants = workspace.participants;
    const origGet = agents.get;
    const origLatestRun = agents.latestRun;
    const origEventsForRun = agents.eventsForRun;
    let singleParticipantsCalls = 0;
    let singleGetCalls = 0;
    let singleLatestRunCalls = 0;
    let eventsForRunCalls = 0;
    workspace.participants = ((...args: Parameters<typeof origParticipants>) => {
      singleParticipantsCalls += 1;
      return origParticipants.apply(workspace, args);
    }) as typeof origParticipants;
    agents.get = ((...args: Parameters<typeof origGet>) => {
      singleGetCalls += 1;
      return origGet.apply(agents, args);
    }) as typeof origGet;
    agents.latestRun = ((...args: Parameters<typeof origLatestRun>) => {
      singleLatestRunCalls += 1;
      return origLatestRun.apply(agents, args);
    }) as typeof origLatestRun;
    agents.eventsForRun = ((...args: Parameters<typeof origEventsForRun>) => {
      eventsForRunCalls += 1;
      return origEventsForRun.apply(agents, args);
    }) as typeof origEventsForRun;
    try {
      const batched = taskSummaries(f.store, allTasks, review, { usage });
      assert.deepEqual(batched, expected);
      assert.equal(singleParticipantsCalls, 0, 'taskSummaries 不应循环调用单任务 participants');
      assert.equal(singleGetCalls, 0, 'taskSummaries 不应循环调用单会话 agents.get');
      assert.equal(singleLatestRunCalls, 0, 'taskSummaries 不应循环调用单会话 agents.latestRun');
      assert.equal(eventsForRunCalls, 0, 'taskSummaries 应批量拉取失败轮次事件而非逐个调用 eventsForRun');

      const detail = taskDetail(f.store, tFailed.task.id, review);
      assert.equal(detail.task.browserOutcomeUncertain, true);
      assert.ok(detail.events.some(event => event.browserAction?.name === 'click'));
      assert.equal(eventsForRunCalls, 0, 'taskDetail 复用批量/单次已取事件，不得重复调用 eventsForRun');

      const hd = homeDetail(f.store, home.task.id, review);
      assert.equal(hd.taskRefs.length, 1);
      assert.deepEqual(
        hd.taskRefs[0]?.tasks.map(t => t.status),
        ['succeeded', 'failed', 'waiting', 'paused'],
      );
      assert.equal(singleParticipantsCalls, 0, 'homeDetail 引用多任务时不应逐任务调用 participants');
      assert.equal(singleLatestRunCalls, 0, 'homeDetail 引用多任务时不应逐任务调用 latestRun');
    } finally {
      workspace.participants = origParticipants;
      agents.get = origGet;
      agents.latestRun = origLatestRun;
      agents.eventsForRun = origEventsForRun;
    }
  } finally {
    await f.close();
  }
});

test('旧任务多参与会话的执行证据和同名待办遵循实际会话归属', async () => {
  const f = await fixture();
  try {
    const { workspace, agents } = f.store;
    const a = workspace.createTask({ title: '主会话', model });
    const b = workspace.createTask({ title: '参与会话', model });
    const db = new DatabaseSync(f.path);
    try {
      db.prepare("UPDATE task_participants SET task_id=?, data=json_set(data,'$.taskId',?) WHERE session_id=?")
        .run(a.task.id, a.task.id, b.session.id);
      db.prepare('DELETE FROM workspace_tasks WHERE id=?').run(b.task.id);
    } finally { db.close(); }
    const run = agents.startTurn(b.session.id, '核对', null);
    agents.event(b.session.id, run.id, { kind: 'change', text: '写入', exitCode: null,
      localFileAction: { action: 'write', outcome: 'completed', path: 'b.md', summary: '写入' } });
    agents.finishTurn(b.session.id, run.id, 'succeeded', '已核对', null);
    for (const id of [a.session.id, b.session.id]) agents.event(id, null, {
      kind: 'status', text: '待确认', exitCode: null,
      approval: { approvalId: 'shared', phase: 'requested', capability: 'desktop_click',
        actionSummary: '等待确认', targetApp: 'Finder', riskReason: '写入' },
    });
    const summary = taskSummary(f.store, a.task.id, () => false);
    assert.equal(new Set(summary.pending.map(item => item.interventionKey)).size, 2);
    const outcome = readTaskOutcome(f.store, a.task.id, () => false);
    assert.equal(outcome.runEvidence?.sessionId, b.session.id);
    assert.equal(outcome.runEvidence?.artifacts[0]?.sessionId, b.session.id);
    assert.equal(outcome.pendingReason, null);
    const invalid = readTaskOutcome(f.store, a.task.id, () => false,
      { target: { sessionId: a.session.id, runId: run.id } });
    assert.equal(invalid.runEvidence, null);
  } finally { await f.close(); }
});

test('Home 历史和当轮重放隔离损坏回执，保留其他目标的有效回执', async () => {
  const f = await fixture();
  try {
    const { workspace, agents } = f.store;
    const { task, session } = workspace.createTask({ title: 'Home', model });
    const run = agents.startTurn(session.id, '同时交办', null);
    const dispatchId = randomUUID(), first = randomUUID(), second = randomUUID();
    const base = { kind: 'status' as const, text: '交办', exitCode: null };
    agents.event(session.id, run.id, { ...base, taskDispatch: { kind: 'spawned', dispatchId, taskIds: [first, second] } });
    const receipt = { dispatchId, taskId: first, sessionId: randomUUID(), runId: randomUUID(), outcome: 'accepted' as const };
    agents.event(session.id, run.id, { ...base, dispatchReceipt: receipt });
    const broken = { ...base, dispatchReceipt: { ...receipt, taskId: second, runId: null } };
    assert.throws(() => agents.event(session.id, run.id, broken));
    const db = new DatabaseSync(f.path);
    try {
      for (const data of ['{', JSON.stringify(broken)]) db.prepare(
        'INSERT INTO agent_events(agent_id,run_id,at,data) VALUES (?,?,?,?)',
      ).run(session.id, run.id, new Date().toISOString(), data);
    } finally { db.close(); }
    const refs = homeDetail(f.store, task.id, () => false).taskRefs;
    assert.deepEqual(refs[0]!.tasks.map(item => item.outcome), ['accepted', 'unknown']);
    assert.deepEqual(agents.eventsForRun(session.id, run.id).flatMap(event => event.dispatchReceipt ?? []), [receipt]);
  } finally { await f.close(); }
});

test('损坏事件不拖垮列表，失败轮次仍需核对，损坏审批不能放行执行', async () => {
  const f = await fixture();
  try {
    const { workspace, agents } = f.store;
    const { task, session } = workspace.createTask({ title: '待核对', model });
    const run = agents.startTurn(session.id, '执行', null);
    agents.finishTurn(session.id, run.id, 'failed', null, '连接中断');
    const db = new DatabaseSync(f.path);
    try {
      const insert = db.prepare('INSERT INTO agent_events(agent_id,run_id,at,data) VALUES (?,?,?,?)');
      insert.run(session.id, run.id, new Date().toISOString(), '{');
      assert.ok(taskSummary(f.store, task.id, () => false).reviewInterventionKey);
      insert.run(session.id, run.id, new Date().toISOString(), '{"approval":{}}');
      assert.deepEqual(taskSummary(f.store, task.id, () => false).pending, []);
      assert.throws(() => agents.pending([session.id]), /待办记录损坏/);
    } finally { db.close(); }
  } finally { await f.close(); }
});
