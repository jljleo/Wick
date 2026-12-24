import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import type { BridgeResult } from '../src/electron/contract.ts';
import { resolveLegacyUserDataDir } from '../src/electron/profile-paths.ts';

async function until(predicate: () => boolean) {
  for (let i = 0; i < 200; i++) { if (predicate()) return; await new Promise(resolve => setTimeout(resolve, 10)); }
  throw Error('Electron profile harness timed out');
}

async function startMain(profile: string, options: { rendererUrl?: string; packaged?: boolean } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'wick-profile-'));
  await symlink(resolve('node_modules'), join(root, 'node_modules'), 'dir');
  const previousProfile = process.env.WICK_USER_DATA_DIR;
  const previousRendererUrl = process.env.ELECTRON_RENDERER_URL;
  process.env.WICK_USER_DATA_DIR = profile;
  if (options.rendererUrl) process.env.ELECTRON_RENDERER_URL = options.rendererUrl;
  else delete process.env.ELECTRON_RENDERER_URL;
  const app = new EventEmitter();
  const display = {
    id: 1,
    bounds: { x: 0, y: 0, width: 1440, height: 900 },
    workArea: { x: 0, y: 25, width: 1440, height: 875 },
    size: { width: 1440, height: 900 },
    scaleFactor: 1,
  };
  const harness = {
    app, ready: false, quit: false, errors: [] as string[], paths: {} as Record<string, string>,
    windows: [] as MockWindow[], handlers: new Map<string, (event: unknown, input?: unknown) => Promise<BridgeResult<unknown>>>(),
    captureFails: false, tray: Buffer.alloc(0),
    headerFilter: null as null | { urls: string[] },
    headerListener: null as null | ((details: { url: string; responseHeaders?: Record<string, string[]> }, callback: (response: { responseHeaders: Record<string, string[]> }) => void) => void),
  };
  class MockWindow extends EventEmitter {
    maximized = false;
    visible = true;
    opacity = 1;
    hideCount = 0;
    restoreCount = 0;
    concealCount = 0;
    revealCount = 0;
    options: Record<string, unknown>;
    bounds: { x: number; y: number; width: number; height: number };
    webContents = Object.assign(new EventEmitter(), {
      mainFrame: { url: 'wick://app/index.html' },
      setWindowOpenHandler() {},
      isDevToolsFocused: () => false,
      isDestroyed: () => false,
      send() {},
      session: { webRequest: { onHeadersReceived: (filter: { urls: string[] }, listener: NonNullable<typeof harness.headerListener>) => {
        harness.headerFilter = filter;
        harness.headerListener = listener;
      } } },
    });
    constructor(options: Record<string, unknown> = {}) {
      super();
      this.options = options;
      this.bounds = {
        x: typeof options.x === 'number' ? options.x : 0,
        y: typeof options.y === 'number' ? options.y : 0,
        width: typeof options.width === 'number' ? options.width : 260,
        height: typeof options.height === 'number' ? options.height : 48,
      };
      harness.windows.push(this);
    }
    async loadURL(url: string) { this.webContents.mainFrame.url = url; if (url.endsWith('?window=companion')) harness.ready = true; }
    getBounds() { return { ...this.bounds }; }
    setBounds(next: { x: number; y: number; width: number; height: number }) { this.bounds = { ...next }; }
    setVisibleOnAllWorkspaces() {}
    setAlwaysOnTop() {}
    setIgnoreMouseEvents() {}
    showInactive() { this.visible = true; this.restoreCount++; }
    hide() { this.visible = false; this.hideCount++; this.emit('blur'); }
    getOpacity() { return this.opacity; }
    setOpacity(value: number) {
      if (this.opacity > 0 && value === 0) this.concealCount++;
      else if (this.opacity === 0 && value > 0) this.revealCount++;
      this.opacity = value;
    }
    isVisible() { return this.visible; }
    show() {}
    maximize() { this.maximized = true; }
    unmaximize() { this.maximized = false; }
    isMaximized() { return this.maximized; }
    isMinimized() { return false; }
    isDestroyed() { return false; }
    getMediaSourceId() { return 'window-self'; }
    restore() {} focus() {}
  }
  const electron = {
    BrowserWindow: MockWindow,
    nativeTheme: Object.assign(new EventEmitter(), { shouldUseDarkColors: false }),
    Tray: class { setToolTip() {} setContextMenu() {} destroy() {} },
    Menu: { buildFromTemplate: (items: unknown[]) => items },
    nativeImage: { createFromBitmap: (bytes: Buffer) => {
      harness.tray = Buffer.from(bytes);
      return { setTemplateImage() {} };
    } },
    desktopCapturer: { getSources: async (input: { types: string[] }) => {
      if (harness.captureFails) throw new Error('capture failed');
      if (input.types.includes('screen')) return [{
        id: 'screen-1', display_id: '1',
        thumbnail: { toPNG: () => Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Z9ZkAAAAASUVORK5CYII=', 'base64') },
      }];
      return [
        { id: 'window-self', name: 'Wick', thumbnail: { toDataURL: () => 'data:image/png;base64,AA==' } },
        { id: 'window-other', name: '其他应用', thumbnail: { toDataURL: () => 'data:image/png;base64,AA==' } },
      ];
    } },
    screen: {
      on() {},
      removeListener() {},
      getPrimaryDisplay: () => display,
      getDisplayMatching: () => display,
      getCursorScreenPoint: () => ({ x: 0, y: 0 }),
      getDisplayNearestPoint: () => display,
      getAllDisplays: () => [display],
    },
    globalShortcut: { register: () => true, unregister() {} },
    app: Object.assign(app, {
      isPackaged: options.packaged ?? false,
      setName() {},
      setPath(name: string, value: string) { harness.paths[name] = value; },
      getPath: (name: string) => harness.paths[name] ?? profile,
      getAppPath: () => root,
      requestSingleInstanceLock: () => true,
      whenReady: async () => {},
      quit: () => { harness.quit = true; },
    }),
    ipcMain: { handle: (channel: string, handler: (event: unknown, input?: unknown) => Promise<BridgeResult<unknown>>) => harness.handlers.set(channel, handler), removeHandler: (channel: string) => harness.handlers.delete(channel) },
    protocol: { registerSchemesAsPrivileged() {}, handle() {} },
    shell: { openExternal: async () => {} },
    safeStorage: {
      isEncryptionAvailable: () => false,
      encryptString: (plain: string) => Buffer.from(plain, 'utf8'),
      decryptString: (encrypted: Buffer) => encrypted.toString('utf8'),
    },
    systemPreferences: { getMediaAccessStatus: () => 'granted' },
    powerMonitor: {
      getSystemIdleTime: () => 0,
      getSystemIdleState: () => 'active',
      isOnBatteryPower: () => false,
      on() {},
      removeListener() {},
    },
    net: { fetch: async () => new Response(null, { status: 503 }) },
    utilityProcess: { fork: () => { throw new Error('测试中不应启动真实 Agent 子进程'); } },
    dialog: { showErrorBox: (title: string, message: string) => harness.errors.push(`${title}: ${message}`) },
  };
  const harnessKey = '__goalleadProfileHarness';
  Reflect.set(globalThis, harnessKey, { electron, harness });
  // Keep the fake in lockstep with main.ts: a new Electron import must be added to the fake here,
  // not discovered by a late build failure in the full suite.
  const mainSource = await readFile(resolve('src/electron/main.ts'), 'utf8');
  const electronImports = [...new Set([...mainSource.matchAll(
    /import\s+(?!type\b)\{([^}]+)\}\s+from\s+['"]electron['"]/g,
  )].flatMap(match => (match[1] ?? '').split(',')
    .map(item => item.trim())
    .filter(item => item && !item.startsWith('type '))
    .map(item => item.split(/\s+as\s+/)[0]?.trim() ?? '')
    .filter(Boolean)))];
  for (const name of electronImports) {
    assert.ok(name in electron, `electron-profile fake is missing "${name}" imported by src/electron/main.ts`);
  }
  const electronExports = electronImports.join(',');
  const bundle = join(root, 'main.mjs');
  // Mirror production electron-vite externalization for packages that must stay real Node modules:
  // the MCP SDK's stdio client pulls CJS-only `cross-spawn`, which esbuild cannot wrap in ESM.
  await build({ entryPoints: [resolve('src/electron/main.ts')], outfile: bundle, bundle: true,
    external: ['pino', 'playwright-core', '@modelcontextprotocol/sdk'],
    platform: 'node', format: 'esm', plugins: [{ name: 'os-boundaries', setup(plugin) {
      plugin.onResolve({ filter: /^electron$/ }, () => ({ path: 'electron', namespace: 'mock' }));
      plugin.onLoad({ filter: /.*/, namespace: 'mock' }, () => ({ contents:
        `const e=globalThis.${harnessKey}.electron; export const {${electronExports}}=e;` }));
      plugin.onResolve({ filter: /\/pi-host\.ts$/ }, () => ({ path: 'pi-host', namespace: 'agent' }));
      plugin.onLoad({ filter: /.*/, namespace: 'agent' }, () => ({ contents: `
        export class PiHost {
          async load(){} async shutdown(){} async refresh(){return this.snapshot();}
          snapshot(){return {settings:{version:3,agent:{provider:'',model:'',thinkingLevel:'medium'},timeoutMinutes:5,maxTurns:16},catalog:[],locked:false,configurationLocked:false,available:false,detail:'',auth:{state:'idle'},authProvider:null};}
        }` }));
    } }] });
  await import(pathToFileURL(bundle).href);
  return {
    harness, nativeTheme: electron.nativeTheme,
    async close() {
      harness.app.emit('before-quit', { preventDefault() {} });
      await until(() => harness.quit);
      if (previousProfile === undefined) delete process.env.WICK_USER_DATA_DIR;
      else process.env.WICK_USER_DATA_DIR = previousProfile;
      if (previousRendererUrl === undefined) delete process.env.ELECTRON_RENDERER_URL;
      else process.env.ELECTRON_RENDERER_URL = previousRendererUrl;
      await rm(root, { recursive: true, force: true });
    },
  };
}

test('WICK_USER_DATA_DIR 使用绝对隔离路径并实际创建数据库', async () => {
  const root = await mkdtemp(join(tmpdir(), 'wick-absolute-profile-'));
  const profile = join(root, 'isolated');
  const session = await startMain(profile);
  try {
    await until(() => session.harness.ready);
    assert.equal(session.harness.paths.userData, profile);
    const { tray } = session.harness;
    assert.equal(tray.length, 18 * 18 * 4);
    const alpha = (x: number, y: number) => tray[(y * 18 + x) * 4 + 3]!;
    assert.equal(alpha(8, 8), 0, '银环中心应当透明');
    assert.ok(alpha(8, 4) > 100 && alpha(9, 13) > 100);
    assert.equal(alpha(0, 0), 0);
    assert.equal(session.harness.windows[0]?.webContents.mainFrame.url, 'wick://app/index.html?window=companion');
    assert.equal(session.harness.windows[0]?.maximized, false);
    assert.equal(session.harness.windows[0]?.options.alwaysOnTop, true);
    assert.equal(session.harness.windows[0]?.options.frame, false);
    assert.deepEqual(session.harness.windows[0]?.bounds, { x: 240, y: 25, width: 960, height: 800 });
    const sender = session.harness.windows[0]!.webContents;
    const state = async () => {
      const result = await session.harness.handlers.get('window:companion-state')!({
        sender, senderFrame: sender.mainFrame,
      });
      assert.ok(result.ok);
      return result.value as { theme: string; followSystem?: boolean };
    };
    assert.equal((await state()).followSystem, true);
    assert.equal((await state()).theme, 'light');
    session.nativeTheme.shouldUseDarkColors = true;
    session.nativeTheme.emit('updated');
    assert.equal((await state()).theme, 'dark');
    assert.equal(session.harness.headerListener, null);
    assert.equal(existsSync(join(profile, 'data', 'tasks.sqlite')), true);
    const logFile = join(profile, 'logs', 'main.log');
    assert.equal(existsSync(logFile), true);
    const logs = (await readFile(logFile, 'utf8')).trim().split('\n').map(line => JSON.parse(line));
    assert.ok(logs.some(entry => entry.service === 'main' && entry.event === 'app.ready'));
    assert.equal(process.env.WICK_USER_DATA_DIR, profile);
  } finally { await session.close(); await rm(root, { recursive: true, force: true }); }
});

test('看屏成功或失败都恢复自有窗口，伴侣草稿失焦不丢失', async () => {
  const root = await mkdtemp(join(tmpdir(), 'goallead-screen-restore-'));
  const session = await startMain(root);
  try {
    await until(() => session.harness.ready);
    const window = session.harness.windows[0]!;
    const event = { sender: window.webContents, senderFrame: window.webContents.mainFrame };
    assert.equal(session.harness.windows.length, 1);
    assert.equal((await session.harness.handlers.get('window:main-open')!(event, { view: 'workbench' })).ok, true);
    await until(() => session.harness.windows.length === 2);
    await session.harness.handlers.get('window:companion-surface')!(event, { action: 'open_drawer', tab: 'chat', focus: true });
    const capture = session.harness.handlers.get('screen:capture')!;
    const useOpacity = process.platform === 'darwin' || process.platform === 'win32';
    const snapshot = () => session.harness.windows.map(item => ({
      hide: item.hideCount,
      restore: item.restoreCount,
      conceal: item.concealCount,
      reveal: item.revealCount,
    }));
    const verifyConcealment = (before: ReturnType<typeof snapshot>) => {
      assert.ok(session.harness.windows.every((item, index) => {
        if (useOpacity) {
          return item.concealCount === before[index]!.conceal + 1
            && item.revealCount === before[index]!.reveal + 1
            && item.opacity === 1
            && item.hideCount === before[index]!.hide
            && item.restoreCount === before[index]!.restore;
        }
        return item.hideCount === before[index]!.hide + 1
          && item.restoreCount === before[index]!.restore + 1;
      }));
    };
    const before = snapshot();
    assert.equal((await capture(event, { mode: 'cursor-display' })).ok, true);
    verifyConcealment(before);
    const state = await session.harness.handlers.get('window:companion-state')!(event);
    assert.ok(state.ok && typeof state.value === 'object' && state.value && 'surface' in state.value);
    const stateValue = state.value as { surface: string; drawerOpen: boolean };
    assert.equal(stateValue.surface, 'input');
    assert.equal(stateValue.drawerOpen, true);

    await session.harness.handlers.get('window:companion-draft-dirty')!(event, { dirty: true });
    session.harness.captureFails = true;
    const beforeFailure = snapshot();
    assert.equal((await capture(event, { mode: 'cursor-display' })).ok, false);
    verifyConcealment(beforeFailure);
    session.harness.app.emit('did-resign-active');
    const restored = await session.harness.handlers.get('window:companion-state')!(event);
    assert.ok(restored.ok && typeof restored.value === 'object' && restored.value && 'surface' in restored.value);
    const restoredValue = restored.value as { surface: string; drawerOpen: boolean };
    assert.equal(restoredValue.surface, 'input');
    assert.equal(restoredValue.drawerOpen, true);
  } finally { await session.close(); await rm(root, { recursive: true, force: true }); }
});

test('开发窗口加载配置的服务，IPC 和导航只信任该来源及主 frame', async () => {
  const root = await mkdtemp(join(tmpdir(), 'goallead-dev-renderer-'));
  const rendererUrl = 'http://localhost:5173/';
  const session = await startMain(root, { rendererUrl });
  try {
    await until(() => session.harness.ready || session.harness.quit);
    assert.deepEqual(session.harness.errors, []);
    const window = session.harness.windows[0]; assert.ok(window);
    assert.equal(window.webContents.mainFrame.url, `${rendererUrl}?window=companion`);
    assert.deepEqual(session.harness.headerFilter, { urls: ['http://localhost:5173/*'] });
    assert.ok(session.harness.headerListener);
    const headers = await new Promise<Record<string, string[]>>(resolve =>
      session.harness.headerListener!({ url: rendererUrl, responseHeaders: {} }, response => resolve(response.responseHeaders)));
    assert.match(headers['Content-Security-Policy']?.[0] ?? '', /script-src 'self' 'nonce-[0-9a-f-]+'/);
    assert.match(headers['Content-Security-Policy']?.[0] ?? '', /connect-src 'self' ws:\/\/localhost:5173/);
    assert.deepEqual(headers['X-Content-Type-Options'], ['nosniff']);
    const handler = session.harness.handlers.get('workspace:get'); assert.ok(handler);
    const event = { sender: window.webContents, senderFrame: window.webContents.mainFrame };
    assert.equal((await handler(event)).ok, true);
    for (const url of ['http://localhost:5174/', 'http://127.0.0.1:5173/', 'http://user:pass@localhost:5173/', 'https://evil.example/', 'wick://app/index.html']) {
      window.webContents.mainFrame.url = url;
      const result = await handler(event);
      assert.equal(result.ok, false, url);
      if (!result.ok) assert.equal(result.error.code, 'WICK_403', url);
      let prevented = false;
      window.webContents.emit('will-navigate', { preventDefault() { prevented = true; } }, url);
      assert.equal(prevented, true, url);
    }
    window.webContents.mainFrame.url = rendererUrl;
    assert.equal((await handler({ sender: {}, senderFrame: event.senderFrame })).ok, false);
    assert.equal((await handler({ sender: event.sender, senderFrame: { url: rendererUrl } })).ok, false);
    let prevented = false;
    window.webContents.emit('will-navigate', { preventDefault() { prevented = true; } }, `${rendererUrl}index.html`);
    assert.equal(prevented, false);
    assert.equal(session.harness.handlers.has('window:maximize-toggle'), false);
    assert.equal(session.harness.handlers.has('browser:live-subscribe'), false);
    assert.equal(session.harness.handlers.has('browser:live-unsubscribe'), false);
    for (const [channel, input] of [
      ['window:companion-state', undefined],
      ['window:companion-surface', { action: 'open_drawer', tab: 'chat', focus: true }],
      ['window:companion-hotkey', { hotkey: 'disabled' }],
    ] as const) {
      const chHandler = session.harness.handlers.get(channel);
      assert.ok(chHandler, channel);
      window.webContents.mainFrame.url = 'https://evil.example/';
      const blocked = await chHandler(event, input);
      assert.equal(blocked.ok, false, channel);
      if (!blocked.ok) assert.equal(blocked.error.code, 'WICK_403', channel);
    }
  } finally { await session.close(); await rm(root, { recursive: true, force: true }); }
});

test('WICK_USER_DATA_DIR 拒绝相对路径且保留启动错误', async () => {
  const session = await startMain('relative-profile');
  try {
    await until(() => session.harness.quit);
    assert.equal(session.harness.ready, false);
    assert.ok(session.harness.errors.some(error => error.includes('WICK_USER_DATA_DIR 必须是绝对路径')));
  } finally { await session.close(); }
});

for (const rendererUrl of ['http://127.0.0.1:5173/', 'http://[::1]:5173/']) {
  test(`开发服务支持本机地址 ${rendererUrl}`, async () => {
    const root = await mkdtemp(join(tmpdir(), 'goallead-dev-loopback-'));
    const session = await startMain(root, { rendererUrl });
    try {
      await until(() => session.harness.ready || session.harness.quit);
      assert.deepEqual(session.harness.errors, []);
      assert.equal(session.harness.windows[0]?.webContents.mainFrame.url, `${rendererUrl}?window=companion`);
    } finally { await session.close(); await rm(root, { recursive: true, force: true }); }
  });
}

for (const rendererUrl of ['https://evil.example/', 'http://localhost.evil.example:5173/', 'http://user:synthetic-credential@localhost:5173/']) {
  test(`开发服务拒绝非本机或携带凭据的地址 ${rendererUrl}`, async () => {
    const root = await mkdtemp(join(tmpdir(), 'goallead-dev-rejected-'));
    const session = await startMain(root, { rendererUrl });
    try {
      await until(() => session.harness.quit);
      assert.equal(session.harness.ready, false);
      assert.ok(session.harness.errors.some(error => error.includes('必须是本机 HTTP 开发服务地址')));
    } finally { await session.close(); await rm(root, { recursive: true, force: true }); }
  });
}

test('打包窗口忽略开发服务环境变量并拒绝其 IPC 和导航', async () => {
  const root = await mkdtemp(join(tmpdir(), 'goallead-packaged-renderer-'));
  const rendererUrl = 'http://localhost:5173/';
  const session = await startMain(root, { rendererUrl, packaged: true });
  try {
    await until(() => session.harness.ready || session.harness.quit);
    assert.deepEqual(session.harness.errors, []);
    const window = session.harness.windows[0]; assert.ok(window);
    assert.equal(window.webContents.mainFrame.url, 'wick://app/index.html?window=companion');
    const handler = session.harness.handlers.get('workspace:get'); assert.ok(handler);
    window.webContents.mainFrame.url = rendererUrl;
    const result = await handler({ sender: window.webContents, senderFrame: window.webContents.mainFrame });
    assert.equal(result.ok, false);
    if (!result.ok) assert.equal(result.error.code, 'WICK_403');
    let prevented = false;
    window.webContents.emit('will-navigate', { preventDefault() { prevented = true; } }, rendererUrl);
    assert.equal(prevented, true);
  } finally { await session.close(); await rm(root, { recursive: true, force: true }); }
});

test('resolveLegacyUserDataDir: 三级兼容链 Wick ← WALLA ← GoalLead 覆盖全部 6 种组合且零搬移', async () => {
  const appData = await mkdtemp(join(tmpdir(), 'wick-legacy-resolve-'));
  try {
    const wick = join(appData, 'Wick');
    const walla = join(appData, 'WALLA');
    const legacy = join(appData, 'GoalLead');

    // 1. 全空返回 null
    assert.equal(resolveLegacyUserDataDir(appData), null);

    // 2. 仅 GoalLead 含持久化数据（即使 Wick/WALLA 有空 Cache 目录）→ 返回 GoalLead
    await mkdir(join(legacy, 'data', 'pi'), { recursive: true });
    await writeFile(join(legacy, 'data', 'pi', 'auth.json'), '{"legacy":true}');
    await mkdir(join(walla, 'Cache'), { recursive: true });
    await mkdir(join(wick, 'Cache'), { recursive: true });
    assert.equal(resolveLegacyUserDataDir(appData), legacy);

    // 3. WALLA + GoalLead 同在 → 优先返回 WALLA，且不动 GoalLead 原文件
    await mkdir(join(walla, 'data'), { recursive: true });
    await writeFile(join(walla, 'data', 'tasks.sqlite'), 'walla-db');
    assert.equal(resolveLegacyUserDataDir(appData), walla);
    assert.equal(await readFile(join(legacy, 'data', 'pi', 'auth.json'), 'utf8'), '{"legacy":true}');

    // 4. 仅 WALLA 含数据（删 GoalLead）→ 返回 WALLA
    await rm(legacy, { recursive: true, force: true });
    assert.equal(resolveLegacyUserDataDir(appData), walla);

    // 5. Wick + WALLA 同在 → 优先 Wick（返回 null），且不动 WALLA 原文件
    await mkdir(join(wick, 'data', 'pi'), { recursive: true });
    await writeFile(join(wick, 'data', 'pi', 'settings.json'), '{"version":3}');
    assert.equal(resolveLegacyUserDataDir(appData), null);
    assert.equal(await readFile(join(walla, 'data', 'tasks.sqlite'), 'utf8'), 'walla-db');

    // 6. 仅 Wick 含数据 → 返回 null
    await rm(walla, { recursive: true, force: true });
    assert.equal(resolveLegacyUserDataDir(appData), null);
  } finally {
    await rm(appData, { recursive: true, force: true });
  }
});

test('D2 Contract：仅使用 WICK_USER_DATA_DIR 与 wick:// 协议加载窗口', async () => {
  const root = await mkdtemp(join(tmpdir(), 'wick-env-contract-'));
  const wickProfile = join(root, 'wick-dir');
  const session = await startMain(wickProfile);
  try {
    await until(() => session.harness.ready);
    assert.equal(session.harness.paths.userData, wickProfile);
    assert.equal(session.harness.windows[0]?.webContents.mainFrame.url, 'wick://app/index.html?window=companion');
    assert.equal(existsSync(join(wickProfile, 'data', 'tasks.sqlite')), true);
  } finally {
    await session.close();
    await rm(root, { recursive: true, force: true });
  }
});
