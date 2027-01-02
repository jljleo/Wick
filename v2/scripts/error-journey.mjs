import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { expect } from 'playwright/test';
import { blurIsland, control, driveIsland, isolated } from './controlled-electron.mjs';
import { openModels } from '../main/models.ts';
import { controlledService } from '../test/model-service.mjs';

const out = resolve(process.argv.slice(2).find(arg => !arg.startsWith('--')) ?? 'work/verify-evidence/errors-' + Date.now());
await mkdir(out, { recursive: true });
const owned = await isolated();
const errors = [];
let app;
async function shot(page, name) {
  await page.waitForFunction(() => !document.getAnimations().some(a => a.effect?.getTiming().iterations !== Infinity));
  assert.doesNotMatch(await page.locator('body').innerText(), /fixture-private-response/);
  await page.screenshot({ path: join(out, name + '.png'), omitBackground: true, scale: 'css' });
}
async function details(page, name) {
  const button = page.getByRole('button', { name: /详情/ });
  const code = page.getByText(/MissingSessionID/);
  await expect(code).not.toBeVisible();
  await button.focus();
  await page.keyboard.press('Enter');
  await expect(button).toHaveAttribute('aria-expanded', 'true');
  await expect(code).toBeVisible();
  await expect(code).toBeInViewport();
  await expect(page.locator('body')).toContainText('400');
  await shot(page, name);
  await button.click();
  await expect(code).not.toBeVisible();
}
try {
  const models = await openModels(owned.dir);
  const providerId = 'opencode-go';
  for (const id of ['openai', providerId]) {
    await models.directory.login(id, 'api_key', { prompt: async () => controlledService().key, notify() {} });
  }
  await models.select({ providerId, modelId: 'deepseek-v4.1-flash', thinkingLevel: 'high' });
  app = await owned.launch(process.argv.includes('--packaged'));
  const page = await app.firstWindow();
  const version = await control(app, true);
  await app.evaluate(() => {
    const f = globalThis.fixture;
    f.sessionChecks = [];
    f.observe = (_, headers) => { f.sessionChecks.push(Boolean(headers.get('x-opencode-session'))); };
  });
  const driver = await driveIsland(app, page);
  await driver.expand();
  const settings = await driver.open();
  for (const win of [page, settings]) win.on('pageerror', err => errors.push(err.message));
  await settings.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
  await app.evaluate(() => { globalThis.fixture.fault.inference = 'missing-session'; });
  const button = name => settings.getByRole('button', { name, exact: true });
  await app.evaluate(() => { globalThis.fixture.hold = 'inference'; });
  await button('测试连接').click();
  await expect.poll(() => app.evaluate(() => !!globalThis.fixture.release)).toBe(true);
  await button('对话').click();
  await expect(settings.getByRole('switch')).toHaveCount(3);
  await button('模型').click();
  await expect(button('取消测试')).toBeEnabled();
  await app.evaluate(() => { const f = globalThis.fixture; f.hold = undefined; f.release(); delete f.release; });
  const alert = settings.getByRole('alert');
  await expect(alert).toBeVisible();
  const failed = settings.locator('[data-detail="opencode-go"]');
  await expect(failed.getByText('测试未通过', { exact: true })).toBeVisible();
  await expect(failed).not.toContainText('已连接');
  await expect(settings.locator('[data-detail="openai"]').getByText('已连接')).toBeVisible();
  await expect(settings.locator('.test-status .success')).toHaveCount(0);
  await shot(settings, 'settings');
  const settingsMessage = await alert.innerText();
  await settings.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
  await shot(settings, 'settings-dark');
  await settings.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
  await settings.close();
  await driver.expand();
  const input = page.getByRole('textbox', { name: '给 Wick 发消息' });
  await app.evaluate(() => { globalThis.fixture.hold = 'inference'; });
  await input.fill('你好');
  await input.press('Enter');
  await expect.poll(() => app.evaluate(() => !!globalThis.fixture.release)).toBe(true);
  await driver.away();
  await blurIsland(app, page);
  await expect(driver.island).toHaveAttribute('data-mode', 'idle');
  await app.evaluate(() => { const f = globalThis.fixture; f.hold = undefined; f.release(); });
  const compact = page.locator('#island-result[data-marker="failed"]');
  await expect(compact).toBeVisible();
  await shot(page, 'compact');
  const compactMessage = await compact.innerText();
  await driver.expand();
  const failure = page.locator('.outcome[data-status="failed"]');
  await expect(failure).toBeVisible();
  await shot(page, 'home');
  for (const message of [settingsMessage, compactMessage, await failure.innerText()]) {
    assert.match(message, /会话标识/);
    assert.match(message, /切换.*服务商/);
  }
  await details(page, 'home-details');
  const reopened = await driver.open();
  reopened.on('pageerror', err => errors.push(err.message));
  await reopened.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
  await expect(reopened.getByRole('alert')).toContainText('会话');
  const current = reopened.locator('[data-detail="opencode-go"]');
  await expect(current.locator('.success')).toHaveCount(0);
  await expect(current.getByText('测试未通过', { exact: true })).toBeVisible();
  await expect(current).toHaveAccessibleName(/当前默认\s*测试未通过$/);
  await expect(current).not.toContainText('已连接');
  await details(reopened, 'settings-details');
  await app.evaluate(() => { delete globalThis.fixture.fault.inference; });
  await reopened.getByRole('button', { name: '重新测试' }).click();
  await expect(reopened.getByRole('img', { name: '文字测试通过' })).toBeVisible();
  await expect(current.getByText('已连接')).toBeVisible();
  await expect(current).not.toContainText('测试未通过');
  await expect(reopened.locator('[data-detail] .success')).toHaveCount(0);
  await expect(reopened.locator('.test-status .success')).toHaveCount(1);
  await expect(reopened.getByRole('alert')).toHaveCount(0);
  await expect(reopened.getByRole('button', { name: '详情' })).toHaveCount(0);
  await shot(reopened, 'recovered');
  await reopened.getByRole('button', { name: '对话', exact: true }).click();
  await reopened.getByRole('switch', { name: '语音回答' }).click();
  await expect(reopened.getByRole('switch', { name: '语音回答' })).not.toBeChecked();
  await reopened.close();
  await driver.expand();
  await input.fill('再试一次');
  await input.press('Enter');
  await expect(page.locator('article[data-role="assistant"] .bubble')).toHaveText('OK');
  await shot(page, 'answer');
  const wire = await app.evaluate(() => globalThis.fixture.wire);
  assert.deepEqual(wire.map(w => w.status), [400, 400, 200, 200]);
  const sessionChecks = await app.evaluate(() => globalThis.fixture.sessionChecks);
  assert.deepEqual(sessionChecks, [true, true, true, true]);
  assert.ok(wire.every(w => w.loopback && w.authMatched));
  assert.deepEqual(errors, []);
  await owned.verify();
  console.log(JSON.stringify({ version, wire, sessionChecks, errors, outbound: owned.escaped(), ok: true }));
} finally {
  await app?.close();
  await owned.cleanup();
}
