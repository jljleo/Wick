import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Workbench } from '../src/workbench.ts';
import { FakeRuntime, fixture, settings, tick, waitForAbort } from './agent-fixture.ts';
import { userRequestSchema, userRequestInputSchema } from '../src/domain.ts';

test('取消事件已落库但等待尚未注册的人工请求和方案', async () => {
  for (const [kind, late] of [['request', false], ['plan', false], ['request', true], ['plan', true]] as const) {
    const request = userRequestSchema.parse({ requestId: randomUUID(), kind: 'input', prompt: '范围？' });
    const plan = { planId: randomUUID(), revision: 1, change: 'initial' as const, phase: 'proposed' as const,
      summary: '方案', details: '计划内容', reason: '需要确认', basis: '用户要求' };
    const runtime = new FakeRuntime(async turn => {
      const event: Parameters<typeof turn.onEvent>[0] = kind === 'request'
        ? { kind: 'status', text: '请求人工处理', exitCode: null, interaction: { requestId: request.requestId, phase: 'requested', request, answer: null, reason: null } }
        : { kind: 'change', text: '方案待确认', exitCode: null, plan };
      if (!late) turn.onEvent(event);
      try { return await waitForAbort(turn.signal); }
      catch (error) { if (late) turn.onEvent(event); throw error; }
    });
    const f = await fixture(runtime);
    try {
      const historical = f.store.agents.startTurn(f.project.id, f.agent.id, '历史问题', null);
      const oldRequest = userRequestSchema.parse({ requestId: randomUUID(), kind: 'input', prompt: '历史待办？' });
      f.store.agents.event(f.project.id, f.agent.id, historical.id, { kind: 'status', text: '历史待办', exitCode: null,
        interaction: { requestId: oldRequest.requestId, phase: 'requested', request: oldRequest, answer: null, reason: null } });
      f.store.agents.finishTurn(f.project.id, f.agent.id, historical.id, 'succeeded', '历史运行结束', null);
      f.lead.sendMessage({ id: f.project.id, agentId: f.agent.id, text: '开始' });
      await tick();
      assert.equal(f.store.agents.pending(f.project.id).length, late ? 1 : 2);
      await f.lead.pauseAgent(f.project.id, f.agent.id);
      const remaining = f.store.agents.pending(f.project.id);
      assert.equal(remaining.length, 1, `${kind} 不应在取消后保留当前运行的待办`);
      assert.equal(remaining[0]?.interaction?.requestId, oldRequest.requestId, '不得取消历史运行的待办');
    } finally { await f.close(); }
  }
});

test('开放题无需选择理由，旧持久化请求和可选 inputReason 仍可读取', () => {
  const question = { id: 'topic', prompt: '资料主题？', required: true, options: [] };
  const request = { kind: 'questions', prompt: '确认资料范围', questions: [question] };
  assert.equal(userRequestInputSchema.safeParse(request).success, true);
  assert.equal(userRequestInputSchema.safeParse({ ...request, questions: [{ ...question, inputReason: '   ' }] }).success, false);
  assert.equal(userRequestInputSchema.safeParse({ ...request, questions: [{ ...question, inputReason: '具体主题只能由用户提供' }] }).success, true);
  assert.equal(userRequestSchema.safeParse({ ...request, requestId: randomUUID() }).success, true, '不能使原有零选项待办失效');
});

test('多轮澄清保持同一任务，部分回答后生成新待办，过期回答不消费下一轮', async () => {
  const requests = [
    userRequestSchema.parse({ requestId: randomUUID(), kind: 'input', prompt: '先说说你要比较什么？' }),
    userRequestSchema.parse({ requestId: randomUUID(), kind: 'questions', prompt: '已知比较耳机，继续明确用途与预算', questions: [
      { id: 'use', prompt: '主要场景？', required: true, options: [{ id: 'commute', label: '通勤' }, { id: 'office', label: '办公' }] },
      { id: 'budget', prompt: '预算？没想好也可以说明', required: true },
    ] }),
  ];
  const received: unknown[] = [];
  const plan = { planId: randomUUID(), revision: 1, change: 'initial' as const, phase: 'proposed' as const,
    summary: '按已确认用途制定耳机对比方案', details: '通勤耳机，预算尚未确定，先比较不同价位供选择，不访问网页。', reason: '先澄清再给方案', basis: '两轮人工回答' };
  const runtime = new FakeRuntime(async turn => {
    if (turn.text === '另一任务') return { text: '另一任务已完成' };
    for (const request of requests) received.push(await turn.onPeerAction({ kind: 'user_input', request }));
    const result = await turn.onPeerAction({ kind: 'plan', plan });
    assert.equal(result.kind === 'plan' && result.accepted, false);
    return { text: '方案未确认，继续讨论' };
  });
  const f = await fixture(runtime);
  const pending = () => f.lead.inspect(f.project.id).tasks.find(task => task.id === f.agent.id);
  try {
    f.lead.sendMessage({ id: f.project.id, agentId: f.agent.id, text: '帮我理清楚对比需求' }); await tick();
    const other = f.lead.createAgent({ id: f.project.id, title: '独立任务' });
    f.lead.sendMessage({ id: f.project.id, agentId: other.id, text: '另一任务' }); await tick();
    assert.equal(pending()?.pendingRequest?.requestId, requests[0]!.requestId);
    const base = { id: f.project.id, agentId: f.agent.id };
    f.lead.respondToRequest({ ...base, requestId: requests[0]!.requestId, answer: { text: '比较耳机，其他还没想好' } }); await tick();
    assert.equal(pending()?.pendingRequest?.requestId, requests[1]!.requestId);
    assert.throws(() => f.lead.respondToRequest({ ...base, requestId: requests[0]!.requestId, answer: { text: '迟到' } }), /失效|不存在|过期|等待/);
    assert.equal(pending()?.pendingRequest?.requestId, requests[1]!.requestId);
    f.lead.respondToRequest({ ...base, requestId: requests[1]!.requestId, answer: { answers: [{ questionId: 'use', optionId: 'commute' }] } }); await tick();
    assert.equal(pending()?.pendingPlan?.planId, plan.planId); assert.equal(pending()?.pendingRequest, null);
    f.lead.respondToPlan({ ...base, planId: plan.planId, revision: 1, accepted: false }); await tick();
    assert.equal(received.length, 2);
    assert.equal(runtime.opens.filter(input => input.agentId === f.agent.id).length, 1, '澄清不能另开 Agent');
    const events = f.lead.events(f.project.id, 0).filter(event => event.agentId === f.agent.id);
    assert.equal(events.filter(event => event.interaction?.phase === 'answered').length, 2);
  } finally { await f.close(); }
});

test('BUG-0038：超过八轮人工澄清后仍可提交方案，后续自动调用仍有八次上限', async () => {
  const runtime = new FakeRuntime(async turn => {
    for (let index = 1; index <= 9; index++) {
      await turn.onPeerAction({ kind: 'user_input', request: { requestId: randomUUID(), kind: 'input', options: [], prompt: `第${index}轮澄清` } });
    }
    await turn.onPeerAction({ kind: 'plan', plan: { planId: randomUUID(), revision: 1, change: 'initial', phase: 'proposed',
      summary: '九轮后方案', details: '按最新确认目标执行', reason: '已明确', basis: '九轮回答' } });
    for (let index = 0; index < 8; index++) await turn.onPeerAction({ kind: 'list' });
    await assert.rejects(turn.onPeerAction({ kind: 'list' }), /8 次工具调用上限/);
    return { text: '多轮完成且自动额度有效' };
  });
  const f = await fixture(runtime);
  const task = () => f.lead.inspect(f.project.id).tasks[0]!;
  try {
    f.lead.sendMessage({ id: f.project.id, agentId: f.agent.id, text: '逐步明确需求' });
    for (let index = 1; index <= 9; index++) {
      await tick();
      assert.equal(task().pendingRequest?.prompt, `第${index}轮澄清`);
      f.lead.respondToRequest({ id: f.project.id, agentId: f.agent.id, requestId: task().pendingRequest!.requestId, answer: { text: `回答${index}` } });
    }
    await tick(); assert.equal(task().pendingPlan?.summary, '九轮后方案');
    const plan = task().pendingPlan!;
    f.lead.respondToPlan({ id: f.project.id, agentId: f.agent.id, planId: plan.planId, revision: plan.revision, accepted: false });
    await f.lead.wait(f.agent.id);
    assert.equal(task().latestRun?.status, 'succeeded');
    assert.equal(f.lead.events(f.project.id, 0).filter(event => event.interaction?.phase === 'answered').length, 9);
  } finally { await f.close(); }
});

test('动态问答只接受当前问题的有效答案，校验失败不消费待办', async () => {
  const request = userRequestSchema.parse({ requestId: randomUUID(), kind: 'questions', prompt: '补充耳机对比要求', options: [], questions: [
    { id: 'use', prompt: '主要用于什么场景？', required: true, options: [
      { id: 'commute', label: '通勤', recommended: true, description: '按你提到的通勤场景推荐' }, { id: 'office', label: '办公' } ] },
    { id: 'extra', prompt: '还有什么要求？', required: false, placeholder: '例如佩戴舒适度', options: [] },
  ] });
  let received: unknown;
  const runtime = new FakeRuntime(async turn => {
    const result = await turn.onPeerAction({ kind: 'user_input', request });
    if (result.kind === 'user_input') received = result.answer;
    return { text: '收到对比要求' };
  });
  const f = await fixture(runtime);
  try {
    f.lead.sendMessage({ id: f.project.id, agentId: f.agent.id, text: '比较适合我的耳机，先让我选择用途' }); await tick();
    assert.equal(f.lead.inspect(f.project.id).tasks[0]?.pendingRequest?.requestId, request.requestId);
    const base = { id: f.project.id, agentId: f.agent.id, requestId: request.requestId };
    for (const answer of [
      { answers: [] },
      { answers: [{ questionId: 'foreign', text: '未知问题' }] },
      { answers: [{ questionId: 'use', optionId: 'missing' }] },
      { answers: [{ questionId: 'use', text: '   ' }] },
      { answers: [{ questionId: 'use', optionId: 'office' }, { questionId: 'use', text: '重复' }] },
      { confirmed: true, answers: [{ questionId: 'use', optionId: 'office' }] },
    ]) {
      assert.throws(() => f.lead.respondToRequest({ ...base, answer }));
      assert.ok(f.lead.inspect(f.project.id).tasks[0]?.pendingRequest);
      assert.equal(f.lead.events(f.project.id, 0).filter(event => event.interaction?.phase === 'answered').length, 0);
    }
    const answer = { answers: [{ questionId: 'use', optionId: 'commute', text: '每天地铁两小时' }, { questionId: 'extra', text: '希望佩戴舒适' }] };
    f.lead.respondToRequest({ ...base, answer }); await f.lead.wait(f.agent.id);
    assert.deepEqual(received, answer);
    assert.equal(f.lead.inspect(f.project.id).tasks[0]?.pendingRequest, null);
    assert.equal(f.lead.inspect(f.project.id).tasks.length, 1);
    assert.throws(() => f.lead.respondToRequest({ ...base, answer }), /请求/);
  } finally { await f.close(); }
});

test('动态问题定义有界且身份唯一，推荐必须有理由', () => {
  const question = { id: 'purpose', prompt: '选择用途', required: true, options: [{ id: 'a', label: '通勤' }, { id: 'b', label: '办公' }] };
  const request = { requestId: randomUUID(), kind: 'questions', prompt: '请选择', options: [], questions: [question] };
  assert.equal(userRequestSchema.safeParse(request).success, true);
  for (const questions of [[], [question, question], Array.from({ length: 4 }, (_, id) => ({ ...question, id: String(id) })),
    [{ ...question, options: [question.options[0]] }],
    [{ ...question, options: [question.options[0], question.options[0]] }],
    [{ ...question, options: [{ ...question.options[0], recommended: true }, question.options[1]] }],
  ]) assert.equal(userRequestSchema.safeParse({ ...request, questions }).success, false);
});

test('BUG-0030：重启后接受三题完整多行答案，恢复消息不因JSON转义超限', async () => {
  const f = await fixture(new FakeRuntime());
  const questions = Array.from({ length: 3 }, (_, index) => ({ id: String(index).repeat(80), prompt: '题'.repeat(500), required: true,
    options: [{ id: 'a'.repeat(80), label: '甲'.repeat(200) }, { id: 'b'.repeat(80), label: '乙'.repeat(200) }] }));
  const request = userRequestSchema.parse({ requestId: randomUUID(), kind: 'questions', prompt: '范围'.repeat(2000), questions });
  const text = 'x\n\n\n'.repeat(1000);
  const answer = { answers: questions.map(question => ({ questionId: question.id, optionId: question.options[0]!.id, text })) };
  const run = f.store.agents.startTurn(f.project.id, f.agent.id, '原任务', null);
  f.store.agents.event(f.project.id, f.agent.id, run.id, { kind: 'status', text: '等待人工', exitCode: null,
    interaction: { requestId: request.requestId, phase: 'requested', request, answer: null, reason: null } });
  const seen: string[] = [];
  const recovered = new Workbench({ store: f.store, agent: new FakeRuntime(async turn => { seen.push(turn.text); return { text: '已恢复' }; }),
    directory: join(f.root, 'data'), settings });
  try {
    await recovered.recover();
    assert.deepEqual(recovered.inspect(f.project.id).tasks[0]?.pendingRequest, request);
    recovered.respondToRequest({ id: f.project.id, agentId: f.agent.id, requestId: request.requestId, answer });
    await recovered.wait(f.agent.id);
    assert.ok(seen[0]!.length <= 20000);
    assert.equal(seen[0]!.split(text).length, 4, '三份答案必须完整保留');
    for (const question of questions) assert.ok(seen[0]!.includes(question.id));
    assert.deepEqual(recovered.events(f.project.id, 0).find(event => event.interaction?.phase === 'answered')?.interaction?.answer, answer);
    assert.equal(recovered.inspect(f.project.id).tasks[0]?.pendingRequest, null);
  } finally { await recovered.shutdown(); await f.close(); }
});

test('旧单项选择也允许用户自由描述，并保留选项归属校验', async () => {
  const request = userRequestSchema.parse({ requestId: randomUUID(), kind: 'choice', prompt: '选择用途', options: [
    { id: 'commute', label: '通勤' }, { id: 'office', label: '办公' },
  ] });
  let received: unknown;
  const f = await fixture(new FakeRuntime(async turn => {
    const result = await turn.onPeerAction({ kind: 'user_input', request });
    if (result.kind === 'user_input') received = result.answer;
    return { text: '已记录自由回答' };
  }));
  try {
    f.lead.sendMessage({ id: f.project.id, agentId: f.agent.id, text: '先选择使用场景' }); await tick();
    const base = { id: f.project.id, agentId: f.agent.id, requestId: request.requestId };
    assert.throws(() => f.lead.respondToRequest({ ...base, answer: { optionId: 'foreign', text: '跑步' } }));
    f.lead.respondToRequest({ ...base, answer: { text: '主要跑步使用' } }); await f.lead.wait(f.agent.id);
    assert.deepEqual(received, { text: '主要跑步使用' });
  } finally { await f.close(); }
});

test('工作区只合并当前项目任务消息，保留来源和最新真实 turn', async () => {
  const f = await fixture(new FakeRuntime());
  try {
    const other = f.lead.createAgent({ id: f.project.id, title: '价格整理' });
    f.lead.sendMessage({ id: f.project.id, agentId: f.agent.id, text: '分析项目' });
    await f.lead.wait(f.agent.id);
    f.lead.sendMessage({ id: f.project.id, agentId: other.id, text: '读取公开价格' });
    await f.lead.wait(other.id);
    f.store.addMessage(f.project.id, { id: randomUUID(), role: 'system', text: '旧 manager 消息', at: new Date().toISOString() });

    const detail = f.lead.inspect(f.project.id);
    assert.deepEqual(detail.conversation.map(message => [message.taskId, message.role]), [
      [f.agent.id, 'user'], [f.agent.id, 'assistant'], [other.id, 'user'], [other.id, 'assistant'],
    ]);
    assert.deepEqual([...new Set(detail.conversation.map(message => message.taskTitle))], ['项目分析', '价格整理']);
    assert.equal(detail.conversation.some(message => message.text === '旧 manager 消息'), false);
    assert.equal(detail.tasks.find(task => task.id === other.id)?.latestRun?.status, 'succeeded');
    assert.equal(detail.tasks.find(task => task.id === other.id)?.latestRun?.result, '回复：读取公开价格');
  } finally { await f.close(); }
});

test('实际执行中不建空卡也不并行发送，停止后可继续其他任务', async () => {
  let release!: () => void;
  const runtime = new FakeRuntime(async turn => new Promise(resolve => {
    release = () => resolve({ text: `完成：${turn.text}` });
    turn.signal.addEventListener('abort', () => resolve({ text: '已停止' }), { once: true });
  }));
  const f = await fixture(runtime);
  try {
    const waiting = f.lead.createAgent({ id: f.project.id, title: '等待执行的任务' });
    f.lead.sendMessage({ id: f.project.id, agentId: f.agent.id, text: '先执行' });
    await tick();
    assert.throws(() => f.lead.createAgent({ id: f.project.id, title: '不应创建的空卡' }), /另一项任务/);
    assert.throws(() => f.lead.sendMessage({ id: f.project.id, agentId: waiting.id, text: '不应并行' }), /另一项任务/);
    assert.equal(f.store.agents.list(f.project.id).length, 2);
    release(); await f.lead.wait(f.agent.id);
    f.lead.sendMessage({ id: f.project.id, agentId: waiting.id, text: '现在执行' });
    await tick(); release(); await f.lead.wait(waiting.id);
    assert.equal(f.lead.detail(f.project.id, waiting.id).messages.at(-1)?.text, '完成：现在执行');
  } finally { await f.close(); }
});

test('方案等待确认时不阻塞其他任务，旧版本和重复响应无效', async () => {
  const plan = { planId: randomUUID(), revision: 1, change: 'initial' as const, summary: '先核对页面',
    details: '读取价格后再提交。', reason: '开始任务', basis: '用户目标', phase: 'proposed' as const };
  const runtime = new FakeRuntime(async (turn, agent) => {
    if (agent.agentId !== f.agent.id) return { text: '其他任务已完成' };
    const result = await turn.onPeerAction({ kind: 'plan', plan });
    return { text: result.kind === 'plan' && result.accepted ? '方案已确认' : '方案未确认' };
  });
  const f = await fixture(runtime);
  try {
    f.lead.sendMessage({ id: f.project.id, agentId: f.agent.id, text: '开始' }); await tick();
    assert.equal(f.lead.inspect(f.project.id).tasks[0]?.pendingPlan?.planId, plan.planId);
    const other = f.lead.createAgent({ id: f.project.id, title: '可独立执行' });
    f.lead.sendMessage({ id: f.project.id, agentId: other.id, text: '继续其他任务' }); await f.lead.wait(other.id);
    assert.throws(() => f.lead.respondToPlan({ id: f.project.id, agentId: f.agent.id, planId: plan.planId, revision: 2, accepted: true }), /方案/);
    f.lead.respondToPlan({ id: f.project.id, agentId: f.agent.id, planId: plan.planId, revision: 1, accepted: true });
    await f.lead.wait(f.agent.id);
    assert.equal(f.lead.detail(f.project.id, f.agent.id).messages.at(-1)?.text, '方案已确认');
    assert.equal(f.lead.inspect(f.project.id).tasks[0]?.pendingPlan, null);
    assert.throws(() => f.lead.respondToPlan({ id: f.project.id, agentId: f.agent.id, planId: plan.planId, revision: 1, accepted: true }), /方案/);
  } finally { await f.close(); }
});

test('人工请求按身份响应，其他任务可执行且非法答案不结算请求', async () => {
  const request = { requestId: randomUUID(), kind: 'input' as const, prompt: '请补充资料范围', options: [] };
  const runtime = new FakeRuntime(async (turn, agent) => {
    if (agent.agentId !== f.agent.id) return { text: '其他任务已完成' };
    const result = await turn.onPeerAction({ kind: 'user_input', request });
    return { text: result.kind === 'user_input' ? `收到：${result.answer.text}` : '失败' };
  });
  const f = await fixture(runtime);
  try {
    f.lead.sendMessage({ id: f.project.id, agentId: f.agent.id, text: '开始' }); await tick();
    assert.equal(f.lead.inspect(f.project.id).tasks[0]?.pendingRequest?.requestId, request.requestId);
    const other = f.lead.createAgent({ id: f.project.id, title: '可独立执行' });
    f.lead.sendMessage({ id: f.project.id, agentId: other.id, text: '继续其他任务' }); await f.lead.wait(other.id);
    assert.throws(() => f.lead.respondToRequest({ id: f.project.id, agentId: f.agent.id, requestId: request.requestId,
      answer: { text: '' } }), /答案|回答|输入/);
    assert.ok(f.lead.inspect(f.project.id).tasks[0]?.pendingRequest);
    f.lead.respondToRequest({ id: f.project.id, agentId: f.agent.id, requestId: request.requestId, answer: { text: '公开价格' } });
    await f.lead.wait(f.agent.id);
    assert.equal(f.lead.detail(f.project.id, f.agent.id).messages.at(-1)?.text, '收到：公开价格');
    assert.ok(f.lead.events(f.project.id, 0).some(event => event.interaction?.phase === 'answered'));
    assert.throws(() => f.lead.respondToRequest({ id: f.project.id, agentId: f.agent.id, requestId: request.requestId,
      answer: { text: '重复回答' } }), /请求/);
  } finally { await f.close(); }
});

test('BUG-0016：另一任务执行时人工回答和方案确认都返回 409 且不消耗待办', async () => {
  let releaseOther!: () => void;
  const request = { requestId: randomUUID(), kind: 'input' as const, prompt: '请补充范围', options: [] };
  const plan = { planId: randomUUID(), revision: 1, change: 'initial' as const, summary: '等待确认',
    details: '确认后继续。', reason: '需要确认', basis: '当前状态', phase: 'proposed' as const };
  const runtime = new FakeRuntime(async (turn, agent) => {
    if (agent.agentId !== f.agent.id) return new Promise(resolve => {
      const finish = () => resolve({ text: '其他任务完成' }); releaseOther = finish;
      turn.signal.addEventListener('abort', finish, { once: true });
    });
    if (turn.text === '人工请求') {
      const result = await turn.onPeerAction({ kind: 'user_input', request });
      return { text: result.kind === 'user_input' ? `收到：${result.answer.text}` : '失败' };
    }
    const result = await turn.onPeerAction({ kind: 'plan', plan });
    return { text: result.kind === 'plan' && result.accepted ? '方案已确认' : '方案未确认' };
  });
  const f = await fixture(runtime);
  try {
    const other = f.lead.createAgent({ id: f.project.id, title: '占用执行槽' });

    f.lead.sendMessage({ id: f.project.id, agentId: f.agent.id, text: '人工请求' }); await tick();
    f.lead.sendMessage({ id: f.project.id, agentId: other.id, text: '占用 1' }); await tick();
    assert.throws(() => f.lead.respondToRequest({ id: f.project.id, agentId: f.agent.id, requestId: request.requestId, answer: { text: '公开范围' } }),
      error => error instanceof Error && 'status' in error && error.status === 409);
    assert.equal(f.lead.inspect(f.project.id).tasks.find(task => task.id === f.agent.id)?.pendingRequest?.requestId, request.requestId);
    releaseOther(); await f.lead.wait(other.id);
    f.lead.respondToRequest({ id: f.project.id, agentId: f.agent.id, requestId: request.requestId, answer: { text: '公开范围' } });
    await f.lead.wait(f.agent.id);

    f.lead.sendMessage({ id: f.project.id, agentId: f.agent.id, text: '方案确认' }); await tick();
    f.lead.sendMessage({ id: f.project.id, agentId: other.id, text: '占用 2' }); await tick();
    assert.throws(() => f.lead.respondToPlan({ id: f.project.id, agentId: f.agent.id, planId: plan.planId, revision: 1, accepted: true }),
      error => error instanceof Error && 'status' in error && error.status === 409);
    assert.equal(f.lead.inspect(f.project.id).tasks.find(task => task.id === f.agent.id)?.pendingPlan?.planId, plan.planId);
    releaseOther(); await f.lead.wait(other.id);
    f.lead.respondToPlan({ id: f.project.id, agentId: f.agent.id, planId: plan.planId, revision: 1, accepted: true });
    await f.lead.wait(f.agent.id);
  } finally { await f.close(); }
});

test('BUG-0017：500 条事件边界外仍按最新持久化状态显示人工请求和方案', async () => {
  const f = await fixture(new FakeRuntime());
  try {
    const run = f.store.agents.startTurn(f.project.id, f.agent.id, '等待人工', null);
    const oldRequest = { requestId: randomUUID(), kind: 'input' as const, prompt: '旧请求', options: [] };
    f.store.agents.event(f.project.id, f.agent.id, run.id, { kind: 'status', text: '旧请求', exitCode: null,
      interaction: { requestId: oldRequest.requestId, phase: 'requested', request: oldRequest, answer: null, reason: null } });
    for (let index = 0; index < 499; index++) {
      f.store.agents.event(f.project.id, f.agent.id, run.id, { kind: 'status', text: `历史 ${index}`, exitCode: null });
    }
    f.store.agents.event(f.project.id, f.agent.id, run.id, { kind: 'status', text: '旧请求已回答', exitCode: null,
      interaction: { requestId: oldRequest.requestId, phase: 'answered', request: oldRequest, answer: { text: '旧答案' }, reason: null } });
    const currentRequest = { requestId: randomUUID(), kind: 'confirmation' as const, prompt: '当前请求', options: [] };
    f.store.agents.event(f.project.id, f.agent.id, run.id, { kind: 'status', text: '当前请求', exitCode: null,
      interaction: { requestId: currentRequest.requestId, phase: 'requested', request: currentRequest, answer: null, reason: null } });
    const plan = { planId: randomUUID(), revision: 1, change: 'initial' as const, summary: '当前方案',
      details: '等待确认。', reason: '新事实', basis: '当前页面', phase: 'proposed' as const };
    f.store.agents.event(f.project.id, f.agent.id, run.id, { kind: 'change', text: '当前方案', exitCode: null, plan });

    const task = f.lead.inspect(f.project.id).tasks[0]!;
    assert.equal(task.pendingRequest?.requestId, currentRequest.requestId);
    assert.equal(task.pendingPlan?.planId, plan.planId);
  } finally { await f.close(); }
});

test('BUG-0018：重启后持久化人工请求和方案保持可见，显式响应后恢复同一任务', async () => {
  const f = await fixture(new FakeRuntime());
  const other = f.lead.createAgent({ id: f.project.id, title: '待确认方案' });
  const request = { requestId: randomUUID(), kind: 'input' as const, prompt: '恢复后补充范围', options: [] };
  const plan = { planId: randomUUID(), revision: 1, change: 'initial' as const, summary: '恢复后确认方案',
    details: '确认后继续。', reason: '重启前等待', basis: '已保存状态', phase: 'proposed' as const };
  const requestRun = f.store.agents.startTurn(f.project.id, f.agent.id, '原请求任务', null);
  const planRun = f.store.agents.startTurn(f.project.id, other.id, '原方案任务', null);
  f.store.agents.event(f.project.id, f.agent.id, requestRun.id, { kind: 'status', text: '等待人工', exitCode: null,
    interaction: { requestId: request.requestId, phase: 'requested', request, answer: null, reason: null } });
  f.store.agents.event(f.project.id, other.id, planRun.id, { kind: 'change', text: '等待方案', exitCode: null, plan });

  const seen: string[] = [];
  const runtime = new FakeRuntime(async turn => { seen.push(turn.text); return { text: '恢复完成' }; });
  const recovered = new Workbench({ store: f.store, agent: runtime, directory: join(f.root, 'data'), settings });
  try {
    await recovered.recover();
    const detail = recovered.inspect(f.project.id);
    assert.equal(detail.tasks.find(task => task.id === f.agent.id)?.pendingRequest?.requestId, request.requestId);
    assert.equal(detail.tasks.find(task => task.id === other.id)?.pendingPlan?.planId, plan.planId);

    recovered.respondToRequest({ id: f.project.id, agentId: f.agent.id, requestId: request.requestId, answer: { text: '公开页面' } });
    await recovered.wait(f.agent.id);
    recovered.respondToPlan({ id: f.project.id, agentId: other.id, planId: plan.planId, revision: 1, accepted: true });
    await recovered.wait(other.id);

    assert.equal(recovered.inspect(f.project.id).tasks.find(task => task.id === f.agent.id)?.pendingRequest, null);
    assert.equal(recovered.inspect(f.project.id).tasks.find(task => task.id === other.id)?.pendingPlan, null);
    assert.equal(seen.length, 2);
    assert.match(seen[0]!, /恢复|人工|公开页面/);
    assert.match(seen[1]!, /恢复|方案|确认/);
  } finally { await recovered.shutdown(); await f.close(); }
});

test('BUG-0018：恢复 turn 无法建立时不消费持久化人工请求', async () => {
  const f = await fixture(new FakeRuntime());
  const request = { requestId: randomUUID(), kind: 'input' as const, prompt: '失败后仍应待处理', options: [] };
  const run = f.store.agents.startTurn(f.project.id, f.agent.id, '原请求任务', null);
  f.store.agents.event(f.project.id, f.agent.id, run.id, { kind: 'status', text: '等待人工', exitCode: null,
    interaction: { requestId: request.requestId, phase: 'requested', request, answer: null, reason: null } });
  f.store.agents.finishTurn(f.project.id, f.agent.id, run.id, 'interrupted', null, '模拟应用重启');

  const runtime = new FakeRuntime(); runtime.failOpen = new Error('合成恢复启动失败');
  const recovered = new Workbench({ store: f.store, agent: runtime, directory: join(f.root, 'data'), settings });
  try {
    assert.throws(() => recovered.respondToRequest({ id: f.project.id, agentId: f.agent.id, requestId: request.requestId,
      answer: { text: '公开页面' } }), /合成恢复启动失败/);
    assert.equal(recovered.inspect(f.project.id).tasks.find(task => task.id === f.agent.id)?.pendingRequest?.requestId, request.requestId);
    assert.equal(f.store.agents.pending(f.project.id).some(event => event.interaction?.phase === 'answered'), false);
  } finally { await recovered.shutdown(); await f.close(); }
});

test('取消等待中的人工请求后不得再响应', async () => {
  const request = { requestId: randomUUID(), kind: 'confirmation' as const, prompt: '是否提交？', options: [] };
  const runtime = new FakeRuntime(async turn => {
    await turn.onPeerAction({ kind: 'user_input', request });
    return { text: '不应成功' };
  });
  const f = await fixture(runtime);
  try {
    f.lead.sendMessage({ id: f.project.id, agentId: f.agent.id, text: '开始' }); await tick();
    f.lead.cancel(f.project.id, f.agent.id); await f.lead.wait(f.agent.id);
    assert.throws(() => f.lead.respondToRequest({ id: f.project.id, agentId: f.agent.id, requestId: request.requestId,
      answer: { confirmed: true } }), /请求/);
    assert.ok(f.lead.events(f.project.id, 0).some(event => event.interaction?.phase === 'cancelled'));
  } finally { await f.close(); }
});

test('暂停等待实际停止后才能介入，介入沿用原任务新 turn', async () => {
  let calls = 0; const seen: string[] = [];
  const runtime = new FakeRuntime(async turn => {
    seen.push(turn.text); calls++;
    if (calls === 1) return new Promise((_, reject) => turn.signal.addEventListener('abort', () => reject(new Error('已停止')), { once: true }));
    return { text: '简单调整已直接执行' };
  });
  const f = await fixture(runtime);
  try {
    f.lead.sendMessage({ id: f.project.id, agentId: f.agent.id, text: '原任务' }); await tick();
    await f.lead.pauseAgent(f.project.id, f.agent.id);
    assert.equal(f.lead.detail(f.project.id, f.agent.id).runs[0]?.status, 'cancelled');
    f.lead.intervene({ id: f.project.id, agentId: f.agent.id, text: '这里读错了，重新核对' }); await f.lead.wait(f.agent.id);
    assert.equal(seen.length, 2); assert.match(seen[1]!, /介入/); assert.match(seen[1]!, /重新核对/);
    assert.equal(f.lead.detail(f.project.id, f.agent.id).messages.at(-1)?.text, '简单调整已直接执行');
    assert.equal(f.runtime.opens.length, 1);
  } finally { await f.close(); }
});

test('截图只允许读取当前任务已登记 PNG，拒绝跨身份、逃逸、伪造和超限文件', async () => {
  const f = await fixture(new FakeRuntime()); const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
  const workspace = join(f.root, 'data', 'agents', f.agent.id, 'browser'); await mkdir(workspace, { recursive: true });
  try {
    await writeFile(join(workspace, 'shot.png'), png);
    const run = f.store.agents.startTurn(f.project.id, f.agent.id, '截图', null);
    const event = { kind: 'change' as const, text: '完成', exitCode: 0, browser: { executionId: randomUUID(), workerId: f.agent.id,
      session: 'acceptance', phase: 'finished' as const, outcome: 'completed' as const, screenshots: ['shot.png'], truncated: false } };
    f.store.agents.event(f.project.id, f.agent.id, run.id, event);
    const eventId = f.store.agents.events(f.project.id, 0)[0]!.id;
    assert.match(await f.lead.readScreenshot({ id: f.project.id, agentId: f.agent.id, eventId, path: 'shot.png' }), /^data:image\/png;base64,/);
    for (const path of ['missing.png', '../outside.png', '/tmp/outside.png']) {
      await assert.rejects(f.lead.readScreenshot({ id: f.project.id, agentId: f.agent.id, eventId, path }), /截图|路径/);
    }
    const other = f.lead.createAgent({ id: f.project.id, title: '其他任务' });
    await assert.rejects(f.lead.readScreenshot({ id: f.project.id, agentId: other.id, eventId, path: 'shot.png' }), /截图|任务/);

    await writeFile(join(workspace, 'bad.png'), 'not a png');
    const badEvent = { ...event, browser: { ...event.browser, screenshots: ['bad.png'] } };
    f.store.agents.event(f.project.id, f.agent.id, run.id, badEvent);
    const badId = f.store.agents.events(f.project.id, 0).at(-1)!.id;
    await assert.rejects(f.lead.readScreenshot({ id: f.project.id, agentId: f.agent.id, eventId: badId, path: 'bad.png' }), /PNG/);

    const outside = join(f.root, 'outside.png'); await writeFile(outside, png); await symlink(outside, join(workspace, 'link.png'));
    const linkEvent = { ...event, browser: { ...event.browser, screenshots: ['link.png'] } };
    f.store.agents.event(f.project.id, f.agent.id, run.id, linkEvent);
    const linkId = f.store.agents.events(f.project.id, 0).at(-1)!.id;
    await assert.rejects(f.lead.readScreenshot({ id: f.project.id, agentId: f.agent.id, eventId: linkId, path: 'link.png' }), /路径|工作区/);

    const large = join(workspace, 'large.png'); await writeFile(large, Buffer.alloc(10 * 1024 * 1024 + 1, 1));
    const largeEvent = { ...event, browser: { ...event.browser, screenshots: ['large.png'] } };
    f.store.agents.event(f.project.id, f.agent.id, run.id, largeEvent);
    const largeId = f.store.agents.events(f.project.id, 0).at(-1)!.id;
    await assert.rejects(f.lead.readScreenshot({ id: f.project.id, agentId: f.agent.id, eventId: largeId, path: 'large.png' }), /10|大小|超限/);
  } finally { await f.close(); }
});

test('工作区群聊最多保留最新 500 条，任务隔离且不丢最新状态', async () => {
  const f = await fixture(new FakeRuntime());
  try {
    for (let index = 0; index < 251; index++) {
      const run = f.store.agents.startTurn(f.project.id, f.agent.id, `问题 ${index}`, null);
      f.store.agents.finishTurn(f.project.id, f.agent.id, run.id, 'succeeded', `回答 ${index}`, null);
    }
    const spare = await f.lead.addProject({ path: f.root });
    const isolated = f.store.agents.create({ ...f.store.agents.get(f.project.id, f.agent.id), id: randomUUID(), projectId: spare.id, title: '其他项目任务' });
    const run = f.store.agents.startTurn(spare.id, isolated.id, '不应出现', null);
    f.store.agents.finishTurn(spare.id, isolated.id, run.id, 'succeeded', '其他项目回复', null);

    const detail = f.lead.inspect(f.project.id);
    assert.equal(detail.conversation.length, 500);
    assert.equal(detail.conversation[0]?.text, '问题 1');
    assert.equal(detail.conversation.at(-1)?.text, '回答 250');
    assert.equal(detail.conversation.some(message => message.taskId === isolated.id), false);
    assert.equal(detail.tasks.length, 1);
    assert.equal(detail.tasks[0]?.latestRun?.result, '回答 250');
  } finally { await f.close(); }
});
