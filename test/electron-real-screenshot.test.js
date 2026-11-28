import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import http from 'node:http';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { _electron as electron, chromium } from 'playwright';
import electronPath from 'electron';
import { Store } from '../src/storage/store.ts';
import { Workbench } from '../src/core/workbench.ts';
import { defaultPiSettings } from '../src/pi/pi-contract.ts';
import { BROWSER_AGENT_TOOL_IDS } from '../src/storage/workspace-contract.ts';
import { startBridgeChromiumClient } from './fixtures/bridge-chromium-client.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));

async function prepare(directory, settings) {
  const profile = join(directory, 'profile');
  const data = join(profile, 'data');
  const appDirectory = join(directory, 'app');
  await mkdir(join(appDirectory, 'dist', 'electron'), { recursive: true });
  await mkdir(join(data, 'pi'), { recursive: true });
  await writeFile(join(data, 'pi', 'settings.json'), JSON.stringify(settings));
  await writeFile(join(appDirectory, 'package.json'), JSON.stringify({
    name: 'goallead-test',
    version: '1.0.0',
    type: 'module',
    main: 'dist/electron/main.mjs',
  }));
  await symlink(join(root, 'node_modules'), join(appDirectory, 'node_modules'), 'dir');
  await cp(join(root, 'dist'), join(appDirectory, 'dist'), { recursive: true });
  await build({
    entryPoints: [join(root, 'src/pi/pi-worker.ts')],
    outfile: join(appDirectory, 'dist/electron/pi-worker.mjs'),
    bundle: true,
    packages: 'external',
    platform: 'node',
    format: 'esm',
    target: 'node24',
    plugins: [{
      name: 'faux-pi-runtime',
      setup(plugin) {
        plugin.onResolve({ filter: /^\.\/pi-agent(?:\.ts)?$/ }, args =>
          args.importer.endsWith(join(root, 'src/pi/pi-session.ts'))
            || args.importer.endsWith(join(root, 'src/pi/pi-worker.ts'))
            ? { path: join(root, 'test/fixtures/pi-agent-faux.ts') }
            : undefined);
      },
    }],
  });
  return { profile, data, appDirectory };
}

async function seedTask(data, title, settings) {
  const store = new Store(join(data, 'tasks.sqlite'));
  try {
    const lead = new Workbench({
      store,
      agent: { openAgent() { throw new Error('种子阶段不得执行'); } },
      directory: data,
      settings: () => settings,
    });
    return lead.createTask({ title, model: settings.agent });
  } finally {
    store.close();
  }
}

async function launch(appDirectory, profile) {
  const env = { ...process.env, GOALLEAD_USER_DATA_DIR: profile, GOALLEAD_BRIDGE_PORT: '0' };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.ELECTRON_RENDERER_URL;
  const app = await electron.launch({ executablePath: electronPath, args: [appDirectory], env, timeout: 30000 });
  const page = await app.firstWindow({ timeout: 30000 });
  await page.waitForLoadState('domcontentloaded');
  return { app, page };
}

async function waitForFileText(file, text, timeout = 30000) {
  const deadline = Date.now() + timeout;
  while (!(await readFile(file, 'utf8').catch(() => '')).includes(text)) {
    if (Date.now() > deadline) throw new Error(`等待日志超时：${text}`);
    await new Promise(resolve => setTimeout(resolve, 20));
  }
}

async function waitForAgent(page, timeout = 30000) {
  const deadline = Date.now() + timeout;
  while (true) {
    const state = await page.evaluate(() => window.goallead.getAgentState());
    if (state.available && !state.configurationLocked) return;
    if (Date.now() > deadline) throw new Error('未能确认模型运行时可用');
    await new Promise(resolve => setTimeout(resolve, 20));
  }
}

async function waitForStatus(page, taskId, status, timeout = 60000) {
  const deadline = Date.now() + timeout;
  while (true) {
    const detail = await page.evaluate(id => window.goallead.getTask({ taskId: id }), taskId);
    if (detail.task.status === status) return detail;
    if (Date.now() > deadline) throw new Error(`任务未进入 ${status}，当前为 ${detail.task.status}`);
    await new Promise(resolve => setTimeout(resolve, 50));
  }
}

const COMPANION_MODE_SIZES = {
  pill: [260, 48],
  command: [520, 160],
  expanded: [460, 640],
  wide: [760, 680],
};

async function setCompanionViewport(app, page, mode) {
  const [width, height] = COMPANION_MODE_SIZES[mode];
  await page.evaluate(nextMode => window.goallead.setCompanionMode({ mode: nextMode }), mode);
  await page.waitForFunction(
    ([w, h]) => window.innerWidth === w && window.innerHeight === h,
    [width, height],
    { timeout: 15000 },
  );
  const actual = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getSize());
  assert.deepEqual(actual, [width, height], `Companion mode ${mode} window size mismatch`);
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}

async function selectTaskSpace(page, taskId) {
  if (!(await page.locator('#companion-card').isVisible().catch(() => false))) {
    await page.evaluate(() => window.goallead.setCompanionMode({ mode: 'expanded' }));
    await page.locator('#companion-card').waitFor({ state: 'visible', timeout: 15000 });
  }
  await page.locator('#toggle-task-history').click({ timeout: 15000 });
  await page.locator(`[data-space-id="${taskId}"]`).click({ timeout: 15000 });
  await page.locator(`#companion-card[data-task-id="${taskId}"]`).waitFor({ state: 'visible', timeout: 15000 });
}

async function assertWorkspaceGeometry(page, label, { expectResultBarAligned = false } = {}) {
  const report = await page.evaluate(() => {
    const selectors = [
      '#companion-card',
      '.companion-header',
      '.companion-status-strip',
      '#companion-records-toggle',
      '#command-dock',
      '.command-dock__bar',
      '#send',
      '#result-card',
      '#companion-result-reopen',
      '#task-records-panel',
    ];
    const items = {};
    for (const selector of selectors) {
      const node = document.querySelector(selector);
      if (!node) continue;
      const rect = node.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) continue;
      items[selector] = {
        left: Math.round(rect.left),
        right: Math.round(rect.right),
        top: Math.round(rect.top),
        bottom: Math.round(rect.bottom),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
      };
    }
    const visibleChildrenRects = node => {
      if (!node) return [];
      return [...node.children]
        .map(child => child.getBoundingClientRect())
        .filter(rect => rect.width > 0 && rect.height > 0);
    };
    const card = document.querySelector('#companion-card');
    const header = document.querySelector('.companion-header');
    const actionsNode = document.querySelector('.companion-header__actions');
    const actionsChildRects = visibleChildrenRects(actionsNode);
    const leftNode = document.querySelector('.companion-header__left');
    const leftChildRects = visibleChildrenRects(leftNode);
    const resultBody = document.querySelector('.result-card__body');
    return {
      innerWidth: window.innerWidth,
      innerHeight: window.innerHeight,
      docScrollWidth: document.documentElement.scrollWidth,
      cardScrollWidth: card ? card.scrollWidth : 0,
      cardClientWidth: card ? card.clientWidth : 0,
      headerScrollWidth: header ? header.scrollWidth : 0,
      headerClientWidth: header ? header.clientWidth : 0,
      actionsScrollWidth: actionsNode ? actionsNode.scrollWidth : 0,
      actionsClientWidth: actionsNode ? actionsNode.clientWidth : 0,
      resultBodyOverflow: resultBody
        ? { scrollWidth: resultBody.scrollWidth, clientWidth: resultBody.clientWidth }
        : null,
      oldContainers: document.querySelectorAll('.dynamic-island, .result-card--recovery').length,
      items,
      headerLeft: leftNode ? {
        right: Math.max(leftNode.getBoundingClientRect().right, ...leftChildRects.map(rect => rect.right)),
      } : null,
      headerRight: actionsNode ? {
        left: actionsChildRects.length
          ? Math.min(...actionsChildRects.map(rect => rect.left))
          : actionsNode.getBoundingClientRect().left,
        right: actionsChildRects.length
          ? Math.max(...actionsChildRects.map(rect => rect.right))
          : actionsNode.getBoundingClientRect().right,
      } : null,
    };
  });

  assert.equal(report.oldContainers, 0, `${label}: unexpected legacy layout containers`);
  assert.ok(
    report.docScrollWidth <= report.innerWidth,
    `${label}: document overflow ${report.docScrollWidth} > ${report.innerWidth}`,
  );
  assert.ok(
    report.cardScrollWidth <= report.cardClientWidth + 1,
    `${label}: companion card overflow ${report.cardScrollWidth} > ${report.cardClientWidth}`,
  );
  assert.ok(
    report.headerScrollWidth <= report.headerClientWidth + 1,
    `${label}: companion header overflow ${report.headerScrollWidth} > ${report.headerClientWidth}`,
  );
  assert.ok(
    report.actionsScrollWidth <= report.actionsClientWidth + 1,
    `${label}: header actions overflow ${report.actionsScrollWidth} > ${report.actionsClientWidth}`,
  );
  if (report.resultBodyOverflow) {
    assert.ok(
      report.resultBodyOverflow.scrollWidth <= report.resultBodyOverflow.clientWidth + 1,
      `${label}: result body overflow ${report.resultBodyOverflow.scrollWidth} > ${report.resultBodyOverflow.clientWidth}`,
    );
  }
  for (const selector of ['#companion-card', '.companion-header', '.companion-status-strip', '#companion-records-toggle', '#command-dock', '.command-dock__bar', '#send']) {
    assert.ok(report.items[selector], `${label}: expected visible ${selector}`);
  }
  for (const [selector, rect] of Object.entries(report.items)) {
    assert.ok(rect.left >= -1, `${label}: ${selector} clipped left (${rect.left})`);
    assert.ok(rect.right <= report.innerWidth + 1, `${label}: ${selector} clipped right (${rect.right} > ${report.innerWidth})`);
    assert.ok(rect.top >= -1, `${label}: ${selector} clipped top (${rect.top})`);
    assert.ok(rect.bottom <= report.innerHeight + 1, `${label}: ${selector} clipped bottom (${rect.bottom} > ${report.innerHeight})`);
  }
  if (report.headerLeft && report.headerRight) {
    assert.ok(report.headerLeft.right <= report.headerRight.left + 1, `${label}: header left overlaps actions`);
  }
  const strip = report.items['.companion-status-strip'];
  const bar = report.items['.command-dock__bar'];
  if (strip && bar) {
    assert.ok(strip.bottom <= bar.top + 1, `${label}: status strip overlaps command dock`);
  }
  if (expectResultBarAligned && report.items['#result-card'] && bar) {
    const card = report.items['#result-card'];
    const cardCenter = (card.left + card.right) / 2;
    const barCenter = (bar.left + bar.right) / 2;
    assert.ok(
      Math.abs(cardCenter - barCenter) <= 4,
      `${label}: #result-card center (${cardCenter}) !~ .command-dock__bar center (${barCenter})`,
    );
  }
}

test('正式 Electron 与真实 Chromium 扩展完成 list_tabs 隐私闭环', { timeout: 120000 }, async () => {
  const evidenceDirectory = join(root, 'work', 'list-tabs-privacy');
  await mkdir(evidenceDirectory, { recursive: true });
  const directory = await mkdtemp(join(root, 'work', 'electron-list-tabs-'));
  const settings = {
    ...defaultPiSettings(),
    agent: { provider: 'faux', model: 'faux-1', thinkingLevel: 'off' },
  };
  const html = await readFile(join(root, 'test/fixtures/browser-page.html'), 'utf8');
  const server = http.createServer((_request, response) => {
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    response.end(html);
  });
  let app;
  let context;
  let secondSocket;
  try {
    await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const pageUrl = `http://127.0.0.1:${address.port}/`;
    const { profile, data, appDirectory } = await prepare(directory, settings);
    const task = await seedTask(data, 'list_tabs 隐私闭环', settings);
    ({ app } = await launch(appDirectory, profile));
    const page = await app.firstWindow({ timeout: 30000 });
    await waitForAgent(page);
    const bridgeInfo = await page.evaluate(() => window.goallead.getBrowserBridgeInfo());
    assert.equal(bridgeInfo.running, true);

    const extensionPath = resolve(root, 'extensions/chromium');
    context = await chromium.launchPersistentContext(join(directory, 'chromium-profile'), {
      headless: true,
      executablePath: chromium.executablePath(),
      args: ['--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding',
        `--disable-extensions-except=${extensionPath}`, `--load-extension=${extensionPath}`],
    });
    const fixturePage = await context.newPage();
    await fixturePage.goto(pageUrl);
    const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
    const popup = await context.newPage();
    await popup.goto(`chrome-extension://${new URL(worker.url()).host}/popup.html`);
    await popup.waitForFunction(() => document.querySelector('#status-label')?.textContent !== '检查中…');
    await popup.locator('#advanced-options summary').click();
    await popup.locator('#port-input').fill(String(bridgeInfo.port));
    await popup.locator('#save-port-btn').click();
    await popup.waitForFunction(() => document.querySelector('#status-dot')?.getAttribute('data-status') === 'pending_approval');
    await page.waitForFunction(async () => (await window.goallead.getBrowserTree()).pendingPairings.length === 1);
    const firstPending = (await page.evaluate(() => window.goallead.getBrowserTree())).pendingPairings[0];
    assert.ok(firstPending);
    assert.equal(await popup.locator('#verification-code').textContent(), firstPending.verificationCode);
    await page.evaluate(requestId => window.goallead.respondBrowserPairing({ requestId, approved: true }), firstPending.requestId);
    await popup.waitForFunction(() => document.querySelector('#status-dot')?.getAttribute('data-status') === 'connected');
    await page.waitForFunction(async url => {
      const tree = await window.goallead.getBrowserTree();
      return tree.browsers.some(browser => browser.tabs.some(tab => tab.url === url));
    }, pageUrl);

    const pendingBrowserId = 'pending-review-browser';
    const secondPendingPromise = new Promise((resolvePending, rejectPending) => {
      secondSocket = new WebSocket(`ws://127.0.0.1:${bridgeInfo.port}/bridge`);
      secondSocket.addEventListener('open', () => secondSocket.send(JSON.stringify({
        type: 'pair_request', browserId: pendingBrowserId, browserName: 'Pending Review Browser',
      })), { once: true });
      secondSocket.addEventListener('error', () => rejectPending(new Error('第二审批请求连接失败')), { once: true });
      secondSocket.addEventListener('message', event => {
        const message = JSON.parse(String(event.data));
        if (message.type === 'pair_pending') resolvePending(message);
      });
    });
    const secondPending = await secondPendingPromise;
    const desktopTree = await page.evaluate(() => window.goallead.getBrowserTree());
    assert.equal(desktopTree.browsers.length, 1);
    assert.ok(desktopTree.browsers[0].tabs.some(tab => tab.url === pageUrl));
    assert.equal(desktopTree.pendingPairings.length, 1);
    assert.equal(desktopTree.pendingPairings[0].requestId, secondPending.requestId);
    await setCompanionViewport(app, page, 'expanded');
    await page.locator('#companion-target-trigger').click({ timeout: 15000 });
    await page.locator('#open-browser-pairing').click({ timeout: 15000 });
    const pairingDialog = page.locator('#browser-pairing-dialog');
    await pairingDialog.waitFor({ state: 'visible', timeout: 15000 });
    await pairingDialog.getByText(secondPending.verificationCode).waitFor({ timeout: 15000 });
    await page.screenshot({ path: join(evidenceDirectory, 'desktop-pending-pairing.png') });
    await page.keyboard.press('Escape');

    await page.evaluate(({ taskId, pageUrl }) => window.goallead.sendTaskMessage({
      taskId, text: `browser:${pageUrl}`, requestId: crypto.randomUUID(),
    }), { taskId: task.id, pageUrl });
    const detail = await waitForStatus(page, task.id, 'succeeded');
    assert.equal(detail.runs[0].result, '真实合成网页步骤完成。');
    assert.ok(detail.events.some(event => event.browserAction?.name === 'list_tabs' && event.browserAction.outcome === 'completed'));
    const modelText = await readFile(join(data, 'pi', 'list-tabs-model-result.json'), 'utf8');
    const modelResult = JSON.parse(modelText);
    const modelTree = modelResult.data.tree;
    assert.equal(modelResult.ok, true);
    assert.ok(modelTree.browsers.some(browser => browser.browserId === desktopTree.browsers[0].browserId
      && browser.tabs.some(tab => tab.url === pageUrl)));
    for (const field of ['pendingPairings', 'requestId', 'verificationCode', 'createdAt', 'expiresAt']) {
      assert.equal(Object.hasOwn(modelTree, field), false, `模型结果不得含 ${field}`);
      assert.equal(modelText.includes(`"${field}":`), false, `模型原始文本不得含 ${field}`);
    }
    assert.equal(modelText.includes(secondPending.requestId), false);
    assert.equal(modelText.includes(JSON.stringify(secondPending.verificationCode)), false);
    assert.equal(modelText.includes(pendingBrowserId), false);
    assert.equal((await page.evaluate(() => window.goallead.getBrowserTree())).pendingPairings.length, 1);

    await selectTaskSpace(page, task.id);
    await page.locator('#result-card').getByText('真实合成网页步骤完成。', { exact: true }).waitFor({ timeout: 15000 });
    await writeFile(join(evidenceDirectory, 'e2e-evidence.json'), JSON.stringify({
      productEntry: page.url(),
      realExtension: new URL(worker.url()).protocol === 'chrome-extension:',
      modelResult,
      desktopPending: { requestIdPresent: true, verificationCodePresent: true, browserId: pendingBrowserId },
      taskStatus: detail.task.status,
      userVisibleResult: detail.runs[0].result,
      modelBoundary: '仅供应商响应使用 faux；Electron、IPC、Agent 工具、桥、MV3 扩展、Chromium 标签与 CDP 均为真实实现',
      secondPendingBoundary: '第二个待审批浏览器使用桥协议 WebSocket 客户端，不执行页面操作',
      isolatedDirectory: directory,
    }, null, 2), { mode: 0o600 });
    console.log(`LIST_TABS_E2E_OK ${JSON.stringify({ taskStatus: detail.task.status, browsers: modelTree.browsers.length, desktopPending: 1 })}`);
  } finally {
    secondSocket?.close();
    await context?.close().catch(() => {});
    await app?.close().catch(() => {});
    if (server.listening) await new Promise(resolveClose => server.close(() => resolveClose()));
  }
});

test('正式 Electron 完成真实 Browser 截图、确认、用量与任务生命周期', { timeout: 180000 }, async () => {
  await mkdir(join(root, 'work'), { recursive: true });
  const directory = await mkdtemp(join(root, 'work', 'electron-real-screenshot-'));
  const settings = {
    ...defaultPiSettings(),
    agent: { provider: 'faux', model: 'faux-1', thinkingLevel: 'off' },
  };
  let app;
  let bridgeClient;
  try {
    bridgeClient = await startBridgeChromiumClient(join(root, 'test/fixtures/browser-page.html'));
    const { profile, data, appDirectory } = await prepare(directory, settings);
    const task = await seedTask(data, '真实截图闭环', settings);
    ({ app } = await launch(appDirectory, profile));
    const page = await app.firstWindow({ timeout: 30000 });
    assert.equal(page.url(), 'goallead://app/index.html');
    assert.equal(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isMaximized()), false);
    assert.equal(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isAlwaysOnTop()), true);
    const launchState = await page.evaluate(() => window.goallead.getCompanionState());
    assert.equal(launchState.mode, 'pill');
    assert.equal(launchState.bounds.width, 260);
    assert.equal(launchState.bounds.height, 48);
    assert.deepEqual(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getSize()), [260, 48]);
    assert.equal(await page.locator('.companion-pill__drag').evaluate(element => getComputedStyle(element).webkitAppRegion), 'drag');
    assert.equal(await page.locator('#companion-pill-main').evaluate(element => getComputedStyle(element).webkitAppRegion), 'no-drag');
    assert.equal(
      await page.evaluate(() => !('toggleMaximize' in window.goallead)
        && !('subscribeLiveView' in window.goallead)
        && !('onLiveView' in window.goallead)
        && 'getCompanionState' in window.goallead
        && 'setCompanionMode' in window.goallead
        && 'setCompanionHotkey' in window.goallead
        && 'onCompanionEvent' in window.goallead),
      true,
    );
    await setCompanionViewport(app, page, 'expanded');
    // Electron normalizes CSS `none` to `no-drag`.
    assert.equal(await page.locator('.companion-header').evaluate(element => getComputedStyle(element).webkitAppRegion), 'drag');
    assert.equal(await page.locator('.companion-header__left').evaluate(element => getComputedStyle(element).webkitAppRegion), 'no-drag');
    await waitForFileText(join(profile, 'logs', 'main.log'), 'window.opened');
    await waitForAgent(page);
    const bridgeInfo = await page.evaluate(() => window.goallead.getBrowserBridgeInfo());
    assert.equal(bridgeInfo.running, true);
    await bridgeClient.connect({
      port: bridgeInfo.port,
      approve: requestId => page.evaluate(id => window.goallead.respondBrowserPairing({ requestId: id, approved: true }), requestId),
    });

    const workspace = await page.evaluate(() => window.goallead.getWorkspace());
    assert.equal(workspace.tasks.length, 1);
    assert.equal('projectId' in workspace.tasks[0], false);
    assert.equal(workspace.tasks[0].participants.length, 1);
    assert.equal(workspace.tasks[0].participants[0].name, 'Browser Agent');
    assert.deepEqual(workspace.tasks[0].participants[0].toolIds, [...BROWSER_AGENT_TOOL_IDS]);

    const cspErrors = [];
    const onConsole = message => {
      if (message.type() === 'error') cspErrors.push(message.text());
    };
    page.on('console', onConsole);
    try {
      const nonce = await page.evaluate(() => window.goallead.cspNonce);
      assert.match(nonce, /^[0-9a-f-]{36}$/);
      assert.equal(await page.evaluate(() => {
        const style = document.createElement('style');
        style.nonce = window.goallead.cspNonce;
        style.textContent = 'html{--goallead-production-nonce:1}';
        document.head.append(style);
        return getComputedStyle(document.documentElement).getPropertyValue('--goallead-production-nonce').trim();
      }), '1');
      await page.locator('#open-settings').click();
      await page.locator('#settings-dialog').waitFor({ state: 'visible', timeout: 15000 });
      await page.locator('#setting-companion-hotkey-trigger').waitFor({ state: 'visible', timeout: 15000 });
      const dynamicStyles = await page.evaluate(() => ({
        scrollLock: [...document.querySelectorAll('style')].some(style =>
          style.nonce === window.goallead.cspNonce
          && style.textContent?.includes('--removed-body-scroll-bar-size')),
        bodyOverflow: getComputedStyle(document.body).overflow,
      }));
      assert.deepEqual(dynamicStyles, { scrollLock: true, bodyOverflow: 'hidden' });
      await page.locator('#close-settings').click();
      await page.locator('#settings-dialog').waitFor({ state: 'detached', timeout: 15000 });
      assert.deepEqual(cspErrors, []);
    } finally {
      page.off('console', onConsole);
    }

    const browserUrl = bridgeClient.pageUrl;
    await page.evaluate(({ taskId, browserUrl }) =>
      window.goallead.sendTaskMessage({ taskId, text: `browser:${browserUrl}`, requestId: crypto.randomUUID() }), { taskId: task.id, browserUrl });
    const detail = await waitForStatus(page, task.id, 'succeeded');
    const event = detail.events.find(item => item.browserAction?.screenshot);
    assert.ok(event, '真实 Browser 执行必须登记截图');
    const shotInput = {
      taskId: task.id,
      sessionId: task.primarySessionId,
      eventId: event.id,
      path: event.browserAction.screenshot,
    };
    const screenshot = await page.evaluate(input => window.goallead.getTaskScreenshot(input), shotInput);
    assert.match(screenshot, /^data:image\/png;base64,/);
    await assert.rejects(
      page.evaluate(input => window.goallead.getTaskScreenshot({ ...input, path: 'unregistered.png' }), shotInput),
      /截图/,
    );
    const other = await page.evaluate(() => window.goallead.createTask({ title: '截图隔离任务' }));
    assert.equal('projectId' in other, false);
    await assert.rejects(page.evaluate(({ shotInput, otherId }) => window.goallead.getTaskScreenshot({
      ...shotInput,
      taskId: otherId,
    }), { shotInput, otherId: other.id }), /截图|任务|事件/);

    await selectTaskSpace(page, task.id);
    const companionImg = page.locator('#companion-screenshots img');
    await companionImg.waitFor({ state: 'visible', timeout: 15000 });
    await page.waitForFunction(() => {
      const img = document.querySelector('#companion-screenshots img');
      return img instanceof HTMLImageElement && img.complete && img.naturalWidth > 0 && img.naturalHeight > 0;
    }, null, { timeout: 15000 });
    assert.equal(await companionImg.getAttribute('src'), screenshot);

    await page.locator('#companion-records-toggle').click({ timeout: 15000 });
    await page.locator('#task-records-panel').waitFor({ state: 'visible', timeout: 15000 });
    const loadShot = page.locator(`#task-screenshots [data-shot-event="${event.id}"]`);
    await loadShot.click({ timeout: 15000 });
    const image = page.locator('#task-screenshots img');
    await image.waitFor({ state: 'visible', timeout: 15000 });
    await page.waitForFunction(() => {
      const image = document.querySelector('#task-screenshots img');
      return image instanceof HTMLImageElement
        && image.complete
        && image.naturalWidth > 0
        && image.naturalHeight > 0;
    }, null, { timeout: 15000 });
    assert.equal(await image.getAttribute('src'), screenshot);
    const evidence = join(root, 'work', 'electron-real-screenshot-evidence');
    await mkdir(evidence, { recursive: true });
    await image.scrollIntoViewIfNeeded();
    await page.screenshot({ path: join(evidence, '460x640.png') });
    await setCompanionViewport(app, page, 'wide');
    await image.scrollIntoViewIfNeeded();
    await page.screenshot({ path: join(evidence, '760x680.png') });

    await page.evaluate(taskId => window.goallead.deleteTask({ taskId }), other.id);
    await page.locator('#task-records-panel button[aria-label="收起工作记录"]').click();
    await page.evaluate(taskId => window.goallead.sendTaskMessage({
      taskId, text: '请求浏览器确认', requestId: crypto.randomUUID(),
    }), task.id);
    const pendingDeadline = Date.now() + 30000;
    let waiting;
    while (true) {
      waiting = await page.evaluate(taskId => window.goallead.getTask({ taskId }), task.id);
      if (waiting.task.pending.length === 1) break;
      if (Date.now() > pendingDeadline) throw new Error('Browser Agent 未创建结构化人工确认');
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    assert.equal(waiting.task.pending[0].agentName, 'Browser Agent');
    assert.equal(waiting.task.pending[0].request.kind, 'confirmation');
    const pending = page.locator('#task-pending');
    await pending.getByText('是否允许执行这次合成浏览器操作？', { exact: true }).waitFor({ state: 'visible', timeout: 15000 });
    await pending.getByRole('button', { name: '确认', exact: true }).click();
    await page.locator('#local-execution-dialog').waitFor({ state: 'visible', timeout: 15000 });
    await page.locator('#accept-local-execution').click();
    const confirmedDeadline = Date.now() + 30000;
    while (true) {
      const after = await page.evaluate(taskId => window.goallead.getTask({ taskId }), task.id);
      if (after.task.status === 'succeeded' && after.task.pending.length === 0) {
        assert.equal(after.runs.length, 2);
        assert.ok(after.messages.some(message => message.text === '已收到浏览器操作确认。'));
        break;
      }
      if (Date.now() > confirmedDeadline) throw new Error('人工确认后 Browser Agent 未完成');
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    await page.evaluate(taskId => window.goallead.exitTask({ taskId }), task.id);
    const usage = await page.evaluate(taskId => window.goallead.getUsage({ taskId }), task.id);
    assert.ok(usage.entries > 0);
    assert.equal(usage.byAgent.length, 1);
    assert.equal(usage.byAgent[0].name, 'Browser Agent');
    assert.equal(usage.byModel[0].model, 'faux-1');
    for (const field of ['input', 'output', 'cacheRead', 'cacheWrite', 'totalTokens']) {
      assert.equal(usage.byAgent.reduce((sum, item) => sum + item.totals[field], 0), usage.totals[field]);
      assert.equal(usage.byTask[0].totals[field], usage.totals[field]);
      assert.equal(usage.byModel[0].totals[field], usage.totals[field]);
    }

    await app.close();
    app = undefined;
    ({ app } = await launch(appDirectory, profile));
    const reopened = await app.firstWindow({ timeout: 30000 });
    await waitForFileText(join(profile, 'logs', 'main.log'), 'workspace.recovered');
    await waitForAgent(reopened);
    const restored = await reopened.evaluate(taskId => window.goallead.getTask({ taskId }), task.id);
    assert.equal(restored.runs.length, 2, '重启不得自动重放任务');
    assert.equal(restored.task.participants.length, 1);
    assert.equal(restored.task.pending.length, 0);
    assert.equal(await reopened.evaluate(input => window.goallead.getTaskScreenshot(input), shotInput), screenshot);
    assert.deepEqual(await reopened.evaluate(taskId => window.goallead.getUsage({ taskId }), task.id), usage);

    const renamed = await reopened.evaluate(taskId => window.goallead.renameTask({
      taskId,
      title: '已完成并重命名',
    }), task.id);
    assert.equal(renamed.title, '已完成并重命名');
    const archived = await reopened.evaluate(taskId => window.goallead.archiveTask({
      taskId,
      archived: true,
    }), task.id);
    assert.ok(archived.archivedAt);
    await assert.rejects(reopened.evaluate(taskId =>
      window.goallead.sendTaskMessage({ taskId, text: '归档后不得执行', requestId: crypto.randomUUID() }), task.id), /归档/);
    const restoredEntry = await reopened.evaluate(taskId => window.goallead.archiveTask({
      taskId,
      archived: false,
    }), task.id);
    assert.equal(restoredEntry.archivedAt, null);
    assert.equal((await reopened.evaluate(taskId => window.goallead.getTask({ taskId }), task.id)).runs.length, 2);
    await reopened.evaluate(taskId => window.goallead.deleteTask({ taskId }), task.id);
    await assert.rejects(reopened.evaluate(taskId => window.goallead.getTask({ taskId }), task.id), /找不到/);
    const afterDelete = await reopened.evaluate(() => window.goallead.getUsage({}));
    assert.equal(afterDelete.byTask.find(item => item.taskId === task.id)?.available, false);
    assert.equal(afterDelete.totals.totalTokens, usage.totals.totalTokens);

    const layoutErrors = [];
    const onLayoutConsole = message => {
      if (message.type() === 'error') layoutErrors.push(message.text());
    };
    const onLayoutPageError = error => layoutErrors.push(String(error));
    reopened.on('console', onLayoutConsole);
    reopened.on('pageerror', onLayoutPageError);
    try {
      const layoutTask = await reopened.evaluate(() => window.goallead.createTask({ title: '长摘要布局验证' }));
      await selectTaskSpace(reopened, layoutTask.id);
      await reopened.locator('#message').fill('长摘要布局回归');
      await reopened.locator('#send').click();
      if (await reopened.locator('#accept-local-execution').isVisible().catch(() => false)) {
        await reopened.locator('#accept-local-execution').click();
      }
      await waitForStatus(reopened, layoutTask.id, 'succeeded');
      await reopened.locator('#result-card').waitFor({ state: 'visible', timeout: 15000 });
      assert.equal(await reopened.locator('.companion-status-strip__action').count(), 0);

      const e2eShotDir = process.env.GOALLEAD_E2E_SCREENSHOT_DIR;
      if (e2eShotDir) await mkdir(e2eShotDir, { recursive: true });
      const maybeSaveShot = async name => {
        if (!e2eShotDir) return;
        await reopened.screenshot({ path: join(e2eShotDir, name) });
      };

      await setCompanionViewport(app, reopened, 'pill');
      await reopened.locator('#companion-pill').waitFor({ state: 'visible', timeout: 15000 });
      assert.ok(await reopened.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), '260x48 pill overflow');
      await setCompanionViewport(app, reopened, 'command');
      await reopened.locator('#companion-command').waitFor({ state: 'visible', timeout: 15000 });
      assert.ok(await reopened.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), '520x160 command overflow');

      for (const mode of ['expanded', 'wide']) {
        const [w, h] = COMPANION_MODE_SIZES[mode];
        await setCompanionViewport(app, reopened, mode);
        await assertWorkspaceGeometry(reopened, `${w}x${h} result-card`, { expectResultBarAligned: true });
        await maybeSaveShot(`${w}x${h}-result.png`);

        await reopened.locator('.companion-status-strip button[aria-label="收起结果卡"]').click();
        await reopened.locator('#result-card').waitFor({ state: 'detached', timeout: 15000 });
        await reopened.locator('#companion-result-reopen').waitFor({ state: 'visible', timeout: 15000 });
        assert.ok(await reopened.locator('.companion-status-strip__action').isVisible());
        await assertWorkspaceGeometry(reopened, `${w}x${h} status-strip-long`);
        if (mode === 'expanded') await maybeSaveShot('460x640-strip-long.png');

        await reopened.locator('#companion-result-reopen').click();
        await reopened.locator('#result-card').waitFor({ state: 'visible', timeout: 15000 });
      }

      for (const mode of ['expanded', 'wide']) {
        const [w, h] = COMPANION_MODE_SIZES[mode];
        const expectedTabId = mode === 'expanded' ? 'records-tab-records' : 'records-tab-messages';
        const otherTabId = mode === 'expanded' ? 'records-tab-messages' : 'records-tab-records';
        await setCompanionViewport(app, reopened, mode);
        await reopened.locator('#result-card').getByRole('button', { name: '整理为要点清单' }).click();
        assert.equal(await reopened.locator('#message').inputValue(), '请把上述结果整理为简洁要点清单');
        await reopened.locator('#companion-records-toggle').click();
        await reopened.locator('#task-records-panel').waitFor({ state: 'visible', timeout: 15000 });
        assert.equal(await reopened.evaluate(() => document.activeElement?.id), expectedTabId);
        await assertWorkspaceGeometry(reopened, `${w}x${h} records-panel`);
        if (mode === 'expanded') await maybeSaveShot('460x640-records.png');

        await reopened.keyboard.press('Escape');
        await reopened.locator('#task-records-panel').waitFor({ state: 'detached', timeout: 15000 });
        assert.equal(await reopened.evaluate(() => document.activeElement?.id), 'companion-records-toggle');

        await reopened.locator('#companion-records-toggle').click();
        await reopened.locator('#task-records-panel').waitFor({ state: 'visible', timeout: 15000 });
        assert.equal(await reopened.evaluate(() => document.activeElement?.id), expectedTabId);
        await reopened.locator(`#${otherTabId}`).click();
        await reopened.locator(otherTabId === 'records-tab-messages' ? '#task-messages' : '#task-events').waitFor({ state: 'visible', timeout: 15000 });
        await reopened.keyboard.press('Escape');
        await reopened.locator('#task-records-panel').waitFor({ state: 'detached', timeout: 15000 });
        assert.equal(await reopened.evaluate(() => document.activeElement?.id), 'companion-records-toggle');
      }

      assert.deepEqual(layoutErrors, []);
      await reopened.evaluate(taskId => window.goallead.deleteTask({ taskId }), layoutTask.id);
    } finally {
      reopened.off('console', onLayoutConsole);
      reopened.off('pageerror', onLayoutPageError);
    }
  } finally {
    await bridgeClient?.close();
    await app?.close();
    await rm(directory, { recursive: true, force: true });
  }
});
