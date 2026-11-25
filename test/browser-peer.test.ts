import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { chromium, type CDPSession, type Page } from 'playwright-core';
import { peerActionSchema, peerResultSchema } from '../src/agent-contract.ts';
import { createBrowserTools } from '../src/pi-browser.ts';
import { Store } from '../src/store.ts';
import { UserError } from '../src/domain.ts';
import { Workbench } from '../src/workbench.ts';
import { FakeRuntime, settings } from './agent-fixture.ts';
import { BrowserBridgeServer } from '../src/browser-bridge.ts';
import { BrowserPeerSession } from '../src/browser-peer.ts';

test('浏览器 peer 只接受固定动作和无凭据的 HTTP(S) 地址', () => {
  const parse = (action: unknown) => peerActionSchema.safeParse({ kind: 'browser', action });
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
    browsers: [{ browserId: 'chrome-1', browserName: 'Chrome', connectedAt: 1, tabs: [{
      tabId: 7, windowId: 1, title: 'Fixture', url: 'https://example.com/',
      active: true, pinned: false, debuggerAttached: false,
    }] }],
    pendingPairings: [pending],
  };
  bridge.getTree = () => tree;
  const peer = new BrowserPeerSession(bridge, tmpdir());
  try {
    const tools = createBrowserTools(async action => {
      assert.equal(action.kind, 'browser');
      return peerResultSchema.parse({ kind: 'browser', ok: true, data: await peer.execute(action.action) });
    });
    const output = await tools.find(tool => tool.name === 'list_tabs')!
      .execute('call', {}, undefined, undefined, undefined as never);
    const text = output.content.map(block => block.type === 'text' ? block.text : '').join('');
    assert.deepEqual(JSON.parse(text), { kind: 'browser', ok: true, data: { tree: {
      running: tree.running, port: tree.port, error: tree.error, browsers: tree.browsers,
    } } });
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
    const observed = await turn.onPeerAction({ kind: 'browser', action: {
      name: 'observe', browserId: 'browser', tabId: 1, screenshot: true,
    } });
    assert.equal(observed.kind === 'browser' && observed.ok, true);
    const failure = await turn.onPeerAction({ kind: 'browser', action: {
      name: 'click', browserId: 'browser', tabId: 1, ref: 'old',
    } });
    assert.equal(failure.kind === 'browser' && failure.error?.code, 'STALE_REF');
    await turn.onPeerAction({ kind: 'browser', action: {
      name: 'wait_for', browserId: 'browser', tabId: 1, ms: 10000,
    } });
    return { text: '不应完成' };
  });
  const lead = new Workbench({ store, agent: runtime, directory: root, settings,
    browser: directory => ({
      async execute(action) {
        if (action.name === 'observe') {
          await writeFile(join(directory, 'test.png'), Buffer.from('89504e470d0a1a0a', 'hex'));
          return { screenshot: 'test.png', title: '标题', url: 'https://example.org/', snapshot: '' };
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
    assert.match(await lead.taskScreenshot({ taskId: task.id, sessionId: task.primarySessionId, eventId: screenshot.id, path: 'test.png' }), /^data:image\/png;base64,/);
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
    const result = await turn.onPeerAction({ kind: 'browser', action: {
      name: 'click', browserId: 'browser', tabId: 1, ref: 'e1',
    } });
    assert.deepEqual(result, { kind: 'browser', ok: true, data: { x: 42, y: 24 } });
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

test('驱动释放失败时不把执行标为成功', async () => {
  const root = await mkdtemp(join(tmpdir(), 'codelead-browser-peer-close-'));
  const store = new Store(join(root, 'tasks.sqlite'));
  const runtime = new FakeRuntime(async turn => {
    await turn.onPeerAction({ kind: 'browser', action: { name: 'list_tabs' } });
    return { text: '完成' };
  });
  const lead = new Workbench({ store, agent: runtime, directory: root, settings,
    browser: () => ({
      async execute() { return {}; },
      async close() { throw new Error('detach failed'); },
    }),
  });
  try {
    const task = lead.createTask({ title: '释放失败' });
    lead.sendTaskMessage({ taskId: task.id, text: '读取标签' });
    await lead.wait(task.primarySessionId);
    assert.equal(lead.getTask(task.id).runs[0]?.status, 'failed');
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
  let blockAck = false;
  let releaseAck!: () => void;
  let enteredAck!: () => void;
  const blockedAck = new Promise<void>(resolve => { releaseAck = resolve; });
  const waitingAck = new Promise<void>(resolve => { enteredAck = resolve; });
  const screencastCommands: Array<{ tabId: number; method: string }> = [];
  const waitFor = async (condition: () => boolean, message: string) => {
    for (let attempt = 0; attempt < 200 && !condition(); attempt++) {
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert.ok(condition(), `${message}: ${JSON.stringify(screencastCommands)}`);
  };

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
            for (const method of ['Page.screencastFrame', 'Page.screencastVisibilityChanged']) {
              const listener = (params: object) => {
                if (sessions.get(tabId) === cdp) send({ type: 'cdp_event', tabId, method, params });
              };
              cdp.on(method as 'Page.screencastFrame', listener);
              cdp.on('close', () => cdp.off(method as 'Page.screencastFrame', listener));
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
            if (cmd.method === 'Page.screencastFrameAck' && blockAck) {
              blockAck = false;
              enteredAck();
              await blockedAck;
            }
            const result = await cdp.send(cmd.method as 'Runtime.evaluate', cmd.params as never);
            if (cmd.method === 'Page.startScreencast' || cmd.method === 'Page.stopScreencast') screencastCommands.push({ tabId: cmd.tabId!, method: cmd.method });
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
    const frames: Array<{ browserId: string; tabId: number }> = [];
    const firstListenerFrames: Array<{ browserId: string; tabId: number }> = [];
    const unsubscribeFirst = peer.onFrame(frame => firstListenerFrames.push(frame));
    const unsubscribeSecond = peer.onFrame(frame => frames.push(frame));
    unsubscribeFirst();
    await page1.evaluate(() => {
      const marker = document.createElement('div');
      marker.style.cssText = 'position:fixed;inset:0;background:#7253ec;animation:pulse 0.1s infinite alternate';
      document.body.append(marker);
    });
    await waitFor(() => frames.length > 0, '订阅当前接管标签后应自动启动帧流');
    assert.ok(frames.every(frame => frame.browserId === 'chrome-1' && frame.tabId === 1));
    await waitFor(() => screencastCommands.some(command => command.tabId === 1 && command.method === 'Page.startScreencast'),
      '应启动当前标签 screencast');
    assert.ok(!screencastCommands.some(command => command.method === 'Page.stopScreencast'), '仍有订阅时不得停流');
    unsubscribeSecond();
    await waitFor(() => screencastCommands.some(command => command.tabId === 1 && command.method === 'Page.stopScreencast'),
      '最后一个订阅退出后应发送真实停止命令');
    const stoppedFrameCount = frames.length;
    await new Promise(resolve => setTimeout(resolve, 150));
    assert.equal(frames.length, stoppedFrameCount, '最后一个订阅退出后不得继续出帧');
    const unsubscribeThird = peer.onFrame(frame => frames.push(frame));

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
    await waitFor(() => frames.some(frame => frame.tabId === 2), '切换后应从新接管标签收到帧');
    const lastFirstTabStart = screencastCommands.findLastIndex(command => command.tabId === 1 && command.method === 'Page.startScreencast');
    assert.ok(lastFirstTabStart >= 0);
    assert.ok(screencastCommands.some((command, index) => command.tabId === 1 && command.method === 'Page.stopScreencast' && index > lastFirstTabStart),
      '切换后应停止旧标签帧流');
    assert.ok(screencastCommands.some((command, index) => command.tabId === 2 && command.method === 'Page.startScreencast' && index > lastFirstTabStart));
    const firstTabFramesAfterSwitch = frames.filter(frame => frame.tabId === 1).length;
    await new Promise(resolve => setTimeout(resolve, 150));
    assert.equal(frames.filter(frame => frame.tabId === 1).length, firstTabFramesAfterSwitch, '切换后不得继续收到旧标签帧');
    unsubscribeThird();
    await waitFor(() => screencastCommands.some(command => command.tabId === 2 && command.method === 'Page.stopScreencast'),
      '退订后应停止新标签帧流');
    assert.equal(page1.isClosed(), false);
    assert.equal(page2.isClosed(), false);
    blockAck = true;
    const unsubscribeClose = peer.onFrame(frame => frames.push(frame));
    assert.equal(typeof unsubscribeClose, 'function');
    const secondTabStop = screencastCommands.findLastIndex(command => command.tabId === 2 && command.method === 'Page.stopScreencast');
    await waitFor(() => screencastCommands.some((command, index) => command.tabId === 2 && command.method === 'Page.startScreencast' && index > secondTabStop),
      '重新订阅后应重启新标签帧流');
    await waitingAck;
    const closing = peer.close().then(() => 'closed', () => 'failed');
    await sessions.get(2)?.detach().catch(() => {});
    sessions.delete(2);
    send({ type: 'cdp_detached', tabId: 2, reason: 'canceled_by_user' });
    releaseAck();
    const closeOutcome = await Promise.race([
      closing,
      new Promise<'pending'>(resolve => setTimeout(() => resolve('pending'), 1000)),
    ]);
    assert.equal(closeOutcome, 'closed', '断连必须结束排队中的停流，peer.close() 不得挂起');
    assert.equal(peer.currentTarget(), undefined);
    assert.equal(page1.isClosed(), false);
    assert.equal(page2.isClosed(), false);
  } finally {
    releaseAck();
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
    const r1 = await turn.onPeerAction({ kind: 'browser', action: { name: 'list_tabs' } });
    assert.equal(r1.kind === 'browser' && r1.ok, true);
    const r2 = await turn.onPeerAction({ kind: 'browser', action: { name: 'focus_tab', browserId: 'chrome-1', tabId: 1 } });
    assert.equal(r2.kind === 'browser' && !r2.ok && r2.error?.code, 'BRIDGE_UNAVAILABLE');
    const r3 = await turn.onPeerAction({ kind: 'browser', action: { name: 'observe', browserId: 'chrome-1', tabId: 99 } });
    assert.equal(r3.kind === 'browser' && !r3.ok && r3.error?.code, 'TAB_NOT_FOUND');
    const r4 = await turn.onPeerAction({ kind: 'browser', action: { name: 'wait_for', browserId: 'chrome-1', tabId: 1, text: '欢迎' } });
    assert.equal(r4.kind === 'browser' && !r4.ok && r4.error?.code, 'TIMEOUT');
    const r5 = await turn.onPeerAction({ kind: 'browser', action: { name: 'fill', browserId: 'chrome-1', tabId: 1, ref: 'e1', text: secretInput } });
    assert.equal(r5.kind === 'browser' && !r5.ok && r5.error?.code, 'BROWSER_ACTION_FAILED');
    assert.equal(r5.kind === 'browser' && r5.error?.message.includes(secretInput), false);
    assert.match(r5.kind === 'browser' ? r5.error?.message ?? '' : '', /元素不可见/);
    const r6 = await turn.onPeerAction({ kind: 'browser', action: { name: 'fill', browserId: 'chrome-1', tabId: 1, ref: 'e1', text: secretInput } });
    assert.equal(r6.kind === 'browser' && r6.ok, true);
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
      await turn.onPeerAction({ kind: 'browser', action: { name: 'observe', browserId: 'b', tabId: 1 } });
      throw new Error('模型响应中断');
    }
    if (mode === 'prefail') {
      await turn.onPeerAction({ kind: 'browser', action: { name: 'click', browserId: 'b', tabId: 1, ref: 'e1' } });
      throw new Error('模型响应中断');
    }
    await turn.onPeerAction({ kind: 'browser', action: { name: 'click', browserId: 'b', tabId: 1, ref: 'e1' } });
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
