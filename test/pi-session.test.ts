import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { fauxProvider, fauxAssistantMessage, fauxToolCall } from '@earendil-works/pi-ai';
import type { JsonObject } from '@earendil-works/pi-ai';
import { createPiRuntime } from '../src/pi-agent.ts';
import { openPiSession } from '../src/pi-session.ts';
import { SessionManager } from '@earendil-works/pi-coding-agent';
import type { AgentOpen, PeerResult } from '../src/agent-contract.ts';
import { browserExecutionSchema, workerId } from '../src/worker-runtime.ts';
import type { BrowserWorker } from '../src/worker-runtime.ts';
import type { AgentEvent } from '../src/domain.ts';
import { residentOutputSchema } from '../src/agent-protocol.ts';

const call = (name: string, args: JsonObject) => fauxAssistantMessage(fauxToolCall(name, args), { stopReason: 'toolUse' });
async function fixture(providerOptions?: Parameters<typeof fauxProvider>[0]) {
  const root = await mkdtemp(join(tmpdir(), 'goallead-session-'));
  const cwd = join(root, 'repo'); const directory = join(root, 'pi');
  await mkdir(cwd); await writeFile(join(cwd, 'rule.js'), 'export const valid = true;\n');
  const runtime = await createPiRuntime(directory); const faux = fauxProvider(providerOptions);
  runtime.registerNativeProvider(faux.provider); await runtime.refresh({ allowNetwork: false });
  const input: AgentOpen = { agentId: randomUUID(), cwd, directory, sessionDirectory: join(root, 'sessions'),
    sessionFile: null, instructions: '分析需求', settings: { provider: 'faux', model: 'faux-1', thinkingLevel: 'medium', timeoutMinutes: 5, maxTurns: 16 } };
  const noPeers = async (): Promise<PeerResult> => { throw new Error('unexpected peer request'); };
  const runInput = (text: string) => ({ text, signal: new AbortController().signal, onEvent: () => {} });
  return { root, input, runtime, faux, noPeers, runInput, clean: () => rm(root, { recursive: true, force: true }) };
}

test('显式配置限制工具、按需加载已绑定技能并允许受控委派', async () => {
  const f = await fixture(), definitionId = randomUUID(), child = randomUUID();
  const requested: unknown[] = [];
  try {
    const session = await openPiSession({ ...f.input, definitionId, role: 'manager', toolIds: ['delegate'], skillIds: ['planning'] }, async action => {
      requested.push(action);
      return { kind: 'reply', agentId: child, runId: randomUUID(), text: '领域结论' };
    }, f.runtime);
    f.faux.setResponses([
      context => {
        const names = context.messages.flatMap(message => message.role === 'system' ? message.toolsAdded?.map(tool => tool.name) ?? [] : []);
        assert.deepEqual(names.sort(), ['list_agents', 'load_skill', 'request_agent', 'request_user_input', 'submit_plan']);
        assert.match(JSON.stringify(context), /Manager|协调/);
        return call('load_skill', { skillId: 'planning' });
      },
      context => { assert.match(JSON.stringify(context), /关键|方案/); return call('request_agent', { definitionId, message: '独立核对' }); },
      context => { assert.match(JSON.stringify(context), /领域结论/); return fauxAssistantMessage('协调完成'); },
    ]);
    assert.equal((await session.run(f.runInput('需要独立核对'))).text, '协调完成');
    assert.deepEqual(requested, [{ kind: 'delegate', definitionId, message: '独立核对' }]);
    await session.close();
    await assert.rejects(openPiSession({ ...f.input, role: 'manager', toolIds: ['browser'] }, f.noPeers, f.runtime));
    await assert.rejects(openPiSession({ ...f.input, role: 'specialist', toolIds: ['delegate'] }, f.noPeers, f.runtime));
  } finally { await f.clean(); }
});

test('实际SDK用量按entry发送一次，重开补历史，失败仍结算且不累计重复', async () => {
  const f = await fixture();
  const message = (text: string, failed = false) => ({ ...fauxAssistantMessage(text, failed ? { stopReason: 'error', errorMessage: 'controlled failure' } : {}),
    usage: { input: 10, output: 3, cacheRead: 2, cacheWrite: 1, totalTokens: 16,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } } });
  try {
    let session = await openPiSession(f.input, f.noPeers, f.runtime);
    const events: AgentEvent[] = [];
    f.faux.setResponses([message('完成')]);
    await session.run({ ...f.runInput('第一轮'), onEvent: event => events.push(event) });
    const usage = events.filter(event => event.usage);
    assert.equal(usage.length, 1);
    const firstRecorded = SessionManager.open(session.sessionFile, f.input.sessionDirectory).getEntries()
      .find(entry => entry.type === 'message' && entry.message.role === 'assistant');
    assert.ok(firstRecorded?.type === 'message' && firstRecorded.message.role === 'assistant');
    assert.equal(usage[0]!.usage!.entryId, firstRecorded.id);
    assert.equal(usage[0]!.usage!.totalTokens, firstRecorded.message.usage.totalTokens);
    assert.equal(usage[0]!.usageHistorical, undefined);
    residentOutputSchema.parse({ kind: 'agent_event', runId: randomUUID(), event: usage[0] });
    f.faux.setResponses([message('失败', true)]);
    await assert.rejects(session.run({ ...f.runInput('第二轮失败'), onEvent: event => events.push(event) }), /失败/);
    assert.equal(events.filter(event => event.usage).length, 2);
    const file = session.sessionFile; await session.close();
    const manager = SessionManager.open(file, f.input.sessionDirectory);
    const warm = manager.appendUsage('cache_warm', 'faux', 'faux-1', {
      input: 4, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 4,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    });
    session = await openPiSession({ ...f.input, sessionFile: file }, f.noPeers, f.runtime);
    const restored: AgentEvent[] = [];
    f.faux.setResponses([message('继续完成')]);
    await session.run({ ...f.runInput('继续'), onEvent: event => restored.push(event) });
    assert.equal(restored.filter(event => event.usageHistorical).length, 3);
    assert.ok(restored.some(event => event.usage?.entryId === warm.id && event.usageHistorical));
    assert.equal(new Set(restored.filter(event => event.usage).map(event => event.usage!.entryId)).size, 4);
    assert.equal(restored.filter(event => event.usage && !event.usageHistorical).length, 1);
    await session.close();
  } finally { await f.clean(); }
});

test('文本事件达到上限后仍结算实际SDK用量', async () => {
  const f = await fixture({ tokenSize: { min: 1, max: 1 } });
  try {
    const session = await openPiSession(f.input, f.noPeers, f.runtime);
    const events: AgentEvent[] = [], text = '测试'.repeat(10000);
    f.faux.setResponses([fauxAssistantMessage(text)]);
    assert.equal((await session.run({ ...f.runInput('长回复'), onEvent: event => events.push(event) })).text, text);
    assert.ok(events.filter(event => event.kind === 'message').length < 3000);
    assert.ok(events.filter(event => event.kind === 'message').length > 2900);
    assert.equal(events.filter(event => event.usage).length, 1);
    await session.close();
  } finally { await f.clean(); }
});

test('resident SDK session retains actual context between turns and explicit file restart', async () => {
  const f = await fixture();
  try {
    let session = await openPiSession(f.input, f.noPeers, f.runtime);
    assert.equal(JSON.parse((await readFile(session.sessionFile, 'utf8')).split('\n')[0]!).id, f.input.agentId);
    f.faux.setResponses([fauxAssistantMessage('已记住项目代号：星河。')]);
    await session.run(f.runInput('项目代号是星河，请记住。'));
    f.faux.setResponses([context => {
      assert.ok(JSON.stringify(context).includes('项目代号是星河'));
      assert.ok(JSON.stringify(context).includes('已记住项目代号'));
      return fauxAssistantMessage('第二轮仍是星河。');
    }]);
    assert.equal((await session.run(f.runInput('继续分析'))).text, '第二轮仍是星河。');
    const sessionFile = session.sessionFile; await session.close();
    session = await openPiSession({ ...f.input, sessionFile }, f.noPeers, f.runtime);
    assert.equal(session.sessionFile, sessionFile);
    f.faux.setResponses([context => {
      assert.ok(JSON.stringify(context).includes('第二轮仍是星河'));
      return fauxAssistantMessage('重启后仍记得星河。');
    }]);
    assert.equal((await session.run(f.runInput('重启后继续'))).text, '重启后仍记得星河。');
    await session.close();
  } finally { await f.clean(); }
});

test('SDK cache warming usage entries remain valid across Agent restart', async () => {
  const f = await fixture();
  try {
    let session = await openPiSession(f.input, f.noPeers, f.runtime);
    f.faux.setResponses([fauxAssistantMessage('第一次回复。')]);
    await session.run(f.runInput('开始对话'));
    const sessionFile = session.sessionFile;
    await session.close();

    const manager = SessionManager.open(sessionFile, f.input.sessionDirectory);
    manager.appendUsage('cache_warm', 'faux', 'faux-1', {
      input: 100, output: 0, cacheRead: 0, cacheWrite: 100, totalTokens: 100,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    }, 'controlled SDK cache warm');

    session = await openPiSession({ ...f.input, sessionFile }, f.noPeers, f.runtime);
    f.faux.setResponses([fauxAssistantMessage('重启后继续。')]);
    assert.equal((await session.run(f.runInput('继续'))).text, '重启后继续。');
    await session.close();
  } finally { await f.clean(); }
});

test('product session exposes repository and browser tools without peer worker capabilities', async () => {
  const f = await fixture(); let peerCalls = 0;
  try {
    const session = await openPiSession(f.input, async () => { peerCalls++; throw new Error('不应调用同行'); }, f.runtime);
    f.faux.setResponses([
      context => {
        const names = context.messages.flatMap(message => message.role === 'system' ? message.toolsAdded?.map(tool => tool.name) ?? [] : []);
        assert.deepEqual(names.sort(), ['browser_exec', 'list_repo', 'read_repo', 'request_user_input', 'search_repo', 'submit_plan']);
        return call('read_repo', { path: 'rule.js', startLine: 1, endLine: 1 });
      },
      context => {
        assert.ok(JSON.stringify(context).includes('export const valid = true'));
        return fauxAssistantMessage('仓库工具仍可使用。');
      },
    ]);
    assert.equal((await session.run(f.runInput('读取仓库'))).text, '仓库工具仍可使用。');
    assert.equal(peerCalls, 0);
    await session.close();
  } finally { await f.clean(); }
});

test('BUG-0029：输入请求策略到达模型上下文，提问通过有身份的待办等待并继续', async () => {
  const f = await fixture();
  let answer!: (result: PeerResult) => void;
  let requested: Extract<import('../src/agent-contract.ts').PeerAction, { kind: 'user_input' }> | undefined;
  let calls = 0, settled = false;
  const session = await openPiSession(f.input, async action => {
    assert.equal(action.kind, 'user_input');
    if (action.kind !== 'user_input') throw new Error('unexpected plan');
    requested = action;
    return new Promise(resolve => { answer = resolve; });
  }, f.runtime);
  try {
    f.faux.setResponses([context => {
      calls++;
      const system = context.messages.filter(message => message.role === 'system');
      const prompt = JSON.stringify(system.map(message => message.sections));
      assert.match(prompt, /普通聊天提问不能代替/);
      assert.doesNotMatch(prompt, /直接用纯文本回复；/);
      const tool = system.flatMap(message => message.toolsAdded ?? []).find(tool => tool.name === 'request_user_input');
      assert.match(tool?.description ?? '', /kind="input"/);
      return call('request_user_input', { kind: 'input', prompt: '请填写需要收集的资料范围' });
    }, context => {
      calls++;
      assert.ok(JSON.stringify(context).includes('只收集公开价格'));
      return fauxAssistantMessage('已收到范围。');
    }]);
    const result = session.run(f.runInput('先让我填写需要收集的资料范围，收到回答前不要执行任何操作。'));
    void result.then(() => { settled = true; }, () => { settled = true; });
    for (let attempt = 0; attempt < 100 && !requested && !settled; attempt++) await new Promise(resolve => setTimeout(resolve, 5));
    assert.ok(requested, '应生成结构化输入请求');
    assert.equal(calls, 1); assert.equal(settled, false);
    answer({ kind: 'user_input', requestId: requested.request.requestId, answer: { text: '只收集公开价格' } });
    assert.equal((await result).text, '已收到范围。');
    assert.equal(calls, 2);
  } finally { await session.close(); await f.clean(); }
});

test('plan and human request tools generate stable identities, revisions and structured events', async () => {
  const f = await fixture(); const actions: Array<Record<string, unknown>> = [];
  try {
    const session = await openPiSession(f.input, async raw => {
      const action = raw as Record<string, unknown>; actions.push(action);
      if (action.kind === 'plan') {
        const plan = action.plan as { planId: string; revision: number };
        return { kind: 'plan', planId: plan.planId, revision: plan.revision, accepted: true };
      }
      const request = action.request as { requestId: string };
      return { kind: 'user_input', requestId: request.requestId, answer: { confirmed: true } };
    }, f.runtime);
    const events: Array<Record<string, unknown>> = [];
    f.faux.setResponses([
      call('submit_plan', { change: 'initial', summary: '先读取公开价格', details: '读取三个套餐，整理结果后再确认。', reason: '任务需要先核对范围', basis: '用户目标与当前公开页面' }),
      call('request_user_input', { kind: 'confirmation', prompt: '是否提交整理结果？', options: [] }),
      call('submit_plan', { change: 'minor', summary: '补充核对专业版', details: '增加专业版价格复核。', reason: '页面出现多个价格区域', basis: '最新页面内容' }),
      context => { assert.ok(JSON.stringify(context).includes('requestId')); return fauxAssistantMessage('已按最新情况继续。'); },
    ]);
    await session.run({ ...f.runInput('开始任务'), onEvent: event => events.push(event as unknown as Record<string, unknown>) });
    assert.equal(actions.length, 3);
    const firstPlan = actions[0]?.plan as { planId: string; revision: number };
    const secondPlan = actions[2]?.plan as { planId: string; revision: number };
    assert.equal(secondPlan.planId, firstPlan.planId); assert.equal(firstPlan.revision, 1); assert.equal(secondPlan.revision, 2);
    assert.ok(events.some(event => event.plan));
    assert.ok(events.some(event => event.interaction));
    await session.close();
  } finally { await f.clean(); }
});

test('动态问题由真实SDK工具校验并传递，答案按问题身份返回且非法定义不产生待办', async () => {
  const f = await fixture();
  const questions = [{ id: 'purpose', prompt: '主要用于什么场景？', required: true, placeholder: '也可自由补充用途', options: [
    { id: 'commute', label: '通勤', description: '与你提到的地铁场景一致', recommended: true },
    { id: 'office', label: '办公', description: '以办公会议为主', recommended: false },
  ] }];
  let requests = 0;
  const events: import('../src/domain.ts').AgentEvent[] = [];
  const session = await openPiSession(f.input, async action => {
    assert.equal(action.kind, 'user_input');
    if (action.kind !== 'user_input') throw new Error('unexpected plan');
    assert.equal(action.request.kind, 'questions');
    if (action.request.kind !== 'questions') throw new Error('unexpected request');
    assert.deepEqual(action.request.questions, questions); requests++;
    return { kind: 'user_input', requestId: action.request.requestId,
      answer: { answers: [{ questionId: 'purpose', optionId: 'commute', text: '每天地铁两小时' }] } };
  }, f.runtime);
  try {
    f.faux.setResponses([call('request_user_input', { kind: 'questions', prompt: '补充耳机要求', questions }), context => {
      const transcript = JSON.stringify(context);
      assert.ok(transcript.includes('每天地铁两小时')); assert.ok(transcript.includes('questionId'));
      return fauxAssistantMessage('已按当前任务记录用途。');
    }]);
    await session.run({ ...f.runInput('帮我对比适合通勤的耳机，先给我一些选择'), onEvent: event => events.push(event) });
    assert.equal(requests, 1);
    assert.equal(events.filter(event => event.interaction?.phase === 'requested').length, 1);
    f.faux.setResponses([call('request_user_input', { kind: 'questions', prompt: '重复身份应拒绝', questions: [questions[0]!, questions[0]!] }),
      fauxAssistantMessage('问题定义无效，未创建待办。')]);
    await session.run({ ...f.runInput('测试非法定义'), onEvent: event => events.push(event) });
    assert.equal(requests, 1);
    assert.equal(events.filter(event => event.interaction?.phase === 'requested').length, 1);
  } finally { await session.close(); await f.clean(); }
});

test('持续澄清可混用开放题、选项、纠正和确认，再提交方案；人工回答更新执行额度', async () => {
  const f = await fixture();
  const requests: string[] = []; let plans = 0;
  const replies = [{ text: '比较降噪耳机，还没想好指标' },
    { answers: [{ questionId: 'use', optionId: 'commute' }] },
    { text: '纠正：预算改为1500元；比较续航和降噪，公开资料，带来源的表格' }, { confirmed: true }];
  const session = await openPiSession({ ...f.input, settings: { ...f.input.settings, maxTurns: 2 } }, async action => {
    if (action.kind === 'plan') {
      plans++; assert.equal(requests.length, 4);
      assert.match(action.plan.details, /1500元/);
      return { kind: 'plan', planId: action.plan.planId, revision: action.plan.revision, accepted: false };
    }
    assert.equal(action.kind, 'user_input');
    if (action.kind !== 'user_input') throw new Error('unexpected action');
    assert.equal(plans, 0); assert.ok(!requests.includes(action.request.requestId));
    requests.push(action.request.requestId);
    return { kind: 'user_input', requestId: action.request.requestId, answer: replies[requests.length - 1]! };
  }, f.runtime);
  try {
    f.faux.setResponses([
      context => {
        const system = JSON.stringify(context.messages.filter(message => message.role === 'system'));
        assert.match(system, /多轮/); assert.match(system, /不确定|没想好/);
        assert.doesNotMatch(system, /以选择为主|不能把所有问题默认做成文本框|无选项时必填/);
        return call('request_user_input', { kind: 'input', prompt: '你想比较什么？也可以举个例子，没想好可以先说用途。' });
      },
      context => {
        assert.ok(JSON.stringify(context).includes('还没想好指标'));
        return call('request_user_input', { kind: 'questions', prompt: '先明确场景和预算', questions: [
          { id: 'use', prompt: '主要场景？', required: true, options: [{ id: 'commute', label: '通勤' }, { id: 'office', label: '办公' }] },
          { id: 'budget', prompt: '大致预算？暂不确定也可以说明', required: true },
        ] });
      },
      context => {
        assert.ok(JSON.stringify(context).includes('commute'));
        return call('request_user_input', { kind: 'input', prompt: '目前确认通勤，预算还没明确；你希望怎样比较？也可纠正前面的理解。' });
      },
      context => {
        const text = JSON.stringify(context); assert.ok(text.includes('纠正：预算改为1500元'));
        return call('request_user_input', { kind: 'confirmation', prompt: '确认最新要求：通勤，1500元以内，比较续航和降噪，公开资料，带来源的表格；是否准确？' });
      },
      context => {
        const text = JSON.stringify(context); for (const known of ['比较降噪耳机，还没想好指标', 'commute', '纠正：预算改为1500元']) assert.ok(text.includes(known));
        return call('submit_plan', { change: 'initial', summary: '通勤降噪耳机对比方案', details: '1500元以内，按续航和降噪比较，公开资料，带来源表格。先确认候选，再逐项核对。', reason: '经过多轮澄清，用户已确认目标和约束', basis: '以用户最新纠正和确认回答为准' });
      },
      context => { assert.match(JSON.stringify(context), /accepted.*false/); return fauxAssistantMessage('方案未获同意，尚未执行；可继续讨论调整。'); },
    ]);
    const result = await session.run(f.runInput('帮我做个对比，需求还没想清楚，先帮我理清楚，不要操作网页。'));
    assert.match(result.text, /尚未执行/); assert.equal(requests.length, 4); assert.equal(plans, 1);
  } finally { await session.close(); await f.clean(); }
});

test('只有成功的人工回应补充额度，minor 和失败请求仍受自动循环上限约束', async () => {
  for (const mode of ['minor', 'failed-request']) {
    const f = await fixture(); let hostCalls = 0;
    const session = await openPiSession({ ...f.input, settings: { ...f.input.settings, maxTurns: 2 } }, async action => {
      hostCalls++;
      if (action.kind !== 'plan') throw new Error('人工请求未成功建立');
      return { kind: 'plan', planId: action.plan.planId, revision: action.plan.revision, accepted: true };
    }, f.runtime);
    const plan = { summary: '调整说明', details: '可逆调整', reason: '最新事实', basis: '受控用例' };
    try {
      if (mode === 'minor') {
        f.faux.setResponses([call('submit_plan', { ...plan, change: 'initial' }), fauxAssistantMessage('确认完毕')]);
        await session.run(f.runInput('建立方案')); hostCalls = 0;
      }
      const tool = mode === 'minor' ? call('submit_plan', { ...plan, change: 'minor' }) : call('request_user_input', { kind: 'input', prompt: '失败请求' });
      f.faux.setResponses([tool, tool, fauxAssistantMessage('不应接受超限结果')]);
      await assert.rejects(session.run(f.runInput('验证自动循环上限')), /轮数上限/);
      assert.equal(hostCalls, 2);
    } finally { await session.close(); await f.clean(); }
  }
});

test('BUG-0012: reopening the same session restores plan identity and revision', async () => {
  const f = await fixture(); const plans: Array<{ planId: string; revision: number; change: string }> = [];
  const host = async (action: Parameters<Parameters<typeof openPiSession>[1]>[0]) => {
    if (action.kind !== 'plan') throw new Error('本回归只处理方案');
    plans.push(action.plan);
    return { kind: 'plan' as const, planId: action.plan.planId, revision: action.plan.revision, accepted: true };
  };
  try {
    let session = await openPiSession(f.input, host, f.runtime);
    f.faux.setResponses([call('submit_plan', { change: 'initial', summary: '初始方案', details: '先读取页面。', reason: '开始任务', basis: '用户目标' }), fauxAssistantMessage('方案已确认。')]);
    await session.run(f.runInput('开始')); const sessionFile = session.sessionFile; await session.close();

    session = await openPiSession({ ...f.input, sessionFile }, host, f.runtime);
    f.faux.setResponses([call('submit_plan', { change: 'minor', summary: '小调整', details: '增加价格复核。', reason: '页面变化', basis: '最新页面' }), fauxAssistantMessage('已按原方案修订。')]);
    assert.equal((await session.run(f.runInput('继续'))).text, '已按原方案修订。');
    assert.equal(plans.length, 2); assert.equal(plans[1]?.planId, plans[0]?.planId); assert.deepEqual(plans.map(plan => [plan.change, plan.revision]), [['initial', 1], ['minor', 2]]);
    await session.close();
  } finally { await f.clean(); }
});

test('restore rejects malformed, foreign, missing, outside and symlink files without rewriting them', async () => {
  const f = await fixture();
  try {
    const session = await openPiSession(f.input, f.noPeers, f.runtime);
    const path = session.sessionFile; await session.close(); const original = await readFile(path, 'utf8');
    const badEntry = { type: 'model_change', id: 'bad', parentId: null, timestamp: new Date().toISOString() };
    for (const changed of [original + '{broken json\n', original + `${JSON.stringify(badEntry)}\n`, '', original.replace(f.input.agentId, randomUUID()),
      original.replace(f.input.cwd, join(f.root, 'other'))]) {
      await writeFile(path, changed);
      await assert.rejects(openPiSession({ ...f.input, sessionFile: path }, f.noPeers, f.runtime), /会话/);
      assert.equal(await readFile(path, 'utf8'), changed);
    }
    await writeFile(path, original);
    const link = join(f.input.sessionDirectory, 'linked.jsonl'); await symlink(path, link);
    await assert.rejects(openPiSession({ ...f.input, sessionFile: link }, f.noPeers, f.runtime), /会话/);
    const outside = join(f.root, 'outside.jsonl'); await writeFile(outside, original);
    await assert.rejects(openPiSession({ ...f.input, sessionFile: outside }, f.noPeers, f.runtime), /会话/);
    await assert.rejects(openPiSession({ ...f.input, sessionFile: join(f.input.sessionDirectory, 'missing.jsonl') }, f.noPeers, f.runtime), /会话/);
  } finally { await f.clean(); }
});

type SessionFixtureEntry = { type: string; message?: { role: string; content: Array<{ type: string; arguments?: unknown; [key: string]: unknown }> | string } };
function fixtureMessage(entry: SessionFixtureEntry) {
  if (!entry.message) throw new Error('expected SDK message entry');
  return entry.message;
}

test('restore rejects malformed SDK message content without rewriting the original session', async () => {
  const f = await fixture();
  try {
    let session = await openPiSession(f.input, async () => ({ kind: 'agents', agents: [] }), f.runtime);
    f.faux.setResponses([call('read_repo', { path: 'rule.js', startLine: 1, endLine: 1 }), fauxAssistantMessage('保留的上下文。')]);
    await session.run(f.runInput('请保留这段上下文。'));
    const path = session.sessionFile;
    await session.close();
    const original = await readFile(path, 'utf8');
    const corruptions: Array<(entries: SessionFixtureEntry[]) => void> = [
      (entries: SessionFixtureEntry[]) => {
        const userEntry = entries.find(entry => entry.type === 'message' && fixtureMessage(entry).role === 'user');
        assert.ok(userEntry);
        fixtureMessage(userEntry).content = [{ type: 'text' }];
      },
      (entries: SessionFixtureEntry[]) => {
        const toolCallEntry = entries.find(entry => {
          if (entry.type !== 'message' || fixtureMessage(entry).role !== 'assistant') return false;
          const content = fixtureMessage(entry).content;
          return Array.isArray(content) && content.some(block => block.type === 'toolCall');
        });
        assert.ok(toolCallEntry, 'SDK should persist the tool call produced by this turn');
        const content = fixtureMessage(toolCallEntry).content;
        assert.ok(Array.isArray(content));
        const toolCallBlock = content.find(block => block.type === 'toolCall');
        assert.ok(toolCallBlock);
        delete toolCallBlock.arguments;
      },
    ];
    for (const corrupt of corruptions) {
      const entries = original.trimEnd().split('\n').map(line => JSON.parse(line) as SessionFixtureEntry);
      corrupt(entries);
      const damaged = `${entries.map(entry => JSON.stringify(entry)).join('\n')}\n`;
      await writeFile(path, damaged);
      await assert.rejects(openPiSession({ ...f.input, sessionFile: path }, f.noPeers, f.runtime), /会话文件缺失、损坏或归属不符/);
      assert.equal(await readFile(path, 'utf8'), damaged);
    }

    await writeFile(path, original);
    session = await openPiSession({ ...f.input, sessionFile: path }, f.noPeers, f.runtime);
    f.faux.setResponses([fauxAssistantMessage('合法的工具调用记录仍可恢复。')]);
    assert.equal((await session.run(f.runInput('继续对话'))).text, '合法的工具调用记录仍可恢复。');
    await session.close();
  } finally { await f.clean(); }
});

test('BUG-0065: an empty final answer cannot reuse text from an earlier tool call', async () => {
  const f = await fixture();
  const session = await openPiSession(f.input, async () => ({ kind: 'agents', agents: [] }), f.runtime);
  try {
    for (const final of ['', '   \n']) {
      f.faux.setResponses([
        fauxAssistantMessage([{ type: 'text', text: '准备读取仓库。' }, fauxToolCall('read_repo', { path: 'rule.js', startLine: 1, endLine: 1 })], { stopReason: 'toolUse' }),
        fauxAssistantMessage(final),
      ]);
      await assert.rejects(session.run(f.runInput('查看同行并给出最终答案')), /没有返回有效回复/);
    }
    f.faux.setResponses([
      fauxAssistantMessage([{ type: 'text', text: '准备再次读取。' }, fauxToolCall('read_repo', { path: 'rule.js', startLine: 1, endLine: 1 })], { stopReason: 'toolUse' }),
      fauxAssistantMessage('当前没有其他同行。'),
    ]);
    assert.equal((await session.run(f.runInput('重试查看同行'))).text, '当前没有其他同行。');
  } finally { await session.close(); await f.clean(); }
});

test('per-turn limit resets after a rejected tool loop and event subscribers do not leak across turns', async () => {
  const f = await fixture();
  try {
    const session = await openPiSession({ ...f.input, settings: { ...f.input.settings, maxTurns: 2 } },
      async () => ({ kind: 'agents', agents: [] }), f.runtime);
    f.faux.setResponses([call('read_repo', { path: 'rule.js', startLine: 1, endLine: 1 }), call('read_repo', { path: 'rule.js', startLine: 1, endLine: 1 }), fauxAssistantMessage('不得接受越界结果')]);
    const firstEvents: string[] = [];
    await assert.rejects(session.run({ ...f.runInput('循环请求'), onEvent: event => firstEvents.push(event.text) }), /轮数上限/);
    const count = firstEvents.length;
    f.faux.setResponses([fauxAssistantMessage('新一轮可正常回复')]);
    assert.equal((await session.run(f.runInput('继续'))).text, '新一轮可正常回复');
    assert.equal(firstEvents.length, count);
    await session.close();
  } finally { await f.clean(); }
});

test('cancel releases a pending browser tool without closing the resident session or accepting concurrent turns', async () => {
  const f = await fixture(); let notifyTool!: () => void;
  const toolStarted = new Promise<void>(resolve => { notifyTool = resolve; });
  let finish!: () => void;
  const worker: BrowserWorker = { id: workerId.parse(f.input.agentId),
    execute: async raw => { const { executionId } = browserExecutionSchema.parse(raw); notifyTool(); return new Promise(resolve => { finish = () => resolve({ executionId,
      outcome: 'cancelled', exitCode: null, stdout: '', stderr: '', screenshots: [], truncated: false, message: null }); }); },
    cancel: async () => finish(), close: async () => {} };
  try {
    const session = await openPiSession(f.input, f.noPeers, f.runtime, worker);
    f.faux.setResponses([call('browser_exec', { session: 'acceptance', code: 'print(1)' })]);
    const controller = new AbortController();
    const events: AgentEvent[] = [];
    const pending = session.run({ ...f.runInput('等待浏览器'), signal: controller.signal, onEvent: event => events.push(event) });
    await toolStarted;
    await assert.rejects(session.run(f.runInput('同时再发一条')), /正在处理/);
    controller.abort(); await assert.rejects(pending, /停止/);
    const recorded = SessionManager.open(session.sessionFile, f.input.sessionDirectory).getEntries()
      .filter(entry => entry.type === 'message' && entry.message.role === 'assistant').map(entry => entry.id);
    assert.ok(recorded.length > 0);
    assert.deepEqual(events.flatMap(event => event.usage ? [event.usage.entryId] : []).sort(), recorded.sort(), '取消前已落盘的模型调用逐条结算');
    f.faux.setResponses([fauxAssistantMessage('取消后还可以继续')]);
    assert.equal((await session.run(f.runInput('继续'))).text, '取消后还可以继续');
    await session.close();
    await assert.rejects(session.run(f.runInput('已关闭')), /已经关闭/);
  } finally { await f.clean(); }
});

test('browser identity injection never reaches the worker and repository reads remain available', async () => {
  const f = await fixture(); let invoked = 0;
  const worker: BrowserWorker = { id: workerId.parse(f.input.agentId),
    execute: async () => { invoked++; throw new Error('不应执行注入调用'); }, cancel: async () => {}, close: async () => {} };
  try {
    const session = await openPiSession(f.input, f.noPeers, f.runtime, worker);
    f.faux.setResponses([
      call('browser_exec', { session: 'acceptance', code: 'print(1)', workerId: randomUUID() }),
      call('read_repo', { path: 'rule.js', startLine: 1, endLine: 1 }),
      context => { assert.ok(JSON.stringify(context).includes('export const valid = true')); return fauxAssistantMessage('只读来源可用。'); },
    ]);
    assert.equal((await session.run(f.runInput('读取并检查身份'))).text, '只读来源可用。');
    assert.equal(invoked, 0); await session.close();
  } finally { await f.clean(); }
});
