import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { constants, createReadStream } from 'node:fs';
import { access, mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { expect } from 'playwright/test';
import { cacheModels } from '../pi/accounts.ts';
import { createRuntime } from '../pi/sdk.ts';
import { driveIsland, isolated } from './controlled-electron.mjs';
import { exitByUser } from './settings-smoke.mjs';
import { installTransport, resolveModel, withServer } from './local-model.mjs';

const provider = 'deepseek';
const adapter = 'deepseek-flash';
const home = resolve('work/local-model');
const server = resolve(process.env.WICK_TEST_LLAMA_SERVER || join(home, 'bin/llama-server'));
const root = resolve('work/verify-evidence');
await mkdir(root, { recursive: true });
const output = process.argv[2] ? resolve(process.argv[2]) : await mkdtemp(join(root, 'local-model-' + Date.now() + '-'));
await mkdir(output, { recursive: true });
const report = { ok: false, output, provider, adapter, syntheticCredentials: true, simulatedPermissions: true,
  liveProvider: 'untested', runs: [], pageErrors: [], consoleErrors: [] };
const stop = new AbortController();
for (const event of ['SIGINT', 'SIGTERM']) process.once(event, () => stop.abort(new Error(event)));

async function digest(path) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}

// Seed only the connection. Select the default in Wick and let the app save it.
async function seed(profile, name) {
  const folder = join(profile, 'pi/connections');
  await mkdir(folder, { recursive: true, mode: 0o700 });
  const runtime = await createRuntime(profile);
  try {
    const catalog = cacheModels(runtime.getModels(provider).filter(m => m.id === adapter));
    assert.equal(catalog.length, 1, 'missing Pi adapter');
    catalog[0].name = name;
    const credential = { type: 'api_key', key: 'fixture-local-only' };
    await writeFile(join(folder, provider + '.json'), JSON.stringify({ version: crypto.randomUUID(), credential, catalog }),
      { mode: 0o600, flag: 'wx' });
  } finally { await runtime.dispose(); }
}

async function journey(owned, route, name, restart) {
  stop.signal.throwIfAborted();
  const app = await owned.launch(true);
  const abort = () => { void app.close().catch(() => {}); };
  stop.signal.addEventListener('abort', abort, { once: true });
  const child = app.process();
  const row = { restart, pid: child.pid };
  report.runs.push(row);
  try {
    stop.signal.throwIfAborted();
    const island = await app.firstWindow();
    function watch(page) {
      page.on('pageerror', error => report.pageErrors.push(error.name));
      page.on('console', msg => { if (msg.type() === 'error') report.consoleErrors.push('error'); });
    }
    watch(island);
    app.on('window', watch);
    assert.equal(await app.evaluate(({ app }) => app.getPath('exe')), owned.exe);
    await app.evaluate(installTransport, { ...route, profile: owned.userData });
    const driver = await driveIsland(app, island);
    await driver.expand();
    const page = await driver.open(restart ? '#models' : '#setup-model');
    page.setDefaultTimeout(6000);
    const high = page.getByRole('radio', { name: '高', exact: true });
    if (!restart) {
      await page.getByRole('button', { name: /选择默认模型/ }).click();
      await page.locator('[data-model="' + adapter + '"]').click();
      await high.click();
    }
    await expect(high).toBeChecked();
    await expect(page.locator('.hero')).toContainText(name);
    const passed = page.getByRole('img', { name: '文字测试通过', exact: true }).locator('svg');
    await expect(passed).toHaveCount(0);
    row.startupRequests = await app.evaluate(() => globalThis.fixture.requests);
    assert.equal(row.startupRequests, 0);
    const test = page.getByRole('button', { name: '测试连接', exact: true });
    await expect(test).toBeEnabled();
    const start = performance.now();
    await test.click();
    await expect(passed).toBeVisible({ timeout: 22_000 });
    row.clickToPassMs = Math.round(performance.now() - start);
    Object.assign(row, await app.evaluate(async () => {
      const { inspect, wire, requests, blocked } = globalThis.fixture;
      await inspect;
      return { wire, requests, blocked };
    }));
    assert.equal(row.requests, 1);
    assert.equal(row.blocked, 0);
    assert.equal(row.wire.status, 200);
    assert.equal(row.wire.sse, true);
    assert.equal(row.wire.text, true);
    assert.equal(row.wire.stop, 'stop');
    assert.equal(row.wire.invalidStream, undefined);
    assert.equal(row.wire.effort, 'high');
    assert.equal(row.wire.budget, 2176);
    row.shot = restart ? 'reopened.png' : 'first.png';
    await page.screenshot({ path: join(output, row.shot) });
    row.exit = await exitByUser(app, page, restart ? 'shortcut' : 'button');
  } finally {
    stop.signal.removeEventListener('abort', abort);
    if (child.exitCode === null && child.signalCode === null) await app.close();
  }
}

async function verify() {
  const model = await resolveModel(home, process.env.WICK_TEST_GGUF);
  await access(server, constants.X_OK).catch(() => { throw new Error('请设置 WICK_TEST_LLAMA_SERVER 或准备 work/local-model/bin/llama-server'); });
  report.model = basename(model);
  const owned = await isolated();
  try {
    report.exe = owned.exe;
    const archive = resolve(owned.exe, '../../Resources/app.asar');
    await access(owned.exe, constants.X_OK).catch(() => { throw new Error('缺少独立开发包，请先运行 npm run package:v2'); });
    report.appSha256 = await digest(archive);
    report.modelSha256 = await digest(model);
    const name = '本机测试 · ' + basename(model, '.gguf');
    await seed(owned.dir, name);
    await withServer({ server, model, home: owned.dir, signal: stop.signal }, async route => {
      report.readyMs = route.readyMs;
      await journey(owned, route, name, false);
      await journey(owned, route, name, true);
    });
    report.serverStopped = true;
    assert.notEqual(report.runs[0].pid, report.runs[1].pid);
    assert.equal(await digest(archive), report.appSha256);
    assert.deepEqual(report.pageErrors, []);
    assert.deepEqual(report.consoleErrors, []);
    await owned.verify();
  } finally {
    report.externalAttempts = owned.escaped();
    await owned.cleanup();
    report.cleaned = true;
  }
}

try {
  await verify();
  stop.signal.throwIfAborted();
  report.ok = true;
} catch (error) {
  process.exitCode = 1;
  report.error = error.code ?? error.name;
  console.error(error.message);
} finally {
  const json = JSON.stringify(report, null, 2);
  await writeFile(join(output, 'result.json'), json + '\n');
  console.log(json);
}
