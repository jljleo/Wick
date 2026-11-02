// Real production renderer in Electron with a synthetic, strict-API boundary.
import { app, BrowserWindow } from 'electron';
import { build } from 'esbuild';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import assert from 'node:assert/strict';

const root = fileURLToPath(new URL('../../', import.meta.url));
const directory = process.argv[2];
const output = join(root, 'work/task-workspace-ui');
app.setPath('userData', join(directory, 'profile'));
if (process.platform === 'darwin') app.setActivationPolicy('prohibited');
app.on('window-all-closed', () => {});
const ids = {
  project: '11111111-1111-4111-8111-111111111111',
  project2: '22222222-2222-4222-8222-222222222222',
  task: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  task2: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  session: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
  session2: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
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
latestRun:status==='succeeded'?{id:'ffffffff-ffff-4fff-8fff-ffffffffffff',status:'succeeded',result:'工作已完成'}:null,
participants:[{sessionId,definitionId:ids.general,name:'通用 Agent',role:'general',toolIds:['repository','browser','delegate'],skillIds:['planning'],status:status==='running'?'running':status==='idle'?'idle':'exited',action:'执行信息',error:null,model}],
pending,usage:null};}
window.fixture={
  ids, calls:[], reads:0, failRead:false, failUsage:false, holdUsage:false, usageRelease:null, holdSend:false,sendRelease:null,failSend:false,holdTaskId:'',resolveHeldTask:null,
  state: {projects:[{id:ids.project,name:'市场调研',path:'/synthetic/market',createdAt:at,busy:false},
    {id:ids.project2,name:'CodeLead',path:'/synthetic/code',createdAt:at,busy:false}],
    agents:[agent(ids.general,'通用 Agent','general',['repository','browser','delegate']),agent(ids.manager,'Manager','manager',['delegate']),agent(ids.research,'Research','specialist',['repository'])],
    skills:[{id:'planning',name:'任务规划',description:'根据目标整理方案'}],
    busy:false,tasks:[task(ids.task,ids.project,ids.session,'价格调研 <img src=x onerror=alert(1)>','waiting',[{sessionId:ids.session,agentName:'通用 Agent',request:{requestId:ids.request,kind:'input',prompt:'公开资料范围？',options:[]},plan:null}]),
      task(ids.task2,ids.project2,ids.session2,'代码审阅','succeeded')]},
  sessions:{}, model:{settings:{version:3,agent:model,timeoutMinutes:5,maxTurns:16},catalog:[{id:'fixture',name:'合成供应商',configured:true,authTypes:['api_key'],models:[{id:'one',name:'合成模型',thinkingLevels:['medium','high']},{id:'two',name:'候选模型',thinkingLevels:['low','medium']}]}],locked:false,configurationLocked:false,available:true,auth:{state:'idle'},authProvider:null},
  detail(id) { const task=this.state.tasks.find(t=>t.id===id); if(!task)throw new Error('找不到任务');
    return { task:structuredClone(task),messages:[{id:'msg-1',sessionId:task.primarySessionId,agentName:'通用 Agent',senderName:null,role:'assistant',text:'已核对页面信息 <script>alert(1)</script>',at,runId:null}],
    events:[{id:1,projectId:task.projectId,agentId:task.primarySessionId,runId:null,at,kind:'browser',text:'网页截图已记录',exitCode:null,browser:{screenshots:['shot.png']}}],
    runs:[]};}
};
window.goallead={
  getWorkspace:async()=>{fixture.reads++;if(fixture.failRead)throw new Error('读取工作区失败');return structuredClone(fixture.state)},
  getTask:async({taskId})=>{if(taskId===fixture.holdTaskId)await new Promise(resolve=>fixture.resolveHeldTask=resolve);return fixture.detail(taskId)},
  getUsage:async input=>{if(fixture.failUsage)throw new Error('读取用量失败');fixture.calls.push({method:'usage',input});if(fixture.holdUsage && input.timeZone)await new Promise(resolve=>fixture.usageRelease=resolve);return {entries:2,totals:{input:50,output:30,cacheRead:20,cacheWrite:0,totalTokens:100},byDay:[{date:'2026-11-02',totals:{input:50,output:30,cacheRead:20,cacheWrite:0,totalTokens:100}}],byTask:[{taskId:ids.task,projectId:ids.project,title:'价格调研',available:true,totals:{input:50,output:30,cacheRead:20,cacheWrite:0,totalTokens:100}}],byAgent:[{definitionId:ids.general,name:'通用 Agent',totals:{input:50,output:30,cacheRead:20,cacheWrite:0,totalTokens:100}}],byModel:[{provider:'fixture',model:'one',totals:{input:50,output:30,cacheRead:20,cacheWrite:0,totalTokens:100}}]};},
  getAgentState:async()=>structuredClone(fixture.model),
  createTask:async input=>{fixture.calls.push({method:'create',input});const id='99999999-9999-4999-8999-999999999999';fixture.state.tasks.push(task(id,input.projectId,'99999999-9999-4999-8999-888888888888',input.title,'idle'));return structuredClone(fixture.state.tasks.at(-1));},
  sendTaskMessage:async input=>{fixture.calls.push({method:'send',input});if(fixture.holdSend)await new Promise(resolve=>fixture.sendRelease=resolve);if(fixture.failSend)throw Error('合成发送失败');return {runId:'11111111-2222-4333-8444-555555555555'};},
  respondToTaskRequest:async input=>{fixture.calls.push({method:'answer',input});fixture.state.tasks.find(t=>t.id===input.taskId).pending=[];},
  respondToTaskPlan:async input=>{fixture.calls.push({method:'plan',input});fixture.state.tasks.find(t=>t.id===input.taskId).pending=[];},
  addTaskAgent:async input=>{fixture.calls.push({method:'join',input});const selected=fixture.state.agents.find(a=>a.id===input.definitionId),target=fixture.state.tasks.find(t=>t.id===input.taskId);target.participants.push({sessionId:'abababab-abab-4bab-8bab-abababababab',definitionId:selected.id,name:selected.name,role:selected.role,toolIds:selected.toolIds,skillIds:selected.skillIds,status:'exited',action:'待命',error:null,model});return structuredClone(target);},
  pauseTask:async input=>{fixture.calls.push({method:'pause',input});const t=fixture.state.tasks.find(t=>t.id===input.taskId);t.status='paused';return t;},
  exitTask:async()=>{},
  deleteTask:async({taskId})=>{fixture.state.tasks=fixture.state.tasks.filter(t=>t.id!==taskId);},
  interveneTask:async()=>({runId:'11111111-2222-4333-8444-555555555555'}),
  getTaskScreenshot:async()=> 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/v3QAAAAASUVORK5CYII=',
  saveAgentDefinition:async input=>{fixture.calls.push({method:'definition',input});return {};},
  archiveAgentDefinition:async()=>{},
  chooseProjectDirectory:async()=>null,addProject:async()=>{},deleteProject:async()=>{},
  selectModel:async input=>{fixture.calls.push({method:'model',input});fixture.model.settings=input;return structuredClone(fixture.model)},
  refreshProviders:async()=>structuredClone(fixture.model),
  connectProvider:async()=>structuredClone(fixture.model),
  disconnectProvider:async()=>structuredClone(fixture.model),
};
window.confirm = () => true; // test-only consent to exercise deletion
window.rendererErrors=[];window.addEventListener('error',event=>rendererErrors.push(event.message));window.addEventListener('unhandledrejection',event=>rendererErrors.push(String(event.reason)));
`;

async function main() {
  await app.whenReady();
  await mkdir(output, { recursive:true });
  const html = (await readFile(join(root,'web/index.html'),'utf8'))
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/g,'').replace(/<link\b[^>]*>/g,'')
    .replace('</head>', '<style>' + await readFile(join(root,'web/style.css'),'utf8') + '</style></head>');
  const htmlPath = join(directory,'fixture.html');await writeFile(htmlPath,html);
  const bundle = await build({ entryPoints:[join(root,'web/task-workspace.js')],bundle:true,write:false,format:'esm',
    plugins:[{name:'web-root',setup(builder){builder.onResolve({filter:/^\//},args=>args.path.startsWith(root) ? undefined : ({path:join(root,'web',args.path)}));}}] });
  const results=[];
  for (const [width,height] of [[1500,960],[1024,720]]) {
    const win = new BrowserWindow({width,height,useContentSize:true,show:false,webPreferences:{contextIsolation:true,nodeIntegration:false,sandbox:true,backgroundThrottling:false}});
    win.webContents.session.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*','ws://*/*','wss://*/*']},(_details,callback)=>callback({cancel:true}));
    try {
      await win.loadFile(htmlPath);
      const run = code=>win.webContents.executeJavaScript(code);
      const wait = async expression => {const end=Date.now()+4500;while(Date.now()<end){if(await run(expression))return;await new Promise(resolve=>setTimeout(resolve,35));}throw new Error('未达到预期：'+expression+' '+JSON.stringify(await run('({error:document.querySelector("#app-error")?.textContent,rendererErrors})')));};
      const click = async selector => {await run(`(()=>{const el=document.querySelector(${JSON.stringify(selector)});if(!el)throw new Error('控件不存在: '+${JSON.stringify(selector)});el.click()})()`);};
      const fill = async (selector,value) => {await run(`(()=>{const el=document.querySelector(${JSON.stringify(selector)});el.value=${JSON.stringify(value)};el.dispatchEvent(new Event('input',{bubbles:true}));})()`);};
      const scenario = async (name,check) => {
        await check();
        const errors = await run('rendererErrors');
        assert.deepEqual(errors,[],name);
        const geometry=await run('({x:document.documentElement.scrollWidth,w:innerWidth,dialog:[...document.querySelectorAll("dialog[open]")].map(d=>({left:d.getBoundingClientRect().left,right:d.getBoundingClientRect().right}))})');
        assert.ok(geometry.x<=geometry.w+1, `${name} window overflow ${JSON.stringify(geometry)}`);
        for(const d of geometry.dialog)assert.ok(d.left>=0&&d.right<=geometry.w+1,`${name} dialog overflow`);
        const path=join(output,`${width}x${height}-${name}.png`);
        await writeFile(path,(await win.webContents.capturePage()).toPNG());
        results.push({width,height,name,screenshots:[path],rendererErrors:errors});
      };
      await run(mock);
      await run(`(async()=>{${bundle.outputFiles[0].text}})()`);
      await wait("document.querySelector('#home-summary').textContent.includes('需要你处理')");
      await scenario('home',async()=>{
        assert.match(await run("document.querySelector('#home-pending').textContent"),/价格调研/);
        assert.equal(await run("document.querySelectorAll('.rail nav svg path,.rail nav svg rect,.rail nav svg circle').length >= 4"),true,
          'navigation must mount actual SVG path elements');
        assert.equal(await run("document.querySelector('.rail .brand').getBoundingClientRect().width <= document.querySelector('.rail').getBoundingClientRect().width"),true);
      });
      await scenario('escaped',async()=>{assert.equal(await run("document.querySelectorAll('#home-pending img,#home-pending script').length"),0);});
      await scenario('project-filter',async()=>{await run("document.querySelector('#project-filter').value=ids.project2;document.querySelector('#project-filter').dispatchEvent(new Event('change'))");await wait("!document.querySelector('#home-pending').textContent.includes('价格调研')");});
      await scenario('task-list',async()=>{await click('[data-page="tasks"]');await wait("document.querySelector('#page-tasks').hidden===false");});
      await scenario('task-detail',async()=>{await run("document.querySelector('#project-filter').value='';document.querySelector('#project-filter').dispatchEvent(new Event('change'))");await click('[data-task-id="'+ids.task+'"]');await wait("document.querySelector('#task-dialog').open");assert.match(await run("document.querySelector('#task-messages').textContent"),/已核对/);});
      await scenario('task-pending',async()=>{assert.match(await run("document.querySelector('#task-pending').textContent"),/公开资料范围/);});
      await scenario('pending-poll-draft',async()=>{await fill('#task-pending textarea','仅公开来源');await run('window.dispatchEvent(new Event("focus"))');await wait("document.querySelector('#task-pending textarea').value==='仅公开来源'");});

      await scenario('task-screenshot',async()=>{await click('#task-screenshots [data-shot-event]');await wait("document.querySelector('#task-screenshots img')!==null");});
      await scenario('task-answer',async()=>{await fill('#task-pending textarea','仅官方网站');await click('#task-pending [data-answer-submit]');await wait("document.querySelector('#local-execution-dialog').open || fixture.calls.some(c=>c.method==='answer')");if(await run("document.querySelector('#local-execution-dialog').open")) await click('#accept-local-execution');await wait("fixture.calls.some(c=>c.method==='answer')");});
      await scenario('task-message',async()=>{await fill('#task-message','补充说明');await click('#task-send');await wait("fixture.calls.some(c=>c.method==='send')");});
      await scenario('draft-per-task',async()=>{
        await fill('#task-message','A 任务草稿');
        await click('#task-dialog [data-close="task-dialog"]');
        await click('[data-task-id="'+ids.task2+'"]');await wait("document.querySelector('#task-title').textContent==='代码审阅'");
        await fill('#task-message','B 任务草稿');
        await click('#task-dialog [data-close="task-dialog"]');
        await click('[data-task-id="'+ids.task+'"]');await wait("document.querySelector('#task-title').textContent.includes('价格调研')");
        assert.equal(await run("document.querySelector('#task-message').value"),'A 任务草稿');
        await click('#task-dialog [data-close="task-dialog"]');
        await click('[data-task-id="'+ids.task2+'"]');await wait("document.querySelector('#task-title').textContent==='代码审阅'");
        assert.equal(await run("document.querySelector('#task-message').value"),'B 任务草稿');
      });
      await scenario('late-send-isolated',async()=>{
        await click('#task-dialog [data-close="task-dialog"]');
        await click('[data-task-id="'+ids.task+'"]');await wait("document.querySelector('#task-title').textContent.includes('价格调研')");
        await run('fixture.holdSend=true');
        await fill('#task-message','等待发送结果');await click('#task-send');await wait('!!fixture.sendRelease');
        await click('#task-dialog [data-close="task-dialog"]');
        await click('[data-task-id="'+ids.task2+'"]');await wait("document.querySelector('#task-title').textContent==='代码审阅'");
        assert.equal(await run("document.querySelector('#task-message').value"),'B 任务草稿');
        await run('fixture.sendRelease();fixture.holdSend=false');
        await run('new Promise(resolve=>setTimeout(resolve,80))');
        assert.equal(await run("document.querySelector('#task-message').value"),'B 任务草稿');
      });
      await scenario('join-agent',async()=>{
        await click('#task-dialog [data-close="task-dialog"]');
        await click('[data-task-id="'+ids.task+'"]');await wait("document.querySelector('#task-title').textContent.includes('价格调研')");
        await run('document.querySelector("#task-add-agent").value=ids.research;document.querySelector("#task-add-agent").dispatchEvent(new Event("change"))');
        await click('#task-join');await wait('fixture.calls.some(c=>c.method==="join")');
        await wait("document.querySelector('#task-target').options.length===2");
        await run('document.querySelector("#task-target").selectedIndex=1;document.querySelector("#task-target").dispatchEvent(new Event("change"))');
        await fill('#task-message','Research 草稿');
        await run('document.querySelector("#task-target").selectedIndex=0;document.querySelector("#task-target").dispatchEvent(new Event("change"))');
        assert.equal(await run("document.querySelector('#task-message').value"),'');
        await run('document.querySelector("#task-target").selectedIndex=1;document.querySelector("#task-target").dispatchEvent(new Event("change"))');
        assert.equal(await run("document.querySelector('#task-message').value"),'Research 草稿');
      });

      await scenario('agent-list',async()=>{await click('#task-dialog [data-close="task-dialog"]');await click('[data-page="agents"]');assert.match(await run("document.querySelector('#definition-list').textContent"),/Research/);});
      await scenario('agent-config',async()=>{await click('[data-definition-edit="'+ids.research+'"]');await wait("document.querySelector('#definition-dialog').open");});
      await scenario('agent-disconnected-model-preserved',async()=>{
        await click('#definition-dialog [data-close="definition-dialog"]');
        await run("fixture.state.agents.find(a=>a.id===ids.research).model={provider:'disconnected',model:'keep-me',thinkingLevel:'high'};window.dispatchEvent(new Event('focus'))");
        await wait("document.querySelector('#definition-list').textContent.includes('Research')");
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
        await run("(()=>{const input=document.querySelector('#agent-model-select-options input');input.value='合成模型';input.dispatchEvent(new Event('input',{bubbles:true}));input.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true,isComposing:true,keyCode:229}));})()");
        assert.equal(await run("fixture.calls.filter(c=>c.method==='model').length"),before);
      });

      await scenario('usage',async()=>{await click('#close-settings');await click('[data-page="usage"]');await wait("document.querySelector('#usage-content').textContent.includes('100')");});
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
      await scenario('new-task',async()=>{await click('#toggle-messages');await fill('#message','新任务验证');await click('#send');await wait("fixture.calls.some(c=>c.method==='create')");});
      await scenario('delete-never-run',async()=>{
        await click('#new-task-dialog [data-close="new-task-dialog"]');
        await click('[data-page="tasks"]');
        await click('[data-task-id="99999999-9999-4999-8999-999999999999"]');
        await wait("document.querySelector('#task-dialog').open");
        assert.equal(await run("document.querySelector('#task-delete').disabled"),false,'从未运行的任务应允许删除');
        await click('#task-delete');
        await wait("!fixture.state.tasks.some(t=>t.id==='99999999-9999-4999-8999-999999999999')");
      });
      await scenario('new-task-uses-independent-model-readiness',async()=>{
        await run("fixture.savedDefaultModel=structuredClone(fixture.model.settings.agent);fixture.model.settings.agent={provider:'disconnected',model:'not-available',thinkingLevel:'medium'};fixture.state.agents.find(a=>a.id===ids.general).model={provider:'fixture',model:'one',thinkingLevel:'high'};window.dispatchEvent(new Event('focus'))");
        await new Promise(resolve=>setTimeout(resolve,140));
        const previous = await run("fixture.calls.filter(c=>c.method==='create').length");
        await click('#toggle-messages');await fill('#message','独立 Agent 模型可用');await click('#send');
        await wait("fixture.calls.filter(c=>c.method==='create').length > "+previous);
        await run("fixture.model.settings.agent=fixture.savedDefaultModel;fixture.state.agents.find(a=>a.id===ids.general).model=null;window.dispatchEvent(new Event('focus'))");
      });
      await scenario('new-task-rejects-unavailable-independent-model',async()=>{
        await run("fixture.state.agents.find(a=>a.id===ids.general).model={provider:'disconnected',model:'missing',thinkingLevel:'medium'};window.dispatchEvent(new Event('focus'))");
        await new Promise(resolve=>setTimeout(resolve,140));
        const previous = await run("fixture.calls.filter(c=>c.method==='create').length");
        await click('#toggle-messages');await fill('#message','独立模型未连接');await click('#send');
        await wait("!document.querySelector('#new-task-error').hidden");
        assert.equal(await run("fixture.calls.filter(c=>c.method==='create').length"),previous);
        await click('#new-task-dialog [data-close="new-task-dialog"]');
        await run("fixture.state.agents.find(a=>a.id===ids.general).model=null;window.dispatchEvent(new Event('focus'))");
      });
      await scenario('refresh-error',async()=>{await run("fixture.failRead=true;window.dispatchEvent(new Event('focus'))");await new Promise(resolve=>setTimeout(resolve,1700));assert.match(await run("document.querySelector('#app-error').textContent"),/读取工作区失败/);});
    } finally {win.destroy();}
  }
  console.log('GROUP_WORKSPACE_UI_RESULT '+JSON.stringify(results));app.quit();
}
void main().catch(error=>{console.error(error);app.exit(1);});
