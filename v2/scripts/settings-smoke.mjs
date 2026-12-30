import assert from 'node:assert/strict';
import { mkdir, readFile, readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { expect } from 'playwright/test';
import { control, driveIsland, isolated } from './controlled-electron.mjs';
import { capture, verifySettings } from './settings-journey.mjs';

export async function holdCommit(app, target, failure = false) {
  await app.evaluate(({ app }, { target, failure }) => {
    const fs = process.getBuiltinModule('node:fs/promises');
    const file = app.getPath('userData') + '/pi/' + target;
    const rename = fs.rename;
    fs.rename = async (from, to) => {
      if (to === file && !globalThis.fixture.saving) {
        globalThis.fixture.saving = true;
        await new Promise(resolve => { globalThis.fixture.write = resolve; });
        if (failure) throw new Error('controlled write failure');
      }
      return rename(from, to);
    };
    process.getBuiltinModule('node:module').syncBuiltinESMExports();
  }, { target, failure });
}

export async function exitByUser(app, page, method, delay, failure) {
  const proc = app.process();
  const close = new Promise(resolve => proc.once('exit', (code, signal) => resolve({ code, signal })));
  await app.evaluate(({ app, dialog }) => {
    const fake = globalThis.fixture;
    app.once('before-quit', () => { globalThis.fixture.quitting = true; });
    dialog.showMessageBox = async options => {
      fake.warned = options.message;
      await new Promise(resolve => { fake.ack = resolve; });
      return { response: 0 };
    };
  });
  if (delay) await expect.poll(() => app.evaluate(() => !!globalThis.fixture.saving)).toBe(true);
  const start = performance.now();
  const trigger = method === 'button'
    ? page.getByRole('button', { name: '退出 Wick V2' }).click({ noWaitAfter: true })
    : page.keyboard.press('Meta+q');
  await trigger.catch(error => { if (!/closed/.test(error.message)) throw error; });
  if (delay) {
    await expect.poll(() => app.evaluate(() => !!globalThis.fixture.quitting)).toBe(true);
    await new Promise(resolve => setTimeout(resolve, 180));
    assert.equal(proc.exitCode, null);
    assert.equal(await app.evaluate(() => !!globalThis.fixture.warned), false);
    await app.evaluate(() => globalThis.fixture.write());
  }
  if (failure) {
    await expect.poll(() => app.evaluate(() => globalThis.fixture.warned)).toBe('部分模型设置未能保存');
    assert.equal(proc.exitCode, null);
    await app.evaluate(() => globalThis.fixture.ack());
  }
  let timer;
  const exit = await Promise.race([close, new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('application did not exit normally')), 6000);
  })]).finally(() => clearTimeout(timer));
  assert.deepEqual(exit, { code: 0, signal: null });
  return { method, waitFor: delay ?? null, writeFailureWarning: !!failure,
    durationMs: Math.round(performance.now() - start), ...exit };
}

async function islandShot(page, output, theme, results, name) {
  await page.waitForFunction(() => document.getAnimations().length === 0);
  const main = page.locator('main');
  const box = await main.boundingBox();
  assert.ok(box && box.width >= 390);
  assert.equal(await main.evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(18, 19, 21)');
  const file = name + '-' + theme + '.png';
  await page.screenshot({ path: join(output, file), omitBackground: true, clip: {
    x: box.x - 24, y: 0, width: box.width + 48, height: box.y + box.height + 28,
  } });
  results.shots.push(file);
}

export async function setAppearance(page, theme) {
  const root = page.locator('.settings');
  if (await root.getAttribute('data-theme') !== theme) {
    await page.getByRole('button', { name: theme === 'dark' ? '深色外观' : '浅色外观' }).click();
  }
  await expect(root).toHaveAttribute('data-theme', theme);
}

async function permissions({ app, driver, island, theme, results, output }) {
  const input = island.locator('input, textarea');
  await driver.expand();
  await expect(island.locator('.activation')).toBeVisible();
  await islandShot(island, output, theme, results, '00a-activation');
  await expect(island.locator('section')).not.toContainText('模型');
  await expect(island.locator('section button:not(#collapse)')).toHaveCount(3);
  await driver.permission('granted');
  await expect(island.locator('#setup-model')).toHaveText('设置模型');
  await expect(island.locator('#models, input, textarea')).toHaveCount(0);
  await expect(island.locator('main')).not.toContainText('图片输入');
  await islandShot(island, output, theme, results, '00b-first-guide');
  await island.locator('header').click();
  await app.evaluate(({ BrowserWindow }) => {
    const load = BrowserWindow.prototype.loadFile;
    BrowserWindow.prototype.loadFile = async function (path, ...args) {
      if (path.endsWith('/settings.html')) {
        BrowserWindow.prototype.loadFile = load;
        throw new Error('controlled load failure');
      }
      return load.call(this, path, ...args);
    };
  });
  await island.getByRole('button', { name: '设置模型' }).click();
  await expect(island.locator('#setup-model')).toHaveText('重试打开设置');
  await expect(driver.island).toHaveAttribute('data-mode', 'pinned');
  await expect(input).toHaveCount(0);
  const first = await driver.open('#setup-model');
  await setAppearance(first, theme);
  await expect(driver.island).toHaveAttribute('data-mode', 'idle');
  assert.equal(await island.evaluate(() => window.island.openModelSettings()), true);
  assert.equal(app.windows().length, 2);
  assert.ok(await (await app.browserWindow(first)).evaluate(w => w.isVisible() && w.isFocused()));
  const existing = await app.browserWindow(first);
  await first.getByRole('button', { name: '对话', exact: true }).click();
  await expect(first.getByRole('switch')).toHaveCount(2);
  await existing.evaluate(w => w.hide());
  await driver.expand();
  await island.locator('#setup-model').click();
  await driver.away();
  await expect(first.getByRole('button', { name: '模型', exact: true })).toHaveAttribute('aria-current', 'page');
  await expect(driver.island).toHaveAttribute('data-mode', 'idle');
  assert.equal(app.windows().length, 2);
  for (const event of ['activate', 'second-instance']) {
    await existing.evaluate(w => w.hide());
    await app.evaluate(({ app }, event) => { app.emit(event); }, event);
    await expect.poll(() => existing.evaluate(w => w.isVisible() && w.isFocused())).toBe(true);
    await expect(driver.island).toHaveAttribute('data-mode', 'idle');
    assert.equal(app.windows().length, 2);
  }
  const shot = capture({ page: first, theme, output, results });
  const blank = first.getByRole('button', { name: /连接第一个服务商/ });
  await blank.click();
  await first.locator('[data-provider="google"]').click();
  const secret = first.getByLabel('API Key', { exact: true });
  await secret.fill('synthetic-not-submitted');
  for (const permission of ['screen', 'error']) {
    await driver.permission(permission);
    await expect.poll(() => island.evaluate(async () => (await window.island.permissions())[1].status))
      .toBe(permission === 'screen' ? 'denied' : 'unknown');
    assert.equal((await first.evaluate(() => window.settings.run({ type: 'read' }))).kind, 'ready');
    await expect(secret).toHaveValue('synthetic-not-submitted');
  }
  await expect(driver.island).toHaveAttribute('data-mode', 'idle');
  await first.keyboard.press('Escape');
  await expect(blank).toBeVisible();
  await shot('00c-permission-independent');
  await driver.permission('granted');
  await blank.click();
  await first.locator('[data-provider="google"]').click();
  await expect(secret).toHaveValue('');
  await secret.fill('synthetic-window-closed');
  await first.close();
  await expect.poll(() => app.windows().length).toBe(1);
  assert.equal(await app.evaluate(() => globalThis.fixture.calls.length), 0);
  await driver.expand();
  await expect(input).toHaveCount(0);
  await expect(island.locator('#setup-model')).toHaveText('设置模型');
  return { permissionsOnlyBeforeActivation: true, editSurvivesRevokeAndReadFailure: true, clearedOnDismiss: true,
    automaticReplay: 0, singleSetupEntry: true, loadFailureRetry: true, singleton: true, startupWindows: 1 };
}

async function restart({ app, driver, island, theme, results, output, stage }, run) {
  await driver.expand();
  await expect(island.locator('#models')).toHaveText('设置');
  await expect(island.locator('#setup-model')).toHaveCount(0);
  await islandShot(island, output, theme, results, stage === 1 ? '31-configured' : '35-key-configured');
  const draft = island.getByRole('textbox', { name: '给 Wick 发消息' });
  await expect(draft).toHaveValue('');
  await draft.click();
  await draft.fill('草稿保留在这里');
  assert.equal(app.windows().length, 1);
  assert.equal(await app.evaluate(() => globalThis.fixture.calls.length), 0);
  const start = performance.now();
  const page = await driver.open();
  run.firstSettingsMs = Math.round(performance.now() - start);
  assert.equal(await app.evaluate(() => globalThis.fixture.calls.length), 0);
  await expect(driver.island).toHaveAttribute('data-mode', 'idle');
  await driver.expand();
  await expect(draft).toHaveValue('草稿保留在这里');
  if (stage === 1) await islandShot(island, output, theme, results, '00d-draft-restored');
  await driver.away();
  await expect(driver.island).toHaveAttribute('data-mode', 'idle');
  await setAppearance(page, theme);
  const snap = capture({ page, theme, results, output });
  const ui = (name) => page.getByRole('button', { name, exact: typeof name === 'string' });
  await ui('对话').click();
  await expect(page.getByRole('switch')).toHaveCount(2);
  await (await app.browserWindow(page)).evaluate(w => w.hide());
  await driver.expand();
  await island.locator('#models').click();
  await driver.away();
  await expect(driver.island).toHaveAttribute('data-mode', 'idle');
  await expect(ui('对话')).toHaveAttribute('aria-current', 'page');
  assert.equal(app.windows().length, 2);
  await ui('模型').click();
  const provider = page.locator('[data-detail="openai"]');
  await expect(provider).toContainText(stage === 1 ? '账号登录' : 'API Key');
  await expect(provider.getByText('已连接')).toBeVisible();
  await expect(provider.locator('.success')).toHaveCount(0);
  await expect(page.getByRole('radio', { name: '高', exact: true })).toBeChecked();
  await expect(page.locator('.hero')).toContainText('GPT-5.4');
  await expect(page.getByText('文字测试通过')).toHaveCount(0);
  assert.equal(await app.evaluate(() => globalThis.fixture.calls.length), 0);
  await snap(stage === 1 ? '32-oauth-reopened' : '36-key-reopened');
  await driver.permission('denied');
  await ui('测试连接').click();
  await expect(page.getByRole('img', { name: '文字测试通过', exact: true }).locator('svg')).toBeVisible();
  assert.equal(await app.evaluate(() => globalThis.fixture.count('inference')), 1);
  await snap(stage === 1 ? '33-oauth-retested' : '37-key-retested');
  async function reconnect() {
    await expect(ui('重新连接')).toHaveCount(0);
    await app.evaluate(() => { globalThis.fixture.fault.inference = 401; });
    await ui('重新测试').click();
    await expect(ui('重新连接')).toBeVisible();
    await app.evaluate(() => { delete globalThis.fixture.fault.inference; });
    await expect(provider.getByRole('img', { name: '已连接', exact: true })).toHaveCount(0);
    await expect(provider).not.toContainText('已连接');
    await expect(provider).not.toContainText('测试未通过');
    await expect(provider).toContainText('凭据已失效');
    await expect(page.getByRole('alert')).toContainText('凭据已失效');
    if (stage === 1 && await provider.getByText(/账号登录/).count()) {
      await snap('33a-reconnect');
      await provider.click();
      await expect(page.getByRole('dialog').getByRole('button', { name: '重新连接' })).toHaveCount(0);
      await expect(ui('断开连接')).toBeVisible();
      await page.keyboard.press('Escape');
    }
    await ui('重新连接').click();
    await expect(page.getByRole('heading', { name: '连接服务商' })).toBeVisible();
  }
  if (stage === 1) {
    const connectKey = async (defer = false) => {
      await reconnect();
      if (!defer) await page.getByRole('radio', { name: 'API Key' }).click();
      const value = await app.evaluate((_, defer) => {
        const fake = globalThis.fixture;
        fake.expected = fake.key + (defer ? '-replaced' : '');
        return fake.expected;
      }, defer);
      await page.getByLabel('API Key', { exact: true }).fill(value);
      if (defer) await holdCommit(app, 'connections/openai.json');
      await ui('连接').click();
    };
    await app.evaluate(() => { globalThis.fixture.hold = 'catalog'; });
    await connectKey();
    await expect(page.getByRole('heading', { name: '连接完成' })).toBeVisible();
    await expect(page.getByText('正在获取可用模型…')).toBeVisible();
    await expect(ui('完成')).toBeFocused();
    await ui('完成').press('Enter');
    await expect(page.getByRole('dialog')).not.toBeVisible();
    await expect(provider).toContainText('刷新中…');
    await expect(provider.getByRole('img', { name: '刷新中…', exact: true }).locator('svg')).toBeVisible();
    await expect.poll(() => app.evaluate(() => !!globalThis.fixture.release)).toBe(true);
    await snap('33b-background');
    await app.evaluate(() => { globalThis.fixture.hold = undefined; globalThis.fixture.release(); });
    await expect(provider).toContainText('已连接');
    await expect(page.getByRole('dialog')).not.toBeVisible();
    await expect(provider).toContainText('API Key');
    await expect(page.getByText('文字测试通过')).toHaveCount(0);
    await ui('测试连接').click();
    await expect(page.getByRole('img', { name: '文字测试通过', exact: true }).locator('svg')).toBeVisible();
    await snap('34-key-tested');
    if (theme === 'dark') await connectKey(true);
  } else if (theme === 'dark') {
    await reconnect();
    await expect(page.getByLabel('API Key', { exact: true })).toBeVisible();
    await page.getByRole('radio', { name: '账号登录' }).click();
  }
  return page;
}

async function lifecycle({ theme, output, packaged, results }) {
  const owned = await isolated();
  const proof = { theme, runs: [] };
  let lastToken;
  try {
    for (const stage of [0, 1, 2]) {
      const app = await owned.launch(packaged);
      let ended = false;
      try {
        const watch = page => {
          page.on('pageerror', error => results.pageErrors.push(error.name));
          page.on('console', msg => { if (msg.type() === 'error') results.consoleErrors.push(msg.location().lineNumber); });
        };
        const island = await app.firstWindow();
        watch(island);
        app.on('window', watch);
        const info = await app.evaluate(({ app }) => ({ profile: app.getPath('userData'), exe: app.getPath('exe'), pid: process.pid }));
        assert.equal(info.profile, owned.dir);
        assert.equal(info.exe, proof.exe ?? (packaged ? owned.exe : info.exe));
        proof.exe = info.exe;
        proof.version = await control(app, true);
        if (stage === 1) await app.evaluate((_, n) => { globalThis.fixture.expected = 'fixture-access' + n; }, lastToken);
        if (stage === 2 && theme === 'dark') await app.evaluate(() => { globalThis.fixture.expected += '-replaced'; });
        const driver = await driveIsland(app, island, stage === 0 ? 'denied' : 'granted');
        await island.emulateMedia({ colorScheme: theme });
        assert.equal(await island.evaluate(() => typeof window.settings), 'undefined');
        assert.equal(app.windows().length, 1);
        const context = { app, driver, island, theme, results, output, stage };
        const run = { stage, pid: info.pid, startup: await app.evaluate(() => globalThis.fixture.calls.length) };
        assert.equal(run.startup, 0);
        let panel;
        let delay;
        if (stage === 0) {
          proof.privacy = await permissions(context);
          const initial = await readdir(join(owned.dir, 'pi/connections'));
          assert.deepEqual(initial, []);
          proof.initial = initial;
          const denied = theme === 'dark';
          panel = await driver.open('#setup-model');
          if (denied) {
            await expect(driver.island).toHaveAttribute('data-mode', 'idle');
            await driver.permission('denied');
            await driver.expand();
            await expect(island.locator('.activation')).toBeVisible();
            await expect(island.locator('section')).not.toContainText('模型');
            await driver.away();
            await expect(driver.island).toHaveAttribute('data-mode', 'idle');
          }
          const journey = await verifySettings({ ...context, page: panel, denied });
          if (denied) {
            assert.ok((await island.evaluate(() => window.island.permissions())).every(p => p.status === 'denied'));
            proof.privacy.settingsContinueAfterRevoke = true;
            await driver.permission('granted');
            await driver.expand();
          }
          results.journeys.push(journey);
          lastToken = journey.calls.findIndex(c => c.kind === 'token') + 1;
          assert.ok(lastToken > 0);
          await expect(island.locator('#models')).toHaveText('设置');
          if (theme === 'light') {
            const radio = value => panel.getByRole('radio', { name: value, exact: true });
            await radio('中').click();
            await expect(radio('中')).toBeChecked();
            delay = 'selection.json';
            await holdCommit(app, delay);
            await radio('高').click();
          }
        } else {
          panel = await restart(context, run);
          if (stage === 1 && theme === 'dark') delay = 'connections/openai.json';
          if (stage === 2 && theme === 'light') {
            delay = 'selection.json';
            await holdCommit(app, delay, true);
            await panel.getByRole('radio', { name: '中', exact: true }).click();
          }
          if (stage === 2 && theme === 'dark') {
            await app.evaluate(() => { globalThis.fixture.browser = 'hold'; });
            await panel.getByRole('button', { name: '继续登录' }).click();
            await expect(panel.getByText('等待浏览器授权')).toBeVisible();
            run.quitDuringLogin = true;
          }
        }
        const record = await app.evaluate(() => {
          const { calls, wire } = globalThis.fixture;
          return { calls, wire };
        });
        assert.ok(record.calls.every(c => c.authMatched && (c.kind !== 'inference' || c.isolated)));
        assert.ok(record.wire.every(c => c.loopback));
        run.inferences = record.calls.filter(c => c.kind === 'inference').length;
        const expired = record.calls.filter(c => c.kind === 'inference' && c.http === 401).length;
        assert.equal(expired, (theme === 'dark' ? [0, 2, 1] : [0, 1, 0])[stage]);
        assert.equal(run.inferences - expired, [7, 2, 1][stage]);
        if (stage !== 0) run.transport = record;
        const action = theme === 'light' && stage !== 1 ? 'button' : 'shortcut';
        run.exit = await exitByUser(app, panel, action, delay, stage === 2 && theme === 'light');
        ended = true;
        await owned.verify();
        run.files = (await readdir(join(owned.dir, 'pi'), { recursive: true })).sort();
        run.selection = JSON.parse(await readFile(join(owned.dir, 'pi/selection.json'), 'utf8'));
        assert.deepEqual(run.selection, { providerId: 'openai', modelId: 'gpt-5.4', thinkingLevel: 'high' });
        const saved = JSON.parse(await readFile(join(owned.dir, 'pi/connections/openai.json'), 'utf8'));
        run.method = saved.credential.type;
        assert.equal(run.method, stage === 0 ? 'oauth' : 'api_key');
        assert.equal(JSON.parse(await readFile(join(owned.dir, 'pi/connections/deepseek.json'), 'utf8')), null);
        proof.runs.push(run);
      } finally {
        if (!ended && app.process().exitCode === null) {
          await app.evaluate(() => {
            globalThis.fixture?.write?.();
            globalThis.fixture?.ack?.();
          }).catch(() => {});
          await app.close().catch(() => {});
        }
      }
    }
    assert.equal(new Set(proof.runs.map(r => r.pid)).size, 3);
    return { ...proof, sameProfile: true, legacyUntouched: true, outbound: owned.escaped() };
  } finally {
    await owned.cleanup();
  }
}

export async function verifyLifecycles(output, packaged) {
  await mkdir(output, { recursive: true });
  const results = { shots: [], consoleErrors: [], pageErrors: [], journeys: [], lifecycles: [] };
  for (const theme of ['light', 'dark']) {
    results.lifecycles.push(await lifecycle({ theme, output, packaged, results }));
  }
  assert.deepEqual(results.consoleErrors, []);
  assert.deepEqual(results.pageErrors, []);
  return { ok: true, controlledTransport: true, ...results };
}

if (import.meta.main) {
  const output = resolve(process.argv.slice(2).find(arg => arg !== '--packaged') ?? 'work/verify-evidence/settings-' + Date.now());
  console.log(JSON.stringify(await verifyLifecycles(output, process.argv.includes('--packaged')), null, 2));
}
