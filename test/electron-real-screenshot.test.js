import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath, pathToFileURL } from 'node:url';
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

async function chooseSelect(page, trigger, name) {
  await page.locator(trigger).click({ timeout: 15000 });
  await page.getByRole('option', { name, exact: true }).click({ timeout: 15000 });
}

test('正式 Electron IPC 与 React 展示真实截图并完成委派问答', { timeout: 120000 }, async () => {
  await mkdir(join(root, 'work'), { recursive: true });
  const directory = await mkdtemp(join(root, 'work', 'electron-real-screenshot-'));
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
    await writeFile(join(repo, 'README.md'), 'synthetic screenshot fixture\n');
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
      const project = await lead.addProject({ path: repo, name: '合成截图项目' });
      const created = lead.createTask({ projectId: project.id, title: '真实截图闭环', model: settings.agent });
      const historical = store.agents.startTurn(project.id, created.primarySessionId, '迁移前的合成问题', null);
      store.agents.finishTurn(project.id, created.primarySessionId, historical.id, 'succeeded', '迁移前的合成回复', null);
      task = { ...created, id: created.primarySessionId };
    } finally { store.close(); }
    const legacy = new DatabaseSync(join(data, 'goallead.sqlite'));
    try {
      legacy.exec('DROP TABLE task_participants; DROP TABLE workspace_tasks; DROP TABLE agent_definitions; DROP TABLE usage_records; PRAGMA user_version=5;');
    } finally { legacy.close(); }
    const env = { ...process.env, GOALLEAD_USER_DATA_DIR: profile };
    delete env.ELECTRON_RUN_AS_NODE;
    delete env.ELECTRON_RENDERER_URL;
    app = await electron.launch({ executablePath: electronPath, args: [appDirectory], env, timeout: 30000 });
    const page = await app.firstWindow({ timeout: 30000 });
    await page.waitForLoadState('domcontentloaded');
    assert.equal(page.url(), 'goallead://app/index.html');
    assert.deepEqual(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getSize()), [1500, 960]);
    if (process.platform === 'darwin') {
      assert.deepEqual(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getWindowButtonPosition()), { x: 18, y: 17 });
    }
    const startupDeadline = Date.now() + 30000;
    while (!(await readFile(join(profile, 'logs', 'main.log'), 'utf8').catch(() => '')).includes('window.opened')) {
      if (Date.now() > startupDeadline) throw new Error('正式主进程未完成窗口启动');
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    await app.evaluate(() => true);
    while (true) {
      const state = await page.evaluate(() => window.goallead.getAgentState());
      if (state.available && !state.configurationLocked) break;
      if (Date.now() > startupDeadline) throw new Error('未能确认目录刷新完成');
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    const migrated = await page.evaluate(taskId => window.goallead.getTask({ taskId }), task.id);
    assert.equal(migrated.task.primarySessionId, task.id);
    assert.equal(migrated.runs.length, 1);
    assert.equal(migrated.messages.at(-1)?.text, '迁移前的合成回复');
    const pageUrl = pathToFileURL(join(root, 'test/fixtures/browser-page.html')).href;
    try {
      await page.evaluate(({ taskId, pageUrl }) => window.goallead.sendTaskMessage({ taskId, text: `browser:${pageUrl}` }), { taskId: task.id, pageUrl });
    } catch (error) {
      const state = await page.evaluate(() => window.goallead.getAgentState());
      throw new Error(`发送失败，available=${state.available}, locked=${state.locked}, configurationLocked=${state.configurationLocked}: ${error.message}`);
    }
    const taskDeadline = Date.now() + 60000;
    while ((await page.evaluate(taskId => window.goallead.getTask({ taskId }), task.id)).task.status !== 'succeeded') {
      if (Date.now() > taskDeadline) throw new Error('真实截图任务未成功');
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    const detail = await page.evaluate(taskId => window.goallead.getTask({ taskId }), task.id);
    const event = detail.events.find(item => item.browser?.phase === 'finished' && item.browser.screenshots.length);
    assert.ok(event);
    const input = { taskId: task.id, sessionId: task.primarySessionId, eventId: event.id, path: event.browser.screenshots[0] };
    const screenshot = await page.evaluate(input => window.goallead.getTaskScreenshot(input), input);
    assert.match(screenshot, /^data:image\/png;base64,/);
    await assert.rejects(page.evaluate(input => window.goallead.getTaskScreenshot({ ...input, path: 'unregistered.png' }), input), /截图/);
    const other = await page.evaluate(projectId => window.goallead.createTask({ projectId, title: '截图隔离任务' }), task.projectId);
    await assert.rejects(page.evaluate(({ input, other }) => window.goallead.getTaskScreenshot({ ...input, taskId: other.id, sessionId: other.primarySessionId }), { input, other }), /截图|事件|找不到/);
    await openTaskDetails(page, task.id);
    const button = page.locator(`#task-screenshots [data-shot-event="${event.id}"]`);
    await button.click({ timeout: 15000 });
    const image = page.locator('#task-screenshots img');
    await image.waitFor({ state: 'visible', timeout: 15000 });
    await page.waitForFunction(() => {
      const image = document.querySelector('#task-screenshots img');
      return image instanceof HTMLImageElement && image.complete && image.naturalWidth > 0 && image.naturalHeight > 0;
    }, null, { timeout: 15000 });
    assert.equal(await image.getAttribute('src'), screenshot);
    const evidence = join(root, 'work', 'electron-real-screenshot-evidence');
    await mkdir(evidence, { recursive: true });
    await image.scrollIntoViewIfNeeded();
    await page.screenshot({ path: join(evidence, '1500x960.png') });
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1024, 720));
    assert.deepEqual(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getSize()), [1024, 720]);
    if (process.platform === 'darwin') {
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(390, 844));
      await new Promise(resolve => setTimeout(resolve, 100));
      assert.equal(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getWindowButtonPosition().x), 8);
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1024, 720));
      await new Promise(resolve => setTimeout(resolve, 100));
      assert.equal(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getWindowButtonPosition().x), 18);
    }
    await image.waitFor({ state: 'visible', timeout: 15000 });
    assert.equal(await image.getAttribute('src'), screenshot);
    await image.scrollIntoViewIfNeeded();
    await page.screenshot({ path: join(evidence, '1024x720.png') });
    await page.evaluate(taskId => window.goallead.exitTask({ taskId }), task.id);
    await page.locator('[data-close="task-dialog"]').click();
    await page.evaluate(taskId => window.goallead.sendTaskMessage({ taskId, text: '请委派 Research 多轮澄清' }), task.id);
    const pendingDeadline = Date.now() + 30000;
    let waiting;
    while (true) {
      waiting = await page.evaluate(taskId => window.goallead.getTask({ taskId }), task.id);
      if (waiting.task.pending.length === 1) break;
      if (Date.now() > pendingDeadline) throw new Error('真实子 Agent 未产生人工待办');
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    const request = waiting.task.pending[0];
    assert.equal(request.agentName, 'Research');
    await openTaskDetails(page, task.id);
    await page.locator('#task-pending textarea').waitFor({ state: 'visible', timeout: 15000 });
    await page.screenshot({ path: join(evidence, '1024x720-human-pending.png') });
    await page.locator('#task-pending textarea').fill('公开来源');
    await page.locator('#task-pending [data-answer-submit]').click();
    const disclosure = page.locator('#local-execution-dialog');
    await disclosure.waitFor({ state: 'visible', timeout: 15000 });
    await page.locator('#accept-local-execution').click();
    await page.locator('#task-pending').getByText('时间范围？', { exact: true }).waitFor({ state: 'visible', timeout: 15000 });
    const second = await page.evaluate(taskId => window.goallead.getTask({ taskId }), task.id);
    assert.notEqual(second.task.pending[0]?.request?.requestId, request.request.requestId);
    assert.equal(second.task.pending[0]?.sessionId, request.sessionId);
    await assert.rejects(page.evaluate(({ taskId, request }) => window.goallead.respondToTaskRequest({
      taskId, sessionId: request.sessionId, requestId: request.request.requestId, answer: { text: '过期回答' },
    }), { taskId: task.id, request }), /失效|找不到/);
    assert.equal((await page.evaluate(taskId => window.goallead.getTask({ taskId }), task.id)).task.pending[0]?.request?.requestId,
      second.task.pending[0].request.requestId);
    await page.locator('#task-pending textarea').fill('最新一年');
    await page.locator('#task-pending [data-answer-submit]').click();
    await page.locator('#task-pending').getByText('核对公开来源', { exact: true }).waitFor({ state: 'visible', timeout: 15000 });
    const planDetail = await page.evaluate(taskId => window.goallead.getTask({ taskId }), task.id);
    const plan = planDetail.task.pending[0];
    assert.equal(plan.sessionId, request.sessionId);
    assert.equal(plan.plan?.revision, 1);
    assert.ok(!planDetail.messages.some(message => message.text === '父 Agent 已汇总 Research 结论。'));
    await assert.rejects(page.evaluate(({ taskId, plan }) => window.goallead.respondToTaskPlan({
      taskId, sessionId: plan.sessionId, planId: plan.plan.planId, revision: plan.plan.revision + 1, accepted: true,
    }), { taskId: task.id, plan }), /失效|找不到|版本/);
    assert.equal((await page.evaluate(taskId => window.goallead.getTask({ taskId }), task.id)).task.pending[0]?.plan?.planId, plan.plan.planId);
    await page.locator('#task-pending').getByRole('button', { name: '确认方案' }).click();
    const answerDeadline = Date.now() + 30000;
    while (true) {
      const after = await page.evaluate(taskId => window.goallead.getTask({ taskId }), task.id);
      if (after.task.status === 'succeeded' && after.task.pending.length === 0) {
        assert.equal(after.messages.at(-1)?.text, '父 Agent 已汇总 Research 结论。');
        assert.equal(after.task.participants.length, 2);
        assert.ok(after.events.some(item => item.id === event.id && item.browser?.screenshots.includes(input.path)));
        assert.equal(after.runs.length, 4);
        assert.ok(after.messages.some(message => message.text === '迁移前的合成回复'));
        break;
      }
      if (Date.now() > answerDeadline) throw new Error('人工回答后父子委派未完成');
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    await page.locator('#task-pending form').waitFor({ state: 'hidden', timeout: 15000 });
    await page.locator('[data-task-pane="conversation"]').click();
    await page.locator('#task-messages').getByText('父 Agent 已汇总 Research 结论。').waitFor({ state: 'visible', timeout: 15000 });
    await page.evaluate(taskId => window.goallead.exitTask({ taskId }), task.id);
    const usage = await page.evaluate(taskId => window.goallead.getUsage({ taskId }), task.id);
    assert.ok(usage.entries > 0);
    assert.equal(usage.byAgent.length, 2);
    assert.ok(usage.byAgent.some(item => item.name === 'Research'));
    assert.equal(usage.byTask[0]?.taskId, task.id);
    assert.equal(usage.byModel[0]?.model, 'faux-1');
    for (const field of ['input', 'output', 'cacheRead', 'cacheWrite', 'totalTokens']) {
      assert.equal(usage.byAgent.reduce((sum, item) => sum + item.totals[field], 0), usage.totals[field]);
      assert.equal(usage.byTask[0].totals[field], usage.totals[field]);
      assert.equal(usage.byModel[0].totals[field], usage.totals[field]);
    }
    await page.locator('[data-close="task-dialog"]').click();
    await page.locator('[data-page="usage"]').click();
    await chooseSelect(page, '#usage-task', '真实截图闭环');
    await page.locator('#usage-filter button[type="submit"]').click();
    await page.waitForFunction(count => document.querySelector('.usage-note')?.textContent?.includes(`共 ${count} 条 SDK 记录`), usage.entries, { timeout: 15000 });
    await page.locator('#usage-content').getByText('Research', { exact: true }).waitFor({ state: 'visible', timeout: 15000 });
    const format = new Intl.NumberFormat('zh-CN', { notation: 'compact', maximumFractionDigits: 1 });
    assert.deepEqual(await page.locator('.usage-metrics strong').allTextContents(),
      ['totalTokens', 'input', 'output', 'cacheRead', 'cacheWrite'].map(field => format.format(usage.totals[field])));
    await page.screenshot({ path: join(evidence, '1024x720-usage.png') });
    await app.close();
    app = undefined;
    app = await electron.launch({ executablePath: electronPath, args: [appDirectory], env, timeout: 30000 });
    const reopened = await app.firstWindow({ timeout: 30000 });
    await reopened.waitForLoadState('domcontentloaded');
    const restored = await reopened.evaluate(taskId => window.goallead.getTask({ taskId }), task.id);
    assert.equal(restored.runs.length, 4, '重启不得自动重放任务');
    assert.equal(restored.task.participants.length, 2);
    assert.equal(restored.task.pending.length, 0);
    assert.equal(restored.messages.at(-1)?.text, '父 Agent 已汇总 Research 结论。');
    assert.ok(restored.messages.some(message => message.text === '迁移前的合成回复'));
    assert.equal(await reopened.evaluate(input => window.goallead.getTaskScreenshot(input), input), screenshot);
    assert.deepEqual(await reopened.evaluate(taskId => window.goallead.getUsage({ taskId }), task.id), usage);
    await openTaskDetails(reopened, task.id);
    await reopened.locator(`#task-screenshots [data-shot-event="${event.id}"]`).click({ timeout: 15000 });
    const restoredImage = reopened.locator('#task-screenshots img');
    await restoredImage.waitFor({ state: 'visible', timeout: 15000 });
    assert.equal(await restoredImage.getAttribute('src'), screenshot);
    await reopened.locator('[data-close="task-dialog"]').click();
    const usagePage = async (pageRef) => {
      await pageRef.locator('[data-page="usage"]').click();
      await pageRef.locator('#usage-filter button[type="submit"]').click();
    };
    await usagePage(reopened);
    const fullTotals = await reopened.locator('.usage-metrics strong').allTextContents();
    await reopened.locator('#usage-from').fill('2020-01-01');
    await reopened.locator('#usage-to').fill('2020-01-02');
    await reopened.locator('#usage-filter button[type="submit"]').click();
    await reopened.waitForFunction(() => document.querySelector('.usage-note')?.textContent?.includes('共 0 条 SDK 记录'), null, { timeout: 15000 });
    await reopened.locator('#usage-from').fill('');
    await reopened.locator('#usage-to').fill('');
    await chooseSelect(reopened, '#usage-agent', 'Research');
    await reopened.locator('#usage-filter button[type="submit"]').click();
    await reopened.locator('#usage-content').getByText('Research', { exact: true }).waitFor({ state: 'visible', timeout: 15000 });
    await chooseSelect(reopened, '#usage-agent', '全部 Agent');
    await reopened.locator('#usage-provider').fill('faux');
    await reopened.locator('#usage-model').fill('faux-1');
    await reopened.locator('#usage-filter button[type="submit"]').click();
    await reopened.locator('.usage-metrics').getByText('总量').waitFor({ state: 'visible', timeout: 15000 });
    assert.deepEqual(await reopened.locator('.usage-metrics strong').allTextContents(), fullTotals);
    await reopened.locator('#usage-model').fill('不存在的模型');
    await reopened.locator('#usage-filter button[type="submit"]').click();
    await reopened.waitForFunction(() => document.querySelector('.usage-note')?.textContent?.includes('共 0 条 SDK 记录'), null, { timeout: 15000 });
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1024, 720));
    await usagePage(reopened);
    await chooseSelect(reopened, '#usage-agent', 'Research');
    await reopened.locator('#usage-provider').fill('');
    await reopened.locator('#usage-model').fill('');
    await reopened.locator('#usage-filter button[type="submit"]').click();
    const researchDefinition = (await reopened.evaluate(() => window.goallead.getUsage({}))).byAgent;
    await reopened.waitForFunction(() => {
      const note = document.querySelector('.usage-note')?.textContent ?? '';
      return /共 [1-9]\d* 条 SDK 记录/.test(note) && document.querySelector('#usage-content')?.textContent?.includes('Research');
    }, null, { timeout: 15000 });
    await reopened.screenshot({ path: join(evidence, '1024x720-usage-filter.png') });
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1500, 960));
    const participantBefore = await reopened.evaluate(taskId => window.goallead.getTask({ taskId }), task.id);
    await reopened.locator('[data-page="agents"]').click();
    await reopened.locator('#new-definition').click();
    await reopened.locator('#definition-dialog').waitFor({ state: 'visible', timeout: 15000 });
    await reopened.locator('#definition-name').fill('审计 Agent');
    await chooseSelect(reopened, '#definition-role', '领域 Agent');
    await reopened.locator('#definition-instructions').fill('校准后的调查职责');
    await reopened.locator('#definition-save').click();
    await reopened.locator('#definition-dialog').waitFor({ state: 'hidden', timeout: 15000 });
    await reopened.locator('#definition-list').getByText('审计 Agent').waitFor({ state: 'visible', timeout: 15000 });
    await reopened.locator('#definition-list').getByText('校准后的调查职责').waitFor({ state: 'visible', timeout: 15000 });
    const afterEdit = await reopened.evaluate(taskId => window.goallead.getTask({ taskId }), task.id);
    assert.equal(afterEdit.task.participants.length, participantBefore.task.participants.length, '配置编辑不得改变已有参与者');
    assert.deepEqual(afterEdit.messages.map(message => message.text), participantBefore.messages.map(message => message.text), '配置编辑不得抹去历史');
    const created = (await reopened.evaluate(() => window.goallead.getWorkspace())).agents.find(agent => agent.name === '审计 Agent');
    await reopened.locator(`[data-definition-edit="${created.id}"]`).click();
    await reopened.locator('#definition-dialog').waitFor({ state: 'visible', timeout: 15000 });
    await reopened.locator('#definition-name').fill('审计 Agent（已编辑）');
    await reopened.locator('#definition-save').click();
    await reopened.locator('#definition-dialog').waitFor({ state: 'hidden', timeout: 15000 });
    await reopened.locator('#definition-list').getByText('审计 Agent（已编辑）').waitFor({ state: 'visible', timeout: 15000 });
    await reopened.waitForFunction(() => document.querySelector('#definition-list')?.textContent?.includes('审计 Agent（已编辑）'), null, { timeout: 15000 });
    await reopened.locator(`[data-definition-archive="${created.id}"]`).click();
    await reopened.waitForFunction(() => document.querySelector('#definition-list')?.textContent?.includes('已停用'), null, { timeout: 15000 }).catch(async error => {
      throw error;
    });
    const usageAfterArchive = await reopened.evaluate(() => window.goallead.getUsage({}));
    assert.ok(usageAfterArchive.entries > 0, '停用 Agent 不得抹去已发生用量');
    await reopened.locator(`[data-definition-archive="${created.id}"]`).click();
    await reopened.locator('#definition-list').getByText('已停用').waitFor({ state: 'hidden', timeout: 15000 });
    await reopened.locator('[data-page="usage"]').click();
    await reopened.locator('#usage-filter button[type="submit"]').click();
    await reopened.locator('.usage-metrics').getByText('总量').waitFor({ state: 'visible', timeout: 15000 });
  } finally {
    await app?.close();
    await rm(directory, { recursive: true, force: true });
  }
});
