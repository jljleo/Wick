import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { SessionManager } from '@earendil-works/pi-coding-agent';
import { fauxAssistantMessage } from '@earendil-works/pi-ai';
import { BUILTIN_AGENTS } from '../src/workspace-contract.ts';
import { userRequestSchema } from '../src/domain.ts';
import { FakeRuntime, fixture, tick, waitForAbort } from './agent-fixture.ts';

test('工作区任务与配置分离，默认通用执行；定向目标不得跨任务', async () => {
  const f = await fixture();
  try {
    const a = f.lead.createTask({ projectId: f.project.id, title: '任务 A' });
    const b = f.lead.createTask({ projectId: f.project.id, title: '任务 B' });
    assert.notEqual(a.id, a.primarySessionId);
    assert.notEqual(a.primarySessionId, b.primarySessionId);
    assert.equal(a.participants[0]?.definitionId, BUILTIN_AGENTS.general);
    assert.throws(() => f.lead.sendTaskMessage({ taskId: a.id, sessionId: b.primarySessionId, text: '串任务' }), /归属|找不到|参与/);
    f.lead.sendTaskMessage({ taskId: a.id, text: '只发给 A' });
    await f.lead.wait(a.primarySessionId);
    assert.equal(f.lead.getTask(a.id).messages.at(-1)?.text, '回复：只发给 A');
    assert.equal(f.lead.getTask(b.id).messages.length, 0);
    assert.equal(f.runtime.opens[0]?.role, 'general');
    assert.ok(f.runtime.opens[0]?.toolIds?.includes('delegate'));
  } finally { await f.close(); }
});

test('创建任务显式模型只应用于本次任务，后续任务仍继承原默认', async () => {
  const f = await fixture();
  try {
    const original = f.lead.createTask({ projectId: f.project.id, title: '原默认任务' });
    const originalModel = f.store.agents.get(f.project.id, original.primarySessionId).model;
    const selected = { provider: 'faux', model: 'task-only', thinkingLevel: 'high' } as const;
    const custom = f.lead.createTask({ projectId: f.project.id, title: '本次选择任务', model: selected });
    assert.deepEqual(f.store.agents.get(f.project.id, custom.primarySessionId).model, selected);
    const fallback = f.lead.createTask({ projectId: f.project.id, title: '后续默认任务' });
    assert.deepEqual(f.store.agents.get(f.project.id, fallback.primarySessionId).model, originalModel);
  } finally { await f.close(); }
});

test('新任务优先使用通用 Agent 的独立模型设置，null 回退默认且旧任务快照不变', async () => {
  const f = await fixture();
  try {
    const definition = f.store.workspace.definition(BUILTIN_AGENTS.general);
    const original = f.lead.createTask({ projectId: f.project.id, title: '默认模型任务' });
    const originalModel = f.store.agents.get(f.project.id, original.primarySessionId).model;
    const configured = { provider: 'faux', model: 'agent-specific', thinkingLevel: 'high' } as const;
    const { id: _id, builtin: _builtin, archived: _archived, createdAt: _created, updatedAt: _updated, ...input } = definition;
    f.lead.saveAgentDefinition({ ...input, id: definition.id, model: configured });
    const custom = f.lead.createTask({ projectId: f.project.id, title: '独立模型任务' });
    assert.deepEqual(f.store.agents.get(f.project.id, custom.primarySessionId).model, configured);
    f.lead.sendTaskMessage({ taskId: custom.id, text: '开始' });
    await f.lead.wait(custom.primarySessionId);
    assert.equal(f.runtime.opens.at(-1)?.settings.provider, configured.provider);
    assert.equal(f.runtime.opens.at(-1)?.settings.model, configured.model);
    assert.equal(f.runtime.opens.at(-1)?.settings.thinkingLevel, configured.thinkingLevel);
    assert.deepEqual(f.store.agents.get(f.project.id, original.primarySessionId).model, originalModel);
    f.lead.saveAgentDefinition({ ...input, id: definition.id, model: null });
    const fallback = f.lead.createTask({ projectId: f.project.id, title: '恢复默认模型任务' });
    assert.deepEqual(f.store.agents.get(f.project.id, fallback.primarySessionId).model, originalModel);
    assert.deepEqual(f.store.agents.get(f.project.id, custom.primarySessionId).model, configured);
  } finally { await f.close(); }
});

test('按需委派复用同任务参与会话，父让槽；任务取消停止整条链', async () => {
  const f = await fixture(new FakeRuntime(async (turn, open) => {
    if (open.role === 'specialist') {
      if (turn.text === '等待取消') return waitForAbort(turn.signal);
      return { text: '独立调研结果' };
    }
    const reply = await turn.onPeerAction({ kind: 'delegate', definitionId: BUILTIN_AGENTS.research, message: turn.text });
    assert.equal(reply.kind, 'reply');
    return { text: reply.kind === 'reply' ? reply.text : '错误' };
  }));
  try {
    const a = f.lead.createTask({ projectId: f.project.id, title: '调研' });
    f.lead.sendTaskMessage({ taskId: a.id, text: '调查来源' }); await f.lead.wait(a.primarySessionId);
    assert.equal(f.lead.getTask(a.id).task.status, 'succeeded');
    assert.equal(f.lead.getTask(a.id).task.participants.length, 2);
    f.lead.sendTaskMessage({ taskId: a.id, text: '再调查' }); await f.lead.wait(a.primarySessionId);
    assert.equal(f.lead.getTask(a.id).task.participants.length, 2);
    f.lead.sendTaskMessage({ taskId: a.id, text: '等待取消' }); await tick(); await tick();
    await f.lead.pauseTask(a.id);
    assert.equal(f.lead.getTask(a.id).task.status, 'paused');
    assert.ok(f.lead.getTask(a.id).runs.filter(run => run.status === 'cancelled').length >= 2);
    assert.ok(!f.lead.getTask(a.id).runs.some(run => run.status === 'running'));
  } finally { await f.close(); }
});

test('子会话人工等待让出执行资格，忙碌时回答保留身份；取消不自动回答', async () => {
  const request = userRequestSchema.parse({ requestId: randomUUID(), kind: 'input', prompt: '调研范围？' });
  const runtime = new FakeRuntime(async (turn, open) => {
    if (open.role === 'specialist') { await turn.onPeerAction({ kind: 'user_input', request }); return { text: '研究完成' }; }
    if (turn.text === '独立执行') return waitForAbort(turn.signal);
    await turn.onPeerAction({ kind: 'delegate', definitionId: BUILTIN_AGENTS.research, message: '研究' });
    return { text: '汇总完成' };
  });
  const f = await fixture(runtime);
  try {
    const a = f.lead.createTask({ projectId: f.project.id, title: '需回答' });
    f.lead.sendTaskMessage({ taskId: a.id, text: '开始调研' }); await tick(); await tick();
    const pending = f.lead.getTask(a.id).task.pending[0]!;
    assert.equal(pending.request?.requestId, request.requestId);
    const b = f.lead.createTask({ projectId: f.project.id, title: '另一任务' });
    f.lead.sendTaskMessage({ taskId: b.id, text: '独立执行' }); await tick();
    assert.throws(() => f.lead.answerTaskRequest({ taskId: a.id, sessionId: pending.sessionId, requestId: request.requestId, answer: { text: '公开来源' } }), /另一项任务/);
    assert.equal(f.lead.getTask(a.id).task.pending.length, 1);
    await f.lead.cancelTask(b.id);
    f.lead.answerTaskRequest({ taskId: a.id, sessionId: pending.sessionId, requestId: request.requestId, answer: { text: '公开来源' } });
    await f.lead.wait(a.primarySessionId);
    assert.equal(f.lead.getTask(a.id).task.pending.length, 0);
    assert.equal(f.lead.getTask(a.id).task.status, 'succeeded');
  } finally { await f.close(); }
});

test('父 Agent 异常结束传播取消后，旧人工待办不得再接受回答', async () => {
  const request = userRequestSchema.parse({ requestId: randomUUID(), kind: 'input', prompt: '调研范围？' });
  let failParent!: (error: Error) => void;
  const parentFailure = new Promise<never>((_, reject) => { failParent = reject; });
  const runtime = new FakeRuntime(async (turn, open) => {
    if (open.role === 'specialist') {
      return Promise.race([
        turn.onPeerAction({ kind: 'user_input', request }).then(() => ({ text: '不应收到旧回答' })),
        waitForAbort(turn.signal),
      ]);
    }
    return Promise.race([
      turn.onPeerAction({ kind: 'delegate', definitionId: BUILTIN_AGENTS.research, message: '研究' }).then(() => ({ text: '汇总完成' })),
      parentFailure,
    ]);
  });
  const f = await fixture(runtime);
  try {
    const task = f.lead.createTask({ projectId: f.project.id, title: '父级异常取消' });
    f.lead.sendTaskMessage({ taskId: task.id, text: '开始调研' });
    for (let index = 0; index < 20 && !f.lead.getTask(task.id).task.pending.length; index++) await tick();
    const pending = f.lead.getTask(task.id).task.pending[0]!;
    assert.equal(pending.request?.requestId, request.requestId);

    failParent(new Error('父 Agent 异常退出'));
    await f.lead.wait(task.primarySessionId);
    await f.lead.wait(pending.sessionId);

    assert.equal(f.lead.getTask(task.id).task.pending.length, 0);
    assert.throws(() => f.lead.answerTaskRequest({
      taskId: task.id, sessionId: pending.sessionId, requestId: request.requestId, answer: { text: '公开来源' },
    }), /失效|找不到/);
  } finally { await f.close(); }
});

test('父级异常触发子会话取消后，即使子 run 未结算也拒绝旧人工回答', async () => {
  const request = userRequestSchema.parse({ requestId: randomUUID(), kind: 'input', prompt: '旧请求？' });
  let failParent!: (error: Error) => void;
  let releaseChild!: () => void;
  const parentFailure = new Promise<never>((_, reject) => { failParent = reject; });
  const childRelease = new Promise<void>(resolve => { releaseChild = resolve; });
  const runtime = new FakeRuntime(async (turn, open) => {
    if (open.role === 'specialist') {
      return Promise.race([
        turn.onPeerAction({ kind: 'user_input', request }).then(() => ({ text: '收到回答' })),
        childRelease.then(() => ({ text: '退出子执行' })),
      ]);
    }
    return Promise.race([
      turn.onPeerAction({ kind: 'delegate', definitionId: BUILTIN_AGENTS.research, message: '调研' }).then(() => ({ text: '父汇总' })),
      parentFailure,
    ]);
  });
  const f = await fixture(runtime);
  try {
    const task = f.lead.createTask({ projectId: f.project.id, title: '取消未结算子会话' });
    f.lead.sendTaskMessage({ taskId: task.id, text: '开始' });
    for (let index = 0; index < 30 && !f.lead.getTask(task.id).task.pending.length; index++) await tick();
    const pending = f.lead.getTask(task.id).task.pending[0]!;
    assert.equal(pending.request?.requestId, request.requestId);

    failParent(new Error('父级异常'));
    await f.lead.wait(task.primarySessionId);
    assert.equal(f.lead.getTask(task.id).runs.find(run => run.agentId === pending.sessionId)?.status, 'running');
    assert.throws(() => f.lead.answerTaskRequest({
      taskId: task.id, sessionId: pending.sessionId, requestId: request.requestId, answer: { text: '取消后迟到回答' },
    }), /失效|找不到|停止/);
    releaseChild();
    await f.lead.wait(pending.sessionId);
    assert.equal(f.lead.getTask(task.id).task.pending.length, 0);
  } finally {
    releaseChild();
    await f.close();
  }
});

test('Agent 在人工等待期间失败时清除待办且不能继续回答', async () => {
  const request = userRequestSchema.parse({ requestId: randomUUID(), kind: 'input', prompt: '崩溃前的问题？' });
  let peer!: Promise<unknown>;
  const runtime = new FakeRuntime(async turn => {
    peer = turn.onPeerAction({ kind: 'user_input', request });
    void peer.catch(() => {});
    await tick();
    throw new Error('Worker 崩溃');
  });
  const f = await fixture(runtime);
  try {
    const task = f.lead.createTask({ projectId: f.project.id, title: '等待中失败' });
    f.lead.sendTaskMessage({ taskId: task.id, text: '开始' });
    await f.lead.wait(task.primarySessionId);
    assert.equal(f.lead.getTask(task.id).task.pending.length, 0);
    assert.throws(() => f.lead.answerTaskRequest({
      taskId: task.id, sessionId: task.primarySessionId, requestId: request.requestId, answer: { text: '迟到回答' },
    }), /失效|找不到/);
    await assert.rejects(peer, /停止|结束|完成/);
  } finally { await f.close(); }
});

test('父级取消后迟到的人工请求事件不应重新生成待办', async () => {
  const request = userRequestSchema.parse({ requestId: randomUUID(), kind: 'input', prompt: '迟到的问题' });
  let failParent!: (error: Error) => void;
  let releaseChild!: () => void;
  let sendLateRequest!: () => void;
  const parentFailure = new Promise<never>((_, reject) => { failParent = reject; });
  const childRelease = new Promise<void>(resolve => { releaseChild = resolve; });
  const runtime = new FakeRuntime(async (turn, open) => {
    if (open.role === 'specialist') {
      sendLateRequest = () => turn.onEvent({
        kind: 'status', text: '迟到的人工请求', exitCode: null,
        interaction: { requestId: request.requestId, phase: 'requested', request, answer: null, reason: null },
      });
      await childRelease;
      return { text: '子会话结束' };
    }
    return Promise.race([
      turn.onPeerAction({ kind: 'delegate', definitionId: BUILTIN_AGENTS.research, message: '调研' }).then(() => ({ text: '父汇总' })),
      parentFailure,
    ]);
  });
  const f = await fixture(runtime);
  try {
    const task = f.lead.createTask({ projectId: f.project.id, title: '丢弃已取消 run 的迟到事件' });
    f.lead.sendTaskMessage({ taskId: task.id, text: '开始' });
    for (let index = 0; index < 30 && !sendLateRequest; index++) await tick();
    assert.ok(sendLateRequest, '子会话应已启动');
    failParent(new Error('父级异常'));
    await f.lead.wait(task.primarySessionId);
    const child = f.lead.getTask(task.id).task.participants.find(member => member.sessionId !== task.primarySessionId)!;
    assert.equal(f.lead.getTask(task.id).runs.find(run => run.agentId === child.sessionId)?.status, 'running');
    assert.equal(f.lead.getTask(task.id).task.pending.length, 0);
    sendLateRequest();
    assert.equal(f.lead.getTask(task.id).task.pending.length, 0);
    assert.ok(!f.lead.getTask(task.id).events.some(event => event.text === '迟到的人工请求'));
    releaseChild();
    await f.lead.wait(child.sessionId);
  } finally {
    releaseChild?.();
    await f.close();
  }
});

test('取消后迟到的 SDK 用量仍归因任务且不重复记录业务事件', async () => {
  let failParent!: (error: Error) => void;
  let releaseChild!: () => void;
  let emitUsage!: () => void;
  const parentFailure = new Promise<never>((_, reject) => { failParent = reject; });
  const childRelease = new Promise<void>(resolve => { releaseChild = resolve; });
  const runtime = new FakeRuntime(async (turn, open) => {
    if (open.role === 'specialist') {
      emitUsage = () => turn.onEvent({
        kind: 'status', text: '取消后迟到的用量结算', exitCode: null,
        usage: { entryId: 'late-usage-cancel', timestamp: '2026-11-08T12:00:00.000Z',
          provider: 'fixture', model: 'model', input: 5, output: 3, cacheRead: 1, cacheWrite: 0, totalTokens: 9 },
      });
      await childRelease;
      return { text: '已终止' };
    }
    return Promise.race([
      turn.onPeerAction({ kind: 'delegate', definitionId: BUILTIN_AGENTS.research, message: '调研' }).then(() => ({ text: '完成' })),
      parentFailure,
    ]);
  });
  const f = await fixture(runtime);
  try {
    const task = f.lead.createTask({ projectId: f.project.id, title: '取消后的用量保全' });
    f.lead.sendTaskMessage({ taskId: task.id, text: '开始' });
    for (let index = 0; index < 30 && !emitUsage; index++) await tick();
    assert.ok(emitUsage, '子会话应已启动');
    failParent(new Error('父级异常'));
    await f.lead.wait(task.primarySessionId);
    const child = f.lead.getTask(task.id).task.participants.find(member => member.sessionId !== task.primarySessionId)!;
    assert.equal(f.lead.getTask(task.id).runs.find(run => run.agentId === child.sessionId)?.status, 'running');
    emitUsage();
    emitUsage();
    const detail = f.lead.getTask(task.id);
    assert.equal(detail.task.usage?.totalTokens, 9);
    assert.ok(!detail.events.some(event => event.text === '取消后迟到的用量结算'));
    releaseChild();
    await f.lead.wait(child.sessionId);
    assert.equal(f.lead.getTask(task.id).task.usage?.totalTokens, 9);
  } finally {
    releaseChild?.();
    await f.close();
  }
});

test('调用权限、委派循环与已停用配置不能绕过宿主', async () => {
  const runtime = new FakeRuntime(async turn => {
    await assert.rejects(turn.onPeerAction({ kind: 'delegate', definitionId: BUILTIN_AGENTS.general, message: '循环' }), /循环|自己/);
    return { text: '已拒绝循环' };
  });
  const f = await fixture(runtime);
  try {
    const a = f.lead.createTask({ projectId: f.project.id, title: '验证循环' });
    f.lead.sendTaskMessage({ taskId: a.id, text: '开始' }); await f.lead.wait(a.primarySessionId);
    assert.equal(f.lead.getTask(a.id).task.status, 'succeeded');
    const b = f.lead.createTask({ projectId: f.project.id, title: '隔离' });
    assert.throws(() => f.lead.addTaskAgent({ taskId: b.id, definitionId: randomUUID() }), /找不到/);
  } finally { await f.close(); }
});

test('委派到已停用配置被宿主拒绝且父 Agent 不挂起', async () => {
  const research = BUILTIN_AGENTS.research;
  const runtime = new FakeRuntime(async turn => {
    await assert.rejects(turn.onPeerAction({ kind: 'delegate', definitionId: research, message: '研究' }), /已停用/);
    return { text: '已拒绝停用配置' };
  });
  const f = await fixture(runtime);
  try {
    f.lead.archiveAgentDefinition(research, true);
    const task = f.lead.createTask({ projectId: f.project.id, title: '停用委派' });
    f.lead.sendTaskMessage({ taskId: task.id, text: '开始' });
    await f.lead.wait(task.primarySessionId);
    assert.equal(f.lead.getTask(task.id).task.status, 'succeeded');
    assert.equal(f.runtime.opens.length, 1, '停用配置不应创建子会话，也不应挂起父 Agent');
  } finally { await f.close(); }
});

test('配置停用后禁止既有会话新执行，保留历史且重新启用后可继续', async () => {
  const research = BUILTIN_AGENTS.research;
  const runtime = new FakeRuntime(async (turn, open) => {
    if (open.role === 'specialist') return { text: `调研：${turn.text}` };
    await assert.rejects(turn.onPeerAction({ kind: 'delegate', definitionId: research, message: '自动委派' }), /已停用/);
    return { text: '已拒绝停用配置委派' };
  });
  const f = await fixture(runtime);
  try {
    const task = f.lead.createTask({ projectId: f.project.id, title: '停用时保持历史快照' });
    const added = f.lead.addTaskAgent({ taskId: task.id, definitionId: research });
    const sessionId = added.participants.find(participant => participant.definitionId === research)!.sessionId;
    f.lead.sendTaskMessage({ taskId: task.id, sessionId, text: '原有工作' });
    await f.lead.wait(sessionId);
    const history = f.lead.getTask(task.id).runs.length;

    f.lead.archiveAgentDefinition(research, true);
    assert.throws(() => f.lead.sendTaskMessage({ taskId: task.id, sessionId, text: '停用后新工作' }), /已停用/);
    assert.equal(f.lead.getTask(task.id).runs.length, history);
    f.lead.sendTaskMessage({ taskId: task.id, text: '尝试自动委派' });
    await f.lead.wait(task.primarySessionId);
    assert.equal(f.lead.getTask(task.id).messages.at(-1)?.text, '已拒绝停用配置委派');
    assert.equal(f.lead.getTask(task.id).task.participants.length, 2);
    assert.ok(f.lead.getTask(task.id).messages.some(message => message.text === '调研：原有工作'));

    f.lead.archiveAgentDefinition(research, false);
    f.lead.sendTaskMessage({ taskId: task.id, sessionId, text: '恢复后继续' });
    await f.lead.wait(sessionId);
    assert.equal(f.lead.getTask(task.id).messages.at(-1)?.text, '调研：恢复后继续');
    assert.equal(f.lead.getTask(task.id).task.participants.length, 2);
  } finally { await f.close(); }
});

test('启动从已登记SDK会话回填真实usage，不打开模型、不重复累计', async () => {
  const f = await fixture();
  try {
    const task = f.lead.createTask({ projectId: f.project.id, title: '旧会话用量' });
    const directory = join(f.root, 'data', 'agents', task.primarySessionId, 'sessions');
    await mkdir(directory, { recursive: true });
    const saved = SessionManager.create(f.repo, directory, { id: task.primarySessionId });
    saved.appendMessage(fauxAssistantMessage('历史汇报'));
    const record = f.store.agents.get(f.project.id, task.primarySessionId);
    f.store.agents.save({ ...record, sessionFile: saved.getSessionFile()! });
    await f.lead.recover();
    const first = f.store.workspace.usage({ taskId: task.id });
    assert.equal(first.entries, 1);
    await f.lead.recover();
    assert.deepEqual(f.store.workspace.usage({ taskId: task.id }), first);
    assert.equal(f.runtime.opens.length, 0);
    assert.ok(f.lead.getTask(task.id).task.usage);
  } finally { await f.close(); }
});
