import assert from 'node:assert/strict';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { _electron as electron } from 'playwright';
import { expect } from 'playwright/test';
import { blurIsland, controlScreenProbe } from './scripts/controlled-electron.mjs';
import { verifyReading } from './scripts/reading-journey.mjs';
import { verifyLifecycles } from './scripts/settings-smoke.mjs';

const out = resolve(process.argv.slice(2).find(arg => arg !== '--packaged') ?? 'work/verify-evidence/wick-v2-' + Date.now());
await mkdir(out, { recursive: true });
delete process.env.ELECTRON_RUN_AS_NODE;
delete process.env.WICK_V2_SMOKE_ID;
const packaged = process.argv.includes('--packaged');
const name = packaged ? 'Wick V2' : 'Electron';
const bundle = resolve(`v2/release/mac${process.arch === 'arm64' ? '-arm64' : ''}/Wick V2.app`);
const app = await electron.launch({
  ...(packaged ? { executablePath: join(bundle, 'Contents/MacOS/Wick V2') } : {}),
  args: [...(packaged ? [] : [resolve('v2/dist/main/index.mjs')]), '--wick-v2-smoke'],
  timeout: 15000,
});
async function expectGeist(page) {
  await expect.poll(() => page.evaluate(() =>
    [...document.fonts].some(face => face.family === 'Geist' && face.status === 'loaded'))).toBe(true);
}

const shots = [], consoleErrors = [], pageErrors = [];
let profile, baseline;
try {
  const page = await app.firstWindow({ timeout: 10000 });
  function observe(page) {
    page.on('pageerror', error => pageErrors.push(error.message));
    page.on('console', msg => { if (msg.type() === 'error') consoleErrors.push(msg.text()); });
  }
  observe(page);
  app.on('window', observe);
  page.setDefaultTimeout(4000);
  profile = await app.evaluate(({ app }) => app.getPath('userData'));
  assert.ok(basename(profile).startsWith('wick-v2-smoke-'));
  const menuIcon = await app.evaluate(({ app, nativeImage }) => {
    const root = app.isPackaged ? app.getAppPath() : process.cwd() + '/v2';
    const image = nativeImage.createFromPath(root + '/dist/icons/WickTemplate.png');
    return { ...image.getSize(), scales: image.getScaleFactors().sort() };
  });
  assert.deepEqual(menuIcon, { width: 18, height: 18, scales: [1, 2] });
  const island = page.locator('main');
  const mode = value => expect(island).toHaveAttribute('data-mode', value);
  await expect(island).toBeVisible();
  assert.equal(await page.evaluate(() => typeof window.wick), 'undefined');
  assert.deepEqual(await page.evaluate(() => Object.keys(window.island).sort()),
    ['hit', 'modelStatus', 'openModelSettings', 'openSettings', 'permissions', 'release', 'subscribe']);
  assert.equal(await page.evaluate(() => typeof window.settings), 'undefined');
  const cursor = await app.evaluateHandle(({ screen, BrowserWindow }) => {
    const windows = BrowserWindow.getAllWindows();
    if (windows.length !== 1) throw new Error('Expected a single island');
    const win = windows[0];
    const bounds = win.getBounds();
    const display = screen.getDisplayMatching(bounds);
    const ignore = win.setIgnoreMouseEvents.bind(win);
    let passthrough;
    win.setIgnoreMouseEvents = (value, opts) => { passthrough = value; ignore(value, opts); };
    let point = screen.getCursorScreenPoint();
    screen.getCursorScreenPoint = () => point;
    return {
      move(x, y) { point = { x: bounds.x + Math.round(bounds.width / 2) + x, y: bounds.y + y }; },
      state() { return { focused: win.isFocused(), passthrough, y: bounds.y, top: display.bounds.y, workTop: display.workArea.y }; },
    };
  });
  const initial = await app.evaluate(({ screen }) => screen.getCursorScreenPoint());
  assert.ok(Number.isFinite(initial?.x) && Number.isFinite(initial?.y), 'Expected a valid cursor before the first move');
  const move = (x, y) => cursor.evaluate((c, args) => c.move(...args), [x, y]);
  const state = () => cursor.evaluate(c => c.state());
  const shot = async name => {
    await expect(page.getByTestId('wick-mark')).toHaveCount(0);
    await page.waitForFunction(() => document.getAnimations().length === 0);
    const path = join(out, name + '.png');
    await page.screenshot({ path, omitBackground: true, scale: 'css', clip: { x: 0, y: 0, width: 960, height: 420 } });
    shots.push(path);
  };
  await move(-330, 150);
  const layout = await island.evaluate(el => ({
    form: el.dataset.form, width: parseFloat(el.style.getPropertyValue('--rest')),
    height: parseFloat(el.style.getPropertyValue('--safe')),
  }));
  const host = await state();
  assert.equal(host.y, layout.form === 'notch' ? host.top : host.workTop);
  assert.equal(host.focused, false);
  assert.equal(await app.evaluate(({ app }) => app.dock.isVisible()), true, 'Dock icon visible');
  const wake = async event => {
    await app.evaluate(({ app }, name) => app.emit(name), event);
    await mode('pinned');
    assert.equal(app.windows().length, 1);
  };
  const width = () => island.evaluate(el => el.offsetWidth);
  const actual = await page.evaluate(() => window.island.permissions());
  assert.deepEqual(actual.map(row => row.id), ['accessibility', 'screen', 'microphone']);
  const screenStatus = actual.find(row => row.id === 'screen').status;
  if (packaged) {
    const exit = await app.evaluate(() => process.getBuiltinModule('node:child_process').spawnSync(
      process.resourcesPath + '/native/wick-voice', ['--check-screen'], { stdio: 'ignore', timeout: 2000, killSignal: 'SIGKILL' },
    ).status);
    assert.ok(exit === 0 || exit === 1, 'packaged permission probe must run before mocking the OS response');
    assert.equal(screenStatus, exit === 0 ? 'granted' : 'denied');
  }
  const probe = await controlScreenProbe(app);
  const privacy = await app.evaluateHandle(({ systemPreferences, shell }) => {
    const state = { granted: false, accessibility: false, mic: 'not-determined', requests: [], visits: [], reject: null };
    systemPreferences.isTrustedAccessibilityClient = () => state.granted || state.accessibility;
    systemPreferences.askForMediaAccess = async source => {
      state.requests.push(source);
      state.mic = 'denied';
      return false;
    };
    systemPreferences.getMediaAccessStatus = source => {
      if (state.granted) return 'granted';
      return source === 'screen' ? 'not-determined' : state.mic;
    };
    shell.openExternal = url => {
      state.visits.push(url);
      if (state.visits.length === 1) return new Promise((_, reject) => { state.reject = reject; });
      return Promise.resolve();
    };
    return state;
  });
  const checklist = page.getByRole('region', { name: '系统权限' });
  const input = page.locator('input, textarea');
  const settings = page.getByRole('button', { name: '打开辅助功能设置' });
  await page.reload();
  await mode('pinned');
  await expect(settings).toBeVisible();
  await expect(input).toHaveCount(0);
  await expect(page.locator('#models, #setup-model')).toHaveCount(0);
  await expect(page.locator('section')).not.toContainText('模型');
  await expect(checklist.locator('h1')).toHaveText('开启以下权限以使用 Wick');
  assert.equal(app.windows().length, 1);
  await expect(checklist).toContainText('屏幕录制');
  const requestMic = page.getByRole('button', { name: '开启，请求麦克风权限' });
  await expect(requestMic).toBeVisible();
  assert.deepEqual(await privacy.evaluate(s => s.requests), []);
  await expect(page.getByText(/稍后|查看权限|完成/)).toHaveCount(0);
  await expect.poll(width).toBe(400);
  assert.equal((await state()).focused, false);
  await expect(page.locator('.activation button')).toHaveText(['开启', '开启', '开启']);
  await expect(page.locator('.activation button svg')).toHaveCount(0);
  await shot('activation');
  await requestMic.click();
  await expect(page.getByRole('button', { name: '开启，打开麦克风设置' })).toBeVisible();
  await expect(input).toHaveCount(0);
  assert.deepEqual(await privacy.evaluate(s => s.requests), ['microphone']);
  await privacy.evaluate(s => { s.mic = 'restricted'; });
  await blurIsland(app, page);
  await mode('idle');
  await move(0, 14);
  await page.waitForTimeout(100);
  await expect(island).toHaveAttribute('data-mode', 'idle');
  await move(-330, 150);
  await page.waitForTimeout(450);
  await expect(island).toHaveAttribute('data-mode', 'idle');
  const entered = await page.evaluate(() => performance.now());
  await move(0, 14);
  await page.waitForFunction(() => document.querySelector('main').dataset.mode === 'hover');
  const dwell = await page.evaluate(start => performance.now() - start, entered);
  assert.ok(dwell >= 390, `hover opened too early after ${dwell}ms`);
  console.error('Cursor move to observed hover (ms)', dwell);
  await expect(settings).toBeVisible();
  await expect(checklist).toContainText('受限制');
  await expect(checklist.getByRole('button', { name: '查看，打开麦克风设置' })).toHaveText('查看');
  await expect(input).toHaveCount(0);
  await move(-330, 150);
  await mode('idle');
  await wake('activate');
  await expect(settings).toBeVisible();
  await expect(input).toHaveCount(0);
  await shot('dock-locked');
  await page.keyboard.press('Escape');
  await mode('idle');
  await privacy.evaluate(s => { s.granted = true; });
  await page.reload();
  await mode('idle');
  await expect(island).toHaveAttribute('data-locked', 'false');
  await expect(page.locator('#models, input, textarea')).toHaveCount(0);
  await expect.poll(width).toBe(layout.width);
  assert.equal(await island.evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(0, 0, 0)');
  await move(Math.ceil(layout.width / 2) + 2, 14);
  await page.waitForTimeout(140);
  await mode('idle');
  await expectGeist(page);
  await shot('idle');
  for (const theme of ['dark', 'light']) {
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'no-preference' });
    await page.mouse.move(1, 1);
    await move(0, 14);
    await mode('hover');
    await expect.poll(width).toBe(620);
    assert.equal((await state()).focused, host.focused);
    assert.equal((await state()).passthrough, false);
    await move(268, layout.height + 16);
    await page.waitForTimeout(180);
    await mode('hover');
    await expect(checklist).toHaveCount(0);
    await expect(page.locator('section button')).toHaveCount(1);
    await expect(page.getByRole('button', { name: '设置模型' })).toBeVisible();
    await expect(page.locator('section')).not.toContainText('草稿');
    await expect(input).toHaveCount(0);
    await expect(island).toHaveCSS('background-color', 'rgb(18, 19, 21)');
    await expect(page.locator('#setup-model')).toHaveCSS('background-color', 'rgb(250, 250, 250)');
    await shot('hover-' + theme);
    await move(-330, 120);
    await mode('idle');
    await expect.poll(width).toBe(layout.width);
    assert.equal((await state()).passthrough, true);
  }
  await app.evaluate(({ ipcMain }) => {
    ipcMain.removeHandler('island:model-status');
    ipcMain.handle('island:model-status', () => 'unavailable');
  });
  await move(0, 14);
  await mode('hover');
  await expect(page.locator('#setup-model')).toHaveText('重新选择模型');
  await expect(page.locator('#models, input, textarea')).toHaveCount(0);
  await move(-330, 150);
  await mode('idle');
  await app.evaluate(({ ipcMain }) => {
    ipcMain.removeHandler('island:model-status');
    ipcMain.handle('island:model-status', () => 'reconnect');
  });
  await move(0, 14);
  await mode('hover');
  await expect(page.locator('#setup-model')).toHaveText('重新连接模型');
  await expect(page.locator('#models, input, textarea')).toHaveCount(0);
  await shot('island-reconnect');
  await move(-330, 150);
  await mode('idle');
  // The remaining shell checks exercise a configured island, including reload and permission changes.
  await app.evaluate(({ ipcMain }) => {
    ipcMain.removeHandler('island:model-status');
    ipcMain.handle('island:model-status', () => 'ready');
  });
  for (let i = 0; i < 5; i++) {
    await move(0, 14);
    await mode('hover');
    await move(-330, 150);
    await mode('idle');
    await page.waitForTimeout(45);
  }
  await move(0, 14);
  await mode('hover');
  await expect(input).toBeVisible();
  await expect(page.locator('.empty-chat')).toHaveText('');
  await expect(page.locator('.empty-chat svg')).toBeVisible();
  const wave = island.locator('.empty-chat svg');
  await expect(wave).toHaveAttribute('aria-hidden', 'true');
  await expect(wave.locator('path.moon')).toBeVisible();
  await expect(wave.locator('pattern circle')).toHaveCount(1);
  await expect(wave).toHaveCSS('width', '400px');
  await expect(island.locator('header')).toHaveText(/^Wick\s*发送文字或松开左 Option 时截取指针所在屏幕，当前模型可按需查看\s*设置$/);
  await expect(island.locator('header .window-notice')).toBeVisible();
  await expect(island.locator('header > svg')).toHaveCount(0);
  await expect.poll(width).toBe(640);
  await page.waitForFunction(() => !document.getAnimations().length);
  const middle = await page.locator('.empty-chat').boundingBox();
  const field = await input.boundingBox();
  assert.ok(middle.height >= 184 && middle.y + middle.height <= field.y + 1);
  await move(0, Math.round(field.y + field.height / 2));
  await page.waitForTimeout(180);
  await mode('hover');
  assert.equal((await state()).passthrough, false);
  const art = await page.locator('.empty-chat svg').evaluate(svg => {
    const { y, height } = svg.getBBox();
    return { top: y, bottom: y + height, limit: svg.viewBox.baseVal.height };
  });
  assert.ok(art.top > 0 && art.bottom < art.limit, 'empty state fits without clipping');
  await shot('empty-chat');
  await island.click({ position: { x: 200, y: layout.height + 12 } });
  await mode('pinned');
  await expect(input).toBeFocused();
  await input.dispatchEvent('keydown', { key: 'Escape', isComposing: true });
  await mode('pinned');
  await expect(input).toBeFocused();
  await page.keyboard.type('wick-v2');
  await move(-330, 150);
  await page.waitForTimeout(180);
  await mode('pinned');
  await move(0, 14);
  await expect.poll(async () => (await state()).passthrough).toBe(false);
  await page.keyboard.press('Escape');
  await mode('suppressed');
  await expect(island.locator('section')).toHaveAttribute('inert', '');
  await expect(island.locator('#trigger')).toBeEmpty();
  await expect.poll(async () => (await state()).focused).toBe(false);
  await expect.poll(width).toBe(layout.width);
  await move(-330, 150);
  await mode('idle');
  if (packaged) {
    await probe.evaluate(p => { p.status = 1; });
    assert.equal(await app.evaluate(({ systemPreferences }) => systemPreferences.getMediaAccessStatus('screen')), 'granted');
    await move(0, 14);
    await mode('hover');
    await expect(checklist).toBeVisible();
    await expect(input).toHaveCount(0);
    await expect(checklist.getByText('已开启')).toHaveCount(2);
    await expect(checklist.getByRole('button', { name: '开启，打开屏幕录制设置' })).toBeVisible();
    assert.deepEqual(await page.evaluate(() => window.home.run({ type: 'surface', mode: 'pinned' })),
      { kind: 'error', error: 'permission' });
    await shot('revoked-screen');
    await probe.evaluate(p => { p.status = undefined; });
    await expect(input).toHaveValue('wick-v2');
    await input.click();
    await mode('pinned');
    await probe.evaluate(p => { p.status = null; });
    await expect(checklist).toBeVisible();
    await expect(checklist.getByText('无法读取')).toHaveCount(1);
    await expect(input).toHaveCount(0);
    await probe.evaluate(p => { p.status = undefined; });
    await expect(input).toHaveValue('wick-v2');
    await page.keyboard.press('Escape');
    await move(-330, 150);
    await mode('idle');
  }
  for (const event of ['activate', 'second-instance']) {
    await wake(event);
    await wake(event);
    await expect(input).toHaveValue('wick-v2');
    await shot('wake-' + event);
    await page.keyboard.press('Escape');
    await mode('idle');
    await expect.poll(() => app.evaluate(({ app, BrowserWindow }) =>
      !app.isHidden() && app.dock.isVisible() && BrowserWindow.getAllWindows()[0].isVisible())).toBe(true);
  }
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await move(0, 14);
  await mode('hover');
  await expect(input).toHaveValue('wick-v2');
  assert.equal(await island.evaluate(el => el.getAnimations({ subtree: true }).length), 0);
  await expect(wave).toBeVisible();
  assert.ok(await wave.evaluate(async svg => {
    const frame = svg.innerHTML;
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    return frame === svg.innerHTML;
  }), 'reduced motion keeps the moon and waves still');
  await move(-330, 150);
  await mode('idle');
  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0].webContents.send('island:layout', { notch: false, width: 88, height: 28 });
  });
  await expect(island).toHaveAttribute('data-form', 'pill');
  await expect.poll(width).toBe(88);
  await shot('pill-idle');
  await move(0, 15);
  await mode('hover');
  await move(0, 88);
  await page.waitForTimeout(180);
  await mode('hover');
  assert.equal((await state()).passthrough, false);
  await shot('ready');
  await move(-330, 150);
  await mode('idle');
  await privacy.evaluate(s => { s.granted = false; });
  await move(0, 14);
  await mode('hover');
  await expect(settings).toBeVisible();
  await expect(input).toHaveCount(0);
  await expect(checklist.getByRole('button', { name: '打开屏幕录制设置' })).toBeVisible();
  await shot('pill');
  assert.deepEqual(await privacy.evaluate(s => s.visits), []);
  await settings.focus();
  await page.keyboard.press('Enter');
  await expect(settings).toBeDisabled();
  await expect(checklist.getByRole('button', { name: '等待中…，打开辅助功能设置' })).toHaveText('等待中…');
  await page.keyboard.press('Enter');
  await shot('waiting');
  await privacy.evaluate(s => s.reject(new Error('Settings unavailable')));
  await expect(checklist.getByRole('alert')).toContainText('无法打开');
  await expect(settings).toBeFocused();
  await expect(checklist.getByRole('button', { name: '重试，打开辅助功能设置' })).toHaveText('重试');
  await shot('retry');
  const nextPanel = app.waitForEvent('window', { timeout: 4000 });
  await page.keyboard.press('Enter');
  const guide = await nextPanel;
  assert.ok(guide, 'Expected a separate app drag panel');
  await guide.waitForLoadState();
  const accessibility = 'x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility';
  assert.deepEqual(await privacy.evaluate(s => s.visits), [accessibility, accessibility]);
  await guide.emulateMedia({ colorScheme: 'light' });
  await expect(guide.locator('header')).toContainText('辅助功能');
  await expect(guide.getByRole('button', { name: '在访达中显示', exact: true })).toHaveCount(0);
  await expect(guide.locator('canvas')).toBeVisible();
  await expect(guide.locator('strong')).toHaveText(name);
  await expectGeist(guide);
  assert.equal(await guide.evaluate(() => typeof window.island), 'undefined');
  assert.equal(await guide.evaluate(() => typeof window.settings), 'undefined');
  const drag = await app.evaluateHandle(({ BrowserWindow, shell }) => {
    const panel = BrowserWindow.getAllWindows().find(w => w.webContents.getURL().endsWith('/drag.html'));
    const calls = { files: [], reveals: [] };
    panel.webContents.startDrag = ({ file, icon }) => {
      calls.files.push({ file, icon: !icon.isEmpty() });
      calls.preview = { ...icon.getSize(), scales: icon.getScaleFactors(), png: icon.toPNG().toString('base64') };
    };
    shell.showItemInFolder = file => calls.reveals.push(file);
    return calls;
  });
  const panelShot = async (window, name) => {
    await window.waitForFunction(() => document.getAnimations().length === 0);
    const path = join(out, name + '.png');
    await window.screenshot({ path, omitBackground: true, scale: 'css' });
    shots.push(path);
  };
  await panelShot(guide, 'drag');
  assert.ok(await guide.locator('canvas').evaluate(el => el.width >= 152));
  assert.ok(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().every(w => w.isVisible())));
  await expect(island).toHaveAttribute('data-mode', /^(idle|suppressed)$/);
  const source = guide.locator('[draggable=true]');
  await expect(source.getByText('单击或回车在访达中显示')).toBeVisible();
  const box = await source.boundingBox();
  assert.ok(box.width >= 400 && box.height >= 44);
  await source.hover();
  await panelShot(guide, 'lift');
  await guide.mouse.down();
  await panelShot(guide, 'press');
  await guide.mouse.move(45, 30, { steps: 8 });
  await guide.mouse.up();
  const file = resolve(await app.evaluate(({ app }) => app.getPath('exe')), '../../..');
  if (packaged) assert.equal(file, bundle);
  else assert.ok(file.endsWith('/Electron.app'));
  await expect.poll(() => drag.evaluate(s => s.files)).toEqual([{ file, icon: true }]);
  const { width: previewWidth, height: previewHeight, scales, png } = await drag.evaluate(s => s.preview);
  const previewPath = join(out, 'drag-preview.png');
  await writeFile(previewPath, Buffer.from(png, 'base64'));
  shots.push(previewPath);
  assert.ok(previewWidth >= 80 && previewWidth <= 176 && previewHeight === 36);
  assert.deepEqual(scales, [1]);
  assert.deepEqual(await drag.evaluate(s => s.reveals), []);
  await source.dispatchEvent('dragstart');
  await expect.poll(() => drag.evaluate(s => s.files.length)).toBe(2);
  await source.dispatchEvent('click', { detail: 1 });
  assert.deepEqual(await drag.evaluate(s => s.reveals), []);
  await source.click();
  await expect.poll(() => drag.evaluate(s => s.reveals)).toEqual([file]);
  await source.focus();
  await guide.keyboard.press('Enter');
  await expect.poll(() => drag.evaluate(s => s.reveals)).toEqual([file, file]);
  await expect(input).toHaveCount(0);
  const closeGuide = guide.getByRole('button', { name: '关闭引导' });
  await closeGuide.hover();
  await expect(guide.getByRole('tooltip')).toHaveText('关闭引导 (Esc)');
  await closeGuide.click();
  await expect(settings).toBeEnabled();
  await expect(input).toHaveCount(0);
  const screenPanel = app.waitForEvent('window', { timeout: 4000 });
  await page.getByRole('button', { name: '打开屏幕录制设置' }).click();
  const screenGuide = await screenPanel;
  await screenGuide.emulateMedia({ reducedMotion: 'reduce', colorScheme: 'dark' });
  await expect(screenGuide.locator('header')).toContainText('录屏与系统录音');
  await expect(screenGuide.locator('header')).toContainText('仅录音');
  assert.equal(await screenGuide.evaluate(() => document.getAnimations().length), 0);
  await panelShot(screenGuide, 'drag-screen-dark');
  await screenGuide.emulateMedia({ reducedMotion: 'reduce', colorScheme: 'light' });
  await panelShot(screenGuide, 'drag-screen');
  await screenGuide.keyboard.down('Escape');
  await expect.poll(() => screenGuide.isClosed()).toBe(true);
  await mode('pinned');
  await expect(settings).toBeEnabled();
  const reopening = app.waitForEvent('window', { timeout: 4000 });
  await settings.click();
  const reopened = await reopening;
  await expect(reopened.locator('canvas')).toBeVisible();
  await privacy.evaluate(s => { s.accessibility = true; });
  await expect.poll(() => reopened.isClosed()).toBe(true);
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(checklist.getByRole('button', { name: '打开屏幕录制设置' })).toBeVisible();
  await expect(checklist.getByText('已开启')).toHaveCount(1);
  await expect(input).toHaveCount(0);
  await shot('partial');
  // 隔离烟测不会打开系统设置。用同一窗口先占满工作区，再腾出横条的位置。
  const geometry = process.env.WICK_V2_REAL_SETTINGS_BOUNDS === '1' ? null : await app.evaluateHandle(({ screen }) => {
    const cp = process.getBuiltinModule('node:child_process');
    const { PassThrough } = process.getBuiltinModule('node:stream');
    const { EventEmitter } = process.getBuiltinModule('node:events');
    const { syncBuiltinESMExports } = process.getBuiltinModule('node:module');
    const original = cp.spawn;
    let stream;
    function move(full) {
      const { x, y, width, height } = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
      stream.write([x, y, width, full ? height : height - 160].join(' ') + '\n');
    }
    cp.spawn = (path, args, ...rest) => {
      if (!path.endsWith('/settings-bounds') || args.length) return original(path, args, ...rest);
      const watcher = new EventEmitter();
      stream = watcher.stdout = new PassThrough();
      watcher.kill = () => stream.end();
      move(false);
      return watcher;
    };
    syncBuiltinESMExports();
    return { move, restore() { cp.spawn = original; syncBuiltinESMExports(); } };
  });
  const micSettings = page.getByRole('button', { name: '打开麦克风设置' });
  async function openMic() {
    const opening = app.waitForEvent('window', { timeout: 4000 });
    await micSettings.click();
    const panel = await opening;
    await expect(panel.getByRole('main', { name: '麦克风授权引导' })).toBeVisible();
    await expect(panel.locator('strong')).toHaveText(name);
    await expect(panel.locator('canvas')).toBeVisible();
    await expect(panel.locator('[draggable=true]')).toHaveCount(0);
    await expect(panel.getByRole('button')).toHaveCount(1);
    await expect(panel.locator('main')).not.toContainText('拖到');
    assert.ok(await panel.evaluate(() => window.innerWidth === 350 &&
      [...document.querySelectorAll('main, header, strong, .mic-row, .mic-row span')].every(el =>
        el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight)));
    return panel;
  }
  const restricted = await openMic();
  await expect(restricted.locator('main')).toContainText('受限制');
  await expect(restricted.locator('main')).not.toContainText('打开右侧开关');
  await panelShot(restricted, 'mic-restricted');
  await restricted.getByRole('button', { name: '关闭引导' }).click();
  await expect.poll(() => restricted.isClosed()).toBe(true);
  await privacy.evaluate(s => { s.mic = 'denied'; });
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(checklist.getByText('受限制')).toHaveCount(0);
  const mic = await openMic();
  await expect(mic.locator('main')).toContainText('打开右侧开关');
  const micWindow = await app.browserWindow(mic);
  const visible = () => micWindow.evaluate(win => win.isVisible());
  await expect.poll(visible).toBe(true);
  if (geometry) {
    await geometry.evaluate(g => g.move(true));
    await expect.poll(visible).toBe(false);
    await mode('suppressed');
    await move(-330, 150);
    await mode('idle');
    await move(0, 14);
    await mode('hover');
    await move(-330, 150);
    await mode('idle');
    await geometry.evaluate(g => g.move(false));
    await expect.poll(visible).toBe(true);
    await geometry.evaluate(g => g.restore());
  }
  for (const colorScheme of ['light', 'dark']) {
    await mic.emulateMedia({ colorScheme });
    await panelShot(mic, 'mic-' + colorScheme);
  }
  await privacy.evaluate(s => { s.mic = 'granted'; });
  await expect.poll(() => mic.isClosed()).toBe(true);
  await expect(checklist.getByText('已开启')).toHaveCount(2);
  await expect(input).toHaveCount(0);
  assert.deepEqual(await privacy.evaluate(s => s.requests), ['microphone']);
  await privacy.evaluate(s => { s.granted = true; s.accessibility = false; });
  await expect(input).toHaveValue('wick-v2');
  await expect(checklist).toHaveCount(0);
  await page.keyboard.press('Escape');
  await move(-330, 150);
  await mode('idle');
  await move(0, 14);
  await mode('hover');
  await move(0, 88);
  await expect.poll(async () => (await state()).passthrough).toBe(false);
  await page.reload();
  await mode('idle');
  await expect.poll(async () => (await state()).passthrough).toBe(true);
  await move(0, 14);
  await mode('hover');
  await expect.poll(async () => (await state()).passthrough).toBe(false);
  await expect(input).toHaveValue('');
  assert.deepEqual(await privacy.evaluate(s => s.visits), [accessibility, accessibility, accessibility.replace('Accessibility', 'ScreenCapture'), accessibility,
    accessibility.replace('Accessibility', 'Microphone'), accessibility.replace('Accessibility', 'Microphone')]);
  await page.keyboard.press('Escape');
  await move(-330, 160);
  await mode('idle');
  assert.deepEqual([consoleErrors, pageErrors], [[], []]);
  baseline = { layout, host, previewWidth, previewHeight, scales, menuIcon, screenStatus };
} finally {
  await app.close();
  if (profile && dirname(profile) === resolve(tmpdir()) && basename(profile).startsWith('wick-v2-smoke-')) {
    await rm(profile, { recursive: true, force: true });
  }
}

shots.push(...await verifyReading(out, packaged));
const result = await verifyLifecycles(out, packaged);
console.log(JSON.stringify({
  ...baseline, ...result, shots: [...shots, ...result.shots.map(file => join(out, file))],
  consoleErrors: [...consoleErrors, ...result.consoleErrors], pageErrors: [...pageErrors, ...result.pageErrors],
}, null, 2));
