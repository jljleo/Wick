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
    if (arg === '--preset' && next && ['workbench', 'settings', 'onboarding', 'all'].includes(next)) {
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
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

async function pasteImages(page, label, images) {
  await page.getByLabel(label).evaluate((textarea, attachments) => {
    const transfer = new DataTransfer();
    for (const image of attachments) {
      transfer.items.add(new File([Uint8Array.from(atob(image.base64), char => char.charCodeAt(0))], image.name, {
        type: image.type,
      }));
    }
    textarea.dispatchEvent(new ClipboardEvent('paste', { clipboardData: transfer, bubbles: true, cancelable: true }));
  }, images);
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
  browserAction: {
    name: 'observe', browserId: 'fixture-browser', tabId: 1, outcome: 'completed',
    summary: '已采集任务页截图', screenshot: 'chart.png',
  },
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
const activeTask = store.workspace.createTask({ title: '实时运行任务', model });
const approvalTask = store.workspace.createTask({ title: '等待方案确认', model });
store.agents.event(approvalTask.session.id, null, {
  kind: 'status', exitCode: null, text: '请确认执行方案',
  plan: { planId: randomUUID(), revision: 1, change: 'initial', summary: '整理并输出报告', details: '先核对页面，再整理结论。', reason: '需要确认执行路线', basis: '当前页面内容', phase: 'proposed' },
});
store.close();
if (opts.preset === 'onboarding') {
  const database = join(dataDir, TASK_DATABASE);
  await Promise.all([rm(database, { force: true }), rm(`${database}-wal`, { force: true }), rm(`${database}-shm`, { force: true })]);
}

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
  const companion = pages.find(p => p.url().includes('window=companion'));
  assert.ok(main, 'Main Electron window not found');
  assert.ok(companion, 'Companion Electron window not found');
  main.on('pageerror', err => pageErrors.push(err.message));
  main.on('console', m => { if (m.type() === 'error') consoleErrors.push(m.text()); });
  companion.on('pageerror', err => pageErrors.push(err.message));
  companion.on('console', m => { if (m.type() === 'error') consoleErrors.push(m.text()); });

  await main.setViewportSize({ width: opts.width, height: opts.height });
  await main.waitForSelector('[data-testid=create-task]', { timeout: 15000 });
  await main.bringToFront();
  await main.waitForTimeout(250);
  if (await main.evaluate(() => document.hasFocus())) {
    const companionVisible = await app.evaluate(({ BrowserWindow }) => {
      const companion = BrowserWindow.getAllWindows().find(win => win.webContents.getURL().includes('window=companion'));
      return companion ? companion.isVisible() : null;
    });
    assert.equal(companionVisible, false, 'Main window focus must hide the buddy overlay');
  }

  for (const theme of themes) {
    await main.evaluate(t => window.goallead.setAppPreferences({ theme: t }), theme);
    await main.waitForTimeout(250);

    if (opts.preset === 'onboarding') {
      await main.getByTestId('nav-workbench').click();
      await main.getByRole('button', { name: '常驻对话' }).click();
      await main.getByRole('heading', { name: '新对话' }).waitFor({ state: 'visible' });
      await main.getByTestId('walla-buddy-svg').waitFor({ state: 'visible' });
      assert.equal(await main.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth), false);
      const emptyShot = join(opts.outDir, `workbench-empty-${theme}.png`);
      await main.screenshot({ path: emptyShot });
      shots.push(emptyShot);

      await main.getByTestId('create-task').click();
      const composer = main.getByLabel('任务消息');
      await composer.waitFor({ state: 'visible' });
      assert.equal(await composer.evaluate(element => element === document.activeElement), true);
      assert.equal(await main.getByLabel('任务标题').count(), 0);
      assert.equal(await main.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth), false);
      const composerShot = join(opts.outDir, `workbench-new-task-${theme}.png`);
      await main.screenshot({ path: composerShot });
      shots.push(composerShot);
      await composer.fill('整理当前页面的重点与行动项');
      await main.waitForFunction(() => {
        const button = document.querySelector('.workbench-primary');
        return button instanceof HTMLButtonElement && !button.disabled;
      });
      await main.waitForTimeout(180);
      const activeShot = join(opts.outDir, `workbench-new-task-active-${theme}.png`);
      await main.screenshot({ path: activeShot });
      shots.push(activeShot);

      await main.setViewportSize({ width: 1440, height: 900 });
      await composer.fill('中文'.repeat(78));
      await main.setViewportSize({ width: opts.width, height: opts.height });
      await main.waitForFunction(() => {
        const element = document.querySelector('textarea[aria-label="任务消息"]');
        return element instanceof HTMLTextAreaElement
          && (element.scrollHeight <= element.clientHeight + 1 || getComputedStyle(element).overflowY === 'auto');
      }, undefined, { timeout: 3000 }).catch(() => {});
      const draftRemainsScrollable = await composer.evaluate(element =>
        element.scrollHeight <= element.clientHeight + 1 || getComputedStyle(element).overflowY === 'auto');
      const draftDimensions = await composer.evaluate(element => ({
        height: element.clientHeight, scrollHeight: element.scrollHeight, width: element.clientWidth,
        overflow: getComputedStyle(element).overflowY, length: element.value.length,
      }));
      assert.equal(draftRemainsScrollable, true, `Narrowed composer must remeasure and scroll instead of clipping draft: ${JSON.stringify(draftDimensions)}`);
    }

    if (opts.preset === 'workbench' || opts.preset === 'all') {
      // 主窗隐藏时小方盒才应常驻；也保证 playwright 能截取伴侣隐藏以外的真实窗口。
      await app.evaluate(({ BrowserWindow }) => {
        BrowserWindow.getAllWindows()
          .find(win => win.webContents.getURL().includes('window=main'))
          ?.hide();
      });
      await companion.waitForTimeout(150);
      await companion.evaluate(() => window.goallead.setCompanionMode({ mode: 'buddy', focus: true }));
      await companion.getByTestId('walla-buddy-svg').waitFor({ state: 'visible' });
      await companion.waitForTimeout(180);
      const buddyShot = join(opts.outDir, `companion-buddy-${theme}.png`);
      await companion.screenshot({ path: buddyShot });
      shots.push(buddyShot);
      await companion.evaluate(() => window.goallead.setCompanionMode({ mode: 'command', focus: true }));
      await companion.getByTestId('companion-command-input').waitFor({ state: 'visible' });
      await companion.waitForTimeout(180);
      const commandClip = await companion.evaluate(() => {
        const input = document.querySelector('[data-testid="companion-command-input"]')?.getBoundingClientRect();
        const send = Array.from(document.querySelectorAll('button')).find(button => button.textContent?.includes('交给 WALLA'))?.getBoundingClientRect();
        return {
          innerHeight: window.innerHeight,
          inputHeight: input?.height ?? 0,
          inputBottom: input?.bottom ?? Infinity,
          sendTop: send?.top ?? -1,
          sendBottom: send?.bottom ?? Infinity,
        };
      });
      assert.ok(commandClip.inputHeight >= 28 && commandClip.inputBottom <= commandClip.innerHeight, JSON.stringify(commandClip));
      assert.ok(commandClip.sendTop >= 0 && commandClip.sendBottom <= commandClip.innerHeight, JSON.stringify(commandClip));
      const commandShot = join(opts.outDir, `companion-command-${theme}.png`);
      await companion.screenshot({ path: commandShot });
      shots.push(commandShot);
      await companion.getByRole('button', { name: '选择模型' }).click();
      await companion.getByRole('option').first().waitFor({ state: 'visible' });
      await companion.waitForTimeout(200);
      const companionModelClip = await companion.evaluate(() => {
        const popover = document.querySelector('[data-radix-popper-content-wrapper]')?.getBoundingClientRect();
        return { innerHeight: window.innerHeight, top: popover?.top ?? -1, bottom: popover?.bottom ?? Infinity };
      });
      assert.ok(companionModelClip.top >= 0 && companionModelClip.bottom <= companionModelClip.innerHeight,
        `companion model picker must not be clipped: ${JSON.stringify(companionModelClip)}`);
      assert.equal(companionModelClip.innerHeight, 360, 'command bar must expand while the model picker is open');
      const companionModelShot = join(opts.outDir, `companion-model-picker-${theme}.png`);
      await companion.screenshot({ path: companionModelShot });
      shots.push(companionModelShot);
      await companion.keyboard.press('Escape');
      await companion.getByRole('option').first().waitFor({ state: 'hidden' });
      await companion.getByTestId('companion-command-input').waitFor({ state: 'visible' });
      await companion.evaluate(() => window.goallead.setCompanionMode({ mode: 'bubble', focus: true }));
      await companion.getByLabel('WALLA 纸条').waitFor({ state: 'visible' });
      await companion.waitForTimeout(200);
      const bubbleClip = await companion.evaluate(() => {
        const footer = document.querySelector('.glance-bubble footer')?.getBoundingClientRect();
        return {
          innerHeight: window.innerHeight,
          overflowX: document.documentElement.scrollWidth > document.documentElement.clientWidth,
          footerTop: footer?.top ?? -1,
          footerBottom: footer?.bottom ?? Infinity,
        };
      });
      assert.equal(bubbleClip.overflowX, false, `companion bubble horizontal overflow: ${JSON.stringify(bubbleClip)}`);
      assert.ok(bubbleClip.footerTop >= 0 && bubbleClip.footerBottom <= bubbleClip.innerHeight,
        `companion bubble footer must not be clipped: ${JSON.stringify(bubbleClip)}`);
      const bubbleShot = join(opts.outDir, `companion-bubble-${theme}.png`);
      await companion.screenshot({ path: bubbleShot });
      shots.push(bubbleShot);
      await companion.evaluate(taskId => window.goallead.setCompanionMode({ mode: 'preview', taskId, focus: true }), longTask.task.id);
      await companion.getByLabel('任务预览').waitFor({ state: 'visible' });
      await companion.waitForTimeout(180);
      const previewShot = join(opts.outDir, `companion-preview-${theme}.png`);
      await companion.screenshot({ path: previewShot });
      shots.push(previewShot);
      await companion.evaluate(() => window.goallead.setCompanionMode({ mode: 'buddy', focus: false }));
      await app.evaluate(({ BrowserWindow }) => {
        const mainWindow = BrowserWindow.getAllWindows()
          .find(win => win.webContents.getURL().includes('window=main'));
        mainWindow?.show();
        mainWindow?.focus();
      });
      await main.bringToFront();

      await main.getByTestId('nav-workbench').click();
      await main.locator('.permanent-chat').waitFor({ state: 'visible', timeout: 8000 });
      await main.waitForTimeout(250);
      assert.equal(await main.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth), false);
      const cardsShot = join(opts.outDir, `workbench-permanent-${theme}.png`);
      await main.screenshot({ path: cardsShot });
      shots.push(cardsShot);

      await main.getByRole('button', { name: '选择模型' }).click();
      await main.getByRole('option').first().waitFor({ state: 'visible' });
      await main.waitForTimeout(180);
      const modelPopoverClip = await main.evaluate(() => {
        const popover = document.querySelector('[data-radix-popper-content-wrapper]')?.getBoundingClientRect();
        const headerBottom = document.querySelector('header')?.getBoundingClientRect().bottom ?? 0;
        return { innerHeight: window.innerHeight, headerBottom, top: popover?.top ?? -1, bottom: popover?.bottom ?? Infinity };
      });
      assert.ok(
        modelPopoverClip.top >= Math.max(0, modelPopoverClip.headerBottom)
          && modelPopoverClip.bottom <= modelPopoverClip.innerHeight,
        `workbench model picker must not clip or overlap topbar: ${JSON.stringify(modelPopoverClip)}`,
      );
      const modelPickerShot = join(opts.outDir, `workbench-model-picker-${theme}.png`);
      await main.screenshot({ path: modelPickerShot });
      shots.push(modelPickerShot);
      await main.keyboard.press('Escape');
      await main.getByRole('option').first().waitFor({ state: 'hidden' });

      await main.getByLabel('WALLA 消息').click();
      await main.getByRole('button', { name: '选择任务目的地' }).click();
      await main.getByRole('listbox', { name: '选择任务' }).waitFor({ state: 'visible' });
      await main.waitForTimeout(200);
      assert.equal(await main.getByRole('listbox', { name: '选择任务' }).count(), 1, '@ picker must stay open after trigger click');
      const mentionLayout = await main.evaluate(() => {
        const textarea = document.querySelector('textarea[aria-label="WALLA 消息"]')?.getBoundingClientRect();
        const picker = document.querySelector('.mention-picker')?.getBoundingClientRect();
        return { textareaTop: textarea?.top ?? -1, pickerBottom: picker?.bottom ?? -1 };
      });
      assert.ok(mentionLayout.pickerBottom > 0 && mentionLayout.pickerBottom <= mentionLayout.textareaTop + 1,
        `@ picker must sit above the textarea: ${JSON.stringify(mentionLayout)}`);
      await main.keyboard.press('Escape');

      const imageBase64 = makeChartPng().toString('base64');
      await pasteImages(main, 'WALLA 消息', [
        { name: '普通图片.png', type: 'image/png', base64: imageBase64 },
        { name: '空-MIME-图片.PNG', type: '', base64: imageBase64 },
      ]);
      await main.getByRole('button', { name: '预览图片 空-MIME-图片.PNG' }).waitFor({ state: 'visible' });
      const workbenchImagesShot = join(opts.outDir, `workbench-image-context-${theme}.png`);
      await main.screenshot({ path: workbenchImagesShot });
      shots.push(workbenchImagesShot);
      await main.getByRole('button', { name: '预览图片 空-MIME-图片.PNG' }).click();
      await main.getByRole('dialog', { name: '空-MIME-图片.PNG' }).waitFor({ state: 'visible' });
      await main.getByRole('button', { name: '关闭图片预览' }).click();
      await main.getByRole('dialog', { name: '空-MIME-图片.PNG' }).waitFor({ state: 'hidden' });

      await companion.evaluate(() => window.goallead.setCompanionMode({ mode: 'command', focus: true }));
      const companionImages = Array.from({ length: 6 }, (_, index) => ({
        name: index === 0 ? `长文件名-${'截图-'.repeat(24)}${index + 1}.png` : `伴侣图片-${index + 1}.png`,
        type: index % 2 ? '' : 'image/png',
        base64: imageBase64,
      }));
      await pasteImages(companion, '告诉 WALLA 要做什么', companionImages);
      await companion.getByRole('button', { name: `预览图片 ${companionImages[5].name}` }).waitFor({ state: 'visible' });
      await companion.waitForTimeout(120);
      const companionImagesClip = await companion.evaluate(() => {
        const input = document.querySelector('[data-testid="companion-command-input"]')?.getBoundingClientRect();
        const send = Array.from(document.querySelectorAll('button')).find(button => button.textContent?.includes('交给 WALLA'))?.getBoundingClientRect();
        return {
          innerHeight: window.innerHeight,
          inputHeight: input?.height ?? 0,
          inputBottom: input?.bottom ?? Infinity,
          sendTop: send?.top ?? -1,
          sendBottom: send?.bottom ?? Infinity,
        };
      });
      assert.ok(companionImagesClip.inputHeight >= 28 && companionImagesClip.inputBottom <= companionImagesClip.innerHeight, JSON.stringify(companionImagesClip));
      assert.ok(companionImagesClip.sendTop >= 0 && companionImagesClip.sendBottom <= companionImagesClip.innerHeight, JSON.stringify(companionImagesClip));
      const companionImagesShot = join(opts.outDir, `companion-image-context-${theme}.png`);
      await companion.screenshot({ path: companionImagesShot });
      shots.push(companionImagesShot);

      await companion.getByRole('button', { name: '在工作台展开' }).click();
      await main.getByRole('button', { name: `预览图片 ${companionImages[5].name}` }).waitFor({ state: 'visible' });
      assert.equal(await companion.getByRole('button', { name: /预览图片/ }).count(), 0, '交接成功后原窗图片芯片应清空');
      assert.equal(await main.getByRole('button', { name: '预览图片 普通图片.png' }).count(), 0, '交接不得混入旧 Context');
      await pasteImages(main, 'WALLA 消息', [{ name: '不支持的文件.txt', type: '', base64: imageBase64 }]);
      await main.getByRole('alert').filter({ hasText: '仅支持 PNG、JPEG、GIF 或 WebP 图片' }).waitFor({ state: 'visible' });
      assert.equal(await main.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth), false);
      const handoffShot = join(opts.outDir, `workbench-image-handoff-${theme}.png`);
      await main.screenshot({ path: handoffShot });
      shots.push(handoffShot);

      await main.locator('.task-sidebar button', { hasText: '长执行记录任务' }).first().click();
      await main.getByText('已执行 55 步').waitFor({ state: 'visible', timeout: 8000 });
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

      await main.locator('.task-sidebar button', { hasText: '双代码块长回复卡' }).first().click();
      await main.getByRole('button', { name: '直接预览' }).waitFor({ state: 'visible' });
      await main.getByRole('button', { name: '直接预览' }).click();
      await main.getByRole('dialog', { name: '任务预览' }).waitFor({ state: 'visible' });
      await main.waitForTimeout(160);
      const quickLookShot = join(opts.outDir, `workbench-quicklook-${theme}.png`);
      await main.screenshot({ path: quickLookShot });
      shots.push(quickLookShot);
      await main.getByRole('button', { name: '预览截图' }).click();
      await main.getByRole('dialog', { name: '截图预览' }).waitFor({ state: 'visible' });
      await main.waitForTimeout(160);
      const artifactShot = join(opts.outDir, `workbench-artifact-${theme}.png`);
      await main.screenshot({ path: artifactShot });
      shots.push(artifactShot);
      const artifactLayers = await main.evaluate(() => {
        const dialogs = Array.from(document.querySelectorAll('[role="dialog"]'));
        const quickLook = dialogs.find(dialog => dialog.textContent?.includes('关闭预览'));
        const artifact = dialogs.find(dialog => dialog.textContent?.includes('截图预览'));
        const overlay = document.querySelector('.workbench-overlay');
        return {
          quickLook: quickLook ? Number(getComputedStyle(quickLook).zIndex) : -1,
          artifact: artifact ? Number(getComputedStyle(artifact).zIndex) : -1,
          overlay: overlay ? Number(getComputedStyle(overlay).zIndex) : -1,
        };
      });
      assert.ok(artifactLayers.artifact > artifactLayers.quickLook && artifactLayers.overlay > artifactLayers.quickLook,
        `Artifact preview must layer above QuickLook: ${JSON.stringify(artifactLayers)}`);
      await main.getByRole('button', { name: '关闭', exact: true }).click();
      await main.getByRole('dialog', { name: '截图预览' }).waitFor({ state: 'hidden' });
      await main.getByRole('dialog', { name: '任务预览' }).waitFor({ state: 'visible' });
      await main.getByRole('button', { name: '关闭预览' }).click();

      const liveStore = new Store(join(dataDir, TASK_DATABASE));
      const liveRun = liveStore.agents.startTurn(activeTask.session.id, '验证实时进度', null, randomUUID());
      liveStore.agents.event(activeTask.session.id, liveRun.id, { kind: 'change', exitCode: null, text: '正在整理实时步骤' });
      liveStore.close();
      await main.evaluate(taskId => window.goallead.renameTask({ taskId, title: '实时运行任务' }), activeTask.task.id);
      await main.locator('.task-sidebar button', { hasText: '实时运行任务' }).first().click();
      await main.getByText('正在执行 · 正在整理实时步骤').waitFor({ state: 'visible', timeout: 8000 });
      const activeProgress = main.getByRole('progressbar', { name: '当前执行进度' });
      assert.equal(await activeProgress.getAttribute('aria-valuenow'), null);
      const movingBar = main.locator('.progress-indeterminate');
      assert.notEqual(await movingBar.evaluate(element => getComputedStyle(element).animationName), 'none');
      const runningShot = join(opts.outDir, `workbench-running-${theme}.png`);
      await main.screenshot({ path: runningShot });
      shots.push(runningShot);
      await main.evaluate(() => window.goallead.setAppPreferences({ reduceMotion: true }));
      await main.waitForFunction(() => getComputedStyle(document.querySelector('.progress-indeterminate')).animationName === 'none');
      await main.evaluate(() => window.goallead.setAppPreferences({ reduceMotion: false }));
      const finishedStore = new Store(join(dataDir, TASK_DATABASE));
      for (const run of finishedStore.agents.runningRuns()) {
        finishedStore.agents.finishTurn(run.agentId, run.id, 'interrupted', null, '烟测结束');
      }
      finishedStore.close();
      await main.getByRole('button', { name: '返回 WALLA' }).click();

      await main.locator('.task-sidebar button', { hasText: '等待方案确认' }).first().click();
      const approveButton = main.getByRole('button', { name: '批准执行' });
      await approveButton.waitFor({ state: 'visible', timeout: 8000 });
      assert.equal(await approveButton.evaluate(element => element.classList.contains('bg-[var(--accent-solid)]')), true);
      assert.equal(await main.getByRole('button', { name: '发送' }).evaluate(element => element.classList.contains('bg-[var(--bg-elevated)]')), true);
      const approvalShot = join(opts.outDir, `workbench-approval-${theme}.png`);
      await main.screenshot({ path: approvalShot });
      shots.push(approvalShot);

      const moreButton = main.getByRole('button', { name: '更多任务操作' });
      await moreButton.click();
      await main.getByRole('button', { name: '归档' }).waitFor({ state: 'visible' });
      await main.waitForTimeout(160);
      const popoverShot = join(opts.outDir, `workbench-actions-popover-${theme}.png`);
      await main.screenshot({ path: popoverShot });
      shots.push(popoverShot);
      await main.getByRole('button', { name: '删除' }).click();
      await main.getByRole('alertdialog').waitFor({ state: 'visible' });
      await main.waitForTimeout(160);
      const dialogShot = join(opts.outDir, `workbench-delete-dialog-${theme}.png`);
      await main.screenshot({ path: dialogShot });
      shots.push(dialogShot);
      await main.keyboard.press('Escape');
      await main.getByRole('alertdialog').waitFor({ state: 'hidden' });
      assert.equal(await moreButton.evaluate(element => element === document.activeElement), true);
      await main.getByRole('button', { name: '返回 WALLA' }).click();

      await app.evaluate(({ ipcMain }) => {
        ipcMain.removeHandler('tasks:send');
        ipcMain.handle('tasks:send', () => ({ ok: true, value: { runId: 'smoke-compact-reference' } }));
      });
      await main.getByRole('button', { name: '选择任务目的地' }).click();
      await main.getByRole('button', { name: '新建独立任务' }).click();
      await main.locator('.mention-picker').waitFor({ state: 'hidden' });
      await main.getByLabel('WALLA 消息').fill(`烟测紧凑引用-${theme}`);
      await main.getByRole('button', { name: '发送', exact: true }).click();
      const reference = main.getByRole('button', { name: `打开任务 烟测紧凑引用-${theme}` });
      await reference.waitFor({ state: 'visible', timeout: 8000 });
      const referenceShot = join(opts.outDir, `workbench-compact-reference-${theme}.png`);
      await main.screenshot({ path: referenceShot });
      shots.push(referenceShot);
      await reference.click();
      await main.getByLabel('任务标题').waitFor({ state: 'visible' });
      assert.equal(await main.getByLabel('任务标题').inputValue(), `烟测紧凑引用-${theme}`);
      await main.getByRole('button', { name: '返回 WALLA' }).click();
    }

    if (opts.preset === 'settings' || opts.preset === 'all') {
      await main.getByTestId('nav-settings').click();
      for (const [label, slug] of [
        ['模型与用量', 'settings-models'],
        ['通用', 'settings-general'],
        ['日常浏览器', 'settings-browser'],
        ['按需看屏', 'settings-screen'],
        ['快捷键与伴侣', 'settings-hotkey'],
        ['命令、技能与 MCP', 'settings-commands'],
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
