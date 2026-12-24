import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fauxAssistantMessage, fauxProvider } from '@earendil-works/pi-ai';
import type { IpcMainInvokeEvent } from 'electron';
import { createHostApp } from '../src/electron/host-app.ts';
import type { HostAgentRuntime, HostMenu, HostOs, HostTray, HostWindow } from '../src/electron/host-app.ts';
import type { AgentOpen, AgentProcess } from '../src/core/agent-contract.ts';
import type { PiChannel } from '../src/pi/pi-host.ts';
import { residentProcess } from '../src/pi/resident-process.ts';
import { residentWorker } from '../src/pi/resident-worker.ts';
import { createPiRuntime } from '../src/pi/pi-agent.ts';
import { openPiSession } from '../src/pi/pi-session.ts';
import type { AgentState, PiModelSelection, PiSettings } from '../src/pi/pi-contract.ts';
import type { BridgeResult } from '../src/electron/contract.ts';
import type { StagedImageView } from '../src/screen/screen-contract.ts';
import type { DesktopOsPort } from '../src/desktop/desktop-os-port.ts';
import type { TaskDetail, TaskSummary, UsageSummary } from '../src/storage/workspace-contract.ts';
import { readSavedSessionUsage } from '../src/storage/saved-session-usage.ts';

const testPixelPng = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgYPgPAAEDAQAIicLsAAAAAElFTkSuQmCC',
  'base64',
);
const testDisplay = {
  id: 1,
  bounds: { x: 0, y: 0, width: 1440, height: 900 },
  workArea: { x: 0, y: 25, width: 1440, height: 875 },
};
const visionSettings: PiSettings = {
  version: 3,
  agent: { provider: 'fixture', model: 'vision-model', thinkingLevel: 'medium' },
  timeoutMinutes: 5,
  maxTurns: 16,
};

function reply(text: string) {
  return {
    ...fauxAssistantMessage(text),
    usage: {
      input: 10,
      output: 2,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 12,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
  };
}

async function until(predicate: () => boolean | Promise<boolean>) {
  for (let index = 0; index < 300; index++) {
    if (await predicate()) return;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  throw new Error('E2E harness timed out');
}

function catalog(): AgentState['catalog'] {
  return [{
    id: 'fixture',
    name: 'Fixture',
    configured: true,
    authTypes: ['api_key'],
    models: [
      {
        id: 'vision-model',
        name: 'Vision',
        thinkingLevels: ['medium', 'high'],
        supportsImage: true,
      },
    ],
  }];
}

async function createHarness() {
  const root = await mkdtemp(join(tmpdir(), 'goallead-screen-e2e-'));
  const profile = join(root, 'profile');
  const handlers = new Map<string, (event: IpcMainInvokeEvent, input: unknown) => Promise<BridgeResult<unknown>>>();
  const windows: MockWindow[] = [];
  const app = new EventEmitter();
  const paths: Record<string, string> = {};
  let screenCaptureCalls = 0;
  let desktopCaptureCalls = 0;

  class MockWindow extends EventEmitter {
    destroyed = false;
    maximized = false;
    visible = false;
    bounds: { x: number; y: number; width: number; height: number };
    options: Record<string, unknown>;
    webContents = Object.assign(new EventEmitter(), {
      id: windows.length + 1,
      mainFrame: { url: 'wick://app/index.html' },
      setWindowOpenHandler() {},
      isDestroyed: () => this.destroyed,
      isDevToolsFocused: () => false,
      focus() {},
      send() {},
    });

    constructor(options: Record<string, unknown>) {
      super();
      this.options = options;
      this.bounds = {
        x: typeof options.x === 'number' ? options.x : 0,
        y: typeof options.y === 'number' ? options.y : 0,
        width: typeof options.width === 'number' ? options.width : 260,
        height: typeof options.height === 'number' ? options.height : 48,
      };
      windows.push(this);
    }

    async loadURL(url: string) { this.webContents.mainFrame.url = url; }
    getBounds() { return { ...this.bounds }; }
    setBounds(bounds: typeof this.bounds) { this.bounds = { ...bounds }; }
    isDestroyed() { return this.destroyed; }
    isVisible() { return this.visible; }
    isMinimized() { return false; }
    isMaximized() { return this.maximized; }
    setAlwaysOnTop() {}
    setVisibleOnAllWorkspaces() {}
    setIgnoreMouseEvents() {}
    show() { this.visible = true; }
    hide() { this.visible = false; }
    focus() {}
    restore() {}
    showInactive() { this.visible = true; }
    moveTop() {}
    maximize() { this.maximized = true; }
    unmaximize() { this.maximized = false; }
  }

  class MockTray extends EventEmitter {
    setToolTip() {}
    setContextMenu() {}
    destroy() {}
  }

  const hostOs: HostOs = {
    platform: process.platform,
    desktop: {
      getPermissions: async () => ({ screenRecording: 'granted', accessibility: 'granted' }),
      openAccessibilitySettings: async () => {},
      getFrontmostContext: async () => ({
        appName: 'Safari', bundleId: 'com.apple.Safari', pid: 4242,
        windowTitle: '示例页面', windowId: 7, selectedText: null,
      }),
      captureScreen: async () => {
        desktopCaptureCalls += 1;
        return {
          mimeType: 'image/jpeg', dataBase64: testPixelPng.toString('base64'),
          imageWidth: 1, imageHeight: 1,
          logicalBounds: { x: 0, y: 0, width: 1440, height: 900 }, scaleFactor: 2,
          appName: 'Safari', bundleId: 'com.apple.Safari', windowTitle: '示例页面', windowId: 7,
        };
      },
      openPermissionSettings: async () => {},
    } as unknown as DesktopOsPort,
    app: Object.assign(app, {
      setName() {},
      setPath(name: string, value: string) { paths[name] = value; },
      getPath: (name: string) => name === 'appData' ? root : paths[name] ?? profile,
      getAppPath: () => process.cwd(),
      requestSingleInstanceLock: () => true,
      whenReady: async () => {},
      quit() {},
    }) as unknown as HostOs['app'],
    protocol: {
      registerSchemesAsPrivileged() {},
      handle() {},
    },
    createWindow: options => new MockWindow(options) as unknown as HostWindow,
    createTray: () => new MockTray() as unknown as HostTray,
    nativeImage: { createFromBitmap: () => ({ setTemplateImage() {} }) },
    menu: {
      build: template => Object.assign(template, { popup() {} }) as unknown as HostMenu,
      setApplicationMenu() {},
    },
    dialog: { showErrorBox() {} },
    globalShortcut: {
      register: () => true,
      unregister() {},
    },
    ipcMain: {
      handle(channel, handler) { handlers.set(channel, handler); },
      removeHandler(channel) { handlers.delete(channel); },
    },
    display: {
      on() {},
      removeListener() {},
      getPrimaryDisplay: () => testDisplay,
      getDisplayMatching: () => testDisplay,
      getCursorScreenPoint: () => ({ x: 10, y: 10 }),
      getDisplayNearestPoint: () => testDisplay,
      getAllDisplays: () => [testDisplay],
    },
    screen: {
      getPermissionStatus: () => 'granted',
      openPermissionSettings: async () => {},
      listWindows: async () => [{
        id: 'window-fixture',
        name: '设计稿',
        thumbnailDataUrl: 'data:image/png;base64,AA==',
      }],
      captureCursorDisplay: async () => {
        screenCaptureCalls += 1;
        return { label: '光标所在屏幕', png: testPixelPng };
      },
      captureWindow: async () => ({ label: '设计稿', png: testPixelPng }),
    },
    shell: {
      openExternal: async () => {},
      showItemInFolder() {},
    },
    trashItem: async () => {},
    showOpenDialog: async () => [],
    safeStorage: {
      isEncryptionAvailable: () => false,
      encryptString: plain => Buffer.from(plain, 'utf8'),
      decryptString: encrypted => encrypted.toString('utf8'),
    },
    forkUtilityProcess: () => { throw new Error('E2E must not spawn a real utility process'); },
  };

  class FixtureRuntime implements HostAgentRuntime {
    settings: PiSettings = {
      ...visionSettings,
      agent: { provider: 'fixture', model: 'vision-model', thinkingLevel: 'medium' },
    };
    runtime: Awaited<ReturnType<typeof createPiRuntime>> | null = null;
    faux: ReturnType<typeof fauxProvider> | null = null;
    sessionFiles = new Map<string, string>();
    processes = new Set<AgentProcess>();

    async load() {
      this.runtime = await createPiRuntime(join(profile, 'data', 'pi'));
      this.faux = fauxProvider({
        provider: 'fixture',
        tokensPerSecond: 10_000,
        models: [
          { id: 'vision-model', name: 'Vision', input: ['text', 'image'] },
        ],
      });
      this.runtime.registerNativeProvider(this.faux.provider);
      await this.runtime.refresh({ allowNetwork: false });
    }

    async shutdown() {
      await Promise.allSettled([...this.processes].map(process => process.close()));
      this.processes.clear();
    }

    snapshot(): AgentState {
      return {
        settings: this.settings,
        catalog: catalog(),
        locked: false,
        configurationLocked: false,
        available: true,
        detail: '',
        auth: { state: 'idle' },
        authProvider: null,
      };
    }

    async configure(input: PiSettings) {
      this.settings = structuredClone(input);
      return this.snapshot();
    }

    normalizeModelSelection(model: PiModelSelection) { return model; }
    async refresh() { return this.snapshot(); }
    async startLogin() { return this.snapshot(); }
    async replyLogin() { return this.snapshot(); }
    async cancelLogin() { return this.snapshot(); }
    async dismissAuth() { return this.snapshot(); }
    async disconnect() { return this.snapshot(); }
    async testConnection() { return { ok: true, latencyMs: 1, message: 'ok' }; }

    openAgent(input: AgentOpen, onExit: (error: string | null) => void, onSpawn?: (pid: number) => void): AgentProcess {
      assert.ok(this.runtime);
      let listener: ((message: unknown) => void) | undefined;
      let exitListener: ((code: number) => void) | undefined;
      let spawnListener: ((pid: number) => void) | undefined;
      let killed = false;
      const worker = residentWorker(
        message => listener?.(structuredClone(message)),
        () => exitListener?.(0),
        (openInput, onPeerAction) => openPiSession(openInput, onPeerAction, this.runtime!),
      );
      const channel: PiChannel = {
        send(message) { void worker.receive(structuredClone(message)); },
        onMessage(next) { listener = next; },
        onExit(next) { exitListener = next; },
        onSpawn(next) { spawnListener = next; },
        kill() {
          if (killed) return;
          killed = true;
          exitListener?.(0);
        },
      };
      const process = residentProcess(channel, input, onExit, onSpawn);
      queueMicrotask(() => spawnListener?.(40_000 + this.processes.size));
      void process.ready.then(({ sessionFile }) => this.sessionFiles.set(input.agentId, sessionFile));
      this.processes.add(process);
      return process;
    }
  }

  const runtime = new FixtureRuntime();
  const host = createHostApp(hostOs, {
    env: {
      WICK_USER_DATA_DIR: profile,
      WICK_BRIDGE_PORT: '0',
      ELECTRON_RENDERER_URL: undefined,
    },
    createAgentRuntime: () => runtime,
  });

  try {
    await host.start();
  } catch (error) {
    await host.shutdown().catch(() => {});
    await rm(root, { recursive: true, force: true });
    throw error;
  }

  const window = windows[0];
  assert.ok(window);
  assert.equal(window.webContents.mainFrame.url, 'wick://app/index.html?window=companion');
  const event = {
    sender: window.webContents,
    senderFrame: window.webContents.mainFrame,
  } as unknown as IpcMainInvokeEvent;
  const invokeResult = async <T>(channel: string, input?: unknown) => {
    const handler = handlers.get(channel);
    assert.ok(handler, channel);
    return handler(event, input) as Promise<BridgeResult<T>>;
  };
  const call = <T>(channel: string, input?: unknown) => invokeResult<T>(channel, input);
  const mainValue = async <T>(channel: string, input?: unknown) => {
    const main = windows.find(candidate => candidate.webContents.mainFrame.url.endsWith('?window=main'));
    assert.ok(main, 'main window must exist');
    const mainEvent = { sender: main.webContents, senderFrame: main.webContents.mainFrame } as unknown as IpcMainInvokeEvent;
    const handler = handlers.get(channel);
    assert.ok(handler, channel);
    const result = await handler(mainEvent, input) as BridgeResult<T>;
    assert.ok(result.ok, JSON.stringify(result));
    return result.value;
  };
  const value = async <T>(channel: string, input?: unknown) => {
    const result = await call<T>(channel, input);
    assert.ok(result.ok, JSON.stringify(result));
    return result.value;
  };
  const rejected = async (channel: string, input: unknown) => {
    const result = await call<unknown>(channel, input);
    assert.equal(result.ok, false);
    return result.ok ? null : result.error;
  };
  const detail = (taskId: string) => value<TaskDetail>('tasks:get', { taskId });
  const settled = async (taskId: string) => {
    await until(async () => ['succeeded', 'failed', 'cancelled', 'interrupted']
      .includes((await detail(taskId)).task.status));
    const result = await detail(taskId);
    assert.equal(result.task.status, 'succeeded', JSON.stringify({
      taskId,
      status: result.task.status,
      error: result.task.error,
      runs: result.runs,
      events: result.events,
    }));
  };
  const sockets: WebSocket[] = [];
  const pairBrowser = async () => {
    const info = await value<{ port: number | null; running: boolean; error: string | null }>('browser:bridge-info');
    assert.ok(info.port, JSON.stringify(info));
    const socket = new WebSocket(`ws://127.0.0.1:${info.port}/bridge`);
    sockets.push(socket);
    await new Promise<void>((resolve, reject) => {
      socket.addEventListener('error', () => reject(new Error('Browser fixture failed to connect')), { once: true });
      socket.addEventListener('message', raw => {
        const message = JSON.parse(String(raw.data)) as { type: string; requestId?: string };
        if (message.type === 'pair_pending') {
          void value('browser:respond-pairing', { requestId: message.requestId, approved: true }).catch(reject);
        }
        if (message.type === 'pair_approved') {
          socket.send(JSON.stringify({
            type: 'tabs_snapshot',
            tabs: [{
              tabId: 17,
              windowId: 1,
              title: '设计评审',
              url: 'https://example.test/review',
              active: true,
              pinned: false,
            }],
          }));
          resolve();
        }
      });
      socket.addEventListener('open', () => {
        socket.send(JSON.stringify({ type: 'pair_request', browserId: 'fixture-browser', browserName: 'Chrome' }));
      }, { once: true });
    });
    await until(async () => {
      const tree = await value<{ browsers: Array<{ browserId: string; tabs: Array<{ tabId: number }> }> }>('browser:tree');
      return tree.browsers.some(browser =>
        browser.browserId === 'fixture-browser' && browser.tabs.some(tab => tab.tabId === 17));
    });
    return socket;
  };

  return {
    root,
    profile,
    runtime,
    screenCaptureCalls: () => screenCaptureCalls,
    desktopCaptureCalls: () => desktopCaptureCalls,
    mainValue,
    value,
    rejected,
    detail,
    settled,
    pairBrowser,
    async close() {
      for (const socket of sockets) socket.close();
      await host.shutdown();
      await rm(root, { recursive: true, force: true });
    },
  };
}

test('Phase 2A Electron 多模态全链路：保图、落盘预览、删任务清理与阅后即焚双零留存', async () => {
  const harness = await createHarness();
  try {
    const textTask = await harness.value<TaskSummary>('tasks:create', { title: '纯文本历史' });
    harness.runtime.faux!.setResponses([reply('先保留纯文本历史。')]);
    await harness.value('tasks:send', {
      taskId: textTask.id,
      text: '先进行纯文本沟通',
      requestId: randomUUID(),
    });
    await harness.settled(textTask.id);

    const retained = await harness.value<StagedImageView>('screen:stage-image', {
      source: 'paste',
      label: '先检后发.png',
      mimeType: 'image/png',
      dataBase64: testPixelPng.toString('base64'),
    });
    const retryRequestId = randomUUID();

    harness.runtime.faux!.setResponses([(context, _options, _state, model) => {
      assert.equal(model.id, 'vision-model', '常驻 Worker 必须使用用户刚选择的视觉模型');
      assert.ok(context.messages.some(message => message.role === 'user' && JSON.stringify(message).includes('先进行纯文本沟通')),
        '切换模型不得丢失原任务历史');
      const images = context.messages.flatMap(message =>
        message.role === 'user' && Array.isArray(message.content)
          ? message.content.filter(block => block.type === 'image') : []);
      assert.equal(images.length, 1);
      return reply('视觉模型已收到保留的图片。');
    }]);
    await harness.value('tasks:send', {
      taskId: textTask.id,
      text: '分析图片',
      requestId: retryRequestId,
      stagedImageIds: [retained.id],
    });
    await harness.settled(textTask.id);
    const retainedDetail = await harness.detail(textTask.id);
    assert.equal(retainedDetail.events
      .flatMap(event => event.screenAttachments ?? [])
      .filter(attachment => attachment.label === '先检后发.png').length, 1);
    await harness.value('tasks:delete', { taskId: textTask.id });

    const browserSocket = await harness.pairBrowser();
    const persistedTask = await harness.value<TaskSummary>('tasks:create', { title: '多图与网页共存' });
    // 任务级模型：多图任务需要自己选择视觉模型，不再继承全局开关。
    const screen = await harness.value<StagedImageView>('screen:capture', { mode: 'cursor-display' });
    const pasted = await harness.value<StagedImageView>('screen:stage-image', {
      source: 'paste',
      label: '粘贴图片.png',
      mimeType: 'image/png',
      dataBase64: testPixelPng.toString('base64'),
    });
    const dropped = await harness.value<StagedImageView>('screen:stage-image', {
      source: 'drop',
      label: '拖入图片.png',
      mimeType: 'image/png',
      dataBase64: testPixelPng.toString('base64'),
    });
    assert.equal(harness.screenCaptureCalls(), 1);
    assert.equal(new Set([screen.id, pasted.id, dropped.id]).size, 3);

    // 后台 Task 拒绝绑定前台浏览器标签，前台网页目标由 Home 专属对话承载。
    const rejectedTaskTarget = await harness.rejected('tasks:send', {
      taskId: persistedTask.id,
      text: '后台任务不应绑定前台标签',
      requestId: randomUUID(),
      target: { browserId: 'fixture-browser', tabId: 17 },
    });
    assert.equal(rejectedTaskTarget?.code, 'WICK_403');

    harness.runtime.faux!.setResponses([context => {
      const user = context.messages.findLast(message => message.role === 'user');
      const content = user?.role === 'user' && Array.isArray(user.content) ? user.content : [];
      const text = content.find(block => block.type === 'text');
      assert.ok(text?.type === 'text');
      assert.match(text.text, /<untrusted_browser_target_metadata>/);
      assert.match(text.text, /https:\/\/example\.test\/review/);
      return reply('前台网页目标已由 Home 处理。');
    }]);
    await harness.value('home:send', {
      text: '结合当前网页作答',
      target: { browserId: 'fixture-browser', tabId: 17 },
    });

    harness.runtime.faux!.setResponses([context => {
      const user = context.messages.findLast(message => message.role === 'user');
      const content = user?.role === 'user' && Array.isArray(user.content) ? user.content : [];
      assert.equal(
        content.filter(block => block.type === 'image').length,
        3,
        JSON.stringify(content.map(block => block.type === 'text' ? { type: block.type, text: block.text } : { type: block.type })),
      );
      const text = content.find(block => block.type === 'text');
      assert.ok(text?.type === 'text');
      assert.match(text.text, /结合三张图片作答/);
      return reply('三张图片已一起处理。');
    }]);
    await harness.value('tasks:send', {
      taskId: persistedTask.id,
      text: '结合三张图片作答',
      requestId: randomUUID(),
      stagedImageIds: [screen.id, pasted.id, dropped.id],
    });
    await harness.settled(persistedTask.id);

    const persisted = await harness.detail(persistedTask.id);
    const attachments = persisted.events.flatMap(event =>
      (event.screenAttachments ?? []).map(attachment => ({ ...attachment, eventId: event.id })));
    assert.equal(attachments.length, 3);
    assert.deepEqual(attachments.map(attachment => attachment.path === null), [false, false, false]);
    const taskDirectory = join(harness.profile, 'data', 'browser-tasks', persistedTask.primarySessionId);
    const storedNames = (await readdir(taskDirectory)).filter(name => name.startsWith('screen-')).sort();
    assert.deepEqual(storedNames, attachments.map(attachment => attachment.path!).sort());
    for (const attachment of attachments) {
      const preview = await harness.value<string>('tasks:screenshot', {
        taskId: persistedTask.id,
        sessionId: persistedTask.primarySessionId,
        eventId: attachment.eventId,
        path: attachment.path,
      });
      assert.match(preview, /^data:image\/png;base64,/);
    }

    const sessionDirectory = join(harness.profile, 'data', 'sessions', persistedTask.primarySessionId);
    const sessionFiles = (await readdir(sessionDirectory)).filter(name => name.endsWith('.jsonl'));
    assert.ok(sessionFiles.length > 0);
    const sessionContents = await Promise.all(sessionFiles.map(name => readFile(join(sessionDirectory, name), 'utf8')));
    assert.ok(sessionContents.some(text => text.includes('"type":"image"')));

    const protectedFile = join(harness.profile, 'data', 'pi', 'protected-user-config.json');
    await writeFile(protectedFile, '{"keep":true}\n', { mode: 0o600 });
    const usageBeforeDelete = await harness.value<UsageSummary>('usage:get', { taskId: persistedTask.id });
    assert.ok(usageBeforeDelete.entries > 0);
    await harness.value('tasks:delete', { taskId: persistedTask.id });
    // Ticket 02（S02-1）：删除任务会整目录隔离清理 browser-tasks/<sessionId>。
    assert.deepEqual((await readdir(taskDirectory).catch(() => [])).filter(name => name.startsWith('screen-')), []);
    await assert.rejects(stat(sessionDirectory), { code: 'ENOENT' });
    assert.equal(await readFile(protectedFile, 'utf8'), '{"keep":true}\n');
    const usageAfterDelete = await harness.value<UsageSummary>('usage:get', {});
    assert.ok(usageAfterDelete.entries >= usageBeforeDelete.entries);
    assert.equal(usageAfterDelete.byTask.find(item => item.taskId === persistedTask.id)?.available, false);
    assert.equal(browserSocket.readyState, WebSocket.OPEN);
    const browserTree = await harness.value<{ browsers: Array<{ browserId: string; tabs: Array<{ tabId: number }> }> }>('browser:tree');
    assert.ok(browserTree.browsers.some(browser =>
      browser.browserId === 'fixture-browser' && browser.tabs.some(tab => tab.tabId === 17)));

    await harness.value('screen:set-settings', { ephemeral: true });
    const ephemeralTask = await harness.value<TaskSummary>('tasks:create', { title: '阅后即焚' });
    const ephemeralScreen = await harness.value<StagedImageView>('screen:capture', { mode: 'cursor-display' });
    const ephemeralPaste = await harness.value<StagedImageView>('screen:stage-image', {
      source: 'paste',
      label: '仅内存.png',
      mimeType: 'image/png',
      dataBase64: testPixelPng.toString('base64'),
    });
    harness.runtime.faux!.setResponses([reply('图片仅在当前轮次可见。')]);
    await harness.value('tasks:send', {
      taskId: ephemeralTask.id,
      text: '只在本轮查看两张图片',
      requestId: randomUUID(),
      stagedImageIds: [ephemeralScreen.id, ephemeralPaste.id],
    });
    await harness.settled(ephemeralTask.id);

    const ephemeralDetail = await harness.detail(ephemeralTask.id);
    const ephemeralAttachments = ephemeralDetail.events.flatMap(event => event.screenAttachments ?? []);
    assert.equal(ephemeralAttachments.length, 2);
    assert.ok(ephemeralAttachments.every(attachment => attachment.path === null && attachment.ephemeral));
    const ephemeralDirectory = join(harness.profile, 'data', 'browser-tasks', ephemeralTask.primarySessionId);
    assert.deepEqual((await readdir(ephemeralDirectory)).filter(name => name.startsWith('screen-')), []);

    const sessionFile = harness.runtime.sessionFiles.get(ephemeralTask.primarySessionId);
    assert.ok(sessionFile);
    const sessionText = await readFile(sessionFile, 'utf8');
    assert.equal(sessionText.includes(testPixelPng.toString('base64')), false);
    assert.match(sessionText, /\[图片仅当轮内存发送，未落盘保存\]/);
    const userEntries = sessionText.trimEnd().split('\n')
      .map(line => JSON.parse(line) as { message?: { role?: unknown; content?: unknown } })
      .filter(entry => entry.message?.role === 'user');
    assert.ok(userEntries.length > 0);
    for (const entry of userEntries) {
      assert.ok(Array.isArray(entry.message?.content));
      assert.equal(entry.message!.content.some(block =>
        typeof block === 'object' && block !== null && 'type' in block && block.type === 'image'), false);
    }
    await readSavedSessionUsage({
      agentId: ephemeralTask.primarySessionId,
      cwd: ephemeralDirectory,
      sessionDirectory: join(harness.profile, 'data', 'sessions', ephemeralTask.primarySessionId),
      sessionFile,
    });
    const settingsFile = join(harness.profile, 'data', 'screen-settings.json');
    assert.equal((await stat(settingsFile)).mode & 0o777, 0o600);
  } finally {
    await harness.close();
  }
});

test('灵动岛已有任务明确拒绝看屏时不抓帧，也不附带窗口或选中文本', async t => {
  const harness = await createHarness();
  t.after(() => harness.close());
  const task = await harness.value<TaskSummary>('tasks:create', { title: '拒绝看屏' });
  await harness.value('window:companion-surface', { action: 'open_drawer' });
  let sent = '';
  harness.runtime.faux!.setResponses([context => {
    sent = JSON.stringify(context.messages);
    return reply('好的。');
  }]);
  await harness.value('tasks:send', { taskId: task.id, text: '不要看屏，继续整理', requestId: randomUUID() });
  await harness.settled(task.id);
  assert.equal(harness.desktopCaptureCalls(), 0);
  assert.match(sent, /继续整理/);
  assert.doesNotMatch(sent, /untrusted_desktop_context|"type":"image"/);
});

test('Wave4-05 静默自动看屏：岛面提交抓一帧且零落盘，主窗提交绝不抓屏', async () => {
  const harness = await createHarness();
  try {
    const task = await harness.value<TaskSummary>('tasks:create', { title: '自动看屏' });
    await harness.value('window:companion-surface', { action: 'open_drawer' });
    assert.equal(harness.desktopCaptureCalls(), 0, '唤起阶段只记目标，零像素');

    const seen: Array<{ messages: string; images: number }> = [];
    harness.runtime.faux!.setResponses([context => {
      const images = context.messages.flatMap(message =>
        message.role === 'user' && Array.isArray(message.content)
          ? message.content.filter(block => block.type === 'image') : []);
      seen.push({
        messages: JSON.stringify(context.messages),
        images: images.length,
      });
      return reply('看到了。');
    }]);
    await harness.value('tasks:send', {
      taskId: task.id, text: '解释这个页面', requestId: randomUUID(),
    });
    await harness.settled(task.id);
    assert.equal(harness.desktopCaptureCalls(), 1);
    assert.equal(seen.length, 1, JSON.stringify(seen));
    assert.match(seen[0]!.messages, /<untrusted_desktop_context>/);
    assert.match(seen[0]!.messages, /应用：Safari/);
    assert.equal(seen[0]!.images, 1, '自动帧随本轮消息发送一次');

    const taskDirectory = join(harness.profile, 'data', 'browser-tasks', task.primarySessionId);
    assert.deepEqual((await readdir(taskDirectory)).filter(name => name.startsWith('screen-')), [], '自动帧零落盘');
    const sessionFile = harness.runtime.sessionFiles.get(task.primarySessionId);
    assert.ok(sessionFile);
    const sessionText = await readFile(sessionFile, 'utf8');
    assert.equal(sessionText.includes(testPixelPng.toString('base64')), false, 'session.jsonl 不得含 base64');

    harness.runtime.faux!.setResponses([reply('主窗继续。')]);
    await harness.value('window:main-open', { view: 'workbench' });
    await harness.mainValue('tasks:send', { taskId: task.id, text: '主窗继续', requestId: randomUUID() });
    await harness.settled(task.id);
    assert.equal(harness.desktopCaptureCalls(), 1, '主工作台提交不触发自动抓屏');
  } finally {
    await harness.close();
  }
});
