import assert from 'node:assert/strict';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, resolve } from 'node:path';
import { _electron as electron } from 'playwright';
import { control, driveIsland } from './controlled-electron.mjs';

delete process.env.ELECTRON_RUN_AS_NODE;
const exe = resolve('v2/release', process.arch === 'arm64' ? 'mac-arm64' : 'mac', 'Wick V2.app/Contents/MacOS/Wick V2');
const samples = [];
for (let i = 0; i < 5; i++) {
  let profile;
  const app = await electron.launch({ executablePath: exe, args: ['--wick-v2-smoke'], timeout: 15000 });
  try {
    const island = await app.firstWindow();
    profile = await app.evaluate(({ app }) => app.getPath('userData'));
    assert.equal(dirname(profile), resolve(tmpdir()));
    assert.match(basename(profile), /^wick-v2-smoke-[A-Za-z0-9]{6}$/);
    await control(app);
    const driver = await driveIsland(app, island);
    await driver.expand();
    await island.getByRole('button', { name: '设置模型' }).waitFor();
    const start = performance.now();
    const page = await driver.open('#setup-model');
    page.setDefaultTimeout(4500);
    const button = page.getByRole('button', { name: /连接第一个服务商/ });
    await button.waitFor();
    assert.equal(await button.isEnabled(), true);
    const open = Math.round(performance.now() - start);
    await button.click();
    const field = page.getByRole('searchbox');
    await field.waitFor();
    const searchable = Math.round(performance.now() - start);
    const input = performance.now();
    await field.fill('deepseek');
    await page.locator('[data-provider="deepseek"]').waitFor();
    const search = Math.round(performance.now() - input);
    assert.equal(await page.locator('[data-provider]').count(), 1);
    await driver.expand();
    await island.locator('#setup-model').click();
    await driver.away();
    await island.waitForFunction(() => !document.querySelector('#setup-model').disabled);
    assert.equal(app.windows().length, 2);
    assert.equal(await app.evaluate(() => globalThis.fixture.calls.length), 0);
    samples.push({ open, searchable, search });
  } finally {
    await app.close();
    if (profile && dirname(profile) === resolve(tmpdir()) && /^wick-v2-smoke-[A-Za-z0-9]{6}$/.test(basename(profile))) {
      await rm(profile, { recursive: true, force: true });
    }
  }
}
const median = key => samples.map(row => row[key]).sort((a, b) => a - b)[2];
const result = { open: median('open'), searchable: median('searchable'), search: median('search') };
const ok = result.open <= 1000 && result.search <= 200;
console.log(JSON.stringify({ ok, entry: 'island click', unit: 'ms', samples, median: result, network: 0, settingsWindows: 1 }, null, 2));
assert.equal(ok, true);
