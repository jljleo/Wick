import { app, BrowserWindow, dialog, ipcMain, protocol, shell, utilityProcess } from 'electron';
import type { IpcMainInvokeEvent } from 'electron';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile } from 'node:fs/promises';
import { join, isAbsolute, resolve, sep } from 'node:path';
import { z } from 'zod';
import { projectId, UserError, userAnswerSchema } from '../domain.ts';
import { Store } from '../store.ts';
import { Workbench } from '../workbench.ts';
import { PiHost } from '../pi-host.ts';
import { piModelSelectionSchema, piSettingsSchema } from '../pi-contract.ts';
import type { BridgeResult } from './contract.ts';
import { agentDefinitionInputSchema, usageFilterSchema } from '../workspace-contract.ts';
import { createStructuredLogger } from '../logging.ts';
import type { StructuredLogger } from '../logging.ts';

const scheme = 'goallead';
protocol.registerSchemesAsPrivileged([{ scheme, privileges: { standard: true, secure: true } }]);

const empty = z.undefined().optional();
const idInput = z.object({ id: z.uuid() }).strict();
const handlers = new Set<string>();
const choices = new Map<string, { path: string; expiresAt: number }>();
let window: BrowserWindow | null = null;
let lead: Workbench | null = null;
let store: Store | null = null;
let agentRuntime: PiHost | null = null;
let ready = false;
let closing: Promise<void> | null = null;
let closed = false;
let logger: StructuredLogger | null = null;
let devRendererUrl: URL | null = null;

function isAppUrl(value: string) {
  const url = new URL(value);
  return devRendererUrl ? url.origin === devRendererUrl.origin : url.protocol === `${scheme}:` && url.host === 'app';
}

function trusted(event: IpcMainInvokeEvent) {
  const frame = event.senderFrame;
  if (!window || event.sender !== window.webContents || frame !== window.webContents.mainFrame) throw new UserError('拒绝来自未授权窗口或 frame 的请求。', 403);
  if (!isAppUrl(frame.url)) throw new UserError('拒绝来自非本地应用页面的请求。', 403);
}

function register<T>(channel: string, schema: z.ZodType<T>, operation: (input: T) => unknown | Promise<unknown>) {
  ipcMain.handle(channel, async (event, raw): Promise<BridgeResult<unknown>> => {
    const requestId = randomUUID();
    const startedAt = Date.now();
    const log = channel.endsWith(':get') || channel === 'agent:get' ? logger?.debug : logger?.info;
    log?.('ipc.start', { channel, requestId });
    try {
      trusted(event);
      if (!ready) throw new UserError(closed ? 'GoalLead 正在退出。' : 'GoalLead 正在恢复，请稍候。', 503);
      const value = await operation(schema.parse(raw));
      log?.('ipc.end', { channel, requestId, durationMs: Date.now() - startedAt, ok: true });
      return { ok: true, value };
    } catch (error) {
      const message = error instanceof z.ZodError ? '输入格式无效，请检查后重试。' : error instanceof Error ? error.message : '请求失败。';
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
  if (!lead || !agentRuntime) throw new Error('应用服务尚未创建。');
  const runtimeIdle = () => { if (agentRuntime!.snapshot().locked) throw new UserError('任务、设置或认证进行中，请完成后重试。', 409); };
  register('agent:get', empty, () => agentRuntime!.snapshot());
  register('agent:model', piSettingsSchema, input => { runtimeIdle(); return agentRuntime!.configure(input); });
  register('providers:refresh', empty, () => { runtimeIdle(); return agentRuntime!.refresh(); });
  register('providers:connect', z.object({ provider: z.string().min(1).max(160), authType: z.enum(['api_key', 'oauth']) }).strict(), input => { runtimeIdle(); return agentRuntime!.startLogin(input.provider, input.authType); });
  register('providers:reply', z.object({ value: z.string().max(16000) }).strict(), input => agentRuntime!.replyLogin(input.value));
  register('providers:cancel', empty, () => agentRuntime!.cancelLogin());
  register('providers:dismiss', empty, () => agentRuntime!.dismissAuth());
  register('providers:disconnect', z.object({ provider: z.string().min(1).max(160) }).strict(), input => { runtimeIdle(); return agentRuntime!.disconnect(input.provider); });
  register('providers:open', z.object({ provider: z.string().min(1).max(160) }).strict(), async input => {
    const state = agentRuntime!.snapshot();
    const auth = state.auth;
    if (auth.state !== 'running' || !auth.url || state.authProvider !== input.provider) throw new UserError('暂无该供应商的验证链接。');
    const url = new URL(auth.url);
    if (url.protocol !== 'https:' || url.username || url.password) throw new UserError('验证链接无效。');
    await shell.openExternal(url.href);
  });
  register('projects:list', empty, () => lead!.list());
  register('workspace:get', empty, () => lead!.workspace());
  register('project:choose', empty, async () => {
    const result = await dialog.showOpenDialog(window!, { title: '选择本机项目目录', properties: ['openDirectory'] });
    if (result.canceled || !result.filePaths[0]) return null;
    const selectionId = randomUUID();
    choices.set(selectionId, { path: result.filePaths[0], expiresAt: Date.now() + 5 * 60_000 });
    return { selectionId, path: result.filePaths[0] };
  });
  register('project:add', z.object({ selectionId: z.uuid(), name: z.string().trim().max(120).optional() }).strict(), input => {
    const selected = choices.get(input.selectionId);
    choices.delete(input.selectionId);
    if (!selected || selected.expiresAt < Date.now()) throw new UserError('目录选择已过期，请重新选择。', 409);
    return lead!.addProject({ path: selected.path, name: input.name });
  });
  register('project:delete', idInput, input => lead!.deleteProject(projectId.parse(input.id)));
  const taskInput = z.object({ taskId: z.uuid() }).strict();
  const participantInput = taskInput.extend({ sessionId: z.uuid() });
  register('tasks:create', z.object({ projectId: z.uuid(), title: z.string().trim().min(1).max(160), model: piModelSelectionSchema.optional() }).strict(),
    input => lead!.createTask({ ...input, projectId: projectId.parse(input.projectId) }));
  register('tasks:get', taskInput, input => lead!.getTask(input.taskId));
  register('tasks:join', taskInput.extend({ definitionId: z.uuid() }), input => lead!.addTaskAgent(input));
  register('tasks:send', taskInput.extend({ sessionId: z.uuid().optional(), text: z.string().trim().min(1).max(20000) }), input => lead!.sendTaskMessage(input));
  register('tasks:pause', taskInput, input => lead!.pauseTask(input.taskId));
  register('tasks:cancel', taskInput, input => lead!.cancelTask(input.taskId));
  register('tasks:exit', taskInput, input => lead!.exitTask(input.taskId));
  register('tasks:delete', taskInput, input => lead!.deleteTask(input.taskId));
  register('tasks:intervene', taskInput.extend({ sessionId: z.uuid().optional(), text: z.string().trim().min(1).max(4000) }), input => lead!.interveneTask(input));
  register('tasks:plan', participantInput.extend({ planId: z.uuid(), revision: z.number().int().min(1), accepted: z.boolean() }), input => lead!.answerTaskPlan(input));
  register('tasks:answer', participantInput.extend({ requestId: z.uuid(), answer: userAnswerSchema }), input => lead!.answerTaskRequest(input));
  register('tasks:screenshot', participantInput.extend({ eventId: z.number().int().positive(), path: z.string().min(1).max(1000) }), input => lead!.taskScreenshot(input));
  register('usage:get', usageFilterSchema, input => store!.workspace.usage(input));
  register('diagnostics:renderer', z.object({
    event: z.enum(['renderer.error', 'renderer.unhandledrejection']),
    errorName: z.string().max(80).optional(),
  }).strict(), input => {
    logger?.warn('renderer.event', { event: input.event, errorName: input.errorName });
  });
  register('definitions:save', agentDefinitionInputSchema.extend({ id: z.uuid().optional() }), input => lead!.saveAgentDefinition(input));
  register('definitions:archive', z.object({ id: z.uuid(), archived: z.boolean() }).strict(), input => lead!.archiveAgentDefinition(input.id, input.archived));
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
    'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-store',
  } });
}

async function openWindow() {
  window = new BrowserWindow({
    width: 1500, height: 960, minWidth: 1024, minHeight: 720,
    title: 'GoalLead',
    webPreferences: {
      preload: join(app.getAppPath(), 'dist', 'electron', 'preload.cjs'),
      nodeIntegration: false, contextIsolation: true, sandbox: true, webSecurity: true,
    },
  });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event, destination) => {
    if (!isAppUrl(destination)) event.preventDefault();
  });
  window.on('closed', () => { window = null; });
  await window.loadURL(devRendererUrl?.href ?? `${scheme}://app/index.html`);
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
  agentRuntime = new PiHost({ directory: join(dataDirectory, 'pi'), browserProject: app.isPackaged ? process.resourcesPath : app.getAppPath(), busy: () => lead?.isBusy() ?? false,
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
  store = new Store(join(dataDirectory, 'goallead.sqlite'));
  lead = new Workbench({ store, agent: agentRuntime, directory: dataDirectory, settings: () => agentRuntime!.snapshot().settings });
  await lead.recover();
  logger.info('workspace.recovered');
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
      await agentRuntime?.shutdown();
      for (const channel of handlers) ipcMain.removeHandler(channel);
      handlers.clear();
      store?.close();
      logger?.info('app.shutdown.end');
      await logger?.flush();
      closed = true;
      app.quit();
    })().catch(error => {
      closing = null; ready = true;
      logger?.error('app.shutdown.failed', { errorName: error instanceof Error ? error.name : typeof error });
      dialog.showErrorBox('Agent 退出尚未确认', error instanceof Error ? error.message : '退出失败，请重试。');
    });
    void closing;
  });
}

void start().catch(error => {
  logger?.error('app.start.failed', { errorName: error instanceof Error ? error.name : typeof error });
  dialog.showErrorBox('GoalLead 启动失败', error instanceof Error ? error.message : '无法启动本地应用。');
  app.quit();
});
