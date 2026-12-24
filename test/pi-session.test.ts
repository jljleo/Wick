import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, rm, symlink, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { fauxProvider, fauxAssistantMessage, fauxText, fauxToolCall } from '@earendil-works/pi-ai';
import type { JsonObject, TranscriptContext } from '@earendil-works/pi-ai';
import { createHomeOrchestrationTools } from '../src/core/home-orchestration-tools.ts';
import { WEB_FETCH_PROMPT } from '../src/pi/pi-web-fetch.ts';
import { completePiJson, createPiRuntime } from '../src/pi/pi-agent.ts';
import { extractSpokenSummary } from '../src/voice/voice-summary.ts';
import { HOME_SYSTEM_PROMPT, openPiSession, TASK_SYSTEM_PROMPT } from '../src/pi/pi-session.ts';
import { SessionManager } from '@earendil-works/pi-coding-agent';
import type { AgentOpen, PeerAction, PeerResult } from '../src/core/agent-contract.ts';
import { UserError } from '../src/storage/domain.ts';
import type { AgentEvent } from '../src/storage/domain.ts';
import { residentOutputSchema } from '../src/core/agent-protocol.ts';
import { HOME_AGENT_TOOL_IDS, TASK_AGENT_TOOL_IDS } from '../src/storage/workspace-contract.ts';
import { readSavedSessionUsage } from '../src/storage/saved-session-usage.ts';
import { BUILTIN_SKILL_CATALOG } from '../src/pi/agent-skills.ts';

const call = (name: string, args: JsonObject) => fauxAssistantMessage(fauxToolCall(name, args), { stopReason: 'toolUse' });
const redPixel = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC';
const bluePixel = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgYPgPAAEDAQAIicLsAAAAAElFTkSuQmCC';
const image = (data: string) => ({ data, mimeType: 'image/png' as const });
const systemPromptOf = (context: TranscriptContext) => {
  const system = context.messages.find(message => message.role === 'system');
  if (!system) return '';
  if (typeof system.content === 'string' && system.content) return system.content;
  return Object.values(system.sections ?? {}).filter((value): value is string => typeof value === 'string').join('\n');
};
async function fixture(providerOptions?: Parameters<typeof fauxProvider>[0]) {
  const root = await mkdtemp(join(tmpdir(), 'goallead-session-'));
  const cwd = join(root, 'repo'); const directory = join(root, 'pi');
  await mkdir(cwd);
  const runtime = await createPiRuntime(directory); const faux = fauxProvider(providerOptions);
  runtime.registerNativeProvider(faux.provider); await runtime.refresh({ allowNetwork: false });
  const input: AgentOpen = { agentId: randomUUID(), cwd, directory, sessionDirectory: join(root, 'sessions'),
    sessionFile: null, instructions: '分析需求', settings: { provider: 'faux', model: 'faux-1', thinkingLevel: 'medium', timeoutMinutes: 5, maxTurns: 16 } };
  const noPeers = async (action: PeerAction): Promise<PeerResult> => {
    // load_skill is a capability proxy now; keep the fixture's read-only builtin answer.
    if (action.kind === 'capability' && action.capability === 'skill') {
      const skillId = (action.action as { skillId?: string } | null)?.skillId ?? '';
      const skill = BUILTIN_SKILL_CATALOG.find(item => item.id === skillId);
      if (skill) return {
        kind: 'capability', ok: true,
        data: { skillId: skill.id, name: skill.name, description: skill.description, content: skill.content, resources: [] },
      };
    }
    throw new Error('unexpected peer request');
  };
  const runInput = (text: string) => ({ text, signal: new AbortController().signal, onEvent: () => {} });
  return { root, input, runtime, faux, noPeers, runInput, clean: () => rm(root, { recursive: true, force: true }) };
}

test('completePiJson 返回资料改写文本和用量，取消时拒绝返回结果', async t => {
  const f = await fixture();
  t.after(f.clean);
  const input = { ...f.input.settings, systemPrompt: '仅输出替换文字', userPrompt: '周报的内容' };
  f.faux.setResponses([context => {
    assert.match(JSON.stringify(context), /仅输出替换文字/);
    assert.match(JSON.stringify(context), /周报的内容/);
    return fauxAssistantMessage('本周简报');
  }]);
  const result = await completePiJson(f.runtime, { ...input, signal: new AbortController().signal });
  assert.equal(result.rawText, '本周简报');
  assert.ok((result.usage?.totalTokens ?? 0) > 0);

  const controller = new AbortController();
  f.faux.setResponses([(_context, options) => new Promise((_resolve, reject) => {
    options?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
    controller.abort();
  })]);
  await assert.rejects(completePiJson(f.runtime, { ...input, signal: controller.signal }), /取消|aborted/i);
});

test('Home 把本轮 Codex 回执与核验直接交给用户，模型措辞不能伪造证据或污染下一轮', async () => {
  const f = await fixture();
  const externalSessionId = randomUUID();
  const dispatchId = randomUUID();
  const status = {
    externalSessionId, title: '修复按钮', projectPath: '/tmp/shop', lastKnownStatus: 'completed' as const,
    lastVerifiedTurnId: 't1', latestReceipt: { deliveryMode: 'started' as const, receiptState: 'completed' as const },
    verification: {
      requirements: ['修复按钮'], reportedItems: ['已修复，键盘也测过。'], verifiedItems: [
        '命令记录（协议）· echo 键盘测试通过 · 退出码 0', 'git diff 变更文件 · /Users/alex/shop/card.css',
        '测试通过（协议）· npm test · 退出码 0',
      ], unverifiedGaps: ['原始要求是否达成', '键盘操作', '不要在 /Users/alex/shop 执行 npm test'], needsUserDecision: ['是否需要进一步验证'],
      pendingNextTurnSupplements: [], read: false, wickTokens: 0 as const, externalTokens: null, followupId: null,
    },
  };
  const results: PeerResult[] = [
    { kind: 'external_dispatch', executor: 'Codex', userRawText: '修复按钮', projectPath: '/tmp/shop',
      externalSessionId, dispatchId, receiptState: 'unknown', deliveryMode: 'started',
      notice: 'Codex 交办回执 · 投递未确认，Wick 将尝试核对，请先勿重发 · ' + dispatchId },
    { kind: 'external_status', notice: '', sessions: [status] },
    { kind: 'external_status', notice: '', sessions: [{ ...status, verification: {
      ...status.verification, reportedItems: ['桌面能用。手机端尚未测试。访客登录失败，暂不可上线。'],
      verifiedItems: ['命令记录（协议）· npm test · 退出码 1', '单元测试通过（协议）· npm run test:unit · 退出码 0'],
      unverifiedGaps: ['测试通过记录'],
    } }] },
    { kind: 'external_status', notice: '', sessions: [{ ...status, verification: {
      ...status.verification, unverifiedGaps: ['原始要求是否达成'], verifiedItems: ['单元测试通过（协议）· npm run test:unit · 退出码 0',
        '接口未改动（git diff · 当前工作区接口文件）'],
    } }] },
    { kind: 'external_status', notice: '', sessions: [{ ...status, lastKnownStatus: 'unreachable',
      latestReceipt: { deliveryMode: 'queued_next_turn', receiptState: 'unknown' },
      previousVerification: status.verification, verification: undefined }] },
    { kind: 'external_open', result: { target: 'desktop' } },
  ];
  const session = await openPiSession({ ...f.input, role: 'home' }, async () => results.shift()!, f.runtime);
  try {
    const events: AgentEvent[] = [];
    async function ask(action: string, text: string) {
      f.faux.setResponses([
        () => action === 'dispatch'
          ? call('dispatch_tasks', { taskKind: 'development', tasks: [{ title: '按钮', prompt: '修复按钮' }] })
          : call('list_tasks', { externalAction: action }),
        () => fauxAssistantMessage('已经全部验证成功，沿用旧约束。'),
      ]);
      return (await session.run({ ...f.runInput(text), onEvent: event => events.push(event) })).text;
    }
    const receipt = await ask('dispatch', '让 Codex 修复按钮');
    assert.match(receipt, /投递未确认/);
    assert.doesNotMatch(receipt, /已交办|沿用/);
    const answer = await ask('status', '修好了吗？有没有改接口？键盘操作测试了吗？');
    assert.match(answer.split('\n')[0]!, /Codex 自报.*已修复/);
    assert.doesNotMatch(answer, /本轮已结束| · /);
    assert.match(answer, /Codex 自报/);
    assert.match(answer, /测试通过/);
    assert.match(answer, /card\.css/);
    assert.match(answer, /当前工作区.*card\.css/);
    assert.doesNotMatch(answer, /改动了 card\.css/);
    assert.match(answer, /接口.{0,8}未核实/);
    assert.match(answer, /键盘操作.{0,8}未核实/);
    assert.match(answer, /还需|尚需|待验证/);
    assert.doesNotMatch(answer, /已经全部|echo|接口未改动|git diff|Users|npm test|退出码/);
    assert.doesNotMatch(answer, /是否需要进一步验证|待决定|键盘操作验证记录/);
    assert.equal(answer.match(/键盘操作/g)?.length, 1);
    assert.match(answer, /限制.*未核实/);
    const spoken = extractSpokenSummary(answer);
    assert.match(spoken, /Codex 自报/);
    assert.match(spoken, /键盘操作.*未核实/);
    assert.match(spoken, /还需验证|待决定/);
    assert.ok(spoken.length <= 120);
    const partial = await ask('status', '测试过了吗？');
    assert.doesNotMatch(partial, /本轮已结束| · /);
    assert.match(partial, /单元测试通过/);
    assert.match(partial, /暂不可上线/);
    assert.match(partial, /手机端尚未测试/);
    assert.match(partial, /执行.*失败|步骤.*失败/);
    assert.doesNotMatch(partial, /npm |退出码|命令记录/);
    assert.match(extractSpokenSummary(partial), /失败/);
    assert.match(extractSpokenSummary(partial), /暂不可上线/);
    assert.match(extractSpokenSummary(partial), /手机端尚未测试/);
    const proven = await ask('status', '改接口了吗？单元测试过了吗？');
    assert.match(proven, /接口未改动.*当前工作区/);
    assert.doesNotMatch(proven, /git diff|npm run/);
    assert.match(proven, /单元测试通过/);
    assert.doesNotMatch(proven, /常规测试通过|键盘操作已通过/);
    const unknown = await ask('status', '现在呢');
    assert.match(unknown, /断连|断开/);
    assert.match(unknown, /投递未确认/);
    assert.doesNotMatch(unknown, /card\.css|已修复/);
    assert.match(await ask('open', '打开原始会话'), /已请求.*打开/);
    assert.ok(events.every(event => !event.text.includes('已经全部验证成功')));
    f.faux.setResponses([() => fauxAssistantMessage('新的普通回答')]);
    assert.equal((await session.run(f.runInput('另一个问题'))).text, '新的普通回答');
  } finally { await session.close(); await f.clean(); }
});

test('Wick 用自然短句交谈，后台按证据写报告，只在适合时给具体追问', () => {
  assert.match(HOME_SYSTEM_PROMPT, /自然.*短句/);
  assert.match(HOME_SYSTEM_PROMPT, /回执.*排队.*未确认/);
  assert.match(HOME_SYSTEM_PROMPT, /不.*套用.*报告/);
  assert.match(TASK_SYSTEM_PROMPT, /先.*结论.*证据.*未验证/);
  assert.match(TASK_SYSTEM_PROMPT, /表格/);
  assert.match(TASK_SYSTEM_PROMPT, /只提取.*字段.*不能.*因果/);
  assert.match(TASK_SYSTEM_PROMPT, /方位.*原文.*不.*补/);
  assert.match(TASK_SYSTEM_PROMPT, /位置.*连续.*未说明/);
  assert.match(TASK_SYSTEM_PROMPT, /追问.*未确认.*前提/);
  assert.match(TASK_SYSTEM_PROMPT, /用户的口吻.*动词/);
  assert.match(TASK_SYSTEM_PROMPT, /### 后续建议.*1～2.*28/);
  assert.match(TASK_SYSTEM_PROMPT, /严格格式.*不添加/);
  assert.doesNotMatch(HOME_SYSTEM_PROMPT, /### 后续建议/);
});

test('Home 对新开发请求明确传递开发工具顺位，普通任务不外发', () => {
  assert.match(HOME_SYSTEM_PROMPT, /开发任务.*dispatch_tasks.*taskKind=development/);
  assert.match(HOME_SYSTEM_PROMPT, /只读.*代码.*taskKind=development/);
  assert.match(HOME_SYSTEM_PROMPT, /非开发任务.*taskKind=general/);
  assert.match(HOME_SYSTEM_PROMPT, /非开发任务.*dispatch_tasks.*taskKind=general/);
  assert.match(HOME_SYSTEM_PROMPT, /附件.*授权目录/);
  assert.doesNotMatch(TASK_SYSTEM_PROMPT, /developerTool/);
});

test('共享抓取说明不指挥 Home 改代码，后台允许必要的授权和重新验证', () => {
  assert.doesNotMatch(WEB_FETCH_PROMPT, /fs_|修改项目|运行测试|浏览器工具/);
  assert.match(WEB_FETCH_PROMPT, /公网/);
  assert.doesNotMatch(TASK_SYSTEM_PROMPT, /保持零审批|只跑必要的一次/);
  assert.match(TASK_SYSTEM_PROMPT, /重新验证/);
  assert.match(TASK_SYSTEM_PROMPT, /本机地址.*request_user_input.*目录/);
  assert.match(TASK_SYSTEM_PROMPT, /fs_list.*审批.*确认/);
  assert.match(HOME_SYSTEM_PROMPT, /补充.*supplement/);
});

test('Home 查 Codex 结果时即使只用已有记录也要读取最新状态', () => {
  assert.match(HOME_SYSTEM_PROMPT, /已有记录.*list_tasks.*externalAction=status/);
});

test('交办说明区分执行者和回执，补充原会话也要区分排队和执行', () => {
  const tools = createHomeOrchestrationTools(async () => { throw new Error('unexpected invoke'); });
  for (const name of ['dispatch_tasks', 'list_tasks']) {
    const description = tools.find(tool => tool.name === name)!.description;
    assert.match(description, /receiptState/);
    assert.match(description, /failed.*失败/);
    assert.match(description, /unknown.*未确认/);
    assert.match(description, /queued.*下一轮/);
  }
});

test('Home 桌面提示词明确前台归属，不与后台 Task 角色冲突', () => {
  assert.match(HOME_SYSTEM_PROMPT, /桌面工具（仅 Home 前台）/);
  assert.doesNotMatch(HOME_SYSTEM_PROMPT, /桌面工具（仅后台任务）/);
  assert.doesNotMatch(TASK_SYSTEM_PROMPT, /桌面工具（仅 Home 前台）|桌面工具（仅后台任务）/);
});

test('Task 角色只暴露固定工具，系统提示词跨轮静态且可按需加载已绑定技能', async () => {
  const f = await fixture(); const requested: unknown[] = []; const systems: string[] = [];
  try {
    const session = await openPiSession(f.input, async action => {
      requested.push(action);
      if (action.kind === 'capability' && action.capability === 'skill') {
        return {
          kind: 'capability', ok: true,
          data: { skillId: 'research', name: '资料研究', content: '优先一手来源，交叉核对差异。', resources: [] },
        };
      }
      throw new Error('unexpected peer request');
    }, f.runtime);
    f.faux.setResponses([
      context => {
        systems.push(systemPromptOf(context));
        const names = context.messages.flatMap(message => message.role === 'system' ? message.toolsAdded?.map(tool => tool.name) ?? [] : []);
        assert.deepEqual(names.sort(), [...TASK_AGENT_TOOL_IDS].sort());
        assert.equal(names.some(name => name === 'list_tabs' || name.startsWith('desktop_')), false,
          'Task 会话绝不能装配浏览器或桌面操控工具');
        const serialized = JSON.stringify(context);
        assert.match(serialized, /Wick/);
        assert.doesNotMatch(serialized, /Browser Agent/);
        assert.doesNotMatch(serialized, /网页操作规则/);
        assert.match(serialized, /web_fetch/);
        return call('load_skill', { skillId: 'research' });
      },
      context => {
        systems.push(systemPromptOf(context));
        assert.match(JSON.stringify(context), /一手来源.*交叉核对/);
        return fauxAssistantMessage('研究技能已加载。');
      },
    ]);
    assert.equal((await session.run(f.runInput('读取研究技能'))).text, '研究技能已加载。');
    assert.equal(systems.length, 2);
    assert.ok(systems[0]?.startsWith(TASK_SYSTEM_PROMPT));
    assert.equal(systems[1], systems[0], '同一会话的系统提示词必须字节级静态');
    assert.deepEqual(requested, [{
      kind: 'capability', capability: 'skill', action: { skillId: 'research' },
    }]);
    await session.close();
    await assert.rejects(openPiSession({ ...f.input, unsupportedCapability: ['delegate'] } as unknown as AgentOpen, f.noPeers, f.runtime));
  } finally { await f.clean(); }
});

test('Task 会话按宿主下发的可信缓存注册 mcp__ 代理工具，Home 即使收到也不注册', async () => {
  const f = await fixture();
  const requested: PeerAction[] = [];
  const mcpTools = [
    { name: 'mcp__fixture__read_echo', description: '只读回声', parameters: { type: 'object', properties: { text: { type: 'string' } } } },
  ];
  try {
    const session = await openPiSession({ ...f.input, mcpTools }, async action => {
      requested.push(action);
      return { kind: 'capability', ok: true, data: { tool: 'read_echo', content: [{ type: 'text', text: 'read:x' }] } };
    }, f.runtime);
    f.faux.setResponses([
      context => {
        const names = context.messages.flatMap(message => message.role === 'system' ? message.toolsAdded?.map(tool => tool.name) ?? [] : []);
        assert.deepEqual(names.sort(), [...TASK_AGENT_TOOL_IDS, 'mcp__fixture__read_echo'].sort());
        return call('mcp__fixture__read_echo', { text: 'x' });
      },
      () => fauxAssistantMessage('已完成 MCP 调用。'),
    ]);
    assert.equal((await session.run(f.runInput('调用外部工具'))).text, '已完成 MCP 调用。');
    assert.deepEqual(requested, [{
      kind: 'capability', capability: 'mcp',
      action: { toolName: 'mcp__fixture__read_echo', arguments: { text: 'x' } },
    }]);
    await session.close();

    const home = await openPiSession({ ...f.input, role: 'home', mcpTools }, f.noPeers, f.runtime);
    f.faux.setResponses([
      context => {
        const names = context.messages.flatMap(message => message.role === 'system' ? message.toolsAdded?.map(tool => tool.name) ?? [] : []);
        assert.deepEqual(names.sort(), [...HOME_AGENT_TOOL_IDS].sort());
        assert.equal(names.some(name => name.startsWith('mcp__')), false);
        return fauxAssistantMessage('Home 完成。');
      },
    ]);
    assert.equal((await home.run(f.runInput('你好'))).text, 'Home 完成。');
    await home.close();
  } finally { await f.clean(); }
});

test('Home 角色装配前台浏览器/桌面、只读网页与编排工具，系统提示词静态且不含技能/受控命令工具', async () => {
  const f = await fixture(); const requested: PeerAction[] = []; const systems: string[] = [];
  const taskId = randomUUID();
  try {
    const session = await openPiSession({ ...f.input, role: 'home' }, async action => {
      requested.push(action);
      if (action.kind === 'dispatch_tasks') return { kind: 'dispatch_tasks', executor: 'wick', tasks: [{ taskId, title: '资料核对', outcome: 'accepted', status: 'running' }] };
      if (action.kind === 'continue_task') return { kind: 'continue_task', taskId, title: '资料核对', outcome: 'accepted', runId: randomUUID(), status: 'running' };
      if (action.kind === 'list_tasks') return { kind: 'list_tasks', tasks: [{ taskId, title: '资料核对', status: 'running', updatedAt: new Date().toISOString(), outcomeSummary: '正在核对三个来源。', artifactCount: 0 }] };
      throw new Error('unexpected peer request');
    }, f.runtime);
    f.faux.setResponses([
      context => {
        systems.push(systemPromptOf(context));
        const names = context.messages.flatMap(message => message.role === 'system' ? message.toolsAdded?.map(tool => tool.name) ?? [] : []);
        assert.deepEqual(names.sort(), [...HOME_AGENT_TOOL_IDS].sort());
        assert.ok(names.includes('list_tabs'), 'Home 必须装配日常浏览器工具');
        assert.ok(names.includes('desktop_observe'), 'Home 必须装配桌面操控工具');
        assert.equal(names.includes('run_command'), false, 'Home 绝不装配受控命令工具');
        assert.equal(names.includes('load_skill'), false, 'Home 绝不装配技能加载工具');
        const serialized = JSON.stringify(context);
        assert.match(serialized, /Wick 的 Home 伙伴/);
        assert.match(serialized, /当面直接做 vs 交给后台跑/);
        assert.match(serialized, /网页操作规则/);
        assert.match(serialized, /openedTab/);
        assert.match(serialized, /切勿跨轮复用旧 ref/);
        assert.doesNotMatch(serialized, /Browser Agent/);
        return call('dispatch_tasks', { taskKind: 'general', tasks: [{ title: '资料核对', prompt: '核对三个来源' }] });
      },
      context => {
        systems.push(systemPromptOf(context));
        return call('continue_task', { taskId, prompt: '补充第二个来源', summary: '已派发' });
      },
      () => call('list_tasks', { limit: 5 }),
      () => fauxAssistantMessage('已派发并跟进。'),
    ]);
    assert.equal((await session.run(f.runInput('拆成后台任务'))).text, '已派发并跟进。');
    assert.deepEqual(requested.map(action => action.kind), ['dispatch_tasks', 'continue_task', 'list_tasks']);
    assert.ok(systems.length >= 2);
    assert.ok(systems[0]?.startsWith(HOME_SYSTEM_PROMPT));
    assert.ok(systems.every(prompt => prompt === systems[0]), 'Home 系统提示词跨轮必须字节级静态');
    await session.close();
  } finally { await f.clean(); }
});

test('runtimeContext 仅投影到最新用户消息，不落盘且不改变历史前缀', async () => {
  const f = await fixture(); const contexts: TranscriptContext[] = [];
  try {
    const session = await openPiSession({ ...f.input, instructions: '' }, f.noPeers, f.runtime);
    f.faux.setResponses([
      context => { contexts.push(structuredClone(context)); return fauxAssistantMessage('第一轮完成。'); },
      context => { contexts.push(structuredClone(context)); return fauxAssistantMessage('第二轮完成。'); },
      context => { contexts.push(structuredClone(context)); return fauxAssistantMessage('第三轮完成。'); },
    ]);
    await session.run(f.runInput('第一轮'));
    await session.run({ ...f.runInput('第二轮'), runtimeContext: '状态甲：Home 有两个后台任务。' });
    await session.run({ ...f.runInput('第三轮'), runtimeContext: '状态乙：Home 只有一个后台任务。' });

    const serialized = contexts.map(context => JSON.stringify(context.messages));
    const latestUser = contexts[2]!.messages.findLast(message => message.role === 'user');
    const earlierUser = contexts[2]!.messages.filter(message => message.role === 'user').at(-2);
    assert.match(JSON.stringify(latestUser), /状态乙/);
    assert.doesNotMatch(JSON.stringify(earlierUser), /状态甲/);
    assert.doesNotMatch(systemPromptOf(contexts[2]!), /状态甲|状态乙/);
    assert.deepEqual(contexts[1]!.messages.slice(0, contexts[0]!.messages.length), contexts[0]!.messages,
      '第二轮请求必须保留第一轮历史前缀的字节级一致');
    assert.deepEqual(contexts[2]!.messages.slice(0, contexts[0]!.messages.length), contexts[0]!.messages,
      '第三轮请求必须保留第一轮历史前缀的字节级一致');
    assert.match(serialized[1]!, /状态甲/);
    assert.match(serialized[2]!, /状态乙/);
    assert.doesNotMatch(serialized[2]!, /状态甲/);
    const disk = await readFile(session.sessionFile, 'utf8');
    assert.ok(!disk.includes('<runtime_context>'));
    assert.ok(!disk.includes('状态甲') && !disk.includes('状态乙'));
    await session.close();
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
test('BUG-0147：SDK 模型错误保留分类并带入用户可见消息', async () => {
  const f = await fixture();
  try {
    const session = await openPiSession(f.input, f.noPeers, f.runtime);
    f.faux.setResponses([fauxAssistantMessage('', {
      stopReason: 'error',
      errorMessage: 'HTTP 401 Unauthorized: invalid_grant',
    })]);
    await assert.rejects(session.run(f.runInput('验证认证失败')), (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.match(error.message, /认证失败或已失效/);
      assert.deepEqual('failure' in error ? error.failure : null, {
        code: 'authentication',
        detail: 'HTTP 401 Unauthorized: invalid_grant',
      });
      return true;
    });
    await session.close();
  } finally { await f.clean(); }
});
test('自动重试成功后清除首次失败的 providerFailure，不丢弃成功回复', async () => {
  const f = await fixture();
  try {
    const session = await openPiSession(f.input, f.noPeers, f.runtime);
    f.faux.setResponses([
      fauxAssistantMessage('', { stopReason: 'error', errorMessage: 'HTTP 503 Service Unavailable' }),
      fauxAssistantMessage('重试后成功。'),
    ]);
    const result = await session.run(f.runInput('触发自动重试'));
    assert.equal(result.text, '重试后成功。');
    await session.close();
  } finally { await f.clean(); }
});
test('模型失败读取 SDK diagnostics 的 HTTP 状态，而不是只匹配错误文本', async () => {
  const f = await fixture();
  try {
    const session = await openPiSession(f.input, f.noPeers, f.runtime);
    f.faux.setResponses([{
      ...fauxAssistantMessage('', { stopReason: 'error', errorMessage: 'provider rejected request' }),
      diagnostics: [{
        type: 'http_response',
        timestamp: Date.now(),
        details: { status: 429 },
      }],
    }]);
    await assert.rejects(session.run(f.runInput('验证结构化额度失败')), (error: unknown) => {
      assert.ok(error instanceof Error);
      const failure = 'failure' in error ? (error as Error & { failure?: { code?: string } }).failure : null;
      assert.equal(failure?.code, 'quota');
      return true;
    });
    await session.close();
  } finally { await f.clean(); }
});
test('流式文本按块合并后仍完整送达并只结算一次实际SDK用量', async () => {
  const f = await fixture({ tokenSize: { min: 1, max: 1 } });
  try {
    const session = await openPiSession(f.input, f.noPeers, f.runtime);
    const events: AgentEvent[] = [], text = '测试'.repeat(10000);
    f.faux.setResponses([fauxAssistantMessage(text)]);
    assert.equal((await session.run({ ...f.runInput('长回复'), onEvent: event => events.push(event) })).text, text);
    const chunks = events.filter(event => event.kind === 'message').map(event => event.text ?? '');
    // One SQLite row per SDK token flooded the 500-row event window; chunks must stay bounded...
    assert.ok(chunks.length < 300, `chunk count ${chunks.length}`);
    assert.ok(chunks.every(chunk => chunk.length <= 4000));
    // ...without losing or duplicating a single streamed character.
    assert.equal(chunks.join(''), text);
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

test('BUG-0029：输入请求策略到达模型上下文，提问通过有身份的待办等待并继续', async () => {
  const f = await fixture();
  let answer!: (result: PeerResult) => void;
  let requested: Extract<import('../src/core/agent-contract.ts').PeerAction, { kind: 'user_input' }> | undefined;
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
      const prompt = JSON.stringify(system.map(message => [message.content, message.sections, message.toolsAdded]));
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
    // Ticket 02（S02-8）：工具层不再提前发射 proposed，方案事件统一由人工介入协调器落库。
    assert.equal(events.some(event => (event.plan as { phase?: string } | undefined)?.phase === 'proposed'), false);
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
  const events: import('../src/storage/domain.ts').AgentEvent[] = [];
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
      f.faux.setResponses([tool, tool, fauxAssistantMessage('本轮三轮回路已允许')]);
      assert.equal((await session.run({ ...f.runInput('仅提高本轮上限'), maxTurns: 3 })).text, '本轮三轮回路已允许');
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
    let session = await openPiSession(f.input, f.noPeers, f.runtime);
    f.faux.setResponses([call('load_skill', { skillId: 'research' }), fauxAssistantMessage('保留的上下文。')]);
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
  const session = await openPiSession(f.input, f.noPeers, f.runtime);
  try {
    for (const final of ['', '   \n']) {
      f.faux.setResponses([
        fauxAssistantMessage([{ type: 'text', text: '准备读取技能。' }, fauxToolCall('load_skill', { skillId: 'research' })], { stopReason: 'toolUse' }),
        fauxAssistantMessage(final),
      ]);
      await assert.rejects(session.run(f.runInput('查看技能并给出最终答案')), /没有返回有效回复/);
    }
    f.faux.setResponses([
      fauxAssistantMessage([{ type: 'text', text: '准备再次读取。' }, fauxToolCall('load_skill', { skillId: 'research' })], { stopReason: 'toolUse' }),
      fauxAssistantMessage('已按研究技能继续。'),
    ]);
    assert.equal((await session.run(f.runInput('重试读取技能'))).text, '已按研究技能继续。');
  } finally { await session.close(); await f.clean(); }
});

test('per-turn limit resets after a rejected tool loop and event subscribers do not leak across turns', async () => {
  const f = await fixture();
  try {
    const session = await openPiSession({ ...f.input, settings: { ...f.input.settings, maxTurns: 2 } },
      f.noPeers, f.runtime);
    f.faux.setResponses([call('load_skill', { skillId: 'research' }), call('load_skill', { skillId: 'research' }), fauxAssistantMessage('不得接受越界结果')]);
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
  try {
    const session = await openPiSession({ ...f.input, role: 'home' }, async action => {
      assert.equal(action.kind, 'capability');
      notifyTool();
      return new Promise<PeerResult>(() => {});
    }, f.runtime);
    f.faux.setResponses([call('wait_for', { browserId: 'b1', tabId: 1, ms: 10000 })]);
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

test('非视觉模型在调用 SDK 前以 400 拒绝图片并保留原始错误边界', async () => {
  const f = await fixture({ models: [{ id: 'faux-1', name: 'Text Faux', input: ['text'] }] });
  let calls = 0;
  try {
    const session = await openPiSession(f.input, f.noPeers, f.runtime);
    f.faux.setResponses([() => {
      calls++;
      return fauxAssistantMessage('不应调用非视觉模型。');
    }]);
    await assert.rejects(session.run({
      ...f.runInput('查看图片'),
      images: [image(redPixel)],
    }), (error: unknown) => {
      assert.ok(error instanceof UserError);
      assert.equal(error.status, 400);
      assert.match(error.message, /不支持图片输入.*支持视觉/);
      return true;
    });
    assert.equal(calls, 0);
    await session.close();
  } finally { await f.clean(); }
});

test('视觉模型支持多张图片，阅后即焚轮次在成功和失败后均剥离当前轮 base64', async () => {
  const f = await fixture({ models: [{
    id: 'faux-1', name: 'Vision Faux', input: ['text', 'image'],
  }] });
  try {
    const session = await openPiSession(f.input, f.noPeers, f.runtime);
    f.faux.setResponses([context => {
      const last = context.messages.at(-1);
      assert.equal(last?.role, 'user');
      assert.equal(last.role === 'user' && Array.isArray(last.content)
        ? last.content.filter(block => block.type === 'image').length : 0, 1);
      return fauxAssistantMessage('已保存常规图片。');
    }]);
    await session.run({ ...f.runInput('保留这张普通图片'), images: [image(redPixel)] });
    const baseline = (await readFile(session.sessionFile, 'utf8')).trimEnd().split('\n')
      .map(line => JSON.parse(line) as { id?: string });
    const baselineIds = new Set(baseline.flatMap(entry => entry.id ? [entry.id] : []));

    f.faux.setResponses([async context => {
      const last = context.messages.at(-1);
      assert.equal(last?.role, 'user');
      const images = last.role === 'user' && Array.isArray(last.content)
        ? last.content.filter(block => block.type === 'image') : [];
      assert.equal(images.length, 5);
      const persistedDuringResponse = await readFile(session.sessionFile, 'utf8');
      assert.equal(persistedDuringResponse.includes(bluePixel), false,
        '模型处理期间 session.jsonl 就不得包含临时图片');
      return fauxAssistantMessage('已查看五张图片。');
    }]);
    await session.run({
      ...f.runInput('同时查看五张图片'),
      images: Array.from({ length: 5 }, () => image(bluePixel)),
      ephemeralImages: true,
    });

    f.faux.setResponses([fauxAssistantMessage('', {
      stopReason: 'error', errorMessage: 'controlled image failure',
    })]);
    await assert.rejects(session.run({
      ...f.runInput('失败时也不能留下图片'),
      images: [image(bluePixel)],
      ephemeralImages: true,
    }), /失败/);

    const text = await readFile(session.sessionFile, 'utf8');
    const entries = text.trimEnd().split('\n').map(line => JSON.parse(line) as {
      id?: string;
      type?: string;
      message?: { role?: string; content?: unknown };
    });
    const previous = entries.find(entry => entry.message?.role === 'user'
      && Array.isArray(entry.message.content)
      && entry.message.content.some(block => block && typeof block === 'object'
        && 'type' in block && block.type === 'image' && 'data' in block && block.data === redPixel));
    assert.ok(previous, '前序非阅后即焚图片应保持不变');
    assert.ok(text.includes(redPixel));
    assert.equal(text.includes(bluePixel), false);
    const ephemeralUsers = entries.filter(entry => entry.id && !baselineIds.has(entry.id)
      && entry.message?.role === 'user');
    assert.equal(ephemeralUsers.length, 2);
    for (const entry of ephemeralUsers) {
      assert.ok(Array.isArray(entry.message?.content));
      assert.equal(entry.message!.content.some(block => block && typeof block === 'object'
        && 'type' in block && block.type === 'image'), false);
      assert.equal(entry.message!.content.filter(block => block && typeof block === 'object'
        && 'type' in block && block.type === 'text'
        && block.text === '[图片仅当轮内存发送，未落盘保存]').length, 1);
    }
    await readSavedSessionUsage({
      agentId: f.input.agentId,
      cwd: f.input.cwd,
      sessionDirectory: f.input.sessionDirectory,
      sessionFile: session.sessionFile,
    });

    f.faux.setResponses([context => {
      const contextImages = context.messages.flatMap(message => message.role === 'user' && Array.isArray(message.content)
        ? message.content.filter(block => block.type === 'image') : []);
      assert.deepEqual(contextImages.map(block => block.data), [redPixel],
        '后续纯文本轮次只保留普通图片，临时图片不得进入上下文');
      return fauxAssistantMessage('下一轮没有临时图片。');
    }]);
    await session.run(f.runInput('纯文本继续'));
    assert.equal((await readFile(session.sessionFile, 'utf8')).includes(bluePixel), false);
    await session.close();
  } finally { await f.clean(); }
});

test('32 MiB 合法暂存图片可经 Pi SDK 归一化并送达视觉模型', async () => {
  const f = await fixture({ models: [{ id: 'faux-1', name: 'Vision Faux', input: ['text', 'image'] }] });
  try {
    const rawPng = Buffer.from(redPixel, 'base64');
    const largeBase64 = Buffer.concat([
      rawPng,
      Buffer.alloc(32 * 1024 * 1024 - rawPng.length),
    ]).toString('base64');
    const session = await openPiSession(f.input, f.noPeers, f.runtime);
    f.faux.setResponses([context => {
      const last = context.messages.at(-1);
      const images = last?.role === 'user' && Array.isArray(last.content)
        ? last.content.filter(block => block.type === 'image') : [];
      assert.equal(images.length, 1);
      assert.ok(images[0]!.data.length > 0);
      assert.ok(Buffer.from(images[0]!.data, 'base64').length > 0);
      return fauxAssistantMessage('32 MiB 图片已归一化。');
    }]);
    assert.equal((await session.run({
      ...f.runInput('读取最大合法图片'),
      images: [image(largeBase64)], ephemeralImages: true,
    })).text, '32 MiB 图片已归一化。');
    assert.equal((await readFile(session.sessionFile, 'utf8')).includes(largeBase64), false);
    await session.close();
  } finally { await f.clean(); }
});

test('超过 32 MiB 的合法图片会话历史仍可恢复并继续纯文本', async () => {
  const f = await fixture({ models: [{ id: 'faux-1', name: 'Vision Faux', input: ['text', 'image'] }] });
  try {
    await mkdir(f.input.sessionDirectory, { recursive: true });
    const manager = SessionManager.create(f.input.cwd, f.input.sessionDirectory, { id: f.input.agentId });
    manager.appendMessage({
      role: 'user',
      content: [
        { type: 'text', text: '历史大图' },
        { type: 'image', data: Buffer.alloc(32 * 1024 * 1024 + 1).toString('base64'), mimeType: 'image/png' },
      ],
      timestamp: Date.now(),
    });
    const sessionFile = manager.getSessionFile()!;
    assert.ok((await stat(sessionFile)).size > 32 * 1024 * 1024);
    const session = await openPiSession({ ...f.input, sessionFile }, f.noPeers, f.runtime);
    f.faux.setResponses([context => {
      assert.ok(context.messages.some(message => message.role === 'user' && Array.isArray(message.content)
        && message.content.some(block => block.type === 'image')));
      return fauxAssistantMessage('大历史已恢复。');
    }]);
    assert.equal((await session.run(f.runInput('继续'))).text, '大历史已恢复。');
    await session.close();
  } finally { await f.clean(); }
});

test('超过 32 MiB 的合法持久化图片会话可被用量读取器正常解析', async () => {
  const f = await fixture({ models: [{ id: 'faux-1', name: 'Vision Faux', input: ['text', 'image'] }] });
  try {
    await mkdir(f.input.sessionDirectory, { recursive: true });
    const manager = SessionManager.create(f.input.cwd, f.input.sessionDirectory, { id: f.input.agentId });
    manager.appendMessage({
      role: 'user',
      content: [
        { type: 'text', text: '32 MiB 持久化图片' },
        { type: 'image', data: Buffer.alloc(32 * 1024 * 1024).toString('base64'), mimeType: 'image/png' },
      ],
      timestamp: Date.now(),
    });
    manager.appendMessage({
      ...fauxAssistantMessage('大图片已处理'),
      usage: {
        input: 120,
        output: 30,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 150,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
      },
    });
    const sessionFile = manager.getSessionFile()!;
    assert.ok((await stat(sessionFile)).size > 32 * 1024 * 1024);

    const entries = await readSavedSessionUsage({
      agentId: f.input.agentId,
      cwd: f.input.cwd,
      sessionDirectory: f.input.sessionDirectory,
      sessionFile,
    });
    assert.equal(entries.length, 1);
    assert.equal(entries[0]?.totalTokens, 150);
  } finally { await f.clean(); }
});

test('阅后即焚在取消与超时 abort 期间及结束后均零落盘，会话可继续使用', async () => {
  const f = await fixture({ models: [{ id: 'faux-1', name: 'Vision Faux', input: ['text', 'image'] }], tokensPerSecond: 100 });
  try {
    const session = await openPiSession(f.input, f.noPeers, f.runtime);
    for (const reason of ['取消', '超时']) {
      let started!: () => void;
      const responding = new Promise<void>(resolve => { started = resolve; });
      const controller = new AbortController();
      f.faux.setResponses([async (_context, options) => {
        started();
        assert.ok(options?.signal);
        assert.equal((await readFile(session.sessionFile, 'utf8')).includes(bluePixel), false,
          `${reason}响应等待期间不得落盘`);
        return fauxAssistantMessage('等待中止的流式响应。'.repeat(100));
      }]);
      const pending = session.run({
        ...f.runInput(`${reason}临时图片`), signal: controller.signal,
        images: [image(bluePixel)], ephemeralImages: true,
      });
      await responding;
      controller.abort();
      await assert.rejects(pending, /停止|中止|取消/);
      assert.equal((await readFile(session.sessionFile, 'utf8')).includes(bluePixel), false);
    }
    f.faux.setResponses([fauxAssistantMessage('会话仍可继续。')]);
    assert.equal((await session.run(f.runInput('纯文本继续'))).text, '会话仍可继续。');
    await session.close();
  } finally { await f.clean(); }
});

test('BUG-0150：完整 Pi v3 entry 联合与压缩用量均可恢复并计入历史', async () => {
  const f = await fixture();
  try {
    await mkdir(f.input.sessionDirectory, { recursive: true });
    const now = new Date().toISOString();
    const billed = { input: 10, output: 5, cacheRead: 0, cacheWrite: 0, totalTokens: 15,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } };
    const assistant = { ...fauxAssistantMessage('已压缩的历史'), provider: 'faux', model: 'faux-1', usage: billed };
    const entries: Array<Record<string, unknown>> = [
      { type: 'message', message: { role: 'user', content: '摘要请求', timestamp: Date.now() } },
      { type: 'message', message: assistant },
      { type: 'model_change', provider: 'faux', modelId: 'faux-2' },
      { type: 'thinking_level_change', thinkingLevel: 'low' },
      { type: 'session_info', name: '压缩会话' },
      { type: 'custom', customType: 'goallead.probe', data: { kept: true } },
      { type: 'compaction', summary: '历史摘要', firstKeptEntryId: 'x', tokensBefore: 900, usage: billed },
      { type: 'branch_summary', fromId: 'x', summary: '分支摘要', usage: billed },
      { type: 'custom_message', customType: 'goallead.notice', content: '扩展消息', display: true },
      { type: 'context_edit', targetId: 'x', replacement: { content: '替换上下文' } },
      { type: 'label', targetId: 'x', label: '保留点' },
      { type: 'usage', kind: 'cache-warm', provider: 'faux', model: 'faux-2', usage: billed },
    ];
    const lines = entries.map((entry, index) => JSON.stringify({
      id: `e${index}`, parentId: index === 0 ? null : `e${index - 1}`, timestamp: now, ...entry,
    }));
    const sessionFile = join(f.input.sessionDirectory, `${f.input.agentId}.jsonl`);
    await writeFile(sessionFile, `${JSON.stringify({ type: 'session', version: 3, id: f.input.agentId, timestamp: now, cwd: f.input.cwd })}
${lines.join('\n')}
`);
    const read = () => readSavedSessionUsage({ agentId: f.input.agentId, cwd: f.input.cwd,
      sessionDirectory: f.input.sessionDirectory, sessionFile });
    const usage = await read();
    assert.deepEqual(usage.map(entry => `${entry.provider}/${entry.model}:${entry.totalTokens}`), [
      'faux/faux-1:15', 'faux/faux-2:15', 'faux/faux-2:15', 'faux/faux-2:15',
    ]);
    assert.deepEqual(usage.map(entry => entry.entryId), ['e1', 'e6', 'e7', 'e11']);
    const session = await openPiSession({ ...f.input, sessionFile }, f.noPeers, f.runtime);
    f.faux.setResponses([fauxAssistantMessage('压缩后的会话仍可继续。')]);
    assert.equal((await session.run(f.runInput('继续'))).text, '压缩后的会话仍可继续。');
    await session.close();
  } finally { await f.clean(); }
});

test('③：自动重试与压缩错误在入库前先脱敏再截断', async () => {
  const f = await fixture();
  try {
    const session = await openPiSession(f.input, f.noPeers, f.runtime);
    const secret = 'sk-live-abcdef1234567890';
    const failed = () => fauxAssistantMessage('', {
      stopReason: 'error',
      errorMessage: `HTTP 503 Service Unavailable ${secret} ${'x'.repeat(400)}`,
    });
    f.faux.setResponses([failed(), failed(), failed(), failed(), failed(), failed()]);
    const events: AgentEvent[] = [];
    await assert.rejects(session.run({ ...f.runInput('触发重试失败信息'), onEvent: event => events.push(event) }));
    await session.close();

    const retryTexts = events.filter(event => event.kind === 'status' && /重试/.test(event.text)).map(event => event.text);
    assert.ok(retryTexts.length > 0, '必须发出自动重试状态');
    const joined = retryTexts.join('\n');
    assert.equal(joined.includes(secret), false, '凭证不得原样入库');
    assert.ok(joined.includes('[已隐藏]'), '必须复用已有的脱敏实现');
    const longest = retryTexts.reduce((max, text) => Math.max(max, text.length), 0);
    assert.ok(longest <= 220, `错误正文必须仍被截断，实际 ${longest}`);
  } finally {
    await f.clean();
  }
});

test('S01-3 & S01-4 & S03-2：contextPrompt 独立传递、auto_retry 不占 maxTurns、length 截断保部分正文与切换模型 compaction 记账', async () => {
  const f = await fixture({
    models: [
      { id: 'faux-1', name: 'Faux 1', input: ['text', 'image'] },
      { id: 'faux-2', name: 'Faux 2', input: ['text', 'image'] },
    ],
  });
  try {
    let session = await openPiSession({ ...f.input, settings: { ...f.input.settings, maxTurns: 2 } }, f.noPeers, f.runtime);
    const events: AgentEvent[] = [];
    // S01-3: 20,000-char user text + contextPrompt
    const maxText = '字'.repeat(20000);
    f.faux.setResponses([context => {
      const user = context.messages.findLast(m => m.role === 'user');
      assert.ok(user && Array.isArray(user.content));
      const full = user.content.filter(b => b.type === 'text').map(b => b.text).join('');
      assert.ok(full.startsWith('<context>tag</context>\n'));
      assert.ok(full.endsWith(maxText));
      return fauxAssistantMessage('超长消息加上下文成功。');
    }]);
    const longRes = await session.run({
      ...f.runInput(maxText),
      contextPrompt: '<context>tag</context>\n',
    });
    assert.equal(longRes.text, '超长消息加上下文成功。');

    // S01-4(2) & S01-5: 2 retries on turn 1 + 1 tool call must still succeed under maxTurns=2
    f.faux.setResponses([
      fauxAssistantMessage('', { stopReason: 'error', errorMessage: 'HTTP 503 Service Unavailable' }),
      fauxAssistantMessage('', { stopReason: 'error', errorMessage: 'HTTP 503 Service Unavailable' }),
      call('load_skill', { skillId: 'research' }),
      fauxAssistantMessage('重试与工具轮次完成。'),
    ]);
    const retryRes = await session.run({
      ...f.runInput('触发两次重试加一次工具调用'),
      onEvent: event => events.push(event),
    });
    assert.equal(retryRes.text, '重试与工具轮次完成。');
    assert.ok(events.some(e => e.kind === 'status' && /重试/.test(e.text)), '应发出重试进度状态');

    // S01-4(3): unrecoverable stopReason === 'length' fails while preserving partialText
    f.faux.setResponses([
      fauxAssistantMessage('未完待续的部分正文', { stopReason: 'length' }),
    ]);
    await assert.rejects(session.run(f.runInput('超长输出测试')), (error: unknown) => {
      assert.ok(error instanceof UserError);
      assert.match(error.message, /长度上限.*截断/);
      assert.equal(error.partialText, '未完待续的部分正文');
      return true;
    });

    const sessionFile = session.sessionFile;
    await session.close();

    // S03-2: switching model on resume + appending compaction bills to the new model
    session = await openPiSession({
      ...f.input,
      sessionFile,
      settings: { ...f.input.settings, model: 'faux-2' },
    }, f.noPeers, f.runtime);
    const mgr = SessionManager.open(sessionFile, f.input.sessionDirectory);
    const billed = {
      input: 20, output: 10, cacheRead: 0, cacheWrite: 0, totalTokens: 30,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    };
    mgr.appendCompaction('切换模型后的摘要', mgr.getEntries()[0]!.id, 500, undefined, false, billed);
    const usageAfterSwitch = await readSavedSessionUsage({
      agentId: f.input.agentId,
      cwd: f.input.cwd,
      sessionDirectory: f.input.sessionDirectory,
      sessionFile,
    });
    const lastCompaction = usageAfterSwitch.at(-1);
    assert.equal(lastCompaction?.model, 'faux-2');
    assert.equal(lastCompaction?.totalTokens, 30);
    await session.close();
  } finally { await f.clean(); }
});

test('S01-4(1)：阅后即焚临时图在历史压缩后不丢失也不错挂到旧历史轮', async () => {
  const f = await fixture({ models: [{ id: 'faux-1', name: 'Vision Faux', input: ['text', 'image'] }] });
  try {
    const session = await openPiSession(f.input, f.noPeers, f.runtime);
    // Turn 1: old ephemeral image (persisted only as placeholder)
    f.faux.setResponses([fauxAssistantMessage('第一轮完成。')]);
    await session.run({ ...f.runInput('旧临时图'), images: [image(redPixel)], ephemeralImages: true });

    // Turn 2: new ephemeral image, where real SDK overflow compaction trims the active user message behind compactionSummary
    let sawCompactionSummary = false;
    const events: AgentEvent[] = [];
    f.faux.setResponses([
      fauxAssistantMessage([fauxText('垫长输出'.repeat(25000)), fauxToolCall('load_skill', { skillId: 'research' })], { stopReason: 'toolUse' }),
      fauxAssistantMessage('', { stopReason: 'error', errorMessage: 'prompt is too long: 120000 tokens > 100000 maximum' }),
      fauxAssistantMessage('历史压缩摘要。'),
      fauxAssistantMessage('当前轮前缀压缩摘要。'),
      context => {
        const summaryIndex = context.messages.findLastIndex(m => m.role === 'user'
          && JSON.stringify(m.content).includes('历史压缩摘要。'));
        assert.ok(summaryIndex >= 0, '应触发真实 compactionSummary');
        sawCompactionSummary = true;
        const userWithImages = context.messages.filter(m => m.role === 'user' && Array.isArray(m.content)
          && m.content.some(b => b.type === 'image'));
        assert.equal(userWithImages.length, 1);
        assert.equal(context.messages[summaryIndex + 1], userWithImages[0], '临时图保底投影应紧接在 compactionSummary 之后');
        assert.ok(JSON.stringify(userWithImages[0]).includes(bluePixel));
        assert.ok(!JSON.stringify(userWithImages[0]).includes('新临时图'));
        assert.ok(!JSON.stringify(userWithImages[0]).includes('旧临时图'));
        return fauxAssistantMessage('第二轮完成。');
      },
    ]);
    const res = await session.run({
      ...f.runInput('新临时图'),
      images: [image(bluePixel)],
      ephemeralImages: true,
      onEvent: event => events.push(event),
    });
    assert.equal(res.text, '第二轮完成。');
    assert.equal(sawCompactionSummary, true);
    assert.ok(events.some(e => e.kind === 'status' && /压缩/.test(e.text)));
    const disk = await readFile(session.sessionFile, 'utf8');
    assert.ok(!disk.includes(redPixel) && !disk.includes(bluePixel));
    await session.close();
  } finally { await f.clean(); }
});
