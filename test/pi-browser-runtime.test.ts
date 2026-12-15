import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { fauxProvider, fauxAssistantMessage, fauxToolCall } from '@earendil-works/pi-ai';
import { createPiRuntime } from '../src/pi/pi-agent.ts';
import { openPiSession } from '../src/pi/pi-session.ts';
import { createBrowserTools } from '../src/pi/pi-browser.ts';
import { residentProcess } from '../src/pi/resident-process.ts';
import { residentInputSchema, residentOutputSchema } from '../src/core/agent-protocol.ts';
import type { PiChannel } from '../src/pi/pi-host.ts';
import type { AgentOpen, PeerAction, PeerResult } from '../src/core/agent-contract.ts';
import type { AgentEvent } from '../src/storage/domain.ts';
import { browserActionSchema } from '../src/browser/browser-bridge-contract.ts';
import { BROWSER_TOOL_IDS, HOME_AGENT_TOOL_IDS } from '../src/storage/workspace-contract.ts';

const invokeNoop = async (): Promise<PeerResult> => ({ kind: 'capability', ok: true, data: {} });
const browserAction = (action: PeerAction) => browserActionSchema.parse(action.kind === 'capability' ? action.action : {});
const executeTool = (tool: ReturnType<typeof createBrowserTools>[number], params: Record<string, unknown>, signal?: AbortSignal) =>
  tool.execute('call', params, signal, undefined, undefined as never);

test('createBrowserTools 注册 10 个固定工具并双重校验参数边界', async () => {
  const tools = createBrowserTools(invokeNoop);
  assert.deepEqual(tools.map(tool => tool.name), [...BROWSER_TOOL_IDS]);
  const byName = new Map(tools.map(tool => [tool.name, tool]));

  await assert.rejects(executeTool(byName.get('open_tab')!, { browserId: 'chrome-1', url: 'file:///etc/passwd' }));
  await assert.rejects(executeTool(byName.get('open_tab')!, { browserId: 'chrome-1', url: 'https://u:p@example.com/' }));
  await assert.rejects(executeTool(byName.get('navigate')!, { browserId: 'chrome-1', tabId: 1, url: 'javascript:alert(1)' }));
  await assert.rejects(executeTool(byName.get('press')!, { browserId: 'chrome-1', tabId: 1, key: 'Control+L' }));
  await assert.rejects(executeTool(byName.get('click')!, { browserId: 'chrome-1', tabId: 1, ref: 'e1', name: 'navigate' }));
  await assert.rejects(executeTool(byName.get('wait_for')!, { browserId: 'chrome-1', tabId: 1 }));
  await assert.rejects(executeTool(byName.get('wait_for')!, { browserId: 'chrome-1', tabId: 1, text: 'ok', ms: 100 }));
  await assert.rejects(executeTool(byName.get('click')!, { browserId: 'chrome-1', tabId: 1, ref: 'e1', extra: 1 }));

  // S01-9: capability failure must set isError: true
  const failTools = createBrowserTools(async () => ({
    kind: 'capability',
    ok: false,
    error: { code: 'STALE_REF', message: '失效' },
  }));
  const failResult = await executeTool(failTools[0]!, {});
  assert.equal((failResult as { isError?: boolean }).isError, true);
});

test('驻留 Pi 回放依次调用 list_tabs → open_tab → observe → STALE_REF → observe → click', async () => {
  const root = await mkdtemp(join(tmpdir(), 'goallead-pi-browser-'));
  const cwd = join(root, 'repo');
  const directory = join(root, 'pi');
  await mkdir(cwd);
  const runtime = await createPiRuntime(directory);
  const faux = fauxProvider();
  runtime.registerNativeProvider(faux.provider);
  await runtime.refresh({ allowNetwork: false });

  const calls: ReturnType<typeof browserAction>[] = [];
  let clicks = 0;
  const input: AgentOpen = {
    agentId: randomUUID(), cwd, directory, sessionDirectory: join(root, 'sessions'),
    sessionFile: null, instructions: '', role: 'home',
    settings: { provider: 'faux', model: 'faux-1', thinkingLevel: 'medium', timeoutMinutes: 5, maxTurns: 16 },
  };
  try {
    const session = await openPiSession(input, async action => {
      assert.equal(action.kind, 'capability');
      calls.push(browserAction(action));
      switch (browserAction(action).name) {
        case 'list_tabs':
          return {
            kind: 'capability', ok: true,
            data: { tree: { running: true, port: 37219, error: null, browsers: [
              { browserId: 'chrome-1', browserName: 'Chrome', connectedAt: 1, tabs: [] },
            ] } },
          };
        case 'open_tab':
          return { kind: 'capability', ok: true, data: { tabId: 42 } };
        case 'observe':
          return {
            kind: 'capability', ok: true,
            data: { title: 'Demo', url: 'https://example.com/', snapshot: clicks === 0 ? 'button "Go" [ref=e1]' : 'button "Go" [ref=e2]', screenshot: 'shot.png' },
          };
        case 'click':
          clicks += 1;
          if (clicks === 1) {
            return { kind: 'capability', ok: false, error: { code: 'STALE_REF', message: '页面引用已失效，请重新 observe。' } };
          }
          return { kind: 'capability', ok: true, data: { x: 120, y: 80 } };
        default:
          return { kind: 'capability', ok: true, data: {} };
      }
    }, runtime);

    faux.setResponses([
      context => {
        const names = context.messages.flatMap(m => m.role === 'system' ? m.toolsAdded?.map(t => t.name) ?? [] : []);
        assert.deepEqual(names.sort(), [...HOME_AGENT_TOOL_IDS].sort());
        return fauxAssistantMessage(fauxToolCall('list_tabs', {}), { stopReason: 'toolUse' });
      },
      fauxAssistantMessage(fauxToolCall('open_tab', { browserId: 'chrome-1', url: 'https://example.com/' }), { stopReason: 'toolUse' }),
      fauxAssistantMessage(fauxToolCall('observe', { browserId: 'chrome-1', tabId: 42, screenshot: true }), { stopReason: 'toolUse' }),
      fauxAssistantMessage(fauxToolCall('click', { browserId: 'chrome-1', tabId: 42, ref: 'e1' }), { stopReason: 'toolUse' }),
      context => {
        assert.match(JSON.stringify(context.messages.at(-1)), /STALE_REF/);
        return fauxAssistantMessage(fauxToolCall('observe', { browserId: 'chrome-1', tabId: 42 }), { stopReason: 'toolUse' });
      },
      fauxAssistantMessage(fauxToolCall('click', { browserId: 'chrome-1', tabId: 42, ref: 'e2' }), { stopReason: 'toolUse' }),
      context => {
        const message = context.messages.at(-1);
        const text = message?.role === 'toolResult' && message.content[0]?.type === 'text' ? message.content[0].text : '';
        assert.deepEqual(JSON.parse(text), { kind: 'capability', ok: true, data: { x: 120, y: 80 } });
        return fauxAssistantMessage('已完成点击操作。');
      },
    ]);
    const events: AgentEvent[] = [];
    const result = await session.run({ text: '打开网页并点击按钮', signal: new AbortController().signal, onEvent: event => events.push(event) });
    assert.equal(result.text, '已完成点击操作。');
    assert.deepEqual(calls.map(c => c.name), ['list_tabs', 'open_tab', 'observe', 'click', 'observe', 'click']);
    for (const id of BROWSER_TOOL_IDS) {
      assert.equal(events.some(event => event.text === `Agent 工具：${id}`), false);
    }

    let holdStarted!: () => void;
    const held = new Promise<void>(resolve => { holdStarted = resolve; });
    const cancelSession = await openPiSession({ ...input, agentId: randomUUID(), sessionDirectory: join(root, 'sessions-cancel') }, async () => {
      holdStarted();
      return new Promise<PeerResult>(() => {});
    }, runtime);
    faux.setResponses([
      fauxAssistantMessage(fauxToolCall('wait_for', { browserId: 'chrome-1', tabId: 42, ms: 5000 }), { stopReason: 'toolUse' }),
    ]);
    const abortController = new AbortController();
    const pending = cancelSession.run({ text: '等待', signal: abortController.signal, onEvent: () => {} });
    await held;
    abortController.abort();
    await assert.rejects(pending, /停止/);
    await cancelSession.close();
    await session.close();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('residentProcess 与 residentWorker 跨进程校验 browser peer_request 与 peer_result 往返', async () => {
  const root = await mkdtemp(join(tmpdir(), 'goallead-pi-resident-peer-'));
  const cwd = join(root, 'repo');
  const directory = join(root, 'pi');
  await mkdir(cwd);
  await mkdir(directory);
  await symlink(resolve('node_modules'), join(root, 'node_modules'), 'dir');

  const entry = join(root, 'worker-entry.ts');
  const bundle = join(root, 'worker.mjs');
  await writeFile(entry, `
    import { residentWorker } from ${JSON.stringify(resolve('src/pi/resident-worker.ts'))};
    export function createWorker(post, exit) { return residentWorker(post, exit); }
  `);
  await build({
    entryPoints: [entry],
    outfile: bundle,
    bundle: true,
    packages: 'external',
    platform: 'node',
    format: 'esm',
    target: 'node24',
    plugins: [{
      name: 'faux-pi-runtime',
      setup(plugin) {
        plugin.onResolve({ filter: /^\.\/pi-agent(?:\.ts)?$/ }, () => ({
          path: resolve('test/fixtures/pi-agent-faux.ts'),
        }));
      },
    }],
  });

  const { createWorker } = await import(pathToFileURL(bundle).href) as {
    createWorker: (post: (msg: unknown) => void, exit: () => void) => { receive: (raw: unknown) => Promise<boolean> };
  };
  let onMessage: (raw: unknown) => void = () => {};
  let onExit: (code: number | null) => void = () => {};
  let closed = false;
  const worker = createWorker(
    raw => {
      const cloned = structuredClone(raw);
      residentOutputSchema.parse(cloned);
      queueMicrotask(() => onMessage(cloned));
    },
    () => {
      if (!closed) {
        closed = true;
        queueMicrotask(() => onExit(0));
      }
    },
  );
  const channel: PiChannel = {
    send(raw) {
      const cloned = structuredClone(raw);
      residentInputSchema.parse(cloned);
      queueMicrotask(() => { void worker.receive(cloned); });
    },
    onMessage(fn) { onMessage = fn; },
    onExit(fn) { onExit = fn; },
    onSpawn(fn) { queueMicrotask(() => fn(44100)); },
    kill() { if (!closed) { closed = true; queueMicrotask(() => onExit(1)); } },
  };
  const proc = residentProcess(channel, {
    agentId: randomUUID(), cwd, directory, sessionDirectory: join(root, 'sessions'), sessionFile: null, instructions: '', role: 'home',
    settings: { provider: 'faux', model: 'faux-1', thinkingLevel: 'off', timeoutMinutes: 5, maxTurns: 16 },
  }, () => {});
  try {
    await proc.ready;
    const seen: string[] = [];
    const okResult = await proc.run({
      id: randomUUID(),
      text: 'browser:https://example.com/',
      signal: new AbortController().signal,
      onEvent: () => {},
      onPeerAction: async action => {
        assert.equal(action.kind, 'capability');
        seen.push(browserAction(action).name);
        if (browserAction(action).name === 'list_tabs') {
          return { kind: 'capability', ok: true, data: { tree: { running: true, port: 37219, error: null, browsers: [
            { browserId: 'chrome-1', browserName: 'Chrome', connectedAt: 1, tabs: [] },
          ] } } };
        }
        if (browserAction(action).name === 'open_tab') return { kind: 'capability', ok: true, data: { tabId: 7 } };
        return { kind: 'capability', ok: true, data: { title: 'Example', url: 'https://example.com/', snapshot: 'heading "Example"', screenshot: 'shot.png' } };
      },
    });
    assert.equal(okResult.text, '真实合成网页步骤完成。');
    assert.deepEqual(seen, ['list_tabs', 'open_tab', 'observe']);

    const failResult = await proc.run({
      id: randomUUID(),
      text: 'browser:https://example.com/fail',
      signal: new AbortController().signal,
      onEvent: () => {},
      onPeerAction: async action => {
        assert.equal(action.kind, 'capability');
        if (browserAction(action).name === 'list_tabs') {
          return { kind: 'capability', ok: true, data: { tree: { running: true, port: 37219, error: null, browsers: [
            { browserId: 'chrome-1', browserName: 'Chrome', connectedAt: 1, tabs: [] },
          ] } } };
        }
        if (browserAction(action).name === 'open_tab') return { kind: 'capability', ok: true, data: { tabId: 8 } };
        return { kind: 'capability', ok: false, error: { code: 'TIMEOUT', message: '页面等待超时' } };
      },
    });
    assert.equal(failResult.text, '观察失败：TIMEOUT');
    await proc.close();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
