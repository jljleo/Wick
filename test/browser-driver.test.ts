import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { chromium } from 'playwright-core';
import { BrowserBridgeServer } from '../src/browser-bridge.ts';
import { BrowserDriver } from '../src/browser-driver.ts';
import { BrowserPeerSession } from '../src/browser-peer.ts';
import { Store } from '../src/store.ts';
import { Workbench } from '../src/workbench.ts';
import { FakeRuntime, settings } from './agent-fixture.ts';

function readJpegSize(bytes: Buffer): { width: number; height: number } {
  assert.equal(bytes.subarray(0, 2).toString('hex'), 'ffd8', '必须是有效 JPEG SOI');
  let offset = 2;
  while (offset + 3 < bytes.length) {
    assert.equal(bytes[offset++], 0xff);
    while (bytes[offset] === 0xff) offset++;
    const marker = bytes[offset++];
    assert.ok(marker !== undefined && marker !== 0xd9 && marker !== 0xda, '未找到 JPEG SOF 帧头');
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    const length = bytes.readUInt16BE(offset);
    assert.ok(length >= 2 && offset + length <= bytes.length, 'JPEG 段长度无效');
    const isFrame = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isFrame) {
      assert.ok(length >= 7, 'JPEG SOF 段长度不足');
      return { width: bytes.readUInt16BE(offset + 5), height: bytes.readUInt16BE(offset + 3) };
    }
    offset += length;
  }
  throw new Error('未找到 JPEG SOF 帧头');
}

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
    const frames: Parameters<Parameters<BrowserDriver['startScreencast']>[0]>[0][] = [];
    const acknowledgements: number[] = [];
    const ackTimes: number[] = [];
    let acknowledge!: () => void;
    const ack = new Promise<void>(resolveAck => { acknowledge = resolveAck; });
    const forwarded = bridge.sendCdpCommand.bind(bridge);
    bridge.sendCdpCommand = async (browserId, tabId, method, params, sessionId) => {
      if (method === 'Page.screencastFrameAck') {
        acknowledgements.push((params as { sessionId: number }).sessionId);
        ackTimes.push(Date.now());
        acknowledge();
      }
      return forwarded(browserId, tabId, method, params, sessionId);
    };
    const firstFrame = new Promise<void>((resolveFrame, rejectFrame) => {
      const timeout = setTimeout(() => rejectFrame(new Error('等待真实扩展 screencast 首帧超时')), 10000);
      void driver!.startScreencast(frame => {
        frames.push(frame);
        if (frames.length === 1) { clearTimeout(timeout); resolveFrame(); }
      }).catch(error => { clearTimeout(timeout); rejectFrame(error); });
    });
    await firstFrame;
    const readFrameRgb = (data: string) => page.evaluate(async b64 => {
      const img = new Image();
      img.src = `data:image/jpeg;base64,${b64}`;
      await img.decode();
      const canvas = document.createElement('canvas');
      canvas.width = img.width;
      canvas.height = img.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('2d context unavailable');
      ctx.drawImage(img, 0, 0);
      const pixel = ctx.getImageData(Math.max(0, img.width - 40), Math.max(0, img.height - 40), 1, 1).data;
      return [pixel[0] ?? 0, pixel[1] ?? 0, pixel[2] ?? 0] as const;
    }, data);
    const waitFrameColor = async (predicate: (rgb: readonly [number, number, number]) => boolean, message: string) => {
      let lastRgb: readonly [number, number, number] = [0, 0, 0];
      for (let attempt = 0; attempt < 40; attempt++) {
        const latest = frames.at(-1);
        if (latest) {
          lastRgb = await readFrameRgb(latest.data);
          if (predicate(lastRgb)) return lastRgb;
        }
        await new Promise(done => setTimeout(done, 25));
      }
      assert.fail(`${message} (最后像素=${JSON.stringify(lastRgb)}, 总帧数=${frames.length})`);
    };
    await new Promise(done => setTimeout(done, 20));
    await page.evaluate(() => {
      document.body.style.background = '#ff0000';
      document.querySelector('#result')!.textContent = 'single-update';
    });
    await ack;
    assert.ok(acknowledgements.length > 0);
    assert.equal(acknowledgements[0], frames[0]!.sessionId);
    const jpegBytes = Buffer.from(frames[0]!.data, 'base64');
    assert.equal(jpegBytes.subarray(0, 3).toString('hex'), 'ffd8ff');
    const decodedSize = readJpegSize(jpegBytes);
    assert.equal(frames[0]!.viewport.width, 1920);
    assert.ok(frames[0]!.viewport.height > 0);
    assert.equal(frames[0]!.width, decodedSize.width);
    assert.equal(frames[0]!.height, decodedSize.height);
    assert.ok(frames[0]!.width > 1200 && frames[0]!.width <= 1280, `实际 JPEG 宽度应在 (1200, 1280] 之间: ${frames[0]!.width}`);
    assert.ok(frames[0]!.width < frames[0]!.viewport.width);
    assert.equal(frames[0]!.height, Math.round(1280 * frames[0]!.viewport.height / frames[0]!.viewport.width));
    await waitFrameColor(([r, g, b]) => r > 200 && g < 50 && b < 50, '初始帧后单次重绘应更新到红色画面');

    const pulseAckStart = ackTimes.length;
    const pulseTimer = setInterval(() => {
      void page.locator('#result').evaluate(element => {
        element.textContent = element.textContent === 'a' ? 'b' : 'a';
      }).catch(() => {});
    }, 30);
    try {
      for (let attempt = 0; attempt < 200 && ackTimes.length < pulseAckStart + 2; attempt++) {
        await new Promise(done => setTimeout(done, 20));
      }
    } finally {
      clearInterval(pulseTimer);
    }
    assert.ok(ackTimes.length >= pulseAckStart + 2, '活跃动画期间应收到连续延迟 ack');
    assert.ok(ackTimes[1]! - ackTimes[0]! >= 100, `源头 ack 间隔应受背压节流 (>=100ms): ${ackTimes[1]! - ackTimes[0]!}`);
    assert.ok(ackTimes[pulseAckStart + 1]! - ackTimes[pulseAckStart]! >= 100,
      `活跃动画连续 ack 间隔应受背压节流 (>=100ms): ${ackTimes[pulseAckStart + 1]! - ackTimes[pulseAckStart]!}`);
    await new Promise(done => setTimeout(done, 15));
    await page.evaluate(() => {
      document.body.style.background = '#0000ff';
      document.querySelector('#result')!.textContent = 'final-blue';
    });
    await waitFrameColor(([r, g, b]) => b > 200 && r < 50 && g < 50, '脉冲后单次终态重绘应收敛到蓝色画面');
    const quietCountStart = frames.length;
    await new Promise(done => setTimeout(done, 500));
    assert.ok(frames.length - quietCountStart < 4,
      `静止页面不应触发持续补拍反馈环路（500ms 新增 ${frames.length - quietCountStart} 帧）`);
    const liveObserved = await driver.observe();
    const liveInput = liveObserved.snapshot.match(/textbox "Query" \[ref=([^\]]+)\]/)?.[1];
    const liveButton = liveObserved.snapshot.match(/button "Go" \[ref=([^\]]+)\]/)?.[1];
    assert.ok(liveInput && liveButton);
    await driver.fill(liveInput, 'during-live');
    await driver.click(liveButton);
    assert.equal(await page.locator('#result').textContent(), 'during-live');
    await driver.stopScreencast();
    const stoppedFrameCount = frames.length;
    const ackCountAtStop = acknowledgements.length;
    await page.locator('#result').evaluate(element => { element.textContent = 'stopped'; });
    await new Promise(done => setTimeout(done, 160));
    assert.equal(frames.length, stoppedFrameCount, '最后一个订阅退出后应停止 screencast');
    assert.equal(acknowledgements.length, ackCountAtStop, 'stopScreencast 后不得发送延迟中的 ack');
    await driver.startScreencast(frame => frames.push(frame));
    await driver.close();
    const closedFrameCount = frames.length;
    await new Promise(done => setTimeout(done, 150));
    assert.equal(frames.length, closedFrameCount, '关闭驱动后不得继续出帧');
    assert.equal(page.isClosed(), false);
    assert.equal(await page.title(), 'Driver fixture');
    const store = new Store(join(directory, 'tasks.sqlite'));
    const runtime = new FakeRuntime(async turn => {
      const observed = await turn.onPeerAction({ kind: 'browser', action: { name: 'observe', ...target, screenshot: true } });
      assert.ok(observed.kind === 'browser' && observed.ok);
      const ref = observed.data?.snapshot?.match(/button "Go"(?: \[[^\]]+\])* \[ref=([^\]]+)\]/)?.[1];
      assert.ok(ref);
      const clicked = await turn.onPeerAction({ kind: 'browser', action: { name: 'click', ...target, ref } });
      assert.ok(clicked.kind === 'browser' && clicked.ok && clicked.data?.x);
      return { text: '完成' };
    });
    const lead = new Workbench({ store, agent: runtime, directory, settings,
      browser: cwd => new BrowserPeerSession(bridge, cwd) });
    try {
      const task = lead.createTask({ title: '真实桥接动作' });
      lead.sendTaskMessage({ taskId: task.id, text: '观察并点击' });
      await lead.wait(task.primarySessionId);
      assert.equal(lead.getTask(task.id).runs[0]?.status, 'succeeded');
      const event = lead.events(task.id).find(item => item.browserAction?.screenshot);
      assert.ok(event?.browserAction?.screenshot);
      assert.match(await lead.taskScreenshot({ taskId: task.id, sessionId: task.primarySessionId,
        eventId: event.id, path: event.browserAction.screenshot }), /^data:image\/png;base64,/);
      assert.ok(lead.events(task.id).some(item => item.browserAction?.name === 'click' && item.browserAction.x !== undefined));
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
