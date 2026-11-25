import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { chromium, type CDPSession } from 'playwright-core';
import { CdpRelay } from '../src/cdp-relay.ts';
import { BrowserBridgeServer } from '../src/browser-bridge.ts';
import type { BrowserCdpEvent, BrowserTabDetachedEvent } from '../src/browser-bridge-contract.ts';

async function upgradeStatus(endpoint: string, origin: string): Promise<number | undefined> {
  const url = new URL(endpoint);
  return new Promise((resolve, reject) => {
    const request = http.request({
      host: url.hostname, port: url.port, path: url.pathname, headers: {
        Origin: origin, Connection: 'Upgrade', Upgrade: 'websocket',
        'Sec-WebSocket-Key': Buffer.alloc(16).toString('base64'), 'Sec-WebSocket-Version': '13',
      },
    });
    request.on('response', response => { response.resume(); resolve(response.statusCode); });
    request.on('error', reject);
    request.end();
  });
}

test('真实 Chromium 经单标签中转连接，关闭中转只解除调试', { timeout: 30000 }, async () => {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  await page.setContent('<title>Relay fixture</title><h1>Test page</h1>');
  let cdp: CDPSession | undefined;
  let listener: ((event: BrowserCdpEvent) => void) | undefined;
  let detaches = 0;
  const backend = {
    async attachDebugger() {
      cdp = await page.context().newCDPSession(page);
      for (const method of ['Runtime.executionContextCreated', 'Runtime.executionContextDestroyed',
        'Runtime.executionContextsCleared', 'Page.frameNavigated', 'Page.lifecycleEvent',
        'Target.attachedToTarget', 'Target.detachedFromTarget']) {
        cdp.on(method as 'Page.frameNavigated', params => listener?.({ browserId: 'fixture', tabId: 1, method, params }));
      }
    },
    async sendCdpCommand(_browserId: string, _tabId: number, method: string, params?: unknown) {
      return cdp!.send(method as 'Runtime.evaluate', params as never);
    },
    onCdpEvent(callback: (event: BrowserCdpEvent) => void) {
      listener = callback;
      return () => { listener = undefined; };
    },
    async detachDebugger() { detaches += 1; await cdp?.detach(); },
  };
  const relay = new CdpRelay(backend, 'fixture', 1);
  try {
    const endpoint = await relay.start();
    assert.match(endpoint, /^ws:\/\/127\.0\.0\.1:\d+\/[a-f0-9]+$/);
    assert.equal(await upgradeStatus(endpoint, 'https://example.com'), 403);
    assert.equal(await upgradeStatus(endpoint + '-wrong', 'https://example.com'), 404);
    await assert.rejects(chromium.connectOverCDP(endpoint + '-wrong', { timeout: 3000 }));
    const connected = await chromium.connectOverCDP(endpoint, { timeout: 10000 });
    assert.equal(await connected.contexts()[0]!.pages()[0]!.title(), 'Relay fixture');
    await relay.close();
    assert.equal(detaches, 1);
    assert.equal(await page.title(), 'Relay fixture');
    assert.equal(page.isClosed(), false);
    await connected.close();
  } finally {
    await relay.close();
    await browser.close();
  }
});

test('中转只路由已登记的子会话并拒绝关闭标签或浏览器', async () => {
  let emit: ((event: BrowserCdpEvent) => void) | undefined;
  const commands: Array<{ method: string; sessionId?: string }> = [];
  const relay = new CdpRelay({
    async attachDebugger() {},
    async detachDebugger() {},
    async sendCdpCommand(_browserId, _tabId, method, _params, sessionId) {
      if (method === 'Target.getTargetInfo') return { targetInfo: { targetId: 'tab', type: 'page', title: '', url: '' } };
      commands.push({ method, ...(sessionId ? { sessionId } : {}) });
      return {};
    },
    onCdpEvent(listener) { emit = listener; return () => { emit = undefined; }; },
  }, 'fixture', 1);
  const endpoint = await relay.start();
  const socket = new WebSocket(endpoint);
  try {
    await new Promise<void>((resolve, reject) => {
      socket.addEventListener('open', () => resolve(), { once: true });
      socket.addEventListener('error', reject, { once: true });
    });
    const messages: Record<string, unknown>[] = [];
    socket.addEventListener('message', event => messages.push(JSON.parse(String(event.data))));
    async function send(command: object, id: number) {
      socket.send(JSON.stringify(command));
      for (let attempt = 0; attempt < 100 && !messages.some(message => message.id === id); attempt++) {
        await new Promise(resolve => setTimeout(resolve, 5));
      }
      const response = messages.find(message => message.id === id);
      assert.ok(response);
      return response;
    }
    await send({ id: 1, method: 'Target.setAutoAttach', params: { autoAttach: true } }, 1);
    const attached = messages.find(message => message.method === 'Target.attachedToTarget')!;
    const rootSession = (attached.params as { sessionId: string }).sessionId;
    emit?.({ browserId: 'fixture', tabId: 1, method: 'Target.attachedToTarget', params: { sessionId: 'child' } });
    emit?.({ browserId: 'fixture', tabId: 1, sessionId: 'child', method: 'Runtime.consoleAPICalled', params: { type: 'log' } });
    await send({ id: 2, method: 'Runtime.evaluate', params: {}, sessionId: 'child' }, 2);
    assert.ok(messages.some(message => message.method === 'Runtime.consoleAPICalled' && message.sessionId === 'child'));
    assert.deepEqual(commands, [{ method: 'Runtime.evaluate', sessionId: 'child' }]);
    assert.ok((await send({ id: 6, method: 'Target.attachToTarget', params: { targetId: 'other', flatten: true } }, 6)).error);
    const attachedBrowser = await send({ id: 11, method: 'Target.attachToBrowserTarget' }, 11);
    const browserSession = (attachedBrowser.result as { sessionId: string }).sessionId;
    assert.notEqual(browserSession, rootSession, '浏览器级 CDP 会话不得覆盖页面会话回调');
    const attachedCustom = await send({ id: 7, method: 'Target.attachToTarget', params: { targetId: 'tab', flatten: true }, sessionId: browserSession }, 7);
    const customSession = (attachedCustom.result as { sessionId: string }).sessionId;
    assert.match(customSession, /^screencast-/);
    assert.ok((await send({ id: 8, method: 'Page.startScreencast', params: { format: 'jpeg' }, sessionId: customSession }, 8)).result);
    emit?.({ browserId: 'fixture', tabId: 1, sessionId: rootSession, method: 'Page.screencastFrame', params: { data: 'frame' } });
    await send({ id: 12, method: 'Page.getLayoutMetrics', sessionId: customSession }, 12);
    assert.ok(messages.some(message => message.method === 'Page.screencastFrame' && message.sessionId === customSession));
    emit?.({ browserId: 'fixture', tabId: 1, sessionId: rootSession, method: 'Page.lifecycleEvent', params: { name: 'load' } });
    await send({ id: 13, method: 'Page.getLayoutMetrics', sessionId: customSession }, 13);
    assert.ok(messages.some(message => message.method === 'Page.lifecycleEvent' && message.sessionId === rootSession));
    assert.ok((await send({ id: 9, method: 'Target.detachFromTarget', params: { sessionId: customSession } }, 9)).result);
    emit?.({ browserId: 'fixture', tabId: 1, sessionId: rootSession, method: 'Page.screencastFrame', params: { data: 'late' } });
    const stopped = await send({ id: 10, method: 'Page.stopScreencast', sessionId: customSession }, 10);
    assert.ok(stopped.error, JSON.stringify(stopped));
    assert.ok(!messages.some(message => message.method === 'Page.screencastFrame' && (message.params as { data: string }).data === 'late'));
    assert.deepEqual(commands.slice(1), [
      { method: 'Page.startScreencast' },
      { method: 'Page.getLayoutMetrics' },
      { method: 'Page.getLayoutMetrics' },
    ]);
    assert.ok((await send({ id: 3, method: 'Runtime.evaluate', sessionId: 'unknown' }, 3)).error);
    assert.ok((await send({ id: 4, method: 'Page.close', sessionId: rootSession }, 4)).error);
    assert.ok((await send({ id: 5, method: 'Browser.close' }, 5)).error);
    assert.deepEqual(commands, [
      { method: 'Runtime.evaluate', sessionId: 'child' },
      { method: 'Page.startScreencast' },
      { method: 'Page.getLayoutMetrics' },
      { method: 'Page.getLayoutMetrics' },
    ]);
  } finally {
    socket.close();
    await relay.close();
  }
});

test('真实 Chromium 扩展与桥接经中转读取标签，并保留原标签', { timeout: 30000 }, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'codelead-relay-extension-'));
  const extensionPath = resolve('extensions/chromium');
  const bridge = new BrowserBridgeServer({ directory, extensionPath, port: 0 });
  const server = http.createServer((request, response) => {
    if (request.url === '/worker.js') {
      response.writeHead(200, { 'content-type': 'text/javascript' });
      response.end('setInterval(() => {}, 1000)');
      return;
    }
    response.writeHead(200, { 'content-type': 'text/html' });
    if (request.url === '/child') {
      response.end('<h2>Cross-site child</h2>');
      return;
    }
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Fixture server is not listening');
    response.end(`<title>Real extension fixture</title><h1>Relay works</h1><iframe src="http://localhost:${address.port}/child"></iframe><script>new Worker('/worker.js')</script>`);
  });
  let context: Awaited<ReturnType<typeof chromium.launchPersistentContext>> | undefined;
  let relay: CdpRelay | undefined;
  try {
    const port = await bridge.start();
    await new Promise<void>(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const pageUrl = `http://127.0.0.1:${address.port}/`;
    context = await chromium.launchPersistentContext(join(directory, 'profile'), {
      headless: true, executablePath: chromium.executablePath(),
      args: ['--site-per-process', `--disable-extensions-except=${extensionPath}`, `--load-extension=${extensionPath}`],
    });
    const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
    const popup = await context.newPage();
    await popup.goto(`chrome-extension://${new URL(worker.url()).host}/popup.html`);
    await popup.locator('#status-label').waitFor();
    await popup.waitForFunction(() => document.querySelector('#status-label')?.textContent !== '检查中…');
    assert.equal(await popup.locator('#token-input').count(), 0);
    assert.equal(await popup.locator('#port-input').isVisible(), false, '端口默认收进高级选项');
    await popup.locator('#advanced-options summary').click();
    await popup.locator('#port-input').fill(String(port));
    await popup.locator('#save-port-btn').click();
    await popup.waitForFunction(() => document.querySelector('#status-dot')?.getAttribute('data-status') === 'pending_approval');
    let pendingRequestId = '';
    for (let attempt = 0; attempt < 200 && !pendingRequestId; attempt++) {
      pendingRequestId = bridge.getTree().pendingPairings[0]?.requestId ?? '';
      if (!pendingRequestId) await new Promise(resolveWait => setTimeout(resolveWait, 25));
    }
    const pending = bridge.getTree().pendingPairings[0];
    assert.ok(pending);
    assert.equal(await popup.locator('#verification-code').textContent(), pending.verificationCode);
    await bridge.respondPairing(pending.requestId, true);
    await popup.waitForFunction(() => document.querySelector('#status-dot')?.getAttribute('data-status') === 'connected');
    const page = await context.newPage();
    await page.goto(pageUrl);
    let target: { browserId: string; tabId: number } | undefined;
    for (let attempt = 0; attempt < 200 && !target; attempt++) {
      const browser = bridge.getTree().browsers[0];
      const tab = browser?.tabs.find(item => item.url === pageUrl);
      if (browser && tab) target = { browserId: browser.browserId, tabId: tab.tabId };
      else await new Promise(resolveWait => setTimeout(resolveWait, 25));
    }
    assert.ok(target, '真实扩展应同步测试标签');
    const events: BrowserCdpEvent[] = [];
    const unsubscribe = bridge.onCdpEvent(event => events.push(event));
    relay = new CdpRelay(bridge, target.browserId, target.tabId);
    const connected = await chromium.connectOverCDP(await relay.start(), { timeout: 10000 });
    const relayedPage = connected.contexts()[0]!.pages()[0]!;
    assert.equal(await relayedPage.title(), 'Real extension fixture');
    assert.equal(await relayedPage.frameLocator('iframe').locator('h2').textContent({ timeout: 5000 }), 'Cross-site child');
    const attached = events.find(event => event.method === 'Target.attachedToTarget'
      && (event.params as { targetInfo?: { type?: string } })?.targetInfo?.type === 'iframe');
    assert.ok(attached, '应收到真实跨站 iframe 子会话');
    const childSession = (attached.params as { sessionId: string }).sessionId;
    assert.ok(events.some(event => event.sessionId === childSession), '应透传真实子会话事件');
    assert.ok(events.some(event => event.method === 'Target.attachedToTarget'
      && (event.params as { targetInfo?: { type?: string } })?.targetInfo?.type === 'worker'), '应收到真实 worker 子会话');
    await relay.close();
    unsubscribe();
    assert.equal(await page.title(), 'Real extension fixture');
    assert.equal(page.isClosed(), false);
    await connected.close();
  } finally {
    await relay?.close();
    await context?.close();
    await bridge.close();
    await new Promise<void>(resolveClose => server.close(() => resolveClose()));
    await rm(directory, { recursive: true, force: true });
  }
});

test('外部 onTabDetached 时中转立即断开连接、拒绝后续连入且 close 不重复 detach', async () => {
  let emitDetach: ((event: BrowserTabDetachedEvent) => void) | undefined;
  let detaches = 0;
  const relay = new CdpRelay({
    async attachDebugger() {},
    async detachDebugger() { detaches += 1; },
    async sendCdpCommand(_browserId, _tabId, method) {
      if (method === 'Target.getTargetInfo') return { targetInfo: { targetId: 'tab', type: 'page', title: '', url: '' } };
      return {};
    },
    onCdpEvent() { return () => {}; },
    onTabDetached(listener) {
      emitDetach = listener;
      return () => { emitDetach = undefined; };
    },
  }, 'fixture', 1);
  const endpoint = await relay.start();
  const socket1 = new WebSocket(endpoint);
  let socket2: WebSocket | undefined;
  try {
    await new Promise<void>((resolveOpen, rejectOpen) => {
      socket1.addEventListener('open', () => resolveOpen(), { once: true });
      socket1.addEventListener('error', rejectOpen, { once: true });
    });
    const closed1 = new Promise<{ code: number }>((resolveClose) => {
      socket1.addEventListener('close', event => resolveClose({ code: event.code }), { once: true });
    });
    emitDetach?.({ browserId: 'fixture', tabId: 1, reason: 'canceled_by_user' });
    assert.equal((await closed1).code, 1001);
    assert.equal(relay.isConnected(), false);

    socket2 = new WebSocket(endpoint);
    const closed2 = new Promise<{ code: number }>((resolveClose) => {
      socket2!.addEventListener('close', event => resolveClose({ code: event.code }), { once: true });
    });
    assert.equal((await closed2).code, 1008);

    await relay.close();
    assert.equal(detaches, 0);
  } finally {
    socket1.close();
    socket2?.close();
    await relay.close();
  }
});

test('慢速帧确认不阻塞普通动作，也不会重排后续会话释放与启动命令', async () => {
  let releaseAck!: () => void;
  let enteredAck!: () => void;
  const blockedAck = new Promise<void>(resolve => { releaseAck = resolve; });
  const waitingAck = new Promise<void>(resolve => { enteredAck = resolve; });
  const relay = new CdpRelay({
    async attachDebugger() {},
    async detachDebugger() {},
    async sendCdpCommand(_browserId, _tabId, method) {
      if (method === 'Target.getTargetInfo') return { targetInfo: { targetId: 'tab', type: 'page', title: '', url: '' } };
      if (method === 'Page.screencastFrameAck') { enteredAck(); await blockedAck; }
      return {};
    },
    onCdpEvent() { return () => {}; },
  }, 'fixture', 1);
  const endpoint = await relay.start();
  const socket = new WebSocket(endpoint);
  try {
    await new Promise<void>((resolve, reject) => {
      socket.addEventListener('open', () => resolve(), { once: true });
      socket.addEventListener('error', reject, { once: true });
    });
    const messages: Record<string, unknown>[] = [];
    socket.addEventListener('message', event => messages.push(JSON.parse(String(event.data))));
    const response = async (id: number) => {
      for (let attempt = 0; attempt < 200 && !messages.some(message => message.id === id); attempt++) {
        await new Promise(resolve => setTimeout(resolve, 5));
      }
      return messages.find(message => message.id === id);
    };
    socket.send(JSON.stringify({ id: 1, method: 'Target.setAutoAttach', params: { autoAttach: true } }));
    assert.ok(await response(1));
    socket.send(JSON.stringify({ id: 2, method: 'Target.attachToBrowserTarget' }));
    const browserSession = ((await response(2))?.result as { sessionId: string }).sessionId;
    socket.send(JSON.stringify({ id: 3, method: 'Target.attachToTarget',
      params: { targetId: 'tab', flatten: true }, sessionId: browserSession }));
    const streamSession = ((await response(3))?.result as { sessionId: string }).sessionId;
    socket.send(JSON.stringify({ id: 4, method: 'Page.startScreencast', sessionId: streamSession }));
    socket.send(JSON.stringify({ id: 5, method: 'Page.screencastFrameAck', sessionId: streamSession }));
    await waitingAck;
    socket.send(JSON.stringify({ id: 10, method: 'Input.dispatchMouseEvent',
      params: { type: 'mouseMoved', x: 10, y: 20 }, sessionId: streamSession }));
    assert.ok((await response(10))?.result, '帧确认未返回时普通浏览器动作仍应转发');
    socket.send(JSON.stringify({ id: 6, method: 'Page.stopScreencast', sessionId: streamSession }));
    socket.send(JSON.stringify({ id: 7, method: 'Target.detachFromTarget',
      params: { sessionId: streamSession }, sessionId: browserSession }));
    socket.send(JSON.stringify({ id: 8, method: 'Target.attachToTarget',
      params: { targetId: 'tab', flatten: true }, sessionId: browserSession }));
    assert.equal(await response(6), undefined, '帧确认完成前不得提前处理停止命令');
    assert.equal(await response(7), undefined, '帧确认完成前不得提前释放会话');
    assert.equal(await response(8), undefined, '帧确认完成前不得提前创建替代会话');
    releaseAck();
    assert.ok((await response(4))?.result, '首次启动应成功');
    const attached = await response(8);
    assert.ok(attached?.result, `释放与重连不得被帧确认阻塞或重排: ${JSON.stringify(attached)}`);
    const nextSession = (attached.result as { sessionId: string }).sessionId;
    socket.send(JSON.stringify({ id: 9, method: 'Page.startScreencast', sessionId: nextSession }));
    assert.ok((await response(9))?.result, '新会话应仍可启动 screencast');
  } finally {
    releaseAck();
    socket.close();
    await relay.close();
  }
});

test('会话创建响应交付前断开时不得挂起 newCDPSession', { timeout: 10000 }, async () => {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  await page.setContent('<title>Detach race</title>');
  let cdp: CDPSession | undefined;
  let emitDetach: ((event: BrowserTabDetachedEvent) => void) | undefined;
  const relay = new CdpRelay({
    async attachDebugger() { cdp = await page.context().newCDPSession(page); },
    async detachDebugger() { await cdp?.detach().catch(() => {}); },
    async sendCdpCommand(_browserId, _tabId, method, params) {
      return cdp!.send(method as 'Runtime.evaluate', params as never);
    },
    onCdpEvent() { return () => {}; },
    onTabDetached(listener) { emitDetach = listener; return () => { emitDetach = undefined; }; },
  }, 'fixture', 1);
  let connected: Awaited<ReturnType<typeof chromium.connectOverCDP>> | undefined;
  try {
    connected = await chromium.connectOverCDP(await relay.start(), { timeout: 3000 });
    const relayedPage = connected.contexts()[0]!.pages()[0]!;
    const send = relay['send'].bind(relay);
    relay['send'] = (connection, message) => {
      const result = (message as { result?: { sessionId?: string } }).result;
      if (result?.sessionId?.startsWith('screencast-')) {
        emitDetach?.({ browserId: 'fixture', tabId: 1, reason: 'canceled_by_user' });
        return;
      }
      send(connection, message);
    };
    const creating = relayedPage.context().newCDPSession(relayedPage);
    const outcome = await Promise.race([
      creating.then(() => 'resolved', () => 'rejected'),
      new Promise<'pending'>(resolve => setTimeout(() => resolve('pending'), 1000)),
    ]);
    assert.notEqual(outcome, 'pending', '断连必须结束未交付的 newCDPSession，不得留下永久 pending');
    assert.equal(outcome, 'rejected');
  } finally {
    await relay.close();
    await connected?.close();
    await browser.close();
  }
});

test('主会话普通命令严格按 FIFO 顺序执行，防止 Runtime.enable 抢跑 Page.getFrameTree', async () => {
  const serverOrder: string[] = [];
  const recvOrder: string[] = [];
  let releaseFrameTree!: () => void;
  const frameTreeStarted = new Promise<void>(resolve => { releaseFrameTree = resolve; });
  const relay = new CdpRelay({
    async attachDebugger() {},
    async detachDebugger() {},
    async sendCdpCommand(_browserId, _tabId, method) {
      if (method === 'Target.getTargetInfo') return { targetInfo: { targetId: 'tab', type: 'page', title: '', url: '' } };
      serverOrder.push(`dispatch:${method}`);
      if (method === 'Page.getFrameTree') {
        releaseFrameTree();
        await new Promise(resolve => setTimeout(resolve, 25));
        serverOrder.push('resolve:Page.getFrameTree');
        return { frameTree: { frame: { id: 'tab' } } };
      }
      serverOrder.push(`resolve:${method}`);
      return {};
    },
    onCdpEvent() { return () => {}; },
  }, 'fixture', 1);
  const endpoint = await relay.start();
  const socket = new WebSocket(endpoint);
  try {
    await new Promise<void>((resolve, reject) => {
      socket.addEventListener('open', () => resolve(), { once: true });
      socket.addEventListener('error', reject, { once: true });
    });
    const messages: Record<string, unknown>[] = [];
    socket.addEventListener('message', event => {
      const msg = JSON.parse(String(event.data)) as Record<string, unknown>;
      messages.push(msg);
      if (msg.id === 2) recvOrder.push('recv:Page.getFrameTree');
      if (msg.id === 3) recvOrder.push('recv:Runtime.enable');
    });
    socket.send(JSON.stringify({ id: 1, method: 'Target.setAutoAttach', params: { autoAttach: true } }));
    for (let attempt = 0; attempt < 100 && !messages.some(m => m.id === 1); attempt++) {
      await new Promise(resolve => setTimeout(resolve, 5));
    }
    const rootSession = (messages.find(m => m.method === 'Target.attachedToTarget')?.params as { sessionId: string }).sessionId;
    socket.send(JSON.stringify({ id: 2, method: 'Page.getFrameTree', sessionId: rootSession }));
    socket.send(JSON.stringify({ id: 3, method: 'Runtime.enable', sessionId: rootSession }));
    await frameTreeStarted;
    for (let attempt = 0; attempt < 200 && !messages.some(m => m.id === 3); attempt++) {
      await new Promise(resolve => setTimeout(resolve, 5));
    }
    assert.ok(messages.some(m => m.id === 2));
    assert.ok(messages.some(m => m.id === 3));
    assert.deepEqual(serverOrder, [
      'dispatch:Page.getFrameTree',
      'resolve:Page.getFrameTree',
      'dispatch:Runtime.enable',
      'resolve:Runtime.enable',
    ]);
    assert.deepEqual(recvOrder, [
      'recv:Page.getFrameTree',
      'recv:Runtime.enable',
    ]);
  } finally {
    socket.close();
    await relay.close();
  }
});
