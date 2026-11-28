import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { _electron as electron } from 'playwright';
import electronPath from 'electron';
import { Store } from '../src/storage/store.ts';
import { Workbench } from '../src/core/workbench.ts';
import { defaultPiSettings } from '../src/pi/pi-contract.ts';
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

async function selectTaskSpace(page, taskId) {
  if (!(await page.locator('#companion-card').isVisible().catch(() => false))) {
    await page.evaluate(() => window.goallead.setCompanionMode({ mode: 'expanded' }));
    await page.locator('#companion-card').waitFor({ state: 'visible', timeout: 15000 });
  }
  await page.locator('#toggle-task-history').click({ timeout: 15000 });
  await page.locator(`[data-space-id="${taskId}"]`).click({ timeout: 15000 });
  await page.locator(`#companion-card[data-task-id="${taskId}"]`).waitFor({ state: 'visible', timeout: 15000 });
}

test('正式 Electron 暂停单 Browser Agent，并以介入内容创建新 Run', { timeout: 120000 }, async () => {
  await mkdir(join(root, 'work'), { recursive: true });
  const directory = await mkdtemp(join(root, 'work', 'electron-real-pause-'));
  const settings = {
    ...defaultPiSettings(),
    agent: { provider: 'faux', model: 'faux-1', thinkingLevel: 'off' },
  };
  let app;
  try {
    const { profile, data, appDirectory } = await prepare(directory, settings);
    const task = await seedTask(data, '暂停浏览器任务', settings);
    ({ app } = await launch(appDirectory, profile));
    const page = await app.firstWindow({ timeout: 30000 });
    await waitForFileText(join(profile, 'logs', 'main.log'), 'window.opened');
    await waitForAgent(page);

    const initial = await page.evaluate(taskId => window.goallead.getTask({ taskId }), task.id);
    assert.equal('projectId' in initial.task, false);
    assert.equal(initial.task.participants.length, 1);
    assert.equal(initial.task.participants[0].name, 'Browser Agent');

    await page.evaluate(taskId => window.goallead.sendTaskMessage({
      taskId, text: '受控浏览器挂起', requestId: crypto.randomUUID(),
    }), task.id);
    const runningDeadline = Date.now() + 30000;
    while (true) {
      const detail = await page.evaluate(taskId => window.goallead.getTask({ taskId }), task.id);
      if (detail.runs.length === 1 && detail.runs[0].status === 'running') break;
      if (Date.now() > runningDeadline) throw new Error('受控 Browser Agent 未进入运行状态');
      await new Promise(resolve => setTimeout(resolve, 20));
    }

    await selectTaskSpace(page, task.id);
    await page.locator('#companion-pause').click({ timeout: 15000 });
    await page.waitForFunction(() => document.querySelector('#send')?.textContent?.includes('调整并继续'), null, { timeout: 15000 });
    const paused = await page.evaluate(taskId => window.goallead.getTask({ taskId }), task.id);
    assert.equal(paused.task.paused, true);
    assert.equal(paused.runs.length, 1);
    assert.equal(paused.runs[0].status, 'cancelled');

    const evidence = join(root, 'work', 'electron-real-pause-evidence');
    await mkdir(evidence, { recursive: true });
    await page.screenshot({ path: join(evidence, '460x640.png') });
    await page.evaluate(() => window.goallead.setCompanionMode({ mode: 'wide' }));
    await page.waitForFunction(() => window.innerWidth === 760 && window.innerHeight === 680, null, { timeout: 15000 });
    assert.deepEqual(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getSize()), [760, 680]);
    await page.screenshot({ path: join(evidence, '760x680.png') });
    await app.close();
    app = undefined;

    ({ app } = await launch(appDirectory, profile));
    const reopened = await app.firstWindow({ timeout: 30000 });
    await waitForFileText(join(profile, 'logs', 'main.log'), 'workspace.recovered');
    await waitForAgent(reopened);
    const restored = await reopened.evaluate(taskId => window.goallead.getTask({ taskId }), task.id);
    assert.equal(restored.task.paused, true);
    assert.equal(restored.runs.length, 1, '重启后不得自动续跑');
    assert.equal(restored.runs[0].status, 'cancelled');

    await selectTaskSpace(reopened, task.id);
    await reopened.locator('#message').fill('改为只看公开来源');
    await reopened.locator('#send').click();
    await reopened.locator('#local-execution-dialog').waitFor({ state: 'visible', timeout: 15000 });
    await reopened.locator('#accept-local-execution').click();

    const resumeDeadline = Date.now() + 30000;
    while (true) {
      const detail = await reopened.evaluate(taskId => window.goallead.getTask({ taskId }), task.id);
      if (detail.runs.length === 2 && detail.runs.some(run => run.status === 'succeeded')) {
        assert.equal(detail.task.paused, false);
        assert.equal(detail.runs.filter(run => run.status === 'cancelled').length, 1);
        assert.ok(detail.messages.some(message => message.text === '已按介入要求调整。'));
        break;
      }
      if (Date.now() > resumeDeadline) {
        throw new Error(`介入后未完成新 Run：${detail.runs.map(run => run.status).join(',')}`);
      }
      await new Promise(resolve => setTimeout(resolve, 20));
    }
  } finally {
    await app?.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test('正式 Electron 崩溃后标记中断，用户手动发送才创建新 Run', { timeout: 120000 }, async () => {
  await mkdir(join(root, 'work'), { recursive: true });
  const directory = await mkdtemp(join(root, 'work', 'electron-real-crash-'));
  const settings = {
    ...defaultPiSettings(),
    agent: { provider: 'faux', model: 'faux-1', thinkingLevel: 'off' },
  };
  let app;
  let bridgeClient;
  try {
    bridgeClient = await startBridgeChromiumClient(join(root, 'test/fixtures/browser-page.html'));
    const { profile, data, appDirectory } = await prepare(directory, settings);
    const task = await seedTask(data, '崩溃恢复浏览器任务', settings);
    ({ app } = await launch(appDirectory, profile));
    const page = await app.firstWindow({ timeout: 30000 });
    await waitForFileText(join(profile, 'logs', 'main.log'), 'window.opened');
    await waitForAgent(page);

    await page.evaluate(taskId => window.goallead.sendTaskMessage({
      taskId, text: '受控浏览器挂起', requestId: crypto.randomUUID(),
    }), task.id);
    const runningDeadline = Date.now() + 30000;
    while (true) {
      const detail = await page.evaluate(taskId => window.goallead.getTask({ taskId }), task.id);
      if (detail.runs.length === 1 && detail.runs[0].status === 'running') break;
      if (Date.now() > runningDeadline) throw new Error('受控 Browser Agent 未进入运行状态');
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    process.kill(app.process().pid, 'SIGKILL');
    await app.waitForEvent('close', { timeout: 15000 }).catch(() => {});
    app = undefined;

    ({ app } = await launch(appDirectory, profile));
    const reopened = await app.firstWindow({ timeout: 30000 });
    await waitForFileText(join(profile, 'logs', 'main.log'), 'workspace.recovered');
    await waitForAgent(reopened);
    const bridgeInfo = await reopened.evaluate(() => window.goallead.getBrowserBridgeInfo());
    assert.equal(bridgeInfo.running, true);
    await bridgeClient.connect({
      port: bridgeInfo.port,
      approve: requestId => reopened.evaluate(id => window.goallead.respondBrowserPairing({ requestId: id, approved: true }), requestId),
    });
    const restored = await reopened.evaluate(taskId => window.goallead.getTask({ taskId }), task.id);
    assert.equal(restored.runs.length, 1, '崩溃恢复不得自动续跑');
    assert.equal(restored.runs[0].status, 'interrupted');
    assert.equal(restored.task.pending.length, 0);

    await selectTaskSpace(reopened, task.id);
    const pageUrl = bridgeClient.pageUrl;
    await reopened.locator('#message').fill(`browser:${pageUrl}`);
    await reopened.locator('#send').click();
    await reopened.locator('#local-execution-dialog').waitFor({ state: 'visible', timeout: 15000 });
    await reopened.locator('#accept-local-execution').click();
    const resumeDeadline = Date.now() + 60000;
    while (true) {
      const detail = await reopened.evaluate(taskId => window.goallead.getTask({ taskId }), task.id);
      if (detail.runs.length === 2 && detail.runs.some(run => run.status === 'succeeded')) {
        assert.equal(detail.runs.filter(run => run.status === 'interrupted').length, 1);
        assert.ok(detail.events.some(event => event.browserAction?.screenshot));
        break;
      }
      if (Date.now() > resumeDeadline) {
        throw new Error(`崩溃后手动重发未完成：${detail.runs.map(run => run.status).join(',')}`);
      }
      await new Promise(resolve => setTimeout(resolve, 50));
    }
  } finally {
    await bridgeClient?.close();
    await app?.close();
    await rm(directory, { recursive: true, force: true });
  }
});
