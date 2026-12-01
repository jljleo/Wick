/**
 * Isolated Electron UI smoke & screenshot harness for WALLA.
 * WARNING: Never copy a real host `data/pi/auth.json` into temporary smoke profiles;
 * OAuth refresh tokens are single-use and consuming them here invalidates host login state.
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { access, cp, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(join(rootDir, 'package.json'));
const { _electron: electron } = require('playwright');
const electronPath = require('electron');
const { Store, TASK_DATABASE } = await import(join(rootDir, 'src/storage/store.ts'));

function parseArgs(argv) {
  const opts = { preset: 'all', width: 960, height: 640, theme: 'both', outDir: '' };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const next = argv[i + 1];
    if (arg === '--preset' && next && ['workbench', 'settings', 'all'].includes(next)) {
      opts.preset = next;
      i++;
    } else if (arg === '--size' && next && /^\d+x\d+$/.test(next)) {
      const [w, h] = next.split('x').map(Number);
      opts.width = w;
      opts.height = h;
      i++;
    } else if (arg === '--theme' && next && ['dark', 'light', 'both'].includes(next)) {
      opts.theme = next;
      i++;
    } else if (arg === '--out' && next) {
      opts.outDir = resolve(next);
      i++;
    }
  }
  if (!opts.outDir) opts.outDir = join(tmpdir(), `walla-ui-smoke-${Date.now()}`);
  return opts;
}

function makeChartPng(width = 120, height = 80) {
  const raw = Buffer.alloc(height * (1 + width * 4));
  for (let y = 0; y < height; y++) {
    const rowStart = y * (1 + width * 4);
    raw[rowStart] = 0;
    for (let x = 0; x < width; x++) {
      const px = rowStart + 1 + x * 4;
      let r = 34, g = 36, b = 44;
      if (y < 14) { r = 46; g = 49; b = 60; }
      else if (x >= 16 && x < 34 && y >= 42 && y < 68) { r = 217; g = 132; b = 22; }
      else if (x >= 44 && x < 62 && y >= 26 && y < 68) { r = 60; g = 197; b = 135; }
      else if (x >= 72 && x < 90 && y >= 34 && y < 68) { r = 91; g = 147; b = 214; }
      raw[px] = r; raw[px + 1] = g; raw[px + 2] = b; raw[px + 3] = 255;
    }
  }
  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    crcTable[n] = c >>> 0;
  }
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0);
    const t = Buffer.from(type, 'ascii');
    const body = Buffer.concat([t, data]);
    let crc = 0xffffffff;
    for (const byte of body) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
    const c = Buffer.alloc(4); c.writeUInt32BE((crc ^ 0xffffffff) >>> 0, 0);
    return Buffer.concat([len, body, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([137, 80, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const opts = parseArgs(process.argv.slice(2));
const model = { provider: 'openai', model: 'gpt-5.4-mini', thinkingLevel: 'medium' };
try {
  await access(join(rootDir, 'dist/electron/main.mjs'));
} catch {
  throw new Error('Built Electron output missing; run "npm run build" before "npm run smoke:ui".');
}

await mkdir(opts.outDir, { recursive: true });
const workRoot = await mkdtemp(join(tmpdir(), 'walla-smoke-work-'));
const appDir = join(workRoot, 'app');
const profile = join(workRoot, 'profile');
const dataDir = join(profile, 'data');
const piDir = join(dataDir, 'pi');
await mkdir(join(appDir, 'dist'), { recursive: true });
await mkdir(piDir, { recursive: true });

await writeFile(join(piDir, 'auth.json'), JSON.stringify({ openai: { type: 'api_key', key: 'sk-fixture-only' } }));
await writeFile(join(piDir, 'settings.json'), JSON.stringify({ version: 3, agent: model, timeoutMinutes: 5, maxTurns: 16 }));

const store = new Store(join(dataDir, TASK_DATABASE));
const home = store.workspace.createTask({ title: 'WALLA 常驻对话', model });
const longTask = store.workspace.createTask({ title: '双代码块长回复卡', model });
const shotDir = join(dataDir, 'browser-tasks', longTask.session.id);
await mkdir(shotDir, { recursive: true });
await writeFile(join(shotDir, 'chart.png'), makeChartPng());
const longRun = store.agents.startTurn(longTask.session.id, '整理双代码块方案与截图', null, randomUUID());
store.agents.event(longTask.session.id, longRun.id, {
  kind: 'status',
  exitCode: null,
  text: '完成截图采集',
  browser: { executionId: randomUUID(), workerId: longTask.session.id, session: 'main', phase: 'finished', outcome: 'completed', screenshots: ['chart.png'], truncated: false },
});
store.agents.finishTurn(
  longTask.session.id,
  longRun.id,
  'succeeded',
  '结果如下：\n\n```ts\nexport const a = 1;\n```\n\n```js\nexport const b = 2;\n```',
  null,
);
store.workspace.recordUsage(longTask.session.id, longRun.id, {
  entryId: randomUUID(),
  timestamp: new Date().toISOString(),
  provider: 'openai',
  model: 'gpt-5.4-mini',
  input: 1200,
  output: 400,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: 1600,
});
store.workspace.createTask({ title: '极短待命卡', model });

const traceTask = store.workspace.createTask({ title: '长执行记录任务', model });
for (let m = 1; m <= 5; m++) {
  const r = store.agents.startTurn(traceTask.session.id, `第 ${m} 轮核对请求`, null, randomUUID());
  if (m === 5) {
    for (let e = 1; e <= 55; e++) {
      store.agents.event(traceTask.session.id, r.id, { kind: 'change', exitCode: 0, text: `执行步骤 #${e}` });
    }
  }
  store.agents.finishTurn(traceTask.session.id, r.id, 'succeeded', `第 ${m} 轮核对已完成。`, null);
}
store.close();

const themes = opts.theme === 'both' ? ['dark', 'light'] : [opts.theme];
await writeFile(join(dataDir, 'window-state.json'), JSON.stringify({
  version: 2,
  hotkey: 'Alt+Space',
  visible: false,
  theme: themes[0],
  reduceMotion: false,
  homeTaskId: home.task.id,
  todoPanelOpen: true,
}));
await writeFile(
  join(appDir, 'package.json'),
  JSON.stringify({ name: 'walla-ui-smoke', version: '1.0.0', type: 'module', main: 'dist/electron/main.mjs' }),
);
await symlink(join(rootDir, 'node_modules'), join(appDir, 'node_modules'), 'dir');
await cp(join(rootDir, 'dist'), join(appDir, 'dist'), { recursive: true });

const env = Object.fromEntries(
  Object.entries(process.env).filter(([k, v]) => k !== 'ELECTRON_RUN_AS_NODE' && typeof v === 'string'),
);
env.GOALLEAD_USER_DATA_DIR = profile;
env.GOALLEAD_BRIDGE_PORT = '0';
delete env.ELECTRON_RENDERER_URL;

const consoleErrors = [];
const pageErrors = [];
const shots = [];
let app;

try {
  app = await electron.launch({ executablePath: electronPath, args: [appDir], env });
  await app.firstWindow({ timeout: 25000 });
  const deadline = Date.now() + 25000;
  while (app.windows().length < 2 && Date.now() < deadline) await new Promise(r => setTimeout(r, 50));
  const pages = app.windows();
  await Promise.all(pages.map(p => p.waitForLoadState('domcontentloaded')));
  const main = pages.find(p => p.url().includes('window=main'));
  assert.ok(main, 'Main Electron window not found');
  main.on('pageerror', err => pageErrors.push(err.message));
  main.on('console', m => { if (m.type() === 'error') consoleErrors.push(m.text()); });

  await main.setViewportSize({ width: opts.width, height: opts.height });
  await main.waitForSelector('[data-testid=create-task]', { timeout: 15000 });

  for (const theme of themes) {
    await main.evaluate(t => window.goallead.setAppPreferences({ theme: t }), theme);
    await main.waitForTimeout(250);

    if (opts.preset === 'workbench' || opts.preset === 'all') {
      await main.getByTestId('nav-workbench').click();
      await main.locator('.permanent-card').first().waitFor({ state: 'visible', timeout: 8000 });
      await main.waitForTimeout(250);
      assert.equal(await main.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth), false);
      const cardsShot = join(opts.outDir, `workbench-cards-${theme}.png`);
      await main.screenshot({ path: cardsShot });
      shots.push(cardsShot);

      await main.locator('.task-sidebar button', { hasText: '长执行记录任务' }).first().click();
      await main.getByText('执行记录 (55)').waitFor({ state: 'visible', timeout: 8000 });
      await main.waitForTimeout(200);
      const scrollBefore = await main.evaluate(() => document.querySelector('.task-content').scrollTop);
      const details = main.locator('.execution-trace');
      if (!(await details.evaluate(el => el.hasAttribute('open')))) {
        await main.locator('.execution-trace summary').click();
        await main.waitForTimeout(200);
      }
      const scrollAfter = await main.evaluate(() => document.querySelector('.task-content').scrollTop);
      assert.equal(Math.abs(scrollAfter - scrollBefore) <= 1, true, `Trace expand jumped scrollTop (${scrollBefore} -> ${scrollAfter})`);
      const detailShot = join(opts.outDir, `workbench-detail-${theme}.png`);
      await main.screenshot({ path: detailShot });
      shots.push(detailShot);
      await main.getByRole('button', { name: '返回 WALLA' }).click();
    }

    if (opts.preset === 'settings' || opts.preset === 'all') {
      await main.getByTestId('nav-settings').click();
      for (const [label, slug] of [
        ['模型与用量', 'settings-models'],
        ['日常浏览器', 'settings-browser'],
        ['快捷键与伴侣', 'settings-hotkey'],
      ]) {
        await main.locator('.settings-nav button', { hasText: label }).click();
        await main.getByRole('heading', { name: label }).waitFor({ state: 'visible', timeout: 5000 });
        await main.waitForTimeout(200);
        assert.equal(await main.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth), false);
        const shot = join(opts.outDir, `${slug}-${theme}.png`);
        await main.screenshot({ path: shot });
        shots.push(shot);
      }
    }
  }

  assert.deepEqual(consoleErrors, [], `Unexpected console errors: ${consoleErrors.join('; ')}`);
  assert.deepEqual(pageErrors, [], `Unexpected page errors: ${pageErrors.join('; ')}`);
  await app.close();
  console.log(JSON.stringify({
    ok: true,
    outDir: opts.outDir,
    size: `${opts.width}x${opts.height}`,
    themes,
    shots,
    consoleErrors,
    pageErrors,
  }, null, 2));
} finally {
  await rm(workRoot, { recursive: true, force: true });
}
