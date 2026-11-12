// Built React renderer in Electron with a strict synthetic Browser Agent API.
import { app, BrowserWindow } from 'electron';
import assert from 'node:assert/strict';
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const directory = process.argv[2];
const output = join(root, 'work/react-workspace-ui');
app.setPath('userData', join(directory, 'profile'));
if (process.platform === 'darwin') app.setActivationPolicy('prohibited');
app.on('window-all-closed', () => {});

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
};
const at = '2026-11-11T04:00:00.000Z';
const scenarioNames = [
  'loading',
  'workspace',
  'navigation',
  'task-tabs-draft-details',
  'new-task-authorization',
  'create-result-unknown',
  'create-success',
  'pending-request',
  'screenshot-and-record',
  'inline-read-retry',
  'detail-read-retry',
  'finished-intervention-reconciliation',
  'stop-archive-unarchive-delete',
  'empty',
  'refresh-error',
  'usage-settings',
];

const mock = `
const ids = ${JSON.stringify(ids)}, at = '${at}';
const model = {provider:'fixture', model:'one', thinkingLevel:'medium'};
const tools = ['browser_exec','submit_plan','request_user_input','load_skill'];
const skills = ['browser-use','research','review','planning'];
function participant(sessionId, status='exited', action='等待下一步') {
  return {sessionId,name:'Browser Agent',toolIds:tools,skillIds:skills,status,action,error:null,model:{...model}};
}
function summary(input) {
  return {
    id:input.id,title:input.title,primarySessionId:input.sessionId,paused:false,archivedAt:input.archivedAt ?? null,
    createdAt:input.createdAt ?? at,updatedAt:input.updatedAt ?? at,status:input.status,action:input.action,error:null,
    latestRun:input.latestRun ?? null,participants:[participant(input.sessionId,input.participantStatus ?? 'exited',input.action)],
    pending:input.pending ?? [],usage:input.usage ?? null,
  };
}
const waitingTask = summary({
  id:ids.waiting,sessionId:ids.waitingSession,title:'核对公开价格页',status:'waiting',participantStatus:'exited',
  action:'等待你确认资料范围',updatedAt:'2026-11-11T05:00:00.000Z',
  pending:[{sessionId:ids.waitingSession,agentName:'Browser Agent',request:{
    requestId:ids.request,kind:'input',prompt:'只核对公开来源，还是也纳入社区讨论？',options:[]
  },plan:null}],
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
function detail(id) {
  const task = fixture.state.tasks.find(item=>item.id===id);
  if (!task) { const error=new Error('找不到该任务。');error.code='GOALLEAD_404';error.name='GOALLEAD_404';throw error; }
  const messages = task.status==='waiting'
    ? [message(task,'我会先确认来源范围，再打开公开页面。')]
    : [message(task,'已查看公开页面。'),message(task,'只使用公开来源','user')];
  return {task:clone(task),messages,events:task.status==='succeeded'?[screenshotEvent(task)]:[],
    runs:task.latestRun?[clone(task.latestRun)]:[]};
}
function find(id) {
  const task=fixture.state.tasks.find(item=>item.id===id);
  if(!task)throw new Error('找不到该任务。');
  return task;
}
window.fixture = {
  ids, calls:[], reads:0, holdWorkspace:true, releaseWorkspace:null, failRead:false, failDetail:false,
  createMode:'ok', failSend:false, failIntervention:false, failSubmission:false, submissions:[],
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
  pauseTask:async({taskId})=>{
    fixture.calls.push({method:'pause',input:{taskId}});
    const task=find(taskId);task.paused=true;task.status='paused';task.participants[0].status='idle';return clone(task);
  },
  cancelTask:async({taskId})=>{
    fixture.calls.push({method:'cancel',input:{taskId}});
    const task=find(taskId);task.status='cancelled';task.participants[0].status='idle';return clone(task);
  },
  exitTask:async({taskId})=>{fixture.calls.push({method:'exit',input:{taskId}});},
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
    return 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/v3QAAAAASUVORK5CYII=';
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
    fixture.model.settings.agent={...input};return clone(fixture.model);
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
`;

async function main() {
  await app.whenReady();
  await rm(output, { recursive: true, force: true });
  await mkdir(output, { recursive: true });
  const fixtureRoot = join(directory, 'renderer');
  await cp(join(root, 'dist/renderer'), fixtureRoot, { recursive: true });
  const htmlPath = join(fixtureRoot, 'index.html');
  const html = await readFile(htmlPath, 'utf8');
  const bootstrap = `<script>localStorage.clear();\n${mock.replace(/<\/script/gi, '<\\/script')}</script>`;
  await writeFile(htmlPath, html.replace('<script type="module"', `${bootstrap}<script type="module"`));

  const results = [];
  const sizes = (process.env.GOALLEAD_UI_SIZES ?? '1500x960,1024x720,390x844,390x610')
    .split(',').map(size => size.split('x').map(Number));

  for (const [width, height] of sizes) {
    const win = new BrowserWindow({
      width, height, useContentSize: true, show: false,
      webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false },
    });
    win.webContents.session.webRequest.onBeforeRequest(
      { urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] },
      (_details, callback) => callback({ cancel: true }),
    );
    try {
      await win.loadFile(htmlPath);
      await win.webContents.insertCSS('*,*::before,*::after{transition:none!important;animation:none!important}');
      const run = async code => {
        try { return await win.webContents.executeJavaScript(code); }
        catch (error) { throw new Error(`执行脚本失败：${code}\n${error?.stack ?? error}`); }
      };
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
          calls:fixture.calls,
        })`);
        throw new Error(`未达到预期：${expression}\n${JSON.stringify(state)}`);
      };
      const click = async selector => {
        await run(`(()=>{
          const element=document.querySelector(${JSON.stringify(selector)});
          if(!element)throw new Error('控件不存在：'+${JSON.stringify(selector)});
          element.click();
        })()`);
      };
      const pointerClickElement = async expression => {
        const point = await run(`(()=>{
          const element=${expression};if(!element)throw new Error('控件不存在');
          element.scrollIntoView({block:'nearest',inline:'nearest'});
          const rect=element.getBoundingClientRect();
          return {x:rect.left+rect.width/2,y:rect.top+rect.height/2};
        })()`);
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
      const chooseRadix = async (selector, text) => {
        await pointerClick(selector);
        await wait(`!![...document.querySelectorAll('[role=option]')].find(element=>element.textContent.includes(${JSON.stringify(text)}))`);
        await pointerClickElement(`[...document.querySelectorAll('[role=option]')].find(element=>element.textContent.includes(${JSON.stringify(text)}))`);
      };
      const openTaskRail = async () => {
        if (width <= 830 && await run("document.querySelector('.rail')?.dataset.open!=='true'")) {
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
      const selectTask = async (id, title) => {
        await openTaskRail();
        await pointerClick(`.rail-task-list [data-space-id="${id}"]`);
        await wait(`document.querySelector('#task-space-title')?.textContent===${JSON.stringify(title)}`);
      };
      const openNewTask = async () => {
        await openTaskRail();
        await click('#toggle-messages');
        await wait("!!document.querySelector('#new-task-dialog')");
      };
      const openContext = async () => {
        if (await run("document.querySelector('.task-space__body')?.dataset.contextOpen!=='true'")) {
          await pointerClick('.task-space__jump-chat');
          await wait("document.querySelector('.task-space__body')?.dataset.contextOpen==='true'");
        }
      };
      const openTaskDetails = async () => {
        await pointerClick('.task-space__header-actions button:first-child');
        await wait("!!document.querySelector('#task-dialog')");
      };
      const closeTaskDetails = async () => {
        await wait("document.querySelector('#task-dialog [data-close=\"task-dialog\"]')?.disabled===false");
        await click('#task-dialog [data-close="task-dialog"]');
        await wait("!document.querySelector('#task-dialog')");
      };
      const scenario = async (name, check) => {
        await check();
        const errors = await run('rendererErrors');
        assert.deepEqual(errors, [], name);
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
        for (const dialog of geometry.dialogs) assert.ok(dialog.left >= 0 && dialog.right <= geometry.w + 1, `${name} 弹窗溢出`);
        await run('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
        const path = join(output, `${width}x${height}-${name}.png`);
        await writeFile(path, (await win.webContents.capturePage()).toPNG());
        results.push({ width, height, name, screenshots: [path], rendererErrors: errors });
      };

      await wait("!!document.querySelector('.page-loading')");
      await scenario('loading', async () => {
        assert.match(await run("document.querySelector('.page-loading').textContent"), /正在读取工作区/);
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
        await chooseRadix('[aria-label="筛选任务状态"]', '待处理');
        await wait("document.querySelectorAll('.rail-task-list [data-space-id]').length===1");
        assert.match(await run("document.querySelector('.rail-task-list').textContent"), /核对公开价格页/);
        await chooseRadix('[aria-label="筛选任务状态"]', '全部状态');
        await closeTaskRail();
      });

      await scenario('navigation', async () => {
        if (width <= 830) {
          await openTaskRail();
          assert.equal(await run("document.activeElement?.id"), 'task-search');
          await press('Escape');
          await wait("document.querySelector('.rail')?.dataset.open!=='true'");
          await wait("document.activeElement?.id==='toggle-task-nav'");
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
      });

      await scenario('task-tabs-draft-details', async () => {
        await openContext();
        assert.equal(await run("document.querySelectorAll('.task-space__context-tabs [role=tab]').length"), 3);
        await fill('#task-space-message', '核对后保留这个草稿');
        await selectTask(ids.complete, '整理三家产品功能');
        await openContext();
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
        await closeTaskDetails();
        await wait("document.activeElement?.classList.contains('task-space__details')");
      });

      await scenario('new-task-authorization', async () => {
        const before = await run("fixture.calls.filter(call=>call.method==='create').length");
        await openNewTask();
        await fill('#message', '取消授权的任务草稿');
        await pointerClick('#model-trigger');
        await wait("!!document.querySelector('#model-list [data-model=\"two\"]')");
        await click('#model-list [data-model="two"]');
        await wait("document.querySelector('#model-trigger-label').textContent==='候选模型'");
        await pointerClick('#thinking-trigger');
        await wait("!!document.querySelector('#thinking-list [data-thinking-level=\"high\"]')");
        await click('#thinking-list [data-thinking-level="high"]');
        await wait("document.querySelector('#thinking-trigger-value').textContent==='高'");
        await run("document.querySelector('#message').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',metaKey:true,isComposing:true,bubbles:true,cancelable:true}))");
        assert.equal(await run("fixture.calls.filter(call=>call.method==='create').length"), before);
        await click('#send');
        await wait("!!document.querySelector('#local-execution-dialog')");
        await click('#decline-local-execution');
        await wait("!document.querySelector('#local-execution-dialog')");
        assert.equal(await run("fixture.calls.filter(call=>call.method==='create').length"), before);
        assert.equal(await run("document.querySelector('#message').value"), '取消授权的任务草稿');
        await click('#new-task-dialog [data-close="new-task-dialog"]');
        await wait("!document.querySelector('#new-task-dialog')");
      });

      await scenario('create-result-unknown', async () => {
        const before = await run("fixture.calls.filter(call=>call.method==='create').length");
        await run("fixture.createMode='unknown'");
        await openNewTask();
        await fill('#message', '创建结果未知');
        await click('#send');
        await wait("!!document.querySelector('#local-execution-dialog')");
        await click('#accept-local-execution');
        await wait("document.querySelector('#new-task-error')?.textContent.includes('无法确认任务是否创建')");
        assert.equal(await run("fixture.calls.filter(call=>call.method==='create').length"), before + 1);
        assert.equal(await run("fixture.calls.filter(call=>call.method==='send').length"), 0);
        assert.equal(await run("document.querySelector('#send').disabled"), true);
        assert.equal(await run("document.querySelector('#message').value"), '创建结果未知');
        await click('#new-task-dialog [data-close="new-task-dialog"]');
        await wait("!document.querySelector('#new-task-dialog')");
        await run("fixture.createMode='ok';fixture.state.tasks=fixture.state.tasks.filter(task=>task.title!=='创建结果未知');window.dispatchEvent(new Event('focus'))");
        await wait("document.querySelectorAll('.rail-task-list [data-space-id]').length===2");
      });

      await scenario('create-success', async () => {
        await openNewTask();
        await fill('#message', '梳理公开定价页');
        await pointerClick('#model-trigger');
        await wait("!!document.querySelector('#model-list [data-model=\"two\"]')");
        await click('#model-list [data-model="two"]');
        await wait("document.querySelector('#model-trigger-label').textContent==='候选模型'");
        await pointerClick('#thinking-trigger');
        await wait("!!document.querySelector('#thinking-list [data-thinking-level=\"high\"]')");
        await click('#thinking-list [data-thinking-level="high"]');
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
      });

      await selectTask(ids.complete, '整理三家产品功能');
      await openTaskDetails();
      await wait("!!document.querySelector('#task-screenshots [data-shot-event]')");
      await click('#task-screenshots [data-shot-event]');
      await wait("!!document.querySelector('#task-screenshots img')");
      await scenario('screenshot-and-record', async () => {
        assert.equal(await run("document.querySelector('#task-screenshots img')?.alt"), '此任务实际浏览器静态截图');
        assert.equal(await run("fixture.calls.some(call=>call.method==='screenshot' && call.input.taskId===ids.complete)"), true);
        await pointerClickElement("document.querySelector('#task-tab-conversation')");
        await wait("document.querySelector('#task-dialog').dataset.pane==='conversation'");
        assert.ok(await run("document.querySelectorAll('#task-messages .task-message').length>=2"));
        assert.equal(await run("document.querySelector('#task-export').disabled"), false);
      });
      await closeTaskDetails();

      await selectTask(ids.waiting, '核对公开价格页');
      await run('fixture.failDetail=true');
      await selectTask(ids.complete, '整理三家产品功能');
      await openContext();
      await pointerClickElement("[...document.querySelectorAll('.task-space__context-tabs [role=tab]')].find(element=>element.textContent.includes('对话'))");
      await wait("document.querySelector('.task-space__conversation-history [role=alert]')?.textContent.includes('无法读取')");
      await fill('#task-space-message', '读取恢复后的草稿');
      assert.equal(await run("document.querySelector('.task-space__compose button[type=submit]').disabled"), true);
      await run('fixture.failDetail=false');
      await click('.task-space__conversation-history [role=alert] button');
      await wait("document.querySelector('.task-space__compose button[type=submit]')?.disabled===false");
      await scenario('inline-read-retry', async () => {
        assert.equal(await run("document.querySelector('#task-space-message').value"), '读取恢复后的草稿');
        assert.equal(await run("!!document.querySelector('.task-space__conversation-history [role=alert]')"), false);
      });

      await run('fixture.failDetail=true');
      await openTaskDetails();
      await wait("document.querySelector('#task-read-error')?.hidden===false");
      await fill('#task-message', '详情读取恢复后的草稿');
      assert.equal(await run("document.querySelector('#task-send').disabled"), true);
      await run('fixture.failDetail=false');
      await click('#task-read-retry');
      await wait("document.querySelector('#task-send')?.disabled===false");
      await scenario('detail-read-retry', async () => {
        assert.equal(await run("document.querySelector('#task-read-error').hidden"), true);
        for (const id of ['task-rename','task-exit','task-archive','task-delete']) {
          assert.equal(await run(`document.getElementById(${JSON.stringify(id)}).disabled`), false, id);
        }
      });
      await closeTaskDetails();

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
        await writeFile(join(output, `${width}x${height}-finished-intervention-entry.png`), (await win.webContents.capturePage()).toPNG());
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
        assert.equal(
          await run("fixture.calls.filter(call=>['create','send','pause','intervene'].includes(call.method)).length"),
          await run('window.callsBeforeEmpty'),
        );
        await run("fixture.state.tasks=window.savedTasks;delete window.savedTasks;window.dispatchEvent(new Event('focus'))");
        await wait("document.querySelectorAll('.rail-task-list [data-space-id]').length>=2 && !!document.querySelector('.task-space__agent-card')");
      });

      await scenario('refresh-error', async () => {
        await run("fixture.failRead=true;window.dispatchEvent(new Event('focus'))");
        await wait("!document.querySelector('#app-error').hidden");
        assert.match(await run("document.querySelector('#app-error').textContent"), /读取工作区失败/);
        assert.ok(await run("!!document.querySelector('.task-space__agent-card')"));
      });
      await run("fixture.failRead=false;window.dispatchEvent(new Event('focus'))");
      await wait("document.querySelector('#app-error').hidden");

      await click('[data-page="usage"]');
      await wait("document.querySelector('#usage-content')?.textContent.includes('135')");
      await scenario('usage-settings', async () => {
        assert.equal(await run("document.querySelector('.rail-bottom [data-page=\"usage\"]').getAttribute('aria-current')"), 'page');
        await openTaskRail();
        await click('#open-settings');
        await wait("!!document.querySelector('#settings-dialog')");
        assert.equal(await run("document.querySelector('#agent-model-select-value').textContent"), '合成供应商 · 合成模型');
        await click('#close-settings');
        await wait("!document.querySelector('#settings-dialog')");
      });
    } finally {
      win.destroy();
    }
  }
  console.log('CODELEAD_UI_RESULT ' + JSON.stringify({ scenarioNames, results }));
  app.quit();
}

void main().catch(error => { console.error(error); app.exit(1); });
