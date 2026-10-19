import { app, BrowserWindow, dialog, ipcMain, protocol, shell, utilityProcess } from 'electron';
import type { IpcMainInvokeEvent } from 'electron';
import { randomUUID } from 'node:crypto';
import { copyFile, lstat, mkdir, readFile, readdir, stat } from 'node:fs/promises';
import { join, isAbsolute } from 'node:path';
import { z } from 'zod';
import { extractDocument } from '../documents.ts';
import { projectId, taskId, UserError } from '../domain.ts';
import { source } from '../repository.ts';
import { Store } from '../store.ts';
import { Workbench } from '../workbench.ts';
import { PiHost } from '../pi-host.ts';
import { piSettingsSchema } from '../pi-contract.ts';
import type { BridgeResult } from './contract.ts';

const scheme = 'codelead';
protocol.registerSchemesAsPrivileged([{ scheme, privileges: { standard: true, secure: true } }]);

const channels = {
  status: 'status:get', choose: 'project:choose', add: 'project:add',
  project: 'project:get', events: 'events:get', source: 'source:get', analyze: 'analysis:start',
  execute: 'task:execute', accept: 'task:accept', memory: 'memory:confirm', document: 'document:import', cancel: 'run:cancel',
} as const;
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

function trusted(event: IpcMainInvokeEvent) {
  const frame = event.senderFrame;
  if (!window || event.sender !== window.webContents || frame !== window.webContents.mainFrame) throw new UserError('拒绝来自未授权窗口或 frame 的请求。', 403);
  const url = new URL(frame.url);
  if (url.protocol !== `${scheme}:` || url.host !== 'app') throw new UserError('拒绝来自非本地应用页面的请求。', 403);
}

function register<T>(channel: string, schema: z.ZodType<T>, operation: (input: T) => unknown | Promise<unknown>) {
  ipcMain.handle(channel, async (event, raw): Promise<BridgeResult<unknown>> => {
    try {
      trusted(event);
      if (!ready) throw new UserError(closed ? 'CodeLead 正在退出。' : 'CodeLead 正在恢复，请稍候。', 503);
      return { ok: true, value: await operation(schema.parse(raw)) };
    } catch (error) {
      const message = error instanceof z.ZodError ? '输入格式无效，请检查后重试。' : error instanceof Error ? error.message : '请求失败。';
      const code = error instanceof UserError ? `CODELEAD_${error.status}` : error instanceof z.ZodError ? 'INVALID_INPUT' : 'INTERNAL_ERROR';
      return { ok: false, error: { code, message } };
    }
  });
  handlers.add(channel);
}

async function registerHandlers() {
  if (!lead || !store || !agentRuntime) throw new Error('应用服务尚未创建。');
  register(channels.status, empty, () => ({ projects: lead!.list() }));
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
  register(channels.choose, empty, async () => {
    const result = await dialog.showOpenDialog(window!, { title: '选择本地 Git 仓库', properties: ['openDirectory'] });
    if (result.canceled || !result.filePaths[0]) return null;
    const selectionId = randomUUID();
    choices.set(selectionId, { path: result.filePaths[0], expiresAt: Date.now() + 5 * 60_000 });
    return { selectionId, path: result.filePaths[0] };
  });
  register(channels.add, z.object({ selectionId: z.uuid(), name: z.string().trim().max(120).optional() }).strict(), async input => {
    const selected = choices.get(input.selectionId);
    choices.delete(input.selectionId);
    if (!selected || selected.expiresAt < Date.now()) throw new UserError('目录选择已过期，请重新选择。', 409);
    return lead!.addProject({ path: selected.path, name: input.name });
  });
  register(channels.project, idInput, input => lead!.inspectFresh(projectId.parse(input.id)));
  register(channels.events, z.object({ id: z.uuid(), after: z.number().int().min(0) }).strict(), input => lead!.events(projectId.parse(input.id), input.after));
  register(channels.source, z.object({ id: z.uuid(), path: z.string().min(1).max(4000), start: z.number().int().min(1), end: z.number().int().min(1) }).strict(), async input => source(lead!.inspect(projectId.parse(input.id)), input.path, input.start, input.end));
  register(channels.analyze, z.object({ id: z.uuid(), text: z.string().trim().min(1).max(20000), intent: z.enum(['plan', 'ask']) }).strict(), input => {
    agentRuntime!.assertRunnable(); return lead!.analyze({ id: projectId.parse(input.id), text: input.text, intent: input.intent });
  });
  register(channels.execute, z.object({ id: z.uuid(), task: z.uuid(), version: z.uuid() }).strict(), input => {
    agentRuntime!.assertRunnable(); return lead!.execute({ id: projectId.parse(input.id), task: taskId.parse(input.task), version: input.version });
  });
  register(channels.accept, z.object({ id: z.uuid(), task: z.uuid() }).strict(), input => lead!.accept(projectId.parse(input.id), taskId.parse(input.task)));
  register(channels.memory, z.object({ id: z.uuid(), memoryId: z.uuid() }).strict(), input => lead!.confirmMemory(projectId.parse(input.id), input.memoryId));
  register(channels.document, idInput, async input => {
    const result = await dialog.showOpenDialog(window!, { title: '导入项目文档', properties: ['openFile'], filters: [{ name: '支持的文档', extensions: ['md', 'markdown', 'txt', 'docx', 'pdf'] }] });
    if (result.canceled || !result.filePaths[0]) return null;
    const file = result.filePaths[0];
    const metadata = await stat(file);
    if (metadata.size > 8 * 1024 * 1024) throw new UserError('文档需小于 8 MB。');
    const content = await readFile(file);
    return lead!.addDocument(projectId.parse(input.id), await extractDocument(file.split(/[\\/]/).at(-1)!, content, join(app.getPath('userData'), 'imports')));
  });
  register(channels.cancel, idInput, input => { lead!.cancel(projectId.parse(input.id)); return { stopping: true }; });
}

async function loadAppResource(request: Request): Promise<Response> {
  const url = new URL(request.url);
  if (url.protocol !== `${scheme}:` || url.host !== 'app' || !['GET', 'HEAD'].includes(request.method)) return new Response('Not found', { status: 404 });
  const files: Record<string, { name: string; type: string }> = {
    '/': { name: 'index.html', type: 'text/html; charset=utf-8' },
    '/index.html': { name: 'index.html', type: 'text/html; charset=utf-8' },
    '/app.js': { name: 'app.js', type: 'text/javascript; charset=utf-8' },
    '/settings.js': { name: 'settings.js', type: 'text/javascript; charset=utf-8' },
    '/provider-list.js': { name: 'provider-list.js', type: 'text/javascript; charset=utf-8' },
    '/style.css': { name: 'style.css', type: 'text/css; charset=utf-8' },
    '/favicon.svg': { name: 'favicon.svg', type: 'image/svg+xml' },
  };
  const asset = files[url.pathname];
  if (!asset) return new Response('Not found', { status: 404 });
  const content = await readFile(join(app.getAppPath(), 'dist', 'renderer', asset.name));
  return new Response(request.method === 'HEAD' ? null : content, { headers: {
    'Content-Type': asset.type,
    'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-store',
  } });
}

async function openWindow() {
  window = new BrowserWindow({
    width: 1500, height: 960, minWidth: 1024, minHeight: 720,
    title: 'CodeLead',
    webPreferences: {
      preload: join(app.getAppPath(), 'dist', 'electron', 'preload.cjs'),
      nodeIntegration: false, contextIsolation: true, sandbox: true, webSecurity: true,
    },
  });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event, destination) => {
    const url = new URL(destination);
    if (url.protocol !== `${scheme}:` || url.host !== 'app') event.preventDefault();
  });
  window.on('closed', () => { window = null; });
  await window.loadURL(`${scheme}://app/index.html`);
}

async function start() {
  app.setName('CodeLead');
  const isolatedProfile = process.env.CODELEAD_USER_DATA_DIR;
  if (isolatedProfile) {
    if (!isAbsolute(isolatedProfile)) throw new UserError('CODELEAD_USER_DATA_DIR 必须是绝对路径。');
    await mkdir(isolatedProfile, { recursive: true, mode: 0o700 });
    app.setPath('userData', isolatedProfile);
  }
  if (!app.requestSingleInstanceLock()) { app.quit(); return; }
  app.on('second-instance', () => { if (window) { if (window.isMinimized()) window.restore(); window.focus(); } });
  await app.whenReady();
  protocol.handle(scheme, loadAppResource);
  const dataDirectory = join(app.getPath('userData'), 'data');
  await mkdir(dataDirectory, { recursive: true, mode: 0o700 });
  const legacyDirectory = join(app.getAppPath(), '.codelead');
  const database = join(dataDirectory, 'codelead.sqlite');
  const legacyDatabase = join(legacyDirectory, 'codelead.sqlite');
  const existingDatabase = await stat(database).then(() => true, () => false);
  const hasLegacyData = await stat(legacyDatabase).then(() => true, () => false);
  if (!isolatedProfile && !existingDatabase && hasLegacyData) {
    const lockDirectory = join(legacyDirectory, 'server.lock');
    const hasLegacyLock = await stat(lockDirectory).then(info => info.isDirectory(), () => false);
    if (hasLegacyLock) {
      const legacyPid = Number(await readFile(join(lockDirectory, 'pid'), 'utf8').catch(() => '0'));
      if (!Number.isSafeInteger(legacyPid) || legacyPid <= 0) throw new UserError('旧原型数据锁无法确认，请先检查旧服务状态。');
      try {
        process.kill(legacyPid, 0);
        throw new UserError(`旧原型服务仍在运行（PID ${legacyPid}）。请先关闭它，再重新启动 CodeLead 迁移项目记录。`);
      } catch (error) {
        if (error instanceof UserError) throw error;
        if (!error || typeof error !== 'object' || !('code' in error) || error.code !== 'ESRCH') throw new UserError('无法确认旧原型服务已停止，请先检查旧服务状态。');
      }
    }
    const choice = await dialog.showMessageBox({
      type: 'question', title: '迁移 CodeLead 项目记录',
      message: '发现浏览器原型保存的项目与执行记录。',
      detail: '可以将本机数据库、导入文档和运行记录复制到桌面应用数据目录。原目录会保留；已有桌面数据不会被覆盖。',
      buttons: ['迁移旧记录', '开始空白项目', '退出'], defaultId: 0, cancelId: 2,
    });
    if (choice.response === 2) { app.quit(); return; }
    if (choice.response === 0) {
      const copyTree = async (from: string, to: string) => {
        const info = await lstat(from);
        if (info.isSymbolicLink()) throw new UserError('旧数据目录包含符号链接，迁移已停止。');
        if (info.isDirectory()) {
          await mkdir(to, { recursive: true, mode: 0o700 });
          for (const entry of await readdir(from)) await copyTree(join(from, entry), join(to, entry));
        } else if (info.isFile()) await copyFile(from, to, 1);
        else throw new UserError('旧数据目录包含不支持的文件类型，迁移已停止。');
      };
      for (const name of await readdir(legacyDirectory)) {
        if (name === 'server.lock' || name === 'server.log') continue;
        await copyTree(join(legacyDirectory, name), join(dataDirectory, name));
      }
    }
  }
  store = new Store(join(dataDirectory, 'codelead.sqlite'));
  agentRuntime = new PiHost({ directory: join(dataDirectory, 'pi'), busy: () => lead?.isBusy() ?? false,
    approveCommand: async (command, cwd, signal) => {
      if (!window || signal.aborted) return false;
      const result = await dialog.showMessageBox(window, { type: 'warning', title: '批准运行仓库命令', signal,
        message: 'Agent 请求在本机运行一条命令。',
        detail: `工作目录：${cwd}\n\n${command.slice(0, 12000)}\n\n命令以当前用户权限运行，可能访问本机文件。仅批准你确认安全且符合计划范围的命令。`,
        buttons: ['拒绝', '允许本次'], defaultId: 0, cancelId: 0,
      });
      return !signal.aborted && result.response === 1;
    },
    spawn: marker => {
      const child = utilityProcess.fork(join(app.getAppPath(), 'dist', 'electron', 'pi-worker.mjs'), ['--codelead-agent', marker], { stdio: 'pipe', serviceName: 'CodeLead Agent Runtime' });
      child.stdout?.resume(); child.stderr?.resume();
      return { send: message => child.postMessage(message), onMessage: listener => { child.on('message', listener); },
        onSpawn: listener => { child.once('spawn', () => { if (child.pid) listener(child.pid); }); },
        onExit: listener => { child.once('exit', listener); }, kill: () => { child.kill(); },
      };
    },
  });
  await agentRuntime.load();
  lead = new Workbench({ store, agent: agentRuntime, directory: dataDirectory });
  await lead.recover();
  ready = true;
  await registerHandlers();
  await openWindow();
  app.on('activate', () => { if (!window && !closed) void openWindow(); });
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
  app.on('before-quit', event => {
    if (closed) return;
    event.preventDefault();
    ready = false;
    closing ??= (async () => {
      await lead?.shutdown();
      await agentRuntime?.shutdown();
      for (const channel of handlers) ipcMain.removeHandler(channel);
      handlers.clear();
      store?.close();
      closed = true;
      app.quit();
    })();
    void closing;
  });
}

void start().catch(error => {
  dialog.showErrorBox('CodeLead 启动失败', error instanceof Error ? error.message : '无法启动本地应用。');
  app.quit();
});
