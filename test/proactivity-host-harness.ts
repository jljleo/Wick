import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { IpcMainInvokeEvent } from 'electron';
import { createHostApp, type HostAgentRuntime, type HostMenu, type HostOs, type HostTray, type HostWindow } from '../src/electron/host-app.ts';
import { IPC_MANIFEST, type IpcMethod } from '../src/electron/ipc-manifest.ts';
import type { AgentOpen, AgentProcess } from '../src/core/agent-contract.ts';
import type { ModelInferencePort } from '../src/core/cognition-contract.ts';

export type ModelCall = Parameters<ModelInferencePort['completeJson']>[0];
export type RunRequest = Parameters<AgentProcess['run']>[0];

export type HostHarness = Awaited<ReturnType<typeof createProactivityHostHarness>>;

const DISPLAY = {
  id: 1,
  bounds: { x: 0, y: 0, width: 1440, height: 900 },
  workArea: { x: 0, y: 25, width: 1440, height: 875 },
};

type BridgeResult = { ok: boolean; value?: unknown; error?: { code: string; message: string } };

export async function waitUntil(predicate: () => boolean | Promise<boolean>, label = 'condition', timeoutMs = 3000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  throw new Error(`等待超时：${label}`);
}

export class MockWindow extends EventEmitter {
  destroyed = false;
  visible = false;
  bounds: { x: number; y: number; width: number; height: number };
  webContents: EventEmitter & {
    id: number;
    mainFrame: { url: string };
    isDestroyed: () => boolean;
    isDevToolsFocused: () => boolean;
    focus: () => void;
    send: (channel: string, payload: unknown) => void;
    setWindowOpenHandler: () => void;
  };

  constructor(options: Record<string, unknown>, harness: { pushed: Array<{ channel: string; payload: unknown; window: MockWindow }> }, id: number) {
    super();
    this.bounds = {
      x: typeof options.x === 'number' ? options.x : 0,
      y: typeof options.y === 'number' ? options.y : 0,
      width: typeof options.width === 'number' ? options.width : 720,
      height: typeof options.height === 'number' ? options.height : 560,
    };
    const webContents = Object.assign(new EventEmitter(), {
      id,
      mainFrame: { url: '' },
      isDestroyed: () => this.destroyed,
      isDevToolsFocused: () => false,
      focus: () => {},
      send: (channel: string, payload: unknown) => { harness.pushed.push({ channel, payload, window: this }); },
      setWindowOpenHandler: () => {},
    });
    this.webContents = webContents;
  }

  async loadURL(url: string) { this.webContents.mainFrame.url = url; }
  isDestroyed() { return this.destroyed; }
  isVisible() { return this.visible; }
  isMinimized() { return false; }
  isMaximized() { return false; }
  getBounds() { return { ...this.bounds }; }
  setBounds(next: { x: number; y: number; width: number; height: number }) { this.bounds = { ...next }; }
  show() { this.visible = true; }
  hide() { this.visible = false; }
  focus() {}
  restore() {}
  showInactive() { this.visible = true; }
  moveTop() {}
  setAlwaysOnTop() {}
  setVisibleOnAllWorkspaces() {}
  setIgnoreMouseEvents() {}
  setHiddenInMissionControl() {}
  destroy() { this.destroyed = true; this.emit('closed'); }
}

export async function createProactivityHostHarness(createCodexPort?: import('../src/electron/host-app.ts').HostAppOptions['createCodexPort'], existingProfile?: string) {
  const root = await mkdtemp(join(tmpdir(), 'walla-proactivity-host-'));
  const profile = existingProfile ?? join(root, 'profile');
  await mkdir(join(root, 'extensions', 'chromium'), { recursive: true });
  // Commitment evidence is local-file evidence: it only reads inside an effective Folder Grant.
  const evidenceDirectory = join(root, 'evidence');
  await mkdir(evidenceDirectory, { recursive: true });
  await writeFile(join(evidenceDirectory, 'evidence.md'), '需求写密码，设计稿写验证码：登录方式仍然不一致。\n');
  const evidencePath = join(evidenceDirectory, 'evidence.md');
  await mkdir(join(profile, 'data'), { recursive: true });
  await writeFile(join(profile, 'data', 'local-capabilities.json'), `${JSON.stringify({
    version: 1,
    folderGrants: [{
      id: randomUUID(), path: evidenceDirectory, addedAt: new Date().toISOString(),
    }],
    commandsEnabled: true,
    externalSkillDirs: [],
    disabledSkillIds: [],
  }, null, 2)}\n`);

  const state = {
    root,
    profile,
    evidencePath,
    modelCalls: [] as ModelCall[],
    modelHandler: (async (_input: ModelCall): Promise<{ rawText: string }> => ({
      rawText: JSON.stringify({ outcome: 'resolved', summary: '已经一致' }),
    })) as (input: ModelCall) => Promise<{ rawText: string }>,
    runHandler: (async (_request: RunRequest): Promise<{ text: string }> => ({ text: '完成' })) as
      (request: RunRequest) => Promise<{ text: string }>,
    pushed: [] as Array<{ channel: string; payload: unknown; window: MockWindow }>,
    windows: [] as MockWindow[],
    handlers: new Map<string, (event: unknown, input: unknown) => Promise<BridgeResult>>(),
    runtimeShutdowns: 0,
  };

  const snapshot = () => ({
    settings: {
      version: 3 as const,
      agent: { provider: 'fixture', model: 'model', thinkingLevel: 'medium' as const },
      timeoutMinutes: 5,
      maxTurns: 16,
    },
    catalog: [{
      id: 'fixture', name: 'Fixture', configured: true, authTypes: ['api_key'],
      models: [{ id: 'model', name: 'Model', thinkingLevels: ['medium'], supportsImage: false }],
    }],
    locked: false, configurationLocked: false, available: true, detail: '',
    auth: { state: 'idle' as const }, authProvider: null,
  });
  const runtime: HostAgentRuntime = {
    async load() {},
    async shutdown() { state.runtimeShutdowns += 1; },
    async refresh() { return snapshot(); },
    snapshot,
    modelInferencePort() {
      return {
        completeJson: async (input: ModelCall) => {
          state.modelCalls.push(input);
          return state.modelHandler(input);
        },
      };
    },
    openAgent(input: AgentOpen, onExit: (error: string | null) => void, onSpawn?: (pid: number) => void) {
      const pid = 45000;
      let closed = false;
      queueMicrotask(() => onSpawn?.(pid));
      return {
        ready: Promise.resolve({ pid, sessionFile: join(input.sessionDirectory, 'session.jsonl') }),
        run: (request: RunRequest) => state.runHandler(request),
        close: async () => {
          if (closed) return;
          closed = true;
          onExit(null);
        },
      };
    },
  } as unknown as HostAgentRuntime;

  const app = Object.assign(new EventEmitter(), {
    isPackaged: false,
    setName() {},
    setPath(_name: string, _value: string) {},
    getPath(name: string) {
      if (name === 'appData') return root;
      return profile;
    },
    getAppPath() { return root; },
    requestSingleInstanceLock: () => true,
    whenReady: async () => {},
    quit: () => {},
  });

  let nextWindowId = 1;
  const hostOs: HostOs = {
    platform: 'linux',
    app: app as unknown as HostOs['app'],
    protocol: { registerSchemesAsPrivileged() {}, handle() {} },
    createWindow: (options: Record<string, unknown>) => {
      const window = new MockWindow(options, state, nextWindowId++);
      state.windows.push(window);
      return window as unknown as HostWindow;
    },
    createTray: () => ({
      setToolTip() {}, setContextMenu() {}, on() {}, destroy() {},
    }) as unknown as HostTray,
    nativeImage: { createFromBitmap: () => ({ setTemplateImage() {} }) } as unknown as HostOs['nativeImage'],
    menu: { build: () => ({}) as HostMenu, setApplicationMenu() {} },
    dialog: { showErrorBox() {} },
    globalShortcut: { register: () => true, unregister() {} },
    ipcMain: {
      handle: (channel: string, handler: (event: unknown, input: unknown) => Promise<BridgeResult>) => {
        state.handlers.set(channel, handler);
      },
      removeHandler: (channel: string) => { state.handlers.delete(channel); },
    } as unknown as HostOs['ipcMain'],
    display: Object.assign(new EventEmitter(), {
      getPrimaryDisplay: () => DISPLAY,
      getDisplayMatching: () => DISPLAY,
      getCursorScreenPoint: () => ({ x: 0, y: 0 }),
      getDisplayNearestPoint: () => DISPLAY,
      getAllDisplays: () => [DISPLAY],
    }) as unknown as HostOs['display'],
    screen: {
      getPermissionStatus: () => 'granted',
      openPermissionSettings: async () => {},
      listWindows: async () => [],
      captureCursorDisplay: async () => ({ label: '屏幕', png: Buffer.from('') }),
      captureWindow: async () => ({ label: '窗口', png: Buffer.from('') }),
    } as unknown as HostOs['screen'],
    shell: { openExternal: async () => {} },
    trashItem: async () => {},
    showOpenDialog: async () => [],
    safeStorage: {
      isEncryptionAvailable: () => false,
      encryptString: (plain: string) => Buffer.from(plain, 'utf8'),
      decryptString: (encrypted: Buffer) => encrypted.toString('utf8'),
    },
    forkUtilityProcess: () => { throw new Error('测试中不应启动真实 Agent 子进程'); },
  } as unknown as HostOs;

  const env: Record<string, string | undefined> = { ...process.env };
  delete env.ELECTRON_RENDERER_URL;
  delete env.WICK_DESKTOP_SMOKE_MOCK;
  delete env.WICK_VOICE_SMOKE_MOCK;
  env.WICK_BRIDGE_PORT = '0';
  env.WICK_USER_DATA_DIR = profile;

  const hostApp = createHostApp(hostOs, {
    env,
    createCodexPort,
    createAgentRuntime: () => runtime,
    proactivityIntervalMs: 15,
  });

  await hostApp.start();
  await waitUntil(
    () => state.windows.length === 1
      && state.windows[0]!.webContents.mainFrame.url.endsWith('?window=companion'),
    '随从窗冷启动',
  );

  const call = async (method: IpcMethod, input?: unknown): Promise<BridgeResult> => {
    const handler = state.handlers.get(IPC_MANIFEST[method].channel);
    if (!handler) throw new Error(`缺少 IPC handler: ${method}`);
    const companion = state.windows[0]!;
    const event = { sender: companion.webContents, senderFrame: companion.webContents.mainFrame } as unknown as IpcMainInvokeEvent;
    return handler(event, input);
  };
  // 冷启动只创建灵动岛；测试调用方依赖主窗已存在，因此按真实路径从灵动岛按需打开工作台。
  const openedMain = await call('openMainWindow', { view: 'workbench' });
  if (!openedMain.ok) throw new Error(`按需打开主窗失败：${JSON.stringify(openedMain.error)}`);
  await waitUntil(() => state.windows.length >= 2, '主窗按需打开');
  const value = async (method: IpcMethod, input?: unknown): Promise<unknown> => {
    const result = await call(method, input);
    if (!result.ok) throw new Error(`${method} failed: ${JSON.stringify(result.error)}`);
    return result.value;
  };

  return {
    ...state,
    runtime,
    hostApp,
    call,
    value,
    setModelHandler(handler: (input: ModelCall) => Promise<{ rawText: string }>) {
      state.modelHandler = handler;
    },
    setRunHandler(handler: (request: RunRequest) => Promise<{ text: string }>) {
      state.runHandler = handler;
    },
    async cleanup() {
      await hostApp.shutdown().catch(() => {});
      await rm(root, { recursive: true, force: true });
    },
  };
}

export type ProactivityHostHarness = Awaited<ReturnType<typeof createProactivityHostHarness>>;
