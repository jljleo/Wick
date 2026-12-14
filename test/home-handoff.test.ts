import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { Store } from '../src/storage/store.ts';
import { readTaskOutcome } from '../src/storage/workspace-view.ts';
import { taskOutcomeSnapshotSchema } from '../src/storage/workspace-contract.ts';
import { UserError } from '../src/storage/domain.ts';
import { fixture, FakeRuntime } from './agent-fixture.ts';
import type { PeerResult } from '../src/core/agent-contract.ts';

const model = { provider: 'fixture', model: 'model', thinkingLevel: 'medium' as const };

function seedTask(store: Store, title = '夜间资料核对') {
  const created = store.workspace.createTask({ title, model });
  return { task: created.task, sessionId: created.session.id };
}

test('H01-1 readTaskOutcome 截断最新 Run 结论并列出最近产物', () => {
  const store = new Store(':memory:');
  try {
    const { task, sessionId } = seedTask(store);
    const run = store.agents.startTurn(sessionId, '核对三份来源', null);
    store.agents.finishTurn(sessionId, run.id, 'succeeded', '甲'.repeat(500), null);
    for (let index = 0; index < 13; index += 1) {
      store.agents.event(sessionId, run.id, {
        kind: 'change', text: `写入报告 ${index}`, exitCode: null,
        localFileAction: {
          action: 'write', outcome: 'completed', scope: 'artifact',
          path: `out/report-${index}.md`, sizeBytes: 12, summary: '写入报告',
        },
      });
    }
    store.agents.event(sessionId, run.id, {
      kind: 'change', text: '核对截图', exitCode: null,
      screenAttachments: [{
        id: randomUUID(), source: 'screen', label: '核对截图', mimeType: 'image/png',
        path: 'screens/check.png', ephemeral: false,
      }],
    });

    const outcome = readTaskOutcome(store, task.id, () => false);
    assert.equal(outcome.taskId, task.id);
    assert.equal(outcome.title, '夜间资料核对');
    assert.equal(outcome.status, 'succeeded');
    assert.equal(outcome.archived, false);
    assert.equal(outcome.latestRunId, run.id);
    assert.equal(outcome.latestRunStatus, 'succeeded');
    assert.equal(outcome.outcomeSummary, '甲'.repeat(400));
    assert.equal(outcome.pendingReason, null);
    assert.equal(outcome.browserOutcomeUncertain, false);
    assert.equal(outcome.artifactCount, 14);
    assert.equal(outcome.artifacts.length, 12);
    assert.deepEqual(outcome.artifacts[0], {
      kind: 'screenshot', name: '核对截图', relativePath: 'screens/check.png', at: outcome.artifacts[0]!.at,
    });
    assert.equal(outcome.artifacts[1]?.name, 'report-12.md');
    assert.deepEqual(outcome.artifacts.slice(2).map(item => item.name),
      Array.from({ length: 10 }, (_, index) => `report-${11 - index}.md`));
    assert.ok(outcome.artifacts.every(item => item.relativePath !== null));

    const emoji = seedTask(store, '表情摘要');
    const emojiRun = store.agents.startTurn(emoji.sessionId, '输出表情', null);
    store.agents.finishTurn(emoji.sessionId, emojiRun.id, 'succeeded', '😀'.repeat(250), null);
    const emojiOutcome = readTaskOutcome(store, emoji.task.id, () => false);
    assert.ok(emojiOutcome.outcomeSummary.length <= 400, '摘要必须同时满足 UTF-16 长度上限');
    assert.equal(taskOutcomeSnapshotSchema.safeParse(emojiOutcome).success, true);
  } finally {
    store.close();
  }
});

test('H01-2 从未运行过的 Task 返回尚未执行与空产物', () => {
  const store = new Store(':memory:');
  try {
    const { task } = seedTask(store, '还没开始的整理');
    const outcome = readTaskOutcome(store, task.id, () => false);
    assert.equal(outcome.status, 'idle');
    assert.equal(outcome.latestRunId, null);
    assert.equal(outcome.latestRunStatus, null);
    assert.equal(outcome.outcomeSummary, '尚未执行');
    assert.equal(outcome.pendingReason, null);
    assert.equal(outcome.browserOutcomeUncertain, false);
    assert.equal(outcome.artifactCount, 0);
    assert.deepEqual(outcome.artifacts, []);
  } finally {
    store.close();
  }
});

test('H01-3 阻塞 Intervention 优先进入摘要，失败 Run 标记浏览器结果不确定', () => {
  const store = new Store(':memory:');
  try {
    const waiting = seedTask(store, '等待授权的导出');
    const run = store.agents.startTurn(waiting.sessionId, '导出到桌面', null);
    store.agents.event(waiting.sessionId, run.id, {
      kind: 'status', text: '等待批准', exitCode: null,
      approval: {
        approvalId: randomUUID(), phase: 'requested', capability: 'desktop_click',
        actionSummary: '点击「发送」', targetApp: 'Safari', riskReason: '会提交表单',
      },
    });
    const blocked = readTaskOutcome(store, waiting.task.id, () => false);
    assert.equal(blocked.status, 'waiting');
    assert.equal(blocked.pendingReason, '点击「发送」');
    assert.equal(blocked.outcomeSummary, '等待处理：点击「发送」');

    const uncertain = seedTask(store, '浏览器写入失败');
    const failed = store.agents.startTurn(uncertain.sessionId, '提交表单', null);
    store.agents.finishTurn(uncertain.sessionId, failed.id, 'failed', null, '页面没有响应');
    const snapshot = readTaskOutcome(store, uncertain.task.id, () => true);
    assert.equal(snapshot.latestRunStatus, 'failed');
    assert.equal(snapshot.browserOutcomeUncertain, true);
    assert.equal(snapshot.outcomeSummary, '页面没有响应（浏览器结果未经确认）');
  } finally {
    store.close();
  }
});

test('H01-4 Home 的 list_tasks 附带结论摘要与产物数量，并始终过滤专属对话', async () => {
  const captured: PeerResult[] = [];
  const runtime = new FakeRuntime(async (turn, agent) => {
    if (agent.role === 'home') {
      captured.push(await turn.onPeerAction({ kind: 'list_tasks' }));
      captured.push(await turn.onPeerAction({ kind: 'list_tasks', includeArchived: true }));
      return { text: '已查看后台任务。' };
    }
    return { text: '昨晚核对完成：两份材料仍有冲突。' };
  });
  const f = await fixture(runtime);
  try {
    const archived = f.lead.createTask({ title: '已归档的整理' });
    f.lead.sendTaskMessage({ taskId: f.task.id, text: '核对三份材料' });
    await f.lead.wait(f.sessionId);
    const run = f.store.agents.latestRun(f.sessionId)!;
    f.store.agents.event(f.sessionId, run.id, {
      kind: 'change', text: '写入核对报告', exitCode: null,
      localFileAction: {
        action: 'write', outcome: 'completed', scope: 'artifact',
        path: 'out/核对报告.md', sizeBytes: 24, summary: '写入核对报告',
      },
    });
    await f.lead.archiveTask({ taskId: archived.id, archived: true });

    const home = f.lead.ensureHome();
    await f.lead.sendHomeMessage({ text: '昨晚怎么样？' });

    assert.equal(captured.length, 2);
    const active = captured[0]!;
    assert.equal(active.kind, 'list_tasks');
    if (active.kind !== 'list_tasks') return;
    assert.deepEqual(active.tasks.map(task => task.taskId), [f.task.id]);
    assert.equal(active.tasks[0]?.outcomeSummary, '昨晚核对完成：两份材料仍有冲突。');
    assert.equal(active.tasks[0]?.artifactCount, 1);

    const all = captured[1]!;
    if (all.kind !== 'list_tasks') return assert.fail('第二次调用必须是 list_tasks');
    assert.deepEqual(all.tasks.map(task => task.taskId).sort(), [f.task.id, archived.id].sort());
    assert.equal(all.tasks.some(task => task.taskId === home.id), false, 'list_tasks 绝不能返回 Home 自身');
  } finally {
    await f.close();
  }
});

test('H01-5 inspect_task 只读返回最新 Run、待处理原因、产物与空守约/提醒槽位', async () => {
  const captured: PeerResult[] = [];
  const runtime = new FakeRuntime(async (turn, agent) => {
    if (agent.role === 'home') {
      captured.push(await turn.onPeerAction({ kind: 'inspect_task', taskId: f.task.id }));
      return { text: '已查看该任务。' };
    }
    return { text: '两份材料的日期仍然对不上。' };
  });
  const f = await fixture(runtime);
  try {
    f.lead.sendTaskMessage({ taskId: f.task.id, text: '核对两份材料' });
    await f.lead.wait(f.sessionId);
    const run = f.store.agents.latestRun(f.sessionId)!;
    f.store.agents.event(f.sessionId, run.id, {
      kind: 'change', text: '写入差异报告', exitCode: null,
      localFileAction: {
        action: 'write', outcome: 'completed', scope: 'artifact',
        path: 'out/diff.md', sizeBytes: 12, summary: '写入差异报告',
      },
    });
    f.store.agents.event(f.sessionId, run.id, {
      kind: 'change', text: '核对截图', exitCode: null,
      screenAttachments: [{
        id: randomUUID(), source: 'screen', label: '差异截图', mimeType: 'image/png',
        path: 'screens/diff.png', ephemeral: false,
      }],
    });
    await f.lead.sendHomeMessage({ text: '具体哪里冲突？' });

    const result = captured[0]!;
    assert.equal(result.kind, 'inspect_task');
    if (result.kind !== 'inspect_task') return;
    assert.equal(result.task.taskId, f.task.id);
    assert.equal(result.task.title, '浏览器任务');
    assert.equal(result.task.status, 'succeeded');
    assert.equal(result.task.archived, false);
    assert.equal(result.task.latestRunId, run.id);
    assert.equal(result.task.latestRunStatus, 'succeeded');
    assert.equal(result.task.outcomeSummary, '两份材料的日期仍然对不上。');
    assert.equal(result.task.pendingReason, null);
    assert.equal(result.task.browserOutcomeUncertain, false);
    assert.equal(result.task.artifactCount, 2);
    assert.deepEqual(result.task.artifacts.map(item => [item.kind, item.name, item.relativePath]), [
      ['screenshot', '差异截图', 'screens/diff.png'],
      ['file', 'diff.md', 'out/diff.md'],
    ]);
    assert.deepEqual(result.commitments, []);
    assert.deepEqual(result.offers, []);
  } finally {
    await f.close();
  }
});

test('H01-6 inspect_task 对不存在任务返回 404、对专属对话自身返回 400', async () => {
  const errors: unknown[] = [];
  const runtime = new FakeRuntime(async (turn, agent) => {
    if (agent.role === 'home') {
      await turn.onPeerAction({ kind: 'inspect_task', taskId: randomUUID() })
        .then(() => errors.push('missing task must fail'), error => errors.push(error));
      await turn.onPeerAction({ kind: 'inspect_task', taskId: f.lead.getHome()!.home.id })
        .then(() => errors.push('home task must fail'), error => errors.push(error));
      return { text: '已处理。' };
    }
    return { text: '完成' };
  });
  const f = await fixture(runtime);
  try {
    f.lead.ensureHome();
    await f.lead.sendHomeMessage({ text: '看看不存在的任务' });
    assert.equal(errors.length, 2);
    assert.ok(errors[0] instanceof UserError && errors[0].status === 404, '不存在的 taskId 必须是 404 UserError');
    assert.ok(errors[1] instanceof UserError && errors[1].status === 400, 'Home 自身 taskId 必须是 400 UserError');
  } finally {
    await f.close();
  }
});

test('H01-7 list_tasks 与 inspect_task 零副作用：不新增 Run、不改任务/轮次/事件、不产生审批', async () => {
  const taskRuns: string[] = [];
  const runtime = new FakeRuntime(async (turn, agent) => {
    if (agent.role === 'home') {
      await turn.onPeerAction({ kind: 'list_tasks', includeArchived: true });
      await turn.onPeerAction({ kind: 'inspect_task', taskId: f.task.id });
      return { text: '已只读查看。' };
    }
    taskRuns.push(turn.text);
    return { text: '后台整理完成。' };
  });
  const f = await fixture(runtime);
  try {
    f.lead.sendTaskMessage({ taskId: f.task.id, text: '整理资料' });
    await f.lead.wait(f.sessionId);
    const snapshot = () => ({
      task: JSON.stringify(f.store.workspace.task(f.task.id)),
      tasks: f.store.workspace.workTasks().length,
      runs: f.store.agents.runs(f.sessionId).length,
      events: f.store.agents.events([f.sessionId]).length,
      pending: f.store.agents.pending([f.sessionId]).length,
      usage: JSON.stringify(f.store.workspace.taskUsage(f.task.id)),
      taskRuns: taskRuns.length,
    });
    const before = snapshot();
    f.lead.ensureHome();
    await f.lead.sendHomeMessage({ text: '昨晚怎么样？' });
    assert.deepEqual(snapshot(), before);
    assert.equal(taskRuns.length, 1, '只读查看绝不能启动后台 Task 的新 Run');
  } finally {
    await f.close();
  }
});
