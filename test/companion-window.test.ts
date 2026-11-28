import assert from 'node:assert/strict';
import { chmod, cp, mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright';

const electronPath = createRequire(import.meta.url)('electron') as string;
import {
  COMPANION_BOTTOM_MARGIN,
  COMPANION_WINDOW_SIZES,
  CompanionWindowController,
  WINDOW_STATE_FILE,
  clampBoundsToWorkArea,
  computeCompanionBounds,
  defaultCompanionAnchor,
  type CompanionEvent,
  type CompanionWindowPort,
  type Rect,
} from '../src/electron/companion-window.ts';

const rootDir = fileURLToPath(new URL('../', import.meta.url));

function createMockWindow(initialBounds: Rect): CompanionWindowPort & {
  bounds: Rect;
  events: CompanionEvent[];
  showCount: number;
  focusCount: number;
  restoreCount: number;
  minimized: boolean;
  destroyed: boolean;
} {
  return {
    bounds: { ...initialBounds },
    events: [],
    showCount: 0,
    focusCount: 0,
    restoreCount: 0,
    minimized: false,
    destroyed: false,
    getBounds() {
      return { ...this.bounds };
    },
    setBounds(next) {
      this.bounds = { ...next };
    },
    show() {
      this.showCount += 1;
    },
    focus() {
      this.focusCount += 1;
    },
    isMinimized() {
      return this.minimized;
    },
    restore() {
      this.minimized = false;
      this.restoreCount += 1;
    },
    isDestroyed() {
      return this.destroyed;
    },
    sendCompanionEvent(event) {
      this.events.push(event);
    },
  };
}

function createScreenPort(workAreas: Rect[]) {
  return {
    getPrimaryWorkArea: () => workAreas[0]!,
    getWorkAreaForBounds: (bounds: Rect) => {
      const cx = bounds.x + bounds.width / 2;
      const cy = bounds.y + bounds.height / 2;
      const exact = workAreas.find(area =>
        cx >= area.x && cx <= area.x + area.width && cy >= area.y && cy <= area.y + area.height);
      if (exact) return exact;
      return workAreas.reduce((best, candidate) => {
        const bestDx = Math.abs(cx - (best.x + best.width / 2));
        const candDx = Math.abs(cx - (candidate.x + candidate.width / 2));
        return candDx < bestDx ? candidate : best;
      }, workAreas[0]!);
    },
  };
}

test('companion-window 默认底部居中定位并沿底边锚点向上切换四档尺寸', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'codelead-companion-unit-'));
  try {
    const primary: Rect = { x: 0, y: 25, width: 1440, height: 875 };
    const shortcuts = new Map<string, () => void>();
    const controller = new CompanionWindowController({
      directory: dir,
      screen: createScreenPort([primary]),
      shortcuts: {
        register: (acc, cb) => { shortcuts.set(acc, cb); return true; },
        unregister: acc => { shortcuts.delete(acc); },
      },
    });
    await controller.load();
    controller.registerHotkey();

    const anchor = defaultCompanionAnchor(primary);
    assert.deepEqual(anchor, { anchorX: 720, anchorY: 876 });
    const initial = controller.getInitialBounds();
    assert.deepEqual(initial, {
      x: 590,
      y: 828,
      width: COMPANION_WINDOW_SIZES.pill.width,
      height: COMPANION_WINDOW_SIZES.pill.height,
    });
    assert.equal(initial.y + initial.height, primary.y + primary.height - COMPANION_BOTTOM_MARGIN);

    const win = createMockWindow(initial);
    controller.attachWindow(win);

    // 切换四档模式均保持底边锚定向上展开，且 IPC setMode 绝不调用 window.focus()
    const command = controller.setMode('command');
    assert.deepEqual(command.bounds, { x: 460, y: 716, width: 520, height: 160 });
    assert.equal(command.bounds.y + command.bounds.height, 876);
    assert.equal(win.focusCount, 0);

    const expanded = controller.setMode('expanded');
    assert.deepEqual(expanded.bounds, { x: 490, y: 236, width: 460, height: 640 });
    assert.equal(expanded.bounds.y + expanded.bounds.height, 876);
    assert.equal(win.focusCount, 0);

    const wide = controller.setMode('wide');
    assert.deepEqual(wide.bounds, { x: 340, y: 196, width: 760, height: 680 });
    assert.equal(wide.bounds.y + wide.bounds.height, 876);
    assert.equal(win.focusCount, 0);

    const collapsed = controller.setMode('pill');
    assert.deepEqual(collapsed.bounds, initial);
    assert.equal(win.focusCount, 0);
    assert.deepEqual(win.events.map(event => event.kind), ['state', 'state', 'state', 'state']);

    await controller.dispose();
    assert.equal(shortcuts.size, 0);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('companion-window 支持多屏钳制、拖动锚定、热键唤出语义与断屏收敛', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'codelead-companion-multidisplay-'));
  try {
    const primary: Rect = { x: 0, y: 25, width: 1440, height: 875 };
    const secondary: Rect = { x: -1280, y: 0, width: 1280, height: 720 };
    let displays = [primary, secondary];
    const shortcuts = new Map<string, () => void>();
    const controller = new CompanionWindowController({
      directory: dir,
      screen: {
        getPrimaryWorkArea: () => displays[0]!,
        getWorkAreaForBounds: bounds => createScreenPort(displays).getWorkAreaForBounds(bounds),
      },
      shortcuts: {
        register: (acc, cb) => { shortcuts.set(acc, cb); return true; },
        unregister: acc => { shortcuts.delete(acc); },
      },
    });
    await controller.load();
    controller.registerHotkey();
    const win = createMockWindow(controller.getInitialBounds());
    controller.attachWindow(win);

    // 全局热键从 pill 唤出 command 才聚焦，再按回到 pill 不聚焦
    shortcuts.get('Alt+Space')?.();
    assert.equal(controller.getState().mode, 'command');
    assert.equal(win.focusCount, 1);
    assert.equal(win.showCount, 1);
    assert.deepEqual(win.events.slice(-2).map(event => event.kind), ['state', 'summon']);

    shortcuts.get('Alt+Space')?.();
    assert.equal(controller.getState().mode, 'pill');
    assert.equal(win.focusCount, 1);

    // 拖动 pill 到副屏左上极限边缘，展开 wide 时不得出界，缩回 pill 时回到原锚点
    win.bounds = { x: -1275, y: 5, width: 260, height: 48 };
    controller.handleWindowMoved(win.getBounds());
    const wideOnSecondary = controller.setMode('wide');
    assert.equal(wideOnSecondary.bounds.x, -1280);
    assert.equal(wideOnSecondary.bounds.y, 0);
    assert.equal(wideOnSecondary.bounds.width, 760);
    assert.equal(wideOnSecondary.bounds.height, 680);

    // 在 expanded/wide 态按热键保持当前形态不变只前置聚焦
    win.minimized = true;
    shortcuts.get('Alt+Space')?.();
    assert.equal(controller.getState().mode, 'wide');
    assert.equal(win.restoreCount, 1);
    assert.equal(win.focusCount, 2);
    assert.deepEqual(win.events.slice(-2, -1)[0], { kind: 'summon', mode: 'expanded' });

    const backToPill = controller.setMode('pill');
    assert.deepEqual(backToPill.bounds, { x: -1275, y: 5, width: 260, height: 48 });

    // 超小屏幕尺寸钳制
    const tinyArea: Rect = { x: 0, y: 0, width: 400, height: 500 };
    assert.deepEqual(
      computeCompanionBounds('wide', defaultCompanionAnchor(tinyArea), tinyArea),
      { x: 0, y: 0, width: 400, height: 500 },
    );
    assert.deepEqual(
      clampBoundsToWorkArea({ x: -50, y: 900, width: 300, height: 200 }, primary),
      { x: 0, y: 700, width: 300, height: 200 },
    );

    // 副屏拔出后 reclampToDisplay 自动钳回主屏且不抢焦点
    displays = [primary];
    const focusBeforeReclamp = win.focusCount;
    const reclamped = controller.reclampToDisplay();
    assert.ok(reclamped.bounds.x >= primary.x && reclamped.bounds.y >= primary.y);
    assert.equal(win.focusCount, focusBeforeReclamp);

    await controller.dispose();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('companion-window 持久化位置/白名单快捷键（0o600）、损毁回退与热键冲突降级', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'codelead-companion-persist-'));
  try {
    const primary: Rect = { x: 0, y: 0, width: 1280, height: 800 };
    const offscreenArea: Rect = { x: 2000, y: 0, width: 1280, height: 800 };

    // 1. 写入并重载持久化文件（0o600）
    let activeHotkey: string | null = null;
    const controller1 = new CompanionWindowController({
      directory: dir,
      screen: createScreenPort([primary]),
      shortcuts: {
        register: acc => { activeHotkey = acc; return true; },
        unregister: acc => { if (activeHotkey === acc) activeHotkey = null; },
      },
    });
    await controller1.load();
    const win1 = createMockWindow(controller1.getInitialBounds());
    controller1.attachWindow(win1);
    controller1.handleWindowMoved({ x: 900, y: 700, width: 260, height: 48 });
    await controller1.setHotkey('CommandOrControl+Shift+K');
    await controller1.flush();

    const statePath = join(dir, WINDOW_STATE_FILE);
    if (process.platform !== 'win32') {
      const info = await stat(statePath);
      assert.equal(info.mode & 0o777, 0o600);
    }
    const saved = JSON.parse(await readFile(statePath, 'utf8'));
    assert.deepEqual(saved, { version: 1, x: 900, y: 700, hotkey: 'CommandOrControl+Shift+K' });

    const controller2 = new CompanionWindowController({
      directory: dir,
      screen: createScreenPort([primary]),
      shortcuts: {
        register: acc => { activeHotkey = acc; return true; },
        unregister: () => { activeHotkey = null; },
      },
    });
    await controller2.load();
    assert.equal(controller2.getState().hotkey, 'CommandOrControl+Shift+K');
    assert.deepEqual(controller2.getInitialBounds(), { x: 900, y: 700, width: 260, height: 48 });

    // 越界磁盘坐标加载时自动钳回主屏
    await writeFile(statePath, JSON.stringify({ version: 1, x: offscreenArea.x + 500, y: 500, hotkey: 'Alt+Space' }));
    const controllerClamped = new CompanionWindowController({
      directory: dir,
      screen: createScreenPort([primary]),
      shortcuts: { register: () => true, unregister: () => {} },
    });
    await controllerClamped.load();
    const clampedBounds = controllerClamped.getInitialBounds();
    assert.ok(clampedBounds.x + clampedBounds.width <= primary.x + primary.width);

    // 2. 损坏 JSON / 非白名单热键 / 未配对 x 均静默回退默认值且不抛错
    for (const badContent of [
      '{broken json',
      JSON.stringify({ version: 1, x: 100, hotkey: 'Alt+Space' }),
      JSON.stringify({ version: 1, x: 100, y: 100, hotkey: 'CommandOrControl+Q' }),
      JSON.stringify({ version: 1, x: 100, y: 100, hotkey: 'Alt+Space', extra: true }),
    ]) {
      await writeFile(statePath, badContent);
      const fallback = new CompanionWindowController({
        directory: dir,
        screen: createScreenPort([primary]),
        shortcuts: { register: () => false, unregister: () => {} },
      });
      await fallback.load();
      assert.equal(fallback.getState().hotkey, 'Alt+Space');
      assert.deepEqual(fallback.getInitialBounds(), computeCompanionBounds('pill', defaultCompanionAnchor(primary), primary));
      const conflictState = fallback.registerHotkey();
      assert.equal(conflictState.hotkeyConflict, true);
    }

    // 3. 运行期非法输入抛 Zod 校验错，切换到 disabled 解除冲突
    const controller3 = new CompanionWindowController({
      directory: dir,
      screen: createScreenPort([primary]),
      shortcuts: {
        register: () => { throw new Error('hotkey busy'); },
        unregister: () => {},
      },
    });
    await chmod(statePath, 0o600);
    await assert.rejects(() => controller3.setHotkey('F12' as never));
    assert.throws(() => controller3.setMode('fullscreen' as never));
    assert.equal(controller3.registerHotkey().hotkeyConflict, true);
    const disabled = await controller3.setHotkey('disabled');
    assert.equal(disabled.hotkey, 'disabled');
    assert.equal(disabled.hotkeyConflict, false);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('真实 Electron 启动即呈底部居中悬浮四档变形轻窗并持久化状态（绝不最大化或抢焦点）', { timeout: 60000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'codelead-electron-companion-'));
  const profile = join(dir, 'profile');
  const data = join(profile, 'data');
  const appDirectory = join(dir, 'app');
  await mkdir(join(appDirectory, 'dist'), { recursive: true });
  await mkdir(data, { recursive: true });
  await writeFile(join(appDirectory, 'package.json'), JSON.stringify({
    name: 'goallead-companion-test',
    version: '1.0.0',
    type: 'module',
    main: 'dist/electron/main.mjs',
  }));
  await symlink(join(rootDir, 'node_modules'), join(appDirectory, 'node_modules'), 'dir');
  await cp(join(rootDir, 'dist'), join(appDirectory, 'dist'), { recursive: true });

  const env: Record<string, string> = {
    ...Object.fromEntries(
      Object.entries(process.env).filter((entry): entry is [string, string] =>
        entry[0] !== 'ELECTRON_RUN_AS_NODE' && typeof entry[1] === 'string'),
    ),
    GOALLEAD_USER_DATA_DIR: profile,
    GOALLEAD_BRIDGE_PORT: '0',
  };

  let app: Awaited<ReturnType<typeof electron.launch>> | undefined;
  try {
    app = await electron.launch({ executablePath: electronPath, args: [appDirectory], env });
    const page = await app.firstWindow({ timeout: 30000 });
    await page.waitForFunction(() => Boolean(window.goallead?.getCompanionState), null, { timeout: 15000 });

    const initialMeta = await app.evaluate(({ BrowserWindow, screen }) => {
      const win = BrowserWindow.getAllWindows()[0]!;
      return {
        maximized: win.isMaximized(),
        alwaysOnTop: win.isAlwaysOnTop(),
        bounds: win.getBounds(),
        workArea: screen.getDisplayMatching(win.getBounds()).workArea,
      };
    });
    assert.equal(initialMeta.maximized, false);
    assert.equal(initialMeta.alwaysOnTop, true);
    assert.deepEqual(
      { width: initialMeta.bounds.width, height: initialMeta.bounds.height },
      COMPANION_WINDOW_SIZES.pill,
    );
    assert.ok(initialMeta.bounds.x >= initialMeta.workArea.x);
    assert.ok(initialMeta.bounds.y >= initialMeta.workArea.y);

    const ipcInitial = await page.evaluate(() => window.goallead.getCompanionState());
    assert.equal(ipcInitial.mode, 'pill');
    assert.equal(typeof ipcInitial.hotkeyConflict, 'boolean');

    // 在页面内收集单向 companionEvent，确认四档切换仅推 state 且底边向上变形、全程不最大化
    await page.evaluate(() => {
      const recorded: unknown[] = [];
      (window as unknown as { __companionEvents: unknown[] }).__companionEvents = recorded;
      window.goallead.onCompanionEvent(event => recorded.push(event));
    });

    for (const mode of ['command', 'expanded', 'wide', 'pill'] as const) {
      const next = await page.evaluate(m => window.goallead.setCompanionMode({ mode: m }), mode);
      assert.equal(next.mode, mode);
      const actual: { maximized: boolean; bounds: Rect; workArea: Rect } = await app.evaluate(({ BrowserWindow, screen }) => {
        const win = BrowserWindow.getAllWindows()[0]!;
        const bounds = win.getBounds();
        return {
          maximized: win.isMaximized(),
          bounds,
          workArea: screen.getDisplayMatching(bounds).workArea,
        };
      });
      assert.equal(actual.maximized, false);
      assert.deepEqual(actual.bounds, next.bounds);
      assert.ok(actual.bounds.x >= actual.workArea.x);
      assert.ok(actual.bounds.y >= actual.workArea.y);
      assert.ok(actual.bounds.x + actual.bounds.width <= actual.workArea.x + actual.workArea.width);
      assert.ok(actual.bounds.y + actual.bounds.height <= actual.workArea.y + actual.workArea.height);
    }

    const events = await page.evaluate(() => (window as unknown as { __companionEvents: CompanionEvent[] }).__companionEvents);
    assert.equal(events.length, 4);
    assert.deepEqual(events.map(event => event.kind), ['state', 'state', 'state', 'state']);

    const hotkeyUpdated = await page.evaluate(() => window.goallead.setCompanionHotkey({ hotkey: 'disabled' }));
    assert.equal(hotkeyUpdated.hotkey, 'disabled');
    assert.equal(hotkeyUpdated.hotkeyConflict, false);

    const persistedPath = join(data, WINDOW_STATE_FILE);
    if (process.platform !== 'win32') {
      const fileStat = await stat(persistedPath);
      assert.equal(fileStat.mode & 0o777, 0o600);
    }
    const persisted = JSON.parse(await readFile(persistedPath, 'utf8'));
    assert.equal(persisted.hotkey, 'disabled');
  } finally {
    await app?.close();
    await rm(dir, { recursive: true, force: true });
  }
});
