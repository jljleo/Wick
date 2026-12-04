import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright';
import { COMPANION_WINDOW_SIZES, WINDOW_STATE_FILE, type CompanionEvent, type CompanionWindowState, type Rect } from '../src/electron/window-topology.ts';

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
    assert.equal(events.every(event => event.kind === 'state' || event.kind === 'sync'), true);
    const stateEvents = events.filter(event => event.kind === 'state');
    assert.deepEqual(stateEvents.map(event => event.state.mode), ['command', 'bubble', 'buddy']);
    const syncEvents = events.filter(event => event.kind === 'sync');
    assert.equal(syncEvents.every(event => ['workspace', 'agent', 'browser', 'preferences'].includes(event.scope)), true);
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
