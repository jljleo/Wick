import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { access, mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fauxProvider, fauxAssistantMessage, fauxToolCall } from '@earendil-works/pi-ai';
import { createPiRuntime } from '../src/pi-agent.ts';
import { openPiSession } from '../src/pi-session.ts';
import { createBrowserTool } from '../src/pi-browser.ts';
import { createBrowserWorker } from '../src/worker-runtime.ts';
import type { BrowserExecutionResult } from '../src/worker-runtime.ts';
import type { AgentOpen, PeerResult } from '../src/agent-contract.ts';
import { residentOutputSchema } from '../src/agent-protocol.ts';
import type { AgentEvent } from '../src/domain.ts';

const workerId = randomUUID();
const completed: BrowserExecutionResult = { outcome: 'completed', exitCode: 0, stdout: 'page ready', stderr: '', screenshots: ['shot.png'], truncated: false, message: null };
const executeTool = (tool: ReturnType<typeof createBrowserTool>, params: Record<string, unknown>, signal?: AbortSignal) =>
  tool.execute('call', params, signal, undefined, undefined as never);

test('BUG-0132：browser_exec 向模型说明截图保存与 stdout 登记约定', async () => {
  const worker = createBrowserWorker({ id: workerId, executor: async () => completed });
  const tool = createBrowserTool(worker, () => {});
  assert.match(tool.description, /(?:png|jpe?g|webp).*工作区/i);
  assert.match(tool.description, /print\(\).*绝对路径.*独占一行/);
  await worker.close();
});

test('browser_exec 由宿主生成身份并返回结构化结果和事件', async () => {
  const requests: unknown[] = [];
  const worker = createBrowserWorker({ id: workerId, executor: async request => { requests.push(request); return completed; } });
  const events: AgentEvent[] = [];
  const tool = createBrowserTool(worker, event => events.push(event));
  const output = await executeTool(tool, { session: 'research', code: 'print(1)' });
  const block = output.content[0]; assert.ok(block?.type === 'text');
  const result = JSON.parse(block.text);
  assert.equal(result.executionId, (requests[0] as { executionId: string }).executionId);
  assert.equal(result.outcome, 'completed');
  assert.deepEqual(result.screenshots, ['shot.png']);
  assert.equal((requests[0] as { timeoutMs: number }).timeoutMs, 300_000);
  assert.equal(events.length, 2);
  assert.deepEqual(events.map(event => [event.browser?.phase, event.browser?.outcome]), [['started', null], ['finished', 'completed']]);
  assert.equal(events[0]!.browser?.executionId, result.executionId);
  assert.equal(events[1]!.browser?.workerId, workerId);
  assert.ok(!events.some(event => event.text.includes('page ready')));
  residentOutputSchema.parse({ kind: 'agent_event', runId: randomUUID(), event: events[1] });
  await assert.rejects(executeTool(tool, { session: 'research', code: 'print(1)', workerId, path: '/tmp' }));
  assert.equal(requests.length, 1);
  await worker.close();
});

test('browser_exec 取消当前 ExecutionId 并完成取消事件', async () => {
  let started!: () => void;
  const ready = new Promise<void>(resolve => { started = resolve; });
  const worker = createBrowserWorker({ id: workerId, executor: async (_request, signal) => {
    started();
    return new Promise<BrowserExecutionResult>(resolve => signal.addEventListener('abort', () => resolve({
      outcome: 'cancelled', exitCode: null, stdout: '', stderr: '', screenshots: [], truncated: false, message: null,
    }), { once: true }));
  } });
  const events: AgentEvent[] = [];
  const tool = createBrowserTool(worker, event => events.push(event));
  const controller = new AbortController();
  const pending = executeTool(tool, { session: 'research', code: 'wait()', timeoutMs: 1000 }, controller.signal);
  await ready; controller.abort();
  const output = await pending;
  const block = output.content[0]; assert.ok(block?.type === 'text');
  assert.equal(JSON.parse(block.text).outcome, 'cancelled');
  assert.equal(events.at(-1)?.browser?.outcome, 'cancelled');
  assert.equal(events[0]!.browser?.executionId, events[1]!.browser?.executionId);
  await worker.close();
});

test('驻留 Pi 回放调用 browser_exec 并保留结构化事件', async () => {
  const root = await mkdtemp(join(tmpdir(), 'goallead-pi-browser-'));
  const cwd = join(root, 'repo'); const directory = join(root, 'pi'); await mkdir(cwd);
  const runtime = await createPiRuntime(directory); const faux = fauxProvider();
  runtime.registerNativeProvider(faux.provider); await runtime.refresh({ allowNetwork: false });
  const requests: Array<{ session: string }> = []; let closeCalls = 0;
  const executor = Object.assign(async (request: { session: string }): Promise<BrowserExecutionResult> => {
    requests.push(request); return completed;
  }, { close: async () => { closeCalls++; } });
  const worker = createBrowserWorker({ id: workerId, executor });
  const input: AgentOpen = { agentId: workerId, cwd, directory, sessionDirectory: join(root, 'sessions'),
    sessionFile: null, instructions: '', settings: { provider: 'faux', model: 'faux-1', thinkingLevel: 'medium', timeoutMinutes: 5, maxTurns: 16 } };
  const noPeers = async (): Promise<PeerResult> => { throw new Error('unexpected peer request'); };
  try {
    const session = await openPiSession(input, noPeers, runtime, worker);
    faux.setResponses([
      context => {
        const names = context.messages.flatMap(message => message.role === 'system' ? message.toolsAdded?.map(tool => tool.name) ?? [] : []);
        assert.ok(names.includes('browser_exec'));
        return fauxAssistantMessage(fauxToolCall('browser_exec', { session: 'research', code: 'print(1)' }), { stopReason: 'toolUse' });
      },
      context => { assert.ok(JSON.stringify(context).includes('page ready')); return fauxAssistantMessage('浏览器步骤已完成。'); },
    ]);
    const events: AgentEvent[] = [];
    const result = await session.run({ text: '读取页面', signal: new AbortController().signal, onEvent: event => events.push(event) });
    assert.equal(result.text, '浏览器步骤已完成。');
    assert.deepEqual(requests.map(request => request.session), ['research']);
    assert.equal(events.filter(event => event.browser).length, 2);
    assert.ok(!events.some(event => event.text === 'Agent 工具：browser_exec'));
    await session.close(); assert.equal(closeCalls, 1);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('BUG-0007：重复关闭等待同一次浏览器清理完成', async () => {
  const root = await mkdtemp(join(tmpdir(), 'goallead-pi-close-'));
  const cwd = join(root, 'repo'); const directory = join(root, 'pi'); await mkdir(cwd);
  const runtime = await createPiRuntime(directory); const faux = fauxProvider();
  runtime.registerNativeProvider(faux.provider); await runtime.refresh({ allowNetwork: false });
  let closeCalls = 0; let cleaned = false;
  const executor = Object.assign(async (): Promise<BrowserExecutionResult> => completed, { close: async () => {
    closeCalls++; await new Promise(resolve => setTimeout(resolve, 75)); cleaned = true;
  } });
  const worker = createBrowserWorker({ id: workerId, executor });
  const input: AgentOpen = { agentId: workerId, cwd, directory, sessionDirectory: join(root, 'sessions'),
    sessionFile: null, instructions: '', settings: { provider: 'faux', model: 'faux-1', thinkingLevel: 'medium', timeoutMinutes: 5, maxTurns: 16 } };
  const session = await openPiSession(input, async () => { throw new Error('unexpected peer request'); }, runtime, worker);
  try {
    const first = session.close(); const second = session.close();
    await second; assert.equal(cleaned, true);
    await first; assert.equal(closeCalls, 1);
  } finally { await session.close(); await rm(root, { recursive: true, force: true }); }
});

test('BUG-0008：缺失固定环境返回 unavailable，不同步环境或写锁文件', async () => {
  const root = await mkdtemp(join(tmpdir(), 'goallead-pi-environment-'));
  const cwd = join(root, 'repo'); const directory = join(root, 'pi'); const project = join(root, 'workers', 'browser');
  await mkdir(cwd); await mkdir(project, { recursive: true });
  await writeFile(join(project, 'pyproject.toml'), '[project]\nname = "missing-environment"\nversion = "0.1.0"\nrequires-python = ">=3.12,<3.13"\ndependencies = []\n[tool.uv]\npackage = false\n');
  const runtime = await createPiRuntime(directory); const faux = fauxProvider();
  runtime.registerNativeProvider(faux.provider); await runtime.refresh({ allowNetwork: false });
  const input: AgentOpen = { agentId: workerId, cwd, directory, browserRuntime: root, sessionDirectory: join(root, 'sessions'),
    sessionFile: null, instructions: '', settings: { provider: 'faux', model: 'faux-1', thinkingLevel: 'medium', timeoutMinutes: 5, maxTurns: 16 } };
  let toolContext = '';
  faux.setResponses([
    fauxAssistantMessage(fauxToolCall('browser_exec', { session: 'missing', code: 'print(1)' }), { stopReason: 'toolUse' }),
    context => { toolContext = JSON.stringify(context); return fauxAssistantMessage('环境检查完成。'); },
  ]);
  const session = await openPiSession(input, async () => { throw new Error('unexpected peer request'); }, runtime);
  try {
    await session.run({ text: '检查浏览器环境', signal: new AbortController().signal, onEvent: () => {} });
    assert.match(toolContext, /\\"outcome\\":\\"unavailable\\"/);
    await assert.rejects(access(join(project, '.venv')));
    await assert.rejects(access(join(project, 'uv.lock')));
  } finally { await session.close(); await rm(root, { recursive: true, force: true }); }
});

test('browser 事件严格校验身份、截图和阶段', async () => {
  const worker = createBrowserWorker({ id: workerId, executor: async () => completed });
  const events: AgentEvent[] = [];
  const tool = createBrowserTool(worker, event => events.push(event));
  await executeTool(tool, { session: 'research', code: 'print(1)' });
  const event = events[1]!;
  assert.equal(residentOutputSchema.safeParse({ kind: 'agent_event', runId: randomUUID(), event: { ...event,
    browser: { ...event.browser, screenshots: ['/absolute/path.png'] } } }).success, false);
  assert.equal(residentOutputSchema.safeParse({ kind: 'agent_event', runId: randomUUID(), event: { ...event,
    browser: { ...event.browser, phase: 'unknown' } } }).success, false);
  assert.equal(residentOutputSchema.safeParse({ kind: 'agent_event', runId: randomUUID(), event: events[0]! }).success, true);
  assert.equal(residentOutputSchema.safeParse({ kind: 'agent_event', runId: randomUUID(), event: { ...events[0]!,
    browser: { ...events[0]!.browser!, screenshots: ['shot.png'] } } }).success, false);
  assert.equal(residentOutputSchema.safeParse({ kind: 'agent_event', runId: randomUUID(), event: { ...events[0]!,
    browser: { ...events[0]!.browser!, outcome: 'completed' } } }).success, false);
  assert.equal(residentOutputSchema.safeParse({ kind: 'agent_event', runId: randomUUID(), event: { ...event,
    browser: { ...event.browser, outcome: null } } }).success, false);
  await worker.close();
});
