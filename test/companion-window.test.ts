import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright';
import { build } from 'esbuild';
import { COMPANION_WINDOW_SIZES, WINDOW_STATE_FILE, DualWindowController, type CompanionEvent, type CompanionPanelPort, type CompanionWindowState, type Rect } from '../src/electron/window-topology.ts';

const electronPath = createRequire(import.meta.url)('electron') as string;
const rootDir = fileURLToPath(new URL('../', import.meta.url));

test('真实 Electron 启动双窗口、状态切换及私有状态持久化', { timeout: 60000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'walla-electron-companion-'));
  const profile = join(dir, 'profile');
  const data = join(profile, 'data');
  const appDirectory = join(dir, 'app');
  await mkdir(join(appDirectory, 'dist'), { recursive: true });
  await mkdir(data, { recursive: true });
  await writeFile(join(data, WINDOW_STATE_FILE), JSON.stringify({ version: 2, hotkey: 'Alt+Space', visible: true, theme: 'light', reduceMotion: false }));
  await writeFile(join(appDirectory, 'package.json'), JSON.stringify({ name: 'walla-companion-test', version: '1.0.0', type: 'module', main: 'dist/electron/main.mjs' }));
  await symlink(join(rootDir, 'node_modules'), join(appDirectory, 'node_modules'), 'dir');
  await cp(join(rootDir, 'dist'), join(appDirectory, 'dist'), { recursive: true });
  const env = Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => entry[0] !== 'ELECTRON_RUN_AS_NODE' && typeof entry[1] === 'string'));
  env.GOALLEAD_USER_DATA_DIR = profile;
  env.GOALLEAD_BRIDGE_PORT = '0';
  delete env.ELECTRON_RENDERER_URL;
  let app: Awaited<ReturnType<typeof electron.launch>> | undefined;
  try {
    app = await electron.launch({ executablePath: electronPath, args: [appDirectory], env });
    await app.firstWindow({ timeout: 30000 });
    const deadline = Date.now() + 30000;
    while (app.windows().length < 2 && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 50));
    const pages = app.windows();
    assert.equal(pages.length, 2);
    await Promise.all(pages.map(page => page.waitForLoadState('domcontentloaded')));
    assert.deepEqual(pages.map(page => page.url()).sort(), ['goallead://app/index.html?window=companion', 'goallead://app/index.html?window=main']);
    for (const page of pages) assert.equal(await page.evaluate(() => window.goallead.initialTheme), 'light');
    const page = pages.find(item => item.url().endsWith('?window=companion')); assert.ok(page);
    const main = pages.find(item => item.url().endsWith('?window=main')); assert.ok(main);
    await main.waitForFunction(() => document.readyState === 'complete');
    assert.equal(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(win => win.webContents.getURL().endsWith('?window=main'))!.isVisible()), true);
    await page.waitForFunction(() => Boolean(window.goallead?.getCompanionState));
    assert.equal((await main.evaluate(() => window.goallead.getCompanionState())).mode, 'buddy');
    const initialMeta = await app.evaluate(({ BrowserWindow, screen }) => {
      const win = BrowserWindow.getAllWindows().find(item => item.webContents.getURL().endsWith('?window=companion'))!;
      return { maximized: win.isMaximized(), alwaysOnTop: win.isAlwaysOnTop(), bounds: win.getBounds(), workArea: screen.getDisplayMatching(win.getBounds()).workArea };
    });
    assert.equal(initialMeta.maximized, false);
    assert.equal(initialMeta.alwaysOnTop, true);
    assert.deepEqual({ width: initialMeta.bounds.width, height: initialMeta.bounds.height }, COMPANION_WINDOW_SIZES.buddy);
    assert.ok(initialMeta.bounds.x >= initialMeta.workArea.x);
    assert.ok(initialMeta.bounds.y >= initialMeta.workArea.y);
    const initial = await page.evaluate(() => window.goallead.getCompanionState());
    assert.equal(initial.mode, 'buddy');
    assert.equal(typeof initial.hotkeyConflict, 'boolean');
    await page.evaluate(() => {
      const recorded: CompanionEvent[] = [];
      (window as unknown as { __events: CompanionEvent[] }).__events = recorded;
      window.goallead.onCompanionEvent(event => recorded.push(event));
    });
    for (const mode of ['command', 'bubble', 'buddy'] as const) {
      const next: CompanionWindowState = await page.evaluate(m => window.goallead.setCompanionMode({ mode: m }), mode);
      assert.equal(next.mode, mode);
      const actual: { maximized: boolean; bounds: Rect; area: Rect } = await app.evaluate(({ BrowserWindow, screen }) => {
        const win = BrowserWindow.getAllWindows().find(item => item.webContents.getURL().endsWith('?window=companion'))!;
        const bounds = win.getBounds();
        return { maximized: win.isMaximized(), bounds, area: screen.getDisplayMatching(bounds).workArea };
      });
      assert.equal(actual.maximized, false);
      assert.deepEqual(actual.bounds, next.bounds);
      assert.ok(actual.bounds.x >= actual.area.x && actual.bounds.y >= actual.area.y);
      assert.ok(actual.bounds.x + actual.bounds.width <= actual.area.x + actual.area.width);
      assert.ok(actual.bounds.y + actual.bounds.height <= actual.area.y + actual.area.height);
    }
    const events = await page.evaluate(() => (window as unknown as { __events: CompanionEvent[] }).__events);
    assert.deepEqual(events.map(event => event.kind), ['state', 'state', 'state']);
    await page.evaluate(() => window.goallead.setCompanionMode({ mode: 'command', focus: true }));
    await page.locator('button:has-text("去连接")').focus();
    await page.keyboard.press('Escape');
    await page.waitForFunction(async () => (await window.goallead.getCompanionState()).mode === 'buddy');
    await page.evaluate(() => window.goallead.setCompanionMode({ mode: 'command', focus: true }));
    await page.locator('button[aria-label="收起投喂口"]').focus();
    await page.keyboard.press('Escape');
    await page.waitForFunction(async () => (await window.goallead.getCompanionState()).mode === 'buddy');
    await page.evaluate(() => window.goallead.setCompanionMode({ mode: 'bubble', focus: true }));
    await page.locator('.glance-bubble button').first().focus();
    await page.keyboard.press('Escape');
    await page.waitForFunction(async () => (await window.goallead.getCompanionState()).mode === 'buddy');
    await page.evaluate(() => window.goallead.setCompanionMode({ mode: 'command', focus: true }));
    const commandInput = page.locator('[data-testid="companion-command-input"]');
    await commandInput.fill('保留草稿');
    await page.locator('button:has-text("去连接")').focus();
    await page.keyboard.press('Escape');
    assert.equal((await page.evaluate(() => window.goallead.getCompanionState())).mode, 'command');
    assert.equal(await commandInput.inputValue(), '保留草稿');
    await commandInput.fill('');
    const composingPrevented = await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows().find(item => item.webContents.getURL().endsWith('?window=companion'))!;
      let prevented = false;
      win.webContents.emit('before-input-event', { preventDefault: () => { prevented = true; } } as Electron.Event,
        { type: 'keyDown', key: 'Escape', isComposing: true } as Electron.Input);
      return prevented;
    });
    assert.equal(composingPrevented, false);
    assert.equal((await page.evaluate(() => window.goallead.getCompanionState())).mode, 'command');
    const hotkey = await page.evaluate(() => window.goallead.setCompanionHotkey({ hotkey: 'disabled' }));
    assert.equal(hotkey.hotkey, 'disabled');
    assert.equal(hotkey.hotkeyConflict, false);
    const persistedPath = join(data, WINDOW_STATE_FILE);
    if (process.platform !== 'win32') assert.equal((await stat(persistedPath)).mode & 0o777, 0o600);
    assert.equal(JSON.parse(await readFile(persistedPath, 'utf8')).hotkey, 'disabled');
  } finally {
    await app?.close();
    await rm(dir, { recursive: true, force: true });
  }
});


test('任务后台状态变化仅在主窗隐藏且伴侣空闲时请求非激活弹卡', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'walla-delivery-decision-'));
  try {
    const bundle = join(dir, 'main.mjs');
    await build({ entryPoints: [join(rootDir, 'src/electron/main.ts')], outfile: bundle, bundle: true, platform: 'node', format: 'esm',
      external: ['pino', 'playwright-core'], plugins: [{ name: 'electron-boundary', setup(plugin) {
        plugin.onResolve({ filter: /^electron$/ }, () => ({ path: 'electron', namespace: 'test-electron' }));
        plugin.onLoad({ filter: /.*/, namespace: 'test-electron' }, () => ({ contents: `
          export const app = { setName(){}, on(){}, requestSingleInstanceLock(){return true}, whenReady(){return new Promise(()=>{})} };
          export const protocol = { registerSchemesAsPrivileged(){} };
          export const BrowserWindow={}, dialog={}, globalShortcut={}, ipcMain={}, Menu={}, nativeImage={}, screen={}, shell={}, Tray={}, utilityProcess={};` }));
      } }] });
    await symlink(join(rootDir, 'node_modules'), join(dir, 'node_modules'), 'dir');
    const { shouldShowDelivery } = await import(bundle) as typeof import('../src/electron/main.ts');
    const running = { id: 'work', archivedAt: null, status: 'running' as const, pending: [], browserOutcomeUncertain: false, latestRun: null, browserOutcomeReviewedRunId: null };
    const failed = { ...running, status: 'failed' as const };
    assert.equal(shouldShowDelivery([running], [failed], null, true, true, 'buddy'), false);
    assert.equal(shouldShowDelivery([running], [failed], null, false, true, 'buddy'), true);
    for (const mode of ['command', 'preview']) assert.equal(shouldShowDelivery([running], [failed], null, false, true, mode), false);
    assert.equal(shouldShowDelivery([running], [failed], 'work', false, true, 'buddy'), false);
    assert.equal(shouldShowDelivery([running], [failed], null, false, false, 'buddy'), false);
    assert.equal(shouldShowDelivery([running], [{ ...running, status: 'waiting' }], null, false, true, 'buddy'), true);
    const pending = { ...running, pending: [{ sessionId: 'session', agentName: 'WALLA', plan: null, request: { kind: 'input' as const, requestId: 'request', prompt: '需要确认', options: [] } }] };
    assert.equal(shouldShowDelivery([running], [pending], null, false, true, 'buddy'), true);
    assert.equal(shouldShowDelivery([], [pending], null, false, true, 'buddy'), true);
    assert.equal(shouldShowDelivery([pending], [pending], null, false, true, 'buddy'), false);
    const review = { ...running, browserOutcomeUncertain: true, latestRun: { id: 'run', agentId: 'session', senderAgentId: null, requestId: 'request', status: 'failed' as const, text: '任务', result: null, error: '中断', failure: null, startedAt: '2026-01-01', finishedAt: '2026-01-01' } };
    assert.equal(shouldShowDelivery([running], [review], null, false, true, 'buddy'), true);
    assert.equal(shouldShowDelivery([review], [review], null, false, true, 'buddy'), false);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('双窗口伴侣模式保持边距、尺寸和无焦点切换', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'walla-bounds-'));
  const area = { x: 0, y: 25, width: 1440, height: 875 };
  const events: CompanionEvent[] = [];
  let bounds: Rect = { x: 0, y: 0, width: 1, height: 1 };
  let focusCount = 0;
  const panel: CompanionPanelPort = {
    getBounds: () => bounds, setBounds: value => { bounds = value; }, showInactive() {}, show() {},
    focus() { focusCount++; }, hide() {}, isVisible: () => true, isDestroyed: () => false,
    sendEvent: event => events.push(event),
  };
  const controller = new DualWindowController({ directory: dir,
    screen: { getPrimaryWorkArea: () => area, getWorkAreaForBounds: () => area, getWorkAreaAtCursor: () => area },
    shortcuts: { register: () => true, unregister() {} },
  });
  try {
    const initial = controller.getInitialCompanionBounds();
    assert.deepEqual(initial, { x: 1292, y: 752, width: 124, height: 124 });
    assert.equal(initial.y + initial.height, area.y + area.height - 24);
    controller.attachCompanion(panel);
    assert.deepEqual(controller.setMode('command').bounds, { x: 440, y: 365, width: 560, height: 196 });
    assert.deepEqual(controller.setMode('bubble').bounds, { x: 1048, y: 528, width: 368, height: 224 });
    assert.deepEqual(controller.setMode('buddy').bounds, initial);
    assert.equal(focusCount, 0);
    assert.deepEqual(events.map(event => event.kind), ['state', 'state', 'state']);
  } finally { await controller.dispose(); await rm(dir, { recursive: true, force: true }); }
});

test('跨屏拖动、热键与屏幕拔除保持位置和焦点纪律', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'walla-multiscreen-'));
  const primary = { x: 0, y: 0, width: 1440, height: 900 };
  const secondary = { x: -1280, y: 0, width: 1280, height: 720 };
  let secondaryAvailable = true;
  let focusCount = 0;
  let showCount = 0;
  let bounds: Rect = { x: 0, y: 0, width: 1, height: 1 };
  const events: CompanionEvent[] = [];
  const panel: CompanionPanelPort = {
    getBounds: () => bounds, setBounds: value => { bounds = value; }, showInactive() {},
    show() { showCount++; }, focus() { focusCount++; }, hide() {}, isVisible: () => true,
    isDestroyed: () => false, sendEvent: event => events.push(event),
  };
  const controller = new DualWindowController({ directory: dir,
    screen: { getPrimaryWorkArea: () => primary,
      getWorkAreaForBounds: value => secondaryAvailable && value.x < 0 ? secondary : primary,
      getWorkAreaAtCursor: () => secondary },
    shortcuts: { register: () => true, unregister() {} },
  });
  try {
    controller.attachCompanion(panel);
    controller.handleCompanionMoved({ x: -1275, y: 5, width: 124, height: 124 });
    controller.toggleFromHotkey();
    assert.equal(controller.getState().mode, 'command');
    assert.equal(focusCount, 1);
    assert.equal(showCount, 1);
    assert.deepEqual(events.slice(-2).map(event => event.kind), ['state', 'summon']);
    assert.deepEqual(controller.getState().bounds, { x: -920, y: 262, width: 560, height: 196 });
    controller.toggleFromHotkey();
    assert.deepEqual(controller.getState().bounds, { x: -1275, y: 5, width: 124, height: 124 });
    assert.equal(focusCount, 1);
    secondaryAvailable = false;
    const clamped = controller.reclampToDisplay().bounds;
    assert.ok(clamped.x >= primary.x && clamped.y >= primary.y);
    assert.ok(clamped.x + clamped.width <= primary.x + primary.width);
    assert.equal(focusCount, 1);
  } finally { await controller.dispose(); await rm(dir, { recursive: true, force: true }); }
});

test('旧位置恢复、损坏回退与快捷键故障不破坏安全状态', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'walla-persist-'));
  const area = { x: 0, y: 25, width: 1440, height: 875 };
  const controller = new DualWindowController({ directory: dir,
    screen: { getPrimaryWorkArea: () => area, getWorkAreaForBounds: () => area, getWorkAreaAtCursor: () => area },
    shortcuts: { register: () => { throw new Error('busy'); }, unregister() {} },
  });
  try {
    const path = join(dir, WINDOW_STATE_FILE);
    await writeFile(path, JSON.stringify({ version: 1, x: 900, y: 700, hotkey: 'CommandOrControl+Shift+K' }));
    await controller.load();
    assert.deepEqual(controller.getInitialCompanionBounds(), { x: 900, y: 700, width: 124, height: 124 });
    assert.equal(controller.getState().hotkey, 'CommandOrControl+Shift+K');
    assert.equal(controller.registerHotkey().hotkeyConflict, true);
    await assert.rejects(() => controller.setHotkey('F12' as never));
    assert.throws(() => controller.setMode('fullscreen' as never));
    assert.equal((await controller.setHotkey('disabled')).hotkeyConflict, false);
    assert.equal(JSON.parse(await readFile(path, 'utf8')).hotkey, 'disabled');
    if (process.platform !== 'win32') assert.equal((await stat(path)).mode & 0o777, 0o600);
    await writeFile(path, '{');
    await controller.load();
    assert.equal(controller.getState().hotkey, 'Alt+Space');
    assert.deepEqual(controller.getInitialCompanionBounds(), { x: 1292, y: 752, width: 124, height: 124 });
  } finally { await controller.dispose(); await rm(dir, { recursive: true, force: true }); }
});
