import {
  app,
  BrowserWindow,
  dialog,
  globalShortcut,
  ipcMain,
  Menu,
  nativeImage,
  protocol,
  screen,
  shell,
  Tray,
  utilityProcess,
} from 'electron';
import type { IpcMainInvokeEvent } from 'electron';
import { randomUUID } from 'node:crypto';
import { resolveLegacyUserDataDir } from './profile-paths.ts';
import { mkdir, readFile } from 'node:fs/promises';
import { join, isAbsolute, resolve, sep } from 'node:path';
import { z } from 'zod';
import { UserError } from '../storage/domain.ts';
import { Store, TASK_DATABASE } from '../storage/store.ts';
import { Workbench } from '../core/workbench.ts';
import { PiHost } from '../pi/pi-host.ts';
import type { BridgeResult } from './contract.ts';
import { createStructuredLogger } from '../core/logging.ts';
import type { StructuredLogger } from '../core/logging.ts';
import type { TaskSummary } from '../storage/workspace-contract.ts';
import { registerIpcActions } from './ipc-actions.ts';
import { IPC_EVENTS, IPC_MANIFEST } from './ipc-manifest.ts';
import type { IpcMethod } from './ipc-manifest.ts';
import { contentSecurityPolicy } from './csp.mjs';
import { DEFAULT_BRIDGE_PORT } from '../browser/browser-bridge-contract.ts';
import { BrowserBridgeServer } from '../browser/browser-bridge.ts';
import { BrowserPeerSession } from '../browser/browser-peer.ts';
import { DualWindowController, MAIN_WINDOW_MIN_SIZE, type CompanionPanelPort, type MainWindowPort, type OpenMainWindowInput } from './window-topology.ts';

const scheme = 'goallead';
protocol.registerSchemesAsPrivileged([{ scheme, privileges: { standard: true, secure: true } }]);

const handlers = new Set<string>();
const windows: { companion: BrowserWindow | null; main: BrowserWindow | null } = { companion: null, main: null };
let lead: Workbench | null = null;
let companion: DualWindowController | null = null;
let tray: Tray | null = null;
let displayChangeListener: (() => void) | null = null;
let resignActiveListener: (() => void) | null = null;
let store: Store | null = null;
let agentRuntime: PiHost | null = null;
let browserBridge: BrowserBridgeServer | null = null;
let ready = false;
let closing: Promise<void> | null = null;
let closed = false;
let logger: StructuredLogger | null = null;
let devRendererUrl: URL | null = null;
let cspNonce = '';
let pendingMainNavigation: OpenMainWindowInput | null = null;
let workspaceSyncTimer: ReturnType<typeof setTimeout> | null = null;
let appDirectories: { data: string; logs: string } | null = null;
type DeliveryTask = Pick<TaskSummary, 'id' | 'archivedAt' | 'status' | 'pending' | 'browserOutcomeUncertain' | 'latestRun' | 'browserOutcomeReviewedRunId'>;
let previousTasks: DeliveryTask[] = [];

function deliveryKeys(item: DeliveryTask) {
  const review = item.browserOutcomeUncertain && item.latestRun !== null && item.latestRun.id !== item.browserOutcomeReviewedRunId;
  const pendingKeys = item.pending.flatMap(entry => [
    entry.plan && `plan:${entry.plan.planId}:${entry.plan.revision}`,
    entry.request && `request:${entry.request.requestId}`,
  ].filter((key): key is string => Boolean(key)));
  return { review, pendingKeys };
}

export function collectUnreadDeliveryIds(previous: DeliveryTask[], current: DeliveryTask[], homeTaskId: string | null): string[] {
  const before = new Map(previous.map(task => [task.id, task]));
  const ids: string[] = [];
  for (const task of current) {
    if (task.archivedAt || task.id === homeTaskId) continue;
    const old = before.get(task.id);
    const nowKeys = deliveryKeys(task);
    if (!old) {
      if (nowKeys.review || nowKeys.pendingKeys.length > 0) ids.push(task.id);
      continue;
    }
    const oldKeys = deliveryKeys(old);
    const prevPending = new Set(oldKeys.pendingKeys);
    if ((old.status === 'running' && ['succeeded', 'failed', 'waiting'].includes(task.status))
      || (!oldKeys.review && nowKeys.review)
      || nowKeys.pendingKeys.some(key => !prevPending.has(key))) {
      ids.push(task.id);
    }
  }
  return ids;
}

export function shouldShowDelivery(previous: DeliveryTask[], current: DeliveryTask[], homeTaskId: string | null, mainVisible: boolean, companionVisible: boolean, mode: string): boolean {
  if (mainVisible || !companionVisible || mode !== 'buddy') return false;
  return collectUnreadDeliveryIds(previous, current, homeTaskId).length > 0;
}

function observeWorkspace() {
  if (!lead || !companion) return;
  const tasks = lead.workspace().tasks;
  const state = companion.getState();
  const mainVisible = Boolean(windows.main && !windows.main.isDestroyed() && windows.main.isVisible());
  const activeIds = new Set(tasks.filter(task => !task.archivedAt).map(task => task.id));
  companion.pruneUnreadTasks(activeIds);
  if (!mainVisible) {
    const unreadIds = collectUnreadDeliveryIds(previousTasks, tasks, state.homeTaskId);
    if (unreadIds.length) companion.markTasksUnread(unreadIds);
  }
  if (shouldShowDelivery(previousTasks, tasks, state.homeTaskId, mainVisible, state.visible, state.mode)) companion.setMode('bubble', { focus: false });
  previousTasks = tasks;
}

function syncWorkspace(urgent: boolean) {
  if (!ready || closing || closed) return;
  observeWorkspace();
  if (workspaceSyncTimer) clearTimeout(workspaceSyncTimer);
  workspaceSyncTimer = null;
  if (urgent) companion?.broadcastSync('workspace');
  else workspaceSyncTimer = setTimeout(() => {
    workspaceSyncTimer = null;
    if (!closing && !closed) companion?.broadcastSync('workspace');
  }, 90);
}

function isAppUrl(value: string) {
  try {
    const url = new URL(value);
    if (url.username || url.password) return false;
    return devRendererUrl ? url.origin === devRendererUrl.origin : url.protocol === `${scheme}:` && url.host === 'app';
  } catch { return false; }
}

function trusted(event: IpcMainInvokeEvent) {
  const win = Object.values(windows).find(item => item && !item.isDestroyed() && event.sender === item.webContents);
  const frame = event.senderFrame;
  if (!win || !frame || frame !== win.webContents.mainFrame || !isAppUrl(frame.url)) {
    throw new UserError('拒绝来自未授权窗口或 frame 的请求。', 403);
  }
}

function parseBridgePort(raw: string | undefined): number {
  const trimmed = raw?.trim();
  if (!trimmed) return DEFAULT_BRIDGE_PORT;
  if (!/^\d+$/.test(trimmed)) throw new UserError('GOALLEAD_BRIDGE_PORT 必须是 0 到 65535 之间的整数。', 400);
  const parsed = Number(trimmed);
  if (!Number.isInteger(parsed) || parsed < 0 || parsed > 65535) {
    throw new UserError('GOALLEAD_BRIDGE_PORT 必须是 0 到 65535 之间的整数。', 400);
  }
  return parsed;
}

function formatZodError(error: z.ZodError): string {
  const customIssue = error.issues.find(issue => {
    if (issue.code !== 'custom') return false;
    const message = issue.message.trim();
    return Boolean(message) && message !== 'Invalid input';
  });
  return customIssue?.message.trim() || '输入格式无效，请检查后重试。';
}

function register<T>(
  method: IpcMethod,
  schema: z.ZodType<T>,
  operation: (input: T) => unknown | Promise<unknown>,
) {
  const channel = IPC_MANIFEST[method].channel;
  ipcMain.handle(channel, async (event, raw): Promise<BridgeResult<unknown>> => {
    const requestId = randomUUID();
    const startedAt = Date.now();
    const log = channel.endsWith(':get') || channel === 'agent:get' || channel === 'browser:tree' ? logger?.debug : logger?.info;
    log?.('ipc.start', { channel, requestId });
    try {
      trusted(event);
      if (!ready) throw new UserError(closing || closed ? 'WALLA 正在退出。' : 'WALLA 正在恢复，请稍候。', 503);
      const value = await operation(schema.parse(raw));
      if (channel === IPC_MANIFEST.getCompanionState.channel && event.sender === windows.main?.webContents) {
        companion?.consumePendingNavigation();
      }
      if (channel === IPC_MANIFEST.sendTaskMessage.channel || channel === IPC_MANIFEST.interveneTask.channel) observeWorkspace();
      log?.('ipc.end', { channel, requestId, durationMs: Date.now() - startedAt, ok: true });
      return { ok: true, value };
    } catch (error) {
      const message = error instanceof z.ZodError ? formatZodError(error) : error instanceof Error ? error.message : '请求失败。';
      const code = error instanceof UserError ? `GOALLEAD_${error.status}` : error instanceof z.ZodError ? 'INVALID_INPUT' : 'INTERNAL_ERROR';
      logger?.warn('ipc.end', {
        channel,
        requestId,
        durationMs: Date.now() - startedAt,
        ok: false,
        code,
        errorName: error instanceof Error ? error.name : typeof error,
      });
      return { ok: false, error: { code, message } };
    }
  });
  handlers.add(channel);
}

async function registerHandlers() {
  if (!lead || !companion || !agentRuntime || !store || !browserBridge) throw new Error('应用服务尚未创建。');
  registerIpcActions(register, {
    lead,
    companion,
    store,
    agentRuntime,
    browserBridge,
    openExternal: url => shell.openExternal(url),
    revealDirectory: async kind => {
      if (!appDirectories) throw new UserError('应用目录尚未初始化。');
      const target = kind === 'logs' ? appDirectories.logs : appDirectories.data;
      await mkdir(target, { recursive: true, mode: 0o700 });
      if (typeof shell.openPath === 'function') await shell.openPath(target);
      else shell.showItemInFolder?.(target);
    },
    revealBrowserExtension: async () => {
      shell.showItemInFolder(browserBridge!.getBridgeInfo().extensionPath);
    },
    showCompanionMenu: async () => {
      if (!companion || closed) return;
      const state = companion.getState();
      const hotkey = !state.hotkeyConflict && state.hotkey !== 'disabled' ? state.hotkey : undefined;
      const menu = Menu.buildFromTemplate([
        { label: '唤出投喂口', ...(hotkey ? { accelerator: hotkey } : {}), click: () => summonCompanion() },
        { label: '打开工作台', click: () => companion?.openMainWindow({ view: 'workbench' }) },
        { type: 'separator' },
        { label: '隐藏桌面小方盒', click: () => { void companion?.setVisible(false); } },
      ]);
      menu.popup?.({ window: windows.companion ?? undefined });
    },
    reportRendererEvent: (event, errorName) => {
      logger?.warn('renderer.event', { event, errorName });
    },
  });
}

async function loadAppResource(request: Request): Promise<Response> {
  const url = new URL(request.url);
  if (url.protocol !== `${scheme}:` || url.host !== 'app' || !['GET', 'HEAD'].includes(request.method)) return new Response('Not found', { status: 404 });
  const types: Record<string, string> = {
    '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
    '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2',
  };
  let pathname: string;
  try { pathname = decodeURIComponent(url.pathname); } catch { return new Response('Not found', { status: 404 }); }
  const root = resolve(app.getAppPath(), 'dist', 'renderer');
  const file = resolve(root, pathname.replace(/^\/+/, '') || 'index.html');
  const type = types[file.slice(file.lastIndexOf('.'))];
  if ((file !== root && !file.startsWith(`${root}${sep}`)) || !type) return new Response('Not found', { status: 404 });
  let content: Buffer;
  try { content = await readFile(file); } catch { return new Response('Not found', { status: 404 }); }
  return new Response(request.method === 'HEAD' ? null : new Uint8Array(content), { headers: {
    'Content-Type': type,
    'Content-Security-Policy': contentSecurityPolicy(cspNonce),
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-store',
  } });
}

function createTrayIcon() {
  const size = 18;
  const buffer = Buffer.alloc(size * size * 4);
  const paintPixel = (px: number, py: number, alpha = 0xff) => {
    if (px < 0 || py < 0 || px >= size || py >= size) return;
    const offset = (py * size + px) * 4;
    if (process.platform === 'darwin') {
      buffer[offset] = 0x00;
      buffer[offset + 1] = 0x00;
      buffer[offset + 2] = 0x00;
    } else {
      buffer[offset] = 0x1b;
      buffer[offset + 1] = 0x18;
      buffer[offset + 2] = 0x18;
    }
    buffer[offset + 3] = alpha;
  };
  // Draw a crisp outer diamond ring plus center spark dot for the companion tray icon.
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      const dist = Math.abs(px - 8.5) + Math.abs(py - 8.5);
      if (dist >= 5.5 && dist <= 7.5) paintPixel(px, py);
      else if (dist <= 2.2) paintPixel(px, py);
    }
  }
  const icon = nativeImage.createFromBitmap(buffer, { width: size, height: size });
  if (process.platform === 'darwin') icon.setTemplateImage?.(true);
  return icon;
}

function summonCompanion() {
  if (!closed) companion?.summonCommand();
}

function updateTrayMenu() {
  if (!tray) return;
  const state = companion?.getState();
  const visible = state?.visible ?? true;
  const summonAccelerator = state && !state.hotkeyConflict && state.hotkey !== 'disabled' ? state.hotkey : undefined;
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: '唤出投喂口', ...(summonAccelerator ? { accelerator: summonAccelerator } : {}), click: () => summonCompanion() },
    { label: '打开工作台', click: () => companion?.openMainWindow({ view: 'workbench' }) },
    { label: visible ? '隐藏桌面小方盒' : '显示桌面小方盒', click: () => { void companion?.setVisible(!visible); } },
    { label: '偏好设置', click: () => companion?.openMainWindow({ view: 'settings', settingsSection: 'general' }) },
    { type: 'separator' },
    { label: '退出 WALLA', click: () => app.quit() },
  ]));
}

function setupApplicationMenu() {
  const isMac = process.platform === 'darwin';
  const viewSubmenu: Electron.MenuItemConstructorOptions[] = [
    ...(!app.isPackaged
      ? [{ role: 'reload' as const }, { role: 'forceReload' as const }, { role: 'toggleDevTools' as const }, { type: 'separator' as const }]
      : []),
    { role: 'resetZoom' },
    { role: 'zoomIn' },
    { role: 'zoomOut' },
    { type: 'separator' },
    { role: 'togglefullscreen' },
  ];
  const template: Electron.MenuItemConstructorOptions[] = [
    ...(isMac ? [{
      label: 'WALLA',
      submenu: [
        { role: 'about' as const, label: '关于 WALLA' },
        { type: 'separator' as const },
        { label: '偏好设置…', accelerator: 'CmdOrCtrl+,', click: () => companion?.openMainWindow({ view: 'settings', settingsSection: 'model-usage' }) },
        { type: 'separator' as const },
        { role: 'hide' as const, label: '隐藏 WALLA' },
        { role: 'hideOthers' as const, label: '隐藏其他' },
        { role: 'unhide' as const, label: '全部显示' },
        { type: 'separator' as const },
        { role: 'quit' as const, label: '退出 WALLA' },
      ],
    }] : []),
    { label: '编辑', submenu: [
      { role: 'undo' }, { role: 'redo' }, { type: 'separator' },
      { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' },
    ] },
    { label: '视图', submenu: viewSubmenu },
    { label: '窗口', submenu: [
      { label: '打开工作台', click: () => companion?.openMainWindow({ view: 'workbench' }) },
      { role: 'minimize' },
      { role: 'close' },
    ] },
  ];
  Menu.setApplicationMenu?.(Menu.buildFromTemplate(template));
}

function setupTray() {
  try {
    tray = new Tray(createTrayIcon());
    tray.setToolTip('WALLA 桌面助手');
    updateTrayMenu();
    if (process.platform !== 'darwin') tray.on('click', summonCompanion);
  } catch (error) {
    logger?.warn('tray.init.failed', { errorName: error instanceof Error ? error.name : typeof error,
      message: error instanceof Error ? error.message : String(error) });
  }
}

function configureWindow(appWindow: BrowserWindow) {
  if (devRendererUrl) {
    const origin = devRendererUrl.origin;
    appWindow.webContents.session.webRequest.onHeadersReceived({ urls: [`${origin}/*`] }, (details, callback) => {
      const responseHeaders = { ...details.responseHeaders };
      if (details.url.startsWith(`${origin}/`)) {
        responseHeaders['Content-Security-Policy'] = [contentSecurityPolicy(cspNonce, origin)];
        responseHeaders['X-Content-Type-Options'] = ['nosniff'];
      }
      callback({ responseHeaders });
    });
  }
  appWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  appWindow.webContents.on('will-navigate', (event, destination) => {
    if (!isAppUrl(destination)) event.preventDefault();
  });
}

function windowUrl(role: 'companion' | 'main') {
  const url = new URL(devRendererUrl?.href ?? `${scheme}://app/index.html`);
  url.searchParams.set('window', role);
  return url.href;
}

function webPreferences() {
  return {
    preload: join(app.getAppPath(), 'dist', 'electron', 'preload.cjs'),
    additionalArguments: [`--goallead-csp-nonce=${cspNonce}`, `--goallead-initial-theme=${companion?.getState().theme ?? 'dark'}`],
    nodeIntegration: false, contextIsolation: true, sandbox: true, webSecurity: true,
  };
}

async function openCompanionWindow() {
  if (!companion || windows.companion || closed) return;
  const appWindow = new BrowserWindow({
    ...companion.getInitialCompanionBounds(), title: 'WALLA', frame: false, transparent: true,
    hasShadow: false, backgroundColor: '#00000000', alwaysOnTop: true, maximizable: false,
    fullscreenable: false, resizable: false, skipTaskbar: true, show: false,
    ...(process.platform === 'darwin' ? { type: 'panel' as const } : {}), webPreferences: webPreferences(),
  });
  windows.companion = appWindow;
  appWindow.setAlwaysOnTop(true, 'screen-saver');
  appWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
  const port: CompanionPanelPort = {
    getBounds: () => appWindow.getBounds(), setBounds: bounds => appWindow.setBounds(bounds),
    showInactive: () => appWindow.showInactive(), show: () => appWindow.show(),
    focus: () => {
      appWindow.moveTop?.();
      appWindow.focus();
      appWindow.webContents.focus?.();
    },
    hide: () => appWindow.hide(), isVisible: () => appWindow.isVisible(), isDestroyed: () => appWindow.isDestroyed(),
    sendEvent: event => { if (!appWindow.isDestroyed() && !appWindow.webContents.isDestroyed()) appWindow.webContents.send(IPC_EVENTS.companionEvent, event); },
  };
  configureWindow(appWindow);
  appWindow.webContents.on('before-input-event', (event, input) => {
    const mode = companion?.getState().mode;
    if (input.type === 'keyDown' && input.key === 'Escape' && !input.isComposing && (mode === 'command' || mode === 'bubble')) {
      event.preventDefault();
      companion?.handleCompanionEscape();
    }
  });
  const handleBlur = () => {
    if (!appWindow.isDestroyed() && !appWindow.webContents.isDevToolsFocused?.()) {
      companion?.handleCompanionBlur();
    }
  };
  appWindow.on('blur', handleBlur);
  appWindow.webContents.on('blur', handleBlur);
  appWindow.on('moved', () => { if (!appWindow.isDestroyed()) companion?.handleCompanionMoved(appWindow.getBounds()); });
  appWindow.on('close', event => {
    if (!closed) {
      event.preventDefault();
      companion?.setMode('buddy', { focus: false });
    }
  });
  appWindow.on('closed', () => { companion?.detachCompanion(port); if (windows.companion === appWindow) windows.companion = null; });
  await appWindow.loadURL(windowUrl('companion'));
  if (!appWindow.isDestroyed()) companion.attachCompanion(port);
}

async function openMainWindowInstance(pendingNav?: OpenMainWindowInput) {
  if (pendingNav) pendingMainNavigation = pendingNav;
  if (!companion || windows.main || closed) return;
  const appWindow = new BrowserWindow({
    ...companion.getInitialMainBounds(), minWidth: MAIN_WINDOW_MIN_SIZE.width, minHeight: MAIN_WINDOW_MIN_SIZE.height,
    title: 'WALLA', backgroundColor: companion.getState().theme === 'dark' ? '#171719' : '#FAF8F4',
    ...(process.platform === 'darwin' ? { titleBarStyle: 'hiddenInset' as const, trafficLightPosition: { x: 14, y: 14 } } : {}),
    maximizable: true, fullscreenable: true, resizable: true, show: false, webPreferences: webPreferences(),
  });
  windows.main = appWindow;
  let boundsTimer: ReturnType<typeof setTimeout> | null = null;
  const scheduleBoundsSave = () => {
    if (appWindow.isDestroyed() || appWindow.isMinimized() || appWindow.isMaximized()) return;
    if (boundsTimer) clearTimeout(boundsTimer);
    boundsTimer = setTimeout(() => {
      boundsTimer = null;
      if (!appWindow.isDestroyed() && !appWindow.isMinimized() && !appWindow.isMaximized()) {
        void companion?.setMainBounds(appWindow.getBounds()).catch(() => {});
      }
    }, 300);
  };
  const port: MainWindowPort = {
    show: () => appWindow.show(), hide: () => appWindow.hide(), focus: () => appWindow.focus(),
    isMinimized: () => appWindow.isMinimized(), restore: () => appWindow.restore(), isDestroyed: () => appWindow.isDestroyed(),
    sendEvent: event => { if (!appWindow.isDestroyed() && !appWindow.webContents.isDestroyed()) appWindow.webContents.send(IPC_EVENTS.companionEvent, event); },
  };
  configureWindow(appWindow);
  appWindow.on('resize', scheduleBoundsSave);
  appWindow.on('move', scheduleBoundsSave);
  appWindow.on('close', event => { if (companion?.handleMainCloseRequested({ quitting: closed }).preventDefault) event.preventDefault(); });
  appWindow.on('closed', () => {
    if (boundsTimer) clearTimeout(boundsTimer);
    boundsTimer = null;
    companion?.detachMain(port);
    if (windows.main === appWindow) windows.main = null;
  });
  await appWindow.loadURL(windowUrl('main'));
  if (!appWindow.isDestroyed()) {
    companion.attachMain(port);
    if (pendingMainNavigation) {
      const navigation = pendingMainNavigation;
      pendingMainNavigation = null;
      companion.openMainWindow(navigation);
    } else appWindow.show();
  }
}

async function start() {
  const isolatedProfile = process.env.GOALLEAD_USER_DATA_DIR;
  if (!isolatedProfile && typeof app.getPath === 'function') {
    const legacyDir = resolveLegacyUserDataDir(app.getPath('appData'));
    if (legacyDir) app.setPath('userData', legacyDir);
  }
  app.setName('WALLA');
  if (!app.isPackaged && process.env.ELECTRON_RENDERER_URL) {
    const url = new URL(process.env.ELECTRON_RENDERER_URL);
    if (url.protocol !== 'http:' || !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || url.username || url.password) {
      throw new UserError('ELECTRON_RENDERER_URL 必须是本机 HTTP 开发服务地址。');
    }
    devRendererUrl = url;
  }
  cspNonce = devRendererUrl ? process.env.GOALLEAD_DEV_CSP_NONCE ?? randomUUID() : randomUUID();
  if (isolatedProfile) {
    if (!isAbsolute(isolatedProfile)) throw new UserError('GOALLEAD_USER_DATA_DIR 必须是绝对路径。');
    await mkdir(isolatedProfile, { recursive: true, mode: 0o700 });
    app.setPath('userData', isolatedProfile);
  }
  if (!app.requestSingleInstanceLock()) { app.quit(); return; }
  app.on('second-instance', () => {
    if (windows.main && !windows.main.isDestroyed()) companion?.openMainWindow();
    else companion?.openMainWindow({ view: 'workbench' });
  });
  await app.whenReady();
  setupApplicationMenu();
  const logDirectory = join(app.getPath('userData'), 'logs');
  await mkdir(logDirectory, { recursive: true, mode: 0o700 });
  logger = createStructuredLogger({ service: 'main', destination: join(logDirectory, 'main.log') });
  logger.info('app.ready', { packaged: app.isPackaged });
  protocol.handle(scheme, loadAppResource);
  const dataDirectory = join(app.getPath('userData'), 'data');
  await mkdir(dataDirectory, { recursive: true, mode: 0o700 });
  appDirectories = { data: dataDirectory, logs: logDirectory };
  companion = new DualWindowController({
    directory: dataDirectory,
    screen: {
      getPrimaryWorkArea: () => screen.getPrimaryDisplay().workArea,
      getWorkAreaForBounds: bounds => screen.getDisplayMatching(bounds).workArea,
      getWorkAreaAtCursor: () => screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea,
    },
    shortcuts: {
      register: (accelerator, callback) => globalShortcut.register(accelerator, callback),
      unregister: accelerator => { globalShortcut.unregister(accelerator); },
    },
    onEnsureCompanionPanel: () => { void openCompanionWindow(); },
    onEnsureMainWindow: nav => { void openMainWindowInstance(nav ?? {}); },
    onVisibilityChanged: () => updateTrayMenu(),
    onHotkeyChanged: () => updateTrayMenu(),
  });
  await companion.load();
  const hotkeyState = companion.registerHotkey();
  if (hotkeyState.hotkeyConflict) {
    logger.warn('companion.hotkey.conflict', { hotkey: hotkeyState.hotkey });
  }
  agentRuntime = new PiHost({ directory: join(dataDirectory, 'pi'), hasActiveExecution: () => lead?.hasRunningRun() ?? false,
    onChange: () => { if (!closing && !closed) companion?.broadcastSync('agent'); },
    spawn: (marker, entry) => {
      const worker = entry === 'session' ? 'pi-session-worker.mjs' : 'pi-control-worker.mjs';
      const child = utilityProcess.fork(join(app.getAppPath(), 'dist', 'electron', worker), ['--goallead-agent', marker], {
        stdio: 'pipe', serviceName: entry === 'session' ? 'WALLA Agent Session' : 'WALLA Agent Runtime',
        env: { ...process.env, GOALLEAD_LOG_FILE: join(logDirectory, 'pi-worker.log') },
      });
      child.stdout?.resume(); child.stderr?.resume();
      return { send: message => child.postMessage(message), onMessage: listener => { child.on('message', listener); },
        onSpawn: listener => { child.once('spawn', () => { logger?.info('agent.spawn', { pid: child.pid }); if (child.pid) listener(child.pid); }); },
        onExit: listener => { child.once('exit', code => { logger?.info('agent.exit', { code }); listener(code); }); }, kill: () => { child.kill(); },
      };
    },
  });
  await agentRuntime.load();
  logger.info('agent.loaded');
  store = new Store(join(dataDirectory, TASK_DATABASE));
  lead = new Workbench({ store, agent: agentRuntime, directory: dataDirectory, settings: () => agentRuntime!.snapshot().settings,
    onChange: syncWorkspace,
    browser: directory => {
      if (!browserBridge) throw new UserError('浏览器桥接服务不可用。', 503);
      return new BrowserPeerSession(browserBridge, directory);
    },
  });
  await lead.recover();
  previousTasks = lead.workspace().tasks;
  logger.info('workspace.recovered');
  const resourceRoot = app.isPackaged && typeof process.resourcesPath === 'string' && process.resourcesPath
    ? process.resourcesPath
    : app.getAppPath();
  const extensionPath = join(resourceRoot, 'extensions', 'chromium');
  browserBridge = new BrowserBridgeServer({
    directory: dataDirectory,
    extensionPath,
    port: parseBridgePort(process.env.GOALLEAD_BRIDGE_PORT),
  });
  try {
    const bridgePort = await browserBridge.start();
    logger.info('browser_bridge.started', { port: bridgePort });
  } catch (error) {
    logger.warn('browser_bridge.start.failed', {
      errorName: error instanceof Error ? error.name : typeof error,
      message: error instanceof Error ? error.message : String(error),
    });
  }
  browserBridge.onChange(() => { if (!closing && !closed) companion?.broadcastSync('browser'); });
  ready = true;
  await registerHandlers();
  await openCompanionWindow();
  await openMainWindowInstance();
  setupTray();
  displayChangeListener = () => { companion?.reclampToDisplay(); };
  screen.on?.('display-metrics-changed', displayChangeListener);
  screen.on?.('display-removed', displayChangeListener);
  resignActiveListener = () => {
    if (!closed && windows.companion && !windows.companion.isDestroyed() && !windows.companion.webContents.isDevToolsFocused?.()) {
      companion?.handleCompanionBlur();
    }
  };
  app.on('did-resign-active', resignActiveListener);
  // Restore the UI from cache first, then check configured providers in the background.
  void agentRuntime!.refresh({ force: false });
  app.on('activate', () => {
    if (closed) return;
    if (windows.main && !windows.main.isDestroyed()) companion?.openMainWindow();
    else companion?.openMainWindow({ view: 'workbench' });
  });
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
  app.on('before-quit', event => {
    if (closed) return;
    event.preventDefault();
    if (workspaceSyncTimer) clearTimeout(workspaceSyncTimer);
    workspaceSyncTimer = null;
    closing ??= (async () => {
      logger?.info('app.shutdown.start');
      ready = false;
      await lead?.shutdown();
      if (displayChangeListener) {
        screen.removeListener?.('display-metrics-changed', displayChangeListener);
        screen.removeListener?.('display-removed', displayChangeListener);
        displayChangeListener = null;
      }
      if (resignActiveListener) {
        app.removeListener?.('did-resign-active', resignActiveListener);
        resignActiveListener = null;
      }
      await companion?.dispose();
      tray?.destroy();
      tray = null;
      await agentRuntime?.shutdown();
      await browserBridge?.close();
      for (const channel of handlers) ipcMain.removeHandler(channel);
      handlers.clear();
      store?.close();
      logger?.info('app.shutdown.end');
      await logger?.flush();
      closed = true;
      // Let the native quit request unwind before reissuing it after a fast shutdown.
      setImmediate(() => app.quit());
    })().catch(error => {
      closing = null; ready = true;
      logger?.error('app.shutdown.failed', { errorName: error instanceof Error ? error.name : typeof error });
      dialog.showErrorBox('WALLA 退出尚未确认', error instanceof Error ? error.message : '退出失败，请重试。');
    });
    void closing;
  });
}

void start().catch(async error => {
  logger?.error('app.start.failed', { errorName: error instanceof Error ? error.name : typeof error });
  dialog.showErrorBox('WALLA 启动失败', error instanceof Error ? error.message : '无法启动本地应用。');
  await browserBridge?.close().catch(() => {});
  app.quit();
});
