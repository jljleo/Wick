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
