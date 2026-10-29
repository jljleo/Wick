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
import type { AgentOpen, PeerAction, PeerResult } from '../src/agent-contract.ts';

const call = (name: string, args: JsonObject) => fauxAssistantMessage(fauxToolCall(name, args), { stopReason: 'toolUse' });
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'goallead-session-'));
  const cwd = join(root, 'repo'); const directory = join(root, 'pi');
  await mkdir(cwd); await writeFile(join(cwd, 'rule.js'), 'export const valid = true;\n');
  const runtime = await createPiRuntime(directory); const faux = fauxProvider();
  runtime.registerNativeProvider(faux.provider); await runtime.refresh({ allowNetwork: false });
  const input: AgentOpen = { agentId: randomUUID(), cwd, directory, sessionDirectory: join(root, 'sessions'),
    sessionFile: null, instructions: '分析需求', settings: { provider: 'faux', model: 'faux-1', thinkingLevel: 'medium', timeoutMinutes: 5, maxTurns: 16 } };
  const noPeers = async (): Promise<PeerResult> => { throw new Error('unexpected peer request'); };
  const runInput = (text: string) => ({ text, signal: new AbortController().signal, onEvent: () => {} });
  return { root, input, runtime, faux, noPeers, runInput, clean: () => rm(root, { recursive: true, force: true }) };
}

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

test('equal peer tools expose only bounded project-free actions and retain tool results in context', async () => {
  const f = await fixture(); const peerId = randomUUID(); const runId = randomUUID(); const actions: PeerAction[] = [];
  try {
    const session = await openPiSession(f.input, async action => {
      actions.push(action);
      if (action.kind === 'list') return { kind: 'agents', agents: [] };
      if (action.kind === 'create') return { kind: 'created', agent: { id: peerId, title: action.title, status: 'idle' } };
      return { kind: 'reply', agentId: peerId, runId, text: '同行评审意见：补充边界。' };
    }, f.runtime);
    f.faux.setResponses([
      context => {
        const names = context.messages.flatMap(message => message.role === 'system' ? message.toolsAdded?.map(tool => tool.name) ?? [] : []);
        assert.deepEqual(names.sort(), ['browser_exec', 'create_agent', 'list_agents', 'list_repo', 'read_repo', 'request_agent', 'search_repo']);
        return call('list_agents', {});
      },
      call('create_agent', { title: '需求评审', instructions: '指出遗漏' }),
      call('request_agent', { agentId: peerId, message: '请评审需求' }),
      context => {
        assert.ok(JSON.stringify(context).includes('同行评审意见：补充边界'));
        return fauxAssistantMessage('已收到评审意见。');
      },
    ]);
    await session.run(f.runInput('请找同行评审'));
    assert.deepEqual(actions, [{ kind: 'list' }, { kind: 'create', title: '需求评审', instructions: '指出遗漏' },
      { kind: 'request', agentId: peerId, message: '请评审需求' }]);
    f.faux.setResponses([context => {
      assert.ok(JSON.stringify(context).includes(peerId));
      assert.ok(JSON.stringify(context).includes('同行评审意见：补充边界'));
      return fauxAssistantMessage('可以继续联系同一位同行。');
    }]);
    await session.run(f.runInput('继续')); await session.close();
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
    f.faux.setResponses([call('list_agents', {}), fauxAssistantMessage('保留的上下文。')]);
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
        fauxAssistantMessage([{ type: 'text', text: '准备查看同行。' }, fauxToolCall('list_agents', {})], { stopReason: 'toolUse' }),
        fauxAssistantMessage(final),
      ]);
      await assert.rejects(session.run(f.runInput('查看同行并给出最终答案')), /没有返回有效回复/);
    }
    f.faux.setResponses([
      fauxAssistantMessage([{ type: 'text', text: '准备再次查看。' }, fauxToolCall('list_agents', {})], { stopReason: 'toolUse' }),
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
    f.faux.setResponses([call('list_agents', {}), call('list_agents', {}), fauxAssistantMessage('不得接受越界结果')]);
    const firstEvents: string[] = [];
    await assert.rejects(session.run({ ...f.runInput('循环请求'), onEvent: event => firstEvents.push(event.text) }), /轮数上限/);
    const count = firstEvents.length;
    f.faux.setResponses([fauxAssistantMessage('新一轮可正常回复')]);
    assert.equal((await session.run(f.runInput('继续'))).text, '新一轮可正常回复');
    assert.equal(firstEvents.length, count);
    await session.close();
  } finally { await f.clean(); }
});

test('cancel releases a pending peer tool without closing the resident session or accepting concurrent turns', async () => {
  const f = await fixture(); let notifyPeer!: () => void;
  const peerStarted = new Promise<void>(resolve => { notifyPeer = resolve; });
  try {
    const session = await openPiSession(f.input, async () => { notifyPeer(); return new Promise<PeerResult>(() => {}); }, f.runtime);
    f.faux.setResponses([call('list_agents', {})]);
    const controller = new AbortController();
    const pending = session.run({ ...f.runInput('等待同行'), signal: controller.signal });
    await peerStarted;
    await assert.rejects(session.run(f.runInput('同时再发一条')), /正在处理/);
    controller.abort(); await assert.rejects(pending, /停止/);
    f.faux.setResponses([fauxAssistantMessage('取消后还可以继续')]);
    assert.equal((await session.run(f.runInput('继续'))).text, '取消后还可以继续');
    await session.close();
    await assert.rejects(session.run(f.runInput('已关闭')), /已经关闭/);
  } finally { await f.clean(); }
});

test('peer argument injection never reaches the host callback and repository reads remain available', async () => {
  const f = await fixture(); let invoked = 0;
  try {
    const session = await openPiSession(f.input, async () => { invoked++; return { kind: 'agents', agents: [] }; }, f.runtime);
    f.faux.setResponses([
      call('request_agent', { agentId: randomUUID(), message: '请求', projectId: randomUUID() }),
      call('read_repo', { path: 'rule.js', startLine: 1, endLine: 1 }),
      context => { assert.ok(JSON.stringify(context).includes('export const valid = true')); return fauxAssistantMessage('只读来源可用。'); },
    ]);
    assert.equal((await session.run(f.runInput('读取并协作'))).text, '只读来源可用。');
    assert.equal(invoked, 0); await session.close();
  } finally { await f.clean(); }
});
