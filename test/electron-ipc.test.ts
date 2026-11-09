import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtemp, mkdir, readFile, writeFile, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';
import { build } from 'esbuild';
import type { AgentDefinition, TaskDetail, TaskSummary, UsageSummary, WorkspaceSnapshot } from '../src/workspace-contract.ts';
import type { ProjectSummary } from '../src/electron/contract.ts';
import { IPC_CHANNELS } from '../src/electron/ipc-channels.ts';

async function until(predicate: () => boolean | Promise<boolean>) {
  for (let i = 0; i < 200; i++) { if (await predicate()) return; await new Promise(resolve => setTimeout(resolve, 10)); }
  throw Error('IPC harness timed out');
}

// Production main/Store/Workbench run unchanged. Only Electron OS surfaces and the remote Agent transport are replaced.
test('production main IPC：工作区任务、配置与用量，保留执行安全边界', async () => {
  const root = await mkdtemp(join(tmpdir(), 'goallead-main-ipc-'));
  await symlink(resolve('node_modules'), join(root, 'node_modules'), 'dir');
  const profile = join(root, 'profile');
  const previousProfile = process.env.GOALLEAD_USER_DATA_DIR;
  delete process.env.GOALLEAD_USER_DATA_DIR;
  const handlers = new Map<string, (event: unknown, input: unknown) => Promise<BridgeResultLike>>();
  type BridgeResultLike = { ok: boolean; value?: unknown; error?: { code: string; message: string } };
  const app = new EventEmitter();
  const harness = {
    app, handlers, windows: [] as MockWindow[], errors: [] as string[], opened: [] as string[], chosen: '', hold: false, holding: false, authRunning: false, ready: false, quit: false, failClose: false,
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
    ipcMain: {
      handle: (channel: string, fn: (event: unknown, input: unknown) => Promise<BridgeResultLike>) => {
        assert.equal(handlers.has(channel), false, `重复注册 IPC handler: ${channel}`);
        handlers.set(channel, fn);
      },
      removeHandler: (channel: string) => handlers.delete(channel),
    },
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
  await build({ entryPoints: [resolve('src/electron/main.ts')], outfile: bundle, bundle: true, external: ['pino'],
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
            const usage={entryId:'sdk-entry-'+input.agentId,timestamp:'2026-11-02T00:00:00.000Z',provider:'mock',model:'test',input:10,output:5,cacheRead:3,cacheWrite:2,totalTokens:20};
            request.onEvent({kind:'status',text:'usage',exitCode:null,usage});
            request.onEvent({kind:'status',text:'usage duplicate',exitCode:null,usage});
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
            if(harness.hold){harness.holding=true;try{await new Promise((resolve,reject)=>{if(request.signal.aborted)reject(Error('cancelled'));else request.signal.addEventListener('abort',()=>reject(Error('cancelled')),{once:true});});}finally{harness.holding=false;}}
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
    assert.deepEqual([...handlers.keys()].sort(), Object.values(IPC_CHANNELS).sort(), 'main 必须注册共享目录中的全部动作');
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
    const added = await value('project:add', { selectionId: selection.selectionId }) as ProjectSummary;
    assert.equal(added.name, 'repo');
    assert.equal(added.busy, false);
    assert.equal((await value('projects:list') as unknown[]).length, 1);
    // 过期与伪造的 selectionId 被拒绝
    await rejected('project:add', { selectionId: randomUUID() }, 'GOALLEAD_409');
    await rejected('tasks:get', { taskId: 'not-a-uuid' }, 'INVALID_INPUT');
    // OAuth：显式连接后，生产 providers:open 通过 URL 校验调用系统浏览器入口。
    const authState = await value('providers:connect', { provider: 'mock', authType: 'oauth' }) as { auth: { state: string } };
    assert.equal(authState.auth.state, 'running');
    await rejected('providers:connect', { provider: 'mock', authType: 'oauth', extra: true }, 'INVALID_INPUT');
    await rejected('providers:reply', { value: 'x'.repeat(16_001) }, 'INVALID_INPUT');
    await value('providers:open', { provider: 'mock' });
    assert.deepEqual(harness.opened, ['https://auth.example/authorize']);
    await value('providers:cancel');
    const snapshot = () => value('workspace:get') as Promise<WorkspaceSnapshot>;
    const detail = (taskId: string) => value('tasks:get', { taskId }) as Promise<TaskDetail>;
    const settled = (taskId: string) => until(async () => (await detail(taskId)).task.status === 'succeeded');
    const initial = await snapshot();
    assert.equal(initial.projects[0]?.id, added.id);
    assert.deepEqual(initial.tasks, []);
    assert.equal(initial.agents.length, 4);
    const createHandler = handlers.get('tasks:create')!;
    const sendHandler = handlers.get('tasks:send')!;
    let createCalls = 0;
    let sendCalls = 0;
    handlers.set('tasks:create', async (event, input) => {
      createCalls++;
      await createHandler(event, input);
      return { ok: false, error: { code: 'INTERNAL_ERROR', message: '创建响应丢失' } };
    });
    await rejected('tasks:create', { projectId: added.id, title: '已创建但响应丢失' }, 'INTERNAL_ERROR');
    const afterCreateLoss = await snapshot();
    assert.equal(afterCreateLoss.tasks.length, 1);
    assert.equal(afterCreateLoss.tasks[0]?.title, '已创建但响应丢失');
    const lostCreate = afterCreateLoss.tasks[0]!;
    handlers.set('tasks:send', async (event, input) => {
      sendCalls++;
      await sendHandler(event, input);
      return { ok: false, error: { code: 'INTERNAL_ERROR', message: '发送响应丢失' } };
    });
    await rejected('tasks:send', { taskId: lostCreate.id, text: '首次发送已提交' }, 'INTERNAL_ERROR');
    await settled(lostCreate.id);
    assert.equal((await detail(lostCreate.id)).messages.filter(message => message.role === 'user').length, 1);
    await rejected('tasks:send', { taskId: lostCreate.id, text: '核查后手动补充' }, 'INTERNAL_ERROR');
    await settled(lostCreate.id);
    assert.equal(sendCalls, 2, '只有明确的新发送才新建轮次，宿主不自动重放');
    assert.equal((await detail(lostCreate.id)).messages.filter(message => message.role === 'user').length, 2);
    handlers.set('tasks:create', createHandler);
    handlers.set('tasks:send', sendHandler);
    assert.equal(createCalls, 1);
    assert.equal((await snapshot()).tasks.length, 1);
    await value('tasks:exit', { taskId: lostCreate.id });
    await value('tasks:delete', { taskId: lostCreate.id });
    assert.equal((await value('usage:get', {}) as UsageSummary).entries, 1, '删除任务保留已去重用量');
    const beforeCreateFailure = await snapshot();
    handlers.set('tasks:create', async () => {
      createCalls++;
      return { ok: false, error: { code: 'INTERNAL_ERROR', message: '写入前失败' } };
    });
    await rejected('tasks:create', { projectId: added.id, title: '未提交任务' }, 'INTERNAL_ERROR');
    assert.equal((await snapshot()).tasks.length, beforeCreateFailure.tasks.length);
    handlers.set('tasks:create', createHandler);
    const general = initial.agents.find(agent => agent.role === 'general')!;
    const definitionInput = { name: '审阅配置', role: 'specialist', instructions: '只读审阅', model: null, toolIds: ['repository'], skillIds: ['review'] };
    const definition = await value('definitions:save', definitionInput) as AgentDefinition;
    const updated = await value('definitions:save', { ...definitionInput, id: definition.id, name: '新审阅名' }) as AgentDefinition;
    assert.equal(updated.name, '新审阅名');
    await value('definitions:archive', { id: definition.id, archived: true });
    assert.ok((await snapshot()).agents.some(agent => agent.id === definition.id && agent.archived), '停用配置保留在快照中以便启用');
    await rejected('definitions:archive', { id: general.id, archived: true }, 'GOALLEAD_409');
    await value('definitions:archive', { id: definition.id, archived: false });

    // Task 与参与会话拥有不同身份；对话和事件只属于当前任务。
    const task = await value('tasks:create', { projectId: added.id, title: '分析' }) as TaskSummary;
    const other = await value('tasks:create', { projectId: added.id, title: '隔离任务', model: { provider: 'mock', model: 'task-only', thinkingLevel: 'high' } }) as TaskSummary;
    assert.equal(other.participants[0]?.model.model, 'task-only');
    assert.equal(other.participants[0]?.model.thinkingLevel, 'high');
    assert.notEqual(task.id, task.primarySessionId);
    assert.equal(task.participants[0]?.definitionId, general.id);
    const joined = await value('tasks:join', { taskId: task.id, definitionId: definition.id }) as TaskSummary;
    assert.equal(joined.participants.length, 2);
    assert.equal((await value('tasks:join', { taskId: task.id, definitionId: definition.id }) as TaskSummary).participants.length, 2);
    await rejected('tasks:send', { taskId: task.id, sessionId: other.primarySessionId, text: '串任务' }, 'GOALLEAD_404');
    await value('tasks:send', { taskId: task.id, text: '这个项目是什么' });
    await settled(task.id);
    const first = await detail(task.id);
    assert.deepEqual(first.messages.map(message => message.role), ['user', 'assistant']);
    assert.match(first.messages[1]!.text, /Agent 回复/);
    assert.ok(first.messages.every(message => message.sessionId === task.primarySessionId));
    assert.deepEqual((await detail(other.id)).messages, []);
    assert.ok(first.events.some(event => event.kind === 'message'));
    const screenshotEvent = first.events.find(event => event.browser); assert.ok(screenshotEvent);
    assert.equal(screenshotEvent.browser?.workerId, task.primarySessionId);
    const browserDirectory = join(root, 'profile', 'data', 'agents', task.primarySessionId, 'browser');
    await mkdir(browserDirectory, { recursive: true });
    await writeFile(join(browserDirectory, 'shot.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64'));
    const screenshot = { taskId: task.id, sessionId: task.primarySessionId, eventId: screenshotEvent.id, path: 'shot.png' };
    assert.match(await value('tasks:screenshot', screenshot) as string, /^data:image\/png;base64,/);
    await rejected('tasks:screenshot', { ...screenshot, path: '../outside.png' }, 'GOALLEAD_403');
    await rejected('tasks:screenshot', { ...screenshot, path: 'unregistered.png' }, 'GOALLEAD_403');
    await rejected('tasks:screenshot', { ...screenshot, taskId: other.id }, 'GOALLEAD_404');
    await rejected('tasks:screenshot', { ...screenshot, sessionId: other.primarySessionId }, 'GOALLEAD_404');

    // 去重在真实宿主账本完成，筛选仍经正式 usage IPC。
    const usage = await value('usage:get', { taskId: task.id }) as UsageSummary;
    assert.equal(usage.entries, 1);
    assert.equal(usage.totals.totalTokens, 20);
    assert.equal(usage.byTask[0]?.taskId, task.id);
    assert.equal(usage.byAgent[0]?.definitionId, general.id);
    for (const filter of [{ taskId: task.id },
      { taskId: task.id, from: '2026-11-02T00:00:00Z', to: '2026-11-03T00:00:00Z' }]) {
      assert.equal((await value('usage:get', filter) as UsageSummary).totals.totalTokens, 20);
    }
    assert.equal((await value('usage:get', { taskId: other.id }) as UsageSummary).entries, 0);
    assert.equal((await value('usage:get', { to: '2026-11-02T00:00:00.000Z' }) as UsageSummary).entries, 0);
    assert.equal((await value('usage:get', { model: 'unknown' }) as UsageSummary).entries, 0);
    await value('diagnostics:renderer', { event: 'renderer.error', errorName: 'TypeError' });
    await rejected('diagnostics:renderer', { event: 'renderer.error', text: 'private renderer text' }, 'INVALID_INPUT');

    const ipcLogs = (await readFile(join(profile, 'logs', 'main.log'), 'utf8')).trim().split('\n').map(line => JSON.parse(line));
    const completedCreate = ipcLogs.find(entry => entry.event === 'ipc.end' && entry.channel === 'tasks:create' && entry.ok === true);
    const failedSend = ipcLogs.find(entry => entry.event === 'ipc.end' && entry.channel === 'tasks:send' && entry.ok === false);
    const rendererLog = ipcLogs.find(entry => entry.event === 'ipc.end' && entry.channel === 'diagnostics:renderer' && entry.ok === true);
    assert.ok(completedCreate?.requestId);
    assert.ok(failedSend?.requestId);
    assert.equal(failedSend.code, 'GOALLEAD_404');
    assert.ok(rendererLog?.requestId);

    // 发送期间拒绝重入；暂停实际停止，介入后沿用当前任务。
    harness.hold = true;
    await value('tasks:send', { taskId: task.id, text: '第二条' });
    await until(() => harness.holding);
    await rejected('tasks:send', { taskId: task.id, text: '第三条' }, 'GOALLEAD_409');
    await value('tasks:pause', { taskId: task.id });
    const paused = await detail(task.id);
    assert.equal(paused.task.status, 'paused');
    assert.equal(paused.runs[0]?.status, 'cancelled');
    await rejected('tasks:send', { taskId: task.id, text: '试图通过群聊绕过暂停' }, 'GOALLEAD_409');
    assert.equal((await detail(task.id)).task.status, 'paused');
    harness.hold = false;
    await value('tasks:intervene', { taskId: task.id, text: '简单修正后再继续' });
    await settled(task.id);
    assert.match((await detail(task.id)).messages.at(-1)!.text, /简单修正/);
    harness.hold = true;
    await value('tasks:send', { taskId: task.id, text: '取消当前执行' });
    await until(() => harness.holding);
    await value('tasks:cancel', { taskId: task.id });
    assert.equal((await detail(task.id)).task.status, 'cancelled');
    harness.hold = false;

    await value('tasks:send', { taskId: task.id, text: '触发人工请求' });
    await until(async () => (await detail(task.id)).task.pending.some(item => item.request?.requestId === 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'));
    assert.equal((await detail(task.id)).task.status, 'waiting');
    const answer = { taskId: task.id, sessionId: task.primarySessionId, requestId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', answer: { text: '公开价格' } };
    await rejected('tasks:answer', { ...answer, requestId: randomUUID() }, 'GOALLEAD_409');
    await rejected('tasks:answer', { ...answer, taskId: other.id }, 'GOALLEAD_404');
    await value('tasks:answer', answer);
    await settled(task.id);
    assert.equal((await detail(task.id)).messages.at(-1)!.text, '人工结果：公开价格');
    await rejected('tasks:answer', answer, 'GOALLEAD_409');

    await value('tasks:send', { taskId: task.id, text: '触发方案' });
    await until(async () => (await detail(task.id)).task.pending.some(item => item.plan?.planId === 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'));
    const plan = { taskId: task.id, sessionId: task.primarySessionId, planId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', revision: 1, accepted: true };
    await rejected('tasks:plan', { ...plan, planId: randomUUID() }, 'GOALLEAD_409');
    await rejected('tasks:plan', { ...plan, revision: 2 }, 'GOALLEAD_409');
    await rejected('tasks:plan', { ...plan, taskId: other.id }, 'GOALLEAD_404');
    await value('tasks:plan', plan);
    await settled(task.id);
    assert.equal((await detail(task.id)).messages.at(-1)!.text, '方案已确认');
    assert.equal((await value('usage:get', {}) as UsageSummary).entries, 2, '两个参与会话分别保留用量，同 session entry 不重复累计');

    // 正式任务API校验 UUID、空白、未知字段和任务/会话归属。
    await rejected('tasks:get', { taskId: 'not-a-uuid' }, 'INVALID_INPUT');
    await rejected('tasks:send', { taskId: task.id, text: '   ' }, 'INVALID_INPUT');
    await rejected('tasks:create', { projectId: added.id, title: ' ' }, 'INVALID_INPUT');
    await rejected('tasks:create', { projectId: added.id, title: '非法模型', model: { provider: 'mock', model: 'bad', thinkingLevel: 'invalid' } }, 'INVALID_INPUT');
    await rejected('tasks:create', { projectId: randomUUID(), title: '不存在项目' }, 'GOALLEAD_404');
    await rejected('tasks:send', { taskId: task.id, text: 'ok', cwd: '/tmp' }, 'INVALID_INPUT');
    await rejected('tasks:get', { taskId: task.id, projectId: added.id }, 'INVALID_INPUT');
    await rejected('tasks:get', { taskId: randomUUID() }, 'GOALLEAD_404');
    await rejected('tasks:send', { taskId: task.id, sessionId: 'not-a-uuid', text: 'ok' }, 'INVALID_INPUT');
    await rejected('definitions:save', { ...definitionInput, name: ' ' }, 'INVALID_INPUT');
    await rejected('definitions:save', { ...definitionInput, cwd: '/tmp' }, 'INVALID_INPUT');
    await rejected('usage:get', { taskId: 'bad' }, 'INVALID_INPUT');
    await rejected('usage:get', { from: '2026-11-03T00:00:00Z', to: '2026-11-02T00:00:00Z' }, 'INVALID_INPUT');
    await rejected('usage:get', { extra: true }, 'INVALID_INPUT');
    await rejected('workspace:get', { extra: true }, 'INVALID_INPUT');
    const untrusted = await call('workspace:get', undefined, { sender: window.webContents, senderFrame: { url: 'https://evil.example/' } });
    assert.equal(untrusted.error?.code, 'GOALLEAD_403');
    const wrongSender = await call('workspace:get', undefined, { sender: {}, senderFrame: window.webContents.mainFrame });
    assert.equal(wrongSender.error?.code, 'GOALLEAD_403');
    const childFrame = await call('workspace:get', undefined, { sender: window.webContents, senderFrame: { url: 'goallead://app/index.html' } });
    assert.equal(childFrame.error?.code, 'GOALLEAD_403');
    const originalUrl = window.webContents.mainFrame.url;
    window.webContents.mainFrame.url = 'https://evil.example/';
    assert.equal((await call('workspace:get')).error?.code, 'GOALLEAD_403');
    window.webContents.mainFrame.url = originalUrl;
    // 常驻 Agent 尚未退出时不能删除项目
    await rejected('project:delete',{id:added.id},'GOALLEAD_409');
    // BUG-0056：失败退出恢复服务，保留数据库与 IPC，允许再次确认退出。
    harness.failClose=true;
    harness.app.emit('before-quit',{preventDefault(){}});
    await until(()=>harness.errors.some(error=>error.includes('退出尚未确认')));
    assert.equal(harness.quit,false);
    assert.equal((await call('projects:list')).ok,true);
    harness.failClose=false;
    await value('tasks:exit', { taskId: task.id });
    await value('tasks:delete', { taskId: task.id });
    await rejected('tasks:get', { taskId: task.id }, 'GOALLEAD_404');
    assert.equal((await value('usage:get', {}) as UsageSummary).byTask[0]?.available, false);
    // 删除项目
    await value('project:delete', { id: added.id });
    assert.deepEqual(await value('projects:list'), []);
    await rejected('tasks:create', { projectId: added.id, title: '已删除项目' }, 'GOALLEAD_404');
  } catch (error) {
    console.error('IPC primary failure', error, harness.errors);
    throw error;
  } finally {
    harness.failClose = false; harness.hold = false;
    harness.app.emit('before-quit', { preventDefault() {} });
    await until(() => harness.quit);
    if (previousProfile === undefined) delete process.env.GOALLEAD_USER_DATA_DIR;
    else process.env.GOALLEAD_USER_DATA_DIR = previousProfile;
    await rm(root, { recursive: true, force: true });
  }
});
