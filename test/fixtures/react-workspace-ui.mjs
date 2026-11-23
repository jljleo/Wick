// Built React renderer in Electron with a strict synthetic Browser Agent API.
import { app, BrowserWindow, session } from 'electron';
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
  'task-context',
  'task-tabs-draft-details',
  'long-title-detail',
  'new-task-authorization',
  'create-result-unknown',
  'create-conflict',
  'create-success',
  'pending-request',
  'screenshot-and-record',
  'narrow-pending-detail',
  'model-failure-recovery',
  'inline-read-retry',
  'detail-read-retry',
  'long-conversation-scroll',
  'overlay-escape-stack',
  'finished-intervention-reconciliation',
  'stop-archive-unarchive-delete',
  'empty',
  'refresh-error',
  'usage',
  'settings',
];

const mock = `
const ids = ${JSON.stringify(ids)}, at = '${at}';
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
  return {task:clone(task),messages,events:task.status==='succeeded'?[screenshotEvent(task)]:browserFailureEvents(task),
    runs:task.latestRun?[clone(task.latestRun)]:[]};
}
function find(id) {
  const task=fixture.state.tasks.find(item=>item.id===id);
  if(!task)throw new Error('找不到该任务。');
  return task;
}
window.fixture = {
  ids, calls:[], reads:0, holdWorkspace:true, releaseWorkspace:null, failRead:false, failDetail:false,
  createMode:'ok', failSend:false, failIntervention:false, failSubmission:false, submissions:[], messageBurst:0,
  failureBrowserOutcome:null,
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
    if(fixture.createMode==='conflict'){
      const error=new Error('任务、设置或认证进行中，请完成后重试。');
      error.code='GOALLEAD_409';error.name='GOALLEAD_409';throw error;
    }
    if(fixture.holdCreate)await new Promise(resolve=>fixture.releaseCreate=resolve);
    const id=crypto.randomUUID(),sessionId=crypto.randomUUID();
    const created=summary({id,sessionId,title:input.title,status:'running',participantStatus:'running',
      action:'Browser Agent 正在启动',createdAt:new Date().toISOString(),updatedAt:new Date().toISOString()});
    fixture.state.tasks.unshift(created);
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
    const svg='<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180" viewBox="0 0 320 180"><rect width="320" height="180" fill="#f4f1ff"/><rect x="16" y="16" width="288" height="24" rx="6" fill="#7253ec"/><rect x="16" y="56" width="200" height="12" rx="6" fill="#cfc7ef"/><rect x="16" y="78" width="260" height="12" rx="6" fill="#ded8f5"/><rect x="16" y="100" width="150" height="12" rx="6" fill="#ded8f5"/><rect x="16" y="132" width="96" height="28" rx="8" fill="#1a9a65"/><text x="28" y="151" font-family="sans-serif" font-size="12" fill="#ffffff">Evidence</text></svg>';
    return 'data:image/svg+xml;charset=utf-8,'+encodeURIComponent(svg);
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
  const bootstrapMock = mock.replace('__GOALLEAD_CSP_NONCE__', cspNonce);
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
  const fullSizes = [[1500, 960], [1024, 720], [600, 800], [390, 844], [390, 610]];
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
          error:document.querySelector('#app-error')?.textContent,
          rendererErrors,
          taskTitle:document.querySelector('#task-space-title')?.textContent,
          dialogs:[...document.querySelectorAll('[role=dialog],[role=alertdialog]')].map(item=>item.id),
          active:document.activeElement?.outerHTML?.slice(0,400),
          toggle:(()=>{const element=document.querySelector('.task-space__context-toggle');
            return element?{disabled:element.disabled,inert:element.inert,closestInert:element.closest('[inert]')?.className,
              rect:(()=>{const box=element.getBoundingClientRect();return {width:box.width,height:box.height};})()}:null;})(),
          header:(()=>{const element=document.querySelector('.task-space__header');
            return element?{inert:element.inert,hidden:element.getAttribute('aria-hidden')}:null;})(),
          calls:fixture.calls,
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
      const iconSize = selector => run(`(()=>{const box=document.querySelector(${JSON.stringify(selector)})?.getBoundingClientRect();return box?[box.width,box.height]:null;})()`);
      const chooseRadix = async (selector, text) => {
        await pointerClick(selector);
        await wait(`!![...document.querySelectorAll('[role=option]')].find(element=>element.textContent.includes(${JSON.stringify(text)}))`);
        await pointerClickElement(`[...document.querySelectorAll('[role=option]')].find(element=>element.textContent.includes(${JSON.stringify(text)}))`);
      };
      const openTaskRail = async () => {
        if (width <= 830 && await run("document.querySelector('.rail')?.dataset.open!=='true'")) {
          await run('new Promise(resolve=>setTimeout(resolve,0))');
          await click('#toggle-task-nav');
          await wait("document.querySelector('.rail')?.dataset.open==='true'");
          await wait("document.activeElement?.id==='task-search'");
        }
      };
      const closeTaskRail = async () => {
        if (width <= 830 && await run("document.querySelector('.rail')?.dataset.open==='true'")) {
          await press('Escape');
          await wait("document.querySelector('.rail')?.dataset.open!=='true'");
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
          const result={x:document.documentElement.scrollWidth,w:innerWidth,
            dialogs:[...document.querySelectorAll('[role=dialog],[role=alertdialog]')].map(dialog=>{
              const rect=dialog.getBoundingClientRect();return {left:rect.left,right:rect.right};
            })};
          if(result.x>result.w+1)result.offenders=[...document.querySelectorAll('body *')].map(element=>{
            const rect=element.getBoundingClientRect();
            return {tag:element.tagName,id:element.id,cls:String(element.className).slice(0,80),left:rect.left,right:rect.right};
          }).filter(item=>item.right>result.w+1).slice(0,12);
          return result;
        })()`);
        assert.ok(geometry.x <= geometry.w + 1, `${name} 横向溢出 ${JSON.stringify(geometry)}`);
        for (const dialog of geometry.dialogs) {
          assert.ok(dialog.left >= 0 && dialog.right <= geometry.w + 1, `${name} 弹窗溢出`);
        }
      };
      const selectTask = async (id, title) => {
        await openTaskRail();
        await pointerClick(`.rail-task-list [data-space-id="${id}"]`);
        await wait(`document.querySelector('#task-space-title')?.textContent===${JSON.stringify(title)}`);
      };
      const openNewTask = async () => {
        await openTaskRail();
        await pointerClick('#toggle-messages');
        await wait("!!document.querySelector('#new-task-dialog') && getComputedStyle(document.querySelector('#new-task-dialog')).pointerEvents!=='none'");
      };
      const openContext = async () => {
        if (await run("document.querySelector('.task-space__body')?.dataset.contextOpen!=='true'")) {
          await pointerClick(width <= 830 ? '.task-space__jump-chat' : '.task-space__context-toggle');
          await wait("document.querySelector('.task-space__body')?.dataset.contextOpen==='true'");
        }
      };
      const closeContext = async () => {
        if (await run("document.querySelector('.task-space__body')?.dataset.contextOpen==='true'")) {
          await pointerClick('.task-space__sidebar-close');
          await wait("document.querySelector('.task-space__body')?.dataset.contextOpen!=='true'");
        }
      };
      const openTaskDetails = async () => {
        await pointerClick('.task-space__header-actions button:first-child');
        await wait("!!document.querySelector('#task-dialog') && getComputedStyle(document.querySelector('#task-dialog')).pointerEvents!=='none'");
      };
      const closeTaskDetails = async () => {
        await wait("document.querySelector('#task-dialog [data-close=\"task-dialog\"]')?.disabled===false");
        await click('#task-dialog [data-close="task-dialog"]');
        await wait("!document.querySelector('#task-dialog')");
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
        assert.match(await run("document.querySelector('.rail-task-groups').textContent"), /正在读取任务/);
        assert.doesNotMatch(await run("document.querySelector('.rail-task-groups').textContent"), /暂无任务/);
      });
      await run('fixture.releaseWorkspace()');
      await wait("!!document.querySelector('#page-task-space') && document.querySelectorAll('.rail-task-list [data-space-id]').length===2");

      await scenario('workspace', async () => {
        assert.equal(await run("document.querySelector('#task-space-title')?.textContent"), '核对公开价格页');
        assert.equal(await run("document.querySelectorAll('.task-space__agent-card').length"), 1);
        assert.equal(await run("document.querySelector('.task-space__agent-card')?.dataset.agentSessionId"), ids.waitingSession);
        assert.equal(await run("document.querySelectorAll('.rail-task-list [aria-current=\"page\"]').length"), 1);
        assert.equal(await run("!!document.querySelector('[data-page=\"agents\"], #project-trigger, #project-add')"), false);
        assert.equal(await run("document.querySelectorAll('.rail-task-list [data-space-id]').length"), 2);
        assert.doesNotMatch(await run("document.querySelector('.rail-task-groups').textContent"), /旧版官网对比/);
        await fill('#task-search', '不存在');
        await wait("document.querySelectorAll('.rail-task-list [data-space-id]').length===0");
        assert.match(await run("document.querySelector('.rail-empty').textContent"), /没有匹配/);
        await fill('#task-search', '');
        await wait("document.querySelectorAll('.rail-task-list [data-space-id]').length===2");
        await openTaskRail();
        const filterLayout = await run(`(()=>{
          const search=document.querySelector('.rail-search').getBoundingClientRect();
          const filters=document.querySelector('.rail-filters').getBoundingClientRect();
          const trigger=document.querySelector('.rail-filters .app-select-trigger').getBoundingClientRect();
          return {search:search.width,filters:filters.width,trigger:trigger.width,
            columns:getComputedStyle(document.querySelector('.rail-filters')).gridTemplateColumns};
        })()`);
        assert.ok(Math.abs(filterLayout.search - filterLayout.filters) <= 1, `筛选组未与搜索框同宽 ${JSON.stringify(filterLayout)}`);
        assert.ok(Math.abs(filterLayout.search - filterLayout.trigger) <= 1, `筛选控件未填满筛选组 ${JSON.stringify(filterLayout)}`);
        await chooseRadix('[aria-label="筛选任务状态"]', '待处理');
        await wait("document.querySelectorAll('.rail-task-list [data-space-id]').length===1");
        assert.match(await run("document.querySelector('.rail-task-list').textContent"), /核对公开价格页/);
        await chooseRadix('[aria-label="筛选任务状态"]', '全部状态');
        await closeTaskRail();
        if (width <= 550) {
          assert.equal(await run("getComputedStyle(document.querySelector('.rail')).display"), 'none');
        }
        assert.ok(await run("document.querySelector('#task-space-title').getBoundingClientRect().width > 0"));
      }, closeTaskRail);

      await scenario('startup-model-lock', async () => {
        await run("fixture.model.locked=true;fixture.model.configurationLocked=true;window.dispatchEvent(new Event('focus'))");
        await openNewTask();
        await wait("document.querySelector('#send')?.disabled===true && document.querySelector('#model-trigger')?.disabled===true");
        assert.match(await run("document.querySelector('#model-trigger-label').textContent"), /不可用|模型|加载/);
        assert.equal(await run("fixture.calls.filter(call=>call.method==='create').length"), 0);
      }, async () => {
        await pointerClick('#new-task-dialog [data-close="new-task-dialog"]');
        await wait("!document.querySelector('#new-task-dialog')");
        if (width <= 550) await wait("document.activeElement?.id==='toggle-task-nav'");
        else if (width <= 830) await wait("document.activeElement?.id==='toggle-messages'");
        await run("fixture.model.locked=false;fixture.model.configurationLocked=false;window.dispatchEvent(new Event('focus'))");
      });

      await scenario('navigation', async () => {
        if (width <= 830) {
          if (width <= 550) {
            assert.equal(await run("getComputedStyle(document.querySelector('.rail')).display"), 'none');
          }
          await run(`(()=>{
            document.body.tabIndex=-1;
            document.body.focus();
            document.dispatchEvent(new KeyboardEvent('keydown',{key:'k',metaKey:true,bubbles:true,cancelable:true}));
          })()`);
          await wait("document.querySelector('.rail')?.dataset.open==='true' && document.activeElement?.id==='task-search'");
          await press('Escape');
          await wait("document.querySelector('.rail')?.dataset.open!=='true' && document.activeElement?.id==='toggle-task-nav'");
          await run("document.body.removeAttribute('tabindex')");
          await openTaskRail();
          assert.equal(await run("document.activeElement?.id"), 'task-search');
          assert.equal(await run("document.querySelector('.rail')?.dataset.open"), 'true');
          assert.equal(await run("document.querySelector('.rail')?.getAttribute('role')"), 'dialog');
          assert.equal(await run("document.querySelector('.rail')?.getAttribute('aria-modal')"), 'true');
          const background = await run(`(()=>{
            const read=selector=>{const element=document.querySelector(selector);return element?{inert:element.inert,hidden:element.getAttribute('aria-hidden')}:null;};
            return {topbar:read('.topbar'),shell:read('.shell')};
          })()`);
          for (const [name, state] of Object.entries(background)) {
            assert.equal(state?.inert, true, `${name} 未设置 inert ${JSON.stringify(background)}`);
            assert.equal(state?.hidden, 'true', `${name} 未对辅助技术隔离 ${JSON.stringify(background)}`);
          }
          await fill('#task-search', '价格');
          await run(`(()=>{
            const event=new KeyboardEvent('keydown',{key:'Escape',code:'Escape',keyCode:27,which:27,bubbles:true,cancelable:true});
            Object.defineProperty(event,'isComposing',{value:true});
            document.querySelector('#task-search').dispatchEvent(event);
          })()`);
          await run('new Promise(resolve=>setTimeout(resolve,120))');
          assert.equal(await run("document.querySelector('#task-search').value"), '价格', 'IME 组合输入期间 Escape 不应清空任务搜索');
          assert.equal(await run("document.querySelector('.rail')?.dataset.open"), 'true');
          await fill('#task-search', '');
          const drawer = await run(`(()=>{
            const box=document.querySelector('.rail').getBoundingClientRect();
            return {left:box.left,right:box.right,width:box.width,viewport:innerWidth};
          })()`);
          assert.ok(drawer.left >= 0 && drawer.right <= drawer.viewport + 1 && drawer.width > 0, JSON.stringify(drawer));
        } else {
          const layout = await run(`(()=>{
            const rail=document.querySelector('.rail').getBoundingClientRect();
            const board=document.querySelector('.task-space__board').getBoundingClientRect();
            const side=document.querySelector('#task-space-conversation').getBoundingClientRect();
            return {rail:rail.width,board:[board.left,board.right],side:[side.left,side.right]};
          })()`);
          if (width > 1080) assert.ok(Math.abs(layout.rail - 242) <= 1, JSON.stringify(layout));
          else assert.ok(layout.rail >= 200, JSON.stringify(layout));
          assert.ok(layout.board[1] <= layout.side[0] + 1, JSON.stringify(layout));
        }
      }, async () => {
        await closeTaskRail();
        if (width <= 830) {
          assert.equal(await run("document.querySelector('.rail')?.getAttribute('role')"), null);
          assert.equal(await run("document.querySelector('.rail')?.getAttribute('aria-modal')"), null);
          const background = await run(`(()=>{
            const read=selector=>{const element=document.querySelector(selector);return element?{inert:element.inert,hidden:element.getAttribute('aria-hidden')}:null;};
            return {topbar:read('.topbar'),shell:read('.shell')};
          })()`);
          for (const [name, state] of Object.entries(background)) {
            assert.equal(state?.inert, false, `${name} 关闭后仍 inert ${JSON.stringify(background)}`);
            assert.equal(state?.hidden, null, `${name} 关闭后仍 aria-hidden ${JSON.stringify(background)}`);
          }
        }
      });

      await scenario('task-context', async () => {
        await openContext();
        assert.equal(await run("document.querySelector('.task-space__body')?.dataset.contextOpen"), 'true');
        await pointerClickElement("[...document.querySelectorAll('.task-space__context-tabs [role=tab]')].find(element=>element.textContent.trim()==='对话')");
        await wait("document.querySelector('#task-space-conversation')?.dataset.pane==='conversation'");
        assert.equal(await run("document.querySelector('#task-space-conversation')?.dataset.pane"), 'conversation');
        if (width <= 830) {
          assert.equal(await run("document.querySelector('#task-space-conversation')?.getAttribute('role')"), 'dialog');
          assert.equal(await run("document.querySelector('#task-space-conversation')?.getAttribute('aria-modal')"), 'true');
          const background = await run(`(()=>{
            const read=selector=>{const element=document.querySelector(selector);return element?{inert:element.inert,hidden:element.getAttribute('aria-hidden')}:null;};
            return {topbar:read('#root > .topbar'),rail:read('#root > .rail'),header:read('.task-space__header'),board:read('.task-space__board')};
          })()`);
          for (const [name, state] of Object.entries(background)) {
            assert.equal(state?.inert, true, `${name} 未设置 inert ${JSON.stringify(background)}`);
            assert.equal(state?.hidden, 'true', `${name} 未对辅助技术隔离 ${JSON.stringify(background)}`);
          }
          await run(`(()=>{
            const event=new KeyboardEvent('keydown',{key:'Escape',code:'Escape',keyCode:27,which:27,bubbles:true,cancelable:true});
            Object.defineProperty(event,'isComposing',{value:true});
            document.activeElement.dispatchEvent(event);
          })()`);
          await run('new Promise(resolve=>setTimeout(resolve,120))');
          assert.equal(await run("document.querySelector('.task-space__body')?.dataset.contextOpen"), 'true', 'IME 组合输入期间 Escape 不应关闭任务对话');
          const conversationFocus = await run(`(()=>{
            try {
              const sidebar=document.querySelector('#task-space-conversation');
              if(!(sidebar instanceof HTMLElement))return {error:'窄屏任务对话不存在'};
              const controls=[...sidebar.querySelectorAll('button:not(:disabled), [href], input:not(:disabled), textarea:not(:disabled), [tabindex="0"]')]
                .filter(element=>element.getClientRects().length&&element.getAttribute('aria-hidden')!=='true');
              if(!controls.length)return {error:'窄屏任务对话没有可聚焦控件',rect:(()=>{const box=sidebar.getBoundingClientRect();return {left:box.left,top:box.top,right:box.right,bottom:box.bottom};})(),display:getComputedStyle(sidebar).display};
              window.__conversationFirst=controls[0];
              controls.at(-1).focus();
              return {count:controls.length,first:controls[0].id||String(controls[0].className)};
            } catch(error) {
              return {error:error instanceof Error?error.message:String(error)};
            }
          })()`);
          if (conversationFocus.error) throw new Error(JSON.stringify(conversationFocus));
          await press('Tab');
          assert.equal(await run("document.activeElement===window.__conversationFirst"), true, JSON.stringify(conversationFocus));
          await run('delete window.__conversationFirst');
        } else {
          assert.equal(await run("document.querySelector('#task-space-conversation')?.getAttribute('role')"), null);
          assert.equal(await run("document.querySelector('#task-space-conversation')?.getAttribute('aria-modal')"), null);
        }
      }, async () => {
        await closeContext();
        if (width <= 830) {
          await wait("document.activeElement?.classList.contains('task-space__jump-chat')");
          const restored = await run(`(()=>{
            const read=selector=>{const element=document.querySelector(selector);return element?{inert:element.inert,hidden:element.getAttribute('aria-hidden')}:null;};
            return {topbar:read('#root > .topbar'),rail:read('#root > .rail'),header:read('.task-space__header'),board:read('.task-space__board')};
          })()`);
          for (const [name, state] of Object.entries(restored)) {
            assert.equal(state?.inert, false, `${name} 关闭后仍 inert ${JSON.stringify(restored)}`);
            assert.equal(state?.hidden, null, `${name} 关闭后仍 aria-hidden ${JSON.stringify(restored)}`);
          }
          assert.equal(await run("document.querySelector('#task-space-conversation')?.getAttribute('role')"), null, '窄屏对话关闭后不应保留 dialog 语义');
          assert.equal(await run("document.querySelector('#task-space-conversation')?.getAttribute('aria-modal')"), null, '窄屏对话关闭后不应保留 aria-modal');
          await run(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'k',code:'KeyK',metaKey:true,bubbles:true,cancelable:true}))`);
          await wait("document.querySelector('.rail')?.dataset.open==='true' && document.activeElement?.id==='task-search'");
          await closeTaskRail();
        } else {
          await wait("document.activeElement?.classList.contains('task-space__context-toggle')");
        }
      });

      await scenario('task-tabs-draft-details', async () => {
        await openContext();
        assert.equal(await run("document.querySelectorAll('.task-space__context-tabs [role=tab]').length"), 3);
        await fill('#task-space-message', '核对后保留这个草稿');
        await closeContext();
        await selectTask(ids.complete, '整理三家产品功能');
        await openContext();
        await closeContext();
        await selectTask(ids.waiting, '核对公开价格页');
        await openContext();
        assert.equal(await run("document.querySelector('#task-space-message').value"), '核对后保留这个草稿');
        await pointerClickElement("[...document.querySelectorAll('.task-space__context-tabs [role=tab]')].find(element=>element.textContent.includes('成果'))");
        await wait("document.querySelector('.task-space__context-tabs [data-state=active]')?.textContent==='成果'");
        await pointerClick('.task-space__details');
        await wait("!!document.querySelector('#task-dialog')");
        assert.equal(await run("document.querySelector('#task-title').textContent"), '核对公开价格页');
        assert.equal(await run("document.querySelectorAll('#task-participant-list .participant-card').length"), 1);
        await pointerClickElement("document.querySelector('#task-tab-conversation')");
        await wait("document.querySelector('#task-dialog').dataset.pane==='conversation'");
        assert.match(await run("document.querySelector('#task-messages').textContent"), /公开页面/);
      }, async () => {
        await closeTaskDetails();
        await wait("document.activeElement?.classList.contains('task-space__details')");
        await closeContext();
      });

      await scenario('long-title-detail', async () => {
        if (width <= 830) {
          await openTaskDetails();
          assert.equal(await run("!!document.querySelector('#task-dialog .task-title-disclosure .text-button')"), false, '短标题不应显示完整标题披露');
          assert.equal(await run("document.querySelector('#task-dialog .task-title-disclosure')"), null, '未截断时不应保留空披露容器');
          await closeTaskDetails();
        }
        const longTitle = '整理三家公开产品功能、定价限制、地区可用性与文档证据，并逐项核对来源日期与适用范围，最后给出一页可复核结论和仍需人工确认的风险清单。'.repeat(2).slice(0, 160);
        await run(`(()=>{const task=fixture.state.tasks.find(task=>task.id===${JSON.stringify(ids.complete)});window.savedTaskTitle=task.title;task.title=${JSON.stringify(longTitle)};window.dispatchEvent(new Event('focus'));})()`);
        await selectTask(ids.complete, longTitle);
        await openTaskDetails();
        const titleToggle = "document.querySelector('#task-dialog .task-title-disclosure .text-button')";
        const layout = await run(`(()=>{
          const dialog=document.querySelector('#task-dialog').getBoundingClientRect();
          const header=document.querySelector('.task-dialog-header').getBoundingClientRect();
          const title=document.querySelector('#task-title');
          const titleRect=title.getBoundingClientRect();
          const titleStyle=getComputedStyle(title);
          const content=document.querySelector('.task-detail-columns').getBoundingClientRect();
          const actions=document.querySelector('.header-actions').getBoundingClientRect();
          const toggle=${titleToggle};
          return {dialog:{left:dialog.left,right:dialog.right,bottom:dialog.bottom},header:{top:header.top,bottom:header.bottom,height:header.height},
            title:{height:titleRect.height,lineHeight:parseFloat(titleStyle.lineHeight)},
            toggle:toggle?{display:getComputedStyle(toggle.closest('.task-title-disclosure')).display,expanded:toggle.getAttribute('aria-expanded'),label:toggle.textContent}:null,
            contentHeight:content.height,actions:{left:actions.left,right:actions.right,bottom:actions.bottom},width:innerWidth,height:innerHeight};
        })()`);
        assert.ok(layout.title.height > 0, JSON.stringify(layout));
        if (layout.width <= 830) {
          assert.ok(layout.title.height <= layout.title.lineHeight * 2 + 2, JSON.stringify(layout));
          assert.equal(layout.toggle?.display, 'block', JSON.stringify(layout));
          assert.equal(layout.toggle?.expanded, 'false', JSON.stringify(layout));
          assert.equal(layout.toggle?.label, '展开完整标题', JSON.stringify(layout));
          await capture('long-title-detail-collapsed');
          await run(`${titleToggle}.focus()`);
          await press('Enter');
          await wait(`${titleToggle}.getAttribute('aria-expanded')==='true'`);
          const expanded = await run(`(()=>{
            const dialog=document.querySelector('#task-dialog').getBoundingClientRect();
            const content=document.querySelector('.task-detail-columns').getBoundingClientRect();
            const full=document.querySelector('#task-title-full');
            const actions=document.querySelector('.header-actions').getBoundingClientRect();
            return {dialog:{left:dialog.left,right:dialog.right,bottom:dialog.bottom},contentHeight:content.height,
              full:{hidden:full.hidden,text:full.textContent},
              actions:{left:actions.left,right:actions.right,bottom:actions.bottom},height:innerHeight};
          })()`);
          assert.equal(expanded.full.hidden, false, JSON.stringify(expanded));
          assert.equal(expanded.full.text, longTitle, JSON.stringify(expanded));
          assert.ok(expanded.contentHeight >= 200, JSON.stringify(expanded));
          assert.ok(expanded.actions.left >= expanded.dialog.left && expanded.actions.right <= expanded.dialog.right + 1, JSON.stringify(expanded));
          assert.ok(expanded.dialog.bottom <= expanded.height + 1, JSON.stringify(expanded));
          await pointerClickElement(titleToggle);
          await wait(`${titleToggle}.getAttribute('aria-expanded')==='false'`);
          await pointerClickElement(titleToggle);
          await wait(`${titleToggle}.getAttribute('aria-expanded')==='true'`);
        } else {
          assert.equal(layout.toggle, null, JSON.stringify(layout));
        }
        assert.ok(layout.contentHeight >= 200, JSON.stringify(layout));
        assert.ok(layout.actions.left >= layout.dialog.left && layout.actions.right <= layout.dialog.right + 1, JSON.stringify(layout));
        assert.ok(layout.dialog.bottom <= layout.height + 1, JSON.stringify(layout));
      }, async () => {
        await closeTaskDetails();
        await run(`(()=>{const task=fixture.state.tasks.find(task=>task.id===${JSON.stringify(ids.complete)});task.title=window.savedTaskTitle;delete window.savedTaskTitle;window.dispatchEvent(new Event('focus'));})()`);
        await wait(`document.querySelector('#task-space-title')?.textContent==='整理三家产品功能'`);
      });

      await scenario('new-task-authorization', async () => {
        const before = await run("fixture.calls.filter(call=>call.method==='create').length");
        await openNewTask();
        assert.deepEqual(await iconSize('#new-task-dialog .icon-button svg'), [14, 14]);
        assert.deepEqual(await iconSize('#send svg'), [14, 14]);
        await fill('#message', '取消授权的任务草稿');
        await pointerClick('#model-trigger');
        await wait("!!document.querySelector('#model-list [data-model=\"two\"]')");
        assert.deepEqual(await iconSize('.model-search > svg'), [14, 14]);
        assert.deepEqual(await iconSize('.model-check svg'), [14, 14]);
        assert.deepEqual(await iconSize('#manage-providers svg'), [12, 12]);
        await capture('new-task-model-open');
        await run(`(()=>{
          const event=new KeyboardEvent('keydown',{key:'Escape',code:'Escape',keyCode:27,which:27,bubbles:true,cancelable:true});
          Object.defineProperty(event,'isComposing',{value:true});
          document.activeElement.dispatchEvent(event);
        })()`);
        await run('new Promise(resolve=>setTimeout(resolve,120))');
        assert.ok(await run("!!document.querySelector('#model-list [data-model=\"two\"]')"), 'IME 组合输入期间 Escape 不应关闭模型菜单');
        await press('Escape');
        await wait("!document.querySelector('#model-popover')");
        await wait("document.activeElement?.id==='model-trigger'");
        await pointerClick('#model-trigger');
        await wait("!!document.querySelector('#model-list [data-model=\"two\"]')");
        await pointerClick('#model-list [data-model="two"]');
        await wait("document.querySelector('#model-trigger-label').textContent==='候选模型'");
        await wait("!document.querySelector('#model-popover') && document.activeElement?.id==='model-trigger'");
        await pointerClick('#thinking-trigger');
        await wait("!!document.querySelector('#thinking-list [data-thinking-level=\"high\"]')");
        assert.deepEqual(await iconSize('#thinking-list .selected svg'), [14, 14]);
        await pointerClick('#thinking-list [data-thinking-level="high"]');
        await wait("document.querySelector('#thinking-trigger-value').textContent==='高'");
        const outlineBorder = await run(`(()=>{
          const element=[...document.querySelectorAll('#new-task-dialog [data-close="new-task-dialog"]')]
            .find(item=>item.textContent.trim()==='取消');
          const style=getComputedStyle(element);
          return {width:style.borderTopWidth,style:style.borderTopStyle};
        })()`);
        assert.deepEqual(outlineBorder, { width: '1px', style: 'solid' });
        await run("document.querySelector('#message').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',metaKey:true,isComposing:true,bubbles:true,cancelable:true}))");
        assert.equal(await run("fixture.calls.filter(call=>call.method==='create').length"), before);
        await click('#send');
        await wait("!!document.querySelector('#local-execution-dialog')");
        await click('#decline-local-execution');
        await wait("!document.querySelector('#local-execution-dialog')");
        assert.equal(await run("fixture.calls.filter(call=>call.method==='create').length"), before);
        assert.equal(await run("document.querySelector('#message').value"), '取消授权的任务草稿');
      }, async () => {
        await click('#new-task-dialog [data-close="new-task-dialog"]');
        await wait("!document.querySelector('#new-task-dialog')");
      });

      await scenario('create-result-unknown', async () => {
        const before = await run("fixture.calls.filter(call=>call.method==='create').length");
        await run("fixture.createMode='unknown';fixture.holdCreate=true");
        await openNewTask();
        await fill('#message', '创建结果未知');
        await pointerClick('#send');
        await wait("!!document.querySelector('#local-execution-dialog')");
        await pointerClick('#accept-local-execution');
        await wait("!document.querySelector('#local-execution-dialog')");
        await wait(`fixture.calls.filter(call=>call.method==='create').length===${before + 1}`);
        assert.equal(await run("document.querySelector('#new-task-dialog').getAttribute('aria-busy')"), 'true');
        assert.equal(await run("document.querySelector('#model-trigger').disabled"), true);
        assert.equal(await run("document.querySelector('#thinking-trigger').disabled"), true);
        assert.equal(await run("document.querySelector('#new-task-dialog [data-close=\"new-task-dialog\"]').disabled"), true);
        assert.equal(await run("document.querySelector('#new-task-dialog .new-task-footer [data-close=\"new-task-dialog\"]').disabled"), true);
        await press('Escape');
        assert.equal(await run("!!document.querySelector('#new-task-dialog')"), true);
        await run('new Promise(resolve=>setTimeout(resolve,250))');
        assert.equal(await run("!!document.querySelector('#new-task-dialog')"), true, '创建中按 Escape 后弹窗保持打开');
        await run('fixture.releaseCreate()');
        await wait("document.querySelector('#new-task-error')?.textContent.includes('无法确认任务是否创建')");
        assert.equal(await run("fixture.calls.filter(call=>call.method==='send').length"), 0);
        assert.equal(await run("document.querySelector('#send').disabled"), true);
        assert.equal(await run("document.querySelector('#message').value"), '创建结果未知');
        assert.match(await run("document.querySelector('#new-task-uncertain').textContent"), /创建结果未知/);
        await assertPointerTarget("document.querySelector('#dismiss-create-uncertain')", '确认没有该任务');
        await capture('create-result-unknown');
        await fill('#message', '编辑后仍锁定');
        assert.equal(await run("document.querySelector('#send').disabled"), true);
        await pointerClick('#new-task-dialog [data-close="new-task-dialog"]');
        await wait("!document.querySelector('#new-task-dialog')");
        await openNewTask();
        assert.equal(await run("document.querySelector('#new-task-uncertain').hidden"), false);
        assert.equal(await run("document.querySelector('#send').disabled"), true);
        await pointerClick('#new-task-uncertain button');
        await wait("document.querySelector('#new-task-uncertain').hidden");
        assert.equal(await run("document.querySelector('#send').disabled"), false);
      }, async () => {
        await pointerClick('#new-task-dialog [data-close="new-task-dialog"]');
        await wait("!document.querySelector('#new-task-dialog')");
        await run("fixture.createMode='ok';fixture.holdCreate=false;delete fixture.releaseCreate;fixture.state.tasks=fixture.state.tasks.filter(task=>task.title!=='创建结果未知');window.dispatchEvent(new Event('focus'))");
        await wait("document.querySelectorAll('.rail-task-list [data-space-id]').length===2");
      }, { capture: false });

      await scenario('create-conflict', async () => {
        await run("fixture.createMode='conflict'");
        await openNewTask();
        await fill('#message', '启动刷新期间创建');
        await pointerClick('#send');
        await wait("document.querySelector('#new-task-error')?.textContent.includes('进行中')");
        assert.equal(await run("document.querySelector('#new-task-uncertain').hidden"), true);
        assert.equal(await run("document.querySelector('#send').disabled"), false);
        assert.equal(await run("localStorage.getItem('codelead-create-uncertain-v1')"), null);
        assert.equal(await run("fixture.state.tasks.some(task=>task.title==='启动刷新期间创建')"), false);
      }, async () => {
        await pointerClick('#new-task-dialog [data-close="new-task-dialog"]');
        await wait("!document.querySelector('#new-task-dialog')");
        await run("fixture.createMode='ok';window.dispatchEvent(new Event('focus'))");
        await wait("document.querySelectorAll('.rail-task-list [data-space-id]').length===2");
      });

      await scenario('create-success', async () => {
        await openNewTask();
        await fill('#message', '梳理公开定价页');
        await pointerClick('#model-trigger');
        await wait("!!document.querySelector('#model-list [data-model=\"two\"]')");
        await pointerClick('#model-list [data-model="two"]');
        await wait("document.querySelector('#model-trigger-label').textContent==='候选模型'");
        await pointerClick('#thinking-trigger');
        await wait("!!document.querySelector('#thinking-list [data-thinking-level=\"high\"]')");
        await pointerClick('#thinking-list [data-thinking-level="high"]');
        await wait("document.querySelector('#thinking-trigger-value').textContent==='高'");
        await click('#send');
        await wait("fixture.calls.some(call=>call.method==='create' && call.input.title==='梳理公开定价页')");
        await wait("fixture.calls.some(call=>call.method==='send')");
        await wait("document.querySelector('#task-space-title')?.textContent==='梳理公开定价页'");
        assert.equal(await run("document.querySelectorAll('.task-space__agent-card').length"), 1);
        const create = await run("fixture.calls.find(call=>call.method==='create' && call.input.title==='梳理公开定价页').input");
        assert.equal('projectId' in create, false);
        assert.deepEqual(create.model, { provider: 'fixture', model: 'two', thinkingLevel: 'high' });
      });

      await selectTask(ids.waiting, '核对公开价格页');
      await openContext();
      await pointerClickElement(`[...document.querySelectorAll('.task-space__context-tabs [role=tab]')].find(element=>element.textContent.includes('待办'))`);
      await wait("!!document.querySelector('.task-space__inline-pending textarea[aria-label=\"你的回答\"]')");
      await fill('.task-space__inline-pending textarea[aria-label="你的回答"]', '只看公开来源');
      await scenario('pending-request', async () => {
        assert.match(await run("document.querySelector('#task-space-conversation').textContent"), /只核对公开来源/);
        assert.equal(await run("document.querySelector('.task-space__inline-pending [data-answer-submit]').disabled"), false);
        assert.equal(await run("fixture.calls.filter(call=>call.method==='answer').length"), 0);
        assert.ok(await run("document.querySelector('.task-space__context-content').getBoundingClientRect().height > 0"));
        const pendingHeading = await run(`(()=>{
          const source=document.querySelector('.task-space__inline-pending .pending-source').getBoundingClientRect();
          const kind=document.querySelector('.task-space__inline-pending .pending-kind');
          const kindStyle=getComputedStyle(kind), kindRect=kind.getBoundingClientRect();
          const form=document.querySelector('.task-space__inline-pending .pending-form').getBoundingClientRect();
          return {sourceRight:source.right,kindLeft:kindRect.left,kindRight:kindRect.right,formRight:form.right,
            sourceWhiteSpace:getComputedStyle(document.querySelector('.task-space__inline-pending .pending-source')).whiteSpace,
            kindHeight:kindRect.height,
            lineHeight:parseFloat(kindStyle.lineHeight),whiteSpace:kindStyle.whiteSpace};
        })()`);
        assert.equal(pendingHeading.whiteSpace, 'nowrap', JSON.stringify(pendingHeading));
        assert.equal(pendingHeading.sourceWhiteSpace, 'nowrap', JSON.stringify(pendingHeading));
        assert.ok(pendingHeading.sourceRight <= pendingHeading.kindLeft + 1, JSON.stringify(pendingHeading));
        assert.ok(pendingHeading.kindRight <= pendingHeading.formRight + 1, JSON.stringify(pendingHeading));
        assert.ok(pendingHeading.kindHeight <= pendingHeading.lineHeight * 1.6, JSON.stringify(pendingHeading));
        assert.equal(await run("getComputedStyle(document.querySelector('.task-space__compose')).display"), 'none');
        assert.equal(await run("document.querySelector('#task-space-message').getClientRects().length"), 0);
        await assertPointerTarget("document.querySelector('.task-space__inline-pending [data-answer-submit]')", '提交回答');
        await assertPointerTarget("[...document.querySelectorAll('.task-space__inline-pending button')].find(element=>element.textContent.trim()==='稍后处理')", '稍后处理');
        await capture('pending-request');
        await pointerClickElement("document.querySelector('.task-space__inline-pending [data-answer-submit]')");
      }, closeContext, { capture: false });

      await selectTask(ids.complete, '整理三家产品功能');
      await openTaskDetails();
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
      }, async () => {
        await pointerClickElement("document.querySelector('#task-tab-conversation')");
        await wait("document.querySelector('#task-dialog').dataset.pane==='conversation'");
        assert.ok(await run("document.querySelectorAll('#task-messages .task-message').length>=2"));
        assert.equal(await run("document.querySelector('#task-export').disabled"), false);
      });
      await closeTaskDetails();

      await run('fixture.restoreWaiting()');
      await wait(`document.querySelector('.rail-task-list [data-space-id="${ids.waiting}"] small')?.textContent.includes('等待你')`);
      await selectTask(ids.waiting, '核对公开价格页');
      await openTaskDetails();
      await wait("!!document.querySelector('#task-dialog[data-has-pending=true] #task-pending form')");
      await scenario('narrow-pending-detail', async () => {
        const layout = await run(`(()=>{
          const box=element=>{const rect=element.getBoundingClientRect();return {left:rect.left,top:rect.top,right:rect.right,bottom:rect.bottom,width:rect.width,height:rect.height};};
          return {dialog:box(document.querySelector('#task-dialog')),
            evidence:box(document.querySelector('#task-dialog .task-evidence')),
            rail:box(document.querySelector('#task-dialog .task-action-rail')),
            form:box(document.querySelector('#task-pending form')),
            hasPending:document.querySelector('#task-dialog').dataset.hasPending,
            scrollWidth:document.documentElement.scrollWidth,viewport:innerWidth};
        })()`);
        assert.equal(layout.hasPending, 'true');
        assert.ok(layout.form.width > 200, JSON.stringify(layout));
        assert.ok(layout.scrollWidth <= layout.viewport + 1, JSON.stringify(layout));
        assert.equal(await run("document.querySelector('#task-pending textarea')?.getAttribute('placeholder')"), '填写你的回答，也可以说明尚未确定');
        if (width <= 700) {
          assert.ok(layout.evidence.width > 240, `窄屏阅读区被压缩 ${JSON.stringify(layout)}`);
          assert.ok(layout.rail.top >= layout.evidence.bottom - 1, `窄屏操作栏未落到阅读区下方 ${JSON.stringify(layout)}`);
          assert.ok(layout.rail.width > 200, JSON.stringify(layout));
        } else {
          assert.ok(layout.rail.left >= layout.evidence.right - 1, JSON.stringify(layout));
        }
        await run("document.querySelector('#task-pending form').scrollIntoView({block:'center'})");
        await assertPointerTarget("document.querySelector('#task-pending form')", '待办表单');
        await capture('narrow-pending-detail');
      }, async () => {
        await closeTaskDetails();
      }, { capture: false });

      await run("fixture.showFailure('network','completed')");
      await wait(`document.querySelector('.rail-task-list [data-space-id="${ids.waiting}"]')?.textContent.includes('核对模型失败恢复')`);
      await selectTask(ids.waiting, '核对模型失败恢复');
      await scenario('model-failure-recovery', async () => {
        await openContext();
        await wait("!!document.querySelector('#task-space-conversation .task-failure')?.textContent.includes('动作结果待核对')");
        assert.deepEqual(await run("[...document.querySelectorAll('#task-space-conversation .task-failure button')].map(button=>button.textContent.trim())"),
          ['查看工作记录', '我已核对页面与截图']);
        await capture('model-failure-inline-outcome');
        await pointerClickElement("document.querySelector('#task-space-conversation .task-failure button')");
        await wait(`(()=>{const element=document.querySelector('#task-events-label');if(!element)return false;
          const box=element.getBoundingClientRect();return document.querySelector('#task-dialog')?.dataset.pane==='evidence'
            && document.querySelector('#task-detail-tabs [data-task-pane="evidence"]')?.getAttribute('aria-selected')==='true'
            && box.top>=0 && box.bottom<=innerHeight;})()`);
        assert.match(await run("document.querySelector('#task-events')?.textContent"), /浏览器动作完成/);
        await capture('model-failure-inline-record');
        await closeTaskDetails();
        await wait("document.activeElement?.textContent?.trim()==='查看工作记录' && !!document.activeElement.closest('#task-space-conversation .task-failure')");
        await closeContext();
        await run("fixture.showFailure()");
        await wait(`document.querySelector('.rail-task-list [data-space-id="${ids.waiting}"]')?.textContent.includes('核对模型失败恢复')`);
        await openTaskDetails();
        await wait("!!document.querySelector('#task-dialog .task-failure.authentication')");
        const failure = await run(`(()=>{
          const pane=document.querySelector('#task-dialog .task-failure');
          const box=pane.getBoundingClientRect();
          return {text:pane.textContent,detail:pane.querySelector('code')?.textContent,
            buttons:[...pane.querySelectorAll('button')].map(button=>button.textContent.trim()),
            left:box.left,right:box.right,viewport:innerWidth};
        })()`);
        assert.match(failure.text, /模型认证失败或已失效/);
        assert.equal(failure.detail, 'HTTP 401 Unauthorized: invalid_grant');
        assert.deepEqual(failure.buttons, ['重新认证', '载入上次要求']);
        assert.ok(failure.left >= 0 && failure.right <= failure.viewport + 1, JSON.stringify(failure));
        await capture('model-failure-auth');
        await click('#task-dialog .task-failure__detail summary');
        await wait("document.querySelector('#task-dialog .task-failure__detail')?.open===true");
        assert.equal(await run("document.querySelector('#task-dialog .task-failure__detail code')?.textContent"), 'HTTP 401 Unauthorized: invalid_grant');
        await capture('model-failure-detail');
        await pointerClickElement("[...document.querySelectorAll('#task-dialog .task-failure button')].find(button=>button.textContent.trim()==='重新认证')");
        await wait("!!document.querySelector('#settings-dialog') && document.querySelector('[data-settings-page=providers]')?.getAttribute('aria-current')==='page'");
        await wait("document.querySelector('#provider-refresh')?.disabled===false");
        assert.equal(await run("fixture.calls.filter(call=>call.method==='exit').length"), 1, '重新认证前应退出空闲驻留进程');
        await click('#close-settings');
        await wait("!document.querySelector('#settings-dialog')");
        const sendsBefore = await run("fixture.calls.filter(call=>call.method==='send').length");
        await pointerClickElement("[...document.querySelectorAll('#task-dialog .task-failure button')].find(button=>button.textContent.trim()==='载入上次要求')");
        await wait("document.querySelector('#task-dialog')?.dataset.pane==='conversation'");
        assert.equal(await run("document.querySelector('#task-message').value"), '再次核对公开价格');
        assert.equal(await run("fixture.calls.filter(call=>call.method==='send').length"), sendsBefore, '载入上次要求不得自动发送');
        await pointerClickElement("document.querySelector('#task-tab-overview')");
        await wait("document.querySelector('#task-dialog')?.dataset.pane==='overview'");
        await run("fixture.showFailure('network')");
        await wait("!!document.querySelector('#task-dialog .task-failure.network')");
        const networkSendsBefore = await run("fixture.calls.filter(call=>call.method==='send').length");
        await capture('model-failure-network');
        await pointerClickElement("document.querySelector('#task-dialog .task-failure.network button')");
        await wait("document.querySelector('#task-dialog')?.dataset.pane==='conversation'");
        assert.equal(await run("document.querySelector('#task-message').value"), '再次核对公开价格');
        assert.equal(await run("fixture.calls.filter(call=>call.method==='send').length"), networkSendsBefore, '载入上次要求不得自动发送');
        await pointerClickElement("document.querySelector('#task-tab-overview')");
        await wait("document.querySelector('#task-dialog')?.dataset.pane==='overview'");
        await run("fixture.showFailure('network','completed')");
        await wait("document.querySelector('#task-dialog .task-failure')?.textContent.includes('动作结果待核对')");
        const uncertain = await run(`(()=>{
          const pane=document.querySelector('#task-dialog .task-failure');
          return {buttons:[...pane.querySelectorAll('button')].map(button=>button.textContent.trim()),
            sendDisabled:document.querySelector('#task-send')?.disabled,
            hint:document.querySelector('#task-failure-status')?.textContent};
        })()`);
        assert.deepEqual(uncertain.buttons, ['查看工作记录', '我已核对页面与截图']);
        assert.equal(uncertain.sendDisabled, true);
        await capture('model-failure-browser-outcome');
        await pointerClickElement("[...document.querySelectorAll('#task-dialog .task-failure button')].find(button=>button.textContent.trim()==='查看工作记录')");
        await wait(`(()=>{const element=document.querySelector('#task-events-label');if(!element)return false;
          const box=element.getBoundingClientRect();return document.querySelector('#task-dialog')?.dataset.pane==='evidence'
            && box.top>=0 && box.bottom<=innerHeight;})()`);
        const record = await run(`(()=>{const element=document.querySelector('#task-events-label');
          const box=element.getBoundingClientRect();return {top:box.top,bottom:box.bottom,viewport:innerHeight,
            text:document.querySelector('#task-events')?.textContent};})()`);
        assert.match(record.text, /浏览器动作开始/);
        assert.match(record.text, /浏览器动作完成/);
        assert.ok(record.top >= 0 && record.bottom <= record.viewport + 1, JSON.stringify(record));
        await capture('model-failure-browser-record');
        await pointerClickElement("document.querySelector('#task-screenshots [data-shot-path=\"failure.png\"]')");
        await wait("!!document.querySelector('#task-screenshots img[alt=\"此任务实际浏览器静态截图\"]')");
        await run("document.querySelector('#task-screenshots img')?.scrollIntoView({block:'center'})");
        await wait(`(()=>{const image=document.querySelector('#task-screenshots img');if(!image)return false;
          const box=image.getBoundingClientRect();return box.top>=0 && box.bottom<=innerHeight;})()`);
        await capture('model-failure-browser-screenshot');
        await pointerClickElement("document.querySelector('#task-tab-overview')");
        await wait("document.querySelector('#task-dialog')?.dataset.pane==='overview'");
        await pointerClickElement("[...document.querySelectorAll('#task-dialog .task-failure button')].find(button=>button.textContent.trim()==='我已核对页面与截图')");
        await wait("fixture.calls.filter(call=>call.method==='review-browser-outcome').length===1 && [...document.querySelectorAll('#task-dialog .task-failure button')].some(button=>button.textContent.trim()==='载入上次要求')");
        const reviewedSendsBefore = await run("fixture.calls.filter(call=>call.method==='send').length");
        await pointerClickElement("[...document.querySelectorAll('#task-dialog .task-failure button')].find(button=>button.textContent.trim()==='载入上次要求')");
        await wait("document.querySelector('#task-dialog')?.dataset.pane==='conversation'");
        assert.equal(await run("document.querySelector('#task-message').value"), '再次核对公开价格');
        assert.equal(await run("fixture.calls.filter(call=>call.method==='send').length"), reviewedSendsBefore, '核对后载入也不得自动发送');
      }, async () => {
        await closeTaskDetails();
        await run('fixture.restoreWaiting()');
        await wait(`document.querySelector('.rail-task-list [data-space-id="${ids.waiting}"]')?.textContent.includes('核对公开价格页')`);
      });

      await selectTask(ids.waiting, '核对公开价格页');
      await run('fixture.failDetail=true');
      await selectTask(ids.complete, '整理三家产品功能');
      await openContext();
      await pointerClickElement("[...document.querySelectorAll('.task-space__context-tabs [role=tab]')].find(element=>element.textContent.includes('对话'))");
      await wait("document.querySelector('.task-space__conversation-error')?.textContent.includes('无法读取')");
      await fill('#task-space-message', '读取恢复后的草稿');
      assert.equal(await run("document.querySelector('.task-space__compose button[type=submit]').disabled"), true);
      await scenario('inline-read-retry', async () => {
        assert.match(await run("document.querySelector('.task-space__conversation-error').textContent"), /无法读取|暂时无法读取/);
        assert.match(await run("document.querySelector('.task-space__conversation-error').textContent"), /显示上次成功读取（/);
        assert.match(await run("document.querySelector('#task-space-messages').textContent"), /已查看公开页面/);
        await capture('inline-read-retry');
        await assertPointerTarget("document.querySelector('.task-space__conversation-error button')", '重试读取');
        await run('fixture.failDetail=false');
        await pointerClickElement("document.querySelector('.task-space__conversation-error button')");
        await wait("document.querySelector('.task-space__compose button[type=submit]')?.disabled===false");
        assert.equal(await run("document.querySelector('#task-space-message').value"), '读取恢复后的草稿');
        assert.equal(await run("!!document.querySelector('.task-space__conversation-error')"), false);
      }, closeContext, { capture: false });

      await run('fixture.failDetail=true');
      await openTaskDetails();
      await wait("document.querySelector('#task-read-error')?.hidden===false");
      await fill('#task-message', '详情读取恢复后的草稿');
      assert.equal(await run("document.querySelector('#task-send').disabled"), true);
      await scenario('detail-read-retry', async () => {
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
        await assertPointerTarget("document.querySelector('#task-read-retry')", '详情重试读取');
        await capture('detail-read-retry');
        await run('fixture.failDetail=false');
        await pointerClick('#task-read-retry');
        await wait("document.querySelector('#task-send')?.disabled===false");
        assert.equal(await run("document.querySelector('#task-read-error').hidden"), true);
        for (const id of ['task-rename','task-archive','task-delete']) {
          assert.equal(await run(`document.getElementById(${JSON.stringify(id)}).disabled`), false, id);
        }
        assert.equal(await run("!!document.querySelector('#task-exit')"), false);
        assert.match(await run("document.querySelector('#task-exit-unavailable').textContent"), /已退出/);
      }, undefined, { capture: false });
      await closeTaskDetails();

      await selectTask(ids.complete, '整理三家产品功能');
      await run("fixture.messageBurst=36");
      await openContext();
      await pointerClickElement("[...document.querySelectorAll('.task-space__context-tabs [role=tab]')].find(element=>element.textContent.includes('对话'))");
      await wait("document.querySelectorAll('#task-space-messages .task-message').length===36");
      await scenario('long-conversation-scroll', async () => {
        const measure = () => run(`(()=>{
          const element=document.querySelector('.task-space__conversation-history');
          return {count:document.querySelectorAll('#task-space-messages .task-message').length,
            scrollTop:element.scrollTop,scrollHeight:element.scrollHeight,clientHeight:element.clientHeight,
            distance:element.scrollHeight-element.scrollTop-element.clientHeight};
        })()`);
        const opened = await measure();
        assert.ok(opened.scrollHeight > opened.clientHeight, JSON.stringify(opened));
        assert.ok(opened.distance <= 8, `首次打开未定位到最新消息 ${JSON.stringify(opened)}`);
        await capture('long-conversation-scroll');

        await run('fixture.messageBurst=37');
        await run('new Promise(resolve=>setTimeout(resolve,1800))');
        await wait("document.querySelectorAll('#task-space-messages .task-message').length===37");
        const appended = await measure();
        assert.ok(appended.distance <= 8, `底部追加后未跟随 ${JSON.stringify(appended)}`);

        await run(`(()=>{const element=document.querySelector('.task-space__conversation-history');
          element.scrollTop=0;element.dispatchEvent(new Event('scroll'));})()`);
        await run('fixture.messageBurst=38');
        await run('new Promise(resolve=>setTimeout(resolve,1800))');
        await wait("document.querySelectorAll('#task-space-messages .task-message').length===38");
        const scrolled = await measure();
        assert.ok(scrolled.scrollTop <= 2, `用户上滚后仍被强行拉回底部 ${JSON.stringify(scrolled)}`);
      }, async () => {
        await run("fixture.messageBurst=0;window.dispatchEvent(new Event('focus'))");
        await run('new Promise(resolve=>setTimeout(resolve,1800))');
        await wait("document.querySelectorAll('#task-space-messages .task-message').length<=2");
        await closeContext();
      }, { capture: false });

      await openTaskDetails();
      await wait("document.querySelector('#task-delete')?.disabled===false");
      await pointerClick('#task-delete');
      await wait("!!document.querySelector('#confirm-action-dialog')");
      await scenario('overlay-escape-stack', async () => {
        assert.equal(await run("document.querySelector('#confirm-action-dialog').getAttribute('aria-modal')"), 'true');
        await wait("document.activeElement?.id==='confirm-action-cancel'");
        await capture('overlay-escape-stack');
        await press('Escape');
        await wait("!document.querySelector('#confirm-action-dialog')");
        assert.ok(await run("!!document.querySelector('#task-dialog')"), '第一次 Escape 只应关闭确认框');
        await wait("document.activeElement?.id==='task-delete'");
        await press('Escape');
        await wait("!document.querySelector('#task-dialog')");
        assert.equal(await run("fixture.calls.filter(call=>call.method==='delete').length"), 0);
      }, undefined, { capture: false });

      await run(`(()=>{
        const task=fixture.state.tasks.find(task=>task.id===${JSON.stringify(ids.complete)});
        task.paused=true;task.status='paused';task.participants[0].status='idle';
        fixture.failIntervention=true;fixture.failSubmission=true;
        window.dispatchEvent(new Event('focus'));
      })()`);
      await openTaskDetails();
      await wait("document.querySelector('#task-pause')?.textContent==='调整并继续'");
      await click('#task-pause');
      await wait("!!document.querySelector('#intervention-dialog')");
      await fill('#intervention-text', '继续核对并保留原请求标识');
      await click('#intervention-submit');
      await wait("document.querySelector('#intervention-error')?.textContent.includes('结果未确认') && document.querySelector('#intervention-check')?.disabled===false");
      await run(`(()=>{
        const task=fixture.state.tasks.find(task=>task.id===${JSON.stringify(ids.complete)});
        task.paused=false;task.status='succeeded';task.participants[0].status='idle';
        fixture.failIntervention=false;fixture.failSubmission=false;
        window.dispatchEvent(new Event('focus'));
      })()`);
      await click('#intervention-dialog [aria-label="关闭介入窗口"]');
      await wait("!document.querySelector('#intervention-dialog')");
      await closeTaskDetails();
      await openTaskDetails();
      await wait("document.querySelector('#task-state')?.textContent==='已完成'");
      const pausesBeforeCheck = await run("fixture.calls.filter(call=>call.method==='pause').length");
      const interventionsBeforeCheck = await run("fixture.calls.filter(call=>call.method==='intervene').length");
      await scenario('finished-intervention-reconciliation', async () => {
        await run("[...document.querySelectorAll('#task-dialog button')].find(element=>!element.hidden && element.textContent.includes('核对调整结果')).scrollIntoView({block:'nearest'})");
        assert.equal(await run('document.documentElement.scrollWidth<=innerWidth+1'), true, '核对入口出现时不得横向溢出');
        await capture('finished-intervention-entry');
        await pointerClickElement("[...document.querySelectorAll('#task-dialog button')].find(element=>!element.hidden && element.textContent.includes('核对调整结果'))");
        await wait("!!document.querySelector('#intervention-dialog')");
        await click('#intervention-check');
        await wait("!document.querySelector('#intervention-dialog')");
        assert.equal(await run("fixture.calls.filter(call=>call.method==='pause').length"), pausesBeforeCheck);
        assert.equal(await run("fixture.calls.filter(call=>call.method==='intervene').length"), interventionsBeforeCheck);
        assert.equal(await run("[...document.querySelectorAll('#task-dialog button')].some(element=>!element.hidden && element.textContent.includes('核对调整结果'))"), false);
      });
      await closeTaskDetails();

      await selectTask(ids.waiting, '核对公开价格页');
      await openTaskDetails();
      await click('#task-archive');
      await wait("!!document.querySelector('#confirm-action-dialog')");
      assert.equal(await run("fixture.calls.filter(call=>call.method==='archive').length"), 0);
      await click('#confirm-action-confirm');
      await wait(`fixture.state.tasks.find(task=>task.id===${JSON.stringify(ids.waiting)})?.archivedAt`);
      assert.equal(await run("fixture.calls.filter(call=>call.method==='archive').length"), 1);
      assert.equal(await run("fixture.calls.some(call=>call.method==='pause')"), false);
      await closeTaskDetails();
      await openTaskRail();
      await chooseRadix('[aria-label="筛选任务状态"]', '已归档');
      await wait("document.querySelectorAll('.rail-task-list [data-space-id]').length===2");
      await pointerClick(`.rail-task-list [data-space-id="${ids.waiting}"]`);
      await wait("document.querySelector('#task-space-title')?.textContent==='核对公开价格页'");
      await openTaskDetails();
      await click('#task-archive');
      await wait(`fixture.state.tasks.find(task=>task.id===${JSON.stringify(ids.waiting)})?.archivedAt===null`);
      await closeTaskDetails();
      await openTaskDetails();
      await click('#task-delete');
      await wait("!!document.querySelector('#confirm-action-dialog')");
      assert.equal(await run("document.querySelector('#confirm-action-title').textContent"), '删除此任务？');
      await click('#confirm-action-confirm');
      await wait(`!fixture.state.tasks.some(task=>task.id===${JSON.stringify(ids.waiting)})`);
      await wait("!document.querySelector('#task-dialog')");
      await scenario('stop-archive-unarchive-delete', async () => {
        assert.equal(await run("fixture.calls.filter(call=>call.method==='archive').length"), 2);
        assert.equal(await run("fixture.calls.filter(call=>call.method==='delete').length"), 1);
        assert.notEqual(await run("document.querySelector('.rail-task-list [aria-current=\"page\"]')?.dataset.taskId"), ids.waiting);
      });
      await openTaskRail();
      await chooseRadix('[aria-label="筛选任务状态"]', '全部状态');
      await closeTaskRail();

      await scenario('empty', async () => {
        await run("window.savedTasks=fixture.state.tasks;window.callsBeforeEmpty=fixture.calls.filter(call=>['create','send','pause','intervene'].includes(call.method)).length;fixture.state.tasks=[];window.dispatchEvent(new Event('focus'))");
        await wait("document.querySelector('#page-task-space h1')?.textContent==='从一个任务开始'");
        assert.equal(await run("document.querySelectorAll('.rail-task-list [data-space-id]').length"), 0);
        assert.ok(await run("!!document.querySelector('.task-space__empty-card button')"));
        const emptyButton = await run(`(()=>{
          const element=document.querySelector('.task-space__empty-card button');
          const style=getComputedStyle(element);
          return {border:style.borderTopWidth,borderStyle:style.borderTopStyle,borderRadius:style.borderRadius};
        })()`);
        assert.deepEqual(emptyButton, { border: '0px', borderStyle: 'solid', borderRadius: '9px' });
        await press('Tab');
        await run("document.querySelector('.task-space__empty-card button').focus()");
        const focus = await run(`(()=>{
          const element=document.querySelector('.task-space__empty-card button');
          const style=getComputedStyle(element);
          return {visible:element.matches(':focus-visible'),width:style.outlineWidth,style:style.outlineStyle};
        })()`);
        assert.equal(focus.visible, true, JSON.stringify(focus));
        assert.ok(parseFloat(focus.width) >= 2 && focus.style !== 'none', JSON.stringify(focus));
        assert.equal(
          await run("fixture.calls.filter(call=>['create','send','pause','intervene'].includes(call.method)).length"),
          await run('window.callsBeforeEmpty'),
        );
        if (width <= 830) {
          await openTaskRail();
          await wait("!!document.querySelector('.rail-empty button')");
          await pointerClick('.rail-empty button');
          await wait("document.querySelector('.rail')?.dataset.open!=='true' && !!document.querySelector('#new-task-dialog') && getComputedStyle(document.querySelector('#new-task-dialog')).pointerEvents!=='none'");
          assert.equal(await run("document.querySelectorAll('[role=dialog]').length"), 1);
          await pointerClick('#new-task-dialog [data-close="new-task-dialog"]');
          await wait("!document.querySelector('#new-task-dialog') && document.activeElement?.id==='toggle-task-nav'");
          assert.equal(await run("document.querySelector('.rail')?.dataset.open"), 'false');
        }
      }, async () => {
        await run("fixture.state.tasks=window.savedTasks;delete window.savedTasks;window.dispatchEvent(new Event('focus'))");
        await wait("document.querySelectorAll('.rail-task-list [data-space-id]').length>=2 && !!document.querySelector('.task-space__agent-card')");
      });

      await scenario('refresh-error', async () => {
        await run("fixture.failRead=true;window.dispatchEvent(new Event('focus'))");
        await wait("!document.querySelector('#app-error').hidden");
        assert.match(await run("document.querySelector('#app-error').textContent"), /读取工作区失败/);
        assert.match(await run("document.querySelector('#app-error').textContent"), /显示上次成功读取（.+）的状态/);
        assert.ok(await run("!!document.querySelector('.task-space__agent-card')"));
        await assertPointerTarget("document.querySelector('#app-error button')", '重新读取');
        await capture('refresh-error');
        await run('fixture.failRead=false');
        await pointerClick('#app-error button');
        await wait("document.querySelector('#app-error').hidden");
        assert.ok(await run("!!document.querySelector('.task-space__agent-card')"));
      }, undefined, { capture: false });

      await openTaskRail();
      await pointerClick('[data-page="usage"]');
      await wait("document.querySelector('#usage-content')?.textContent.includes('135')");
      await scenario('usage', async () => {
        assert.equal(await run("document.querySelector('.rail-bottom [data-page=\"usage\"]').getAttribute('aria-current')"), 'page');
        assert.equal(await run("document.querySelector('#page-usage h1').textContent"), '用量');
        assert.match(await run("document.querySelector('#usage-content').textContent"), /共 3 条 SDK 记录/);
      });

      await scenario('settings', async () => {
        await openTaskRail();
        await pointerClick('#open-settings');
        await wait("!!document.querySelector('#settings-dialog') && getComputedStyle(document.querySelector('#settings-dialog')).pointerEvents!=='none'");
        assert.equal(await run("document.querySelector('#agent-model-select-value').textContent"), '合成供应商 · 合成模型');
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
            menu:{left:rect.left,right:rect.right},trigger:{left:triggerRect.left,right:triggerRect.right}};
        })()`);
        assert.notEqual(modelMenu.background, 'rgba(0, 0, 0, 0)');
        assert.ok(modelMenu.zIndex >= 60);
        assert.ok(modelMenu.width >= 280 && modelMenu.height > 0);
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
            refreshIcon:(()=>{const box=document.querySelector('#provider-refresh svg').getBoundingClientRect();return [box.width,box.height];})(),
            helpIcon:(()=>{const box=document.querySelector('#provider-refresh-help svg').getBoundingClientRect();return [box.width,box.height];})(),
          };
        })()`);
        assert.deepEqual(providerChrome, {
          toolbar: 'rgb(255, 255, 255)',
          heading: 'rgb(255, 255, 255)',
          help: 'rgba(0, 0, 0, 0)',
          refreshIcon: [14, 14],
          helpIcon: [14, 14],
        });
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
        assert.deepEqual(await iconSize('.provider-method-icon svg'), [16, 16]);
        await capture('settings-provider-detail');
        await pointerClick('#provider-back');
        await wait("!!document.querySelector('#provider-refresh')");
        await pointerClick('[data-settings-page="general"]');
        await wait("!!document.querySelector('#agent-model-select-value')");
        assert.deepEqual(await iconSize('#settings-reset svg'), [14, 14]);
      }, async () => {
        await click('#close-settings');
        await wait("!document.querySelector('#settings-dialog')");
        if (width <= 550) await wait("document.activeElement?.id==='toggle-task-nav'");
        else if (width <= 830) await wait("document.activeElement?.id==='open-settings'");
      });

      if (width === 1024 && height === 720) {
        await scenario('cross-breakpoint-resize', async () => {
          await pointerClick('.brand');
          await wait("!!document.querySelector('#page-task-space')");
          await run(`document.dispatchEvent(new KeyboardEvent('keydown',{
            key:'k',code:'KeyK',metaKey:true,bubbles:true,cancelable:true
          }))`);
          await wait("document.querySelector('.rail')?.dataset.open==='true'");
          await wait("document.activeElement?.id==='task-search'");

          win.setContentSize(390, 610);
          await wait("innerWidth===390 && innerHeight===610");
          await wait("document.querySelector('.rail')?.getAttribute('role')==='dialog'");
          await wait("document.querySelector('.task-space__body')?.dataset.contextOpen==='false'");
          await wait("document.activeElement?.id==='task-search'");

          const state = await run(`(()=>{
            const read=selector=>{
              const element=document.querySelector(selector);
              return element ? {inert:element.inert,hidden:element.getAttribute('aria-hidden')} : null;
            };
            return {
              width:innerWidth,height:innerHeight,
              dialogs:[...document.querySelectorAll('[role="dialog"][aria-modal="true"]')].map(element=>element.className),
              rail:{role:document.querySelector('.rail')?.getAttribute('role'),modal:document.querySelector('.rail')?.getAttribute('aria-modal'),open:document.querySelector('.rail')?.dataset.open},
              conversation:{role:document.querySelector('#task-space-conversation')?.getAttribute('role'),modal:document.querySelector('#task-space-conversation')?.getAttribute('aria-modal')},
              bodyContext:document.querySelector('.task-space__body')?.dataset.contextOpen,
              topbar:read('.topbar'),shell:read('.shell'),
              active:document.activeElement?.id,
            };
          })()`);
          assert.equal(state.width, 390, JSON.stringify(state));
          assert.equal(state.height, 610, JSON.stringify(state));
          assert.deepEqual(state.dialogs, ['rail'], JSON.stringify(state));
          assert.deepEqual(state.rail, { role: 'dialog', modal: 'true', open: 'true' }, JSON.stringify(state));
          assert.deepEqual(state.conversation, { role: null, modal: null }, JSON.stringify(state));
          assert.equal(state.bodyContext, 'false', JSON.stringify(state));
          assert.deepEqual(state.topbar, { inert: true, hidden: 'true' }, JSON.stringify(state));
          assert.deepEqual(state.shell, { inert: true, hidden: 'true' }, JSON.stringify(state));
          assert.equal(state.active, 'task-search', JSON.stringify(state));
          await capture('cross-breakpoint-navigation', { width: 390, height: 610 });

          await press('Escape');
          await wait("document.querySelector('.rail')?.dataset.open==='false'");
          await wait("document.activeElement?.id==='toggle-task-nav'");
          const restored = await run(`(()=>{
            const read=selector=>{
              const element=document.querySelector(selector);
              return element ? {inert:element.inert,hidden:element.getAttribute('aria-hidden')} : null;
            };
            return {
              rail:{role:document.querySelector('.rail')?.getAttribute('role'),modal:document.querySelector('.rail')?.getAttribute('aria-modal')},
              bodyContext:document.querySelector('.task-space__body')?.dataset.contextOpen,
              topbar:read('.topbar'),shell:read('.shell'),
              active:document.activeElement?.id,
            };
          })()`);
          assert.deepEqual(restored.rail, { role: null, modal: null }, JSON.stringify(restored));
          assert.equal(restored.bodyContext, 'false', JSON.stringify(restored));
          assert.deepEqual(restored.topbar, { inert: false, hidden: null }, JSON.stringify(restored));
          assert.deepEqual(restored.shell, { inert: false, hidden: null }, JSON.stringify(restored));
          assert.equal(restored.active, 'toggle-task-nav', JSON.stringify(restored));

          win.setContentSize(1024, 720);
          await wait("innerWidth===1024 && innerHeight===720");
          await wait("document.querySelector('.task-space__body')?.dataset.contextOpen==='true'");
          const widened = await run(`(()=>{
            const read=selector=>{
              const element=document.querySelector(selector);
              return element ? {inert:element.inert,hidden:element.getAttribute('aria-hidden')} : null;
            };
            return {
              width:innerWidth,height:innerHeight,
              dialogs:[...document.querySelectorAll('[role="dialog"][aria-modal="true"]')].map(element=>element.className),
              rail:{role:document.querySelector('.rail')?.getAttribute('role'),modal:document.querySelector('.rail')?.getAttribute('aria-modal')},
              conversation:{role:document.querySelector('#task-space-conversation')?.getAttribute('role'),modal:document.querySelector('#task-space-conversation')?.getAttribute('aria-modal')},
              topbar:read('.topbar'),shell:read('.shell'),
            };
          })()`);
          assert.deepEqual(
            { width: widened.width, height: widened.height, dialogs: widened.dialogs, rail: widened.rail, conversation: widened.conversation,
              topbar: widened.topbar, shell: widened.shell },
            { width: 1024, height: 720, dialogs: [], rail: { role: null, modal: null }, conversation: { role: null, modal: null },
              topbar: { inert: false, hidden: null }, shell: { inert: false, hidden: null } },
            JSON.stringify(widened),
          );
          await run("document.querySelector('#task-space-message').focus()");
          assert.equal(await run("document.activeElement?.id"), 'task-space-message');

          win.setContentSize(390, 610);
          await wait("innerWidth===390 && innerHeight===610");
          await wait("document.querySelector('.task-space__body')?.dataset.contextOpen==='false'");
          await wait("document.activeElement?.classList.contains('task-space__context-toggle')");
          const contextClosed = await run(`(()=>{
            const read=selector=>{
              const element=document.querySelector(selector);
              return element ? {inert:element.inert,hidden:element.getAttribute('aria-hidden')} : null;
            };
            return {
              conversation:{role:document.querySelector('#task-space-conversation')?.getAttribute('role'),modal:document.querySelector('#task-space-conversation')?.getAttribute('aria-modal')},
              topbar:read('.topbar'),shell:read('.shell'),
              active:document.activeElement?.className,
            };
          })()`);
          assert.deepEqual(contextClosed.conversation, { role: null, modal: null }, JSON.stringify(contextClosed));
          assert.deepEqual(contextClosed.topbar, { inert: false, hidden: null }, JSON.stringify(contextClosed));
          assert.deepEqual(contextClosed.shell, { inert: false, hidden: null }, JSON.stringify(contextClosed));
          assert.match(contextClosed.active, /task-space__context-toggle/, JSON.stringify(contextClosed));
        }, undefined, { width: 390, height: 610, size: { width: 390, height: 610 } });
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
