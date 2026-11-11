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
  session5: 'b1b1b1b1-b1b1-41b1-81b1-b1b1b1b1b1b1',
  session6: 'b2b2b2b2-b2b2-42b2-82b2-b2b2b2b2b2b2',
  request: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
  request2: 'e2e2e2e2-e2e2-42e2-82e2-e2e2e2e2e2e2',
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
      (()=>{const t=task(ids.task3,ids.project,ids.session3,'移动端导航检查','running');
        t.participants=[
          {sessionId:ids.session3,definitionId:ids.general,name:'导航审计',role:'general',toolIds:['browser','repository'],skillIds:['planning'],status:'running',action:'正在核对底部栏在不同宽度下的位置',error:null,model},
          {sessionId:ids.session5,definitionId:ids.research,name:'页面研究',role:'specialist',toolIds:['browser','repository'],skillIds:['research'],status:'exited',action:'已整理三档窗口的导航状态',error:null,model},
          {sessionId:ids.session6,definitionId:ids.general,name:'回归核验',role:'general',toolIds:['browser'],skillIds:['review'],status:'exited',action:'等待确认本轮检查范围',error:null,model}];
        t.pending=[];
        return t;})(),
      task(ids.task4,ids.project2,ids.session4,'客户访谈摘要','running')]},
  sessions:{}, model:{settings:{version:3,agent:model,timeoutMinutes:5,maxTurns:16},catalog:[{id:'fixture',name:'合成供应商',configured:true,authTypes:['api_key'],models:[{id:'one',name:'合成模型',thinkingLevels:['medium','high']},{id:'two',name:'候选模型',thinkingLevels:['low','medium']}]},{id:'other',name:'待连接供应商',configured:false,authTypes:['oauth'],models:[]}],locked:false,configurationLocked:false,available:true,auth:{state:'idle'},authProvider:null},
  detail(id) { const task=this.state.tasks.find(t=>t.id===id); if(!task)throw new Error('找不到任务');
    const multi=task.id===ids.task3;
    return { task:structuredClone(task),messages:multi?[
      {id:'msg-1',sessionId:ids.session3,agentName:'导航审计',senderName:null,role:'assistant',text:'已将检查拆成布局、触控区域和可访问性三条线。',at,runId:null},
      {id:'msg-2',sessionId:ids.session5,agentName:'页面研究',senderName:null,role:'assistant',text:'已整理桌面、紧凑桌面和窄屏的导航状态，需要确认最小宽度入口。',at,runId:null},
      {id:'msg-3',sessionId:ids.session3,agentName:'导航审计',senderName:'你',role:'user',text:'保留真实卡片状态，不要用演示网页替代浏览器内容。',at,runId:null}
    ]:[{id:'msg-1',sessionId:task.primarySessionId,agentName:'通用 Agent',senderName:null,role:'assistant',text:'已核对页面信息 <script>alert(1)</script>',at,runId:null}],
    events:multi?[
      {id:1,projectId:task.projectId,agentId:ids.session3,runId:null,at,kind:'browser',text:'导航宽度检查已记录，截图未在卡片内展开',exitCode:null,browser:{screenshots:[]}},
      {id:2,projectId:task.projectId,agentId:ids.session5,runId:null,at,kind:'browser',text:'页面研究静态截图已登记',exitCode:0,browser:{screenshots:['research.png']}}
    ]:[{id:1,projectId:task.projectId,agentId:task.primarySessionId,runId:null,at,kind:'browser',text:'网页截图已记录',exitCode:null,browser:{screenshots:['shot.png']}}],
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
  const sizes=(process.env.GOALLEAD_UI_SIZES??'1500x960,1024x720,390x844').split(',').map(size=>size.split('x').map(Number));
  for (const [width,height] of sizes) {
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
      const wait = async expression => {const end=Date.now()+4500;while(Date.now()<end){if(await run(expression))return;await new Promise(resolve=>setTimeout(resolve,35));}throw new Error('未达到预期：'+expression+' '+JSON.stringify(await run('({error:document.querySelector("#app-error")?.textContent,rendererErrors,message:document.querySelector("#message")?.value,sendDisabled:document.querySelector("#send")?.disabled,newTaskError:document.querySelector("#new-task-error")?.textContent,newTaskOpen:!!document.querySelector("#new-task-dialog"),project:document.querySelector("#new-project")?.textContent,accepted:localStorage.getItem("goallead-local-execution-v1"),taskOpen:!!document.querySelector("#task-dialog"),taskTitle:document.querySelector("#task-title")?.textContent,railTasks:document.querySelector(".rail-task-list")?.textContent?.replace(/\\s+/g," ").trim(),draftKey:document.querySelector("#task-message")?.dataset.draftKey,openDialogs:[...document.querySelectorAll("[role=dialog],[role=alertdialog]")].map(d=>d.id),projectTrigger:(()=>{const el=document.querySelector("#project-trigger");if(!el)return null;const r=el.getBoundingClientRect();return {disabled:el.disabled,expanded:el.getAttribute("aria-expanded"),display:getComputedStyle(el).display,visibility:getComputedStyle(el).visibility,rect:[r.x,r.y,r.width,r.height]}})(),active:{id:document.activeElement?.id,taskId:document.activeElement?.dataset?.taskId,tag:document.activeElement?.tagName,text:document.activeElement?.textContent?.slice(0,80),html:document.activeElement?.outerHTML?.slice(0,500)}})')));};
      const click = async selector => {await run(`(()=>{const el=document.querySelector(${JSON.stringify(selector)});if(!el)throw new Error('控件不存在: '+${JSON.stringify(selector)});el.click()})()`);};
      const pointerClickElement = async expression => {
        const point = await run(`(()=>{const el=${expression};if(!el)throw new Error('控件不存在');el.scrollIntoView({block:'nearest',inline:'nearest'});const r=el.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}})()`);
        await keyboard.sendCommand('Input.dispatchMouseEvent',{type:'mouseMoved',x:point.x,y:point.y,button:'none'});
        await keyboard.sendCommand('Input.dispatchMouseEvent',{type:'mousePressed',x:point.x,y:point.y,button:'left',clickCount:1});
        await keyboard.sendCommand('Input.dispatchMouseEvent',{type:'mouseReleased',x:point.x,y:point.y,button:'left',clickCount:1});
      };
      const pointerClick = async selector => {
        // Radix tabs activate on a real primary mouse press, not a synthetic HTMLElement.click().
        await pointerClickElement(`document.querySelector(${JSON.stringify(selector)})`);
      };
      const openTaskRail = async () => {
        if (await run("innerWidth<=830 && document.querySelector('.rail')?.dataset.open!=='true'")) {
          await click('#toggle-task-nav');
          await wait("document.querySelector('.rail')?.dataset.open==='true'");
          await wait("document.activeElement?.id==='task-search'");
        }
      };
      const selectTask = async id => {
        await openTaskRail();
        await click(`.rail-task-list [data-space-id="${id}"]`);
        await wait(`document.querySelector('#page-task-space h1')?.textContent!=='从一个任务开始'`);
      };
      const fill = async (selector,value) => {await run(`(()=>{const el=document.querySelector(${JSON.stringify(selector)});const proto=el instanceof HTMLTextAreaElement?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;Object.getOwnPropertyDescriptor(proto,'value').set.call(el,${JSON.stringify(value)});el.dispatchEvent(new Event('input',{bubbles:true}));})()`);};
      const choose = async (selector,value) => {await run(`(()=>{const el=document.querySelector(${JSON.stringify(selector)});Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(el,${JSON.stringify(value)});el.dispatchEvent(new Event('change',{bubbles:true}));})()`);};
      const chooseIndex = async (selector,index) => {await run(`(()=>{const el=document.querySelector(${JSON.stringify(selector)});el.selectedIndex=${JSON.stringify(index)};el.dispatchEvent(new Event('change',{bubbles:true}));})()`);};
      const chooseRadix = async (selector,text) => {
        await pointerClick(selector);
        await wait(`!![...document.querySelectorAll('[role=option]')].find(el=>el.textContent.includes(${JSON.stringify(text)}))`);
        await pointerClickElement(`[...document.querySelectorAll('[role=option]')].find(el=>el.textContent.includes(${JSON.stringify(text)}))`);
      };
      const selectProject = async id => {
        await run('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
        if(await run("!document.querySelector('#project-menu') || document.querySelector('#project-menu').hidden")){
          await wait("(()=>{const el=document.querySelector('#project-trigger');el?.focus();return document.activeElement===el})()");
          await press('ArrowDown');
          await wait("!!document.querySelector('#project-menu') && !document.querySelector('#project-menu').hidden");
        }
        await click(`[data-project-option="${id}"]`);
        await wait("!document.querySelector('#project-menu') || document.querySelector('#project-menu').hidden");
        await wait("document.activeElement?.id==='project-trigger'");
      };
      const openTaskDetails = async id => {
        await selectTask(id);
        await clickResultsDetails();
      };
      const clickResultsDetails = async () => {
        if (await run("innerWidth<=830 && document.querySelector('.task-space__body')?.dataset.contextOpen!=='true'")) {
          await pointerClick('.task-space__context-toggle');
          await wait("document.querySelector('.task-space__body')?.dataset.contextOpen==='true'");
        }
        await wait("!!document.querySelector('.task-space__context-tabs [role=tab]')");
        await pointerClickElement(`[...document.querySelectorAll('.task-space__context-tabs [role=tab]')].find(el=>el.textContent.trim()==='成果')`);
        await wait("!!document.querySelector('.task-space__details')");
        await click('.task-space__details');
        await wait("!!document.querySelector('#task-dialog')");
      };
      const scenario = async (name,check) => {
        await check();
        const errors = await run('rendererErrors');
        assert.deepEqual(errors,[],name);
        const geometry=await run(`(()=>{const result={x:document.documentElement.scrollWidth,w:innerWidth,dialog:[...document.querySelectorAll('[role="dialog"],[role="alertdialog"]')].map(d=>({left:d.getBoundingClientRect().left,right:d.getBoundingClientRect().right}))};if(result.x>result.w+1)result.offenders=[...document.querySelectorAll('body *')].map(el=>{const r=el.getBoundingClientRect();return {tag:el.tagName,id:el.id,cls:String(el.className).slice(0,100),left:r.left,right:r.right,width:r.width}}).filter(item=>item.right>result.w+1).slice(0,12);return result})()`);
        assert.ok(geometry.x<=geometry.w+1, `${name} window overflow ${JSON.stringify(geometry)}`);
        for(const d of geometry.dialog)assert.ok(d.left>=0&&d.right<=geometry.w+1,`${name} dialog overflow`);
        const path=join(output,`${width}x${height}-${name}.png`);
        // 等待两帧再截图，避免刚打开的 Portal 弹窗留在上一帧。
        await run('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
        await writeFile(path,(await win.webContents.capturePage()).toPNG());
        results.push({width,height,name,screenshots:[path],rendererErrors:errors});
      };
      await wait("!!document.querySelector('#page-task-space') && document.querySelectorAll('.rail-task-list [data-space-id]').length===4 && document.querySelectorAll('.task-space__agent-card').length>0");
      await scenario('task-space-first',async()=>{
        assert.equal(await run("!!document.querySelector('.all-work') || !!document.querySelector('.task-tile') || !!document.querySelector('[data-page=\"home\"]')"),false,'启动不得经过全部工作中间页');
        assert.equal(await run("document.querySelectorAll('.rail-task-list [data-space-id]').length"),4);
        assert.equal(await run("document.querySelectorAll('.rail-task-list [aria-current=\"page\"]').length"),1,'导航只标记一个当前任务');
        assert.equal(await run("document.querySelector('#task-search').getAttribute('aria-label')"),'搜索任务');
        assert.equal(await run("document.querySelector('.rail [aria-label=\"筛选项目\"]')!==null && document.querySelector('.rail [aria-label=\"筛选任务状态\"]')!==null"),true);
        assert.equal(await run("document.querySelectorAll('.rail button svg').length >= 8"),true,'任务导航保留真实图标');
        assert.equal(await run("document.querySelector('.rail .brand').getBoundingClientRect().width <= document.querySelector('.rail').getBoundingClientRect().width"),true);
        if (width > 1080) {
          const rhythm=await run(`(()=>{const rail=document.querySelector('.rail').getBoundingClientRect(),topbar=document.querySelector('.topbar').getBoundingClientRect(),search=document.querySelector('#task-search').getBoundingClientRect(),board=document.querySelector('.task-space__board').getBoundingClientRect(),side=document.querySelector('#task-space-conversation').getBoundingClientRect();return {railWidth:rail.width,topbarHeight:topbar.height,searchTop:search.top-topbar.bottom,board:[board.left,board.right],side:[side.left,side.right]}})()`);
          assert.ok(Math.abs(rhythm.railWidth-242)<=1,`桌面任务导航应保持 242px ${JSON.stringify(rhythm)}`);
          assert.ok(Math.abs(rhythm.topbarHeight-49)<=1,`顶部栏应保持 49px ${JSON.stringify(rhythm)}`);
          assert.ok(rhythm.searchTop>=40&&rhythm.searchTop<=180,`任务搜索应位于左栏主操作下方 ${JSON.stringify(rhythm)}`);
          assert.ok(rhythm.board[0]>=rhythm.railWidth && rhythm.side[0]>=rhythm.board[1]-1,`任务画布和协调面板必须并列 ${JSON.stringify(rhythm)}`);
        }
        await fill('#task-search','不存在的任务');
        await wait("document.querySelectorAll('.rail-task-list [data-space-id]').length===0");
        assert.match(await run("document.querySelector('.rail-empty strong').textContent"),/没有匹配/);
        await fill('#task-search','');
        await wait("document.querySelectorAll('.rail-task-list [data-space-id]').length===4");
        if (width <= 830) {
          await click('#toggle-task-nav');
          await wait("document.querySelector('.rail')?.dataset.open==='true'");
          await run('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
          assert.equal(await run("document.activeElement?.id"),'task-search','打开任务抽屉后焦点进入任务搜索');
          await writeFile(join(output, `${width}x${height}-task-nav.png`), (await win.webContents.capturePage()).toPNG());
          await press('Escape');
          await wait("document.querySelector('.rail')?.dataset.open!=='true'");
          await wait("document.activeElement?.id==='toggle-task-nav'");
        }
        if (width <= 550) {
          const addAction = await run(`(()=>{const el=document.querySelector('#project-add');const r=el.getBoundingClientRect();return {display:getComputedStyle(el).display,label:el.getAttribute('aria-label'),left:r.left,right:r.right,width:r.width,viewport:innerWidth}})()`);
          assert.equal(addAction.display, 'grid');
          assert.equal(addAction.label, '添加本机项目');
          assert.ok(addAction.width >= 26 && addAction.left >= 0 && addAction.right <= addAction.viewport + 1, JSON.stringify(addAction));
          await run("document.querySelector('#project-add').focus()");
          assert.equal(await run("document.activeElement.id"), 'project-add');
          await run("document.activeElement.blur()");
        }
      });
      await selectTask(ids.task3);
      await wait("document.querySelector('.rail-task-list [data-space-id=\"'+ids.task3+'\"]')?.getAttribute('aria-current')==='page'");
      await win.webContents.reload();
      await win.webContents.insertCSS('*,*::before,*::after{transition:none!important;animation:none!important}');
      await keyboard.sendCommand('Emulation.setFocusEmulationEnabled', { enabled:true });
      await wait("!!document.querySelector('#page-task-space') && document.querySelector('#page-task-space h1')?.textContent==='移动端导航检查'");
      await scenario('task-selection-restore',async()=>{
        assert.equal(await run("document.querySelector('.rail-task-list [aria-current=\"page\"]')?.dataset.taskId"),ids.task3,'重载后恢复上次有效任务');
        assert.deepEqual(await run("fixture.calls.filter(c=>['create','send','pause','intervene'].includes(c.method))"),[],'恢复导航不得自动执行 Agent');
      });
      await run(`(()=>{const task=fixture.state.tasks.find(t=>t.id===ids.task2);window.pausedTaskState={status:task.status,action:task.action};task.status='paused';task.action='等待你继续';window.dispatchEvent(new Event('focus'))})()`);
      await wait(`document.querySelector('.rail-task-list [data-task-id="${ids.task2}"]').textContent.includes('已暂停')`);
      assert.ok(await run(`document.querySelector('.rail-task-list [data-task-id="${ids.task2}"] .rail-task-dot').classList.contains('paused')`), '暂停任务使用独立紫色状态，不与待处理混淆');
      await run("fixture.state.tasks.find(t=>t.id===ids.task2).status=pausedTaskState.status;fixture.state.tasks.find(t=>t.id===ids.task2).action=pausedTaskState.action;window.dispatchEvent(new Event('focus'))");
      await wait(`document.querySelector('.rail-task-list [data-task-id="${ids.task2}"]').textContent.includes('已完成')`);
      await scenario('task-rail-triage', async () => {
        await openTaskRail();
        await run(`window.triageTask = fixture.state.tasks.find(t => t.id === ids.task);
          window.triagePending = triageTask.pending;
          triageTask.pending = [{...triagePending[0], request:null, plan:{summary:'核对公开来源'}}];
          window.triageFailure = fixture.state.tasks.find(t => t.id === ids.task2);
          triageFailure.status = 'failed';
          triageFailure.error = '页面暂时不可用';
          window.dispatchEvent(new Event('focus'))`);
        await wait("document.querySelector('.rail-task-list [data-task-id=\"'+ids.task2+'\"]').textContent.includes('失败')");
        assert.match(await run("document.querySelector('.rail-task-list [data-task-id=\"'+ids.task2+'\"]').textContent"), /失败/);
        await chooseRadix('[aria-label="筛选任务状态"]','待处理');
        await wait("document.querySelectorAll('.rail-task-list [data-space-id]').length===1");
        assert.match(await run("document.querySelector('.rail-task-list').textContent"), /价格调研/);
        assert.doesNotMatch(await run("document.querySelector('.rail-task-list').textContent"), /代码审阅/);
        await chooseRadix('[aria-label="筛选任务状态"]','全部状态');
        if (width <= 830) {
          await press('Escape');
          await wait("document.querySelector('.rail')?.dataset.open!=='true'");
        }
      });
      await run("triageTask.pending=triagePending;triageFailure.status='succeeded';triageFailure.error=null;window.dispatchEvent(new Event('focus'))");
      await wait("document.querySelector('.rail-task-list [data-task-id=\"'+ids.task2+'\"]') && !document.querySelector('.rail-task-list [data-task-id=\"'+ids.task2+'\"]').textContent.includes('页面暂时不可用')");
      await scenario('monitor-focus', async () => {
        await openTaskRail();
        await run("window.focusedCard = document.querySelector('.rail-task-list [data-task-id=\"'+ids.task3+'\"]'); focusedCard.focus(); window.readsBeforeFocus = fixture.reads; window.dispatchEvent(new Event('focus'))");
        await wait('fixture.reads > readsBeforeFocus');
        assert.ok(await run('document.activeElement === focusedCard'), 'unchanged poll preserves the card node');
        await run("fixture.state.tasks.find(t=>t.id===ids.task4).title='另一任务已更新'; window.dispatchEvent(new Event('focus'))");
        await wait("document.querySelector('.rail-task-list [data-task-id=\"'+ids.task4+'\"]').textContent.includes('另一任务已更新')");
        assert.equal(await run('document.activeElement.dataset.taskId'), ids.task3);
        await run("fixture.state.tasks.find(t=>t.id===ids.task3).status='succeeded'; window.dispatchEvent(new Event('focus'))");
        await wait("document.querySelector('.rail-task-list [data-task-id=\"'+ids.task3+'\"]').textContent.includes('已完成')");
        assert.equal(await run('document.activeElement.dataset.taskId'), ids.task3, 'status refresh keeps the task card focused');
        await run("fixture.state.tasks.find(t=>t.id===ids.task3).status='running'; window.dispatchEvent(new Event('focus'))");
        await wait("document.querySelector('.rail-task-list [data-task-id=\"'+ids.task3+'\"]').textContent.includes('运行中')");
        if (width <= 830) {
          await press('Escape');
          await wait("document.querySelector('.rail')?.dataset.open!=='true'");
        }
      });
      await run("fixture.state.tasks.find(t=>t.id===ids.task4).title='客户访谈摘要';window.dispatchEvent(new Event('focus'))");
      await scenario('unified-task-space', async () => {
        await run("fixture.state.tasks.find(t=>t.id===ids.task3).pending=[{sessionId:ids.session5,agentName:'页面研究',request:{requestId:ids.request2,kind:'choice',prompt:'本轮是否把最小宽度入口纳入检查？',options:[{id:'include',label:'纳入',recommended:true},{id:'later',label:'稍后'}]},plan:null}]; window.dispatchEvent(new Event('focus'))");
        await selectProject('');
        await selectTask(ids.task3);
        await wait("document.querySelectorAll('.task-space__agent-card').length===3");
        assert.equal(await run("document.querySelectorAll('.task-space__agent-card').length"), 3, '一个 Task 必须展示三个参与 Agent 卡片');
        assert.equal(await run("new Set([...document.querySelectorAll('.task-space__agent-card')].map(card=>card.dataset.agentSessionId)).size"), 3, '每张卡片必须绑定不同会话');
        assert.deepEqual(await run("[...document.querySelectorAll('.task-space__agent-state')].map(node=>node.textContent)"), ['运行中','已退出','已退出']);
        if (width <= 830) {
          assert.equal(await run("document.querySelector('.task-space__body').dataset.contextOpen"),'false','窄屏默认先展示 Agent 卡片画布');
          assert.equal(await run("document.querySelector('.rail-tasks').getClientRects().length"),0,'窄屏关闭任务抽屉时只保留图标轨道');
          assert.ok(await run("document.querySelector('.task-space__agent-card').getBoundingClientRect().width > 250"));
        }
        if (width <= 1080) {
          const cardLayout = await run(`(()=>{const cards=[...document.querySelectorAll('.task-space__agent-card')].map(card=>{const r=card.getBoundingClientRect();return {left:r.left,width:r.width}}),board=document.querySelector('.task-space__board').getBoundingClientRect();return {cards,board:board.width}})()`);
          assert.ok(cardLayout.cards[0].width >= cardLayout.board * 0.85, `紧凑桌面应保持单列 Agent 卡片 ${JSON.stringify(cardLayout)}`);
          assert.ok(Math.abs(cardLayout.cards[0].left-cardLayout.cards[1].left) <= 1, `第二张卡片应排列在下一行 ${JSON.stringify(cardLayout)}`);
        }
        assert.ok(await run("document.querySelectorAll('.task-space__agent-card').length===3"));
        assert.equal(await run("document.querySelectorAll('.task-space__agent-header-actions [aria-label^=\"向前移动\"]').length"), 0);
        assert.equal(await run("document.querySelectorAll('.task-space__agent-controls [aria-label^=\"向前移动\"]').length"), 3);
        assert.equal(await run("document.querySelectorAll('.task-space__sidebar-title .task-space__details').length"), 0);
        assert.equal(await run("!!document.querySelector('.task-space__compose #task-space-target')"), true);
        const headerLayout = await run("getComputedStyle(document.querySelector('.task-space__header')).flexDirection");
        assert.equal(headerLayout, width > 830 && width <= 1080 || width <= 550 ? 'column' : 'row');
        if (width > 830) {
          const identities = await run("[...document.querySelectorAll('.task-space__agent-identity')].map(node=>({width:node.getBoundingClientRect().width,title:node.querySelector('strong')?.scrollWidth,visible:node.querySelector('strong')?.clientWidth}))");
          assert.ok(identities.every(item => item.title <= item.visible + 1), `Agent 名称不应被操作按钮挤断 ${JSON.stringify(identities)}`);
          assert.ok(identities.every(item => item.width >= 24), `紧凑宽度仍应显示 Agent 名称 ${JSON.stringify(identities)}`);
        } else if (width <= 550) {
          const compactTopbar = await run(`(()=>{const title=document.querySelector('.topbar__breadcrumb strong');const trigger=document.querySelector('#project-trigger');const rect=trigger.getBoundingClientRect();return {title:title.textContent,scrollWidth:title.scrollWidth,clientWidth:title.clientWidth,triggerWidth:rect.width,triggerLabel:trigger.getAttribute('aria-label'),triggerValueDisplay:getComputedStyle(document.querySelector('#project-trigger-value')).display}})()`);
          assert.equal(compactTopbar.title, '移动端导航检查');
          assert.ok(compactTopbar.scrollWidth <= compactTopbar.clientWidth + 1, `窄屏任务面包屑不应截断 ${JSON.stringify(compactTopbar)}`);
          assert.ok(compactTopbar.triggerWidth >= 26 && compactTopbar.triggerWidth <= 32, JSON.stringify(compactTopbar));
          assert.match(compactTopbar.triggerLabel, /选择项目/);
          assert.equal(compactTopbar.triggerValueDisplay, 'none');
        }
        assert.ok(await run("getComputedStyle(document.querySelector('.task-space__board')).backgroundImage.includes('radial-gradient')"));
        const navigationNames = await run(`Object.fromEntries([...document.querySelectorAll('.rail button')].map((button,index)=>[button.dataset.page||button.id||index,button.getAttribute('aria-label')||button.textContent.trim()]))`);
        for (const name of Object.values(navigationNames)) assert.ok(name && !/^\d+$/.test(name), `窄屏导航保留可访问名称 ${JSON.stringify(navigationNames)}`);
        await run("document.activeElement?.blur(); new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))");
        await writeFile(join(output, `${width}x${height}-unified-task-space-cards.png`), (await win.webContents.capturePage()).toPNG());
        if (width <= 830) {
          await click('.task-space__jump-chat');
          await wait("document.querySelector('.task-space__body').dataset.contextOpen==='true'");
          await run("document.querySelector('.task-space__sidebar-close').focus()");
          await press('Tab');
          await press('Tab');
          assert.equal(await run("document.querySelector('#task-space-conversation').contains(document.activeElement)"), true, `连续 Tab 不得进入被覆盖画布 ${await run("document.activeElement.outerHTML")}`);
          await run("document.querySelector('.task-space__context-toggle').focus()");
          await press('Tab');
          assert.equal(await run("document.querySelector('#task-space-conversation').contains(document.activeElement)"), true, `Tab 不得进入被覆盖的 Agent 画布：${await run("document.activeElement.outerHTML")}`);
          await run("document.querySelector('.task-space__sidebar-close').focus()");
          await press('Escape');
          await wait("document.querySelector('.task-space__body').dataset.contextOpen==='false'");
          await run('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
          assert.equal(await run("document.activeElement===document.querySelector('.task-space__context-toggle')"), true, 'Escape 收起对话后恢复到原入口');
          await run("document.querySelector('.task-space__context-toggle').click()");
          await wait("document.querySelector('.task-space__body').dataset.contextOpen==='true'");
        }
        await wait("!!document.querySelector('#task-space-message')");
        const initialGeometry = await run(`(()=>{const board=document.querySelector('.task-space__board').getBoundingClientRect(),side=document.querySelector('#task-space-conversation').getBoundingClientRect(),compose=document.querySelector('.task-space__compose').getBoundingClientRect(),content=document.querySelector('.task-space__context-content[data-state=active]').getBoundingClientRect();return {gap:side.left-board.right,compose:compose.height,content:content.height}})()`);
        assert.ok(initialGeometry.gap <= 1, '画布和协调面板之间不得多出旧网格空缝');
        assert.ok(initialGeometry.compose <= 155, `Composer 应保持原型紧凑高度，实际 ${initialGeometry.compose}`);
        const minimumMessageHeight = height <= 650 ? 85 : 190;
        assert.ok(initialGeometry.content > minimumMessageHeight, `消息区应占满当前窗口的剩余空间，实际 ${initialGeometry.content}`);
        await wait("[...document.querySelectorAll('.task-space__preview')].some(node=>node.textContent.includes('已登记一张静态截图'))");
        const previewHeights = await run("[...document.querySelectorAll('.task-space__agent-card .task-space__preview')].map(node=>node.getBoundingClientRect().height)");
        assert.ok(previewHeights[0] <= 130, `无证据卡片应使用紧凑空态 ${JSON.stringify(previewHeights)}`);
        assert.ok(previewHeights[1] >= 180, `已登记截图入口应保留证据区域 ${JSON.stringify(previewHeights)}`);
        assert.equal(await run("getComputedStyle(document.querySelector('.task-space__focus-button')).backgroundColor"), 'rgb(255, 255, 255)', '卡片查看按钮使用原型的中性描边，而非浅紫实底');
        if (width >= 1360) {
          const before = await run("document.querySelector('.task-space__agent-card').getBoundingClientRect().width");
          await click('.task-space__agent-header-actions button[aria-label^="加宽卡片"]');
          assert.ok(await run("document.querySelector('.task-space__agent-card').classList.contains('task-space__agent-card--wide')"), '多 Agent 画布可切换卡片宽度');
          const after = await run("document.querySelector('.task-space__agent-card').getBoundingClientRect().width");
          assert.ok(after > before*1.8, `双列卡片应实际变宽 ${before} -> ${after}`);
          await click('.task-space__agent-header-actions button[aria-label^="恢复卡片宽度"]');
        }
        await pointerClick('.task-space__context-tabs [role="tab"]:first-child');
        await wait("document.querySelector('.task-space__context-tabs [data-state=active]')?.textContent==='对话'");
        assert.equal(await run("document.querySelectorAll('#task-space-messages .task-message').length"), 3, '任务对话必须展示真实历史消息');
        assert.equal(await run("getComputedStyle(document.querySelector('#task-space-messages .task-message.user')).backgroundColor"), 'rgba(0, 0, 0, 0)', '用户消息只着色气泡，不铺满整行');
        assert.ok(await run("document.querySelector('.task-space__conversation-history').getBoundingClientRect().height > (innerHeight <= 650 ? 90 : 190)"), '对话历史占满协调面板剩余空间');
        await run("document.activeElement?.blur()");
      });
      await run("fixture.state.tasks.find(t=>t.id===ids.task3).pending=[]; window.dispatchEvent(new Event('focus'))");
      await scenario('busy-during-first-authorization', async () => {
        await click('#toggle-messages');
        await fill('#message', '等待授权的草稿');
        await click('#send');
        await wait("!!document.querySelector('#local-execution-dialog')");
        assert.equal(await run("document.querySelector('#send').disabled"), true);
        await run("document.querySelector('#chat-form').requestSubmit()");
        await run("fixture.state.busy=true; window.dispatchEvent(new Event('focus'))");
        await wait("!document.querySelector('#new-task-busy').hidden");
        await click('#accept-local-execution');
        await wait("!document.querySelector('#local-execution-dialog')");
        assert.equal(await run("fixture.calls.filter(c=>c.method==='create').length"), 0);
        assert.equal(await run("document.querySelector('#message').value"), '等待授权的草稿');
        await run("fixture.state.busy=false; window.dispatchEvent(new Event('focus'))");
        await wait("!document.querySelector('#send').disabled");
        await fill('#message', '');
        await click('#new-task-dialog [data-close]');
        await wait("!document.querySelector('#new-task-dialog')");
      });
      await run("document.querySelector('#task-dialog [data-close=\"task-dialog\"]')?.click()");
      await wait("!document.querySelector('#task-dialog')");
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
        await wait("!!document.querySelector('#task-dialog')");
        await wait("document.querySelector('#toast').textContent.includes('首次发送状态未确认')");
        assert.equal(await run("!!document.querySelector('#new-task-dialog')"), false);
        assert.equal(await run("fixture.calls.filter(c=>c.method==='create').length"), before + 1);
        assert.equal(await run("fixture.calls.filter(c=>c.method==='send').length"), sendsBefore + 1);
        await run('fixture.failSend=false');
        await click('#task-dialog [data-close="task-dialog"]');
        await wait("!document.querySelector('#task-dialog')");
      });
      await scenario('escaped',async()=>{assert.equal(await run("document.querySelectorAll('.rail script,#page-task-space script').length"),0);});
      await scenario('project-filter',async()=>{
        await selectProject(ids.project2);
        await wait("document.querySelector('.rail-task-groups').textContent.includes('客户访谈摘要') && !document.querySelector('.rail-task-groups').textContent.includes('价格调研')");
        if (width <= 550) {
          const deleteAction = await run(`(()=>{const el=document.querySelector('#project-delete');const r=el.getBoundingClientRect();return {display:getComputedStyle(el).display,left:r.left,right:r.right,width:r.width,viewport:innerWidth}})()`);
          assert.equal(deleteAction.display, 'grid');
          assert.ok(deleteAction.width >= 26 && deleteAction.left >= 0 && deleteAction.right <= deleteAction.viewport + 1, JSON.stringify(deleteAction));
          await run("document.querySelector('#project-delete').focus()");
          assert.equal(await run("document.activeElement.id"), 'project-delete');
        }
      });
      await run("document.querySelector('#task-dialog [data-close=\"task-dialog\"]')?.click()");
      await wait("!document.querySelector('#task-dialog')");
      await scenario('project-picker',async()=>{
        await run("document.querySelector('#project-trigger').focus()");
        await wait("document.activeElement.id==='project-trigger'");
        await press('ArrowDown');await wait("!!document.querySelector('#project-menu') && !document.querySelector('#project-menu').hidden");
        assert.equal(await run("document.querySelectorAll('#project-menu [role=option]').length"),3);
        await click('[data-project-option="'+ids.project2+'"]');
        await wait("document.querySelector('#project-trigger-value').textContent==='CodeLead' && (!document.querySelector('#project-menu') || document.querySelector('#project-menu').hidden)");
        assert.equal(await run("document.querySelector('#project-trigger-value').textContent"),'CodeLead');
        await click('#project-trigger');
        await press('Escape');
        await wait("(!document.querySelector('#project-menu') || document.querySelector('#project-menu').hidden) && document.activeElement.id==='project-trigger'");
        await click('#project-trigger');await wait("!!document.querySelector('#project-menu') && !document.querySelector('#project-menu').hidden");
      });
      await scenario('task-list',async()=>{
        await click('[data-page="agents"]');
        await wait("document.querySelector('#page-agents')");
        await click('.rail .brand');
        await wait("!!document.querySelector('#page-task-space')");
        assert.match(await run("document.querySelector('.rail-task-groups').textContent"),/客户访谈摘要/);
        assert.match(await run("document.querySelector('.rail-task-groups').textContent"),/代码审阅/);
        assert.equal(await run("!document.querySelector('#project-menu') || document.querySelector('#project-menu').hidden"),true,'页面切换必须关闭项目菜单');
        await fill('#task-search', '不存在的任务');
        assert.equal(await run("document.querySelectorAll('.rail-task-list [data-space-id]').length"), 0, '搜索只筛选左侧任务索引');
        await fill('#task-search', '');
      });
      await scenario('task-detail',async()=>{
        await selectProject('');
        await openTaskDetails(ids.task);
        await wait("document.querySelector('#task-title').textContent.includes('价格调研')");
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
        await press('Escape');await wait("!document.querySelector('#task-dialog')");
        await wait("document.activeElement.classList.contains('task-space__details')");
        await press('Enter');await wait("!!document.querySelector('#task-dialog')");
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
      await scenario('task-answer',async()=>{await fill('#task-pending textarea','仅官方网站');await click('#task-pending [data-answer-submit]');await wait("!!document.querySelector('#local-execution-dialog') || fixture.calls.some(c=>c.method==='answer')");if(await run("!!document.querySelector('#local-execution-dialog')")) await click('#accept-local-execution');await wait("fixture.calls.some(c=>c.method==='answer')");});
      await scenario('task-message',async()=>{await click('#task-detail-tabs [data-task-pane="conversation"]');await fill('#task-message','补充说明');await click('#task-send');await wait("fixture.calls.some(c=>c.method==='send')");});
      await scenario('draft-per-task',async()=>{
        await fill('#task-message','A 任务草稿');
        assert.equal(await run("document.querySelector('#task-message').value"), 'A 任务草稿');
        await click('#task-dialog [data-close="task-dialog"]');
        await wait("!document.querySelector('#task-dialog')");
        await openTaskDetails(ids.task2);await wait("document.querySelector('#task-title').textContent==='代码审阅'");
        await click('#task-detail-tabs [data-task-pane="conversation"]');
        await fill('#task-message','B 任务草稿');
        assert.equal(await run("document.querySelector('#task-message').value"), 'B 任务草稿');
        await click('#task-dialog [data-close="task-dialog"]');
        await wait("!document.querySelector('#task-dialog')");
        await openTaskDetails(ids.task);await wait("document.querySelector('#task-title').textContent.includes('价格调研')");
        await click('#task-detail-tabs [data-task-pane="conversation"]');
        assert.equal(await run("document.querySelector('#task-message').value"),'A 任务草稿');
        await click('#task-dialog [data-close="task-dialog"]');
        await wait("!document.querySelector('#task-dialog')");
        await openTaskDetails(ids.task2);await wait("document.querySelector('#task-title').textContent==='代码审阅'");
        await click('#task-detail-tabs [data-task-pane="conversation"]');
        assert.equal(await run("document.querySelector('#task-message').value"),'B 任务草稿');
      });
      await scenario('late-send-isolated',async()=>{
        await click('#task-dialog [data-close="task-dialog"]');
        await openTaskDetails(ids.task);await wait("document.querySelector('#task-title').textContent.includes('价格调研')");
        await click('#task-detail-tabs [data-task-pane="conversation"]');
        await run('fixture.holdSend=true');
        await fill('#task-message','等待发送结果');await click('#task-send');await wait('!!fixture.sendRelease');
        await click('#task-dialog [data-close="task-dialog"]');
        await openTaskDetails(ids.task2);await wait("document.querySelector('#task-title').textContent==='代码审阅'");
        await click('#task-detail-tabs [data-task-pane="conversation"]');
        assert.equal(await run("document.querySelector('#task-message').value"),'B 任务草稿');
        await run('fixture.sendRelease();fixture.holdSend=false');
        await run('new Promise(resolve=>setTimeout(resolve,80))');
        assert.equal(await run("document.querySelector('#task-message').value"),'B 任务草稿');
      });
      await scenario('join-agent',async()=>{
        await click('#task-dialog [data-close="task-dialog"]');
        await selectProject('');
        await selectTask(ids.task);
        await wait("!!document.querySelector('#page-task-space') && !document.querySelector('#task-dialog')");
        await click('.task-space__toolcluster [aria-label="添加 Agent"]');
        await wait("!!document.querySelector('#add-agent-dialog')");
        const addAgent = await run(`(()=>{const dialog=document.querySelector('#add-agent-dialog').getBoundingClientRect(),header=document.querySelector('#add-agent-dialog .dialog-heading').getBoundingClientRect(),description=document.querySelector('#add-agent-description'),body=document.querySelector('#add-agent-dialog .task-space__add-agent').getBoundingClientRect(),footer=document.querySelector('#add-agent-dialog .dialog-actions').getBoundingClientRect();return {width:dialog.width,headerBottom:header.bottom,descriptionInside:description.parentElement.classList.contains('dialog-heading'),bodyTop:body.top,footerBorder:getComputedStyle(document.querySelector('#add-agent-dialog .dialog-actions')).borderTopWidth,footerInsideBody:footer.top<body.bottom}})()`);
        assert.ok(addAgent.width<=501 && addAgent.descriptionInside && addAgent.bodyTop>=addAgent.headerBottom-1 && addAgent.footerBorder==='1px' && addAgent.footerInsideBody, `添加 Agent 应使用与新建任务一致的分区 ${JSON.stringify(addAgent)}`);
        await writeFile(join(output, `${width}x${height}-add-agent.png`), (await win.webContents.capturePage()).toPNG());
        await chooseRadix('#task-add-agent', 'Research');
        await click('#add-agent-dialog .dialog-actions button:last-child');
        await wait('fixture.calls.some(c=>c.method==="join")');
        await wait(`fixture.state.tasks.find(t=>t.id===${JSON.stringify(ids.task)}).participants.length===2`);
        await wait("!document.querySelector('#add-agent-dialog')");
        await clickResultsDetails();
        await wait("document.querySelector('#task-title')?.textContent.includes('价格调研')");
        await click('#task-detail-tabs [data-task-pane="conversation"]');
        await chooseRadix('#task-target', 'Research');
        await fill('#task-message','Research 草稿');
        await chooseRadix('#task-target', '通用 Agent');
        assert.equal(await run("document.querySelector('#task-message').value"),'');
        await chooseRadix('#task-target', 'Research');
        assert.equal(await run("document.querySelector('#task-message').value"),'Research 草稿');
      });

      await scenario('agent-list',async()=>{await click('#task-dialog [data-close="task-dialog"]');await click('[data-page="agents"]');assert.match(await run("document.querySelector('#definition-list').textContent"),/Research/);assert.equal(await run("document.querySelector('.rail nav [data-page=\"agents\"]').getAttribute('aria-current')"),'page');});
      await scenario('agent-config',async()=>{await click('[data-definition-edit="'+ids.research+'"]');await wait("!!document.querySelector('#definition-dialog')");});
      await scenario('agent-disconnected-model-preserved',async()=>{
        await click('#definition-dialog [data-close="definition-dialog"]');
        await run("fixture.state.agents.find(a=>a.id===ids.research).model={provider:'disconnected',model:'keep-me',thinkingLevel:'high'};window.dispatchEvent(new Event('focus'))");
        await wait("document.querySelector('#definition-list').textContent.includes('disconnected / keep-me')");
        await click('[data-definition-edit="'+ids.research+'"]');
        assert.equal(await run("document.querySelector('#definition-model').textContent.includes('disconnected/keep-me')"),true);
        await fill('#definition-instructions','只修改职责，不清空模型');
        await click('#definition-save');
        await wait("fixture.calls.some(c=>c.method==='definition' && c.input.instructions==='只修改职责，不清空模型')");
        assert.deepEqual(await run("fixture.calls.filter(c=>c.method==='definition').at(-1).input.model"),{provider:'disconnected',model:'keep-me',thinkingLevel:'high'});
        await run("fixture.state.agents.find(a=>a.id===ids.research).model=null;window.dispatchEvent(new Event('focus'))");
        await click('[data-definition-edit="'+ids.research+'"]');
      });
      await scenario('settings-model',async()=>{
        await click('#definition-dialog [data-close="definition-dialog"]');await click('#open-settings');
        await wait("!!document.querySelector('#settings-dialog')");
        assert.equal(await run("document.querySelector('#agent-model-select-value').textContent"),'合成供应商 · 合成模型');
        await click('#agent-model-trigger');await click('#agent-model-select-option-1');
        await wait("fixture.model.settings.agent.model==='two'");
        assert.equal(await run("document.querySelector('#agent-model-select-value').textContent"),'合成供应商 · 候选模型');
        await run('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
        await run("document.activeElement?.blur()");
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
        await wait("!!document.querySelector('#provider-action-dialog')");
        assert.match(await run("document.querySelector('#provider-action-dialog').textContent"), /断开 合成供应商/);
        await click('#provider-action-dialog .provider-modal-secondary');
        await wait("!document.querySelector('#provider-action-dialog')");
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

      await scenario('usage',async()=>{await click('#close-settings');await click('[data-page="usage"]');await wait("document.querySelector('#usage-content').textContent.includes('100')");assert.equal(await run("document.querySelector('.rail-bottom [data-page=\"usage\"]').getAttribute('aria-current')"),'page');});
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
        await click('#toggle-messages');
        await run("fixture.state.busy = true; window.dispatchEvent(new Event('focus'))");
        await wait("!document.querySelector('#new-task-busy').hidden");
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
        await click('#toggle-messages');
        await wait("!!document.querySelector('#new-task-dialog')");
        await fill('#message','新任务验证');
        await run("document.activeElement?.blur();new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))");
        await writeFile(join(output, `${width}x${height}-new-task-dialog.png`), (await win.webContents.capturePage()).toPNG());
        await click('#model-trigger');await click('#model-list [data-model="one"]');
        await click('#send');await wait("fixture.calls.some(c=>c.method==='create')");
        assert.equal(await run("fixture.calls.filter(c=>c.method==='model').length"),before,'新建任务不得回写全局默认模型');
        assert.equal(await run("fixture.calls.find(c=>c.method==='create').input.model.model"),'one');
        assert.equal(await run("fixture.model.settings.agent.model"),'two','全局默认仍保留设置页选择');
        await wait("!!document.querySelector('#page-task-space') && !!document.querySelector('#task-space-message') && !document.querySelector('#new-task-dialog')");
        assert.ok(await run("document.querySelector('.task-space__cards').getBoundingClientRect().width > 180"), '真实任务空间卡片区域必须可见');
        assert.ok(await run("document.querySelector('.task-space__agent-card .task-space__preview').getBoundingClientRect().height <= 260"), '浏览器预览不得在少量 Agent 时撑满工作区');
        await wait("!!document.querySelector('#task-space-message') && !!document.querySelector('#task-space-target')");
        if (width <= 830) {
          await pointerClick('.task-space__context-toggle');
          await wait("document.querySelector('.task-space__body')?.dataset.contextOpen==='true'");
        }
        assert.ok(await run("(()=>{const r=document.querySelector('#task-space-message').getBoundingClientRect();return r.width > 190 && r.left>=0 && r.right<=innerWidth})()"), '任务内联输入必须在窗口范围内可操作');
        if(width>830)assert.ok(await run("(()=>{const b=document.querySelector('.task-space__board').getBoundingClientRect(),c=document.querySelector('#task-space-conversation').getBoundingClientRect();return b.width>220 && c.width>=260 && b.right<=c.left+1 && c.right<=innerWidth+1})()"), '两档窗口的 Agent 画布与固定右侧对话面板应同时可见');
        else assert.ok(await run("(()=>{const b=document.querySelector('.task-space__board').getBoundingClientRect(),c=document.querySelector('#task-space-conversation').getBoundingClientRect(),d=getComputedStyle(document.querySelector('.task-space__context-backdrop'));return b.width>250 && c.width>=300 && c.right<=innerWidth+1 && getComputedStyle(document.querySelector('#task-space-conversation')).position==='absolute' && d.display!=='none'})()"), '窄窗口应使用覆盖式任务对话面板并保留 Agent 画布');
        assert.ok(await run("getComputedStyle(document.querySelector('.task-space__board')).backgroundImage.includes('radial-gradient')"), '卡片画布具有原型的浅色点阵背景');
        assert.ok(await run("document.querySelector('.rail-tasks [data-space-id]') !== null"), '左侧任务导航必须真实接通任务');
        assert.equal(await run("document.querySelector('.task-space__context-tabs')?.getAttribute('role')"), 'tablist', '任务协调切换必须具有 Tablist 语义');
        assert.equal(await run("document.querySelectorAll('.task-space__context-tabs [role=tab]').length"), 3, '对话、待办、成果均为可访问 Tab');
        await pointerClick('.task-space__context-tabs [data-state="inactive"]:last-child');
        await wait("document.querySelector('.task-space__context-tabs [data-state=active]')?.textContent==='成果'");
        assert.ok(await run("!!document.querySelector('[role=tabpanel] .task-space__results')"), '成果应属于活动 Tabpanel');
        const resultKinds = await run("[...document.querySelectorAll('.task-space__result-item h3')].map(node=>node.textContent.trim())");
        assert.equal(resultKinds.filter(text=>text.includes('最新回复')).length,1,'成果单独展示最新过程回复');
        assert.equal(resultKinds.filter(text=>text.includes('静态证据')).length,1,'成果单独展示静态证据');
        assert.equal(resultKinds.filter(text=>text.includes('已确认成果')).length,0,'新建任务不得伪造确认成果');
        await pointerClick('.task-space__context-tabs [data-state="inactive"]:first-child');
        assert.ok(await run("!!document.querySelector('#task-space-message')"), '切换 Tab 不卸载任务输入');
        await click('.task-space__agent-controls button:last-child');
        await wait("!!document.querySelector('[role=dialog] .task-space__focus-dock')");
        await wait("!!document.querySelector('[aria-label=\"Agent 浏览器观察\"]') && !!document.querySelector('[aria-label=\"Agent 事件\"]')");
        assert.equal(await run("document.querySelectorAll('#task-focus-dialog .dv-tab').length"), 4, '聚焦视图必须保留 Browser、工具日志、对话和会话信息四个页签');
        const focusGeometry = await run(`(()=>{const dialog=document.querySelector('#task-focus-dialog').getBoundingClientRect(),browser=document.querySelector('[aria-label="Agent 浏览器观察"]').getBoundingClientRect(),trace=document.querySelector('[aria-label="Agent 事件"]').getBoundingClientRect();return {width:dialog.width,height:dialog.height,browser:[browser.left,browser.top,browser.right,browser.bottom],trace:[trace.left,trace.top,trace.right,trace.bottom],overflow:document.querySelector('[aria-label="Agent 事件"]').scrollWidth>document.querySelector('[aria-label="Agent 事件"]').clientWidth+1}})()`);
        const focusWidth = width <= 550 ? width : Math.min(1160,width-38);
        const focusHeight = width <= 550 ? height : Math.min(780,height-42);
        assert.ok(Math.abs(focusGeometry.width-focusWidth)<=1 && Math.abs(focusGeometry.height-focusHeight)<=1, `聚焦窗口使用原型的尺寸边界 ${JSON.stringify(focusGeometry)}`);
        if(width>550) {
          assert.ok(focusGeometry.browser[2] <= focusGeometry.trace[0]+1 && Math.abs(focusGeometry.browser[1]-focusGeometry.trace[1])<2, '桌面 Browser 与右侧事件/会话面板应处于同一行');
        } else {
          assert.ok(focusGeometry.browser[3] <= focusGeometry.trace[1]+1, '窄屏事件面板应完整排列在 Browser 下方');
          assert.equal(focusGeometry.overflow,false,'窄屏执行事件不得横向裁切');
        }
        assert.match(await run("document.querySelector('[aria-label=\"Agent 事件\"]').textContent"), /网页截图已记录/);
        await writeFile(join(output, `${width}x${height}-agent-focus.png`), (await win.webContents.capturePage()).toPNG());
        await press('Escape');
        await wait("!document.querySelector('[role=dialog] .task-space__focus-dock')");
        await wait("document.activeElement===document.querySelector('.task-space__agent-controls button:last-child')");
        assert.equal(await run("getComputedStyle(document.activeElement).outlineColor"), 'rgb(114, 83, 236)', '返回卡片的可见焦点应遵循统一紫色主题');

        const widthButton = '.task-space__agent-header-actions button[aria-label^="加宽卡片"]';
        const newTaskCardCount = await run("document.querySelectorAll('.task-space__agent-card').length");
        assert.equal(await run(`document.querySelector('${widthButton}').disabled`), width < 1360 || newTaskCardCount < 2, '单卡任务或单列画布不得假切换宽度');
        if(width>=1360 && newTaskCardCount>=2) {
          const before = await run("document.querySelector('.task-space__agent-card').getBoundingClientRect().width");
          await click(widthButton);
          assert.ok(await run("document.querySelector('.task-space__agent-card').classList.contains('task-space__agent-card--wide')"), '卡片可以切换宽度');
          const after = await run("document.querySelector('.task-space__agent-card').getBoundingClientRect().width");
          assert.ok(after > before*1.8, `双列卡片应实际变宽 ${before} -> ${after}`);
          assert.ok(await run("(()=>{const b=document.querySelector('.task-space__board');return b.scrollWidth <= b.clientWidth+2})()"), '加宽卡片不得产生横向溢出');
          await click('.task-space__agent-header-actions button[aria-label^="恢复卡片宽度"]');
          assert.ok(await run("!document.querySelector('.task-space__agent-card').classList.contains('task-space__agent-card--wide')"), '卡片宽度可恢复');
        }
        await run("document.activeElement?.blur()");
        await run('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
        await writeFile(join(output, `${width}x${height}-new-task-space.png`), (await win.webContents.capturePage()).toPNG());
        await clickResultsDetails();
      });
      await scenario('delete-never-run',async()=>{
        await wait("!document.querySelector('#task-delete').disabled");
        await click('details:has(#task-delete) summary');
        await click('#task-delete');
        await wait("!!document.querySelector('#confirm-action-dialog')");
        await click('#confirm-action-confirm');
        await wait("!fixture.state.tasks.some(t=>t.id==='99999999-9999-4999-8999-999999999999')");
        await wait("document.querySelector('#page-task-space h1') && document.querySelectorAll('.task-space__agent-card').length>0");
        assert.notEqual(await run("document.querySelector('.rail-task-list [aria-current=\"page\"]')?.dataset.taskId"),'99999999-9999-4999-8999-999999999999','删除当前任务后安全回退到其他有效任务');
      });
      await scenario('empty-task-space',async()=>{
        await run("window.emptiedTasks=fixture.state.tasks;window.callsBeforeEmpty=fixture.calls.filter(c=>['create','send','pause','intervene'].includes(c.method)).length;fixture.state.tasks=[];window.dispatchEvent(new Event('focus'))");
        await wait("document.querySelector('#page-task-space h1')?.textContent==='从一个任务开始'");
        assert.equal(await run("document.querySelectorAll('.rail-task-list [data-space-id]').length"),0);
        assert.equal(await run("!!document.querySelector('.task-space__empty-card button')"),true,'空状态必须提供新建任务入口');
        assert.equal(await run("fixture.calls.filter(c=>['create','send','pause','intervene'].includes(c.method)).length"),await run('window.callsBeforeEmpty'),'进入空状态不得触发 Agent 执行');
      });
      await run("fixture.state.tasks=window.emptiedTasks;delete window.emptiedTasks;window.dispatchEvent(new Event('focus'))");
      await wait("document.querySelectorAll('.rail-task-list [data-space-id]').length===4 && document.querySelectorAll('.task-space__agent-card').length>0");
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
        // A successful new task now opens Task Space; open its record before testing recovery.
        await clickResultsDetails();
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
        await press('Escape');await wait("!document.querySelector('#task-dialog')");
      await wait("document.activeElement?.classList.contains('task-space__details')");
        await selectProject('');
        await run("fixture.failDetail=true");
        await click('[data-space-id="'+ids.task+'"]');
        await clickResultsDetails();
        await wait("document.querySelector('#task-read-status').textContent==='暂时无法读取任务' && !document.querySelector('#task-read-error').hidden");
        assert.equal(await run("document.querySelector('#task-delete').disabled && !document.querySelector('#task-project').textContent"),true);
        await run("fixture.failDetail=false");
        await click('#task-read-retry');
        await wait("document.querySelector('[data-shot-event]')");
        await press('Escape');await wait("!document.querySelector('#task-dialog')");
        await wait("document.activeElement.classList.contains('task-space__details')");
        await click('.task-space__details');
        await wait("document.querySelector('[data-shot-event]')");
      });
      await scenario('reply-is-not-a-confirmed-result',async()=>{
        await press('Escape');
        await wait("!document.querySelector('#task-dialog')");
        await wait("document.activeElement?.classList.contains('task-space__details')");
        await selectProject('');
        await openTaskDetails(ids.task2);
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
        await wait("!document.querySelector('#task-dialog')");
        await wait("document.activeElement?.classList.contains('task-space__details')");
        await openTaskDetails(ids.task3);
        await wait("!document.querySelector('#task-pause').hidden");
        await click('#task-pause');
        await wait("!!document.querySelector('#intervention-dialog')");
        await fill('#intervention-text', '保留调整草稿');
        await click('#intervention-dialog .dialog-actions [data-close]');
        await press('Escape');
        await wait("!document.querySelector('#task-dialog')");
        await wait("document.activeElement?.classList.contains('task-space__details')");
        await openTaskDetails(ids.task3);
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
        await wait("!!document.querySelector('#intervention-dialog')");
        assert.equal(await run("document.querySelector('#intervention-text').value"), '保留调整草稿');
        await click('#intervention-submit');
        await wait("fixture.calls.some(c=>c.method==='intervene' && c.input.text==='保留调整草稿')");
        assert.equal(await run("fixture.calls.filter(c=>c.method==='pause').length"), 1);
      });
      await scenario('late-pause-after-reopen', async () => {
        await press('Escape');
        await wait("!document.querySelector('#task-dialog')");
        await wait("document.activeElement?.classList.contains('task-space__details')");
        await openTaskDetails(ids.task4);
        await wait("!document.querySelector('#task-pause').hidden");
        await run("fixture.holdPause=true");
        await click('#task-pause');
        await wait('typeof fixture.releasePause==="function"');
        await press('Escape');
        await wait("!document.querySelector('#task-dialog')");
        await click('.task-space__details');
        await wait("!!document.querySelector('#task-dialog')");
        await wait("document.querySelector('#task-state').textContent==='运行中'");
        await run('fixture.releasePause()');
        await wait("document.querySelector('#task-pause').textContent==='调整并继续' && !document.querySelector('#task-pause').disabled");
        assert.ok(await run("!document.querySelector('#intervention-dialog')"));
      });
    } finally {win.destroy();}
  }
  console.log('GROUP_WORKSPACE_UI_RESULT '+JSON.stringify(results));app.quit();
}
void main().catch(error=>{console.error(error);app.exit(1);});
