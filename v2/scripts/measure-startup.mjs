import assert from 'node:assert/strict';
import { rm } from 'node:fs/promises';
import { tmpdir, loadavg } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { _electron as electron } from 'playwright';

delete process.env.ELECTRON_RUN_AS_NODE;
const current = resolve('v2/release', process.arch === 'arm64' ? 'mac-arm64' : 'mac', 'Wick V2.app');
const reference = process.argv[2];
const samples = { current: [], reference: [] };

async function measure(bundle) {
  const start = performance.now();
  const app = await electron.launch({
    executablePath: join(bundle, 'Contents/MacOS/Wick V2'),
    args: ['--wick-v2-smoke'], timeout: 15000,
  });
  const connected = performance.now();
  let profile;
  try {
    const page = await app.firstWindow();
    const errors = [];
    page.on('pageerror', error => errors.push(error.name));
    await page.waitForFunction(() => {
      const island = document.querySelector('main[data-form]');
      return island && (island.dataset.locked === 'false' || island.querySelector('.activation button:not(:disabled)'));
    });
    const elapsed = Math.round(performance.now() - start);
    profile = await app.evaluate(({ app }) => app.getPath('userData'));
    assert.equal(dirname(profile), resolve(tmpdir()));
    assert.match(basename(profile), /^wick-v2-smoke-[A-Za-z0-9]{6}$/);
    const ready = await page.evaluate(() => ({
      locked: document.querySelector('main').dataset.locked,
      mode: document.querySelector('main').dataset.mode,
      dom: Math.round(performance.now()),
    }));
    assert.equal(await page.evaluate(async () => (await window.island.permissions()).length), 3);
    assert.equal(app.windows().length, 1);
    assert.deepEqual(errors, []);
    return { elapsed, launch: Math.round(connected - start), ...ready };
  } finally {
    await app.close();
    if (profile && dirname(profile) === resolve(tmpdir()) && /^wick-v2-smoke-[A-Za-z0-9]{6}$/.test(basename(profile))) {
      await rm(profile, { recursive: true, force: true });
    }
  }
}
for (let i = 0; i < 5; i++) {
  if (reference) samples.reference.push(await measure(resolve(reference)));
  samples.current.push(await measure(current));
}
const median = rows => rows.map(row => row.elapsed).sort((a, b) => a - b)[2];
const before = median(samples.reference);
const after = median(samples.current);
const ok = !reference || after <= before + 100 || after <= before * 1.2;
console.log(JSON.stringify({ ok, unit: 'ms', samples, before, after, load: loadavg() }, null, 2));
assert.ok(ok, '灵动岛冷启动回归');
