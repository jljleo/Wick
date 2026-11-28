// Built React renderer in Electron with a strict synthetic Browser Agent API (v2 visual workspace).
import { app, BrowserWindow, nativeImage, session } from 'electron';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { cp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { contentSecurityPolicy } from '../../src/electron/csp.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const directory = process.argv[2];
const output = join(root, 'work/react-workspace-ui');
const contentTypes = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
};
app.setPath('userData', join(directory, 'profile'));
if (process.platform === 'darwin') app.setActivationPolicy('prohibited');
app.on('window-all-closed', () => {});

function gitText(args) {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
}

function worktreeEvidence() {
  const head = gitText(['rev-parse', 'HEAD']).trim();
  const diff = gitText(['diff', 'HEAD', '--binary']);
  const status = gitText(['status', '--porcelain=v1', '-z']);
  const untracked = gitText(['ls-files', '--others', '--exclude-standard', '-z'])
    .split('\0').filter(Boolean).sort();
  const sourceTestDiff = gitText(['diff', 'HEAD', '--binary', '--', 'src', 'test']);
  const sourceTestUntracked = gitText(['ls-files', '--others', '--exclude-standard', '-z', '--', 'src', 'test'])
    .split('\0').filter(Boolean).sort();
  const sourceTest = createHash('sha256');
  sourceTest.update(sourceTestDiff);
  for (const path of sourceTestUntracked) {
    sourceTest.update('\0').update(path).update('\0').update(readFileSync(join(root, path))).update('\0');
  }
  const worktree = createHash('sha256');
  worktree.update(diff).update('\0').update(status);
  for (const path of untracked) {
    worktree.update(path).update('\0').update(readFileSync(join(root, path))).update('\0');
  }
  return {
    head,
    diffSha256: createHash('sha256').update(diff).digest('hex'),
    worktreeSha256: worktree.digest('hex'),
    sourceTestSha256: sourceTest.digest('hex'),
    dirty: status.length > 0,
  };
}

async function rendererBuildEvidence() {
  const renderer = join(root, 'dist', 'renderer');
  const files = ['index.html', ...(await readdir(join(renderer, 'assets'))).sort().map(name => join('assets', name))];
  const hash = createHash('sha256');
  for (const file of files) hash.update(file).update('\0').update(await readFile(join(renderer, file))).update('\0');
  return { sha256: hash.digest('hex'), files: files.length };
}

function pngSize(buffer) {
  assert.equal(buffer.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', '不是有效 PNG');
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

function createSyntheticImages() {
  const w = 320;
  const h = 180;
  const buf = Buffer.alloc(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const i = (y * w + x) * 4;
      let b = 0xfd;
      let g = 0xf8;
      let r = 0xf8;
      if (y >= 16 && y < 44 && x >= 16 && x < w - 16) {
        b = 0xec;
        g = 0x53;
        r = 0x72;
      } else if (y >= 60 && y < 108 && x >= 16 && x < w - 16) {
        b = 0xff;
        g = 0xf6;
        r = 0xf4;
      } else if (y >= 124 && y < 156 && x >= 16 && x < 120) {
        b = 0x65;
        g = 0x9a;
        r = 0x1a;
      }
      buf[i] = b;
      buf[i + 1] = g;
      buf[i + 2] = r;
      buf[i + 3] = 0xff;
    }
  }
  const image = nativeImage.createFromBitmap(buf, { width: w, height: h });
  return {
    pngDataUrl: image.toDataURL(),
  };
}

const ids = {
  waiting: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  complete: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  archived: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
  waitingSession: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
  completeSession: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
  archivedSession: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
  request: '11111111-1111-4111-8111-111111111111',
  completeRun: '22222222-2222-4222-8222-222222222222',
  archivedRun: '33333333-3333-4333-8333-333333333333',
  failureRun: '44444444-4444-4444-8444-444444444444',
};
const at = '2026-11-11T04:00:00.000Z';
const scenarioNames = [
  'loading',
  'workspace',
  'startup-model-lock',
  'navigation',
  'task-draft-and-records',
  'long-title-and-result-card',
  'new-task-authorization',
  'create-result-unknown',
  'create-conflict',
  'create-success',
  'pending-request',
  'screenshot-and-record',
  'narrow-pending-card',
  'model-failure-recovery',
  'task-read-retry',
  'long-conversation-scroll',
  'overlay-escape-stack',
  'finished-intervention-reconciliation',
  'stop-archive-unarchive-delete',
  'empty',
  'refresh-error',
  'browser-pairing-and-tabs',
  'usage',
  'settings',
];

const mock = `
const ids = ${JSON.stringify(ids)}, at = '${at}';
const pngDataUrl = '__GOALLEAD_PNG_DATA_URL__';
const model = {provider:'fixture', model:'one', thinkingLevel:'medium'};
const tools = ['list_tabs','open_tab','focus_tab','navigate','observe','click','fill','press','scroll','wait_for','submit_plan','request_user_input','load_skill'];
const skills = ['browser-use','research','review','planning'];
function participant(sessionId, status='exited', action='等待下一步') {
  return {sessionId,name:'Browser Agent',toolIds:tools,skillIds:skills,status,action,error:null,model:{...model}};
}
function summary(input) {
  return {
    id:input.id,title:input.title,primarySessionId:input.sessionId,paused:false,archivedAt:input.archivedAt ?? null,
    createdAt:input.createdAt ?? at,updatedAt:input.updatedAt ?? at,status:input.status,action:input.action,
    error:input.error ?? null,failure:input.failure ?? null,
    latestRun:input.latestRun ?? null,browserOutcomeUncertain:false,
    participants:[participant(input.sessionId,input.participantStatus ?? 'exited',input.action)],
    pending:input.pending ?? [],usage:input.usage ?? null,
  };
}
const waitingPending = {sessionId:ids.waitingSession,agentName:'Browser Agent',request:{
  requestId:ids.request,kind:'input',prompt:'只核对公开来源，还是也纳入社区讨论？',options:[]
},plan:null};
const waitingTask = summary({
  id:ids.waiting,sessionId:ids.waitingSession,title:'核对公开价格页',status:'waiting',participantStatus:'exited',
  action:'等待你确认资料范围',updatedAt:'2026-11-11T05:00:00.000Z',pending:[waitingPending],
});
const completedTask = summary({
  id:ids.complete,sessionId:ids.completeSession,title:'整理三家产品功能',status:'succeeded',
  action:'已整理并核对公开页面',updatedAt:'2026-11-11T03:00:00.000Z',
  latestRun:{id:ids.completeRun,agentId:ids.completeSession,senderAgentId:null,status:'succeeded',
    text:'整理三家产品功能',result:'三家产品的核心功能与公开定价已整理。',error:null,startedAt:at,finishedAt:'2026-11-11T04:20:00.000Z'},
});
const archivedTask = summary({
  id:ids.archived,sessionId:ids.archivedSession,title:'旧版官网对比',status:'succeeded',
  action:'归档前已完成',archivedAt:'2026-11-10T08:00:00.000Z',updatedAt:'2026-11-10T08:00:00.000Z',
  latestRun:{id:ids.archivedRun,agentId:ids.archivedSession,senderAgentId:null,status:'succeeded',
    text:'旧版官网对比',result:'旧版官网信息已归档。',error:null,startedAt:at,finishedAt:at},
});
function clone(value) { return structuredClone(value); }
function message(task, text, role='assistant') {
  return {id:crypto.randomUUID(),role,text,at,senderAgentId:null,runId:task.latestRun?.id ?? null,
    sessionId:task.primarySessionId,agentName:'Browser Agent',senderName:role==='user'?'你':null};
}
function screenshotEvent(task) {
  const runId = task.latestRun?.id ?? ids.completeRun;
  return {id:task.id===ids.complete ? 71 : 72,agentId:task.primarySessionId,runId,at,kind:'change',
    text:'浏览器已登记公开页面静态截图',exitCode:0,browser:{executionId:runId,workerId:task.primarySessionId,
      session:'browser',phase:'finished',outcome:'completed',screenshots:['page.png'],truncated:false}};
}
function browserFailureEvents(task) {
  const runId=task.latestRun?.id;
  if(task.status!=='failed' || !runId || !fixture.failureBrowserOutcome) return [];
  const browser={executionId:runId,workerId:task.primarySessionId,session:'browser',screenshots:[],truncated:false};
  return [
    {id:81,agentId:task.primarySessionId,runId,at,kind:'change',text:'浏览器动作开始',exitCode:null,
      browser:{...browser,phase:'started',outcome:null}},
    {id:82,agentId:task.primarySessionId,runId,at,kind:'change',text:'浏览器动作完成',exitCode:0,
      browser:{...browser,phase:'finished',outcome:fixture.failureBrowserOutcome,
        screenshots:fixture.failureBrowserOutcome==='unavailable'?[]:['failure.png']}},
  ];
}
function detail(id) {
  const task = fixture.state.tasks.find(item=>item.id===id);
  if (!task) { const error=new Error('找不到该任务。');error.code='GOALLEAD_404';error.name='GOALLEAD_404';throw error; }
  const messages = fixture.messageBurst
    ? Array.from({length:fixture.messageBurst},(_,index)=>message(task,'第 ' + (index + 1) + ' 条长对话记录：公开来源、适用范围与证据日期需要逐项核对。',index % 3 === 0 ? 'user' : 'assistant'))
    : task.status==='waiting'
      ? [message(task,'我会先确认来源范围，再打开公开页面。')]
      : [message(task,'已查看公开页面。'),message(task,'只使用公开来源','user')];
  const baseEvents = task.status==='succeeded'?[screenshotEvent(task)]:browserFailureEvents(task);
  return {
    task:clone(task),
    messages,
    events:baseEvents,
    runs:task.latestRun?[clone(task.latestRun)]:[],
    messageCursor:messages.length,
  };
}
function find(id) {
  const task=fixture.state.tasks.find(item=>item.id===id);
  if(!task)throw new Error('找不到该任务。');
  return task;
}
window.fixture = {
  ids, pngDataUrl, calls:[], reads:0, holdWorkspace:true, releaseWorkspace:null, failRead:false, failDetail:false,
  createMode:'ok', failSend:false, failIntervention:false, failSubmission:false, submissions:[], messageBurst:0,
  failureBrowserOutcome:null,
  nextTabId:20,
  browserTree:{
    running:true,
    port:37219,
    error:null,
    pendingPairings:[],
    browsers:[{
      browserId:'chrome-main',
      browserName:'Chrome',
      connectedAt:1,
      tabs:[
        {tabId:11,windowId:1,title:'公开价格页',url:'https://pricing.example.com',active:true,pinned:false,debuggerAttached:true,favIconUrl:'https://pricing.example.com/favicon.ico'},
        {tabId:12,windowId:1,title:'竞品对比页',url:'https://compare.example.com',active:false,pinned:false,debuggerAttached:false},
      ],
    }],
  },
  bridgeInfo:{
    running:true,
    port:37219,
    error:null,
    extensionPath:'/Applications/CodeLead/extensions/chromium',
    pairedBrowsers:[{browserId:'chrome-main',browserName:'Chrome',approvedAt:1,connected:true}],
  },
  restoreWaiting:()=>{
    const task=find(ids.waiting);
    task.pending=[clone(waitingPending)];task.status='waiting';task.paused=false;task.archivedAt=null;
    task.title='核对公开价格页';task.error=null;task.failure=null;task.latestRun=null;
    task.browserOutcomeReviewedRunId=null;task.browserOutcomeUncertain=false;fixture.failureBrowserOutcome=null;
    task.action='等待你确认资料范围';task.updatedAt=new Date().toISOString();
    task.participants=task.participants.map(item=>({...item,status:'exited',action:task.action}));
    fixture.model.locked=false;
    window.dispatchEvent(new Event('focus'));
  },
  showFailure:(code='authentication',browserOutcome=null)=>{
    const task=find(ids.waiting);
    const error=code==='authentication'
      ? '模型认证失败或已失效。请重新连接供应商账号，再继续任务。'
      : '无法连接模型服务，或供应商暂时不可用。请检查网络后重试。';
    const failure={code,detail:code==='authentication'
      ? 'HTTP 401 Unauthorized: invalid_grant'
      : 'fetch failed: ECONNRESET'};
    task.title='核对模型失败恢复';task.pending=[];task.status='failed';task.error=error;task.failure=failure;
    task.browserOutcomeReviewedRunId=null;fixture.failureBrowserOutcome=browserOutcome;
    task.browserOutcomeUncertain=!!browserOutcome && browserOutcome!=='unavailable';
    task.action='请求未完成';task.latestRun={id:ids.failureRun,agentId:ids.waitingSession,senderAgentId:null,
      status:'failed',text:'再次核对公开价格',result:null,error,failure,startedAt:at,
      finishedAt:'2026-11-11T05:30:00.000Z'};
    task.updatedAt=new Date().toISOString();
    task.participants=task.participants.map(item=>({...item,status:'idle',action:task.action}));
    fixture.model.locked=true;
    window.dispatchEvent(new Event('focus'));
  },
  createOperations:new Map(),
  state:{
    tasks:[waitingTask,completedTask,archivedTask],busy:false,
    skills:[{id:'browser-use',name:'Browser Use',description:'执行网页任务'}],
  },
  model:{
    settings:{version:3,agent:{...model},timeoutMinutes:5,maxTurns:16},
    catalog:[
      {id:'fixture',name:'合成供应商',configured:true,authTypes:['api_key'],models:[
        {id:'one',name:'合成模型',thinkingLevels:['low','medium','high']},
        {id:'two',name:'候选模型',thinkingLevels:['low','high']},
      ]},
      {id:'other',name:'待连接供应商',configured:false,authTypes:['oauth'],models:[]},
    ],
    locked:false,configurationLocked:false,available:true,detail:'',auth:{state:'idle'},authProvider:null,
  },
  detail,
  companionListeners:new Set(),
  companion:{
    mode:window.innerWidth>=700?'wide':'expanded',
    hotkey:'Alt+Space',
    hotkeyConflict:false,
    bounds:{x:200,y:80,width:window.innerWidth,height:window.innerHeight},
  },
};
window.goallead={
  cspNonce:'__GOALLEAD_CSP_NONCE__',
  getWorkspace:async()=>{
    fixture.reads++;
    if(fixture.failRead)throw new Error('读取工作区失败');
    if(fixture.holdWorkspace)await new Promise(resolve=>fixture.releaseWorkspace=resolve);
    fixture.holdWorkspace=false;
    return clone(fixture.state);
  },
  getTask:async({taskId})=>{
    if(fixture.failDetail)throw new Error('读取任务失败');
    return clone(detail(taskId));
  },
  createTask:async input=>{
    fixture.calls.push({method:'create',input});
    if(input.operationId && fixture.createOperations.has(input.operationId)){
      return clone(fixture.createOperations.get(input.operationId));
    }
    if(fixture.createMode==='conflict'){
      const error=new Error('任务、设置或认证进行中，请完成后重试。');
      error.code='GOALLEAD_409';error.name='GOALLEAD_409';throw error;
    }
    if(fixture.holdCreate)await new Promise(resolve=>fixture.releaseCreate=resolve);
    const id=crypto.randomUUID(),sessionId=crypto.randomUUID();
    const created=summary({id,sessionId,title:input.title,status:'running',participantStatus:'running',
      action:'Browser Agent 正在启动',createdAt:new Date().toISOString(),updatedAt:new Date().toISOString()});
    fixture.state.tasks.unshift(created);
    if(input.operationId) fixture.createOperations.set(input.operationId, created);
    if(fixture.createMode==='unknown')throw new Error('创建响应丢失');
    return clone(created);
  },
  renameTask:async({taskId,title})=>{
    fixture.calls.push({method:'rename',input:{taskId,title}});
    const task=find(taskId);task.title=title.trim();task.updatedAt=new Date().toISOString();return clone(task);
  },
  archiveTask:async({taskId,archived})=>{
    fixture.calls.push({method:'archive',input:{taskId,archived}});
    const task=find(taskId);
    if(archived){
      task.paused=true;task.status='paused';task.action='归档前已停止';task.pending=[];
      task.participants=task.participants.map(item=>({...item,status:'idle',action:'已停止'}));
      task.archivedAt=new Date().toISOString();
    }else{
      task.archivedAt=null;
    }
    return clone(task);
  },
  sendTaskMessage:async input=>{
    fixture.calls.push({method:'send',input});
    if(fixture.failSend)throw new Error('发送响应丢失');
    const task=find(input.taskId);task.status='running';task.participants[0].status='running';task.action='正在打开网页';
    fixture.submissions.push({...input,sessionId:input.sessionId ?? task.primarySessionId,kind:'message'});
    return {runId:crypto.randomUUID()};
  },
  getTaskSubmission:async input=>{
    if(fixture.failSubmission)throw new Error('核对响应丢失');
    return fixture.submissions.some(item=>
      item.taskId===input.taskId && item.sessionId===input.sessionId && item.requestId===input.requestId
        && item.kind===input.kind && item.text===input.text
    ) ? 'applied' : 'not-applied';
  },
  reviewBrowserOutcome:async({taskId})=>{
    fixture.calls.push({method:'review-browser-outcome',input:{taskId}});
    const task=find(taskId);
    if(!task.latestRun)throw new Error('当前没有待核对的浏览器动作结果。');
    task.browserOutcomeReviewedRunId=task.latestRun.id;
    window.dispatchEvent(new Event('focus'));
    return clone(task);
  },
  pauseTask:async({taskId})=>{
    fixture.calls.push({method:'pause',input:{taskId}});
    const task=find(taskId);task.paused=true;task.status='paused';task.participants[0].status='idle';return clone(task);
  },
  cancelTask:async({taskId})=>{
    fixture.calls.push({method:'cancel',input:{taskId}});
    const task=find(taskId);task.status='cancelled';task.participants[0].status='idle';return clone(task);
  },
  exitTask:async({taskId})=>{
    fixture.calls.push({method:'exit',input:{taskId}});
    const task=find(taskId);
    task.participants=task.participants.map(item=>({...item,status:'exited',action:'进程已退出'}));
    fixture.model.locked=false;
    fixture.model.configurationLocked=false;
  },
  deleteTask:async({taskId})=>{
    fixture.calls.push({method:'delete',input:{taskId}});
    find(taskId);fixture.state.tasks=fixture.state.tasks.filter(item=>item.id!==taskId);
  },
  interveneTask:async input=>{
    fixture.calls.push({method:'intervene',input});
    const task=find(input.taskId);task.paused=false;task.status='running';task.participants[0].status='running';
    fixture.submissions.push({...input,sessionId:input.sessionId ?? task.primarySessionId,kind:'intervention'});
    if(fixture.failIntervention)throw new Error('介入响应丢失');
    return {runId:crypto.randomUUID()};
  },
  respondToTaskRequest:async input=>{
    fixture.calls.push({method:'answer',input});
    const task=find(input.taskId);task.pending=[];task.status='running';task.participants[0].status='running';
  },
  respondToTaskPlan:async input=>{
    fixture.calls.push({method:'plan',input});
    const task=find(input.taskId);task.pending=[];task.status='running';task.participants[0].status='running';
  },
  getTaskScreenshot:async input=>{
    fixture.calls.push({method:'screenshot',input});
    return pngDataUrl;
  },
  getUsage:async input=>{
    fixture.calls.push({method:'usage',input});
    return {entries:3,totals:{input:80,output:45,cacheRead:10,cacheWrite:0,totalTokens:135},
      byDay:[{date:'2026-11-11',totals:{input:80,output:45,cacheRead:10,cacheWrite:0,totalTokens:135}}],
      byTask:[{taskId:ids.complete,title:'整理三家产品功能',available:true,totals:{input:80,output:45,cacheRead:10,cacheWrite:0,totalTokens:135}}],
      byAgent:[{sessionId:ids.completeSession,name:'Browser Agent',totals:{input:80,output:45,cacheRead:10,cacheWrite:0,totalTokens:135}}],
      byModel:[{provider:'fixture',model:'one',totals:{input:80,output:45,cacheRead:10,cacheWrite:0,totalTokens:135}}]};
  },
  reportRendererEvent:async()=>{},
  getAgentState:async()=>clone(fixture.model),
  selectModel:async input=>{
    fixture.calls.push({method:'select-model',input});
    fixture.model.settings={...input};return clone(fixture.model);
  },
  refreshProviders:async()=>clone(fixture.model),
  connectProvider:async()=>clone(fixture.model),
  replyProviderAuth:async()=>clone(fixture.model),
  cancelProviderAuth:async()=>clone(fixture.model),
  dismissProviderAuth:async()=>clone(fixture.model),
  disconnectProvider:async()=>clone(fixture.model),
  openProviderAuth:async()=>{},
  getBrowserTree:async()=>clone(fixture.browserTree),
  getBrowserBridgeInfo:async()=>clone(fixture.bridgeInfo),
  respondBrowserPairing:async input=>{
    fixture.calls.push({method:'respond-pairing',input});
    const request=fixture.browserTree.pendingPairings.find(item=>item.requestId===input.requestId);
    fixture.browserTree.pendingPairings=fixture.browserTree.pendingPairings.filter(item=>item.requestId!==input.requestId);
    if(input.approved && request){
      if(!fixture.browserTree.browsers.some(item=>item.browserId===request.browserId)){
        fixture.browserTree.browsers.push({browserId:request.browserId,browserName:request.browserName,connectedAt:Date.now(),tabs:[]});
      }
      if(!fixture.bridgeInfo.pairedBrowsers.some(item=>item.browserId===request.browserId)){
        fixture.bridgeInfo.pairedBrowsers.push({browserId:request.browserId,browserName:request.browserName,approvedAt:Date.now(),connected:true});
      }
    }
  },
  revokeBrowserPairing:async input=>{
    fixture.calls.push({method:'revoke-pairing',input});
    fixture.browserTree.pendingPairings=fixture.browserTree.pendingPairings.filter(item=>item.browserId!==input.browserId);
    fixture.browserTree.browsers=fixture.browserTree.browsers.filter(item=>item.browserId!==input.browserId);
    fixture.bridgeInfo.pairedBrowsers=fixture.bridgeInfo.pairedBrowsers.filter(item=>item.browserId!==input.browserId);
  },
  revealBrowserExtension:async()=>{
    fixture.calls.push({method:'reveal-extension'});
  },
  focusBrowserTab:async input=>{
    fixture.calls.push({method:'focus-tab',input});
  },
  openBrowserTab:async input=>{
    fixture.calls.push({method:'open-tab',input});
    const tabId=fixture.nextTabId++;
    const browser=fixture.browserTree.browsers.find(item=>item.browserId===input.browserId);
    if(browser){
      browser.tabs.push({tabId,windowId:1,title:input.url,url:input.url,active:false,pinned:false,debuggerAttached:false});
    }
    return {tabId};
  },
  getCompanionState:async()=>clone(fixture.companion),
  setCompanionMode:async({mode})=>{
    fixture.calls.push({method:'set-companion-mode',input:{mode}});
    const sizes={pill:{width:260,height:48},command:{width:520,height:160},expanded:{width:460,height:640},wide:{width:760,height:680}};
    fixture.companion={...fixture.companion,mode,bounds:{...fixture.companion.bounds,...sizes[mode]}};
    const state=clone(fixture.companion);
    for(const listener of fixture.companionListeners) listener({kind:'state',state});
    return state;
  },
  setCompanionHotkey:async({hotkey})=>{
    fixture.calls.push({method:'set-companion-hotkey',input:{hotkey}});
    fixture.companion={...fixture.companion,hotkey,hotkeyConflict:false};
    const state=clone(fixture.companion);
    for(const listener of fixture.companionListeners) listener({kind:'state',state});
    return state;
  },
  onCompanionEvent:listener=>{
    fixture.companionListeners.add(listener);
    return ()=>fixture.companionListeners.delete(listener);
  },
};
window.rendererErrors=[];
window.addEventListener('error',event=>rendererErrors.push(event.message));
window.addEventListener('unhandledrejection',event=>rendererErrors.push(String(event.reason)));
window.addEventListener('securitypolicyviolation',event=>{
  rendererErrors.push('CSP '+event.violatedDirective+': '+event.blockedURI+' '+event.sample);
});
`;

async function main() {
  await app.whenReady();
  await rm(output, { recursive: true, force: true });
  await mkdir(output, { recursive: true });
  const fixtureRoot = join(directory, 'renderer');
  await cp(join(root, 'dist/renderer'), fixtureRoot, { recursive: true });
  const htmlPath = join(fixtureRoot, 'index.html');
  const html = await readFile(htmlPath, 'utf8');
  const cspNonce = process.env.GOALLEAD_UI_CSP_NONCE ?? randomBytes(18).toString('base64');
  const policy = contentSecurityPolicy(cspNonce);
  const { pngDataUrl } = createSyntheticImages();
  const bootstrapMock = mock
    .replace('__GOALLEAD_CSP_NONCE__', cspNonce)
    .replace('__GOALLEAD_PNG_DATA_URL__', pngDataUrl);
  await writeFile(join(fixtureRoot, 'fixture-bootstrap.js'), `localStorage.clear();\n${bootstrapMock}
const cspProbeStyle=document.createElement('style');
cspProbeStyle.setAttribute('nonce',window.goallead.cspNonce);
cspProbeStyle.textContent='html{--codelead-csp-nonce-style-ran:1}';
document.head.append(cspProbeStyle);`);
  const bootstrap = '<script src="./fixture-bootstrap.js"></script><style>html{--codelead-csp-style-ran:1}</style><script>window.__cspInlineRan=true</script>';
  await writeFile(htmlPath, html.replace('<script type="module"', `${bootstrap}<script type="module"`));
  const server = createServer(async (request, response) => {
    try {
      const pathname = decodeURIComponent(new URL(request.url ?? '/', 'http://127.0.0.1').pathname);
      const file = resolve(fixtureRoot, pathname === '/' ? 'index.html' : pathname.slice(1));
      const type = contentTypes[extname(file)];
      if (!file.startsWith(`${fixtureRoot}${sep}`) || !type) throw new Error('Not found');
      const content = await readFile(file);
      response.writeHead(200, {
        'Content-Type': type,
        'Content-Security-Policy': policy,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-store',
      });
      response.end(request.method === 'HEAD' ? undefined : content);
    } catch {
      response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      response.end('Not found');
    }
  });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('UI fixture server 未取得端口。');
  const fixtureOrigin = `http://127.0.0.1:${address.port}`;
  session.defaultSession.webRequest.onBeforeRequest(
    { urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] },
    (details, callback) => callback({ cancel: !details.url.startsWith(`${fixtureOrigin}/`) }),
  );

  const results = [];
  const cspProbes = [];
  const fullSizes = [[460, 640], [760, 680]];
  const sizes = (process.env.GOALLEAD_UI_SIZES ?? fullSizes.map(size => size.join('x')).join(','))
    .split(',').map(size => size.split('x').map(Number));
  const partial = JSON.stringify(sizes) !== JSON.stringify(fullSizes);

  for (const [width, height] of sizes) {
    const win = new BrowserWindow({
      width, height, useContentSize: true, show: false,
      webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false },
    });
    const consoleErrors = [];
    win.webContents.on('console-message', (details, level, message, line, sourceId) => {
      const severity = details?.level ?? level;
      if (severity === 'error' || severity === 3) {
        consoleErrors.push({
          message: details?.message ?? message ?? '',
          line: details?.lineNumber ?? line ?? 0,
          source: details?.sourceId ?? sourceId ?? '',
        });
      }
    });
    try {
      await win.loadURL(`${fixtureOrigin}/index.html`);
      await win.webContents.insertCSS('*,*::before,*::after{transition:none!important;animation:none!important}');
      const run = async code => {
        try { return await win.webContents.executeJavaScript(code); }
        catch (error) { throw new Error(`执行脚本失败：${code}\n${error?.stack ?? error}`); }
      };
      const wait = async expression => {
        const end = Date.now() + 4500;
        while (Date.now() < end) {
          if (await run(expression)) return;
          await new Promise(resolve => setTimeout(resolve, 35));
        }
        const state = await run(`({
          viewport:{width:innerWidth,height:innerHeight},
          error:document.querySelector('#app-error')?.textContent,
          rendererErrors,
          companionMode:fixture.companion?.mode,
          taskTitle:document.querySelector('#companion-title')?.textContent,
          dialogs:[...document.querySelectorAll('[role=dialog],[role=alertdialog]')].map(item=>item.id),
          active:document.activeElement?.outerHTML?.slice(0,800),
          pill:!!document.querySelector('#companion-pill'),
          command:!!document.querySelector('#companion-command'),
          card:!!document.querySelector('#companion-card'),
          history:!!document.querySelector('#task-history-popover'),
          dock:(()=>{const element=document.querySelector('#command-dock');
            return element?{mode:element.dataset.mode}:null;})(),
          resultCard:!!document.querySelector('#result-card'),
          recordsPanel:!!document.querySelector('#task-records-panel'),
          calls:fixture.calls.slice(-8),
        })`);
        throw new Error(`未达到预期：${expression}\n${JSON.stringify(state)}`);
      };
      await wait("rendererErrors.some(error=>error.startsWith('CSP script-src')) && rendererErrors.some(error=>error.startsWith('CSP style-src'))");
      const cspProbe = await run(`({
        inlineScriptBlocked: window.__cspInlineRan !== true,
        inlineStyleBlocked: getComputedStyle(document.documentElement).getPropertyValue('--codelead-csp-style-ran').trim() === '',
        nonceStyleApplied: getComputedStyle(document.documentElement).getPropertyValue('--codelead-csp-nonce-style-ran').trim() === '1',
        scriptViolationObserved: rendererErrors.some(error=>error.startsWith('CSP script-src')),
        styleViolationObserved: rendererErrors.some(error=>error.startsWith('CSP style-src')),
      })`);
      assert.deepEqual(cspProbe, {
        inlineScriptBlocked: true,
        inlineStyleBlocked: true,
        nonceStyleApplied: true,
        scriptViolationObserved: true,
        styleViolationObserved: true,
      }, `${width}x${height} CSP 探针`);
      cspProbes.push({ window: `${width}x${height}`, ...cspProbe });
      await run('rendererErrors.length=0');
      consoleErrors.length = 0;
      const keyboard = win.webContents.debugger;
      keyboard.attach('1.3');
      await keyboard.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
      const press = async key => {
        const code = { ArrowDown: 40, Escape: 27, Enter: 13, Tab: 9 }[key];
        await keyboard.sendCommand('Input.dispatchKeyEvent', {
          type: key === 'Enter' || key === 'Escape' ? 'keyDown' : 'rawKeyDown',
          key, code: key, windowsVirtualKeyCode: code, ...(key === 'Enter' ? { text: '\r' } : {}),
        });
        await keyboard.sendCommand('Input.dispatchKeyEvent', { type: 'keyUp', key, code: key, windowsVirtualKeyCode: code });
      };
      const click = async selector => {
        await run(`(()=>{
          const element=document.querySelector(${JSON.stringify(selector)});
          if(!element)throw new Error('控件不存在：'+${JSON.stringify(selector)});
          element.click();
        })()`);
      };
      const pointerPoint = async (expression, { scroll = true, label = '控件' } = {}) => {
        const point = await run(`(()=>{
          try {
            const element=${expression};if(!element)throw new Error('控件不存在');
            ${scroll ? "element.scrollIntoView({block:'nearest',inline:'nearest'});" : ''}
            const rect=element.getBoundingClientRect();
            const x=rect.left+rect.width/2,y=rect.top+rect.height/2;
            const elementStyle=getComputedStyle(element);
            const state={id:element.id,cls:String(element.className),rect:{left:rect.left,top:rect.top,right:rect.right,bottom:rect.bottom},viewport:{width:innerWidth,height:innerHeight},
              style:{display:elementStyle.display,visibility:elementStyle.visibility,opacity:elementStyle.opacity,pointerEvents:elementStyle.pointerEvents},
              dialogs:[...document.querySelectorAll('[role=dialog],[role=alertdialog]')].map(dialog=>({id:dialog.id,role:dialog.getAttribute('role'),zIndex:getComputedStyle(dialog).zIndex,position:getComputedStyle(dialog).position,inlineStyle:dialog.getAttribute('style'),
                style:(()=>{const style=getComputedStyle(dialog);return {display:style.display,visibility:style.visibility,opacity:style.opacity,pointerEvents:style.pointerEvents};})(),
                rect:(()=>{const box=dialog.getBoundingClientRect();return {left:box.left,top:box.top,right:box.right,bottom:box.bottom};})(),index:[...document.body.children].indexOf(dialog)}))};
            if(rect.width<=0||rect.height<=0||rect.left<0||rect.top<0||rect.right>innerWidth+1||rect.bottom>innerHeight+1)
              return {error:${JSON.stringify(label)}+'不在可点击视口 '+JSON.stringify(state)};
            const hit=document.elementFromPoint(x,y);
            if(!hit||(hit!==element&&!element.contains(hit)))
              return {error:${JSON.stringify(label)}+'被遮挡 '+JSON.stringify({...state,hit:{tag:hit?.tagName,id:hit?.id,cls:String(hit?.className).slice(0,120)}})};
            return {x,y};
          } catch(error) {
            return {error:error instanceof Error?error.message:String(error)};
          }
        })()`);
        if (point.error) throw new Error(point.error);
        return point;
      };
      const assertPointerTarget = async (expression, label) => pointerPoint(expression, { scroll: false, label });
      const pointerClickElement = async (expression, options) => {
        const point = await pointerPoint(expression, options);
        await keyboard.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', x: point.x, y: point.y, button: 'none' });
        await keyboard.sendCommand('Input.dispatchMouseEvent', { type: 'mousePressed', x: point.x, y: point.y, button: 'left', clickCount: 1 });
        await keyboard.sendCommand('Input.dispatchMouseEvent', { type: 'mouseReleased', x: point.x, y: point.y, button: 'left', clickCount: 1 });
      };
      const pointerClick = selector => pointerClickElement(`document.querySelector(${JSON.stringify(selector)})`);
      const fill = async (selector, value) => {
        await run(`(()=>{
          const element=document.querySelector(${JSON.stringify(selector)});
          if(!element)throw new Error('输入框不存在：'+${JSON.stringify(selector)});
          const prototype=element instanceof HTMLTextAreaElement?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;
          Object.getOwnPropertyDescriptor(prototype,'value').set.call(element,${JSON.stringify(value)});
          element.dispatchEvent(new Event('input',{bubbles:true}));
        })()`);
      };
      const assertUiIcon = async selector => {
        const info = await run(`(()=>{
          const svg=document.querySelector(${JSON.stringify(selector)});
          if(!svg)return null;
          const frame=svg.closest('.ui-icon');
          const svgBox=svg.getBoundingClientRect();
          const frameBox=frame?frame.getBoundingClientRect():null;
          return {
            svg:[Math.round(svgBox.width),Math.round(svgBox.height)],
            frame:frameBox?[Math.round(frameBox.width),Math.round(frameBox.height)]:null,
            frameBg:frame?getComputedStyle(frame).backgroundColor:null,
          };
        })()`);
        assert.deepEqual(info, {
          svg: [18, 18],
          frame: [24, 24],
          frameBg: 'rgba(0, 0, 0, 0)',
        }, `${selector}: ${JSON.stringify(info)}`);
      };
      const chooseRadix = async (selector, text) => {
        await pointerClick(selector);
        await wait(`!![...document.querySelectorAll('[role=option]')].find(element=>element.textContent.includes(${JSON.stringify(text)}))`);
        await pointerClickElement(`[...document.querySelectorAll('[role=option]')].find(element=>element.textContent.includes(${JSON.stringify(text)}))`);
      };
      const openHistory = async () => {
        if (!(await run("!!document.querySelector('#task-history-popover')"))) {
          await pointerClick('#toggle-task-history');
          await wait("!!document.querySelector('#task-history-popover') && document.activeElement?.id==='task-search'");
        }
      };
      const closeHistory = async () => {
        if (await run("!!document.querySelector('#task-history-popover')")) {
          await fill('#task-search', '');
          await pointerClick('.task-history__close');
          await wait("!document.querySelector('#task-history-popover')");
        }
      };
      const openCreateMode = async () => {
        if (await run("document.querySelector('#command-dock')?.dataset.mode!=='create'")) {
          await pointerClick('#companion-new-task');
          await wait("document.querySelector('#command-dock')?.dataset.mode==='create'");
        }
      };
      const closeCreateMode = async () => {
        if (await run("document.querySelector('#command-dock')?.dataset.mode==='create'") && await run("!!document.querySelector('[data-close=\"command-dock-create\"]')")) {
          await click('[data-close="command-dock-create"]');
          await wait("document.querySelector('#command-dock')?.dataset.mode==='task'");
        }
      };
      const openRecordsPanel = async () => {
        if (!(await run("!!document.querySelector('#task-records-panel')"))) {
          await pointerClick('#companion-records-toggle');
          await wait("!!document.querySelector('#task-records-panel')");
        }
      };
      const closeRecordsPanel = async () => {
        if (await run("!!document.querySelector('#task-records-panel')")) {
          await press('Escape');
          if (await run("!!document.querySelector('#task-records-panel')")) {
            await click('#task-records-panel .records-panel__close');
          }
          await wait("!document.querySelector('#task-records-panel')");
        }
      };
      const assertNoNativeControlBorders = async name => {
        const offenders = await run(`(()=>[...document.querySelectorAll('button,input,select,textarea,[role=button],[role=combobox]')]
          .flatMap(element=>{
            const rect=element.getBoundingClientRect();
            const style=getComputedStyle(element);
            if(!rect.width||!rect.height||style.visibility==='hidden'||Number(style.opacity)===0)return [];
            const side=['Top','Right','Bottom','Left'].find(side=>{
              const borderStyle=style['border'+side+'Style'], borderWidth=parseFloat(style['border'+side+'Width']);
              return borderWidth>0&&['outset','inset','groove','ridge'].includes(borderStyle);
            });
            return side?[{tag:element.tagName,id:element.id,cls:String(element.className).slice(0,100),
              side,width:style['border'+side+'Width'],style:style['border'+side+'Style']}]:[];
          }))()`);
        assert.deepEqual(offenders, [], `${name} 暴露浏览器默认控件边框`);
      };
      const assertViewportGeometry = async name => {
        const geometry = await run(`(()=>{
          const card=document.querySelector('#companion-card');
          const cardRect=card?card.getBoundingClientRect():null;
          const actions=document.querySelector('.companion-header__actions');
          const headerLeft=document.querySelector('.companion-header__left');
          const strip=document.querySelector('.companion-status-strip');
          const visibleBoxes=node=>node?[...node.children].map(child=>{
            const r=child.getBoundingClientRect();
            return {left:r.left,right:r.right,width:r.width,height:r.height};
          }).filter(item=>item.width>0&&item.height>0):[];
          const actionChildren=visibleBoxes(actions);
          const leftChildren=visibleBoxes(headerLeft);
          const result={x:document.documentElement.scrollWidth,w:innerWidth,h:innerHeight,
            card:card&&cardRect?{left:cardRect.left,right:cardRect.right,scrollLeft:card.scrollLeft,scrollWidth:card.scrollWidth,clientWidth:card.clientWidth}:null,
            actions:actions?{scrollWidth:actions.scrollWidth,clientWidth:actions.clientWidth,children:actionChildren}:null,
            leftRight:headerLeft?Math.max(headerLeft.getBoundingClientRect().right,...leftChildren.map(item=>item.right)):null,
            strip:strip?(()=>{const r=strip.getBoundingClientRect();return {left:r.left,right:r.right,top:r.top,bottom:r.bottom};})():null,
            dialogs:[...document.querySelectorAll('[role=dialog],[role=alertdialog]')].map(dialog=>{
              const rect=dialog.getBoundingClientRect();return {left:rect.left,right:rect.right};
            })};
          if(result.x>result.w+1)result.offenders=[...document.querySelectorAll('body *')].map(element=>{
            const rect=element.getBoundingClientRect();
            return {tag:element.tagName,id:element.id,cls:String(element.className).slice(0,80),left:rect.left,right:rect.right};
          }).filter(item=>item.right>result.w+1).slice(0,12);
          if(card&&cardRect&&card.scrollWidth>card.clientWidth+1)result.cardOffenders=[...card.querySelectorAll('*')].map(element=>{
            const rect=element.getBoundingClientRect();
            return {tag:element.tagName,id:element.id,cls:String(element.className).slice(0,80),left:rect.left,right:rect.right,sw:element.scrollWidth,cw:element.clientWidth};
          }).filter(item=>item.right>cardRect.right-1||item.sw>item.cw+1).slice(0,12);
          return result;
        })()`);
        assert.ok(geometry.x <= geometry.w + 1, `${name} 横向溢出 ${JSON.stringify(geometry)}`);
        if (geometry.card) {
          assert.equal(geometry.card.scrollLeft, 0, `${name} companion-card 发生横向滚动 ${JSON.stringify(geometry.card)}`);
          assert.ok(geometry.card.scrollWidth <= geometry.card.clientWidth + 1, `${name} companion-card 内容横向溢出 ${JSON.stringify({ card: geometry.card, offenders: geometry.cardOffenders })}`);
          if (geometry.actions) {
            assert.ok(geometry.actions.scrollWidth <= geometry.actions.clientWidth + 1, `${name} 顶栏操作区溢出 ${JSON.stringify(geometry.actions)}`);
            for (const child of geometry.actions.children) {
              assert.ok(child.left >= 0 && child.right <= geometry.card.right + 1, `${name} 顶栏按钮越界 ${JSON.stringify({ child, card: geometry.card })}`);
            }
          }
          if (geometry.strip) {
            assert.ok(geometry.strip.left >= geometry.card.left - 1 && geometry.strip.right <= geometry.card.right + 1, `${name} 状态条越出卡片 ${JSON.stringify(geometry)}`);
          }
        }
        for (const dialog of geometry.dialogs) {
          assert.ok(dialog.left >= 0 && dialog.right <= geometry.w + 1, `${name} 弹窗溢出`);
        }
      };
      const selectTask = async (id, title) => {
        await openHistory();
        await pointerClick(`#task-history-popover [data-space-id="${id}"]`);
        await wait(`!document.querySelector('#task-history-popover') && document.querySelector('#companion-title')?.textContent===${JSON.stringify(title)}`);
      };
      const captured = new Map();
      const capture = async (name, size = { width, height }) => {
        await assertNoNativeControlBorders(name);
        await assertViewportGeometry(name);
        await run(`new Promise(resolve=>{
          const animations=document.getAnimations().filter(animation=>animation.playState==='running'
            && Number(animation.effect?.getComputedTiming?.().duration)<1000);
          Promise.race([
            Promise.all(animations.map(animation=>animation.finished.catch(()=>{}))),
            new Promise(done=>setTimeout(done,300)),
          ]).then(()=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
        })`);
        const path = join(output, `${size.width}x${size.height}-${name}.png`);
        await writeFile(path, (await win.webContents.capturePage()).toPNG());
        captured.set(name, path);
        return path;
      };
      const scenario = async (name, check, cleanup, options = {}) => {
        const capturedBefore = new Set(captured.values());
        await check();
        await assertNoNativeControlBorders(name);
        await assertViewportGeometry(name);
        if (options.capture !== false) await capture(name, options.size);
        await cleanup?.();
        const errors = await run('rendererErrors');
        assert.deepEqual(errors, [], `${name} renderer 错误 ${JSON.stringify(errors)} 控制台 ${JSON.stringify(consoleErrors)}`);
        assert.deepEqual(consoleErrors, [], `${name} 控制台错误 ${JSON.stringify(consoleErrors)}`);
        const screenshots = [...captured.values()].filter(path => !capturedBefore.has(path));
        results.push({
          width: options.width ?? width,
          height: options.height ?? height,
          name,
          screenshots,
          rendererErrors: errors,
          consoleErrors: structuredClone(consoleErrors),
        });
      };

      await wait("!!document.querySelector('.page-loading')");
      await scenario('loading', async () => {
        assert.match(await run("document.querySelector('.page-loading').textContent"), /正在读取工作区/);
        assert.equal(await run("getComputedStyle(document.documentElement).fontSize"), '16px');
        const newTaskButton = await run("(() => { const el = document.querySelector('#companion-new-task'); return el ? { disabled: el.disabled, opacity: getComputedStyle(el).opacity, color: getComputedStyle(el).color } : null; })()");
        assert.deepEqual(newTaskButton, { disabled: true, opacity: '1', color: 'rgb(106, 106, 106)' });
        await openHistory();
        assert.match(await run("document.querySelector('#task-history-popover').textContent"), /正在读取任务/);
        assert.doesNotMatch(await run("document.querySelector('#task-history-popover').textContent"), /暂无任务/);
      }, closeHistory);
      await run('fixture.releaseWorkspace()');
      await wait("!!document.querySelector('#companion-card') && document.querySelector('#companion-title')?.textContent==='核对公开价格页'");

      await scenario('workspace', async () => {
        assert.equal(await run("document.querySelector('#companion-title')?.textContent"), '核对公开价格页');
        assert.ok(await run("!!document.querySelector('#companion-card')"));
        const dockGeometry = await run(`(()=>{
          const dock=document.querySelector('.command-dock__bar').getBoundingClientRect();
          const toolbar=document.querySelector('.command-dock__toolbar').getBoundingClientRect();
          return {viewport:innerHeight,dockTop:dock.top,dockBottom:dock.bottom,toolbarTop:toolbar.top,toolbarBottom:toolbar.bottom};
        })()`);
        assert.ok(dockGeometry.dockBottom <= dockGeometry.viewport + 1, JSON.stringify(dockGeometry));
        assert.ok(dockGeometry.toolbarBottom <= dockGeometry.viewport + 1, JSON.stringify(dockGeometry));
        assert.equal(await run("!!document.querySelector('[data-page=\"agents\"], #project-trigger, #project-add')"), false);
        await pointerClick('#companion-target-trigger');
        await wait("!!document.querySelector('#tab-option-chrome-main-11')");
        assert.equal(
          await run("!!document.querySelector('#tab-option-chrome-main-11 .tab-picker__favicon')"),
          false,
          '远程 favicon 不得直接渲染 img，必须降级为首字徽标',
        );
        assert.ok(await run("!!document.querySelector('#tab-option-chrome-main-11 .tab-picker__monogram')"));
        const focusBeforeClick = await run("fixture.calls.filter(call=>call.method==='focus-tab').length");
        await pointerClick('#tab-option-chrome-main-11');
        await wait("document.querySelector('#companion-target-chip')?.textContent.includes('公开价格页')");
        assert.equal(await run("fixture.calls.filter(call=>call.method==='focus-tab').length"), focusBeforeClick);
        await pointerClick('#companion-target-clear');
        await wait("!document.querySelector('#companion-target-chip')");

        await openHistory();
        assert.equal(await run("document.querySelectorAll('#task-history-popover [data-space-id]').length"), 2);
        assert.doesNotMatch(await run("document.querySelector('#task-history-popover').textContent"), /旧版官网对比/);
        await fill('#task-search', '不存在');
        await wait("document.querySelectorAll('#task-history-popover [data-space-id]').length===0");
        assert.match(await run("document.querySelector('.task-history__empty').textContent"), /没有匹配/);
        await fill('#task-search', '');
        await wait("document.querySelectorAll('#task-history-popover [data-space-id]').length===2");
        await chooseRadix('[aria-label="筛选任务状态"]', '待处理');
        await wait("document.querySelectorAll('#task-history-popover [data-space-id]').length===1");
        assert.match(await run("document.querySelector('#task-history-popover .task-history__list').textContent"), /核对公开价格页/);
        await chooseRadix('[aria-label="筛选任务状态"]', '全部状态');
        await wait("document.querySelectorAll('#task-history-popover [data-space-id]').length===2");
        await closeHistory();
        assert.ok(await run("document.querySelector('#companion-title').getBoundingClientRect().width > 0"));
      }, async () => {
        await closeHistory();
      });

      await scenario('startup-model-lock', async () => {
        await run("fixture.model.locked=true;fixture.model.configurationLocked=true;window.dispatchEvent(new Event('focus'))");
        await openCreateMode();
        await wait("document.querySelector('#send')?.disabled===true && document.querySelector('#model-trigger')?.disabled===true");
        assert.match(await run("document.querySelector('#model-trigger-label').textContent"), /不可用|模型|加载/);
        assert.equal(await run("fixture.calls.filter(call=>call.method==='create').length"), 0);
      }, async () => {
        await closeCreateMode();
        await run("fixture.model.locked=false;fixture.model.configurationLocked=false;window.dispatchEvent(new Event('focus'))");
      });

      await scenario('navigation', async () => {
        const fontCheck = await run(`(async ()=>{
          await document.fonts.ready;
          return {
            loaded: document.fonts.check('14px "Geist"'),
            family: getComputedStyle(document.body).fontFamily,
          };
        })()`);
        assert.equal(fontCheck.loaded, true, JSON.stringify(fontCheck));
        assert.match(fontCheck.family, /Geist/, JSON.stringify(fontCheck));
        assert.match(fontCheck.family, /PingFang SC/, JSON.stringify(fontCheck));

        await run(`(()=>{
          document.body.tabIndex=-1;
          document.body.focus();
          document.dispatchEvent(new KeyboardEvent('keydown',{key:'k',metaKey:true,bubbles:true,cancelable:true}));
        })()`);
        await wait("!!document.querySelector('#task-history-popover') && document.activeElement?.id==='task-search'");
        await fill('#task-search', '价格');
        await run(`(()=>{
          const event=new KeyboardEvent('keydown',{key:'Escape',code:'Escape',keyCode:27,which:27,bubbles:true,cancelable:true});
          Object.defineProperty(event,'isComposing',{value:true});
          document.querySelector('#task-search').dispatchEvent(event);
        })()`);
        await run('new Promise(resolve=>setTimeout(resolve,120))');
        assert.equal(await run("document.querySelector('#task-search').value"), '价格', 'IME 组合输入期间 Escape 不应清空任务搜索');
        assert.equal(await run("!!document.querySelector('#task-history-popover')"), true);
        await press('Escape');
        await wait("document.querySelector('#task-search').value===''");
        await capture('navigation');
        await press('Escape');
        await wait("!document.querySelector('#task-history-popover')");
        await run("document.body.removeAttribute('tabindex')");
        assert.ok(await run("!!document.querySelector('#companion-toggle-wide') && !!document.querySelector('#nav-usage') && !!document.querySelector('#open-settings') && !!document.querySelector('#companion-collapse-pill')"));
      }, async () => {
        await closeHistory();
      }, { capture: false });

      await scenario('task-draft-and-records', async () => {
        await fill('#message', '核对后保留这个草稿');
        await selectTask(ids.complete, '整理三家产品功能');
        await selectTask(ids.waiting, '核对公开价格页');
        assert.equal(await run("document.querySelector('#message').value"), '核对后保留这个草稿');

        await openRecordsPanel();
        assert.equal(await run("document.activeElement?.id"), 'records-tab-records');
        await pointerClick('#records-tab-messages');
        await wait("!!document.querySelector('#task-messages')");
        assert.match(await run("document.querySelector('#task-messages').textContent"), /公开页面/);
        await capture('task-draft-and-records');

        await press('Escape');
        await wait("!document.querySelector('#task-records-panel')");
        assert.equal(await run("document.activeElement?.id"), 'companion-records-toggle');
      }, async () => {
        await closeRecordsPanel();
        await fill('#message', '');
      }, { capture: false });

      await scenario('long-title-and-result-card', async () => {
        const longTitle = '整理三家公开产品功能、定价限制、地区可用性与文档证据，并逐项核对来源日期与适用范围，最后给出一页可复核结论和仍需人工确认的风险清单。'.repeat(2).slice(0, 160);
        const longResult = '第 1 条对比结论：A 方案年付折扣更低且公开文档写明了生效日期与地区限制。\n第 2 条对比结论：B 方案按席位计费并要求企业协议。\n第 3 条对比结论：C 方案试用期 14 天，超出额度后限流。';
        await run(`(()=>{
          const task=fixture.state.tasks.find(item=>item.id===${JSON.stringify(ids.complete)});
          window.savedTaskSnapshot={title:task.title,action:task.action,result:task.latestRun?.result};
          task.title=${JSON.stringify(longTitle)};
          task.action=${JSON.stringify(longResult)};
          if(task.latestRun)task.latestRun.result=${JSON.stringify(longResult)};
          window.dispatchEvent(new Event('focus'));
        })()`);
        await selectTask(ids.complete, longTitle);
        await wait("!!document.querySelector('#result-card') && !!document.querySelector('#send') && !!document.querySelector('#companion-records-toggle')");
        await wait("!!document.querySelector('#task-title-expand')");
        await pointerClick('#task-title-expand');
        await wait("!!document.querySelector('#task-title-popover')");
        assert.equal(await run("document.querySelector('#task-title-popover')?.textContent?.trim()"), longTitle);
        await press('Escape');
        await wait("!document.querySelector('#task-title-popover')");
        const cardBounds = await run(`(()=>{
          const box=element=>{const r=element.getBoundingClientRect();return {left:r.left,right:r.right,top:r.top,bottom:r.bottom};};
          const comp=document.querySelector('#companion-card');
          const body=document.querySelector('.result-card__body');
          return {
            card:box(document.querySelector('#result-card')),
            comp:box(comp),
            strip:box(document.querySelector('.companion-status-strip')),
            left:box(document.querySelector('.companion-header__left')),
            actions:box(document.querySelector('.companion-header__actions')),
            bar:box(document.querySelector('.command-dock__bar')),
            bodyOverflow:body?{scrollWidth:body.scrollWidth,clientWidth:body.clientWidth}:null,
            chips:[...document.querySelectorAll('.result-card__chip')].map(chip=>{
              const r=chip.getBoundingClientRect();
              return {left:r.left,right:r.right,scrollWidth:chip.scrollWidth,clientWidth:chip.clientWidth};
            }),
            oldContainers:document.querySelectorAll('.result-card--recovery,.dynamic-island').length,
            viewport:{width:innerWidth,height:innerHeight},
          };
        })()`);
        assert.ok(cardBounds.card.left >= cardBounds.comp.left - 1, JSON.stringify(cardBounds));
        assert.ok(cardBounds.card.right <= cardBounds.viewport.width + 1, JSON.stringify(cardBounds));
        assert.ok(cardBounds.bar.left >= cardBounds.comp.left - 1, JSON.stringify(cardBounds));
        assert.ok(cardBounds.bar.right <= cardBounds.viewport.width + 1, JSON.stringify(cardBounds));
        assert.ok(cardBounds.bodyOverflow && cardBounds.bodyOverflow.scrollWidth <= cardBounds.bodyOverflow.clientWidth + 1, JSON.stringify(cardBounds));
        for (const chip of cardBounds.chips) {
          assert.ok(chip.left >= cardBounds.card.left - 1 && chip.right <= cardBounds.card.right + 1, JSON.stringify({ chip, card: cardBounds.card }));
          assert.ok(chip.scrollWidth <= chip.clientWidth + 1, JSON.stringify(chip));
        }
        assert.equal(cardBounds.oldContainers, 0, JSON.stringify(cardBounds));
        assert.ok(cardBounds.strip.bottom <= cardBounds.bar.top + 1, JSON.stringify(cardBounds));
        assert.ok(Math.abs(((cardBounds.card.left + cardBounds.card.right) / 2) - ((cardBounds.bar.left + cardBounds.bar.right) / 2)) <= 5, JSON.stringify(cardBounds));
        assert.ok(cardBounds.left.right <= cardBounds.actions.left + 1, JSON.stringify(cardBounds));
        assert.equal(await run("document.querySelector('.companion-status-strip__action')"), null);
        await capture('long-title-and-result-card');

        await pointerClickElement("[...document.querySelectorAll('#result-card button')].find(button=>button.textContent.includes('整理为要点清单'))");
        assert.equal(await run("document.querySelector('#message').value"), '请把上述结果整理为简洁要点清单');
        await fill('#message', '第一行：核对公开来源与日期\n第二行：整理为要点清单\n第三行：保留需要人工确认的风险\n第四行：补充后续核对证据\n第五行：超限内容在输入区内部滚动');
        const composer = await run(`(()=>{const input=document.querySelector('#message');
          const bar=document.querySelector('.command-dock__bar').getBoundingClientRect();
          return {whiteSpace:getComputedStyle(input).whiteSpace,height:input.getBoundingClientRect().height,
            verticalScroll:input.scrollHeight>input.clientHeight,barBottom:bar.bottom,viewportHeight:innerHeight,
            expanded:document.querySelector('#command-dock')?.dataset.editorExpanded};})()`);
        assert.equal(composer.whiteSpace, 'pre-wrap', JSON.stringify(composer));
        assert.ok(composer.height <= 120 && composer.height > 32, JSON.stringify(composer));
        assert.equal(composer.verticalScroll, true, JSON.stringify(composer));
        assert.equal(composer.expanded, 'true', JSON.stringify(composer));
        assert.ok(composer.barBottom <= composer.viewportHeight + 1, JSON.stringify(composer));
        await pointerClick('.companion-status-strip button[aria-label="收起结果卡"]');
        await wait("!document.querySelector('#result-card') && !!document.querySelector('#companion-result-reopen')");
        assert.ok(await run("!!document.querySelector('.companion-status-strip__action')"));
        await pointerClick('#companion-result-reopen');
        await wait("!!document.querySelector('#result-card')");

        await pointerClickElement("[...document.querySelectorAll('#result-card button')].find(button=>button.textContent.includes('从零新开任务'))");
        await wait("document.querySelector('#command-dock')?.dataset.mode==='create'");
        assert.equal(await run("[...document.querySelectorAll('#result-card button')].some(button=>button.textContent.includes('整理为要点清单'))"), false);
        await closeCreateMode();
        await wait("[...document.querySelectorAll('#result-card button')].some(button=>button.textContent.includes('整理为要点清单'))");
      }, async () => {
        await closeCreateMode();
        await fill('#message', '');
        await run(`(()=>{
          const task=fixture.state.tasks.find(item=>item.id===${JSON.stringify(ids.complete)});
          if(window.savedTaskSnapshot){
            task.title=window.savedTaskSnapshot.title;
            task.action=window.savedTaskSnapshot.action;
            if(task.latestRun)task.latestRun.result=window.savedTaskSnapshot.result;
            delete window.savedTaskSnapshot;
          }
          window.dispatchEvent(new Event('focus'));
        })()`);
        await wait("document.querySelector('#companion-title')?.textContent==='整理三家产品功能'");
      }, { capture: false });

      await scenario('new-task-authorization', async () => {
        const before = await run("fixture.calls.filter(call=>call.method==='create').length");
        await openCreateMode();
        assert.equal(await run("getComputedStyle(document.querySelector('#model-trigger')).borderTopWidth"), '0px');
        assert.equal(await run("getComputedStyle(document.querySelector('#thinking-trigger')).borderTopWidth"), '0px');
        await assertUiIcon('#send svg');
        await fill('#message', '取消授权的任务草稿');
        await pointerClick('#model-trigger');
        await wait("!!document.querySelector('#model-list [data-model=\"two\"]')");
        await assertUiIcon('.model-search svg');
        await assertUiIcon('.model-check svg');
        await assertUiIcon('#manage-providers svg');
        await capture('new-task-model-open');
        await run(`(()=>{
          const event=new KeyboardEvent('keydown',{key:'Escape',code:'Escape',keyCode:27,which:27,bubbles:true,cancelable:true});
          Object.defineProperty(event,'isComposing',{value:true});
          document.activeElement.dispatchEvent(event);
        })()`);
        await run('new Promise(resolve=>setTimeout(resolve,120))');
        assert.ok(await run("!!document.querySelector('#model-list [data-model=\"two\"]')"), 'IME 组合输入期间 Escape 不应关闭模型菜单');
        await press('Escape');
        await wait("!document.querySelector('#model-popover') || document.querySelector('#model-popover')?.hidden===true");
        await wait("document.activeElement?.id==='model-trigger'");
        await pointerClick('#model-trigger');
        await wait("!!document.querySelector('#model-list [data-model=\"two\"]')");
        await pointerClick('#model-list [data-model="two"]');
        await wait("document.querySelector('#model-trigger-label').textContent==='候选模型'");
        await wait("(!document.querySelector('#model-popover') || document.querySelector('#model-popover')?.hidden===true) && document.activeElement?.id==='model-trigger'");
        await pointerClick('#thinking-trigger');
        await wait("!!document.querySelector('#thinking-list [data-thinking-level=\"high\"]')");
        await assertUiIcon('#thinking-list .selected svg');
        await pointerClick('#thinking-list [data-thinking-level="high"]');
        await wait("document.querySelector('#thinking-trigger-value').textContent==='高'");
        await run("document.querySelector('#message').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',metaKey:true,isComposing:true,bubbles:true,cancelable:true}))");
        assert.equal(await run("fixture.calls.filter(call=>call.method==='create').length"), before);
        await click('#send');
        await wait("!!document.querySelector('#local-execution-dialog')");
        const consentDialog = await run(`(()=>{const rect=document.querySelector('#local-execution-dialog').getBoundingClientRect();return {width:rect.width,viewport:innerWidth}})()`);
        assert.ok(consentDialog.width <= 420 && consentDialog.width <= consentDialog.viewport - 16, `首次授权框应紧凑且不越界 ${JSON.stringify(consentDialog)}`);
        await capture('execution-consent');
        await click('#decline-local-execution');
        await wait("!document.querySelector('#local-execution-dialog')");
        assert.equal(await run("fixture.calls.filter(call=>call.method==='create').length"), before);
        assert.equal(await run("document.querySelector('#message').value"), '取消授权的任务草稿');
      }, async () => {
        await fill('#message', '');
        await closeCreateMode();
      }, { capture: false });

      await scenario('create-result-unknown', async () => {
        const before = await run("fixture.calls.filter(call=>call.method==='create').length");
        await run("fixture.createMode='unknown';fixture.holdCreate=true");
        await openCreateMode();
        await fill('#message', '创建结果未知');
        await pointerClick('#send');
        await wait("!!document.querySelector('#local-execution-dialog')");
        await pointerClick('#accept-local-execution');
        await wait("!document.querySelector('#local-execution-dialog')");
        await wait(`fixture.calls.filter(call=>call.method==='create').length===${before + 1}`);
        assert.equal(await run("document.querySelector('#model-trigger').disabled"), true);
        assert.equal(await run("document.querySelector('#thinking-trigger').disabled"), true);
        assert.equal(await run("document.querySelector('[data-close=\"command-dock-create\"]').disabled"), true);
        await run("document.querySelector('#message').focus()");
        await press('Escape');
        await run('new Promise(resolve=>setTimeout(resolve,250))');
        assert.equal(await run("document.querySelector('#command-dock')?.dataset.mode"), 'create', '创建中按 Escape 应保持新建栏打开');
        await run('fixture.releaseCreate()');
        await wait("document.querySelector('#new-task-uncertain')?.hidden===false && document.querySelector('#new-task-uncertain')?.textContent.includes('无法确认任务是否创建')");
        assert.equal(await run("fixture.calls.filter(call=>call.method==='send').length"), 0);
        assert.equal(await run("document.querySelector('#send').disabled"), true);
        assert.equal(await run("document.querySelector('#message').value"), '创建结果未知');
        assert.match(await run("document.querySelector('#new-task-uncertain').textContent"), /创建结果未知/);
        await assertPointerTarget("document.querySelector('#dismiss-create-uncertain')", '确认没有该任务');
        await capture('create-result-unknown');
        await fill('#message', '编辑后仍锁定');
        assert.equal(await run("document.querySelector('#send').disabled"), true);
        await closeCreateMode();
        await openCreateMode();
        assert.equal(await run("document.querySelector('#new-task-uncertain').hidden"), false);
        assert.equal(await run("document.querySelector('#send').disabled"), true);
        await pointerClick('#dismiss-create-uncertain');
        await wait("document.querySelector('#new-task-uncertain').hidden");
        assert.equal(await run("document.querySelector('#send').disabled"), false);
      }, async () => {
        await fill('#message', '');
        await closeCreateMode();
        await run("fixture.createMode='ok';fixture.holdCreate=false;delete fixture.releaseCreate;fixture.state.tasks=fixture.state.tasks.filter(task=>task.title!=='创建结果未知');window.dispatchEvent(new Event('focus'))");
        await openHistory();
        await wait("document.querySelectorAll('#task-history-popover [data-space-id]').length===2");
        await closeHistory();
      }, { capture: false });

      await scenario('create-conflict', async () => {
        await run("fixture.createMode='conflict'");
        await openCreateMode();
        await fill('#message', '启动刷新期间创建');
        await pointerClick('#send');
        await wait("document.querySelector('#new-task-error')?.textContent.includes('进行中')");
        assert.equal(await run("document.querySelector('#new-task-uncertain').hidden"), true);
        assert.equal(await run("document.querySelector('#send').disabled"), false);
        assert.equal(await run("localStorage.getItem('codelead-create-uncertain-v1')"), null);
        assert.equal(await run("fixture.state.tasks.some(task=>task.title==='启动刷新期间创建')"), false);
      }, async () => {
        await fill('#message', '');
        await closeCreateMode();
        await run("fixture.createMode='ok';window.dispatchEvent(new Event('focus'))");
      });

      await scenario('create-success', async () => {
        await pointerClick('#companion-target-trigger');
        await wait("!!document.querySelector('#tab-option-chrome-main-11')");
        await pointerClick('#tab-option-chrome-main-11');
        await wait("document.querySelector('#companion-target-chip')?.textContent.includes('公开价格页')");

        await openCreateMode();
        assert.match(await run("document.querySelector('#companion-target-chip').textContent"), /公开价格页/);
        await fill('#message', '梳理公开定价页');
        await pointerClick('#model-trigger');
        await wait("!!document.querySelector('#model-list [data-model=\"two\"]')");
        await pointerClick('#model-list [data-model="two"]');
        await wait("document.querySelector('#model-trigger-label').textContent==='候选模型'");
        await pointerClick('#thinking-trigger');
        await wait("!!document.querySelector('#thinking-list [data-thinking-level=\"high\"]')");
        await pointerClick('#thinking-list [data-thinking-level="high"]');
        await wait("document.querySelector('#thinking-trigger-value').textContent==='高'");
        const createCountBefore = await run("fixture.calls.filter(call=>call.method==='create').length");
        const sendCountBefore = await run("fixture.calls.filter(call=>call.method==='send').length");
        await run("fixture.holdCreate=true");
        await run("(() => { const b = document.querySelector('#send'); b.click(); b.click(); })()");
        await wait(`fixture.calls.filter(call=>call.method==='create').length===${createCountBefore + 1}`);
        await run('new Promise(resolve=>setTimeout(resolve,60))');
        assert.equal(await run("fixture.calls.filter(call=>call.method==='create').length"), createCountBefore + 1);
        await run("fixture.releaseCreate()");
        await wait("fixture.calls.some(call=>call.method==='create' && call.input.title==='梳理公开定价页')");
        await wait(`fixture.calls.filter(call=>call.method==='send').length===${sendCountBefore + 1}`);
        await wait("document.querySelector('#companion-title')?.textContent==='梳理公开定价页'");
        const calls = await run(`({
          create:fixture.calls.find(call=>call.method==='create' && call.input.title==='梳理公开定价页').input,
          send:fixture.calls.filter(call=>call.method==='send').at(-1).input,
        })`);
        assert.equal('projectId' in calls.create, false);
        assert.equal('target' in calls.create, false);
        assert.match(calls.create.operationId, /^[0-9a-f-]{36}$/i);
        assert.deepEqual(calls.create.model, { provider: 'fixture', model: 'two', thinkingLevel: 'high' });
        assert.deepEqual(calls.send.target, { browserId: 'chrome-main', tabId: 11 });
      }, async () => {
        await run("fixture.holdCreate=false;delete fixture.releaseCreate");
        if (await run("!!document.querySelector('#companion-target-clear')")) {
          await pointerClick('#companion-target-clear');
          await wait("!document.querySelector('#companion-target-chip')");
        }
      });

      await selectTask(ids.waiting, '核对公开价格页');
      await wait("!!document.querySelector('#task-pending textarea[aria-label=\"你的回答\"]')");
      await fill('#task-pending textarea[aria-label="你的回答"]', '只看公开来源');
      await scenario('pending-request', async () => {
        assert.match(await run("document.querySelector('#task-pending').textContent"), /只核对公开来源/);
        assert.equal(await run("document.querySelector('#task-pending [data-answer-submit]').disabled"), false);
        assert.equal(await run("fixture.calls.filter(call=>call.method==='answer').length"), 0);
        const pendingHeading = await run(`(()=>{
          const source=document.querySelector('#task-pending .pending-source').getBoundingClientRect();
          const kind=document.querySelector('#task-pending .pending-kind');
          const kindStyle=getComputedStyle(kind), kindRect=kind.getBoundingClientRect();
          const form=document.querySelector('#task-pending .pending-form').getBoundingClientRect();
          return {sourceRight:source.right,kindLeft:kindRect.left,kindRight:kindRect.right,formRight:form.right,
            sourceWhiteSpace:getComputedStyle(document.querySelector('#task-pending .pending-source')).whiteSpace,
            kindHeight:kindRect.height,
            lineHeight:parseFloat(kindStyle.lineHeight),whiteSpace:kindStyle.whiteSpace};
        })()`);
        assert.equal(pendingHeading.whiteSpace, 'nowrap', JSON.stringify(pendingHeading));
        assert.equal(pendingHeading.sourceWhiteSpace, 'nowrap', JSON.stringify(pendingHeading));
        assert.ok(pendingHeading.sourceRight <= pendingHeading.kindLeft + 1, JSON.stringify(pendingHeading));
        assert.ok(pendingHeading.kindRight <= pendingHeading.formRight + 1, JSON.stringify(pendingHeading));
        assert.ok(pendingHeading.kindHeight <= pendingHeading.lineHeight * 1.6, JSON.stringify(pendingHeading));
        assert.equal(await run("document.querySelector('#send').disabled"), true);
        assert.equal(await run("document.querySelector('#result-card')"), null);
        assert.equal(await run("!!document.querySelector('.companion-status-strip--pending')"), true);
        assert.equal(await run(`(()=>{const strip=document.querySelector('.companion-status-strip').getBoundingClientRect();
          const dock=document.querySelector('.command-dock__bar').getBoundingClientRect();return strip.bottom<=dock.top+1;})()`), true);

        await pointerClickElement("[...document.querySelectorAll('#task-pending button')].find(button=>button.textContent.trim()==='稍后处理')");
        await wait("!document.querySelector('#task-pending') && !!document.querySelector('#companion-pending-reopen')");
        assert.equal(await run("document.querySelector('#result-card')"), null);
        await pointerClick('#companion-pending-reopen');
        await wait("!!document.querySelector('#task-pending')");

        await assertPointerTarget("document.querySelector('#task-pending [data-answer-submit]')", '提交回答');
        await assertPointerTarget("[...document.querySelectorAll('#task-pending button')].find(element=>element.textContent.trim()==='稍后处理')", '稍后处理');
        await capture('pending-request');
        await pointerClickElement("document.querySelector('#task-pending [data-answer-submit]')");
        await wait("!document.querySelector('#task-pending')");
      }, undefined, { capture: false });

      await selectTask(ids.complete, '整理三家产品功能');
      await openRecordsPanel();
      await wait("!!document.querySelector('#task-screenshots [data-shot-event]')");
      await click('#task-screenshots [data-shot-event]');
      await wait("document.querySelector('#task-screenshots img')?.complete && document.querySelector('#task-screenshots img')?.naturalWidth>=320");
      await scenario('screenshot-and-record', async () => {
        assert.equal(await run("document.querySelector('#task-screenshots img')?.alt"), '此任务实际浏览器静态截图');
        assert.equal(await run("fixture.calls.some(call=>call.method==='screenshot' && call.input.taskId===ids.complete)"), true);
        const image = await run(`(()=>{const img=document.querySelector('#task-screenshots img');
          return {complete:img.complete,naturalWidth:img.naturalWidth,naturalHeight:img.naturalHeight,width:img.getBoundingClientRect().width};})()`);
        assert.deepEqual({ complete: image.complete, naturalWidth: image.naturalWidth, naturalHeight: image.naturalHeight }, { complete: true, naturalWidth: 320, naturalHeight: 180 });
        assert.ok(image.width >= 80, JSON.stringify(image));
        await capture('screenshot-and-record');
        await pointerClick('#records-tab-messages');
        await wait("!!document.querySelector('#task-messages') && document.querySelectorAll('#task-messages .task-message').length>=2");
        assert.equal(await run("document.querySelector('#task-export').disabled"), false);
      }, closeRecordsPanel, { capture: false });

      await run('fixture.restoreWaiting()');
      await openHistory();
      await wait(`document.querySelector('#task-history-popover [data-space-id="${ids.waiting}"] small')?.textContent.includes('等待你')`);
      await closeHistory();
      await selectTask(ids.waiting, '核对公开价格页');
      await wait("!!document.querySelector('#task-pending form')");
      await scenario('narrow-pending-card', async () => {
        const layout = await run(`(()=>{
          const box=element=>{const rect=element.getBoundingClientRect();return {left:rect.left,top:rect.top,right:rect.right,bottom:rect.bottom,width:rect.width,height:rect.height};};
          return {card:box(document.querySelector('#task-pending')),
            form:box(document.querySelector('#task-pending form')),
            scrollWidth:document.documentElement.scrollWidth,viewport:innerWidth};
        })()`);
        assert.ok(layout.form.width > 200, JSON.stringify(layout));
        assert.ok(layout.card.right <= layout.viewport + 1, JSON.stringify(layout));
        assert.ok(layout.scrollWidth <= layout.viewport + 1, JSON.stringify(layout));
        assert.equal(await run("document.querySelector('#task-pending textarea')?.getAttribute('placeholder')"), '填写你的回答，也可以说明尚未确定');
        await run("document.querySelector('#task-pending form').scrollIntoView({block:'center'})");
        await assertPointerTarget("document.querySelector('#task-pending form')", '待办表单');
      });

      await run("fixture.showFailure('network','completed')");
      await selectTask(ids.waiting, '核对模型失败恢复');
      await scenario('model-failure-recovery', async () => {
        await wait("!!document.querySelector('.task-failure')?.textContent.includes('动作结果待核对')");
        assert.deepEqual(await run("[...document.querySelectorAll('.task-failure button')].map(button=>button.textContent.trim())"),
          ['查看工作记录', '我已核对页面与截图']);
        assert.equal(await run("!!document.querySelector('.companion-status-strip--failure')"), true);
        assert.equal(await run("document.querySelector('#result-card')"), null);
        assert.equal(await run("document.querySelector('.result-card--recovery')"), null);
        assert.equal(await run("document.querySelector('#dock-status')"), null);
        assert.equal(await run("document.querySelector('#send')?.disabled"), true);
        await capture('model-failure-inline-outcome');

        await pointerClickElement("document.querySelector('.task-failure button')");
        await wait(`(()=>{const element=document.querySelector('#task-events-label');if(!element)return false;
          const box=element.getBoundingClientRect();return !!document.querySelector('#task-records-panel')
            && document.querySelector('#records-tab-records')?.getAttribute('aria-selected')==='true'
            && box.top>=0 && box.bottom<=innerHeight;})()`);
        assert.match(await run("document.querySelector('#task-events')?.textContent"), /浏览器动作完成/);
        await capture('model-failure-browser-record');

        await pointerClickElement("document.querySelector('#task-screenshots [data-shot-path=\"failure.png\"]')");
        await wait("!!document.querySelector('#task-screenshots img[alt=\"此任务实际浏览器静态截图\"]')");
        await run("document.querySelector('#task-screenshots img')?.scrollIntoView({block:'center'})");
        await wait(`(()=>{const image=document.querySelector('#task-screenshots img');if(!image)return false;
          const box=image.getBoundingClientRect();return box.top>=0 && box.bottom<=innerHeight;})()`);
        await capture('model-failure-browser-screenshot');

        await pointerClickElement("[...document.querySelectorAll('.task-failure button')].find(button=>button.textContent.trim()==='我已核对页面与截图')");
        await wait("fixture.calls.filter(call=>call.method==='review-browser-outcome').length===1 && [...document.querySelectorAll('.task-failure button')].some(button=>button.textContent.trim()==='载入上次要求')");
        const reviewedSendsBefore = await run("fixture.calls.filter(call=>call.method==='send').length");
        await pointerClickElement("[...document.querySelectorAll('.task-failure button')].find(button=>button.textContent.trim()==='载入上次要求')");
        await wait("!document.querySelector('#task-records-panel')");
        assert.equal(await run("document.querySelector('#message').value"), '再次核对公开价格');
        assert.equal(await run("fixture.calls.filter(call=>call.method==='send').length"), reviewedSendsBefore, '核对后载入也不得自动发送');

        await run("fixture.showFailure()");
        await wait("!!document.querySelector('.task-failure.authentication')");
        const failure = await run(`(()=>{
          const pane=document.querySelector('.task-failure');
          const box=pane.getBoundingClientRect();
          return {text:pane.textContent,detail:pane.querySelector('code')?.textContent,
            buttons:[...pane.querySelectorAll('button')].map(button=>button.textContent.trim()),
            left:box.left,right:box.right,viewport:innerWidth};
        })()`);
        assert.match(failure.text, /模型认证失败或已失效/);
        assert.equal(failure.detail, 'HTTP 401 Unauthorized: invalid_grant');
        assert.deepEqual(failure.buttons, ['重新认证', '载入上次要求']);
        assert.ok(failure.left >= 0 && failure.right <= failure.viewport + 1, JSON.stringify(failure));
        await click('.task-failure__detail summary');
        await wait("document.querySelector('.task-failure__detail')?.open===true");
        assert.equal(await run("document.querySelector('.task-failure__detail code')?.textContent"), 'HTTP 401 Unauthorized: invalid_grant');
        await capture('model-failure-auth');

        await pointerClickElement("[...document.querySelectorAll('.task-failure button')].find(button=>button.textContent.trim()==='重新认证')");
        await wait("!!document.querySelector('#settings-dialog') && document.querySelector('[data-settings-page=providers]')?.getAttribute('aria-current')==='page'");
        await wait("document.querySelector('#provider-refresh')?.disabled===false");
        assert.equal(await run("fixture.calls.filter(call=>call.method==='exit').length"), 1, '重新认证前应退出空闲驻留进程');
        await click('#close-settings');
        await wait("!document.querySelector('#settings-dialog')");

        const sendsBefore = await run("fixture.calls.filter(call=>call.method==='send').length");
        await pointerClickElement("[...document.querySelectorAll('.task-failure button')].find(button=>button.textContent.trim()==='载入上次要求')");
        assert.equal(await run("document.querySelector('#message').value"), '再次核对公开价格');
        assert.equal(await run("fixture.calls.filter(call=>call.method==='send').length"), sendsBefore, '载入上次要求不得自动发送');

        await run("fixture.showFailure('network')");
        await wait("!!document.querySelector('.task-failure.network')");
        const networkSendsBefore = await run("fixture.calls.filter(call=>call.method==='send').length");
        await pointerClickElement("[...document.querySelectorAll('.task-failure button')].find(button=>button.textContent.trim()==='载入上次要求')");
        assert.equal(await run("document.querySelector('#message').value"), '再次核对公开价格');
        assert.equal(await run("fixture.calls.filter(call=>call.method==='send').length"), networkSendsBefore, '载入上次要求不得自动发送');
      }, async () => {
        await closeRecordsPanel();
        await fill('#message', '');
        await run('fixture.restoreWaiting()');
        await wait("!!document.querySelector('#task-pending')");
      }, { capture: false });

      await selectTask(ids.complete, '整理三家产品功能');
      await wait("document.querySelector('#task-result')?.textContent.includes('三家产品的核心功能与公开定价已整理')");
      await selectTask(ids.waiting, '核对公开价格页');
      await run('fixture.failDetail=true');
      await selectTask(ids.complete, '整理三家产品功能');
      await wait("!!document.querySelector('#task-read-error')");
      await fill('#message', '读取恢复后的草稿');
      assert.equal(await run("document.querySelector('#send').disabled"), true);
      await scenario('task-read-retry', async () => {
        assert.match(await run("document.querySelector('#task-read-error').textContent"), /无法读取|暂时无法读取/);
        assert.match(await run("document.querySelector('#task-read-error').textContent"), /显示上次成功读取（/);
        const result = await run("document.querySelector('#task-result').textContent");
        assert.match(result, /三家产品的核心功能与公开定价已整理/);
        assert.doesNotMatch(result, /已查看公开页面/);
        const retryLayout = await run(`(()=>{
          const button=document.querySelector('#task-read-retry');
          const range=document.createRange();range.selectNodeContents(button);
          const rects=[...range.getClientRects()].filter(rect=>rect.width&&rect.height);
          return {lines:rects.length,whiteSpace:getComputedStyle(button).whiteSpace};
        })()`);
        assert.deepEqual(retryLayout, { lines: 1, whiteSpace: 'nowrap' });
        await assertPointerTarget("document.querySelector('#task-read-retry')", '重试读取');
        await capture('task-read-retry');
        await run('fixture.failDetail=false');
        await pointerClick('#task-read-retry');
        await wait("!document.querySelector('#task-read-error') && document.querySelector('#send')?.disabled===false");
        assert.equal(await run("document.querySelector('#message').value"), '读取恢复后的草稿');
        await openRecordsPanel();
        assert.equal(await run("!!document.querySelector('#task-exit')"), false);
        assert.match(await run("document.querySelector('#task-exit-unavailable').textContent"), /已退出/);
      }, async () => {
        await closeRecordsPanel();
        await fill('#message', '');
      }, { capture: false });

      await run("fixture.messageBurst=36");
      await openRecordsPanel();
      await pointerClick('#records-tab-messages');
      await wait("document.querySelectorAll('#task-messages .task-message').length===36");
      await scenario('long-conversation-scroll', async () => {
        const measure = () => run(`(()=>{
          const element=document.querySelector('.records-panel__body');
          return {count:document.querySelectorAll('#task-messages .task-message').length,
            scrollTop:element.scrollTop,scrollHeight:element.scrollHeight,clientHeight:element.clientHeight,
            distance:element.scrollHeight-element.scrollTop-element.clientHeight};
        })()`);
        const opened = await measure();
        assert.ok(opened.scrollHeight > opened.clientHeight, JSON.stringify(opened));
        assert.ok(opened.distance <= 8, `首次打开未定位到最新消息 ${JSON.stringify(opened)}`);
        if (width <= 600) {
          const headerBoxes = await run(`(()=>{
            const title=document.querySelector('.records-panel__title-group').getBoundingClientRect();
            const close=document.querySelector('.records-panel__close').getBoundingClientRect();
            return {titleTop:title.top,closeTop:close.top};
          })()`);
          assert.ok(Math.abs(headerBoxes.closeTop - headerBoxes.titleTop) <= 12, JSON.stringify(headerBoxes));
        }
        await capture('long-conversation-scroll');

        await run('fixture.messageBurst=37');
        await run('new Promise(resolve=>setTimeout(resolve,1800))');
        await wait("document.querySelectorAll('#task-messages .task-message').length===37");
        const appended = await measure();
        assert.ok(appended.distance <= 8, `底部追加后未跟随 ${JSON.stringify(appended)}`);

        await run(`(()=>{const element=document.querySelector('.records-panel__body');
          element.scrollTop=0;element.dispatchEvent(new Event('scroll'));})()`);
        await run('fixture.messageBurst=38');
        await run('new Promise(resolve=>setTimeout(resolve,1800))');
        await wait("document.querySelectorAll('#task-messages .task-message').length===38");
        const scrolled = await measure();
        assert.ok(scrolled.scrollTop <= 2, `用户上滚后仍被强行拉回底部 ${JSON.stringify(scrolled)}`);
      }, async () => {
        await run("fixture.messageBurst=0;window.dispatchEvent(new Event('focus'))");
        await run('new Promise(resolve=>setTimeout(resolve,1800))');
        await wait("document.querySelectorAll('#task-messages .task-message').length<=2");
        await closeRecordsPanel();
      }, { capture: false });

      await openHistory();
      await pointerClick('#task-history-popover button[aria-label="删除 整理三家产品功能"]');
      await wait("!!document.querySelector('#confirm-action-dialog')");
      await scenario('overlay-escape-stack', async () => {
        assert.equal(await run("document.querySelector('#confirm-action-dialog').getAttribute('aria-modal')"), 'true');
        await wait("document.activeElement?.id==='confirm-action-cancel'");
        const confirmDialog = await run(`(()=>{const element=document.querySelector('#confirm-action-dialog');const rect=element.getBoundingClientRect();return {width:rect.width,padding:getComputedStyle(element).padding,viewport:innerWidth}})()`);
        assert.ok(confirmDialog.width <= 420 && confirmDialog.width <= confirmDialog.viewport - 16, `确认框应紧凑且不越界 ${JSON.stringify(confirmDialog)}`);
        assert.equal(confirmDialog.padding, '0px', '确认框不得叠加内外两层 padding');
        await capture('overlay-escape-stack');
        await press('Escape');
        await wait("!document.querySelector('#confirm-action-dialog')");
        assert.ok(await run("!!document.querySelector('#task-history-popover')"), '第一次 Escape 只应关闭确认框');
        assert.equal(await run("fixture.calls.filter(call=>call.method==='delete').length"), 0);
        await press('Escape');
        await wait("!document.querySelector('#task-history-popover')");
        await wait("document.activeElement?.id==='toggle-task-history'");
      }, closeHistory, { capture: false });

      await run(`(()=>{
        const task=fixture.state.tasks.find(task=>task.id===${JSON.stringify(ids.complete)});
        task.paused=true;task.status='paused';task.participants[0].status='idle';
        fixture.failIntervention=true;fixture.failSubmission=true;
        window.dispatchEvent(new Event('focus'));
      })()`);
      await wait("document.querySelector('#send')?.textContent.includes('调整并继续')");
      await fill('#message', '继续核对并保留原请求标识');
      await click('#send');
      await wait("!!document.querySelector('.command-dock__tx-banner') && document.querySelector('.command-dock__tx-banner')?.textContent.includes('结果未确认') && document.querySelector('#dock-check-send')?.disabled===false");
      await run(`(()=>{
        const task=fixture.state.tasks.find(task=>task.id===${JSON.stringify(ids.complete)});
        task.paused=false;task.status='succeeded';task.participants[0].status='idle';
        fixture.failIntervention=false;fixture.failSubmission=false;
        window.dispatchEvent(new Event('focus'));
      })()`);
      await wait("document.querySelector('.companion-status-strip__state')?.textContent.includes('已完成')");
      const pausesBeforeCheck = await run("fixture.calls.filter(call=>call.method==='pause').length");
      const interventionsBeforeCheck = await run("fixture.calls.filter(call=>call.method==='intervene').length");
      await scenario('finished-intervention-reconciliation', async () => {
        await wait("document.querySelector('#dock-check-send')?.disabled===false");
        assert.equal(await run('document.documentElement.scrollWidth<=innerWidth+1'), true, '核对入口出现时不得横向溢出');
        await capture('finished-intervention-entry');
        await pointerClick('#dock-check-send');
        await wait("!document.querySelector('.command-dock__tx-banner')");
        assert.equal(await run("fixture.calls.filter(call=>call.method==='pause').length"), pausesBeforeCheck);
        assert.equal(await run("fixture.calls.filter(call=>call.method==='intervene').length"), interventionsBeforeCheck);
      }, undefined, { capture: false });

      await selectTask(ids.waiting, '核对公开价格页');
      await openHistory();
      await click('#task-history-popover button[aria-label="归档 核对公开价格页"]');
      await wait("!!document.querySelector('#confirm-action-dialog')");
      assert.equal(await run("fixture.calls.filter(call=>call.method==='archive').length"), 0);
      await click('#confirm-action-confirm');
      await wait(`fixture.state.tasks.find(task=>task.id===${JSON.stringify(ids.waiting)})?.archivedAt`);
      assert.equal(await run("fixture.calls.filter(call=>call.method==='archive').length"), 1);
      assert.equal(await run("fixture.calls.some(call=>call.method==='pause')"), false);
      await chooseRadix('[aria-label="筛选任务状态"]', '已归档');
      await wait("document.querySelectorAll('#task-history-popover [data-space-id]').length===2");
      await click('#task-history-popover button[aria-label="取消归档 核对公开价格页"]');
      await wait(`fixture.state.tasks.find(task=>task.id===${JSON.stringify(ids.waiting)})?.archivedAt===null`);
      await chooseRadix('[aria-label="筛选任务状态"]', '全部状态');
      await wait(`!!document.querySelector('#task-history-popover button[aria-label="删除 核对公开价格页"]')`);
      await click('#task-history-popover button[aria-label="删除 核对公开价格页"]');
      await wait("!!document.querySelector('#confirm-action-dialog')");
      assert.equal(await run("document.querySelector('#confirm-action-title').textContent"), '删除此任务？');
      await click('#confirm-action-confirm');
      await wait(`!fixture.state.tasks.some(task=>task.id===${JSON.stringify(ids.waiting)})`);
      await wait("!document.querySelector('#confirm-action-dialog')");
      await scenario('stop-archive-unarchive-delete', async () => {
        assert.equal(await run("fixture.calls.filter(call=>call.method==='archive').length"), 2);
        assert.equal(await run("fixture.calls.filter(call=>call.method==='delete').length"), 1);
        assert.notEqual(await run("document.querySelector('#companion-card')?.dataset.taskId"), ids.waiting);
        assert.equal(await run(`!!document.querySelector('#task-history-popover [data-space-id="${ids.waiting}"]')`), false);
      }, closeHistory);

      await scenario('empty', async () => {
        await run("window.savedTasks=fixture.state.tasks;window.callsBeforeEmpty=fixture.calls.filter(call=>['create','send','pause','intervene'].includes(call.method)).length;fixture.state.tasks=[];window.dispatchEvent(new Event('focus'))");
        await wait("document.querySelector('#companion-title')?.textContent==='从一个任务开始'");
        assert.ok(await run("!!document.querySelector('.companion-empty button')"));
        assert.equal(await run("document.querySelector('#command-dock')?.dataset.mode"), 'create');
        const emptyButton = await run(`(()=>{
          const element=document.querySelector('.companion-empty button');
          const style=getComputedStyle(element);
          const send=document.querySelector('#send');
          const sendStyle=getComputedStyle(send);
          return {
            border:style.borderTopWidth,
            borderStyle:style.borderTopStyle,
            sendDisabled:send.disabled,
            sendOpacity:sendStyle.opacity,
            sendBackground:sendStyle.backgroundColor,
            sendColor:sendStyle.color,
          };
        })()`);
        assert.equal(emptyButton.border, '0px');
        assert.equal(emptyButton.sendDisabled, true);
        assert.equal(emptyButton.sendOpacity, '1');
        assert.equal(emptyButton.sendBackground, 'rgb(237, 237, 237)');
        assert.equal(emptyButton.sendColor, 'rgb(106, 106, 106)');
        await press('Tab');
        await run("document.querySelector('.companion-empty button').focus()");
        const focus = await run(`(()=>{
          const element=document.querySelector('.companion-empty button');
          const style=getComputedStyle(element);
          return {visible:element.matches(':focus-visible'),width:style.outlineWidth,style:style.outlineStyle};
        })()`);
        assert.equal(focus.visible, true, JSON.stringify(focus));
        assert.ok(parseFloat(focus.width) >= 2 && focus.style !== 'none', JSON.stringify(focus));
        assert.equal(
          await run("fixture.calls.filter(call=>['create','send','pause','intervene'].includes(call.method)).length"),
          await run('window.callsBeforeEmpty'),
        );
      }, async () => {
        await run("fixture.state.tasks=window.savedTasks;delete window.savedTasks;window.dispatchEvent(new Event('focus'))");
        await wait("!!document.querySelector('#companion-card') && !!document.querySelector('#companion-title') && document.querySelector('#companion-title')?.textContent!=='从一个任务开始'");
      });

      await scenario('refresh-error', async () => {
        await run("fixture.failRead=true;window.dispatchEvent(new Event('focus'))");
        await wait("!document.querySelector('#app-error').hidden");
        assert.match(await run("document.querySelector('#app-error').textContent"), /读取工作区失败/);
        assert.match(await run("document.querySelector('#app-error').textContent"), /显示上次成功读取（.+）的状态/);
        assert.ok(await run("!!document.querySelector('#companion-card')"));
        await assertPointerTarget("document.querySelector('#app-error button')", '重新读取');
        await capture('refresh-error');
        await run('fixture.failRead=false');
        await pointerClick('#app-error button');
        await wait("document.querySelector('#app-error').hidden");
        assert.ok(await run("!!document.querySelector('#companion-card')"));
      }, undefined, { capture: false });

      await scenario('browser-pairing-and-tabs', async () => {
        await pointerClick('#companion-target-trigger');
        await wait("!!document.querySelector('#tab-option-chrome-main-12')");
        await pointerClick('#tab-option-chrome-main-12');
        await wait("document.querySelector('#companion-target-chip')?.textContent.includes('竞品对比页')");

        await run(`(()=>{
          fixture.browserTree.pendingPairings=[{requestId:crypto.randomUUID(),browserId:'arc-new',browserName:'Arc',verificationCode:'0042',createdAt:1,expiresAt:60001}];
          window.dispatchEvent(new Event('focus'));
        })()`);
        await wait("document.querySelector('.companion-pairings')?.textContent.includes('Arc 请求连接 CodeLead')");
        await pointerClick('#companion-target-trigger');
        await wait("!!document.querySelector('#open-browser-pairing')");
        await pointerClick('#open-browser-pairing');
        await wait("!!document.querySelector('#browser-pairing-dialog')");
        await wait("document.querySelector('#browser-pairing-dialog').textContent.includes('0042') && getComputedStyle(document.querySelector('#browser-pairing-dialog')).pointerEvents!=='none'");
        const pendingLayout = await run(`(()=>{
          const card=document.querySelector('#browser-pairing-dialog .tab-picker__pairing-card');
          const allow=document.querySelector('#browser-pairing-dialog button[aria-label="允许 Arc 连接"]');
          const firstStep=document.querySelector('#browser-pairing-dialog .companion-pairing-dialog__steps li');
          const cardRect=card.getBoundingClientRect(),allowRect=allow.getBoundingClientRect(),stepRect=firstStep.getBoundingClientRect();
          return {allowWidth:allowRect.width,cardBottom:cardRect.bottom,stepTop:stepRect.top};
        })()`);
        assert.ok(pendingLayout.allowWidth <= 160, `允许按钮应保持自然宽度: ${JSON.stringify(pendingLayout)}`);
        assert.ok(pendingLayout.stepTop >= pendingLayout.cardBottom, `授权卡不得遮挡安装步骤: ${JSON.stringify(pendingLayout)}`);
        await capture('browser-pairing-pending');
        await pointerClick('#browser-pairing-dialog button[aria-label="允许 Arc 连接"]');
        await wait("!!document.querySelector('#browser-pairing-dialog button[aria-label=\"取消授权 Arc\"]')");
        await pointerClick('#reveal-browser-extension');
        await pointerClick('#browser-pairing-dialog button[aria-label="取消授权 Arc"]');
        await wait("!document.querySelector('#browser-pairing-dialog button[aria-label=\"取消授权 Arc\"]') && /已连接 1 个浏览器/.test(document.querySelector('#browser-pairing-dialog')?.textContent ?? '')");
        const pairingText = await run("document.querySelector('#browser-pairing-dialog').textContent");
        assert.match(pairingText, /已连接 1 个浏览器/);
        assert.match(pairingText, /1\. 在访达中打开扩展目录/);
        assert.match(pairingText, /2\. 在 Chrome \/ Edge 打开/);
        assert.match(pairingText, /3\. 点击「加载未打包的扩展程序」，选择该文件夹/);
        assert.ok(!pairingText.includes('37219'));
        assert.ok(!pairingText.includes('pair-token-ui-test'));
        assert.equal(await run("fixture.calls.some(call=>call.method==='respond-pairing' && call.input.approved)"), true);
        assert.equal(await run("fixture.calls.some(call=>call.method==='reveal-extension')"), true);
        assert.equal(await run("fixture.calls.some(call=>call.method==='revoke-pairing' && call.input.browserId==='arc-new')"), true);
        await capture('browser-pairing-and-tabs');
        await press('Escape');
        await wait("!document.querySelector('#browser-pairing-dialog')");
      }, async () => {
        if (await run("!!document.querySelector('#companion-target-clear')")) {
          await pointerClick('#companion-target-clear');
          await wait("!document.querySelector('#companion-target-chip')");
        }
      }, { capture: false });

      await wait("!document.querySelector('#toast') || document.querySelector('#toast').hidden");
      await pointerClick('#nav-usage');
      await wait("document.querySelector('#usage-content')?.textContent.includes('135')");
      await scenario('usage', async () => {
        assert.equal(await run("document.querySelector('#nav-usage').getAttribute('aria-current')"), 'page');
        assert.equal(await run("document.querySelector('#page-usage h1').textContent"), '用量');
        assert.match(await run("document.querySelector('#usage-content').textContent"), /共 3 条 SDK 记录/);
      });

      await scenario('settings', async () => {
        await pointerClick('#open-settings');
        await wait("!!document.querySelector('#settings-dialog') && getComputedStyle(document.querySelector('#settings-dialog')).pointerEvents!=='none'");
        assert.equal(await run("document.querySelector('#agent-model-select-value').textContent"), '合成供应商 · 合成模型');
        await pointerClick('#setting-companion-hotkey-trigger');
        await wait("!!document.querySelector('#setting-companion-hotkey-option-1')");
        await pointerClick('#setting-companion-hotkey-option-1');
        await wait("fixture.calls.some(call=>call.method==='set-companion-hotkey' && call.input.hotkey==='CommandOrControl+Shift+Space')");
        await run("fixture.model.settings.agent={provider:'',model:'',thinkingLevel:'medium'};window.dispatchEvent(new Event('focus'))");
        await wait("document.querySelector('#agent-model-select-value')?.textContent==='尚未选择模型'");
        await pointerClick('#agent-model-trigger');
        await wait("!!document.querySelector('#agent-model-select-options [role=option]')");
        const modelMenu = await run(`(()=>{
          const menu=document.querySelector('#agent-model-select-options');
          const trigger=document.querySelector('#agent-model-trigger');
          const style=getComputedStyle(menu);
          const rect=menu.getBoundingClientRect();
          const triggerRect=trigger.getBoundingClientRect();
          return {background:style.backgroundColor,zIndex:Number(style.zIndex),width:rect.width,height:rect.height,
            triggerWidth:triggerRect.width,scrollWidth:menu.scrollWidth,clientWidth:menu.clientWidth,viewportWidth:innerWidth,
            menu:{left:rect.left,right:rect.right},trigger:{left:triggerRect.left,right:triggerRect.right}};
        })()`);
        assert.notEqual(modelMenu.background, 'rgba(0, 0, 0, 0)');
        assert.ok(modelMenu.zIndex >= 60);
        const expectedMenuWidth = Math.min(Math.max(modelMenu.triggerWidth, 160), 360, modelMenu.viewportWidth - 32);
        assert.ok(modelMenu.height > 0 && modelMenu.width >= 200, JSON.stringify(modelMenu));
        assert.ok(Math.abs(modelMenu.width - expectedMenuWidth) <= 2, JSON.stringify({ ...modelMenu, expectedMenuWidth }));
        assert.ok(modelMenu.menu.left >= 0 && modelMenu.menu.right <= modelMenu.viewportWidth + 1, JSON.stringify(modelMenu));
        assert.ok(modelMenu.scrollWidth <= modelMenu.clientWidth + 1, JSON.stringify(modelMenu));
        assert.ok(modelMenu.menu.left >= modelMenu.trigger.left - 1 && modelMenu.menu.right <= modelMenu.trigger.right + 1, JSON.stringify(modelMenu));
        await assertPointerTarget("document.querySelector('#agent-model-select-option-0')", '新任务默认模型选项');
        await capture('settings-model-menu');
        await pointerClick('#agent-model-select-option-0');
        await wait("document.querySelector('#agent-model-select-value')?.textContent==='合成供应商 · 合成模型'");
        await pointerClick('[data-settings-page="providers"]');
        await wait("!!document.querySelector('#provider-refresh')");
        const providerChrome = await run(`(()=>{
          const background=selector=>getComputedStyle(document.querySelector(selector)).backgroundColor;
          return {
            toolbar:background('.provider-directory-toolbar'),
            heading:background('.provider-group-heading'),
            help:background('#provider-refresh-help'),
            refreshIcon:(()=>{const box=document.querySelector('#provider-refresh svg').getBoundingClientRect();return [Math.round(box.width),Math.round(box.height)];})(),
            helpIcon:(()=>{const box=document.querySelector('#provider-refresh-help svg').getBoundingClientRect();return [Math.round(box.width),Math.round(box.height)];})(),
          };
        })()`);
        assert.deepEqual(providerChrome, {
          toolbar: 'rgb(255, 255, 255)',
          heading: 'rgb(255, 255, 255)',
          help: 'rgba(0, 0, 0, 0)',
          refreshIcon: [18, 18],
          helpIcon: [18, 18],
        });
        await assertUiIcon('#provider-refresh svg');
        await assertUiIcon('#provider-refresh-help svg');
        const helpPoint = await pointerPoint("document.querySelector('#provider-refresh-help')");
        await keyboard.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', x: helpPoint.x, y: helpPoint.y, button: 'none' });
        await wait("getComputedStyle(document.querySelector('#provider-refresh-help')).backgroundColor==='rgba(0, 0, 0, 0)'");
        const headingPoint = await pointerPoint("document.querySelector('.provider-group-heading')");
        await keyboard.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', x: headingPoint.x, y: headingPoint.y, button: 'none' });
        await wait("!document.querySelector('#action-tooltip')");
        await capture('settings-providers');
        await run("fixture.model.configurationLocked=true;fixture.model.backgroundRefresh=true;window.dispatchEvent(new Event('focus'))");
        await wait("document.querySelector('#provider-refresh')?.disabled===true");
        assert.match(await run("document.querySelector('#provider-refresh-help')?.getAttribute('aria-label')"), /正在自动检查模型配置/);
        assert.deepEqual(await run(`(()=>{
          const refresh=document.querySelector('#provider-refresh');
          const muted=document.createElement('span');
          muted.style.color='var(--muted)';
          refresh.parentElement.append(muted);
          const style=getComputedStyle(refresh);
          const result={muted:style.color===getComputedStyle(muted).color,opacity:style.opacity};
          muted.remove();
          return result;
        })()`), { muted: true, opacity: '1' });
        await capture('settings-provider-refreshing');
        await run("fixture.model.configurationLocked=false;fixture.model.backgroundRefresh=false;window.dispatchEvent(new Event('focus'))");
        await wait("document.querySelector('#provider-refresh')?.disabled===false");
        await pointerClick('[data-provider-id="other"][data-provider-action="connect"]');
        await wait("!!document.querySelector('#provider-back')");
        await assertUiIcon('.provider-method-icon svg');
        await capture('settings-provider-detail');
        await pointerClick('#provider-back');
        await wait("!!document.querySelector('#provider-refresh')");
        await run(`fixture.model.catalog=[fixture.model.catalog[0],...Array.from({length:32},(_,index)=>({id:'scroll-'+index,name:'滚动供应商 '+index,configured:false,authTypes:['oauth'],models:[]}))];window.dispatchEvent(new Event('focus'))`);
        await wait("document.querySelectorAll('.provider-card').length===33");
        await run("const body=document.querySelector('.settings-body');body.scrollTop=body.scrollHeight");
        const scrolledProviderHeading = await run(`(()=>{
          const toolbar=document.querySelector('.provider-directory-toolbar').getBoundingClientRect();
          const activeGroup=[...document.querySelectorAll('.provider-group-heading')].at(-1).getBoundingClientRect();
          return {toolbarBottom:toolbar.bottom,activeGroupTop:activeGroup.top};
        })()`);
        assert.ok(scrolledProviderHeading.activeGroupTop <= scrolledProviderHeading.toolbarBottom + 1, `供应商分组标题与工具栏之间不得露出被裁切列表行: ${JSON.stringify(scrolledProviderHeading)}`);
        await capture('settings-providers-scrolled');
        await pointerClick('[data-settings-page="general"]');
        await wait("!!document.querySelector('#agent-model-select-value')");
        await assertUiIcon('#settings-reset svg');
      }, async () => {
        await click('#close-settings');
        await wait("!document.querySelector('#settings-dialog')");
        if (await run("document.querySelector('#nav-usage')?.getAttribute('aria-current')==='page'")) {
          await pointerClick('#nav-usage');
          await wait("!!document.querySelector('#companion-title')");
        }
      });

      if (width === 460 && height === 640) {
        await scenario('companion-modes', async () => {
          await wait("!!document.querySelector('#companion-card')");
          await run("window.dispatchEvent(new Event('blur'))");
          await run('new Promise(resolve=>setTimeout(resolve,80))');
          assert.equal(await run("!!document.querySelector('#companion-card')"), true, 'blur 不得自动收起 expanded 卡片');
          await press('Escape');
          await wait("!!document.querySelector('#companion-pill') && fixture.companion.mode==='pill'");
          await pointerClick('#companion-pill-command');
          await wait("!!document.querySelector('#companion-command') && fixture.companion.mode==='command'");
          await pointerClick('#companion-command-expand');
          await wait("!!document.querySelector('#companion-card') && fixture.companion.mode==='expanded'");
          await capture('companion-modes');
        }, undefined, { capture: false });
      }
    } finally {
      win.destroy();
    }
  }
  await new Promise(done => server.close(done));
  const screenshots = await Promise.all((await readdir(output))
    .filter(file => file.endsWith('.png'))
    .sort()
    .map(async file => {
      const match = file.match(/^(\d+)x(\d+)-(.+)\.png$/);
      const bytes = await readFile(join(output, file));
      const pixels = pngSize(bytes);
      return {
        window: match ? `${match[1]}x${match[2]}` : null,
        scenario: match?.[3] ?? file,
        path: relative(root, join(output, file)),
        sha256: createHash('sha256').update(bytes).digest('hex'),
        pixelWidth: pixels.width,
        pixelHeight: pixels.height,
        review: { status: 'pending-review', reviewer: null, reviewedAt: null, conclusion: null },
      };
    }));
  const manifest = {
    version: 1,
    generatedAt: new Date().toISOString(),
    ...worktreeEvidence(),
    build: await rendererBuildEvidence(),
    securityPolicy: {
      probes: cspProbes.length,
      policySha256: createHash('sha256').update(policy).digest('hex'),
      inlineScriptBlocked: cspProbes.every(probe => probe.inlineScriptBlocked),
      inlineStyleBlocked: cspProbes.every(probe => probe.inlineStyleBlocked),
      nonceStyleApplied: cspProbes.every(probe => probe.nonceStyleApplied),
      scriptViolationObserved: cspProbes.every(probe => probe.scriptViolationObserved),
      styleViolationObserved: cspProbes.every(probe => probe.styleViolationObserved),
    },
    partial,
    requestedSizes: sizes.map(([width, height]) => `${width}x${height}`),
    review: { status: 'pending-review', reviewer: null, reviewedAt: null, conclusion: null },
    screenshotCount: screenshots.length,
    screenshots,
  };
  await writeFile(join(output, 'manifest.json'), JSON.stringify(manifest, null, 2));
  const report = `CODELEAD_UI_RESULT ${JSON.stringify({ scenarioNames, results })}\nCODELEAD_UI_MANIFEST ${JSON.stringify(manifest)}\n`;
  await new Promise((resolve, reject) => process.stdout.write(report, error => error ? reject(error) : resolve()));
  app.quit();
}

void main().catch(error => { console.error(error); app.exit(1); });
