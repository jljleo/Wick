import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright';
import { WINDOW_STATE_FILE, type CompanionEvent, type CompanionWindowState, type Rect } from '../src/electron/window-topology.ts';

const electronPath = createRequire(import.meta.url)('electron') as string;
const rootDir = fileURLToPath(new URL('../', import.meta.url));

test('真实 Electron 启动双窗口、状态切换及私有状态持久化', { timeout: 60000 }, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'walla-electron-companion-'));
  const profile = join(dir, 'profile');
  const data = join(profile, 'data');
  const appDirectory = join(dir, 'app');
  const piDir = join(data, 'pi');
  await mkdir(join(appDirectory, 'dist'), { recursive: true });
  await mkdir(piDir, { recursive: true });
  await writeFile(join(piDir, 'auth.json'), JSON.stringify({ openai: { type: 'api_key', key: 'sk-fixture-only' } }));
  await writeFile(join(piDir, 'settings.json'), JSON.stringify({
    version: 3,
    agent: { provider: 'openai', model: 'gpt-5.4-mini', thinkingLevel: 'medium' },
    timeoutMinutes: 5,
    maxTurns: 16,
  }));
  await writeFile(join(data, WINDOW_STATE_FILE), JSON.stringify({ version: 2, hotkey: 'Alt+Space', visible: true, theme: 'light', reduceMotion: false }));
  await writeFile(join(appDirectory, 'package.json'), JSON.stringify({ name: 'walla-companion-test', version: '1.0.0', type: 'module', main: 'dist/electron/main.mjs' }));
  await symlink(join(rootDir, 'node_modules'), join(appDirectory, 'node_modules'), 'dir');
  await cp(join(rootDir, 'dist'), join(appDirectory, 'dist'), { recursive: true });
  const env = Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => entry[0] !== 'ELECTRON_RUN_AS_NODE' && typeof entry[1] === 'string'));
  env.WICK_USER_DATA_DIR = profile;
  env.WICK_BRIDGE_PORT = '0';
  delete env.ELECTRON_RENDERER_URL;
  let app: Awaited<ReturnType<typeof electron.launch>> | undefined;
  try {
    app = await electron.launch({ executablePath: electronPath, args: [appDirectory], env });
    const page = await app.firstWindow({ timeout: 30000 });
    await page.waitForLoadState('domcontentloaded');
    await new Promise(resolve => setTimeout(resolve, 400));
    assert.deepEqual(app.windows().map(item => item.url()), ['wick://app/index.html?window=companion'],
      '启动应用只应打开灵动岛，不得弹出工作台');
    assert.equal(await page.evaluate(() => window.wick.initialTheme), 'light');
    await page.waitForFunction(() => Boolean(window.wick?.getCompanionState));
    // 工作台仅由灵动岛按需打开。
    await page.evaluate(() => window.wick.openMainWindow({ view: 'workbench' }));
    const deadline = Date.now() + 30000;
    while (app.windows().length < 2 && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 50));
    const pages = app.windows();
    assert.equal(pages.length, 2);
    await Promise.all(pages.map(item => item.waitForLoadState('domcontentloaded')));
    assert.deepEqual(pages.map(item => item.url()).sort(), ['wick://app/index.html?window=companion', 'wick://app/index.html?window=main']);
    const main = pages.find(item => item.url().endsWith('?window=main')); assert.ok(main);
    assert.equal(await main.evaluate(() => window.wick.initialTheme), 'light');
    const waitForDrawerClosed = () => t.waitFor(async () => {
      const state = await page.evaluate(() => window.wick.getCompanionState());
      assert.equal(state.drawerOpen, false, '灵动岛抽屉未关闭');
    }, { timeout: 5000 });
    await main.waitForFunction(() => document.readyState === 'complete');
    assert.equal(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(win => win.webContents.getURL().endsWith('?window=main'))!.isVisible()), true);
    assert.equal((await main.evaluate(() => window.wick.getCompanionState())).surface, 'idle');
    const initialMeta = await app.evaluate(({ BrowserWindow, screen }) => {
      const win = BrowserWindow.getAllWindows().find(item => item.webContents.getURL().endsWith('?window=companion'))!;
      const mainWin = BrowserWindow.getAllWindows().find(item => item.webContents.getURL().endsWith('?window=main'))!;
      const display = screen.getDisplayMatching(win.getBounds());
      return {
        maximized: win.isMaximized(), alwaysOnTop: win.isAlwaysOnTop(), hiddenInMissionControl: win.isHiddenInMissionControl(),
        companionTitle: win.getTitle(), mainTitle: mainWin.getTitle(),
        bounds: win.getBounds(), displayBounds: display.bounds, workArea: display.workArea,
      };
    });
    assert.equal(initialMeta.maximized, false);
    assert.equal(initialMeta.alwaysOnTop, true);
    assert.equal(initialMeta.hiddenInMissionControl, true);
    assert.equal(initialMeta.companionTitle, '', '伴侣浮层窗标题必须保持为空，避免 macOS Dock 出现两个 Wick');
    assert.equal(initialMeta.mainTitle, 'Wick');
    if (process.platform === 'darwin') {
      const cgWindowId = await app.evaluate(({ BrowserWindow }) => {
        const win = BrowserWindow.getAllWindows().find(item => item.webContents.getURL().endsWith('?window=companion'))!;
        return Number(win.getMediaSourceId().split(':')[1]);
      });
      assert.ok(Number.isInteger(cgWindowId) && cgWindowId > 0);
      const layerSource = join(dir, 'window-layer.c');
      const layerBinary = join(dir, 'window-layer');
      await writeFile(layerSource, [
        '#include <CoreGraphics/CoreGraphics.h>',
        '#include <stdio.h>',
        '#include <stdlib.h>',
        'int main(int argc, char **argv) {',
        '  if (argc < 2) return 2;',
        '  CGWindowID target = (CGWindowID)strtoul(argv[1], NULL, 10);',
        '  CFArrayRef list = CGWindowListCopyWindowInfo(kCGWindowListOptionAll, kCGNullWindowID);',
        '  if (!list) return 3;',
        '  for (CFIndex i = 0; i < CFArrayGetCount(list); i++) {',
        '    CFDictionaryRef info = (CFDictionaryRef)CFArrayGetValueAtIndex(list, i);',
        '    int number = 0;',
        '    CFNumberRef numberRef = (CFNumberRef)CFDictionaryGetValue(info, kCGWindowNumber);',
        '    if (!numberRef || !CFNumberGetValue(numberRef, kCFNumberIntType, &number)) continue;',
        '    if ((CGWindowID)number != target) continue;',
        '    int layer = 0;',
        '    CFNumberRef layerRef = (CFNumberRef)CFDictionaryGetValue(info, kCGWindowLayer);',
        '    if (layerRef) CFNumberGetValue(layerRef, kCFNumberIntType, &layer);',
        '    printf("%d\\n", layer);',
        '    break;',
        '  }',
        '  CFRelease(list);',
        '  return 0;',
        '}',
      ].join('\n'));
      execFileSync('clang', ['-framework', 'CoreGraphics', '-framework', 'CoreFoundation', layerSource, '-o', layerBinary]);
      const layer = execFileSync(layerBinary, [String(cgWindowId)], { encoding: 'utf8' }).trim();
      assert.equal(Number(layer), 25, '伴侣窗必须位于 NSStatusWindowLevel（CGWindowLayer 25）');
    }
    const initial = await page.evaluate(() => window.wick.getCompanionState());
    const { form, notchWidth, notchHeight, safeAreaTop } = initial.displayGeometry;
    const expectedCanvas = {
      x: Math.round(initialMeta.displayBounds.x + (initialMeta.displayBounds.width - Math.min(initialMeta.displayBounds.width, 960)) / 2),
      y: form === 'notch' ? initialMeta.displayBounds.y : initialMeta.workArea.y,
      width: Math.min(initialMeta.displayBounds.width, 960),
      height: Math.min(initialMeta.workArea.height, 800),
    };
    assert.deepEqual(initialMeta.bounds, expectedCanvas);
    assert.equal(initial.surface, 'idle');
    assert.equal(initial.drawerOpen, false);
    assert.ok(['notch', 'pill'].includes(initial.displayGeometry.form));
    if (form === 'notch') {
      assert.ok(notchWidth > 0 && notchHeight > 0);
      const idle = await page.locator('.island-idle-pill').evaluate(el => {
        const mark = el.querySelector('svg')!.getBoundingClientRect();
        const label = el.querySelector('span')!.getBoundingClientRect();
        const shell = el.closest('.island-shell')!.getBoundingClientRect();
        return { top: shell.top, bottom: shell.bottom, markRight: mark.right, labelLeft: label.left };
      });
      assert.equal(idle.top, 0);
      assert.equal(idle.bottom, Math.max(notchHeight, safeAreaTop), '静息岛不能在刘海下另占一行');
      assert.ok(idle.markRight <= (expectedCanvas.width - notchWidth) / 2, '图标应在摄像头左侧');
      assert.ok(idle.labelLeft >= (expectedCanvas.width + notchWidth) / 2, '状态文字应在摄像头右侧');
    } else {
      assert.deepEqual({
        notchWidth: initial.displayGeometry.notchWidth,
        notchHeight: initial.displayGeometry.notchHeight,
        safeAreaTop: initial.displayGeometry.safeAreaTop,
      }, { notchWidth: 0, notchHeight: 0, safeAreaTop: 0 });
    }
    assert.deepEqual(initial.bounds, expectedCanvas);
    assert.equal(typeof initial.hotkeyConflict, 'boolean');
    await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows().find(item => item.webContents.getURL().endsWith('?window=companion'))!;
      const state = globalThis as typeof globalThis & {
        __wallaBoundsWrites: number;
        __wallaMouseEvents: Array<{ ignore: boolean; forward?: boolean }>;
      };
      state.__wallaBoundsWrites = 0;
      state.__wallaMouseEvents = [];
      const setBounds = win.setBounds.bind(win);
      win.setBounds = bounds => {
        state.__wallaBoundsWrites += 1;
        setBounds(bounds);
      };
      const setIgnoreMouseEvents = win.setIgnoreMouseEvents.bind(win);
      win.setIgnoreMouseEvents = (ignore, options) => {
        state.__wallaMouseEvents.push({ ignore, ...(options?.forward ? { forward: true } : {}) });
        setIgnoreMouseEvents(ignore, options);
      };
    });
    await page.evaluate(() => {
      const recorded: CompanionEvent[] = [];
      (window as unknown as { __events: CompanionEvent[] }).__events = recorded;
      window.wick.onCompanionEvent(event => recorded.push(event));
    });
    for (const surface of [
      { action: 'open_drawer', tab: 'chat', focus: true },
      { action: 'open_drawer', tab: 'tasks', focus: true },
      { action: 'collapse' },
    ] as const) {
      const next: CompanionWindowState = await page.evaluate(input => window.wick.setCompanionSurface(input), surface);
      const actual: { maximized: boolean; bounds: Rect; displayBounds: Rect; boundsWrites: number } = await app.evaluate(({ BrowserWindow, screen }) => {
        const win = BrowserWindow.getAllWindows().find(item => item.webContents.getURL().endsWith('?window=companion'))!;
        const bounds = win.getBounds();
        return {
          maximized: win.isMaximized(), bounds, displayBounds: screen.getDisplayMatching(bounds).bounds,
          boundsWrites: (globalThis as typeof globalThis & { __wallaBoundsWrites: number }).__wallaBoundsWrites,
        };
      });
      assert.equal(actual.maximized, false);
      assert.deepEqual(actual.bounds, next.bounds);
      assert.deepEqual(actual.bounds, expectedCanvas);
      assert.equal(actual.bounds.y, form === 'notch' ? actual.displayBounds.y : initialMeta.workArea.y);
      assert.ok(actual.bounds.y >= actual.displayBounds.y);
      assert.equal(actual.boundsWrites, 0, '活态切换不得改变 OS 窗口边界');
    }
    const drawerState = await page.evaluate(() => window.wick.getCompanionState());
    assert.equal(drawerState.surface, 'idle');
    assert.equal(drawerState.drawerOpen, false);
    assert.equal(drawerState.drawerTab, 'tasks');
    const events = await page.evaluate(() => (window as unknown as { __events: CompanionEvent[] }).__events);
    assert.equal(events.every(event => event.kind === 'state' || event.kind === 'sync'), true);
    const stateEvents = events.filter(event => event.kind === 'state');
    assert.deepEqual(stateEvents.map(event => event.state.surface).slice(-3), ['input', 'input', 'idle']);
    assert.deepEqual(stateEvents.map(event => event.state.drawerOpen).slice(-3), [true, true, false]);
    const syncEvents = events.filter(event => event.kind === 'sync');
    assert.equal(syncEvents.every(event => ['workspace', 'agent', 'browser', 'preferences'].includes(event.scope)), true);
    const focusedUrl = () => app!.evaluate(({ BrowserWindow }) => BrowserWindow.getFocusedWindow()?.webContents.getURL());
    const beforePassiveReveal = await focusedUrl();
    const drawer = await page.evaluate(() => window.wick.setCompanionSurface({ action: 'open_drawer', tab: 'chat' }));
    assert.equal(drawer.drawerOpen, true);
    assert.equal(drawer.surface, 'input');
    // Opening the drawer without the pointer over the card keeps transparent canvas areas click-through.
    const mouseEventsAfterOpen = await app.evaluate(() =>
      (globalThis as typeof globalThis & { __wallaMouseEvents: Array<{ ignore: boolean; forward?: boolean }> }).__wallaMouseEvents);
    assert.deepEqual(mouseEventsAfterOpen.at(-1), { ignore: true, forward: true });
    // Moving the pointer onto the visible island card turns click-through off so the card stays interactive.
    await page.waitForFunction(() => document.querySelector('[data-island-surface="input"]')?.getAnimations().length === 0);
    const cardBox = await page.locator('[data-testid="island-shell"]').boundingBox();
    assert.ok(cardBox && cardBox.width > 0 && cardBox.height > 0, 'drawer island shell should have visible bounds');
    if (form === 'notch') {
      assert.equal(cardBox.y, 0);
      const body = await page.locator('.island-drawer').boundingBox();
      assert.ok(body && body.y >= Math.max(notchHeight, safeAreaTop), '抽屉内容须避开摄像头');
    }
    const expectMousePolicy = (expected: { ignore: boolean; forward?: boolean }) => t.waitFor(async () => {
      const event = await app!.evaluate(() =>
        (globalThis as typeof globalThis & { __wallaMouseEvents: Array<{ ignore: boolean; forward?: boolean }> }).__wallaMouseEvents.at(-1));
      assert.deepEqual(event, expected);
    }, { timeout: 2000 });
    for (const x of [4, expectedCanvas.width - 4]) {
      await page.mouse.move(cardBox.x + cardBox.width / 2, cardBox.y + cardBox.height / 2);
      await expectMousePolicy({ ignore: false });
      await page.mouse.move(x, 8);
      await expectMousePolicy({ ignore: true, forward: true });
    }
    assert.equal(await focusedUrl(), beforePassiveReveal, '被动展开不抢其他窗口的键盘焦点');
    // 收起会归还焦点给工作台，先显式进入灵动岛才能产生下一次主窗 focus。
    await page.evaluate(() => window.wick.setCompanionSurface({ action: 'open_drawer', tab: 'chat', focus: true }));
    await t.waitFor(async () => assert.ok((await focusedUrl())?.endsWith('?window=companion')), { timeout: 5000 });
    await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows().find(win => win.webContents.getURL().endsWith('?window=main'))!.focus();
    });
    await t.waitFor(async () => {
      const focused = await app!.evaluate(({ BrowserWindow }) => BrowserWindow.getFocusedWindow()?.webContents.getURL());
      assert.ok(focused?.endsWith('?window=main'), '主窗口未获得系统焦点，请确认桌面已解锁');
    }, { timeout: 5000 });
    await waitForDrawerClosed();
    assert.equal(await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows().find(win => win.webContents.getURL().endsWith('?window=companion'))!.isVisible()), true);
    // 主进程关闭抽屉后，渲染层仍可能在收起动画中。
    await page.waitForFunction(() => document.querySelector('[data-island-surface="idle"]')?.getAnimations().length === 0);
    const [companionBounds, mainBounds, islandRect, topbarRects] = await Promise.all([
      app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows().find(win => win.webContents.getURL().endsWith('?window=companion'))!.getContentBounds()),
      app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows().find(win => win.webContents.getURL().endsWith('?window=main'))!.getContentBounds()),
      page.evaluate(() => {
        const rect = document.querySelector('[data-testid="island-shell"]')!.getBoundingClientRect();
        return { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom };
      }),
      main.evaluate(() => {
        const header = document.querySelector('.app-topbar');
        if (!header) throw new Error('main topbar missing');
        return [...header.querySelectorAll('h1, [role="tablist"], .topbar-actions button')].map(element => {
          const rect = element.getBoundingClientRect();
          return {
            label: element.getAttribute('aria-label') ?? element.textContent?.trim() ?? element.tagName,
            left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom,
          };
        });
      }),
    ]);
    const islandScreen = {
      left: companionBounds.x + islandRect.left, top: companionBounds.y + islandRect.top,
      right: companionBounds.x + islandRect.right, bottom: companionBounds.y + islandRect.bottom,
    };
    for (const rect of topbarRects) {
      const topbarScreen = {
        left: mainBounds.x + rect.left, top: mainBounds.y + rect.top,
        right: mainBounds.x + rect.right, bottom: mainBounds.y + rect.bottom,
      };
      const overlaps = islandScreen.left < topbarScreen.right && islandScreen.right > topbarScreen.left
        && islandScreen.top < topbarScreen.bottom && islandScreen.bottom > topbarScreen.top;
      assert.equal(overlaps, false, `灵动岛不得遮挡工作台顶栏: ${rect.label} ${JSON.stringify({ islandScreen, topbarScreen })}`);
    }
    const hidden = await page.evaluate(() => window.wick.setCompanionStealth({ stealth: true }));
    assert.equal(hidden.stealth, true);
    assert.equal(await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows().find(win => win.webContents.getURL().endsWith('?window=companion'))!.isVisible()), false);
    await page.evaluate(() => window.wick.setCompanionStealth({ stealth: false }));
    assert.equal(await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows().find(win => win.webContents.getURL().endsWith('?window=companion'))!.isVisible()), true);
    await page.evaluate(() => window.wick.setCompanionSurface({ action: 'open_drawer', tab: 'chat', focus: true }));
    await page.waitForFunction(() => (document.querySelector('.island-composer')?.getBoundingClientRect().width ?? 0) >= 350);
    const drawerGeometry = await page.evaluate(() => {
      const input = document.querySelector('[data-testid="companion-command-input"]')?.getBoundingClientRect();
      const composer = document.querySelector('.island-composer')?.getBoundingClientRect();
      return {
        inputWidth: input?.width ?? 0,
        composerWidth: composer?.width ?? 0,
        hasBrowserNag: document.body.textContent?.includes('连接日常浏览器后可附加网页') ?? false,
      };
    });
    assert.ok(drawerGeometry.inputWidth >= 320 && drawerGeometry.inputWidth >= drawerGeometry.composerWidth * 0.85,
      `灵动岛输入框不得被挤压成窄条: ${JSON.stringify(drawerGeometry)}`);
    assert.equal(drawerGeometry.hasBrowserNag, false, '未点击添加网页上下文前不得默认展示浏览器连接横幅');
    assert.equal(await page.locator('button[aria-label="添加上下文"]').count(), 0, '灵动岛不得再提供手动网页上下文入口');
    assert.equal(await page.locator('button:has-text("去连接")').count(), 0, '上下文入口不得再引导手动连接网页');
    await page.locator('button[aria-label="在工作台展开"]').focus();
    await page.keyboard.press('Escape');
    await waitForDrawerClosed();
    await page.evaluate(() => window.wick.setCompanionSurface({ action: 'open_drawer', tab: 'tasks', focus: true }));
    const backToChat = page.getByRole('button', { name: '对话', exact: true });
    await backToChat.waitFor({ state: 'visible' });
    assert.equal(await page.locator('[data-testid="companion-command-input"]').count(), 0, '没有任务时不得误把主聊输入框当作追问入口');
    await backToChat.click();
    await page.locator('[data-testid="companion-command-input"]').waitFor({ state: 'visible' });
    assert.equal(await page.getByTestId('companion-command-input').evaluate(input => document.activeElement === input), true);
    await page.keyboard.press('Escape');
    await waitForDrawerClosed();
    await page.evaluate(() => window.wick.setCompanionSurface({ action: 'open_drawer', tab: 'chat', focus: true }));
    const commandInput = page.locator('[data-testid="companion-command-input"]');
    await commandInput.fill('保留草稿');
    await page.locator('button[aria-label="在工作台展开"]').focus();
    await page.keyboard.press('Escape');
    await waitForDrawerClosed();
    // 单次 Esc 立即收回抽屉，再次打开后草稿仍保留。
    await page.evaluate(() => window.wick.setCompanionSurface({ action: 'open_drawer', tab: 'chat', focus: true }));
    await commandInput.waitFor({ state: 'visible' });
    assert.equal(await commandInput.inputValue(), '保留草稿');
    await commandInput.fill('');
    const composingPrevented = await commandInput.evaluate(element => {
      const event = new KeyboardEvent('keydown', { key: 'Escape', isComposing: true, bubbles: true, cancelable: true });
      element.dispatchEvent(event);
      return event.defaultPrevented;
    });
    assert.equal(composingPrevented, false);
    assert.equal((await page.evaluate(() => window.wick.getCompanionState())).drawerOpen, true);
    const hotkey = await page.evaluate(() => window.wick.setCompanionHotkey({ hotkey: 'disabled' }));
    assert.equal(hotkey.hotkey, 'disabled');
    assert.equal(hotkey.hotkeyConflict, false);
    const persistedPath = join(data, WINDOW_STATE_FILE);
    if (process.platform !== 'win32') assert.equal((await stat(persistedPath)).mode & 0o777, 0o600);
    const persisted = JSON.parse(await readFile(persistedPath, 'utf8'));
    assert.equal(persisted.version, 3);
    assert.equal(persisted.hotkey, 'disabled');
    assert.equal(persisted.stealth, false);
    assert.equal(persisted.theme, 'light');
    assert.equal('x' in persisted, false);
    assert.equal('y' in persisted, false);
  } finally {
    await app?.close();
    await rm(dir, { recursive: true, force: true });
  }
});
