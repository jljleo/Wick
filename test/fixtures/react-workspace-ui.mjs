// Built React renderer in Electron with a synthetic, strict-API boundary.
import { app, BrowserWindow } from 'electron';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import assert from 'node:assert/strict';

const root = fileURLToPath(new URL('../../', import.meta.url));
const directory = process.argv[2];
const output = join(root, 'work/react-workspace-ui');
app.setPath('userData', join(directory, 'profile'));
if (process.platform === 'darwin') app.setActivationPolicy('prohibited');
app.on('window-all-closed', () => {});
const ids = {
  project: '11111111-1111-4111-8111-111111111111',
  project2: '22222222-2222-4222-8222-222222222222',
  task: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  task2: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  task3: 'abababab-abab-4aba-8aba-abababababab',
  task4: 'bcbcbcbc-bcbc-4cbc-8cbc-bcbcbcbcbcbc',
  session: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
  session2: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
  session3: 'efefefef-efef-4fef-8fef-efefefefefef',
  session4: 'a0a0a0a0-a0a0-40a0-80a0-a0a0a0a0a0a0',
  request: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
  general: '10000000-0000-4000-8000-000000000001',
  manager: '10000000-0000-4000-8000-000000000002',
  research: '10000000-0000-4000-8000-000000000003',
};
const at = '2026-11-02T11:30:00.000Z';
const mock = `
const ids = ${JSON.stringify(ids)}, at = '${at}';
const model = {provider:'fixture', model:'one', thinkingLevel:'medium'};
function agent(id,name,role,tools) { return {id,name,role,toolIds:tools,skillIds:['planning'],model:null,instructions:'根据目标完成工作',builtin:true,archived:false,createdAt:at,updatedAt:at}; }
function task(id,projectId,sessionId,title,status,pending=[]) { return {id,projectId,title,primarySessionId:sessionId,paused:false,createdAt:at,updatedAt:at,status,action:status==='running'?'正在整理资料':'核对执行过程',error:null,
latestRun:status==='succeeded'?{id:'ffffffff-ffff-4fff-8fff-ffffffffffff',status:'succeeded',result:'工作已完成',agentId:sessionId,senderAgentId:null,startedAt:at,finishedAt:at}:null,
participants:[{sessionId,definitionId:ids.general,name:'通用 Agent',role:'general',toolIds:['repository','browser','delegate'],skillIds:['planning'],status:status==='running'?'running':status==='idle'?'idle':'exited',action:'执行信息',error:null,model}],
pending,usage:null};}
window.fixture={
  ids, calls:[], reads:0, failRead:false, failCreate:false, holdWorkspace:false, workspaceHeld:false, workspaceRelease:null, heldWorkspace:[], failUsage:false, holdUsage:false, usageRelease:null, holdSend:false,sendRelease:null,failSend:false,holdTaskId:'',resolveHeldTask:null,
  state: {projects:[{id:ids.project,name:'市场调研',path:'/synthetic/market',createdAt:at,busy:false},
    {id:ids.project2,name:'CodeLead',path:'/synthetic/code',createdAt:at,busy:false}],
    agents:[agent(ids.general,'通用 Agent','general',['repository','browser','delegate']),agent(ids.manager,'Manager','manager',['delegate']),agent(ids.research,'Research','specialist',['repository'])],
    skills:[{id:'planning',name:'任务规划',description:'根据目标整理方案'}],
    busy:false,tasks:[task(ids.task,ids.project,ids.session,'价格调研 <img src=x onerror=alert(1)>','waiting',[{sessionId:ids.session,agentName:'通用 Agent',request:{requestId:ids.request,kind:'input',prompt:'公开资料范围？',options:[]},plan:null}]),
      task(ids.task2,ids.project2,ids.session2,'代码审阅','succeeded'),
      task(ids.task3,ids.project,ids.session3,'移动端导航检查','running'),
      task(ids.task4,ids.project2,ids.session4,'客户访谈摘要','running')]},
  sessions:{}, model:{settings:{version:3,agent:model,timeoutMinutes:5,maxTurns:16},catalog:[{id:'fixture',name:'合成供应商',configured:true,authTypes:['api_key'],models:[{id:'one',name:'合成模型',thinkingLevels:['medium','high']},{id:'two',name:'候选模型',thinkingLevels:['low','medium']}]},{id:'other',name:'待连接供应商',configured:false,authTypes:['oauth'],models:[]}],locked:false,configurationLocked:false,available:true,auth:{state:'idle'},authProvider:null},
  detail(id) { const task=this.state.tasks.find(t=>t.id===id); if(!task)throw new Error('找不到任务');
    return { task:structuredClone(task),messages:[{id:'msg-1',sessionId:task.primarySessionId,agentName:'通用 Agent',senderName:null,role:'assistant',text:'已核对页面信息 <script>alert(1)</script>',at,runId:null}],
    events:[{id:1,projectId:task.projectId,agentId:task.primarySessionId,runId:null,at,kind:'browser',text:'网页截图已记录',exitCode:null,browser:{screenshots:['shot.png']}}],
    runs:task.latestRun?[task.latestRun]:[]};}
};
window.goallead={
  getWorkspace:async()=>{fixture.reads++;if(fixture.failRead)throw new Error('读取工作区失败');if(fixture.holdWorkspace){fixture.workspaceHeld=true;await new Promise(resolve=>fixture.heldWorkspace.push(resolve));}return structuredClone(fixture.state)},
  getTask:async({taskId})=>{if(fixture.failDetail)throw new Error('读取任务失败');if(taskId===fixture.holdTaskId)await new Promise(resolve=>fixture.resolveHeldTask=resolve);return fixture.detail(taskId)},
  getUsage:async input=>{if(fixture.failUsage)throw new Error('读取用量失败');fixture.calls.push({method:'usage',input});if(fixture.holdUsage && input.timeZone)await new Promise(resolve=>fixture.usageRelease=resolve);return {entries:2,totals:{input:50,output:30,cacheRead:20,cacheWrite:0,totalTokens:100},byDay:[{date:'2026-11-02',totals:{input:50,output:30,cacheRead:20,cacheWrite:0,totalTokens:100}}],byTask:[{taskId:ids.task,projectId:ids.project,title:'价格调研',available:true,totals:{input:50,output:30,cacheRead:20,cacheWrite:0,totalTokens:100}}],byAgent:[{definitionId:ids.general,name:'通用 Agent',totals:{input:50,output:30,cacheRead:20,cacheWrite:0,totalTokens:100}}],byModel:[{provider:'fixture',model:'one',totals:{input:50,output:30,cacheRead:20,cacheWrite:0,totalTokens:100}}]};},
  getAgentState:async()=>structuredClone(fixture.model),
  createTask:async input=>{fixture.calls.push({method:'create',input});const id='99999999-9999-4999-8999-999999999999';fixture.state.tasks.push(task(id,input.projectId,'99999999-9999-4999-8999-888888888888',input.title,'idle'));if(fixture.failCreate)throw Error('创建响应丢失');return structuredClone(fixture.state.tasks.at(-1));},
  sendTaskMessage:async input=>{fixture.calls.push({method:'send',input});if(fixture.holdSend)await new Promise(resolve=>fixture.sendRelease=resolve);if(fixture.failSend)throw Error('合成发送失败');return {runId:'11111111-2222-4333-8444-555555555555'};},
  respondToTaskRequest:async input=>{fixture.calls.push({method:'answer',input});fixture.state.tasks.find(t=>t.id===input.taskId).pending=[];},
  respondToTaskPlan:async input=>{fixture.calls.push({method:'plan',input});fixture.state.tasks.find(t=>t.id===input.taskId).pending=[];},
  addTaskAgent:async input=>{fixture.calls.push({method:'join',input});const selected=fixture.state.agents.find(a=>a.id===input.definitionId),target=fixture.state.tasks.find(t=>t.id===input.taskId);target.participants.push({sessionId:'abababab-abab-4bab-8bab-abababababab',definitionId:selected.id,name:selected.name,role:selected.role,toolIds:selected.toolIds,skillIds:selected.skillIds,status:'exited',action:'待命',error:null,model});return structuredClone(target);},
  pauseTask:async input=>{fixture.calls.push({method:'pause',input});if(fixture.holdPause)await new Promise(resolve=>fixture.releasePause=resolve);const t=fixture.state.tasks.find(t=>t.id===input.taskId);t.status='paused';t.paused=true;t.participants[0].status='idle';return t;},
  exitTask:async()=>{},
  deleteTask:async({taskId})=>{fixture.state.tasks=fixture.state.tasks.filter(t=>t.id!==taskId);},
  interveneTask:async input=>{fixture.calls.push({method:'intervene',input});return {runId:'11111111-2222-4333-8444-555555555555'};},
  getTaskScreenshot:async()=> 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/v3QAAAAASUVORK5CYII=',
  saveAgentDefinition:async input=>{fixture.calls.push({method:'definition',input});return {};},
  archiveAgentDefinition:async()=>{},
  chooseProjectDirectory:async()=>null,addProject:async()=>{},deleteProject:async()=>{},
  selectModel:async input=>{fixture.calls.push({method:'model',input});fixture.model.settings=input;return structuredClone(fixture.model)},
  refreshProviders:async()=>structuredClone(fixture.model),
  connectProvider:async provider=>{fixture.model.authProvider=provider;fixture.model.auth={state:'running',message:'等待授权',url:null,code:null,prompt:{type:'manual_code',message:'授权码',options:[]}};fixture.model.locked=true;return structuredClone(fixture.model);},
  cancelProviderAuth:async()=>{fixture.model.auth={state:'cancelling',message:'正在取消认证，等待确认凭证状态。'};return structuredClone(fixture.model);},
  dismissProviderAuth:async()=>{fixture.model.auth={state:'idle'};fixture.model.authProvider=null;fixture.model.locked=false;return structuredClone(fixture.model);},
  disconnectProvider:async()=>structuredClone(fixture.model),
};
window.confirm = () => true; // test-only consent to exercise deletion
window.rendererErrors=[];window.addEventListener('error',event=>rendererErrors.push(event.message));window.addEventListener('unhandledrejection',event=>rendererErrors.push(String(event.reason)));
`;

async function main() {
  await app.whenReady();
  await mkdir(output, { recursive:true });
  const fixtureRoot = join(directory, 'renderer');
  await cp(join(root, 'dist/renderer'), fixtureRoot, { recursive: true });
  const htmlPath = join(fixtureRoot, 'index.html');
  const html = await readFile(htmlPath, 'utf8');
  const bootstrap = `<script>localStorage.removeItem('goallead-local-execution-v1');\n${mock.replace(/<\/script/gi, '<\\/script')}</script>`;
  await writeFile(htmlPath, html.replace('<script type="module"', `${bootstrap}<script type="module"`));
  const results=[];
  for (const [width,height] of [[1500,960],[1024,720]]) {
    const win = new BrowserWindow({width,height,useContentSize:true,show:false,webPreferences:{contextIsolation:true,nodeIntegration:false,sandbox:true,backgroundThrottling:false}});
    win.webContents.session.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*','ws://*/*','wss://*/*']},(_details,callback)=>callback({cancel:true}));
    try {
      await win.loadFile(htmlPath);
      // 截图只审查静态结果；关闭过渡，避免按钮换色未完成就截到上一页高亮。
      await win.webContents.insertCSS('*,*::before,*::after{transition:none!important;animation:none!important}');
      const run = async code=>{try{return await win.webContents.executeJavaScript(code);}catch(error){throw new Error(`执行脚本失败：${code}\n${error?.stack ?? error}`);}};
      const keyboard = win.webContents.debugger;
      keyboard.attach('1.3');
      await keyboard.sendCommand('Emulation.setFocusEmulationEnabled', { enabled:true });
      const press = async key => {
        const code = {ArrowDown:40, Escape:27, Enter:13, Tab:9}[key];
        await keyboard.sendCommand('Input.dispatchKeyEvent',{type:key==='Enter'||key==='Escape'?'keyDown':'rawKeyDown',key,code:key,windowsVirtualKeyCode:code,...(key==='Enter'?{text:'\r'}:{})});
        await keyboard.sendCommand('Input.dispatchKeyEvent',{type:'keyUp',key,code:key,windowsVirtualKeyCode:code});
      };
      const wait = async expression => {const end=Date.now()+4500;while(Date.now()<end){if(await run(expression))return;await new Promise(resolve=>setTimeout(resolve,35));}throw new Error('未达到预期：'+expression+' '+JSON.stringify(await run('({error:document.querySelector("#app-error")?.textContent,rendererErrors,message:document.querySelector("#message")?.value,sendDisabled:document.querySelector("#send")?.disabled,newTaskError:document.querySelector("#new-task-error")?.textContent,newTaskOpen:document.querySelector("#new-task-dialog")?.open,project:document.querySelector("#new-project")?.value,accepted:localStorage.getItem("goallead-local-execution-v1"),taskOpen:document.querySelector("#task-dialog")?.open,taskTitle:document.querySelector("#task-title")?.textContent,draftKey:document.querySelector("#task-message")?.dataset.draftKey,openDialogs:[...document.querySelectorAll("dialog[open]")].map(d=>d.id),active:{id:document.activeElement?.id,taskId:document.activeElement?.dataset?.taskId,tag:document.activeElement?.tagName,text:document.activeElement?.textContent?.slice(0,80)}})')));};
      const click = async selector => {await run(`(()=>{const el=document.querySelector(${JSON.stringify(selector)});if(!el)throw new Error('控件不存在: '+${JSON.stringify(selector)});el.click()})()`);};
      const fill = async (selector,value) => {await run(`(()=>{const el=document.querySelector(${JSON.stringify(selector)});const proto=el instanceof HTMLTextAreaElement?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;Object.getOwnPropertyDescriptor(proto,'value').set.call(el,${JSON.stringify(value)});el.dispatchEvent(new Event('input',{bubbles:true}));})()`);};
      const choose = async (selector,value) => {await run(`(()=>{const el=document.querySelector(${JSON.stringify(selector)});Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(el,${JSON.stringify(value)});el.dispatchEvent(new Event('change',{bubbles:true}));})()`);};
      const chooseIndex = async (selector,index) => {await run(`(()=>{const el=document.querySelector(${JSON.stringify(selector)});el.selectedIndex=${JSON.stringify(index)};el.dispatchEvent(new Event('change',{bubbles:true}));})()`);};
      const selectProject = async id => {
        if(await run("!document.querySelector('#project-menu') || document.querySelector('#project-menu').hidden")){
          await click('#project-trigger');
          await wait("!document.querySelector('#project-menu').hidden");
        }
        await click(`[data-project-option="${id}"]`);
        await wait("!document.querySelector('#project-menu') || document.querySelector('#project-menu').hidden");
      };
      const scenario = async (name,check) => {
        await check();
        const errors = await run('rendererErrors');
        assert.deepEqual(errors,[],name);
        const geometry=await run('({x:document.documentElement.scrollWidth,w:innerWidth,dialog:[...document.querySelectorAll("dialog[open]")].map(d=>({left:d.getBoundingClientRect().left,right:d.getBoundingClientRect().right}))})');
        assert.ok(geometry.x<=geometry.w+1, `${name} window overflow ${JSON.stringify(geometry)}`);
        for(const d of geometry.dialog)assert.ok(d.left>=0&&d.right<=geometry.w+1,`${name} dialog overflow`);
        const path=join(output,`${width}x${height}-${name}.png`);
        // 等待两帧再截图，避免刚 showModal 的弹窗留在上一帧。
        await run('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
        await writeFile(path,(await win.webContents.capturePage()).toPNG());
        results.push({width,height,name,screenshots:[path],rendererErrors:errors});
      };
      await wait("document.querySelector('#home-summary').textContent.includes('待处理')");
      await scenario('home',async()=>{
        assert.match(await run("document.querySelector('#home-alerts').textContent"),/回答问题/);
        assert.match(await run("document.querySelector('#home-summary').textContent"),/1 项待处理 · 0 项异常/);
        assert.match(await run("document.querySelector('#home-running').textContent"),/最近更新/);
        assert.equal(await run("document.querySelectorAll('#home-running .monitor-card').length"),2);
        assert.equal(await run("document.querySelector('#home-results')"),null);
        assert.equal(await run("document.querySelectorAll('.rail nav svg path,.rail nav svg rect,.rail nav svg circle').length >= 4"),true,
          'navigation must mount actual SVG path elements');
        assert.equal(await run("document.querySelector('.rail .brand').getBoundingClientRect().width <= document.querySelector('.rail').getBoundingClientRect().width"),true);
      });
      await scenario('home-triage', async () => {
        await run(`window.triageTask = fixture.state.tasks.find(t => t.id === ids.task);
          window.triagePending = triageTask.pending;
          triageTask.pending = [{...triagePending[0], request:null, plan:{summary:'核对公开来源'}}];
          window.triageFailure = fixture.state.tasks.find(t => t.id === ids.task2);
          triageFailure.status = 'failed';
          triageFailure.error = '页面暂时不可用';
          window.dispatchEvent(new Event('focus'))`);
        await wait("document.querySelector('#home-summary').textContent.includes('1 项异常')");
        assert.match(await run("document.querySelector('#home-alerts').textContent"), /确认方案/);
        assert.match(await run("document.querySelector('#home-alerts').textContent"), /查看异常/);
      });
      await run("triageTask.pending=triagePending;triageFailure.status='succeeded';triageFailure.error=null;window.dispatchEvent(new Event('focus'))");
      await wait("document.querySelector('#home-summary').textContent.includes('0 项异常')");
      await scenario('monitor-focus', async () => {
        await run("window.focusedCard = document.querySelector('#home-running .monitor-card'); focusedCard.focus(); window.readsBeforeFocus = fixture.reads; window.dispatchEvent(new Event('focus'))");
        await wait('fixture.reads > readsBeforeFocus');
        assert.ok(await run('document.activeElement === focusedCard'), 'unchanged poll preserves the card node');
        await run("fixture.state.tasks.find(t=>t.id===ids.task4).action='另一任务已更新'; window.dispatchEvent(new Event('focus'))");
        await wait("document.querySelector('#home-running').textContent.includes('另一任务已更新')");
        assert.equal(await run('document.activeElement.dataset.taskId'), ids.task3);
        await run("fixture.state.tasks.find(t=>t.id===ids.task3).status='succeeded'; window.dispatchEvent(new Event('focus'))");
        await wait("![...document.querySelectorAll('#home-running .monitor-card')].some(card=>card.dataset.taskId===ids.task3)");
        assert.equal(await run('document.activeElement.id'), 'main');
        await run("fixture.state.tasks.find(t=>t.id===ids.task3).status='running'; window.dispatchEvent(new Event('focus'))");
        await wait("document.querySelectorAll('#home-running .monitor-card').length===2");
      });
      await scenario('busy-during-first-authorization', async () => {
        await click('#toggle-messages');
        await fill('#message', '等待授权的草稿');
        await click('#send');
        await wait("document.querySelector('#local-execution-dialog').open");
        assert.equal(await run("document.querySelector('#send').disabled"), true);
        await run("document.querySelector('#chat-form').requestSubmit()");
        await run("fixture.state.busy=true; window.dispatchEvent(new Event('focus'))");
        await wait("!document.querySelector('#new-task-busy').hidden");
        await click('#accept-local-execution');
        await wait("!document.querySelector('#local-execution-dialog').open");
        assert.equal(await run("fixture.calls.filter(c=>c.method==='create').length"), 0);
        assert.equal(await run("document.querySelector('#message').value"), '等待授权的草稿');
        await run("fixture.state.busy=false; window.dispatchEvent(new Event('focus'))");
        await wait("!document.querySelector('#send').disabled");
        await fill('#message', '');
        await click('#new-task-dialog [data-close]');
        await wait("!document.querySelector('#new-task-dialog').open");
      });
      await run("if(document.querySelector('#task-dialog').open)document.querySelector('#task-dialog').close()");
      await fill('#message', '');
      await wait("!document.querySelector('#task-dialog').open");
      await scenario('busy-refresh-pending-at-authorization', async () => {
        const before = await run("fixture.calls.filter(c=>c.method==='create').length");
        await run("fixture.holdWorkspace=true; window.dispatchEvent(new Event('focus'))");
        await wait('fixture.workspaceHeld');
        await click('#toggle-messages');
        await fill('#message', '刷新尚未返回时的草稿');
        await click('#send');
        await run("fixture.state.busy=true; window.dispatchEvent(new Event('focus')); fixture.heldWorkspace[0](); fixture.holdWorkspace=false");
        await wait("!document.querySelector('#new-task-busy').hidden");
        assert.equal(await run("fixture.calls.filter(c=>c.method==='create').length"), before);
        assert.equal(await run("document.querySelector('#message').value"), '刷新尚未返回时的草稿');
        await run("fixture.state.busy=false; fixture.workspaceHeld=false; window.dispatchEvent(new Event('focus'))");
        await wait("!document.querySelector('#send').disabled");
        await fill('#message', '');
        await click('#new-task-dialog [data-close]');
      });
      await scenario('create-result-unknown', async () => {
        const before = await run("fixture.calls.filter(c=>c.method==='create').length");
        const sendsBefore = await run("fixture.calls.filter(c=>c.method==='send').length");
        await run('fixture.failCreate=true');
        await click('#toggle-messages');
        await fill('#message', '创建结果未知的草稿');
        await click('#send');
        await wait("document.querySelector('#new-task-error').textContent.includes('无法确认任务是否创建')");
        assert.equal(await run("document.querySelector('#message').value"), '创建结果未知的草稿');
        assert.equal(await run("document.querySelector('#send').disabled"), true);
        assert.equal(await run("fixture.calls.filter(c=>c.method==='create').length"), before + 1);
        assert.equal(await run("fixture.calls.filter(c=>c.method==='send').length"), sendsBefore);
        await run("document.querySelector('#message').focus(); document.querySelector('#chat-form').requestSubmit()");
        assert.equal(await run("fixture.calls.filter(c=>c.method==='create').length"), before + 1);
        await run("fixture.failCreate=false; fixture.state.tasks=fixture.state.tasks.filter(t=>t.title!=='创建结果未知的草稿'); window.dispatchEvent(new Event('focus'))");
        await wait("!document.querySelector('#new-task-error').hidden");
        await click('#new-task-dialog [data-close]');
      });
      await scenario('first-send-result-unknown', async () => {
        const before = await run("fixture.calls.filter(c=>c.method==='create').length");
        const sendsBefore = await run("fixture.calls.filter(c=>c.method==='send').length");
        await run('fixture.failSend=true');
        await click('#toggle-messages');
        await fill('#message', '首次发送结果未知的草稿');
        await click('#send');
        await wait("document.querySelector('#task-dialog').open");
        await wait("document.querySelector('#toast').textContent.includes('首次发送状态未确认')");
        assert.equal(await run("document.querySelector('#new-task-dialog').open"), false);
        assert.equal(await run("fixture.calls.filter(c=>c.method==='create').length"), before + 1);
        assert.equal(await run("fixture.calls.filter(c=>c.method==='send').length"), sendsBefore + 1);
        await run('fixture.failSend=false');
        await click('#task-dialog [data-close="task-dialog"]');
        await wait("!document.querySelector('#task-dialog').open");
      });
      await scenario('escaped',async()=>{assert.equal(await run("document.querySelectorAll('#home-alerts img,#home-alerts script').length"),0);});
      await scenario('project-filter',async()=>{await selectProject(ids.project2);await wait("!document.querySelector('#home-alerts').textContent.includes('价格调研')");});
      await run("if(document.querySelector('#task-dialog').open)document.querySelector('#task-dialog').close()");
      await wait("!document.querySelector('#task-dialog').open");
      await scenario('project-picker',async()=>{
        await run("document.querySelector('#project-trigger').focus()");
        await wait("document.activeElement.id==='project-trigger'");
        await press('ArrowDown');await wait("!document.querySelector('#project-menu').hidden");
        assert.equal(await run("document.querySelectorAll('#project-menu [role=option]').length"),3);
        await click('[data-project-option="'+ids.project2+'"]');
        await wait("document.querySelector('#project-trigger-value').textContent==='CodeLead' && (!document.querySelector('#project-menu') || document.querySelector('#project-menu').hidden)");
        assert.equal(await run("document.querySelector('#project-trigger-value').textContent"),'CodeLead');
        await click('#project-trigger');
        await press('Escape');
        await wait("(!document.querySelector('#project-menu') || document.querySelector('#project-menu').hidden) && document.activeElement.id==='project-trigger'");
        await click('#project-trigger');await wait("!document.querySelector('#project-menu').hidden");
      });
      await scenario('task-list',async()=>{
        await click('[data-page="tasks"]');await wait("document.querySelector('#page-tasks').hidden===false");
        assert.match(await run("document.querySelector('#task-active').textContent"),/客户访谈摘要/);
        assert.match(await run("document.querySelector('#task-history').textContent"),/代码审阅/);
        assert.equal(await run("!document.querySelector('#project-menu') || document.querySelector('#project-menu').hidden"),true,'页面切换必须关闭项目菜单');
      });
      await scenario('task-detail',async()=>{
        await selectProject('');
        await click('[data-task-id="'+ids.task+'"]');await wait("document.querySelector('#task-dialog').open");
        assert.match(await run("document.querySelector('#task-messages').textContent"),/已核对/);
        assert.equal(await run("document.querySelector('#task-current .current-next')"),null,'问题只在回答表单显示');
        assert.doesNotMatch(await run("document.querySelector('#task-current').textContent"),/等待你处理待办/);
        const panes=await run("(()=>{const visible=s=>getComputedStyle(document.querySelector(s)).display!=='none';return {tabs:visible('#task-detail-tabs'),e:visible('.task-evidence'),c:visible('.task-conversation'),a:visible('.task-action-rail'),p:visible('.task-participants')}})()");
        if(width<=1024){
          assert.deepEqual(panes,{tabs:true,e:true,c:false,a:true,p:false},'1024 窗口默认显示状态与待办，参与者折叠');
          assert.equal(await run("getComputedStyle(document.querySelector('.compact-participants')).display"),'block');
          assert.match(await run("document.querySelector('#task-participant-summary').innerText"),/通用 Agent.*执行信息/);
          await run("document.querySelector('.execution-details').open=true");
          assert.match(await run("document.querySelector('#task-execution').textContent"),/执行信息/,'折叠执行详情仍须保留各 Session 当前动作');
          await click('#task-detail-tabs [data-task-pane="conversation"]');
          assert.deepEqual(await run("(()=>({e:getComputedStyle(document.querySelector('.task-evidence')).display!=='none',c:getComputedStyle(document.querySelector('.task-conversation')).display!=='none'}))()"),{e:false,c:true});
          await click('#task-detail-tabs [data-task-pane="evidence"]');
          assert.deepEqual(await run("(()=>({e:getComputedStyle(document.querySelector('.task-evidence')).display!=='none',c:getComputedStyle(document.querySelector('.task-conversation')).display!=='none',pressed:document.querySelector('[data-task-pane=\"evidence\"]').getAttribute('aria-selected')}))()"),{e:true,c:false,pressed:'true'});
          assert.equal(await run("getComputedStyle(document.querySelector('[data-task-pane=\"evidence\"]')).fontWeight"), '600', '选中的详情页签必须保持可见高亮');
        } else assert.deepEqual(panes,{tabs:true,e:true,c:false,a:true,p:true},'宽窗口保留参与者、当前状态和待办三区');
      });
      await scenario('task-pending',async()=>{await click('#task-detail-tabs [data-task-pane="overview"]');assert.match(await run("document.querySelector('#task-pending').textContent"),/公开资料范围/);});
      await scenario('pending-poll-draft',async()=>{await fill('#task-pending textarea','仅公开来源');await run('window.dispatchEvent(new Event("focus"))');await wait("document.querySelector('#task-pending textarea').value==='仅公开来源'");});

      await scenario('task-screenshot',async()=>{
        assert.equal(await run("(document.querySelector('#task-screenshots').textContent.match(/11\\/02 03:30/g)||[]).length"),1,'截图来源与操作共用一次时间');
        await click('#task-screenshots [data-shot-event]');await wait("document.querySelector('#task-screenshots img')!==null");
      });
      await scenario('keyboard-reopen-keeps-pending-draft',async()=>{
        await press('Escape');await wait("!document.querySelector('#task-dialog').open");
        await wait("document.activeElement.dataset.taskId===ids.task");
        await press('Enter');await wait("document.querySelector('#task-dialog').open");
        await wait("document.querySelector('#task-pending textarea')?.value==='仅公开来源'");
      });
      await scenario('pending-from-chat', async () => {
        await click('[data-task-pane="conversation"]');
        assert.ok(await run("document.querySelector('#task-send').disabled"));
        await run("document.querySelector('#task-message').focus()");
        await press('Tab');
        assert.equal(await run('document.activeElement.id'), 'task-view-pending');
        await press('Enter');
        assert.equal(await run("document.querySelector('#task-dialog').dataset.pane"), 'overview');
        await wait("document.activeElement === document.querySelector('#task-pending form')");
      });
      await scenario('task-answer',async()=>{await fill('#task-pending textarea','仅官方网站');await click('#task-pending [data-answer-submit]');await wait("document.querySelector('#local-execution-dialog').open || fixture.calls.some(c=>c.method==='answer')");if(await run("document.querySelector('#local-execution-dialog').open")) await click('#accept-local-execution');await wait("fixture.calls.some(c=>c.method==='answer')");});
      await scenario('task-message',async()=>{await click('#task-detail-tabs [data-task-pane="conversation"]');await fill('#task-message','补充说明');await click('#task-send');await wait("fixture.calls.some(c=>c.method==='send')");});
      await scenario('draft-per-task',async()=>{
        await fill('#task-message','A 任务草稿');
        assert.equal(await run("document.querySelector('#task-message').value"), 'A 任务草稿');
        await click('#task-dialog [data-close="task-dialog"]');
        await wait("!document.querySelector('#task-dialog').open");
        await click('[data-task-id="'+ids.task2+'"]');await wait("document.querySelector('#task-title').textContent==='代码审阅'");
        await click('#task-detail-tabs [data-task-pane="conversation"]');
        await fill('#task-message','B 任务草稿');
        assert.equal(await run("document.querySelector('#task-message').value"), 'B 任务草稿');
        await click('#task-dialog [data-close="task-dialog"]');
        await wait("!document.querySelector('#task-dialog').open");
        await click('[data-task-id="'+ids.task+'"]');await wait("document.querySelector('#task-title').textContent.includes('价格调研')");
        await click('#task-detail-tabs [data-task-pane="conversation"]');
        assert.equal(await run("document.querySelector('#task-message').value"),'A 任务草稿');
        await click('#task-dialog [data-close="task-dialog"]');
        await wait("!document.querySelector('#task-dialog').open");
        await click('[data-task-id="'+ids.task2+'"]');await wait("document.querySelector('#task-title').textContent==='代码审阅'");
        await click('#task-detail-tabs [data-task-pane="conversation"]');
        assert.equal(await run("document.querySelector('#task-message').value"),'B 任务草稿');
      });
      await scenario('late-send-isolated',async()=>{
        await click('#task-dialog [data-close="task-dialog"]');
        await click('[data-task-id="'+ids.task+'"]');await wait("document.querySelector('#task-title').textContent.includes('价格调研')");
        await click('#task-detail-tabs [data-task-pane="conversation"]');
        await run('fixture.holdSend=true');
        await fill('#task-message','等待发送结果');await click('#task-send');await wait('!!fixture.sendRelease');
        await click('#task-dialog [data-close="task-dialog"]');
        await click('[data-task-id="'+ids.task2+'"]');await wait("document.querySelector('#task-title').textContent==='代码审阅'");
        await click('#task-detail-tabs [data-task-pane="conversation"]');
        assert.equal(await run("document.querySelector('#task-message').value"),'B 任务草稿');
        await run('fixture.sendRelease();fixture.holdSend=false');
        await run('new Promise(resolve=>setTimeout(resolve,80))');
        assert.equal(await run("document.querySelector('#task-message').value"),'B 任务草稿');
      });
      await scenario('join-agent',async()=>{
        await click('#task-dialog [data-close="task-dialog"]');
        await click('[data-task-id="'+ids.task+'"]');await wait("document.querySelector('#task-title').textContent.includes('价格调研')");
        await click('#task-detail-tabs [data-task-pane="conversation"]');
        await choose('#task-add-agent', ids.research);
        await click('#task-join');await wait('fixture.calls.some(c=>c.method==="join")');
        await wait("document.querySelector('#task-target').options.length===2");
        await click('#task-detail-tabs [data-task-pane="conversation"]');
        await chooseIndex('#task-target', 1);
        await fill('#task-message','Research 草稿');
        await chooseIndex('#task-target', 0);
        assert.equal(await run("document.querySelector('#task-message').value"),'');
        await chooseIndex('#task-target', 1);
        assert.equal(await run("document.querySelector('#task-message').value"),'Research 草稿');
      });

      await scenario('agent-list',async()=>{await click('#task-dialog [data-close="task-dialog"]');await click('[data-page="agents"]');assert.match(await run("document.querySelector('#definition-list').textContent"),/Research/);assert.equal(await run("document.querySelector('.rail nav [data-page=\"agents\"]').getAttribute('aria-current')"),'page');});
      await scenario('agent-config',async()=>{await click('[data-definition-edit="'+ids.research+'"]');await wait("document.querySelector('#definition-dialog').open");});
      await scenario('agent-disconnected-model-preserved',async()=>{
        await click('#definition-dialog [data-close="definition-dialog"]');
        await run("fixture.state.agents.find(a=>a.id===ids.research).model={provider:'disconnected',model:'keep-me',thinkingLevel:'high'};window.dispatchEvent(new Event('focus'))");
        await wait("document.querySelector('#definition-list').textContent.includes('disconnected / keep-me')");
        await click('[data-definition-edit="'+ids.research+'"]');
        assert.equal(await run("document.querySelector('#definition-model').value"),'disconnected/keep-me');
        await fill('#definition-instructions','只修改职责，不清空模型');
        await click('#definition-save');
        await wait("fixture.calls.some(c=>c.method==='definition' && c.input.instructions==='只修改职责，不清空模型')");
        assert.deepEqual(await run("fixture.calls.filter(c=>c.method==='definition').at(-1).input.model"),{provider:'disconnected',model:'keep-me',thinkingLevel:'high'});
        await run("fixture.state.agents.find(a=>a.id===ids.research).model=null;window.dispatchEvent(new Event('focus'))");
        await click('[data-definition-edit="'+ids.research+'"]');
      });
      await scenario('settings-model',async()=>{
        await click('#definition-dialog [data-close="definition-dialog"]');await click('#open-settings');
        await wait("document.querySelector('#settings-dialog').open");
        assert.equal(await run("document.querySelector('#agent-model-select').value"),'fixture/one');
        await click('#agent-model-trigger');await click('#agent-model-select-option-1');
        await wait("fixture.model.settings.agent.model==='two'");
        assert.equal(await run("document.querySelector('#agent-model-select').value"),'fixture/two');
      });
      await scenario('settings-lock',async()=>{
        await run('fixture.model.configurationLocked=true;window.dispatchEvent(new Event("focus"))');
        await wait("document.querySelector('#agent-model-trigger').disabled");
        const before=await run("fixture.calls.filter(c=>c.method==='model').length");
        await click('#agent-model-trigger');
        assert.equal(await run("fixture.calls.filter(c=>c.method==='model').length"),before);
        await run('fixture.model.configurationLocked=false;window.dispatchEvent(new Event("focus"))');
        await wait("!document.querySelector('#agent-model-trigger').disabled");
      });
      await scenario('settings-IME',async()=>{
        await click('#agent-model-trigger');
        const before=await run("fixture.calls.filter(c=>c.method==='model').length");
        await fill('#agent-model-select-options input', '合成模型');
        await run("document.querySelector('#agent-model-select-options input').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true,isComposing:true,keyCode:229}))");
        assert.equal(await run("fixture.calls.filter(c=>c.method==='model').length"),before);
      });
      await scenario('settings-providers',async()=>{
        await click('[data-settings-page="providers"]');
        await wait("document.querySelector('#settings-providers') && !document.querySelector('#settings-providers').hidden");
        assert.equal(await run("document.querySelector('[data-provider-action=\"disconnect\"]').getAttribute('aria-label')"), '断开连接 合成供应商');
        assert.equal(await run("document.querySelector('[data-provider-action=\"connect\"]').getAttribute('aria-label')"), '连接 待连接供应商');
        await run("document.querySelector('#provider-refresh-help').focus()");
        await wait("document.querySelector('#action-tooltip')?.textContent.includes('启动后自动检查')");
        await run("document.querySelector('#provider-search').focus()");
        await fill('#provider-search', '不存在');
        await wait("document.querySelectorAll('.provider-group-empty').length===1 && document.querySelector('.provider-group-empty').textContent==='没有匹配的供应商'");
        assert.equal(await run("document.activeElement.id"), 'provider-search');
        await fill('#provider-search', '');
        await wait("document.querySelector('[data-provider-action=\"disconnect\"]')");
        await click('[data-provider-action="disconnect"]');
        await wait("document.querySelector('#provider-action-dialog').open");
        assert.match(await run("document.querySelector('#provider-action-dialog').textContent"), /断开 合成供应商/);
        await click('#provider-action-dialog .provider-modal-secondary');
        await wait("!document.querySelector('#provider-action-dialog').open");
        await click('[data-provider-action="connect"]');
        await click('[data-provider-auth="other"][data-auth-type="oauth"]');
        await wait("document.querySelector('#provider-auth-panel').dataset.state==='running'");
        assert.equal(await run("document.querySelector('#provider-manual').hidden"), false);
        await run("document.querySelector('#provider-cancel-auth').focus()");
        await click('#provider-cancel-auth');
        await wait("document.querySelector('#provider-auth-panel').dataset.state==='cancelling'");
        assert.equal(await run("document.querySelector('#provider-manual').hidden"), true, '取消中不得保留凭证表单');
        assert.equal(await run("document.querySelector('#provider-cancel-auth').getAttribute('aria-disabled')"), 'true');
        assert.equal(await run("document.activeElement.id"), 'provider-cancel-auth', '取消按钮隐藏会丢失键盘焦点');
        await run("fixture.model.auth={state:'cancelled',message:'已取消认证，账号配置未变更。'};fixture.model.locked=false;window.dispatchEvent(new Event('focus'))");
        await wait("document.querySelector('#provider-auth-panel').dataset.state==='cancelled'");
        assert.equal(await run("document.querySelector('#provider-auth-panel').hidden"), false, '取消结果必须保持可见');
        assert.match(await run("document.querySelector('#provider-auth-status').textContent"), /账号配置未变更/);
        assert.equal(await run("document.querySelector('#provider-dismiss-auth').hidden"), false);
        await wait("document.activeElement.id==='provider-dismiss-auth'");
        await run('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
        await writeFile(join(output, `${width}x${height}-auth-cancelled.png`), (await win.webContents.capturePage()).toPNG());
        await click('#provider-dismiss-auth');
        await wait("document.querySelector('#provider-auth-panel').hidden && !document.querySelector('#provider-methods').hidden");
      });

      await scenario('usage',async()=>{await click('#close-settings');await click('[data-page="usage"]');await wait("document.querySelector('#usage-content').textContent.includes('100')");assert.equal(await run("document.querySelector('.rail nav [data-page=\"usage\"]').getAttribute('aria-current')"),'page');});
      await scenario('usage-filter',async()=>{await fill('#usage-provider','fixture');await click('#usage-filter button[type="submit"]');await wait("fixture.calls.filter(c=>c.method==='usage').at(-1)?.input.provider==='fixture'");});
      await scenario('usage-dst-spring',async()=>{
        await fill('#usage-from','2026-03-08');await fill('#usage-to','2026-03-08');
        await click('#usage-filter button[type="submit"]');
        await wait("fixture.calls.filter(c=>c.method==='usage').at(-1)?.input.to !== undefined");
        const filter = await run("fixture.calls.filter(c=>c.method==='usage').at(-1).input");
        assert.equal(filter.from,'2026-03-08T08:00:00.000Z');
        assert.equal(filter.to,'2026-03-09T07:00:00.000Z');
      });
      await scenario('usage-dst-fall',async()=>{
        await fill('#usage-from','2026-11-01');await fill('#usage-to','2026-11-01');
        await click('#usage-filter button[type="submit"]');
        await wait("fixture.calls.filter(c=>c.method==='usage').at(-1)?.input.from === '2026-11-01T07:00:00.000Z'");
        const filter = await run("fixture.calls.filter(c=>c.method==='usage').at(-1).input");
        assert.equal(filter.to,'2026-11-02T08:00:00.000Z');
      });
      await scenario('usage-failure-no-stale-summary',async()=>{
        await wait("document.querySelector('#usage-content').textContent.includes('100')");
        await run('fixture.failUsage=true');
        await fill('#usage-provider','failed-provider');await click('#usage-filter button[type="submit"]');
        await wait("!document.querySelector('#usage-error').hidden");
        assert.match(await run("document.querySelector('#usage-error').textContent"),/读取用量失败/);
        assert.doesNotMatch(await run("document.querySelector('#usage-content').textContent"),/100|价格调研|合成模型/);
      });
      await scenario('usage-recover-after-error',async()=>{
        await run('fixture.failUsage=false');await fill('#usage-provider','fixture');
        await click('#usage-filter button[type="submit"]');
        await wait("document.querySelector('#usage-error').hidden && document.querySelector('#usage-content').textContent.includes('100')");
        // Let the hidden Electron window paint the restored result before capturing evidence.
        await new Promise(resolve => setTimeout(resolve, 100));
      });
      await scenario('usage-slow-poll-keeps-current-result-and-single-flight',async()=>{
        await wait("document.querySelector('#usage-content').textContent.includes('100')");
        await run('fixture.holdUsage=true;fixture.usageRelease=null;fixture.calls=[]');
        await wait('!!fixture.usageRelease');
        await run('new Promise(resolve=>setTimeout(resolve,1750))');
        const requests = await run("fixture.calls.filter(c=>c.method==='usage' && c.input.timeZone).length");
        assert.equal(requests,1,'自动轮询不应取消慢查询并产生更多请求');
        assert.match(await run("document.querySelector('#usage-content').textContent"),/100/,'后台刷新时保留已经核对的用量');
        await run('fixture.holdUsage=false;fixture.usageRelease()');
        await wait("document.querySelector('#usage-content').textContent.includes('100')");
      });
      await scenario('new-task-busy', async () => {
        await run("fixture.state.busy = true; window.dispatchEvent(new Event('focus'))");
        await wait("!document.querySelector('#new-task-busy').hidden");
        await click('#toggle-messages');
        await fill('#message', '先保留任务草稿');
        assert.ok(await run("document.querySelector('#send').disabled"));
        const calls = await run("fixture.calls.filter(c=>c.method==='create').length");
        await run("document.querySelector('#chat-form').requestSubmit()");
        assert.equal(await run("fixture.calls.filter(c=>c.method==='create').length"), calls);
      });
      await run("fixture.state.busy = false; window.dispatchEvent(new Event('focus'))");
      await wait("!document.querySelector('#send').disabled");
      assert.equal(await run("document.querySelector('#message').value"), '先保留任务草稿');
      await fill('#message', '');
      await click('#new-task-dialog [data-close="new-task-dialog"]');
      await scenario('new-task',async()=>{
        const before=await run("fixture.calls.filter(c=>c.method==='model').length");
        await click('#toggle-messages');await click('#model-trigger');await click('#model-list [data-model="one"]');
        await fill('#message','新任务验证');await click('#send');await wait("fixture.calls.some(c=>c.method==='create')");
        assert.equal(await run("fixture.calls.filter(c=>c.method==='model').length"),before,'新建任务不得回写全局默认模型');
        assert.equal(await run("fixture.calls.find(c=>c.method==='create').input.model.model"),'one');
        assert.equal(await run("fixture.model.settings.agent.model"),'two','全局默认仍保留设置页选择');
      });
      await scenario('delete-never-run',async()=>{
        await click('#new-task-dialog [data-close="new-task-dialog"]');
        await click('[data-page="tasks"]');
        await click('[data-task-id="99999999-9999-4999-8999-999999999999"]');
        await wait("document.querySelector('#task-dialog').open");
        await wait("!document.querySelector('#task-delete').disabled");
        await click('details:has(#task-delete) summary');
        await click('#task-delete');
        await wait("document.querySelector('#confirm-action-dialog').open");
        await click('#confirm-action-dialog .danger-text');
        await wait("!fixture.state.tasks.some(t=>t.id==='99999999-9999-4999-8999-999999999999')");
      });
      await scenario('new-task-uses-independent-model-readiness',async()=>{
        const reads = await run('fixture.reads');
        await run("fixture.savedDefaultModel=structuredClone(fixture.model.settings.agent);fixture.model.settings.agent={provider:'disconnected',model:'not-available',thinkingLevel:'medium'};fixture.state.agents.find(a=>a.id===ids.general).model={provider:'fixture',model:'one',thinkingLevel:'high'};window.dispatchEvent(new Event('focus'))");
        await wait('fixture.reads > '+reads);
        const previous = await run("fixture.calls.filter(c=>c.method==='create').length");
        await click('#toggle-messages');await fill('#message','独立 Agent 模型可用');await click('#send');
        await wait("fixture.calls.filter(c=>c.method==='create').length > "+previous);
        await run("fixture.model.settings.agent=fixture.savedDefaultModel;fixture.state.agents.find(a=>a.id===ids.general).model=null;window.dispatchEvent(new Event('focus'))");
      });
      await scenario('new-task-rejects-unavailable-independent-model',async()=>{
        const reads = await run('fixture.reads');
        await run("fixture.state.agents.find(a=>a.id===ids.general).model={provider:'disconnected',model:'missing',thinkingLevel:'medium'};window.dispatchEvent(new Event('focus'))");
        await wait('fixture.reads > '+reads);
        const previous = await run("fixture.calls.filter(c=>c.method==='create').length");
        await click('#toggle-messages');await fill('#message','独立模型未连接');await click('#send');
        await wait("!document.querySelector('#new-task-error').hidden");
        assert.equal(await run("fixture.calls.filter(c=>c.method==='create').length"),previous);
        await click('#new-task-dialog [data-close="new-task-dialog"]');
        await run("fixture.state.agents.find(a=>a.id===ids.general).model=null;window.dispatchEvent(new Event('focus'))");
      });
      await scenario('refresh-error',async()=>{
        await run("fixture.failRead=true;window.dispatchEvent(new Event('focus'))");
        await wait("!document.querySelector('#task-read-error').hidden");
        assert.match(await run("document.querySelector('#app-error').textContent"),/读取工作区失败/);
        assert.match(await run("document.querySelector('#task-read-status').innerText"),/上次成功读取/);
        assert.match(await run("document.querySelector('#task-read-status').innerText"),/工作区暂时无法更新，但任务详情仍可用/);
        assert.equal(await run("document.querySelector('#task-export').closest('.task-conversation') !== null"),true);
      });
      await scenario('refresh-recovery',async()=>{
        await run("fixture.failRead=false;fixture.failDetail=true");
        await click('#task-read-retry');
        await wait("document.querySelector('#task-read-status').textContent.includes('暂时无法读取任务')");
        await run("fixture.failDetail=false");
        await click('#task-read-retry');
        await wait("document.querySelector('#task-read-error').hidden");
      });
      await scenario('reopen-details-after-failed-first-read',async()=>{
        await press('Escape');await wait("!document.querySelector('#task-dialog').open");
        await click('[data-page="tasks"]');
        await selectProject('');
        const trigger = '[data-task-id="'+ids.task+'"]';
        await run("fixture.failDetail=true");
        await click(trigger);
        await wait("document.querySelector('#task-read-status').textContent==='暂时无法读取任务' && !document.querySelector('#task-read-error').hidden");
        assert.equal(await run("document.querySelector('#task-delete').disabled && !document.querySelector('#task-project').textContent"),true);
        await run("fixture.failDetail=false");
        await click('#task-read-retry');
        await wait("document.querySelector('[data-shot-event]')");
        await press('Escape');await wait("!document.querySelector('#task-dialog').open");
        await wait("document.activeElement.dataset.taskId===ids.task");
        await click(trigger);
        await wait("document.querySelector('[data-shot-event]')");
      });
      await scenario('reply-is-not-a-confirmed-result',async()=>{
        await press('Escape');
        await wait("!document.querySelector('#task-dialog').open");
        await click('[data-page="tasks"]');
        await selectProject('');
        await click('[data-task-id="'+ids.task2+'"]');
        await wait("!document.querySelector('#task-export').disabled");
        assert.match(await run("document.querySelector('#task-result').textContent"),/暂无可确认的成果汇报/);
        assert.doesNotMatch(await run("document.querySelector('#task-result').textContent"),/已核对页面信息/);
        await click('#task-result [data-result-pane="evidence"]');
        assert.equal(await run("document.querySelector('#task-dialog').dataset.pane"), 'evidence');
        await click('[data-task-pane="overview"]');
        await click('#task-result [data-result-pane="conversation"]');
        assert.equal(await run("document.querySelector('#task-dialog').dataset.pane"), 'conversation');
        await wait("document.activeElement.matches('[data-latest-reply]')");
        assert.match(await run("document.querySelector('#task-export').innerText"),/导出最新 Agent 回复/);
        const exported = await run(`(async()=>{
          let content, filename;
          const create = URL.createObjectURL, activate = HTMLAnchorElement.prototype.click;
          URL.createObjectURL = blob => { content = blob.text(); return 'blob:fixture'; };
          HTMLAnchorElement.prototype.click = function() { filename = this.download; };
          try { document.querySelector('#task-export').click(); return {text:await content,filename}; }
          finally { URL.createObjectURL = create; HTMLAnchorElement.prototype.click = activate; }
        })()`);
        assert.match(exported.filename,/^Agent回复-/);
        assert.match(exported.text,/已核对页面信息/);
      });
      await scenario('resume-paused-task', async () => {
        await press('Escape');
        await wait("!document.querySelector('#task-dialog').open");
        await click('[data-page="home"]');
        await click('#home-running [data-task-id="'+ids.task3+'"]');
        await wait("!document.querySelector('#task-pause').hidden");
        await click('#task-pause');
        await wait("document.querySelector('#intervention-dialog').open");
        await fill('#intervention-text', '保留调整草稿');
        await click('#intervention-dialog .dialog-actions [data-close]');
        await press('Escape');
        await wait("!document.querySelector('#task-dialog').open");
        await click('[data-page="tasks"]');
        await click('#task-active [data-task-id="'+ids.task3+'"]');
        await wait("document.querySelector('#task-state').textContent==='已暂停'");
        assert.match(await run("document.querySelector('#task-current strong').textContent"), /已暂停/);
        assert.match(await run("document.querySelector('#task-current').textContent"), /最近动作：正在整理资料/);
        if (width === 1024) {
          assert.ok(await run("document.querySelector('.task-evidence').getBoundingClientRect().width > 900"));
          assert.ok(await run("document.querySelector('.task-action-rail').getBoundingClientRect().top >= document.querySelector('.task-evidence').getBoundingClientRect().bottom"));
        }
        await click('[data-task-pane="conversation"]');
        await fill('#task-message', '暂不通过群聊继续');
        assert.ok(await run("document.querySelector('#task-send').disabled"));
        await click('#task-pause');
        await wait("document.querySelector('#intervention-dialog').open");
        assert.equal(await run("document.querySelector('#intervention-text').value"), '保留调整草稿');
        await click('#intervention-submit');
        await wait("fixture.calls.some(c=>c.method==='intervene' && c.input.text==='保留调整草稿')");
        assert.equal(await run("fixture.calls.filter(c=>c.method==='pause').length"), 1);
      });
      await scenario('late-pause-after-reopen', async () => {
        await press('Escape');
        await wait("!document.querySelector('#task-dialog').open");
        const trigger = '#task-active [data-task-id="'+ids.task4+'"]';
        await click(trigger);
        await wait("!document.querySelector('#task-pause').hidden");
        await run("fixture.holdPause=true");
        await click('#task-pause');
        await wait('typeof fixture.releasePause==="function"');
        await press('Escape');
        await wait("!document.querySelector('#task-dialog').open");
        await click(trigger);
        await wait("document.querySelector('#task-state').textContent==='运行中'");
        await run('fixture.releasePause()');
        await wait("document.querySelector('#task-pause').textContent==='调整并继续' && !document.querySelector('#task-pause').disabled");
        assert.ok(await run("!document.querySelector('#intervention-dialog').open"));
      });
    } finally {win.destroy();}
  }
  console.log('GROUP_WORKSPACE_UI_RESULT '+JSON.stringify(results));app.quit();
}
void main().catch(error=>{console.error(error);app.exit(1);});
