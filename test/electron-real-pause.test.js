import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { _electron as electron } from 'playwright';
import electronPath from 'electron';
import { Store } from '../src/store.ts';
import { Workbench } from '../src/workbench.ts';
import { defaultPiSettings } from '../src/pi-contract.ts';

const root = fileURLToPath(new URL('../', import.meta.url));

async function openTaskDetails(page, taskId) {
  await page.locator(`[data-space-id="${taskId}"]`).click({ timeout: 15000 });
  await page.getByRole('tab', { name: '成果', exact: true }).click({ timeout: 15000 });
  await page.locator('#page-task-space .task-space__details').click({ timeout: 15000 });
  await page.locator('#task-dialog').waitFor({ state: 'visible', timeout: 15000 });
}

test('正式 Electron 暂停真实委派并以介入内容继续', { timeout: 120000 }, async () => {
  await mkdir(join(root, 'work'), { recursive: true });
  const directory = await mkdtemp(join(root, 'work', 'electron-real-pause-'));
  const profile = join(directory, 'profile');
  const data = join(profile, 'data');
  const appDirectory = join(directory, 'app');
  const repo = join(directory, 'repo');
  const settings = { ...defaultPiSettings(), agent: { provider: 'faux', model: 'faux-1', thinkingLevel: 'off' } };
  let app;
  try {
    await mkdir(join(appDirectory, 'dist', 'electron'), { recursive: true });
    await mkdir(join(data, 'pi'), { recursive: true });
    await mkdir(repo);
    await writeFile(join(repo, 'README.md'), 'synthetic pause fixture\n');
    await writeFile(join(data, 'pi', 'settings.json'), JSON.stringify(settings));
    await writeFile(join(appDirectory, 'package.json'), JSON.stringify({ name: 'goallead-test', version: '1.0.0', type: 'module', main: 'dist/electron/main.mjs' }));
    await symlink(join(root, 'node_modules'), join(appDirectory, 'node_modules'), 'dir');
    await symlink(join(root, 'workers'), join(appDirectory, 'workers'), 'dir');
    await cp(join(root, 'dist'), join(appDirectory, 'dist'), { recursive: true });
    await build({ entryPoints: [join(root, 'src/pi-worker.ts')], outfile: join(appDirectory, 'dist/electron/pi-worker.mjs'),
      bundle: true, packages: 'external', platform: 'node', format: 'esm', target: 'node24',
      plugins: [{ name: 'faux-pi-runtime', setup(plugin) {
        plugin.onResolve({ filter: /^\.\/pi-agent(?:\.ts)?$/ }, args => args.importer.endsWith(join(root, 'src/pi-session.ts'))
          || args.importer.endsWith(join(root, 'src/pi-worker.ts')) ? { path: join(root, 'test/fixtures/pi-agent-faux.ts') } : undefined);
      } }] });
    const store = new Store(join(data, 'goallead.sqlite'));
    let task;
    try {
      const lead = new Workbench({ store, agent: { openAgent() { throw new Error('种子阶段不得执行'); } }, directory: data, settings: () => settings });
      const project = await lead.addProject({ path: repo, name: '合成暂停项目' });
      task = lead.createTask({ projectId: project.id, title: '暂停委派', model: settings.agent });
    } finally { store.close(); }
    const env = { ...process.env, GOALLEAD_USER_DATA_DIR: profile };
    delete env.ELECTRON_RUN_AS_NODE;
    delete env.ELECTRON_RENDERER_URL;
    app = await electron.launch({ executablePath: electronPath, args: [appDirectory], env, timeout: 30000 });
    const page = await app.firstWindow({ timeout: 30000 });
    await page.waitForLoadState('domcontentloaded');
    const deadline = Date.now() + 30000;
    while (!(await readFile(join(profile, 'logs', 'main.log'), 'utf8').catch(() => '')).includes('window.opened')) {
      if (Date.now() > deadline) throw new Error('正式主进程未完成窗口启动');
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    await app.evaluate(() => true);
    while (true) {
      const state = await page.evaluate(() => window.goallead.getAgentState());
      if (state.available && !state.configurationLocked) break;
      if (Date.now() > deadline) throw new Error('未能确认目录刷新完成');
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    await page.evaluate(taskId => window.goallead.sendTaskMessage({ taskId, text: '委派子任务挂起' }), task.id);
    while (true) {
      const detail = await page.evaluate(taskId => window.goallead.getTask({ taskId }), task.id);
      if (detail.runs.length === 2 && detail.runs.every(run => run.status === 'running')) break;
      if (Date.now() > deadline) throw new Error('父子委派未进入运行状态');
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    await openTaskDetails(page, task.id);
    await page.locator('#task-pause').click({ timeout: 15000 });
    await page.locator('#intervention-dialog').waitFor({ state: 'visible', timeout: 15000 });
    const paused = await page.evaluate(taskId => window.goallead.getTask({ taskId }), task.id);
    assert.equal(paused.task.paused, true);
    assert.ok(paused.runs.every(run => run.status === 'cancelled'));
    const evidence = join(root, 'work', 'electron-real-pause-evidence');
    await mkdir(evidence, { recursive: true });
    await page.screenshot({ path: join(evidence, '1500x960.png') });
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1024, 720));
    await page.screenshot({ path: join(evidence, '1024x720.png') });
    await page.locator('#intervention-dialog').getByRole('button', { name: '保持暂停' }).click();
    await app.close();
    app = await electron.launch({ executablePath: electronPath, args: [appDirectory], env, timeout: 30000 });
    const reopened = await app.firstWindow({ timeout: 30000 });
    await reopened.waitForLoadState('domcontentloaded');
    await app.evaluate(() => true);
    const restartDeadline = Date.now() + 30000;
    while (true) {
      const state = await reopened.evaluate(() => window.goallead.getAgentState());
      if (state.available && !state.configurationLocked) break;
      if (Date.now() > restartDeadline) throw new Error('重启后目录刷新未完成');
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    const restored = await reopened.evaluate(taskId => window.goallead.getTask({ taskId }), task.id);
    assert.equal(restored.task.paused, true);
    assert.equal(restored.runs.length, 2, '重启后不得自动续跑');
    assert.ok(restored.runs.every(run => run.status === 'cancelled'));
    await openTaskDetails(reopened, task.id);
    await reopened.locator('#task-pause').click({ timeout: 15000 });
    await reopened.locator('#intervention-dialog').waitFor({ state: 'visible', timeout: 15000 });
    await reopened.locator('#intervention-text').fill('改为只看公开来源');
    await reopened.locator('#intervention-submit').click();
    await reopened.locator('#local-execution-dialog').waitFor({ state: 'visible', timeout: 15000 });
    await reopened.locator('#accept-local-execution').click();
    await reopened.waitForFunction(() => !document.querySelector('#intervention-dialog') ||
      !document.querySelector('#intervention-error')?.hidden, null, { timeout: 15000 });
    const interventionError = (await reopened.locator('#intervention-error').allTextContents())[0] ?? '';
    assert.equal(interventionError, '', `介入失败：${interventionError}`);
    const resumeDeadline = Date.now() + 30000;
    while (true) {
      const detail = await reopened.evaluate(taskId => window.goallead.getTask({ taskId }), task.id);
      if (detail.runs.length === 3 && detail.runs.some(run => run.status === 'succeeded')) {
        assert.equal(detail.task.paused, false);
        assert.equal(detail.runs.filter(run => run.status === 'cancelled').length, 2);
        assert.ok(detail.messages.some(message => message.text === '已按介入要求调整。'));
        break;
      }
      if (Date.now() > resumeDeadline) throw new Error('介入后未完成新一轮执行');
      await new Promise(resolve => setTimeout(resolve, 20));
    }
  } finally {
    await app?.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test('正式 Electron 崩溃后重启恢复中断委派', { timeout: 120000 }, async () => {
  await mkdir(join(root, 'work'), { recursive: true });
  const directory = await mkdtemp(join(root, 'work', 'electron-real-crash-'));
  const profile = join(directory, 'profile');
  const data = join(profile, 'data');
  const appDirectory = join(directory, 'app');
  const repo = join(directory, 'repo');
  const settings = { ...defaultPiSettings(), agent: { provider: 'faux', model: 'faux-1', thinkingLevel: 'off' } };
  let app;
  try {
    await mkdir(join(appDirectory, 'dist', 'electron'), { recursive: true });
    await mkdir(join(data, 'pi'), { recursive: true });
    await mkdir(repo);
    await writeFile(join(repo, 'README.md'), 'synthetic crash fixture\n');
    await writeFile(join(data, 'pi', 'settings.json'), JSON.stringify(settings));
    await writeFile(join(appDirectory, 'package.json'), JSON.stringify({ name: 'goallead-test', version: '1.0.0', type: 'module', main: 'dist/electron/main.mjs' }));
    await symlink(join(root, 'node_modules'), join(appDirectory, 'node_modules'), 'dir');
    await symlink(join(root, 'workers'), join(appDirectory, 'workers'), 'dir');
    await cp(join(root, 'dist'), join(appDirectory, 'dist'), { recursive: true });
    const { build } = await import('esbuild');
    await build({ entryPoints: [join(root, 'src/pi-worker.ts')], outfile: join(appDirectory, 'dist/electron/pi-worker.mjs'),
      bundle: true, packages: 'external', platform: 'node', format: 'esm', target: 'node24',
      plugins: [{ name: 'faux-pi-runtime', setup(plugin) {
        plugin.onResolve({ filter: /^\.\/pi-agent(?:\.ts)?$/ }, args => args.importer.endsWith(join(root, 'src/pi-session.ts'))
          || args.importer.endsWith(join(root, 'src/pi-worker.ts')) ? { path: join(root, 'test/fixtures/pi-agent-faux.ts') } : undefined);
      } }] });
    const { Store } = await import('../src/store.ts');
    const { Workbench } = await import('../src/workbench.ts');
    const store = new Store(join(data, 'goallead.sqlite'));
    let task;
    try {
      const lead = new Workbench({ store, agent: { openAgent() { throw new Error('种子阶段不得执行'); } }, directory: data, settings: () => settings });
      const project = await lead.addProject({ path: repo, name: '合成崩溃项目' });
      task = lead.createTask({ projectId: project.id, title: '崩溃委派', model: settings.agent });
    } finally { store.close(); }
    const env = { ...process.env, GOALLEAD_USER_DATA_DIR: profile };
    delete env.ELECTRON_RUN_AS_NODE;
    delete env.ELECTRON_RENDERER_URL;
    app = await electron.launch({ executablePath: electronPath, args: [appDirectory], env, timeout: 30000 });
    const page = await app.firstWindow({ timeout: 30000 });
    await page.waitForLoadState('domcontentloaded');
    const deadline = Date.now() + 30000;
    while (!(await readFile(join(profile, 'logs', 'main.log'), 'utf8').catch(() => '')).includes('workspace.recovered')) {
      if (Date.now() > deadline) throw new Error('正式主进程未完成恢复');
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    await app.evaluate(() => true);
    while (true) {
      const state = await page.evaluate(() => window.goallead.getAgentState());
      if (state.available && !state.configurationLocked) break;
      if (Date.now() > deadline) throw new Error('未能确认目录刷新完成');
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    await page.evaluate(taskId => window.goallead.sendTaskMessage({ taskId, text: '委派子任务挂起' }), task.id);
    while (true) {
      const detail = await page.evaluate(taskId => window.goallead.getTask({ taskId }), task.id);
      if (detail.runs.length === 2 && detail.runs.every(run => run.status === 'running')) break;
      if (Date.now() > deadline) throw new Error('父子委派未进入运行状态');
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    const mainPid = app.process().pid;
    process.kill(mainPid, 'SIGKILL');
    await app.waitForEvent('close', { timeout: 15000 }).catch(() => {});
    app = await electron.launch({ executablePath: electronPath, args: [appDirectory], env, timeout: 30000 });
    const reopened = await app.firstWindow({ timeout: 30000 });
    await reopened.waitForLoadState('domcontentloaded');
    const recoverDeadline = Date.now() + 30000;
    while (!(await readFile(join(profile, 'logs', 'main.log'), 'utf8').catch(() => '')).includes('workspace.recovered')) {
      if (Date.now() > recoverDeadline) throw new Error('重启后未完成崩溃恢复');
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    await app.evaluate(() => true);
    while (true) {
      const state = await reopened.evaluate(() => window.goallead.getAgentState());
      if (state.available && !state.configurationLocked) break;
      if (Date.now() > recoverDeadline) throw new Error('重启后目录刷新未完成');
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    const restored = await reopened.evaluate(taskId => window.goallead.getTask({ taskId }), task.id);
    assert.equal(restored.runs.length, 2, '崩溃恢复不得自动续跑');
    assert.ok(restored.runs.every(run => run.status === 'interrupted'), `两条 run 应为 interrupted，实际：${restored.runs.map(run => run.status).join(',')}`);
    assert.equal(restored.task.pending.length, 0, '崩溃后不得残留待办');
    await openTaskDetails(reopened, task.id);
    await reopened.locator('[data-task-pane="conversation"]').click({ timeout: 15000 });
    await reopened.locator('#task-message').fill('委派子任务挂起');
    await reopened.locator('#task-send').click();
    await reopened.locator('#local-execution-dialog').waitFor({ state: 'visible', timeout: 15000 });
    await reopened.locator('#accept-local-execution').click();
    await new Promise(resolve => setTimeout(resolve, 3000));
    const afterSend = await reopened.evaluate(taskId => window.goallead.getTask({ taskId }), task.id);
    const resumeDeadline = Date.now() + 30000;
    while (true) {
      const detail = await reopened.evaluate(taskId => window.goallead.getTask({ taskId }), task.id);
      const interrupted = detail.runs.filter(run => run.status === 'interrupted');
      const active = detail.runs.filter(run => run.status === 'running');
      if (detail.runs.length === 4 && interrupted.length === 2 && active.length === 2) break;
      if (Date.now() > resumeDeadline) throw new Error(`崩溃恢复发送后未完成新一轮执行：runs=${afterSend.runs.map(r => r.status).join('|')} pending=${afterSend.task.pending.length}`);
      await new Promise(resolve => setTimeout(resolve, 50));
    }
  } finally {
    await app?.close();
    await rm(directory, { recursive: true, force: true });
  }
});
