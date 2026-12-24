import { join, resolve, sep } from 'node:path';
import { readFile } from 'node:fs/promises';
import { contentSecurityPolicy } from './csp.mjs';
import { IPC_EVENTS } from './ipc-manifest.ts';
import { MAIN_WINDOW_MIN_SIZE } from './window-topology.ts';
import type { CompanionPanelPort, DualWindowController, MainWindowPort } from './window-topology.ts';
import type { HostMenuItem, HostOs, HostTray, HostWindow } from './host-app.ts';

/** Everything the shell needs from `HostApp`: OS ports plus the live companion controller. */
export type WindowShellHost = {
  os: HostOs;
  scheme: string;
  /** Shared mutable window record; the shell fills it and `HostApp` keeps reading it. */
  windows: { companion: HostWindow | null; main: HostWindow | null };
  companion(): DualWindowController | null;
  cspNonce(): string;
  devRendererUrl(): URL | null;
  isAppUrl(url: string): boolean;
  isClosed(): boolean;
  isAppHidden(): boolean;
  warn(detail: Record<string, unknown>): void;
};

function createTrayBitmap(size: number) {
  const buffer = Buffer.alloc(size * size * 4);
  // 18 pt 模板图只保留银环的几道截面，颜色由菜单栏提供。
  for (const u of [-1, -0.5, 0, 0.5, 1]) {
    const cos = Math.cos(u * 0.59);
    const sin = Math.sin(u * 0.59);
    for (let i = 0; i < size * size; i++) {
      const x = (i % size + 0.5) - size / 2;
      const y = (Math.floor(i / size) + 0.5) - size / 2;
      const radius = Math.hypot((x * cos + y * sin) / (7 - u), (y * cos - x * sin) / (3.65 + u * 0.85));
      const opacity = Math.max(0, Math.min(1, 1.35 - Math.abs(radius - 1) * 5));
      const alpha = i * 4 + 3;
      buffer[alpha] = Math.max(buffer[alpha]!, Math.round(opacity * 255));
    }
  }
  return buffer;
}

/** Window, tray and application-menu construction: everything that talks to OS chrome lives here. */
export class WindowShell {
  #host: WindowShellHost;
  #tray: HostTray | null = null;

  constructor(host: WindowShellHost) {
    this.#host = host;
  }

  /** Serve packaged renderer assets behind the app scheme; the OS protocol handler delegates here. */
  async loadAppResource(request: Request): Promise<Response> {
    const scheme = this.#host.scheme;
    const url = new URL(request.url);
    if (url.protocol !== `${scheme}:` || url.host !== 'app' || !['GET', 'HEAD'].includes(request.method)) {
      return new Response('Not found', { status: 404 });
    }
    const types: Record<string, string> = {
      '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
      '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2',
    };
    let pathname: string;
    try { pathname = decodeURIComponent(url.pathname); } catch { return new Response('Not found', { status: 404 }); }
    const root = resolve(this.#host.os.app.getAppPath(), 'dist', 'renderer');
    const file = resolve(root, pathname.replace(/^\/+/, '') || 'index.html');
    const type = types[file.slice(file.lastIndexOf('.'))];
    if ((file !== root && !file.startsWith(`${root}${sep}`)) || !type) return new Response('Not found', { status: 404 });
    let content: Buffer;
    try { content = await readFile(file); } catch { return new Response('Not found', { status: 404 }); }
    return new Response(request.method === 'HEAD' ? null : new Uint8Array(content), { headers: {
      'Content-Type': type,
      'Content-Security-Policy': contentSecurityPolicy(this.#host.cspNonce()),
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'no-store',
    } });
  }

  createTrayIcon() {
    const { os } = this.#host;
    const size = 18;
    const icon = os.nativeImage.createFromBitmap(createTrayBitmap(size), { width: size, height: size });
    if (os.platform === 'darwin') icon.setTemplateImage?.(true);
    return icon;
  }

  summonCompanion() {
    if (!this.#host.isClosed()) this.#host.companion()?.summonCommand();
  }

  updateTrayMenu() {
    const companion = this.#host.companion();
    if (!this.#tray) return;
    const state = companion?.getState();
    const stealth = state?.stealth ?? false;
    const summonAccelerator = state && !state.hotkeyConflict && state.hotkey !== 'disabled' ? state.hotkey : undefined;
    this.#tray.setContextMenu(this.#host.os.menu.build([
      { label: '唤出灵动岛', ...(summonAccelerator ? { accelerator: summonAccelerator } : {}), click: () => this.summonCompanion() },
      { label: '回应方式', submenu: (['normal', 'focus', 'silent'] as const).map(responseMode => ({
        label: { normal: '正常', focus: '专注', silent: '静音' }[responseMode],
        type: 'radio', checked: (state?.responseMode ?? 'normal') === responseMode,
        click: () => { void companion?.setPreferences({ responseMode }).catch(() => this.updateTrayMenu()); },
      })) },
      { label: stealth ? '退出专注/投屏隐身' : '专注/投屏隐身', click: () => { void companion?.setStealth(!stealth); } },
      { type: 'separator' },
      { label: '退出 Wick', click: () => this.#host.os.app.quit() },
    ]));
  }

  setupApplicationMenu() {
    const { os } = this.#host;
    const isMac = os.platform === 'darwin';
    const viewSubmenu: HostMenuItem[] = [
      ...(!os.app.isPackaged
        ? [{ role: 'reload' }, { role: 'forceReload' }, { role: 'toggleDevTools' }, { type: 'separator' }]
        : []),
      { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' },
      { type: 'separator' }, { role: 'togglefullscreen' },
    ];
    const template: HostMenuItem[] = [
      ...(isMac ? [{
        label: 'Wick',
        submenu: [
          { role: 'about', label: '关于 Wick' },
          { type: 'separator' },
          { role: 'hide', label: '隐藏 Wick' },
          { role: 'hideOthers', label: '隐藏其他' },
          { role: 'unhide', label: '全部显示' },
          { type: 'separator' },
          { role: 'quit', label: '退出 Wick' },
        ],
      }] : []),
      { label: '编辑', submenu: [
        { role: 'undo' }, { role: 'redo' }, { type: 'separator' },
        { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' },
      ] },
      { label: '视图', submenu: viewSubmenu },
      { label: '窗口', submenu: [
        { role: 'minimize' },
        { role: 'close' },
      ] },
    ];
    os.menu.setApplicationMenu(os.menu.build(template));
  }

  setupTray() {
    const { os } = this.#host;
    try {
      this.#tray = os.createTray(this.createTrayIcon());
      this.#tray.setToolTip('Wick 桌面助手');
      this.updateTrayMenu();
      if (os.platform !== 'darwin') this.#tray.on('click', () => this.summonCompanion());
    } catch (error) {
      this.#host.warn({
        errorName: error instanceof Error ? error.name : typeof error,
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }

  configureWindow(appWindow: HostWindow) {
    const devRendererUrl = this.#host.devRendererUrl();
    if (devRendererUrl) {
      const origin = devRendererUrl.origin;
      appWindow.webContents.session?.webRequest.onHeadersReceived({ urls: [`${origin}/*`] }, (details, callback) => {
        const responseHeaders = { ...details.responseHeaders };
        if (details.url.startsWith(`${origin}/`)) {
          responseHeaders['Content-Security-Policy'] = [contentSecurityPolicy(this.#host.cspNonce(), origin)];
          responseHeaders['X-Content-Type-Options'] = ['nosniff'];
        }
        callback({ responseHeaders });
      });
    }
    appWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    appWindow.webContents.on('will-navigate', ((event: { preventDefault(): void }, destination: string) => {
      if (!this.#host.isAppUrl(destination)) event.preventDefault();
    }) as never);
  }

  windowUrl(role: 'companion' | 'main' | 'material') {
    const devRendererUrl = this.#host.devRendererUrl();
    const url = new URL(devRendererUrl?.href ?? `${this.#host.scheme}://app/index.html`);
    url.searchParams.set('window', role);
    return url.href;
  }

  webPreferences() {
    const { os } = this.#host;
    return {
      preload: join(os.app.getAppPath(), 'dist', 'electron', 'preload.cjs'),
      additionalArguments: [
        `--wick-csp-nonce=${this.#host.cspNonce()}`,
        `--wick-initial-theme=${this.#host.companion()?.getState().theme ?? 'dark'}`,
      ],
      nodeIntegration: false, contextIsolation: true, sandbox: true, webSecurity: true,
    };
  }

  async openCompanionWindow() {
    const { os, windows } = this.#host;
    const companion = this.#host.companion();
    if (!companion || windows.companion || this.#host.isClosed()) return;
    const appWindow = os.createWindow({
      ...companion.getInitialCompanionBounds(), title: '', frame: false, transparent: true,
      hasShadow: false, backgroundColor: '#00000000', enableLargerThanScreen: true, hiddenInMissionControl: true,
      alwaysOnTop: true, maximizable: false, fullscreenable: false, resizable: false, skipTaskbar: true, show: false,
      ...(os.platform === 'darwin' ? { type: 'panel' as const } : {}), webPreferences: this.webPreferences(),
    });
    windows.companion = appWindow;
    // Keep the overlay window untitled so macOS Dock's window list only lists the workbench.
    appWindow.setTitle?.('');
    appWindow.on('page-title-updated', event => {
      (event as unknown as { preventDefault(): void }).preventDefault();
    });
    appWindow.setAlwaysOnTop(true, 'status');
    appWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
    const port: CompanionPanelPort = {
      getBounds: () => appWindow.getBounds(), setBounds: bounds => appWindow.setBounds(bounds),
      showInactive: () => { if (!this.#host.isAppHidden()) appWindow.showInactive(); }, show: () => appWindow.show(),
      focus: () => {
        appWindow.moveTop();
        appWindow.focus();
        appWindow.webContents.focus();
      },
      releaseFocus: () => { if (appWindow.isFocused?.()) appWindow.blur?.(); },
      hide: () => appWindow.hide(), isVisible: () => appWindow.isVisible(), isDestroyed: () => appWindow.isDestroyed(),
      setIgnoreMouseEvents: (ignore, options) => appWindow.setIgnoreMouseEvents(ignore, options),
      sendEvent: event => { if (!appWindow.isDestroyed() && !appWindow.webContents.isDestroyed()) appWindow.webContents.send(IPC_EVENTS.companionEvent, event); },
    };
    this.configureWindow(appWindow);
    const handleBlur = () => {
      if (!appWindow.isDestroyed() && !appWindow.webContents.isDevToolsFocused()) companion.handleCompanionBlur();
    };
    appWindow.on('blur', handleBlur);
    appWindow.webContents.on('blur', handleBlur);
    appWindow.on('close', event => {
      if (!this.#host.isClosed()) {
        (event as unknown as { preventDefault(): void }).preventDefault();
        companion.handleSurface({ action: 'collapse' });
      }
    });
    appWindow.on('closed', () => { companion.detachCompanion(port); if (windows.companion === appWindow) windows.companion = null; });
    try {
      await appWindow.loadURL(this.windowUrl('companion'));
    } catch (error) {
      if (windows.companion === appWindow) windows.companion = null;
      companion.detachCompanion(port);
      if (!appWindow.isDestroyed()) appWindow.destroy?.();
      throw error;
    }
    appWindow.webContents.on?.('render-process-gone', () => {
      if (windows.companion === appWindow) windows.companion = null;
      companion.detachCompanion(port);
    });
    if (!appWindow.isDestroyed()) companion.attachCompanion(port);
  }

  async openMainWindowInstance(options: { focusMain?: boolean } = {}) {
    const { os, windows } = this.#host;
    const companion = this.#host.companion();
    if (!companion || windows.main || this.#host.isClosed()) return;
    const appWindow = os.createWindow({
      ...companion.getInitialMainBounds(), minWidth: MAIN_WINDOW_MIN_SIZE.width, minHeight: MAIN_WINDOW_MIN_SIZE.height,
      title: 'Wick', backgroundColor: companion.getState().theme === 'dark' ? '#101216' : '#F9FAFC',
      ...(os.platform === 'darwin' ? { titleBarStyle: 'hiddenInset' as const, trafficLightPosition: { x: 14, y: 14 } } : {}),
      maximizable: true, fullscreenable: true, resizable: true, show: false, webPreferences: this.webPreferences(),
    });
    windows.main = appWindow;
    let boundsTimer: ReturnType<typeof setTimeout> | null = null;
    const scheduleBoundsSave = () => {
      if (appWindow.isDestroyed() || appWindow.isMinimized() || appWindow.isMaximized()) return;
      if (boundsTimer) clearTimeout(boundsTimer);
      boundsTimer = setTimeout(() => {
        boundsTimer = null;
        if (!appWindow.isDestroyed() && !appWindow.isMinimized() && !appWindow.isMaximized()) {
          void companion.setMainBounds(appWindow.getBounds()).catch(() => {});
        }
      }, 300);
    };
    const port: MainWindowPort = {
      show: () => appWindow.show(), hide: () => appWindow.hide(), focus: () => appWindow.focus(),
      isMinimized: () => appWindow.isMinimized(), restore: () => appWindow.restore(), isDestroyed: () => appWindow.isDestroyed(),
      sendEvent: event => { if (!appWindow.isDestroyed() && !appWindow.webContents.isDestroyed()) appWindow.webContents.send(IPC_EVENTS.companionEvent, event); },
    };
    this.configureWindow(appWindow);
    const handleMainBlur = () => { companion.handleMainBlur(); };
    appWindow.on('focus', () => { companion.handleMainFocus(); });
    appWindow.on('blur', handleMainBlur);
    appWindow.on('hide', handleMainBlur);
    appWindow.on('minimize', handleMainBlur);
    appWindow.on('resize', scheduleBoundsSave);
    appWindow.on('move', scheduleBoundsSave);
    appWindow.on('close', event => {
      if (companion.handleMainCloseRequested({ quitting: this.#host.isClosed() }).preventDefault) {
        (event as unknown as { preventDefault(): void }).preventDefault();
      }
    });
    appWindow.on('closed', () => {
      if (boundsTimer) clearTimeout(boundsTimer);
      boundsTimer = null;
      companion.detachMain(port);
      if (windows.main === appWindow) windows.main = null;
    });
    try {
      await appWindow.loadURL(this.windowUrl('main'));
    } catch (error) {
      if (windows.main === appWindow) windows.main = null;
      companion.detachMain(port);
      if (!appWindow.isDestroyed()) appWindow.destroy?.();
      throw error;
    }
    appWindow.webContents.on?.('render-process-gone', () => {
      if (boundsTimer) clearTimeout(boundsTimer);
      boundsTimer = null;
      if (windows.main === appWindow) windows.main = null;
      companion.detachMain(port);
      // A crashed workbench must hand the island back to click-through instead of trapping clicks.
      companion.handleMainBlur();
    });
    if (!appWindow.isDestroyed()) {
      companion.attachMain(port);
      if (options.focusMain) appWindow.show();
      else appWindow.showInactive();
      // Cold start must not steal focus; only an explicit open request focuses the main window.
      if (options.focusMain) appWindow.focus();
    }
  }

  dispose() {
    this.#tray?.destroy();
    this.#tray = null;
  }
}
