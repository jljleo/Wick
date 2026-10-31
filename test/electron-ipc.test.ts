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
test('production main IPC：项目增删、平级 Agent 对话与输入校验', async () => {
  const root = await mkdtemp(join(tmpdir(), 'goallead-main-ipc-'));
  const profile = join(root, 'profile');
  const previousProfile = process.env.GOALLEAD_USER_DATA_DIR;
  delete process.env.GOALLEAD_USER_DATA_DIR;
  const handlers = new Map<string, (event: unknown, input: unknown) => Promise<BridgeResultLike>>();
  type BridgeResultLike = { ok: boolean; value?: unknown; error?: { code: string; message: string } };
  const app = new EventEmitter();
  const harness = {
    app, handlers, windows: [] as MockWindow[], errors: [] as string[], opened: [] as string[], chosen: '', hold: false, authRunning: false, ready: false, quit: false, failClose: false,
    names: [] as string[], paths: {} as Record<string, string>, refreshes: [] as unknown[], browserProject: '',
  };
  class MockWindow extends EventEmitter {
    destroyed = false;
    webContents = Object.assign(new EventEmitter(), {
      mainFrame: { url: 'goallead://app/index.html' }, setWindowOpenHandler() {},
    });
    constructor() { super(); harness.windows.push(this); }
    async loadURL() { harness.ready = true; }
    isMinimized() { return false; }
    restore() {} focus() {}
  }
  const electron = {
    BrowserWindow: MockWindow,
    app: Object.assign(app, { setName(name: string) { harness.names.push(name); },
      setPath(name: string, value: string) { harness.paths[name] = value; },
      getPath: (name: string) => name === 'appData' ? root : harness.paths[name] ?? profile,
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
  const harnessKey = '__goalleadMainIpcHarness';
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
        const settings={version:3,agent:{provider:'mock',model:'test',thinkingLevel:'medium'},timeoutMinutes:5,maxTurns:16};
        export class PiHost {
          constructor(options){this.busy=options.busy;harness.browserProject=options.browserProject;}
          async load(){} async shutdown(){} async refresh(options){harness.refreshes.push(options);return this.snapshot();}
          snapshot(){return {settings,catalog:[{id:'mock',name:'Mock',configured:true,authTypes:['api_key','oauth'],models:[{id:'test',name:'Test',thinkingLevels:['medium','high']}]}],locked:this.busy()||harness.authRunning,configurationLocked:harness.authRunning,available:true,detail:'',auth:harness.authRunning?{state:'running',message:'请在浏览器完成授权。',url:'https://auth.example/authorize',code:null,prompt:null}:{state:'idle'},authProvider:harness.authRunning?'mock':null};}
          async configure(input){Object.assign(settings,input);return this.snapshot();}
          startLogin(){harness.authRunning=true;return this.snapshot();}
          cancelLogin(){harness.authRunning=false;return this.snapshot();}
          openAgent(input,onExit,onSpawn){
            const pid=43210;queueMicrotask(()=>onSpawn?.(pid));
            return {ready:Promise.resolve({pid,sessionFile:input.sessionFile||input.sessionDirectory+'/session.jsonl'}),close:async()=>{if(harness.failClose)throw Error('退出尚未确认');onExit(null)},run:async request=>{
            request.onEvent({kind:'status',text:'isolated transport',exitCode:null});
            request.onEvent({kind:'change',text:'浏览器执行完成 · research',exitCode:0,browser:{executionId:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',workerId:input.agentId,session:'research',phase:'finished',outcome:'completed',screenshots:['shot.png'],truncated:false}});
            request.onEvent({kind:'message',text:'流式片段',exitCode:null});
            if(request.text==='触发人工请求'){
              const result=await request.onPeerAction({kind:'user_input',request:{requestId:'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',kind:'input',prompt:'补充范围',options:[]}});
              return {text:'人工结果：'+result.answer.text};
            }
            if(request.text==='触发方案'){
              const plan={planId:'cccccccc-cccc-4ccc-8ccc-cccccccccccc',revision:1,change:'initial',summary:'先核对',details:'读取后提交',reason:'开始',basis:'目标',phase:'proposed'};
              const result=await request.onPeerAction({kind:'plan',plan});return {text:result.accepted?'方案已确认':'方案未接受'};
            }
            if(harness.hold)await new Promise((resolve,reject)=>request.signal.addEventListener('abort',()=>reject(Error('cancelled')),{once:true}));
            return {text:'Agent 回复：'+request.text};
          }};}
        }` }));
    } }] });
  try {
    await import(pathToFileURL(bundle).href);
    await until(() => harness.ready || harness.errors.length > 0);
    assert.deepEqual(harness.errors, []);
    assert.deepEqual(harness.names, ['GoalLead']);
    assert.equal(harness.browserProject, root);
    assert.equal(harness.paths.userData, undefined);
    const window = harness.windows[0]; assert.ok(window);
    assert.deepEqual(harness.refreshes, [{ force: false }], '窗口打开后应后台执行常规自动检查');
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
    await rejected('project:add', { selectionId: randomUUID() }, 'GOALLEAD_409');
    // OAuth：显式连接后，生产 providers:open 通过 URL 校验调用系统浏览器入口。
    const authState = await value('providers:connect', { provider: 'mock', authType: 'oauth' }) as { auth: { state: string } };
    assert.equal(authState.auth.state, 'running');
    await value('providers:open', { provider: 'mock' });
    assert.deepEqual(harness.opened, ['https://auth.example/authorize']);
    await value('providers:cancel');
    // 平级 Agent 对话：创建后发送，消息落在所选 Agent，不混入历史记录
    const agent=await value('agents:create',{id:added.id,title:'分析'}) as {id:string};
    await value('agents:send', { id: added.id, agentId:agent.id, text: '这个项目是什么' });
    await until(async () => (await value('project:get', { id: added.id }) as { busy: boolean }).busy === false);
    const detail = await value('agents:detail', { id: added.id,agentId:agent.id }) as { messages: { role: string; text: string }[]; busy: boolean };
    assert.deepEqual(detail.messages.map(m => m.role), ['user', 'assistant']);
    assert.match(detail.messages[1]!.text, /Agent 回复/);
    const events = await value('events:get', { id: added.id, after: 0 }) as { id:number; kind: string; browser?: { workerId: string; screenshots: string[] } }[];
    assert.ok(events.some(e => e.kind === 'message'));
    assert.ok(events.some(e => e.browser?.workerId === agent.id && e.browser.screenshots[0] === 'shot.png'));
    const screenshotEvent = events.find(event => event.browser);assert.ok(screenshotEvent);
    const workspace = join(root, 'profile', 'data', 'agents', agent.id, 'browser');
    await mkdir(workspace, {recursive:true});
    await writeFile(join(workspace, 'shot.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64'));
    const image = await value('screenshots:get', {id:added.id,agentId:agent.id,eventId:screenshotEvent.id,path:'shot.png'});
    assert.match(image as string, /^data:image\/png;base64,/);
    await rejected('screenshots:get', {id:added.id,agentId:agent.id,eventId:screenshotEvent.id,path:'../outside.png'}, 'GOALLEAD_403');
    // 发送期间再次发送被拒绝
    harness.hold = true;
    await value('agents:send', { id: added.id, agentId:agent.id, text: '第二条' });
    await rejected('agents:send', { id: added.id, agentId:agent.id, text: '第三条' }, 'GOALLEAD_409');
    await value('agents:pause', { id: added.id,agentId:agent.id });
    assert.equal(((await value('agents:detail',{id:added.id,agentId:agent.id})) as {runs:{status:string}[]}).runs[0]!.status,'cancelled');
    harness.hold = false;
    await value('agents:intervene', { id: added.id,agentId:agent.id,text:'简单修正后再继续' });
    await until(async () => (await value('project:get', { id: added.id }) as { busy: boolean }).busy === false);
    assert.match(((await value('agents:detail',{id:added.id,agentId:agent.id})) as {messages:{text:string}[]}).messages.at(-1)!.text,/简单修正/);
    await value('agents:send',{id:added.id,agentId:agent.id,text:'触发人工请求'});
    await rejected('requests:respond',{id:added.id,agentId:agent.id,requestId:randomUUID(),answer:{text:'错误身份'}},'GOALLEAD_409');
    await value('requests:respond',{id:added.id,agentId:agent.id,requestId:'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',answer:{text:'公开价格'}});
    await until(async () => (await value('project:get', { id: added.id }) as { busy: boolean }).busy === false);
    assert.equal(((await value('agents:detail',{id:added.id,agentId:agent.id})) as {messages:{text:string}[]}).messages.at(-1)!.text,'人工结果：公开价格');
    await value('agents:send',{id:added.id,agentId:agent.id,text:'触发方案'});
    await value('plans:respond',{id:added.id,agentId:agent.id,planId:'cccccccc-cccc-4ccc-8ccc-cccccccccccc',revision:1,accepted:true});
    await until(async () => (await value('project:get', { id: added.id }) as { busy: boolean }).busy === false);
    assert.equal(((await value('agents:detail',{id:added.id,agentId:agent.id})) as {messages:{text:string}[]}).messages.at(-1)!.text,'方案已确认');
    // 输入校验与越权
    await rejected('project:get', { id: 'not-a-uuid' }, 'INVALID_INPUT');
    await rejected('agents:send', { id: added.id, agentId:agent.id, text: '   ' }, 'INVALID_INPUT');
    await rejected('agents:create',{id:added.id,title:' ',instructions:''},'INVALID_INPUT');
    await rejected('agents:send',{id:added.id,agentId:agent.id,text:'ok',cwd:'/tmp'},'INVALID_INPUT');
    await rejected('agents:detail',{id:randomUUID(),agentId:agent.id},'GOALLEAD_404');
    const untrusted = await call('projects:list', undefined, { sender: window.webContents, senderFrame: { url: 'https://evil.example/' } });
    assert.equal(untrusted.ok, false);
    const wrongSender=await call('projects:list',undefined,{sender:{},senderFrame:window.webContents.mainFrame});assert.equal(wrongSender.ok,false);
    const childFrame=await call('projects:list',undefined,{sender:window.webContents,senderFrame:{url:'goallead://app/index.html'}});assert.equal(childFrame.ok,false);
    // 常驻 Agent 尚未退出时不能删除项目
    await rejected('project:delete',{id:added.id},'GOALLEAD_409');
    // BUG-0056：失败退出恢复服务，保留数据库与 IPC，允许再次确认退出。
    harness.failClose=true;
    harness.app.emit('before-quit',{preventDefault(){}});
    await until(()=>harness.errors.some(error=>error.includes('退出尚未确认')));
    assert.equal(harness.quit,false);
    assert.equal((await call('projects:list')).ok,true);
    harness.failClose=false;
    await value('agents:exit',{id:added.id,agentId:agent.id});
    // 删除项目
    await value('project:delete', { id: added.id });
    assert.deepEqual(await value('projects:list'), []);
    await rejected('project:get', { id: added.id }, 'GOALLEAD_404');
  } finally {
    harness.app.emit('before-quit', { preventDefault() {} });
    await until(() => harness.quit);
    if (previousProfile === undefined) delete process.env.GOALLEAD_USER_DATA_DIR;
    else process.env.GOALLEAD_USER_DATA_DIR = previousProfile;
    await rm(root, { recursive: true, force: true });
  }
});
