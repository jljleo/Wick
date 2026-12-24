import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { chromium } from 'playwright-core';
import { BrowserBridgeServer } from '../src/browser/browser-bridge.ts';
import { BrowserDriver } from '../src/browser/browser-driver.ts';
import { BrowserPeerSession } from '../src/browser/browser-peer.ts';
import { Store } from '../src/storage/store.ts';
import { Workbench } from '../src/core/workbench.ts';
import { FakeRuntime, settings } from './agent-fixture.ts';

test('真实扩展驱动单标签动作并在释放后保留标签', { timeout: 60000 }, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'codelead-driver-'));
  const extensionPath = resolve('extensions/chromium');
  const bridge = new BrowserBridgeServer({ directory, extensionPath, port: 0 });
  const server = http.createServer((_request, response) => {
    response.writeHead(200, { 'content-type': 'text/html' });
    response.end('<title>Driver fixture</title><label>Query <input></label><button onclick="document.querySelector(\'#result\').textContent=document.querySelector(\'input\').value">Go</button><p id="result"></p><div style="height:3000px"></div>');
  });
  let context: Awaited<ReturnType<typeof chromium.launchPersistentContext>> | undefined;
  let driver: BrowserDriver | undefined;
  try {
    const port = await bridge.start();
    await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const url = `http://127.0.0.1:${address.port}/`;
    context = await chromium.launchPersistentContext(join(directory, 'profile'), {
      headless: true, executablePath: chromium.executablePath(),
      args: ['--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding',
        `--disable-extensions-except=${extensionPath}`, `--load-extension=${extensionPath}`],
    });
    const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
    const popup = await context.newPage();
    await popup.goto(`chrome-extension://${new URL(worker.url()).host}/popup.html`);
    await popup.waitForFunction(() => document.querySelector('#status-label')?.textContent !== '检查中…');
    assert.equal(await popup.locator('#token-input').count(), 0);
    assert.equal(await popup.locator('#port-input').isVisible(), false, '端口默认收进高级选项');
    await popup.locator('#advanced-options summary').click();
    await popup.locator('#port-input').fill(String(port));
    await popup.locator('#save-port-btn').click();
    let pendingRequestId = '';
    for (let attempt = 0; attempt < 200 && !pendingRequestId; attempt++) {
      pendingRequestId = bridge.getTree().pendingPairings[0]?.requestId ?? '';
      if (!pendingRequestId) await new Promise(resolveWait => setTimeout(resolveWait, 25));
    }
    const pending = bridge.getTree().pendingPairings[0];
    assert.ok(pending);
    // The default port can also be awaiting approval while the popup switches to the test bridge.
    await popup.waitForFunction(code =>
      document.querySelector('#status-dot')?.getAttribute('data-status') === 'pending_approval' &&
      document.querySelector('#verification-code')?.textContent === code, pending.verificationCode, { timeout: 5000 });
    assert.equal(await popup.locator('#verification-code').textContent(), pending.verificationCode);
    await bridge.respondPairing(pending.requestId, true);
    await popup.waitForFunction(() => document.querySelector('#status-dot')?.getAttribute('data-status') === 'connected');
    const page = await context.newPage();
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.goto(url);
    await page.bringToFront();
    let target: { browserId: string; tabId: number } | undefined;
    for (let attempt = 0; attempt < 200 && !target; attempt++) {
      const browser = bridge.getTree().browsers[0];
      const tab = browser?.tabs.find(item => item.url === url);
      if (browser && tab) target = { browserId: browser.browserId, tabId: tab.tabId };
      else await new Promise(done => setTimeout(done, 25));
    }
    assert.ok(target);
    driver = await BrowserDriver.connect(bridge, target.browserId, target.tabId);
    const observed = await driver.observe(true);
    assert.equal(observed.title, 'Driver fixture');
    assert.equal(observed.url, url);
    assert.equal(observed.screenshot?.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
    const input = observed.snapshot.match(/textbox "Query" \[ref=([^\]]+)\]/)?.[1];
    const button = observed.snapshot.match(/button "Go" \[ref=([^\]]+)\]/)?.[1];
    assert.ok(input && button, observed.snapshot);
    const fill = await driver.fill(input, 'hello');
    assert.ok(fill.x > 0 && fill.y > 0);
    const click = await driver.click(button);
    assert.ok(click.x > 0 && click.y > 0);
    assert.equal(await page.locator('#result').textContent(), 'hello');
    await driver.waitFor({ text: 'hello' });
    await driver.waitFor({ ms: 10 });
    await driver.press('Tab');
    await driver.scroll('down');
    await page.waitForFunction(() => window.scrollY > 0);
    await assert.rejects(driver.press('Control+L'));
    await assert.rejects(driver.navigate('file:///etc/passwd'));
    await assert.rejects(driver.waitFor({ ms: 60001 }));
    await page.locator('button').evaluate(element => element.remove());
    await assert.rejects(driver.click(button), { code: 'STALE_REF' });
    await driver.navigate(url);
    await assert.rejects(driver.click(button), { code: 'STALE_REF' });
    const fresh = await driver.observe();
    assert.match(fresh.snapshot, /button "Go"/);
    await assert.rejects(driver.click(button), { code: 'STALE_REF' });
    const shot = await driver.screenshot();
    assert.equal(shot.title, 'Driver fixture');
    assert.match(shot.url, /^http:\/\/127\.0\.0\.1:\d+\/$/);
    assert.equal(shot.screenshot.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
    // scale:'css' 保持视口像素尺寸，避免 Retina 原分辨率把帧撑爆。
    assert.equal(shot.screenshot.readUInt32BE(16), 1920);
    assert.equal(shot.screenshot.readUInt32BE(20), 1080);
    await assert.rejects(
      bridge.sendCdpCommand(target.browserId, target.tabId, 'Runtime.evaluate', {
        expression: `'x'.repeat(${16 * 1024 * 1024})`, returnByValue: true,
      }),
      (error: unknown) => error instanceof Error && error.message.includes('传输上限'),
      '超大 CDP 响应必须回退为小型错误帧而不是 1009 断连',
    );
    await driver.close();
    assert.equal(page.isClosed(), false);
    assert.equal(await page.title(), 'Driver fixture');
    const store = new Store(join(directory, 'tasks.sqlite'));
    const runtime = new FakeRuntime(async turn => {
      const observed = await turn.onPeerAction({ kind: 'capability', capability: 'browser', action: { name: 'observe', ...target, screenshot: true } });
      assert.ok(observed.kind === 'capability' && observed.ok);
      const data = observed.data as { snapshot?: string; x?: number } | undefined;
      const ref = data?.snapshot?.match(/button "Go"(?: \[[^\]]+\])* \[ref=([^\]]+)\]/)?.[1];
      assert.ok(ref);
      const clicked = await turn.onPeerAction({ kind: 'capability', capability: 'browser', action: { name: 'click', ...target, ref } });
      assert.ok(clicked.kind === 'capability' && clicked.ok && (clicked.data as { x?: number } | undefined)?.x);
      return { text: '完成' };
    });
    const lead = new Workbench({ store, agent: runtime, directory, settings,
      browser: cwd => new BrowserPeerSession(bridge, cwd) });
    try {
      const home = lead.ensureHome();
      await lead.sendHomeMessage({ text: '观察并点击' });
      assert.equal(lead.getHome()!.runs[0]?.status, 'succeeded');
      const event = lead.events(home.id).find(item => item.browserAction?.screenshot);
      assert.ok(event?.browserAction?.screenshot);
      assert.match(await lead.taskScreenshot({ taskId: home.id, sessionId: home.primarySessionId,
        eventId: event.id, path: event.browserAction.screenshot }), /^data:image\/png;base64,/);
      assert.ok(lead.events(home.id).some(item => item.browserAction?.name === 'click' && item.browserAction.x !== undefined));
      assert.equal(page.isClosed(), false);
    } finally {
      await lead.shutdown();
      store.close();
    }
  } finally {
    await driver?.close();
    await context?.close();
    await bridge.close();
    await new Promise<void>(done => server.close(() => done()));
    await rm(directory, { recursive: true, force: true });
  }
});
