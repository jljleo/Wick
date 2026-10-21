import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';
import { build } from 'esbuild';
import { Store } from '../src/store.ts';
import { git, snapshot } from '../src/repository.ts';
import type { BridgeResult } from '../src/electron/contract.ts';

async function until(predicate: () => boolean | Promise<boolean>) {
  for (let i = 0; i < 200; i++) { if (await predicate()) return; await new Promise(resolve => setTimeout(resolve, 10)); }
  throw Error('IPC harness timed out');
}

// Production main/Store/Workbench/Git run unchanged. Only Electron OS surfaces and remote Agent transport are replaced.
test('production main IPC enforces ownership, empty workspace context and close-save tokens', async () => {
  const root = await mkdtemp(join(tmpdir(), 'codelead-main-ipc-'));
  const profile = join(root, 'profile');
  const previousProfile = process.env.CODELEAD_USER_DATA_DIR;
  process.env.CODELEAD_USER_DATA_DIR = profile;
  const handlers = new Map<string, (event: unknown, input: unknown) => Promise<BridgeResult<unknown>>>();
  const app = new EventEmitter();
  const harness = {
    app, handlers, windows: [] as MockWindow[], errors: [] as string[], chosen: '', hold: false,
    ready: false, quit: false, currentResult: 'plan',
  };
  class MockWindow extends EventEmitter {
    destroyed = false;
    sends: { channel: string; token: string }[] = [];
    webContents = Object.assign(new EventEmitter(), {
      mainFrame: { url: 'codelead://app/index.html' }, setWindowOpenHandler() {},
      send: (channel: string, token: string) => { this.sends.push({ channel, token }); },
    });
    constructor() { super(); harness.windows.push(this); }
    async loadURL() { harness.ready = true; }
    isDestroyed() { return this.destroyed; }
    isMinimized() { return false; }
    restore() {} focus() {}
    close() {
      let prevented = false;
      this.emit('close', { preventDefault() { prevented = true; } });
      if (!prevented) { this.destroyed = true; this.emit('closed'); }
    }
  }
  const electron = {
    BrowserWindow: MockWindow,
    app: Object.assign(app, { setName() {}, setPath() {}, getPath: () => profile,
      getAppPath: () => root, requestSingleInstanceLock: () => true, whenReady: async () => {},
      quit: () => { harness.quit = true; } }),
    ipcMain: { handle: (channel: string, handler: (event: unknown, input: unknown) => Promise<BridgeResult<unknown>>) => handlers.set(channel, handler),
      removeHandler: (channel: string) => handlers.delete(channel) },
    protocol: { registerSchemesAsPrivileged() {}, handle() {} },
    shell: { async openExternal() {} }, utilityProcess: {},
    dialog: { async showSaveDialog() { return { canceled: false, filePath: harness.chosen }; }, async showOpenDialog() { return { canceled: false, filePaths: [harness.chosen] }; },
      async showMessageBox() { return { response: 0 }; },
      showErrorBox: (title: string, message: string) => harness.errors.push(title + ': ' + message) },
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
          snapshot(){return {settings,catalog:[{id:'mock',name:'Mock',configured:true,authTypes:['api_key'],models:[{id:'test',name:'Test',thinkingLevels:['medium','high']}]}],locked:this.busy(),available:true,detail:'',auth:{state:'idle'},authProvider:null};}
          async configure(input){Object.assign(settings,input);return this.snapshot();}
          async run(request){
            request.onEvent({kind:'status',text:'isolated transport',exitCode:null});
            if(harness.hold)await new Promise((resolve,reject)=>request.signal.addEventListener('abort',()=>reject(Error('cancelled')),{once:true}));
            if(request.kind==='coding')return null;
            return {kind:request.kind==='review'?'review':harness.currentResult,title:'test',message:'answer',questions:[],
              plan:request.kind==='analysis'&&harness.currentResult==='plan'?{goal:'goal',scope:['scope'],steps:[{title:'step',detail:'detail'}],acceptance:['check'],risks:[]}:null,
              evidence:[],findings:[],checks:[],diagram:{nodes:[],edges:[]}};
          }
        }` }));
    } }] });
  let fixtureStore: Store | undefined;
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
      if (!result.ok && code) assert.equal(result.error.code, code, channel);
    };
    const createProject = async (name: string) => {
      const path = join(root, name); await mkdir(path); await git(path, ['init', '-q']);
      await writeFile(join(path, 'file.txt'), 'source\n'); await git(path, ['add', '.']);
      await git(path, ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-q', '-m', 'initial']);
      harness.chosen = path;
      const selection = await value('project:choose') as { selectionId: string };
      const added = await value('project:add', { selectionId: selection.selectionId, name }) as { id: string };
      return await value('project:get', { id: added.id }) as import('../src/workspace-domain.ts').ProjectView;
    };
    const first = await createProject('first'), second = await createProject('second');
    const sid = first.session.id;
    const sibling = await value('session:new', { id: first.id, workspaceId: first.workspace.id }) as { id: string };
    const customModel = { provider: 'mock', model: 'test', thinkingLevel: 'high' };
    const withModel = await value('session:new', { id: first.id, workspaceId: first.workspace.id, model: customModel }) as { id: string };
    assert.deepEqual((await value('project:get', { id: first.id, sessionId: withModel.id }) as { session: { model: unknown } }).session.model, customModel);
    const foreignScope = { id: second.id, sessionId: sid };
    for (const [channel, extra] of [
      ['project:get', {}], ['events:get', { after: 0 }],
      ['source:get', { path: 'file.txt', start: 1, end: 1 }],
      ['analysis:start', { text: 'hello', intent: 'ask' }],
      ['session:rename', { title: 'bad' }], ['session:draft', { draft: 'bad', intent: 'ask' }],
      ['session:model', { model: first.session.model }], ['session:visit', {}],
      ['session:archive', { archived: true }], ['session:delete', {}], ['run:cancel', {}],
      ['task:execute', { task: randomUUID(), version: randomUUID() }],
      ['task:accept', { task: randomUUID() }], ['memory:confirm', { memoryId: randomUUID() }],
    ] satisfies [string, object][]) await rejected(channel, { ...foreignScope, ...extra }, 'CODELEAD_403');
    for (const channel of ['workspace:get', 'workspace:status', 'workspace:capability', 'session:list', 'session:new']) {
      await rejected(channel, { id: second.id, workspaceId: first.workspace.id }, 'CODELEAD_403');
    }
    await rejected('workspace:rename', { id: second.id, workspaceId: first.workspace.id, name: 'bad' }, 'CODELEAD_403');
    await value('workspace:rename', { id: first.id, workspaceId: first.workspace.id, name: 'Renamed workspace' });
    const untrusted = await call('status:get', undefined, { ...trusted, senderFrame: { url: 'codelead://app/index.html' } });
    assert.equal(untrusted.ok, false);
    const foreignUrl = window.webContents.mainFrame.url;
    window.webContents.mainFrame.url = 'https://example.com';
    assert.equal((await call('status:get')).ok, false); window.webContents.mainFrame.url = foreignUrl;
    await rejected('project:get', { id: 'invalid-id' }, 'INVALID_INPUT');
    await value('session:draft', { id: first.id, sessionId: sid, draft: 'saved draft', intent: 'ask' });
    await value('session:rename', { id: first.id, sessionId: sid, title: 'renamed' });
    await value('session:model', { id: first.id, sessionId: sid, model: { ...first.session.model, thinkingLevel: 'high' } });
    await rejected('session:model', { id: first.id, sessionId: sid, model: { ...first.session.model, thinkingLevel: 'max' } }, 'CODELEAD_409');
    await value('session:visit', { id: first.id, sessionId: sid });
    await value('session:archive', { id: first.id, sessionId: sibling.id, archived: true });
    const navigation=(await value('status:get') as {navigation:import('../src/workspace-domain.ts').NavigationProject[]}).navigation;
    assert.equal(navigation.length,2);
    assert.ok(navigation.find(p=>p.id===first.id)?.workspaces.find(w=>w.id===first.workspace.id)?.sessions.find(s=>s.id===sibling.id)?.archivedAt);
    await value('session:archive', { id: first.id, sessionId: sibling.id, archived: false });
    assert.deepEqual(await value('source:get', { id: first.id, sessionId: sid, path: 'file.txt', start: 1, end: 1 }), [{ number: 1, text: 'source' }]);
    await value('analysis:start', { id: first.id, sessionId: sid, text: 'make plan', intent: 'plan' });
    await until(async () => {
      const current = await value('project:get', { id: first.id, sessionId: sid }) as typeof first;
      return current.runs.every(run => run.status !== 'running');
    });
    let current = await value('project:get', { id: first.id, sessionId: sid }) as typeof first;
    const task = current.tasks[0]; assert.ok(task);
    const conversation = current.messages.find(message => message.role === 'user'); assert.ok(conversation);
    await rejected('source:get', { id: first.id, sessionId: sibling.id, path: 'conversation:' + conversation.id, start: 1, end: 1 }, 'CODELEAD_403');
    await rejected('task:execute', { id: first.id, sessionId: sibling.id, task: task.id, version: task.version }, 'CODELEAD_404');
    await rejected('task:accept', { id: first.id, sessionId: sibling.id, task: task.id }, 'CODELEAD_404');
    const events = await value('events:get', { id: first.id, sessionId: sid, after: 0 }) as { text: string }[];
    assert.ok(events.some(event => event.text === 'isolated transport'));
    assert.deepEqual(await value('events:get', { id: first.id, sessionId: sibling.id, after: 0 }), []);
    await value('task:execute', { id: first.id, sessionId: sid, task: task.id, version: task.version });
    await until(async () => {
      current = await value('project:get', { id: first.id, sessionId: sid }) as typeof first;
      return current.tasks[0]?.status === 'needs_review';
    });
    await value('task:accept', { id: first.id, sessionId: sid, task: task.id });
    fixtureStore = new Store(join(profile, 'data', 'codelead.sqlite'));
    const memoryId = randomUUID(), revision = await snapshot(first.path);
    fixtureStore.updateScoped(first.id, sid, project => project.memory.push({ id: memoryId, originSessionId: sid,
      claim: 'candidate', evidence: [], snapshot: revision, createdAt: new Date().toISOString(), status: 'candidate' }));
    await rejected('memory:confirm', { id: first.id, sessionId: sibling.id, memoryId }, 'CODELEAD_403');
    await value('memory:confirm', { id: first.id, sessionId: sid, memoryId });
    const dependentMemoryId=randomUUID();
    fixtureStore.updateScoped(first.id,sid,project=>project.memory.push({id:dependentMemoryId,originSessionId:sid,
      claim:'dependent conversation knowledge',status:'confirmed',snapshot:revision,createdAt:new Date().toISOString(),
      evidence:[{path:'conversation:'+conversation.id,startLine:1,endLine:1,quote:conversation.text,claim:'dependent conversation knowledge',verification:'verified',reason:'matches',snapshot:revision}]}));
    // Binding an existing worktree must produce a usable context before it has any session.
    const worktree = join(root, 'worktree'); await git(first.path, ['worktree', 'add', '-q', '-b', 'extra', worktree]);
    harness.chosen = worktree;
    const choice = await value('workspace:choose') as { selectionId: string; path: string };
    const workspace = await value('workspace:add', { id: first.id, selectionId: choice.selectionId, name: 'Empty' }) as { id: string };
    const empty = await value('workspace:get', { id: first.id, workspaceId: workspace.id }) as import('../src/workspace-domain.ts').WorkspaceView;
    assert.equal(empty.session, null); assert.deepEqual(empty.messages, []); assert.deepEqual(empty.sessions, []);
    await value('session:new', { id: first.id, workspaceId: workspace.id });
    harness.chosen=join(root,'created-worktree');
    const destination=await value('workspace:destination') as {selectionId:string};
    const created=await value('workspace:create',{id:first.id,workspaceId:workspace.id,selectionId:destination.selectionId,branch:'codex/new'}) as {id:string};
    assert.ok(created.id);
    await rejected('workspace:create',{id:first.id,workspaceId:workspace.id,selectionId:destination.selectionId,branch:'codex/replay'},'CODELEAD_409');
    const localPath=join(root,'local-project');await mkdir(localPath);harness.chosen=localPath;
    const localChoice=await value('project:choose') as {selectionId:string};
    const localProject=await value('project:add',{selectionId:localChoice.selectionId}) as {id:string};
    const localView=await value('project:get',{id:localProject.id}) as typeof first;
    assert.equal((await value('workspace:capability',{id:localProject.id,workspaceId:localView.workspace.id}) as {available:boolean}).available,false);
    await rejected('workspace:create',{id:localProject.id,workspaceId:localView.workspace.id,operationId:randomUUID(),branch:'codex/local'},'CODELEAD_409');
    const operationId=randomUUID();
    const automatic=await value('workspace:create',{id:first.id,workspaceId:first.workspace.id,operationId,branch:'codex/automatic'}) as {id:string};
    assert.equal((await value('workspace:create',{id:first.id,workspaceId:first.workspace.id,operationId,branch:'codex/automatic'}) as {id:string}).id,automatic.id);
    harness.hold = true;
    const run = await value('analysis:start', { id: first.id, sessionId: sid, text: 'wait for stop', intent: 'ask' }) as { id: string };
    await rejected('project:delete',{id:first.id},'CODELEAD_409');
    await rejected('session:delete',{id:first.id,sessionId:sid},'CODELEAD_409');
    await rejected('run:cancel', { id: first.id, sessionId: sibling.id, runId: run.id }, 'CODELEAD_409');
    await rejected('run:cancel', { id: first.id, sessionId: sid, runId: randomUUID() }, 'CODELEAD_409');
    const siblingRun=await value('analysis:start',{id:first.id,sessionId:sibling.id,text:'parallel sibling',intent:'ask'}) as {id:string};
    await value('session:model',{id:second.id,sessionId:second.session.id,model:second.session.model});
    await value('run:cancel', { id: first.id, sessionId: sid, runId: run.id });
    await until(async () => {
      const latest = await value('project:get', { id: first.id, sessionId: sid }) as typeof first;
      return latest.runs.every(item => item.status !== 'running');
    });
    assert.equal((await value('project:get',{id:first.id,sessionId:sibling.id}) as typeof first).runs.at(-1)?.status,'running');
    await value('run:cancel',{id:first.id,sessionId:sibling.id,runId:siblingRun.id});
    await until(async()=>((await value('project:get',{id:first.id,sessionId:sibling.id}) as typeof first).runs.at(-1)?.status!=='running'));
    harness.hold = false;
    await value('session:archive',{id:first.id,sessionId:sid,archived:true});
    await value('session:delete',{id:first.id,sessionId:sid});
    await rejected('project:get',{id:first.id,sessionId:sid},'CODELEAD_403');
    assert.equal(fixtureStore.events(first.id,0).some(event=>event.runId===run.id),false);
    assert.equal(fixtureStore.view(first.id,sibling.id).memory.some(memory=>memory.id===dependentMemoryId),false);
    await value('session:delete',{id:second.id,sessionId:second.session.id});
    const emptyAfterDelete=await value('project:get',{id:second.id}) as import('../src/workspace-domain.ts').WorkspaceView;
    assert.equal(emptyAfterDelete.session,null);
    await value('project:delete',{id:second.id});
    await rejected('project:get',{id:second.id},'CODELEAD_404');
    await value('agent:model', { version: 1, provider: 'mock', model: 'test', thinkingLevel: 'high', timeoutMinutes: 5, maxTurns: 16 });
    const third = await createProject('third');
    assert.equal(third.session.model.thinkingLevel, 'high');
    await value('project:delete', { id: third.id });

    // Quitting also waits for a save result, and a failed save leaves services usable.
    app.emit('before-quit', { preventDefault() {} });
    const quitToken = window.sends.at(-1)?.token; assert.ok(quitToken);
    await value('window:flush-result', { token: quitToken, saved: false });
    await until(() => harness.errors.length === 1);
    assert.equal(harness.quit, false);
    assert.ok(await value('status:get'));
    // Wrong tokens cannot close a window. An explicit save failure preserves the window; retry succeeds.
    window.close();
    assert.equal(window.destroyed, false);
    const firstToken = window.sends.at(-1)?.token; assert.ok(firstToken);
    await rejected('window:flush-result', { token: randomUUID(), saved: true }, 'CODELEAD_409');
    await value('window:flush-result', { token: firstToken, saved: false });
    await until(() => harness.errors.length === 2);
    assert.equal(window.destroyed, false);
    window.close();
    const secondToken = window.sends.at(-1)?.token; assert.ok(secondToken); assert.notEqual(secondToken, firstToken);
    await rejected('window:flush-result', { token: firstToken, saved: true }, 'CODELEAD_409');
    await value('window:flush-result', { token: secondToken, saved: true });
    await until(() => window.destroyed);
    app.emit('before-quit', { preventDefault() {} });
    await until(() => harness.quit);
  } finally {
    fixtureStore?.close(); Reflect.deleteProperty(globalThis, harnessKey);
    if (previousProfile === undefined) delete process.env.CODELEAD_USER_DATA_DIR;
    else process.env.CODELEAD_USER_DATA_DIR = previousProfile;
    await rm(root, { recursive: true, force: true });
  }
});
