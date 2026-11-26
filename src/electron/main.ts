import { app, BrowserWindow, dialog, ipcMain, protocol, shell, utilityProcess } from 'electron';
import type { IpcMainInvokeEvent, WebContents } from 'electron';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile } from 'node:fs/promises';
import { join, isAbsolute, resolve, sep } from 'node:path';
import { z } from 'zod';
import { UserError } from '../domain.ts';
import { Store, TASK_DATABASE } from '../store.ts';
import { Workbench } from '../workbench.ts';
import { PiHost } from '../pi-host.ts';
import type { BridgeResult } from './contract.ts';
import { createStructuredLogger } from '../logging.ts';
import type { StructuredLogger } from '../logging.ts';
import { registerIpcActions, type IpcCallContext } from './ipc-actions.ts';
import { IPC_CHANNELS, IPC_EVENTS, type IpcMethod } from './ipc-channels.ts';
import { contentSecurityPolicy } from './csp.mjs';
import { DEFAULT_BRIDGE_PORT } from '../browser-bridge-contract.ts';
import { BrowserBridgeServer } from '../browser-bridge.ts';
import { BrowserPeerSession } from '../browser-peer.ts';
import { LiveViewHub, type LiveViewSink } from '../live-view.ts';

const scheme = 'goallead';
protocol.registerSchemesAsPrivileged([{ scheme, privileges: { standard: true, secure: true } }]);

const handlers = new Set<string>();
let window: BrowserWindow | null = null;
let lead: Workbench | null = null;
let liveView: LiveViewHub | null = null;
let store: Store | null = null;
let agentRuntime: PiHost | null = null;
let browserBridge: BrowserBridgeServer | null = null;
let ready = false;
let closing: Promise<void> | null = null;
let closed = false;
let logger: StructuredLogger | null = null;
let devRendererUrl: URL | null = null;
let cspNonce = '';

function isAppUrl(value: string) {
  const url = new URL(value);
  return devRendererUrl ? url.origin === devRendererUrl.origin : url.protocol === `${scheme}:` && url.host === 'app';
}

function trusted(event: IpcMainInvokeEvent) {
  const frame = event.senderFrame;
  if (!window || event.sender !== window.webContents || frame !== window.webContents.mainFrame) throw new UserError('拒绝来自未授权窗口或 frame 的请求。', 403);
  if (!isAppUrl(frame.url)) throw new UserError('拒绝来自非本地应用页面的请求。', 403);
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

function webContentsSink(sender: WebContents): LiveViewSink {
  return {
    id: sender.id,
    isDestroyed: () => sender.isDestroyed(),
    send: payload => {
      if (!sender.isDestroyed()) sender.send(IPC_EVENTS.liveView, payload);
    },
    onceDestroyed: listener => {
      sender.once('destroyed', listener);
    },
  };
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
  operation: (input: T, context: IpcCallContext) => unknown | Promise<unknown>,
) {
  const channel = IPC_CHANNELS[method];
  ipcMain.handle(channel, async (event, raw): Promise<BridgeResult<unknown>> => {
    const requestId = randomUUID();
    const startedAt = Date.now();
    const log = channel.endsWith(':get') || channel === 'agent:get' || channel === 'browser:tree' ? logger?.debug : logger?.info;
    log?.('ipc.start', { channel, requestId });
    try {
      trusted(event);
      if (!ready) throw new UserError(closed ? 'CodeLead 正在退出。' : 'CodeLead 正在恢复，请稍候。', 503);
      const value = await operation(schema.parse(raw), { sink: () => webContentsSink(event.sender) });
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
  if (!lead || !liveView || !agentRuntime || !store || !browserBridge) throw new Error('应用服务尚未创建。');
  registerIpcActions(register, {
    lead,
    liveView,
    store,
    agentRuntime,
    browserBridge,
    openExternal: url => shell.openExternal(url),
    reportRendererEvent: (event, errorName) => {
      logger?.warn('renderer.event', { event, errorName });
    },
  });
  register('revealBrowserExtension', z.undefined().optional(), () => {
    shell.showItemInFolder(browserBridge!.getBridgeInfo().extensionPath);
  });
  register('toggleMaximize', z.undefined().optional(), () => {
    if (!window) throw new UserError('窗口尚未就绪。', 503);
    if (window.isMaximized()) {
      window.unmaximize();
      return false;
    }
    window.maximize();
    return true;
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

async function openWindow() {
  cspNonce = devRendererUrl ? process.env.GOALLEAD_DEV_CSP_NONCE ?? randomUUID() : randomUUID();
  const appWindow = new BrowserWindow({
    width: 1500, height: 960, minWidth: 390, minHeight: 610,
    title: 'CodeLead',
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    trafficLightPosition: process.platform === 'darwin' ? { x: 18, y: 17 } : undefined,
    webPreferences: {
      preload: join(app.getAppPath(), 'dist', 'electron', 'preload.cjs'),
      additionalArguments: [`--goallead-csp-nonce=${cspNonce}`],
      nodeIntegration: false, contextIsolation: true, sandbox: true, webSecurity: true,
    },
  });
  window = appWindow;
  appWindow.maximize();
  if (devRendererUrl) {
    const origin = devRendererUrl.origin;
    appWindow.webContents.session.webRequest.onHeadersReceived(
      { urls: [`${origin}/*`] },
      (details, callback) => {
        const responseHeaders = { ...details.responseHeaders };
        if (details.url.startsWith(`${origin}/`)) {
          responseHeaders['Content-Security-Policy'] = [contentSecurityPolicy(cspNonce, origin)];
          responseHeaders['X-Content-Type-Options'] = ['nosniff'];
        }
        callback({ responseHeaders });
      },
    );
  }
  const positionTrafficLights = () => {
    if (process.platform === 'darwin') appWindow.setWindowButtonPosition({ x: appWindow.getBounds().width <= 830 ? 8 : 18, y: 17 });
  };
  appWindow.on('resize', positionTrafficLights);
  appWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  appWindow.webContents.on('will-navigate', (event, destination) => {
    if (!isAppUrl(destination)) event.preventDefault();
  });
  appWindow.on('closed', () => { window = null; });
  await appWindow.loadURL(devRendererUrl?.href ?? `${scheme}://app/index.html`);
  logger?.info('window.opened');
}

async function start() {
  app.setName('GoalLead');
  if (!app.isPackaged && process.env.ELECTRON_RENDERER_URL) {
    const url = new URL(process.env.ELECTRON_RENDERER_URL);
    if (url.protocol !== 'http:' || !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || url.username || url.password) {
      throw new UserError('ELECTRON_RENDERER_URL 必须是本机 HTTP 开发服务地址。');
    }
    devRendererUrl = url;
  }
  const isolatedProfile = process.env.GOALLEAD_USER_DATA_DIR;
  if (isolatedProfile) {
    if (!isAbsolute(isolatedProfile)) throw new UserError('GOALLEAD_USER_DATA_DIR 必须是绝对路径。');
    await mkdir(isolatedProfile, { recursive: true, mode: 0o700 });
    app.setPath('userData', isolatedProfile);
  }
  if (!app.requestSingleInstanceLock()) { app.quit(); return; }
  app.on('second-instance', () => { if (window) { if (window.isMinimized()) window.restore(); window.focus(); } });
  await app.whenReady();
  const logDirectory = join(app.getPath('userData'), 'logs');
  await mkdir(logDirectory, { recursive: true, mode: 0o700 });
  logger = createStructuredLogger({ service: 'main', destination: join(logDirectory, 'main.log') });
  logger.info('app.ready', { packaged: app.isPackaged });
  protocol.handle(scheme, loadAppResource);
  const dataDirectory = join(app.getPath('userData'), 'data');
  await mkdir(dataDirectory, { recursive: true, mode: 0o700 });
  agentRuntime = new PiHost({ directory: join(dataDirectory, 'pi'), busy: () => lead?.isBusy() ?? false,
    spawn: marker => {
      const child = utilityProcess.fork(join(app.getAppPath(), 'dist', 'electron', 'pi-worker.mjs'), ['--goallead-agent', marker], {
        stdio: 'pipe', serviceName: 'GoalLead Agent Runtime',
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
    browser: directory => {
      if (!browserBridge) throw new UserError('浏览器桥接服务不可用。', 503);
      return new BrowserPeerSession(browserBridge, directory);
    },
  });
  liveView = new LiveViewHub(lead);
  await lead.recover();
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
  ready = true;
  await registerHandlers();
  await openWindow();
  // Restore the UI from cache first, then check configured providers in the background.
  void agentRuntime!.refresh({ force: false });
  app.on('activate', () => { if (!window && !closed) void openWindow(); });
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
  app.on('before-quit', event => {
    if (closed) return;
    event.preventDefault();
    closing ??= (async () => {
      logger?.info('app.shutdown.start');
      ready = false;
      await lead?.shutdown();
      liveView?.close();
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
      dialog.showErrorBox('Agent 退出尚未确认', error instanceof Error ? error.message : '退出失败，请重试。');
    });
    void closing;
  });
}

void start().catch(async error => {
  logger?.error('app.start.failed', { errorName: error instanceof Error ? error.name : typeof error });
  dialog.showErrorBox('CodeLead 启动失败', error instanceof Error ? error.message : '无法启动本地应用。');
  await browserBridge?.close().catch(() => {});
  app.quit();
});
