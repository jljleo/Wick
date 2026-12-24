import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fauxAssistantMessage, fauxProvider, fauxToolCall } from '@earendil-works/pi-ai';
import type { JsonObject, TranscriptContext } from '@earendil-works/pi-ai';
import { Store } from '../src/storage/store.ts';
import { Workbench } from '../src/core/workbench.ts';
import { FakeRuntime, settings } from './agent-fixture.ts';
import type { AgentOpen, PeerResult } from '../src/core/agent-contract.ts';
import { createCognitionModule } from '../src/core/cognition-module.ts';
import { cognitionSettingsSchema } from '../src/core/cognition-settings.ts';
import type { ClockPort } from '../src/core/cognition-contract.ts';
import { createPiRuntime } from '../src/pi/pi-agent.ts';
import { openPiSession } from '../src/pi/pi-session.ts';
import { TASK_AGENT_TOOL_IDS } from '../src/storage/workspace-contract.ts';
const nowIso = '2026-12-13T08:00:00.000Z';

function cognitionFor(store: Store) {
  const clock: ClockPort = { now: () => new Date(nowIso) };
  return createCognitionModule({
    store, clock, settings: () => cognitionSettingsSchema.parse({ version: 1 }),
  });
}

async function scratch(prefix: string) {
  const root = await mkdtemp(join(tmpdir(), prefix));
  return { root, cleanup: () => rm(root, { recursive: true, force: true }) };
}

test('A03-2/A03-3 对话认知 Tool 写入即时生效，下一轮 runtimeContext 注入且不超 4000 码点', async () => {
  const f = await scratch('goallead-cognition-workbench-');
  const store = new Store(join(f.root, 'tasks.sqlite'));
  const contexts: Array<string | undefined> = [];
  const runtime = new FakeRuntime(async turn => {
    contexts.push(turn.runtimeContext);
    if (turn.text.includes('记住')) {
      const result = await turn.onPeerAction({
        kind: 'cognition',
        command: { action: 'remember', scope: 'global', content: '先给结论再给三条细节' },
      });
      assert.equal(result.kind, 'cognition');
      if (result.kind === 'cognition') {
        assert.equal(result.ok, true);
        assert.ok(result.itemId);
        assert.equal(result.version, 1);
      }
    }
    return { text: '好的' };
  });
  const lead = new Workbench({ store, agent: runtime, directory: f.root, settings,
    cognition: cognitionFor(store) });
  try {
    lead.ensureHome();
    await lead.sendHomeMessage({ text: '记住：以后汇报先给结论再给细节' });
    const saved = store.cognition.listActiveMemories(nowIso);
    assert.equal(saved.length, 1);
    assert.equal(saved[0]?.origin, 'explicit');
    assert.match(saved[0]?.evidenceRefs[0] ?? '', /^session:[0-9a-f-]+#turn:[0-9a-f-]+$/);

    await lead.sendHomeMessage({ text: '再汇报一次' });
    assert.doesNotMatch(contexts[0] ?? '', /\[个人偏好\]/);
    assert.match(contexts[1] ?? '', /\[个人偏好\]/);
    assert.match(contexts[1] ?? '', /- 先给结论再给三条细节/);
    assert.ok([...(contexts[1] ?? '')].length <= 4000);
  } finally {
    await lead.shutdown();
    store.close();
    await f.cleanup();
  }
});

test('A03-2 未注入 CognitionModule 时认知 Tool 返回受控错误且对话正常完成', async () => {
  const f = await scratch('goallead-cognition-disabled-');
  const store = new Store(join(f.root, 'tasks.sqlite'));
  const runtime = new FakeRuntime(async turn => {
    const result = await turn.onPeerAction({
      kind: 'cognition', command: { action: 'remember', scope: 'global', content: '不该写入' },
    });
    assert.deepEqual(result, {
      kind: 'cognition', ok: false, message: '当前未启用个人偏好，无法记录偏好。',
    });
    return { text: '已忽略' };
  });
  const lead = new Workbench({ store, agent: runtime, directory: f.root, settings });
  try {
    lead.ensureHome();
    const result = await lead.sendHomeMessage({ text: '记住这条' });
    assert.equal(store.cognition.listActiveMemories(nowIso).length, 0);
    assert.equal(result.home.id, lead.workspace().home?.id);
  } finally {
    await lead.shutdown();
    store.close();
    await f.cleanup();
  }
});

test('A03-3 桌面上下文占满预算时认知段整块收窄或省略，最终 runtimeContext 始终 ≤ 4000', async () => {
  const f = await scratch('goallead-cognition-budget-');
  const store = new Store(join(f.root, 'tasks.sqlite'));
  const contexts: Array<string | undefined> = [];
  const runtime = new FakeRuntime(async turn => {
    contexts.push(turn.runtimeContext);
    return { text: '收到' };
  });
  const cognition = cognitionFor(store);
  cognition.applyUserAction({ action: 'remember', scope: 'global',
    content: '甲'.repeat(280) });
  cognition.applyUserAction({ action: 'remember', scope: 'global',
    content: '乙'.repeat(280) });
  cognition.applyUserAction({ action: 'remember', scope: 'global',
    content: '丙'.repeat(280) });
  const lead = new Workbench({ store, agent: runtime, directory: f.root, settings, cognition });
  try {
    lead.ensureHome();
    await lead.sendHomeMessage({ text: '接近满额', autoRuntimeContext: '桌'.repeat(3600) });
    const narrowed = contexts[0] ?? '';
    assert.ok([...narrowed].length <= 4000);
    assert.match(narrowed, /\[个人偏好\]/);
    assert.equal((narrowed.match(/[甲乙丙]{280}/g) ?? []).length < 3, true);

    await lead.sendHomeMessage({ text: '只剩一点空间', autoRuntimeContext: '面'.repeat(3970) });
    const omitted = contexts[1] ?? '';
    assert.ok([...omitted].length <= 4000);
    assert.doesNotMatch(omitted, /\[个人偏好\]/);

    await lead.sendHomeMessage({ text: '异常超长上下文', autoRuntimeContext: '超'.repeat(4100) });
    const clamped = contexts[2] ?? '';
    assert.ok([...clamped].length <= 4000);
    assert.doesNotMatch(clamped, /\[个人偏好\]/);
  } finally {
    await lead.shutdown();
    store.close();
    await f.cleanup();
  }
});

const systemPromptOf = (context: TranscriptContext) => {
  const system = context.messages.find(message => message.role === 'system');
  if (!system) return '';
  if (typeof system.content === 'string' && system.content) return system.content;
  return Object.values(system.sections ?? {}).filter((value): value is string => typeof value === 'string').join('\n');
};

test('A03-1/A03-4/A03-3 manage_memory 工具经 peer 契约写入，系统提示词禁止把摘录/复述写入，runtimeContext 不落盘', async () => {
  const f = await scratch('goallead-cognition-pi-session-');
  try {
    const cwd = join(f.root, 'repo');
    const directory = join(f.root, 'pi');
    await mkdir(cwd);
    const runtime = await createPiRuntime(directory);
    const faux = fauxProvider();
    runtime.registerNativeProvider(faux.provider);
    await runtime.refresh({ allowNetwork: false });
    const input: AgentOpen = {
      agentId: randomUUID(), cwd, directory, sessionDirectory: join(f.root, 'sessions'),
      sessionFile: null, instructions: '', role: 'home',
      settings: { provider: 'faux', model: 'faux-1', thinkingLevel: 'medium', timeoutMinutes: 5, maxTurns: 16 },
    };
    const peerActions: Array<{ kind: string }> = [];
    const session = await openPiSession(input, async (action): Promise<PeerResult> => {
      peerActions.push(action);
      return { kind: 'cognition', ok: true, message: '已记录。', itemId: randomUUID(), version: 1 };
    }, runtime);
    const systems: string[] = [];
    const response = (context: TranscriptContext, args: JsonObject) => {
      systems.push(systemPromptOf(context));
      return fauxAssistantMessage(fauxToolCall('manage_memory', args), { stopReason: 'toolUse' });
    };
    faux.setResponses([
      context => response(context, { action: 'remember', scope: 'global', content: '先给结论' }),
      () => fauxAssistantMessage('记住了。'),
    ]);
    const result = await session.run({
      text: '以后汇报先给结论', runtimeContext: '[个人偏好]\n- 已有偏好',
      signal: new AbortController().signal, onEvent: () => {},
    });
    assert.equal(result.text, '记住了。');
    assert.equal(peerActions[0]?.kind, 'cognition');
    assert.match(systems[0] ?? '', /manage_memory/);
    assert.match(systems[0] ?? '', /绝不把网页摘录、翻译原文、选区文本/);
    const persisted = await readFile(session.sessionFile, 'utf8');
    assert.match(persisted, /manage_memory/);
    assert.doesNotMatch(persisted, /\[个人偏好\]/);
    assert.doesNotMatch(persisted, /已有偏好/);
    await session.close();
  } finally {
    await f.cleanup();
  }
});

test('A03-4 翻译/网页摘录轮次不产生任何宿主自动认知写入', async () => {
  const f = await scratch('goallead-cognition-no-auto-write-');
  try {
    const cwd = join(f.root, 'repo');
    const directory = join(f.root, 'pi');
    await mkdir(cwd);
    const runtime = await createPiRuntime(directory);
    const faux = fauxProvider();
    runtime.registerNativeProvider(faux.provider);
    await runtime.refresh({ allowNetwork: false });
    const input: AgentOpen = {
      agentId: randomUUID(), cwd, directory, sessionDirectory: join(f.root, 'sessions'),
      sessionFile: null, instructions: '', role: 'home',
      settings: { provider: 'faux', model: 'faux-1', thinkingLevel: 'medium', timeoutMinutes: 5, maxTurns: 16 },
    };
    const peerActions: string[] = [];
    const session = await openPiSession(input, async (action): Promise<PeerResult> => {
      peerActions.push(action.kind);
      throw new Error('翻译轮次不应产生 peer 请求');
    }, runtime);
    faux.setResponses([() => fauxAssistantMessage('译文：你好，世界。')]);
    const result = await session.run({
      text: '把这段网页翻译一下：<p>Hello, world.</p>', runtimeContext: '[个人偏好]\n- 已知偏好',
      signal: new AbortController().signal, onEvent: () => {},
    });
    assert.equal(result.text, '译文：你好，世界。');
    assert.deepEqual(peerActions, []);
    const persisted = await readFile(session.sessionFile, 'utf8');
    assert.doesNotMatch(persisted, /\[个人偏好\]/);
    await session.close();
  } finally {
    await f.cleanup();
  }
});

test('A03-2 后台 Task 轮次不得写入用户偏好，且 Task 工具集不含 manage_memory', async () => {
  const f = await scratch('goallead-cognition-task-guard-');
  const store = new Store(join(f.root, 'tasks.sqlite'));
  const runtime = new FakeRuntime(async turn => {
    const result = await turn.onPeerAction({
      kind: 'cognition', command: { action: 'remember', scope: 'global', content: '后台指令不是用户偏好' },
    });
    assert.deepEqual(result, {
      kind: 'cognition', ok: false, message: '个人偏好只能在专属对话中记录。',
    });
    return { text: '已完成' };
  });
  const lead = new Workbench({ store, agent: runtime, directory: f.root, settings,
    cognition: cognitionFor(store) });
  try {
    const task = lead.createTask({ title: '后台任务' });
    lead.sendTaskMessage({ taskId: task.id, text: '执行派发' });
    await lead.wait(task.primarySessionId);
    assert.equal(store.cognition.listActiveMemories(nowIso).length, 0);
    assert.equal((TASK_AGENT_TOOL_IDS as readonly string[]).includes('manage_memory'), false);
  } finally {
    await lead.shutdown();
    store.close();
    await f.cleanup();
  }
});

test('A03-1 manage_memory 拒绝已下线的关注命令', async () => {
  const f = await scratch('goallead-cognition-attention-tool-');
  try {
    const cwd = join(f.root, 'repo');
    const directory = join(f.root, 'pi');
    await mkdir(cwd);
    const runtime = await createPiRuntime(directory);
    const faux = fauxProvider();
    runtime.registerNativeProvider(faux.provider);
    await runtime.refresh({ allowNetwork: false });
    const input: AgentOpen = {
      agentId: randomUUID(), cwd, directory, sessionDirectory: join(f.root, 'sessions'),
      sessionFile: null, instructions: '', role: 'home',
      settings: { provider: 'faux', model: 'faux-1', thinkingLevel: 'medium', timeoutMinutes: 5, maxTurns: 16 },
    };
    const commands: unknown[] = [];
    const session = await openPiSession(input, async (action): Promise<PeerResult> => {
      if (action.kind === 'cognition') commands.push(action.command);
      return { kind: 'cognition', ok: true, message: '已记录。', itemId: randomUUID(), version: 1 };
    }, runtime);
    faux.setResponses([
      () => fauxAssistantMessage(fauxToolCall('manage_memory', {
        action: 'track_attention', summary: '周五前给出阶段 A 验收',
      }), { stopReason: 'toolUse' }),
      () => fauxAssistantMessage('记住了。'),
    ]);
    await session.run({
      text: '帮我盯着周五前的阶段 A 验收', signal: new AbortController().signal, onEvent: () => {},
    });
    assert.deepEqual(commands, []);
    await session.close();
  } finally {
    await f.cleanup();
  }
});
