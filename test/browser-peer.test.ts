import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { chromium, type CDPSession, type Page } from 'playwright-core';
import { randomUUID } from 'node:crypto';
import { agentStoredEventSchema, peerResultSchema } from '../src/core/agent-contract.ts';
import { BrowserCapability } from '../src/browser/browser-capability.ts';
import { CapabilityHub } from '../src/core/capability-hub.ts';
import { browserResultDataSchema } from '../src/browser/browser-bridge-contract.ts';
import { browserActionSchema } from '../src/browser/browser-bridge-contract.ts';
import { createBrowserTools } from '../src/pi/pi-browser.ts';
import { Store } from '../src/storage/store.ts';
import { UserError } from '../src/storage/domain.ts';
import { Workbench } from '../src/core/workbench.ts';
import { FakeRuntime, settings } from './agent-fixture.ts';
import { BrowserBridgeServer } from '../src/browser/browser-bridge.ts';
import { BrowserPeerSession } from '../src/browser/browser-peer.ts';
import { classifyBrowserError } from '../src/browser/browser-peer.ts';

test('浏览器 peer 只接受固定动作和无凭据的 HTTP(S) 地址', () => {
  const parse = (action: unknown) => browserActionSchema.safeParse(action);
  assert.equal(parse({ name: 'list_tabs' }).success, true);
  assert.equal(parse({ name: 'navigate', browserId: 'browser', tabId: 1, url: 'https://example.org/' }).success, true);
  for (const action of [
    { name: 'navigate', browserId: 'browser', tabId: 1, url: 'file:///etc/passwd' },
    { name: 'navigate', browserId: 'browser', tabId: 1, url: 'https://user:pass@example.org/' },
    { name: 'click', browserId: 'browser', tabId: 1, ref: 'e1', script: 'alert(1)' },
    { name: 'press', browserId: 'browser', tabId: 1, key: 'Control+L' },
    { name: 'wait_for', browserId: 'browser', tabId: 1, ms: 60001 },
    { name: 'wait_for', browserId: 'browser', tabId: 1, ms: 1, text: 'x' },
    { name: 'execute', script: 'alert(1)' },
  ]) assert.equal(parse(action).success, false, JSON.stringify(action));
});

test('list_tabs 只向模型返回已授权浏览器和标签，审批信息留在桌面树', async () => {
  const bridge = new BrowserBridgeServer({ directory: tmpdir(), extensionPath: '/fixture', port: 0 });
  const pending = {
    requestId: crypto.randomUUID(), browserId: 'pending-chrome', browserName: 'Pending Chrome',
    verificationCode: '0427', createdAt: 1, expiresAt: 60001,
  };
  const tree = {
    running: true, port: 37219, error: null,
    browsers: [{ browserId: 'chrome-1', browserName: 'Chrome', connectedAt: 1, focusedWindowId: 1, tabs: [{
      tabId: 7, windowId: 1, title: 'Fixture', url: 'https://example.com/',
      active: true, pinned: false, debuggerAttached: false,
    }] }],
    pendingPairings: [pending],
  };
  bridge.getTree = () => tree;
  const peer = new BrowserPeerSession(bridge, tmpdir());
  try {
    const tools = createBrowserTools(async action => {
      assert.equal(action.kind, 'capability');
      if (action.kind !== 'capability') throw new Error('unexpected action');
      return peerResultSchema.parse({ kind: 'capability', ok: true, data: await peer.execute(browserActionSchema.parse(action.action)) });
    });
    const output = await tools.find(tool => tool.name === 'list_tabs')!
      .execute('call', {}, undefined, undefined, undefined as never);
    const text = output.content.map(block => block.type === 'text' ? block.text : '').join('');
    assert.deepEqual(JSON.parse(text), { kind: 'capability', ok: true, data: { tree: {
      running: tree.running, port: tree.port, error: tree.error, browsers: tree.browsers,
    } } });
    assert.match(text, /"focusedWindowId":1/, 'list_tabs 必须保留聚焦窗口信息以判断前台活跃标签');
    for (const field of ['pendingPairings', 'requestId', 'verificationCode', 'createdAt', 'expiresAt']) {
      assert.equal(text.includes(`"${field}"`), false, `模型输出不得包含 ${field}`);
    }
    assert.match(text, /chrome-1/);
    assert.match(text, /https:\/\/example\.com\//);
    assert.deepEqual(bridge.getTree().pendingPairings, [pending], '桌面审批视图仍需完整请求');
  } finally {
    await peer.close();
    await bridge.close();
  }
});

test('异步浏览器动作未结束时拒绝并发动作', async () => {
  const bridge = new BrowserBridgeServer({ directory: tmpdir(), extensionPath: '/fixture', port: 0 });
  let release!: () => void;
  let started!: () => void;
  const waiting = new Promise<void>(resolve => { release = resolve; });
  const entered = new Promise<void>(resolve => { started = resolve; });
  bridge.openTab = async () => { started(); await waiting; return { tabId: 1 }; };
  const peer = new BrowserPeerSession(bridge, tmpdir());
  try {
    const opening = peer.execute({ name: 'open_tab', browserId: 'browser', url: 'https://example.org/' });
    await entered;
    await assert.rejects(peer.execute({ name: 'list_tabs' }), /正在执行/);
    release();
    assert.deepEqual(await opening, { tabId: 1 });
  } finally {
    release();
    await peer.close();
    await bridge.close();
  }
});

test('浏览器失败码和截图归属被记录，停止时释放驱动', async () => {
  const root = await mkdtemp(join(tmpdir(), 'codelead-browser-peer-stop-'));
  const store = new Store(join(root, 'tasks.sqlite'));
  let begin!: () => void;
  let finish!: () => void;
  const started = new Promise<void>(resolve => { begin = resolve; });
  const stopped = new Promise<void>(resolve => { finish = resolve; });
  let closed = 0;
  const runtime = new FakeRuntime(async turn => {
    const observed = await turn.onPeerAction({ kind: 'capability', capability: 'browser', action: {
      name: 'observe', browserId: 'browser', tabId: 1, screenshot: true,
    } });
    assert.equal(observed.kind === 'capability' && observed.ok, true);
    const failure = await turn.onPeerAction({ kind: 'capability', capability: 'browser', action: {
      name: 'click', browserId: 'browser', tabId: 1, ref: 'old',
    } });
    assert.equal(failure.kind === 'capability' && failure.error?.code, 'STALE_REF');
    await turn.onPeerAction({ kind: 'capability', capability: 'browser', action: {
      name: 'wait_for', browserId: 'browser', tabId: 1, ms: 10000,
    } });
    return { text: '不应完成' };
  });
  const shot = `browser-${randomUUID()}.png`;
  const lead = new Workbench({ store, agent: runtime, directory: root, settings,
    browser: directory => ({
      async execute(action) {
        if (action.name === 'observe') {
          await writeFile(join(directory, shot), Buffer.from('89504e470d0a1a0a', 'hex'));
          return { screenshot: shot, title: '标题', url: 'https://example.org/', snapshot: '' };
        }
        if (action.name === 'click') throw Object.assign(new Error('stale'), { code: 'STALE_REF' });
        begin();
        await stopped;
        throw new Error('closed');
      },
      async close() { if (!closed++) finish(); },
    }),
  });
  try {
    const task = lead.createTask({ title: '截图与停止' });
    lead.sendTaskMessage({ taskId: task.id, text: '观察并等待' });
    await started;
    await lead.cancelTask(task.id);
    const events = lead.events(task.id);
    const screenshot = events.find(event => event.browserAction?.screenshot);
    assert.ok(screenshot);
    assert.match(await lead.taskScreenshot({ taskId: task.id, sessionId: task.primarySessionId, eventId: screenshot.id, path: shot }), /^data:image\/png;base64,/);
    await assert.rejects(lead.taskScreenshot({ taskId: task.id, sessionId: task.primarySessionId, eventId: screenshot.id, path: 'other.png' }));
    assert.ok(events.some(event => event.browserAction?.code === 'STALE_REF'));
    assert.ok(events.some(event => event.browserAction?.code === 'CANCELLED'));
    assert.ok(closed >= 1);
  } finally {
    await lead.shutdown();
    store.close();
    await rm(root, { recursive: true, force: true });
  }
});

test('Workbench 记录浏览器动作并在执行结束后释放驱动', async () => {
  const root = await mkdtemp(join(tmpdir(), 'codelead-browser-peer-'));
  const store = new Store(join(root, 'tasks.sqlite'));
  let closed = 0;
  const runtime = new FakeRuntime(async turn => {
    const result = await turn.onPeerAction({ kind: 'capability', capability: 'browser', action: {
      name: 'click', browserId: 'browser', tabId: 1, ref: 'e1',
    } });
    assert.deepEqual(result, { kind: 'capability', ok: true, data: { x: 42, y: 24 } });
    return { text: '完成' };
  });
  const lead = new Workbench({ store, agent: runtime, directory: root, settings,
    browser: () => ({
      async execute() { return { x: 42, y: 24 }; },
      async close() { closed++; },
    }),
  });
  try {
    const task = lead.createTask({ title: '动作记录' });
    lead.sendTaskMessage({ taskId: task.id, text: '点击按钮' });
    await lead.wait(task.primarySessionId);
    const event = lead.events(task.id).find(item => item.browserAction);
    assert.equal(event?.browserAction?.name, 'click');
    assert.equal(event?.browserAction?.outcome, 'completed');
    assert.equal(event?.browserAction?.x, 42);
    assert.equal(event?.browserAction?.y, 24);
    assert.equal(closed, 1);
  } finally {
    await lead.shutdown();
    store.close();
    await rm(root, { recursive: true, force: true });
  }
});

test('驱动释放失败不篡改成功终态，后续纯消息与浏览器动作使用新 peer', async () => {
  const root = await mkdtemp(join(tmpdir(), 'codelead-browser-peer-close-'));
  const store = new Store(join(root, 'tasks.sqlite'));
  let useBrowser = true;
  let opened = 0;
  let closed = 0;
  const runtime = new FakeRuntime(async turn => {
    if (useBrowser) {
      await turn.onPeerAction({ kind: 'capability', capability: 'browser', action: { name: 'list_tabs' } });
    }
    return { text: '完成' };
  });
  const lead = new Workbench({ store, agent: runtime, directory: root, settings,
    browser: () => {
      opened++;
      return {
        async execute() { return {}; },
        async close() { if (++closed === 1) throw new Error('detach failed'); },
      };
    },
  });
  try {
    const task = lead.createTask({ title: '释放失败' });
    lead.sendTaskMessage({ taskId: task.id, text: '读取标签' });
    await lead.wait(task.primarySessionId);
    assert.equal(lead.getTask(task.id).runs[0]?.status, 'succeeded');

    useBrowser = false;
    lead.sendTaskMessage({ taskId: task.id, text: '普通消息' });
    await lead.wait(task.primarySessionId);
    assert.equal(lead.getTask(task.id).runs[0]?.status, 'succeeded', JSON.stringify(lead.getTask(task.id).runs[0]));
    assert.equal(opened, 1, '纯消息不应创建 peer');

    useBrowser = true;
    lead.sendTaskMessage({ taskId: task.id, text: '再次读取标签' });
    await lead.wait(task.primarySessionId);
    assert.equal(lead.getTask(task.id).runs[0]?.status, 'succeeded');
    assert.equal(opened, 2, '失败后必须重新建立 peer');
    assert.equal(closed, 2, '每个实际创建的 peer 只释放一次');
  } finally {
    await lead.shutdown();
    store.close();
    await rm(root, { recursive: true, force: true });
  }
});

test('外部取消调试与切换释放失败后 BrowserPeerSession 自动恢复，不锁死会话', { timeout: 30000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'codelead-browser-peer-recover-'));
  const bridge = new BrowserBridgeServer({ directory: root, extensionPath: '/fixture', port: 0 });
  const port = await bridge.start();
  const browser = await chromium.launch({ headless: true });
  const page1 = await browser.newPage();
  const page2 = await browser.newPage();
  await page1.setContent('<title>Page One</title><h1>First</h1>');
  await page2.setContent('<title>Page Two</title><h1>Second</h1>');
  const pages = new Map<number, Page>([[1, page1], [2, page2]]);
  const sessions = new Map<number, CDPSession>();
  let failNextDetach = false;

  const socket = new WebSocket(`ws://127.0.0.1:${port}/bridge`);
  const peer = new BrowserPeerSession(bridge, root);
  try {
    await new Promise<void>((resolveOpen, rejectOpen) => {
      socket.addEventListener('open', () => resolveOpen(), { once: true });
      socket.addEventListener('error', rejectOpen, { once: true });
    });
    const send = (payload: unknown) => socket.send(JSON.stringify(payload));
    let approved!: (token: string) => void;
    const pairingApproved = new Promise<string>(resolve => { approved = resolve; });
    const welcomed = new Promise<void>(resolveWelcome => {
      socket.addEventListener('message', async event => {
        const cmd = JSON.parse(String(event.data)) as { type: string; id?: string; tabId?: number; method?: string; params?: unknown; sessionId?: string; requestId?: string; pairingToken?: string };
        if (cmd.type === 'pair_pending') {
          await bridge.respondPairing(cmd.requestId!, true);
          return;
        }
        if (cmd.type === 'pair_approved') { approved(cmd.pairingToken!); resolveWelcome(); return; }
        if (cmd.type === 'welcome') { resolveWelcome(); return; }
        if (!cmd.id) return;
        try {
          if (cmd.type === 'debugger_attach') {
            const tabId = cmd.tabId!;
            const page = pages.get(tabId)!;
            const cdp = await page.context().newCDPSession(page);
            sessions.set(tabId, cdp);
            for (const method of ['Runtime.executionContextCreated', 'Runtime.executionContextDestroyed',
              'Runtime.executionContextsCleared', 'Page.frameNavigated', 'Page.lifecycleEvent',
              'Target.attachedToTarget', 'Target.detachedFromTarget']) {
              const listener = (params: object) => {
                if (sessions.get(tabId) === cdp) send({ type: 'cdp_event', tabId, method, params });
              };
              cdp.on(method as 'Page.frameNavigated', listener);
              cdp.on('close', () => cdp.off(method as 'Page.frameNavigated', listener));
            }
            send({ type: 'response', id: cmd.id, ok: true });
          } else if (cmd.type === 'debugger_detach') {
            if (failNextDetach) {
              failNextDetach = false;
              send({ type: 'response', id: cmd.id, ok: false, error: 'detach failed' });
              return;
            }
            const cdp = sessions.get(cmd.tabId!);
            sessions.delete(cmd.tabId!);
            await cdp?.detach().catch(() => {});
            send({ type: 'response', id: cmd.id, ok: true });
          } else if (cmd.type === 'debugger_send') {
            const cdp = sessions.get(cmd.tabId!);
            if (!cdp) throw new Error('not attached');
            const result = await cdp.send(cmd.method as 'Runtime.evaluate', cmd.params as never);
            send({ type: 'response', id: cmd.id, ok: true, result });
          }
        } catch (error) {
          send({ type: 'response', id: cmd.id, ok: false, error: error instanceof Error ? error.message : 'failed' });
        }
      });
    });
    send({ type: 'pair_request', browserId: 'chrome-1', browserName: 'Chrome' });
    await pairingApproved;
    await welcomed;
    send({
      type: 'tabs_snapshot',
      tabs: [
        { tabId: 1, windowId: 1, title: 'Page One', url: 'https://example.com/1', active: true, pinned: false },
        { tabId: 2, windowId: 1, title: 'Page Two', url: 'https://example.com/2', active: false, pinned: false },
      ],
    });
    for (let attempt = 0; attempt < 100 && bridge.getTree().browsers[0]?.tabs.length !== 2; attempt++) {
      await new Promise(resolve => setTimeout(resolve, 10));
    }

    const first = await peer.execute({ name: 'observe', browserId: 'chrome-1', tabId: 1 });
    assert.equal(first.title, 'Page One');
    assert.deepEqual(peer.currentTarget(), { browserId: 'chrome-1', tabId: 1 });

    // 模拟用户在浏览器中取消调试器
    await sessions.get(1)?.detach().catch(() => {});
    sessions.delete(1);
    send({ type: 'cdp_detached', tabId: 1, reason: 'canceled_by_user' });
    for (let attempt = 0; attempt < 100
      && bridge.getTree().browsers[0]?.tabs.find(tab => tab.tabId === 1)?.debuggerAttached !== false; attempt++) {
      await new Promise(resolve => setTimeout(resolve, 10));
    }

    const recovered = await peer.execute({ name: 'observe', browserId: 'chrome-1', tabId: 1 });
    assert.equal(recovered.title, 'Page One');

    // 切换标签时若旧驱动 close() 失败，不应锁死后续切换到新标签
    failNextDetach = true;
    await assert.rejects(peer.execute({ name: 'observe', browserId: 'chrome-1', tabId: 2 }), /detach failed/);
    await sessions.get(1)?.detach().catch(() => {});
    sessions.delete(1);

    const switched = await peer.execute({ name: 'observe', browserId: 'chrome-1', tabId: 2 });
    assert.equal(switched.title, 'Page Two');
    assert.deepEqual(peer.currentTarget(), { browserId: 'chrome-1', tabId: 2 });

    const closing = peer.close().then(() => 'closed', () => 'failed');
    await sessions.get(2)?.detach().catch(() => {});
    sessions.delete(2);
    send({ type: 'cdp_detached', tabId: 2, reason: 'canceled_by_user' });
    const closeOutcome = await Promise.race([
      closing,
      new Promise<'pending'>(resolve => setTimeout(() => resolve('pending'), 1000)),
    ]);
    assert.equal(closeOutcome, 'closed', '断连必须结束 peer.close()，不得挂起');
    assert.equal(peer.currentTarget(), undefined);
    assert.equal(page1.isClosed(), false);
    assert.equal(page2.isClosed(), false);
  } finally {
    socket.close();
    await bridge.close();
    await browser.close();
    await peer.close().catch(() => {});
    await rm(root, { recursive: true, force: true });
  }
});

test('Workbench 保留浏览器诊断错误码、可读摘要且不泄露 fill 文本', async () => {
  const root = await mkdtemp(join(tmpdir(), 'codelead-browser-peer-diag-'));
  const store = new Store(join(root, 'tasks.sqlite'));
  const secretInput = 'top-secret-password-999';
  const runtime = new FakeRuntime(async turn => {
    const r1 = await turn.onPeerAction({ kind: 'capability', capability: 'browser', action: { name: 'list_tabs' } });
    assert.equal(r1.kind === 'capability' && r1.ok, true);
    const r2 = await turn.onPeerAction({ kind: 'capability', capability: 'browser', action: { name: 'focus_tab', browserId: 'chrome-1', tabId: 1 } });
    assert.equal(r2.kind === 'capability' && !r2.ok && r2.error?.code, 'BRIDGE_UNAVAILABLE');
    const r3 = await turn.onPeerAction({ kind: 'capability', capability: 'browser', action: { name: 'observe', browserId: 'chrome-1', tabId: 99 } });
    assert.equal(r3.kind === 'capability' && !r3.ok && r3.error?.code, 'TAB_NOT_FOUND');
    const r4 = await turn.onPeerAction({ kind: 'capability', capability: 'browser', action: { name: 'wait_for', browserId: 'chrome-1', tabId: 1, text: '欢迎' } });
    assert.equal(r4.kind === 'capability' && !r4.ok && r4.error?.code, 'TIMEOUT');
    const r5 = await turn.onPeerAction({ kind: 'capability', capability: 'browser', action: { name: 'fill', browserId: 'chrome-1', tabId: 1, ref: 'e1', text: secretInput } });
    assert.equal(r5.kind === 'capability' && !r5.ok && r5.error?.code, 'BROWSER_ACTION_FAILED');
    assert.equal(r5.kind === 'capability' && r5.error?.message.includes(secretInput), false);
    assert.match(r5.kind === 'capability' ? r5.error?.message ?? '' : '', /元素不可见/);
    const r6 = await turn.onPeerAction({ kind: 'capability', capability: 'browser', action: { name: 'fill', browserId: 'chrome-1', tabId: 1, ref: 'e1', text: secretInput } });
    assert.equal(r6.kind === 'capability' && r6.ok, true);
    return { text: '完成' };
  });
  let fillAttempts = 0;
  const lead = new Workbench({ store, agent: runtime, directory: root, settings,
    browser: () => ({
      async execute(action) {
        if (action.name === 'list_tabs') {
          return { tree: { running: true, port: 37219, error: null, browsers: [] } };
        }
        if (action.name === 'focus_tab') throw new UserError('目标浏览器尚未连接。', 404);
        if (action.name === 'observe') throw new UserError('目标标签页不存在或已关闭。', 404);
        if (action.name === 'wait_for') {
          const timeoutError = new Error('locator.waitFor: Timeout 10000ms exceeded.\nCall log:\n  - waiting for text');
          timeoutError.name = 'TimeoutError';
          throw timeoutError;
        }
        fillAttempts += 1;
        if (fillAttempts === 1) throw new Error(`元素不可见，无法填写 ${secretInput}`);
        return { x: 100.4, y: 200.6 };
      },
      async close() {},
    }),
  });
  try {
    const task = lead.createTask({ title: '诊断摘要' });
    lead.sendTaskMessage({ taskId: task.id, text: '测试诊断' });
    await lead.wait(task.primarySessionId);
    assert.equal(lead.getTask(task.id).runs[0]?.status, 'succeeded');
    const events = lead.events(task.id).filter(event => event.browserAction);
    assert.equal(events.length, 6);
    assert.match(events[0]!.browserAction!.summary, /0 个浏览器/);
    assert.match(events[1]!.browserAction!.summary, /目标浏览器尚未连接/);
    assert.match(events[2]!.browserAction!.summary, /目标标签页不存在或已关闭/);
    assert.match(events[3]!.browserAction!.summary, /Timeout 10000ms exceeded/);
    assert.equal(events[4]!.browserAction!.summary.includes(secretInput), false);
    assert.equal(events[5]!.browserAction!.summary.includes(secretInput), false);
    assert.match(events[5]!.browserAction!.summary, /填写 e1 \(100, 201\)/);
    assert.match(events[1]!.text, /\[BRIDGE_UNAVAILABLE\]/);
    assert.match(events[2]!.text, /\[TAB_NOT_FOUND\]/);
    assert.match(events[3]!.text, /\[TIMEOUT\]/);
    assert.match(events[4]!.text, /\[BROWSER_ACTION_FAILED\]/);
    assert.equal(events[4]!.text.includes(secretInput), false);
  } finally {
    await lead.shutdown();
    store.close();
    await rm(root, { recursive: true, force: true });
  }
});

test('browserAction 触发并解除未知结果核对门禁（只读和执行前失败不阻塞）', async () => {
  const root = await mkdtemp(join(tmpdir(), 'codelead-browser-peer-outcome-'));
  const store = new Store(join(root, 'tasks.sqlite'));
  let mode: 'readonly' | 'prefail' | 'mutated-fail' = 'readonly';
  const runtime = new FakeRuntime(async turn => {
    if (mode === 'readonly') {
      await turn.onPeerAction({ kind: 'capability', capability: 'browser', action: { name: 'observe', browserId: 'b', tabId: 1 } });
      throw new Error('模型响应中断');
    }
    if (mode === 'prefail') {
      await turn.onPeerAction({ kind: 'capability', capability: 'browser', action: { name: 'click', browserId: 'b', tabId: 1, ref: 'e1' } });
      throw new Error('模型响应中断');
    }
    await turn.onPeerAction({ kind: 'capability', capability: 'browser', action: { name: 'click', browserId: 'b', tabId: 1, ref: 'e1' } });
    throw new Error('网络中断');
  });
  const lead = new Workbench({ store, agent: runtime, directory: root, settings,
    browser: () => ({
      async execute(action) {
        if (action.name === 'observe') return { title: '页', url: 'https://example.com/', snapshot: '' };
        if (mode === 'prefail') throw Object.assign(new Error('stale'), { code: 'STALE_REF' });
        return { x: 10, y: 20 };
      },
      async close() {},
    }),
  });
  try {
    const task = lead.createTask({ title: '未知结果保护' });
    lead.sendTaskMessage({ taskId: task.id, text: '只读后失败' });
    await lead.wait(task.primarySessionId);
    assert.equal(lead.getTask(task.id).task.browserOutcomeUncertain, false);

    mode = 'prefail';
    lead.sendTaskMessage({ taskId: task.id, text: '执行前失败' });
    await lead.wait(task.primarySessionId);
    assert.equal(lead.getTask(task.id).task.browserOutcomeUncertain, false);

    mode = 'mutated-fail';
    lead.sendTaskMessage({ taskId: task.id, text: '点击后模型失败' });
    await lead.wait(task.primarySessionId);
    const uncertainDetail = lead.getTask(task.id);
    assert.equal(uncertainDetail.task.browserOutcomeUncertain, true);
    assert.throws(() => lead.sendTaskMessage({ taskId: task.id, text: '未核对继续' }), /浏览器动作结果待核对/);

    const reviewed = lead.reviewBrowserOutcome(task.id);
    assert.equal(reviewed.browserOutcomeReviewedRunId, uncertainDetail.task.latestRun!.id);

    mode = 'readonly';
    lead.sendTaskMessage({ taskId: task.id, text: '核对后继续' });
    await lead.wait(task.primarySessionId);
  } finally {
    await lead.shutdown();
    store.close();
    await rm(root, { recursive: true, force: true });
  }
});

test('S04-9：open_tab 默认后台创建并逐票登记，closeCreatedTabs 只关闭自建标签', async () => {
  const bridge = new BrowserBridgeServer({ directory: tmpdir(), extensionPath: '/fixture', port: 0 });
  const options: Array<{ background?: boolean } | undefined> = [];
  const closed: Array<{ browserId: string; tabId: number }> = [];
  bridge.openTab = async (_browserId, _url, next) => {
    options.push(next);
    return { tabId: 40 + options.length };
  };
  bridge.closeTab = async (browserId, tabId) => {
    closed.push({ browserId, tabId });
    if (tabId === 42) throw new UserError('目标标签页不存在', 404);
  };
  const peer = new BrowserPeerSession(bridge, tmpdir());
  try {
    await peer.execute({ name: 'open_tab', browserId: 'chrome-1', url: 'https://example.org/a' });
    await peer.execute({ name: 'open_tab', browserId: 'chrome-1', url: 'https://example.org/b', background: false });
    assert.deepEqual(options, [{ background: true }, { background: false }]);
    assert.deepEqual(peer.createdTabs(), [
      { browserId: 'chrome-1', tabId: 41 },
      { browserId: 'chrome-1', tabId: 42 },
    ]);
    await peer.closeCreatedTabs();
    assert.deepEqual(closed, [
      { browserId: 'chrome-1', tabId: 41 },
      { browserId: 'chrome-1', tabId: 42 },
    ], '单个标签关闭失败不得阻断其余自建标签清理');
    assert.deepEqual(peer.createdTabs(), []);
  } finally {
    await peer.close();
    await bridge.close();
  }
});

test('S04-9：cleanupTempTabs 仅在允许时关闭自建标签，常规清理与禁止模式零关闭', async () => {
  const closed: Array<{ browserId: string; tabId: number }> = [];
  let peerClosed = 0;
  const capability = new BrowserCapability(() => ({
    async execute() { return {}; },
    async close() { peerClosed += 1; },
    createdTabs() { return [{ browserId: 'chrome-1', tabId: 77 }]; },
    async closeCreatedTabs() { closed.push({ browserId: 'chrome-1', tabId: 77 }); },
  }));
  const session = { sessionId: randomUUID(), directory: tmpdir() };
  const run = () => ({ session, runId: randomUUID(), signal: new AbortController().signal, active: () => true });

  await capability.execute(run(), { name: 'list_tabs' });
  assert.deepEqual(capability.getCreatedTabs(session.sessionId), [{ browserId: 'chrome-1', tabId: 77 }]);
  await capability.cleanupTempTabs(session.sessionId, { allowCloseTempTabs: false });
  assert.deepEqual(closed, [], '禁止清理时绝不关闭任何标签');
  assert.equal(peerClosed, 1, '仍须释放调试连接');

  await capability.execute(run(), { name: 'list_tabs' });
  await capability.cleanupSession(session.sessionId);
  assert.deepEqual(closed, [], '常规停止/取消/失败清理绝不关闭标签');
  assert.equal(peerClosed, 2);

  await capability.execute(run(), { name: 'list_tabs' });
  await capability.cleanupTempTabs(session.sessionId, { allowCloseTempTabs: true });
  assert.deepEqual(closed, [{ browserId: 'chrome-1', tabId: 77 }]);
  assert.equal(peerClosed, 3);
});

test('S02-14：CapabilityHub 统一聚合 runtimeContext、abort 事件保留与 onRunSettled 清理', async () => {
  const closed: Array<{ browserId: string; tabId: number }> = [];
  const browser = new BrowserCapability(
    () => ({
      async execute() { return {}; },
      async close() {},
      createdTabs() { return [{ browserId: 'chrome-1', tabId: 91 }]; },
      async closeCreatedTabs() { closed.push({ browserId: 'chrome-1', tabId: 91 }); },
    }),
    () => ({ browserId: 'chrome-1', browserName: 'Chrome', tabId: 12, title: '示例页', url: 'https://example.org/a' }),
  );
  const hub = new CapabilityHub().register(browser);
  const session = { sessionId: randomUUID(), directory: tmpdir() };
  const run = () => ({ session, runId: randomUUID(), signal: new AbortController().signal, active: () => true });

  const lines = await hub.collectRuntimeContext(session.sessionId);
  assert.deepEqual(lines, ['当前 Chrome 前台标签页：示例页 — https://example.org/a']);
  assert.equal(hub.preservesEventOnAbort({ kind: 'status', text: '普通状态', exitCode: null }), false);
  assert.equal(hub.preservesEventOnAbort({
    kind: 'status',
    text: '浏览器动作 click',
    exitCode: null,
    browserAction: { name: 'click', browserId: 'chrome-1', tabId: 12, outcome: 'completed', summary: '已点击' },
  }), true);

  await hub.execute(run(), 'browser', { name: 'list_tabs' });
  await hub.onRunSettled(session.sessionId, { status: 'succeeded', outcomeUncertain: true });
  assert.deepEqual(closed, [], '结果不确定时 onRunSettled 不关闭自建标签');

  await hub.execute(run(), 'browser', { name: 'list_tabs' });
  await hub.onRunSettled(session.sessionId, { status: 'succeeded', outcomeUncertain: false });
  assert.deepEqual(closed, [{ browserId: 'chrome-1', tabId: 91 }], '确定成功时 onRunSettled 关闭自建标签');
});

test('BrowserCapability 在能力 seam 校验 openedTab 并生成动作摘要', async () => {
  for (const invalidOpenedTab of [
    { tabId: 0, title: 'bad', url: 'https://example.com' },
    { tabId: 8, title: 'bad' },
    { tabId: 8, title: 'bad', url: 'https://example.com', extra: true },
    { tabId: 8, title: 'a'.repeat(501), url: 'https://example.com' },
  ]) {
    assert.equal(browserResultDataSchema.safeParse({ x: 1, y: 2, openedTab: invalidOpenedTab }).success, false,
      JSON.stringify(invalidOpenedTab));
  }

  let data: Record<string, unknown> = {
    x: 100, y: 200, openedTab: { tabId: 88, title: '大河奔涌   启新章\n次行忽略', url: 'https://example.com/news' },
  };
  const capability = new BrowserCapability(() => ({
    async execute() { return browserResultDataSchema.parse(data); },
    async close() {},
  }));
  const run = () => ({
    session: { sessionId: randomUUID(), directory: tmpdir() },
    runId: randomUUID(), signal: new AbortController().signal, active: () => true,
  });
  const outcome = await capability.execute(run(), { name: 'click', browserId: 'chrome-1', tabId: 1, ref: 'e9' });
  assert.equal(outcome.error, undefined);
  assert.match(outcome.event?.browserAction?.summary ?? '', /点击 e9 \(100, 200\) · 新标签 88 \(大河奔涌 启新章\)/);
  assert.equal(outcome.event?.browserAction?.openedTabId, 88);

  const shot = `browser-${randomUUID()}.png`;
  data = { snapshot: '', screenshot: shot };
  const observed = await capability.execute(run(), { name: 'observe', browserId: 'chrome-1', tabId: 1, screenshot: true });
  assert.equal(observed.event?.browserAction?.screenshot, shot);
  await capability.cleanupSession(run().session.sessionId);

  const failing = new BrowserCapability(() => ({
    async execute() { throw new UserError('页面等待超时'); },
    async close() {},
  }));
  const failed = await failing.execute(run(), { name: 'wait_for', browserId: 'chrome-1', tabId: 1, ms: 10 });
  assert.deepEqual(failed.error, { code: 'BROWSER_ACTION_FAILED', message: '页面等待超时' });
  assert.equal(failed.event?.kind, 'error');
});

test('classifyBrowserError 将中文/504 超时文案归类为 TIMEOUT', () => {
  const action = { name: 'wait_for', browserId: 'chrome-1', tabId: 1, ms: 10 } as const;
  for (const message of ['浏览器扩展响应超时。', 'CDP error 504 Gateway Timeout']) {
    assert.deepEqual(classifyBrowserError(action, new Error(message), false), { code: 'TIMEOUT', message });
  }
  assert.equal(classifyBrowserError(action, new UserError('页面等待超时'), false).code, 'BROWSER_ACTION_FAILED');
});

test('BrowserPeerSession click 捕获即时与短异步 openerTabId 新标签，captureScreenshot 仅复用已连接驱动', { timeout: 30000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'codelead-browser-peer-opened-'));
  const bridge = new BrowserBridgeServer({ directory: root, extensionPath: '/fixture', port: 0 });
  const port = await bridge.start();
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  await page.setContent('<title>Origin Page</title><button id="plain">Plain</button><button id="spawn">Spawn</button>');
  let cdp: CDPSession | undefined;
  let attachCalls = 0;

  const socket = new WebSocket(`ws://127.0.0.1:${port}/bridge`);
  const peer = new BrowserPeerSession(bridge, root, { openedTabWaitMs: 250 });
  try {
    await new Promise<void>((resolveOpen, rejectOpen) => {
      socket.addEventListener('open', () => resolveOpen(), { once: true });
      socket.addEventListener('error', rejectOpen, { once: true });
    });
    const send = (payload: unknown) => socket.send(JSON.stringify(payload));
    let approved!: () => void;
    const ready = new Promise<void>(resolve => { approved = resolve; });
    socket.addEventListener('message', async event => {
      const cmd = JSON.parse(String(event.data)) as { type: string; id?: string; tabId?: number; method?: string; params?: unknown; requestId?: string };
      if (cmd.type === 'pair_pending') {
        await bridge.respondPairing(cmd.requestId!, true);
        return;
      }
      if (cmd.type === 'pair_approved' || cmd.type === 'welcome') {
        approved();
        return;
      }
      if (!cmd.id) return;
      try {
        if (cmd.type === 'debugger_attach') {
          attachCalls += 1;
          cdp = await page.context().newCDPSession(page);
          for (const method of ['Runtime.executionContextCreated', 'Runtime.executionContextDestroyed',
            'Runtime.executionContextsCleared', 'Page.frameNavigated', 'Page.lifecycleEvent',
            'Target.attachedToTarget', 'Target.detachedFromTarget']) {
            cdp.on(method as 'Page.frameNavigated', (params: object) => {
              send({ type: 'cdp_event', tabId: cmd.tabId!, method, params });
            });
          }
          send({ type: 'response', id: cmd.id, ok: true });
        } else if (cmd.type === 'debugger_detach') {
          await cdp?.detach().catch(() => {});
          cdp = undefined;
          send({ type: 'response', id: cmd.id, ok: true });
        } else if (cmd.type === 'debugger_send') {
          const result = await cdp!.send(cmd.method as 'Runtime.evaluate', cmd.params as never);
          send({ type: 'response', id: cmd.id, ok: true, result });
        }
      } catch (error) {
        send({ type: 'response', id: cmd.id, ok: false, error: error instanceof Error ? error.message : 'failed' });
      }
    });
    send({ type: 'pair_request', browserId: 'chrome-1', browserName: 'Chrome' });
    await ready;
    send({
      type: 'tabs_snapshot',
      tabs: [
        { tabId: 1, windowId: 1, title: 'Origin Page', url: 'https://example.com/1', active: true, pinned: false },
      ],
    });
    for (let i = 0; i < 100 && bridge.getTree().browsers[0]?.tabs.length !== 1; i++) {
      await new Promise(resolve => setTimeout(resolve, 10));
    }

    assert.equal(await peer.captureScreenshot(), null);
    assert.equal(attachCalls, 0);

    const observed = await peer.execute({ name: 'observe', browserId: 'chrome-1', tabId: 1 });
    const plainRef = observed.snapshot?.match(/button "Plain"(?: \[[^\]]+\])* \[ref=([^\]]+)\]/)?.[1];
    const spawnRef = observed.snapshot?.match(/button "Spawn"(?: \[[^\]]+\])* \[ref=([^\]]+)\]/)?.[1];
    assert.ok(plainRef && spawnRef);

    const plainClick = await peer.execute({ name: 'click', browserId: 'chrome-1', tabId: 1, ref: plainRef });
    assert.equal(plainClick.openedTab, undefined);

    // 场景 A：点击过程中收到无关 openerTabId=999（应忽略）与匹配 openerTabId=1 的即时新标签
    const immediateTimer = setTimeout(() => {
      send({
        type: 'tab_upserted',
        tab: { tabId: 9, windowId: 1, title: 'Unrelated', url: 'https://other.example/', openerTabId: 999, active: false, pinned: false },
      });
      send({
        type: 'tab_upserted',
        tab: { tabId: 2, windowId: 1, title: 'Derived Immediate', url: 'https://example.com/2', openerTabId: 1, active: true, pinned: false },
      });
    }, 5);
    const immediateClick = await peer.execute({ name: 'click', browserId: 'chrome-1', tabId: 1, ref: spawnRef });
    clearTimeout(immediateTimer);
    assert.deepEqual(immediateClick.openedTab, { tabId: 2, title: 'Derived Immediate', url: 'https://example.com/2' });

    // 场景 B：点击完成后约 40ms 才异步收到衍生新标签，验证 150ms/250ms 兜底等待生效
    const delayedTimer = setTimeout(() => {
      send({
        type: 'tab_upserted',
        tab: { tabId: 3, windowId: 1, title: 'Derived Delayed', url: 'https://example.com/3', openerTabId: 1, active: true, pinned: false },
      });
    }, 40);
    const delayedClick = await peer.execute({ name: 'click', browserId: 'chrome-1', tabId: 1, ref: spawnRef });
    clearTimeout(delayedTimer);
    assert.deepEqual(delayedClick.openedTab, { tabId: 3, title: 'Derived Delayed', url: 'https://example.com/3' });
    assert.deepEqual(peer.createdTabs(), [], '点击打开的新标签可能由用户创建，不能登记为可关闭的临时标签');

    // 已连接驱动时捕获高清 PNG，且不再额外调用 debugger_attach
    const attachBeforeShot = attachCalls;
    const shot = await peer.captureScreenshot();
    assert.ok(shot);
    assert.equal(shot.browserId, 'chrome-1');
    assert.equal(shot.tabId, 1);
    assert.equal(shot.title, 'Origin Page');
    assert.equal(attachCalls, attachBeforeShot);
    const pngBytes = await readFile(join(root, shot.screenshot));
    assert.equal(pngBytes.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');

    await peer.close();
    assert.equal(await peer.captureScreenshot(), null);
    assert.equal(page.isClosed(), false);
  } finally {
    socket.close();
    await peer.close().catch(() => {});
    await bridge.close();
    await browser.close();
    await rm(root, { recursive: true, force: true });
  }
});

test('Workbench 记录 openedTabId/open_tab tabId，在人工介入与交付前自动补采 PNG 并兼容纯对话', async () => {
  const root = await mkdtemp(join(tmpdir(), 'codelead-workbench-milestone-'));
  const store = new Store(join(root, 'tasks.sqlite'));
  let mode: 'hitl-then-fresh-observe' | 'mutate-then-deliver' | 'shot-fails' | 'pure-chat' = 'hitl-then-fresh-observe';
  let captureCalls = 0;
  let browserInstantiated = 0;

  const runtime = new FakeRuntime(async turn => {
    if (mode === 'pure-chat') {
      return { text: '纯对话直接答复。' };
    }
    if (mode === 'hitl-then-fresh-observe') {
      const opened = await turn.onPeerAction({ kind: 'capability', capability: 'browser', action: { name: 'open_tab', browserId: 'chrome-1', url: 'https://example.com/' } });
      assert.equal(opened.kind === 'capability' && opened.ok, true);
      await turn.onPeerAction({ kind: 'capability', capability: 'browser', action: { name: 'observe', browserId: 'chrome-1', tabId: 10 } });
      await turn.onPeerAction({ kind: 'capability', capability: 'browser', action: { name: 'click', browserId: 'chrome-1', tabId: 10, ref: 'e1' } });
      const answer = await turn.onPeerAction({
        kind: 'user_input',
        request: {
          requestId: crypto.randomUUID(),
          kind: 'confirmation',
          prompt: '请先过滑块',
          options: [],
        },
      });
      assert.equal(answer.kind === 'user_input' && answer.answer.confirmed, true);
      // 人工确认后先在新页带 screenshot: true observe，交付前不应重复抓拍
      await turn.onPeerAction({ kind: 'capability', capability: 'browser', action: { name: 'observe', browserId: 'chrome-1', tabId: 22, screenshot: true } });
      return { text: '已跟随新页总结。' };
    }
    await turn.onPeerAction({ kind: 'capability', capability: 'browser', action: { name: 'observe', browserId: 'chrome-1', tabId: 10, screenshot: true } });
    await turn.onPeerAction({ kind: 'capability', capability: 'browser', action: { name: 'click', browserId: 'chrome-1', tabId: 10, ref: 'e2' } });
    return { text: '点击后完成交付。' };
  });

  const lead = new Workbench({
    store,
    agent: runtime,
    directory: root,
    settings,
    browser: directory => {
      browserInstantiated += 1;
      let target: { browserId: string; tabId: number } | undefined;
      return {
        currentTarget: () => target,
        async execute(action) {
          if (action.name === 'open_tab') return { tabId: 10 };
          if (action.name === 'observe') {
            target = { browserId: action.browserId, tabId: action.tabId };
            if (action.screenshot) {
              const observedShot = `browser-${randomUUID()}.png`;
              await writeFile(join(directory, observedShot), Buffer.from('89504e470d0a1a0a0000000d', 'hex'));
              return { title: 'Observed', url: 'https://example.com/22', snapshot: '', screenshot: observedShot };
            }
            return { title: 'Observed', url: 'https://example.com/', snapshot: '' };
          }
          if (action.name === 'click') {
            return {
              x: 40,
              y: 50,
              openedTab: { tabId: 22, title: '新页', url: 'https://example.com/22' },
            };
          }
          return {};
        },
        async captureScreenshot() {
          captureCalls += 1;
          if (mode === 'shot-fails') throw new Error('capture failed');
          const file = `browser-${randomUUID()}.png`;
          await writeFile(join(directory, file), Buffer.from('89504e470d0a1a0a0000000d', 'hex'));
          return { browserId: target!.browserId, tabId: target!.tabId, title: 'Auto Shot', url: 'https://example.com/', screenshot: file };
        },
        async close() { target = undefined; },
      };
    },
  });

  try {
    // 1. 纯对话不触碰浏览器驱动
    mode = 'pure-chat';
    const chatTask = lead.createTask({ title: '纯对话任务' });
    lead.sendTaskMessage({ taskId: chatTask.id, text: '帮我写个标题' });
    await lead.wait(chatTask.primarySessionId);
    assert.equal(lead.getTask(chatTask.id).runs[0]?.status, 'succeeded');
    assert.equal(browserInstantiated, 0);
    assert.equal(lead.events(chatTask.id).some(e => e.browserAction), false);

    // 2. open_tab tabId 与 click openedTabId 落库；人工介入前补采 1 次；后续 observe(screenshot:true) 后交付不重复抓拍
    mode = 'hitl-then-fresh-observe';
    const task = lead.createTask({ title: '衍生标签与图证' });
    lead.sendTaskMessage({ taskId: task.id, text: '百度并点开' });
    for (let i = 0; i < 100 && lead.getTask(task.id).task.pending.length === 0; i++) {
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    const pendingReq = lead.getTask(task.id).task.pending[0]!.request!;
    assert.equal(captureCalls, 1);
    const eventsBeforeAnswer = lead.events(task.id);
    const openEvent = eventsBeforeAnswer.find(e => e.browserAction?.name === 'open_tab');
    assert.equal(openEvent?.browserAction?.tabId, 10);
    const clickEvent = eventsBeforeAnswer.find(e => e.browserAction?.name === 'click');
    assert.equal(clickEvent?.browserAction?.openedTabId, 22);
    const hitlShotEvent = eventsBeforeAnswer.find(e => e.browserAction?.summary.includes('人工介入前自动截图'));
    assert.ok(hitlShotEvent?.browserAction?.screenshot);
    assert.match(await lead.taskScreenshot({
      taskId: task.id,
      sessionId: task.primarySessionId,
      eventId: hitlShotEvent.id,
      path: hitlShotEvent.browserAction.screenshot,
    }), /^data:image\/png;base64,/);

    lead.answerTaskRequest({
      taskId: task.id,
      sessionId: task.primarySessionId,
      requestId: pendingReq.requestId,
      answer: { confirmed: true },
    });
    await lead.wait(task.primarySessionId);
    assert.equal(lead.getTask(task.id).runs[0]?.status, 'succeeded');
    assert.equal(captureCalls, 1);

    // 3. observe(screenshot:true) 后再 click 变更页面，交付前自动补采 1 张截图
    mode = 'mutate-then-deliver';
    lead.sendTaskMessage({ taskId: task.id, text: '继续点击' });
    await lead.wait(task.primarySessionId);
    assert.equal(lead.getTask(task.id).runs[0]?.status, 'succeeded');
    assert.equal(captureCalls, 2);
    const deliveryShot = lead.events(task.id).find(e => e.browserAction?.summary.includes('交付前自动截图'));
    assert.ok(deliveryShot?.browserAction?.screenshot);
    assert.match(await lead.taskScreenshot({
      taskId: task.id,
      sessionId: task.primarySessionId,
      eventId: deliveryShot.id,
      path: deliveryShot.browserAction.screenshot,
    }), /^data:image\/png;base64,/);

    // 4. 自动补采抛错时不阻断交付
    mode = 'shot-fails';
    lead.sendTaskMessage({ taskId: task.id, text: '截图失败兜底' });
    await lead.wait(task.primarySessionId);
    assert.equal(lead.getTask(task.id).runs[0]?.status, 'succeeded');
    assert.equal(captureCalls, 3);
  } finally {
    await lead.shutdown();
    store.close();
    await rm(root, { recursive: true, force: true });
  }
});

test('S04-7：模型上下文严格校验、截图归属与符号链接越界一律拒绝', async () => {
  const root = await mkdtemp(join(tmpdir(), 'codelead-browser-artifact-'));
  const capability = new BrowserCapability(() => ({ async execute() { return {}; }, async close() {} }));
  const session = { sessionId: randomUUID(), directory: root };
  const screenshot = `browser-${randomUUID()}.png`;
  const storedEvent = (agentId: string, file: string) => agentStoredEventSchema.parse({
    id: 1, agentId, runId: randomUUID(), at: new Date().toISOString(), kind: 'message', text: '', exitCode: null,
    browserAction: { name: 'observe', browserId: 'chrome-1', tabId: 1, outcome: 'completed', summary: '', screenshot: file },
  });
  try {
    assert.equal(capability.formatContextPrompt({
      browserId: 'chrome-1', tabId: 1, title: '标题', url: 'https://example.com/', injected: 'x',
    }), null, '未声明字段必须让目标元数据整体失效');
    assert.notEqual(capability.formatContextPrompt({
      browserId: 'chrome-1', tabId: 1, title: '标题', url: 'https://example.com/',
    }), null);
    // D2：bridge 树补出的 browserName 必须被 schema 接受，不能被当作额外字段丢弃。
    assert.notEqual(capability.formatContextPrompt({
      browserId: 'chrome-1', browserName: 'Chrome', tabId: 1, title: '标题', url: 'https://example.com/',
    }), null);

    await writeFile(join(root, screenshot), Buffer.from('png'));
    const own = storedEvent(session.sessionId, screenshot);
    assert.equal(await capability.resolveArtifactPath({ session, event: own, path: screenshot }), await realpath(join(root, screenshot)));
    await assert.rejects(
      capability.resolveArtifactPath({ session, event: storedEvent(randomUUID(), screenshot), path: screenshot }),
      /不属于当前任务/,
    );
    await symlink(join(root, screenshot), join(root, 'shot-escape.png'));
    await assert.rejects(
      capability.resolveArtifactPath({ session, event: storedEvent(session.sessionId, 'shot-escape.png'), path: 'shot-escape.png' }),
      /截图/,
      '符号链接指向工作区内的真实文件也必须拒绝',
    );
    await assert.rejects(
      capability.resolveArtifactPath({ session, event: own, path: '../etc/passwd' }),
      /未登记|超出任务工作区|文件名不合法/,
    );
    await writeFile(join(root, 'evil.png'), Buffer.from('png'));
    await assert.rejects(
      capability.resolveArtifactPath({ session, event: storedEvent(session.sessionId, 'evil.png'), path: 'evil.png' }),
      /截图文件名不合法/,
      '只接受 browser-<id>.png 形式的截图文件名',
    );
    await writeFile(join(root, 'browser-ABCD.png'), Buffer.from('png'));
    await assert.rejects(
      capability.resolveArtifactPath({ session, event: storedEvent(session.sessionId, 'browser-ABCD.png'), path: 'browser-ABCD.png' }),
      /截图文件名不合法/,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
