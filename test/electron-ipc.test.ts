import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';
import { build } from 'esbuild';

async function until(predicate: () => boolean | Promise<boolean>) {
  for (let i = 0; i < 200; i++) { if (await predicate()) return; await new Promise(resolve => setTimeout(resolve, 10)); }
  throw Error('IPC harness timed out');
}

// Production main/Store/Workbench run unchanged. Only Electron OS surfaces and the remote Agent transport are replaced.
test('production main IPC：项目增删、manager 对话与输入校验', async () => {
  const root = await mkdtemp(join(tmpdir(), 'codelead-main-ipc-'));
  const profile = join(root, 'profile');
  const previousProfile = process.env.CODELEAD_USER_DATA_DIR;
  process.env.CODELEAD_USER_DATA_DIR = profile;
  const handlers = new Map<string, (event: unknown, input: unknown) => Promise<BridgeResultLike>>();
  type BridgeResultLike = { ok: boolean; value?: unknown; error?: { code: string; message: string } };
  const app = new EventEmitter();
  const harness = {
    app, handlers, windows: [] as MockWindow[], errors: [] as string[], opened: [] as string[], chosen: '', hold: false, authRunning: false, ready: false, quit: false,
  };
  class MockWindow extends EventEmitter {
    destroyed = false;
    webContents = Object.assign(new EventEmitter(), {
      mainFrame: { url: 'codelead://app/index.html' }, setWindowOpenHandler() {},
    });
    constructor() { super(); harness.windows.push(this); }
    async loadURL() { harness.ready = true; }
    isMinimized() { return false; }
    restore() {} focus() {}
  }
  const electron = {
    BrowserWindow: MockWindow,
    app: Object.assign(app, { setName() {}, setPath() {}, getPath: () => profile,
      getAppPath: () => root, requestSingleInstanceLock: () => true, whenReady: async () => {},
      quit: () => { harness.quit = true; } }),
    ipcMain: { handle: (channel: string, fn: (event: unknown, input: unknown) => Promise<BridgeResultLike>) => handlers.set(channel, fn), removeHandler: (channel: string) => handlers.delete(channel) },
    protocol: { registerSchemesAsPrivileged() {}, handle() {} },
    shell: { openExternal: async (url: string) => { harness.opened.push(url); } },
    utilityProcess: { fork: () => { throw new Error('测试中不应启动真实 Agent 子进程'); } },
    dialog: {
      showOpenDialog: async () => ({ canceled: false, filePaths: [harness.chosen] }),
      showSaveDialog: async () => ({ canceled: true, filePath: '' }),
      showMessageBox: async () => ({ response: 0 }),
      showErrorBox: (title: string, message: string) => harness.errors.push(title + ': ' + message),
    },
  };
  const harnessKey = '__codeleadMainIpcHarness';
  Reflect.set(globalThis, harnessKey, { electron, harness });
  const bundle = join(root, 'main.mjs');
  await build({ entryPoints: [resolve('src/electron/main.ts')], outfile: bundle, bundle: true,
    platform: 'node', format: 'esm', plugins: [{ name: 'os-boundaries', setup(plugin) {
      plugin.onResolve({ filter: /^electron$/ }, () => ({ path: 'electron', namespace: 'mock' }));
      plugin.onLoad({ filter: /.*/, namespace: 'mock' }, () => ({ contents:
        `const e=globalThis.${harnessKey}.electron; export const {app,BrowserWindow,dialog,ipcMain,protocol,shell,utilityProcess}=e;` }));
      plugin.onResolve({ filter: /\/pi-host\.ts$/ }, () => ({ path: 'pi-host', namespace: 'agent' }));
      plugin.onLoad({ filter: /.*/, namespace: 'agent' }, () => ({ contents: `
        const {harness}=globalThis.${harnessKey};
        const settings={version:1,provider:'mock',model:'test',thinkingLevel:'medium',timeoutMinutes:5,maxTurns:16};
        export class PiHost {
          constructor(options){this.busy=options.busy;}
          async load(){} async shutdown(){}
          snapshot(){return {settings,catalog:[{id:'mock',name:'Mock',configured:true,authTypes:['api_key','oauth'],models:[{id:'test',name:'Test',thinkingLevels:['medium','high']}]}],locked:this.busy()||harness.authRunning,configurationLocked:harness.authRunning,available:true,detail:'',auth:harness.authRunning?{state:'running',message:'请在浏览器完成授权。',url:'https://auth.example/authorize',code:null,prompt:null}:{state:'idle'},authProvider:harness.authRunning?'mock':null};}
          async configure(input){Object.assign(settings,input);return this.snapshot();}
          startLogin(){harness.authRunning=true;return this.snapshot();}
          cancelLogin(){harness.authRunning=false;return this.snapshot();}
          async run(request){
            request.onEvent({kind:'status',text:'isolated transport',exitCode:null});
            request.onEvent({kind:'message',text:'流式片段',exitCode:null});
            if(harness.hold)await new Promise((resolve,reject)=>request.signal.addEventListener('abort',()=>reject(Error('cancelled')),{once:true}));
            return {text:'manager 回复：'+request.prompt.slice(-20)};
          }
        }` }));
    } }] });
  try {
    await import(pathToFileURL(bundle).href);
    await until(() => harness.ready || harness.errors.length > 0);
    assert.deepEqual(harness.errors, []);
    const window = harness.windows[0]; assert.ok(window);
    const trusted = { sender: window.webContents, senderFrame: window.webContents.mainFrame };
    const call = async (channel: string, input?: unknown, event: unknown = trusted) => {
      const handler = handlers.get(channel); assert.ok(handler, channel);
      return handler(event, input);
    };
    const value = async (channel: string, input?: unknown) => {
      const result = await call(channel, input); assert.ok(result.ok, JSON.stringify(result)); return result.value;
    };
    const rejected = async (channel: string, input: unknown, code?: string) => {
      const result = await call(channel, input); assert.equal(result.ok, false, channel);
      if (!result.ok && code) assert.equal(result.error?.code, code, channel);
    };

    // 空库启动：没有项目
    assert.deepEqual(await value('projects:list'), []);
    // 选择目录并添加项目
    const repo = join(root, 'repo'); await mkdir(repo); await writeFile(join(repo, 'a.txt'), 'a');
    harness.chosen = repo;
    const selection = await value('project:choose') as { selectionId: string; path: string };
    assert.equal(selection.path, repo);
    const added = await value('project:add', { selectionId: selection.selectionId }) as { id: string; name: string };
    assert.equal(added.name, 'repo');
    assert.equal((await value('projects:list') as unknown[]).length, 1);
    // 过期与伪造的 selectionId 被拒绝
    await rejected('project:add', { selectionId: randomUUID() }, 'CODELEAD_409');
    // OAuth：显式连接后，生产 providers:open 通过 URL 校验调用系统浏览器入口。
    const authState = await value('providers:connect', { provider: 'mock', authType: 'oauth' }) as { auth: { state: string } };
    assert.equal(authState.auth.state, 'running');
    await value('providers:open', { provider: 'mock' });
    assert.deepEqual(harness.opened, ['https://auth.example/authorize']);
    await value('providers:cancel');
    // manager 对话：发送 → 回复落库；事件可轮询
    await value('manager:send', { id: added.id, text: '这个项目是什么' });
    await until(async () => (await value('project:get', { id: added.id }) as { busy: boolean }).busy === false);
    const detail = await value('project:get', { id: added.id }) as { messages: { role: string; text: string }[]; busy: boolean };
    assert.deepEqual(detail.messages.map(m => m.role), ['user', 'assistant']);
    assert.match(detail.messages[1]!.text, /manager 回复/);
    const events = await value('events:get', { id: added.id, after: 0 }) as { kind: string }[];
    assert.ok(events.some(e => e.kind === 'message'));
    // 发送期间再次发送被拒绝
    harness.hold = true;
    await value('manager:send', { id: added.id, text: '第二条' });
    await rejected('manager:send', { id: added.id, text: '第三条' }, 'CODELEAD_409');
    await value('manager:cancel', { id: added.id });
    await until(async () => (await value('project:get', { id: added.id }) as { busy: boolean }).busy === false);
    harness.hold = false;
    // 输入校验与越权
    await rejected('project:get', { id: 'not-a-uuid' }, 'INVALID_INPUT');
    await rejected('manager:send', { id: added.id, text: '   ' }, 'INVALID_INPUT');
    const untrusted = await call('projects:list', undefined, { sender: window.webContents, senderFrame: { url: 'https://evil.example/' } });
    assert.equal(untrusted.ok, false);
    // 删除项目
    await value('project:delete', { id: added.id });
    assert.deepEqual(await value('projects:list'), []);
    await rejected('project:get', { id: added.id }, 'CODELEAD_404');
  } finally {
    harness.app.emit('before-quit', { preventDefault() {} });
    await until(() => harness.quit);
    if (previousProfile === undefined) delete process.env.CODELEAD_USER_DATA_DIR;
    else process.env.CODELEAD_USER_DATA_DIR = previousProfile;
    await rm(root, { recursive: true, force: true });
  }
});
