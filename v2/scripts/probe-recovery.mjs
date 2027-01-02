import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { expect } from 'playwright/test';
import { cacheModels } from '../pi/accounts.ts';
import { createRuntime } from '../pi/sdk.ts';
import { control, driveIsland, isolated } from './controlled-electron.mjs';
import { capture } from './settings-journey.mjs';
import { exitByUser, holdCommit, setAppearance } from './settings-smoke.mjs';

const output = resolve(process.argv[2] ?? 'work/verify-evidence/recovery-' + Date.now());
await mkdir(output, { recursive: true });
const results = { shots: [], runs: [], pageErrors: [], consoleErrors: [] };
const selection = { providerId: 'openai', modelId: 'gpt-5.4', thinkingLevel: 'high' };

async function expiredProfile(dir) {
  const folder = join(dir, 'pi');
  await mkdir(join(folder, 'connections'), { recursive: true, mode: 0o700 });
  const runtime = await createRuntime(dir);
  try {
    const catalog = cacheModels(runtime.getModels('openai').filter(m => m.id === selection.modelId));
    const credential = { type: 'oauth', access: 'fixture-old', refresh: 'fixture-only', expires: 1, clientId: 'fixture-client' };
    await writeFile(join(folder, 'connections/openai.json'), JSON.stringify({
      version: crypto.randomUUID(), credential, catalog,
    }), { mode: 0o600 });
    await writeFile(join(folder, 'selection.json'), JSON.stringify(selection), { mode: 0o600 });
  } finally { await runtime.dispose(); }
}

for (const theme of ['light', 'dark']) {
  const owned = await isolated();
  const cancel = theme === 'light';
  let app;
  try {
    await expiredProfile(owned.dir);
    app = await owned.launch(true);
    const island = await app.firstWindow();
    assert.equal(await app.evaluate(({ app }) => app.getPath('userData')), owned.userData);
    const version = await control(app, true);
    const driver = await driveIsland(app, island);
    await driver.expand();
    const page = await driver.open();
    page.setDefaultTimeout(5000);
    page.on('pageerror', e => results.pageErrors.push(e.name));
    page.on('console', msg => { if (msg.type() === 'error') results.consoleErrors.push(msg.location().lineNumber); });
    await setAppearance(page, theme);
    const shot = capture({ page, theme, output, results });
    const button = name => page.getByRole('button', { name, exact: true });
    const provider = page.locator('[data-detail="openai"]');
    const count = () => app.evaluate(() => globalThis.fixture.count('inference'));
    await expect(button('测试连接')).toBeEnabled();
    assert.equal(await app.evaluate(() => globalThis.fixture.calls.length), 0);
    for (const [status, warning, name] of [
      [400, '服务商拒绝了请求', '37a-renewal-refused'],
      [429, '请求受限', '37b-renewal-limited'],
      [503, '服务暂不可用，请稍后重试', '37c-renewal-offline'],
    ]) {
      await app.evaluate((_, value) => { globalThis.fixture.fault.token = value; }, status);
      await button(status === 400 ? '测试连接' : '重新测试').click();
      await expect(page.getByRole('alert')).toContainText(warning);
      assert.equal(await app.evaluate(() => globalThis.fixture.wire.at(-1).status), status);
      await expect(button('重新测试')).toBeEnabled();
      await expect(button('重新连接')).toHaveCount(0);
      if (status === 429 || status === 503) await expect(provider.locator('svg.warning')).toBeVisible();
      assert.equal(await count(), 0);
      await shot(name);
    }
    await app.evaluate(() => {
      delete globalThis.fixture.fault.token;
      globalThis.fixture.hold = 'token';
    });
    await button('重新测试').click();
    await expect.poll(() => app.evaluate(() => !!globalThis.fixture.release)).toBe(true);
    if (!cancel) {
      await driver.permission('screen');
      assert.equal((await page.evaluate(() => window.settings.run({ type: 'read' }))).kind, 'ready');
      await expect(button('取消测试')).toBeEnabled();
    }
    await button('取消测试').click();
    const retry = button('重新测试');
    await expect(retry).toBeDisabled();
    await expect(page.getByText('正在结束上次测试…')).toBeVisible();
    await expect(page.getByText('文字测试已取消。')).toHaveCount(0);
    await shot('38-finishing');
    await app.evaluate(() => { globalThis.fixture.release(); });
    await expect(retry).toBeEnabled();
    await expect(page.getByText(/这一步已失效|正在结束/)).toHaveCount(0);
    assert.equal(await count(), 0);
    await retry.click();
    await expect(page.getByRole('img', { name: '文字测试通过', exact: true }).locator('svg')).toBeVisible();
    assert.equal(await count(), 1);
    await shot('39-retried');
    await app.evaluate(() => { globalThis.fixture.fault.catalog = 401; });
    await provider.click();
    await button('刷新模型目录').click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('alert')).toContainText('服务暂不可用，请稍后重试');
    await app.evaluate(() => { delete globalThis.fixture.fault.catalog; });
    await button('刷新模型目录').click();
    await expect(dialog.getByRole('status').filter({ hasText: '目录已刷新' })).toHaveText('目录已刷新');
    await holdCommit(app, 'selection.json', true);
    await button('断开连接').click();
    await button('确认断开').click();
    await expect.poll(() => app.evaluate(() => !!globalThis.fixture.saving)).toBe(true);
    if (!cancel) {
      await button('关闭').click();
      await provider.click();
    }
    await app.evaluate(() => { globalThis.fixture.write(); });
    await expect(dialog).toHaveCount(0);
    await expect(provider).toHaveCount(0);
    await expect(page.getByRole('alert')).toHaveCount(1);
    await expect(page.getByText(/已断开.*未能清除默认模型/)).toBeVisible();
    await shot('40-partial-disconnect');
    const wire = await app.evaluate(() => globalThis.fixture.wire);
    assert.ok(wire.every(call => call.loopback && call.authMatched));
    assert.deepEqual(wire.filter(c => c.kind === 'token').map(c => c.status), [400, 429, 503, 200]);
    assert.equal(wire.filter(c => c.kind === 'inference' && c.isolated && c.sse).length, 1);
    assert.equal(await count(), 1);
    const exit = await exitByUser(app, page, 'button', null, true);
    app = undefined;
    await owned.verify();
    const stored = async name => JSON.parse(await readFile(join(owned.dir, 'pi', name), 'utf8'));
    assert.equal(await stored('connections/openai.json'), null);
    assert.deepEqual(await stored('selection.json'), selection);
    results.runs.push({ theme, version, interruptedBy: 'cancel', screenRevoked: !cancel,
      inferenceBeforeRetry: 0, credentialRemoved: true, selectionCleared: false, exit, wire, outbound: owned.escaped() });
  } finally {
    if (app) {
      await app.evaluate(({ dialog }) => {
        dialog.showMessageBox = async () => ({ response: 0 });
        const fake = globalThis.fixture;
        fake?.release?.();
        fake?.write?.();
        fake?.ack?.();
      }).catch(() => {});
      await app.close().catch(() => {});
    }
    await owned.cleanup();
  }
}
assert.deepEqual(results.pageErrors, []);
assert.deepEqual(results.consoleErrors, []);
console.log(JSON.stringify({ ok: true, ...results }, null, 2));
