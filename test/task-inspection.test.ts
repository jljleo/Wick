import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { FakeRuntime, fixture } from './agent-fixture.ts';

const TASK_MODEL = { provider: 'fixture', model: 'model', thinkingLevel: 'medium' as const };
test('晨间交接：list_tasks/inspect_task 返回真实分歧、阻塞与产物，零新 Run/Approval', async () => {
  let listResult: unknown = null;
  let inspectResult: unknown = null;
  let targetTaskId = '';
  const runtime = new FakeRuntime(async (turn, open) => {
    if (open.role !== 'home') return { text: '收到' };
    listResult = await turn.onPeerAction({ kind: 'list_tasks', limit: 10 });
    inspectResult = await turn.onPeerAction({ kind: 'inspect_task', taskId: targetTaskId });
    return { text: '昨晚有一条分歧还在等你确认。' };
  });
  const f = await fixture(runtime, 600_000);
  try {
    const divergent = f.store.workspace.createTask({ title: '登录材料核对', model: TASK_MODEL });
    targetTaskId = divergent.task.id;
    const divergentRun = f.store.agents.startTurn(divergent.session.id, '核对登录材料', null, randomUUID());
    f.store.agents.event(divergent.session.id, divergentRun.id, {
      kind: 'status', exitCode: 0, text: '写入对比报告',
      localFileAction: {
        action: 'write', outcome: 'completed', scope: 'artifact',
        path: 'login-diff.md', sizeBytes: 42, summary: '已生成登录材料对比报告',
      },
    });
    f.store.agents.finishTurn(
      divergent.session.id, divergentRun.id, 'succeeded',
      '需求写密码，设计稿写验证码，两份材料的登录方式仍然不一致。', null,
    );

    const blocked = f.store.workspace.createTask({ title: '权限申请草稿', model: TASK_MODEL });
    const blockedRun = f.store.agents.startTurn(blocked.session.id, '准备权限申请', null, randomUUID());
    f.store.agents.event(blocked.session.id, null, {
      kind: 'status', exitCode: null, text: '等待审批',
      approval: {
        approvalId: randomUUID(), phase: 'requested', capability: 'command',
        actionSummary: '运行命令：git push origin main', targetApp: '终端',
        riskReason: '会修改远端仓库历史',
      },
    });

    assert.match(f.lead.readTaskOutcome(blocked.task.id).pendingReason ?? '', /git push origin main/);
    const exact = f.lead.readTaskOutcome(blocked.task.id, { sessionId: blocked.session.id, runId: blockedRun.id });
    assert.equal(exact.pendingReason, null, '无 runId 的待办不能归给指定轮次');
    const divergentRunsBefore = f.store.agents.participantHistory([divergent.session.id]).runs.length;
    const blockedRunsBefore = f.store.agents.participantHistory([blocked.session.id]).runs.length;
    const pendingBefore = f.store.agents.pending([divergent.session.id, blocked.session.id]).length;

    f.lead.ensureHome();
    await f.lead.sendHomeMessage({ text: '昨晚怎么样？' });

    const listed = listResult as { kind: string; tasks: Array<{
      taskId: string; title: string; status: string; outcomeSummary: string; artifactCount: number;
    }> };
    assert.equal(listed.kind, 'list_tasks');
    const divergentSummary = listed.tasks.find(item => item.taskId === divergent.task.id);
    assert.ok(divergentSummary, 'list_tasks 必须包含真实任务');
    assert.match(divergentSummary.outcomeSummary, /两份材料的登录方式仍然不一致/);
    assert.equal(divergentSummary.artifactCount, 1, '产物计数来自真实事件');
    const blockedSummary = listed.tasks.find(item => item.taskId === blocked.task.id);
    assert.equal(blockedSummary?.status, 'waiting');
    assert.match(blockedSummary?.outcomeSummary ?? '', /等待处理：运行命令：git push origin main/);

    const inspected = inspectResult as {
      kind: string;
      task: { taskId: string; outcomeSummary: string; artifacts: Array<{ name: string; relativePath: string | null }>; pendingReason: string | null };
    };
    assert.equal(inspected.kind, 'inspect_task');
    assert.equal(inspected.task.taskId, divergent.task.id);
    assert.match(inspected.task.outcomeSummary, /登录方式仍然不一致/);
    assert.deepEqual(inspected.task.artifacts.map(item => item.name), ['login-diff.md']);
    assert.equal(inspected.task.pendingReason, null);

    assert.equal(f.store.agents.participantHistory([divergent.session.id]).runs.length, divergentRunsBefore,
      '晨间查询不得为分歧任务新增 Run');
    assert.equal(f.store.agents.participantHistory([blocked.session.id]).runs.length, blockedRunsBefore,
      '晨间查询不得为阻塞任务新增 Run');
    assert.equal(f.store.agents.pending([divergent.session.id, blocked.session.id]).length, pendingBefore,
      '晨间查询不得新增 Approval');
  } finally {
    await f.close();
  }
});
