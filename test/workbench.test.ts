import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Store } from '../src/store.ts';
import { projectId,runId } from '../src/domain.ts';
import { FakeRuntime,fixture,tick,waitForAbort } from './agent-fixture.ts';


test('删除已退出任务会原子清理本任务记录，保留项目及其他任务', async () => {
  const f=await fixture(new FakeRuntime(async turn=>{turn.onEvent({kind:'message',text:'可追溯事件',exitCode:null});return {text:'已完成'};}));
  try {
    const spare=f.lead.createAgent({id:f.project.id,title:'保留的任务'});
    f.lead.sendMessage({id:f.project.id,agentId:f.agent.id,text:'待清理消息'});
    await f.lead.wait(f.agent.id);
    assert.throws(()=>f.lead.deleteAgent(f.project.id,f.agent.id),/退出|进程|正在/);
    await f.lead.exitAgent(f.project.id,f.agent.id);
    assert.ok(f.lead.events(f.project.id,0).some(e=>e.agentId===f.agent.id));
    assert.ok(f.lead.inspect(f.project.id).conversation.some(m=>m.taskId===f.agent.id));
    assert.throws(()=>f.lead.deleteAgent(projectId.parse(randomUUID()),spare.id),/找不到/);
    f.lead.deleteAgent(f.project.id,f.agent.id);
    assert.equal(f.lead.inspect(f.project.id).tasks.some(t=>t.id===f.agent.id),false);
    assert.equal(f.lead.inspect(f.project.id).tasks.some(t=>t.id===spare.id),true);
    assert.equal(f.lead.inspect(f.project.id).conversation.some(m=>m.taskId===f.agent.id),false);
    assert.equal(f.lead.events(f.project.id,0).some(e=>e.agentId===f.agent.id),false);
    assert.throws(()=>f.lead.detail(f.project.id,f.agent.id),/找不到/);
    const reopened=new Store(f.db);
    try {
      assert.equal(reopened.agents.list(f.project.id).length,1);
      assert.equal(reopened.agents.get(f.project.id,spare.id).id,spare.id);
    } finally { reopened.close(); }
  } finally { await f.close(); }
});

test('执行中与未确认的任务进程禁止删除，不能绕过执行门禁',async()=>{
  const f=await fixture(new FakeRuntime(turn=>waitForAbort(turn.signal)));
  try{
    f.lead.sendMessage({id:f.project.id,agentId:f.agent.id,text:'执行中'});await tick();
    assert.throws(()=>f.lead.deleteAgent(f.project.id,f.agent.id),/退出|停止|进程|运行/);
    assert.ok(f.lead.inspect(f.project.id).tasks.some(t=>t.id===f.agent.id));
    f.lead.cancel(f.project.id,f.agent.id);await f.lead.wait(f.agent.id);
    assert.throws(()=>f.lead.deleteAgent(f.project.id,f.agent.id),/退出|进程/);
    await f.lead.exitAgent(f.project.id,f.agent.id);
    f.lead.deleteAgent(f.project.id,f.agent.id);
    assert.equal(f.lead.inspect(f.project.id).tasks.length,0);
  }finally{await f.close();}
});
test('同一 Agent 多轮复用进程、落库独立会话及事件，重开仍保留',async()=>{
 const f=await fixture(new FakeRuntime(async turn=>{turn.onEvent({kind:'message',text:'片段',exitCode:null});return {text:`回复：${turn.text}`};}));
 try{
  const first=f.lead.sendMessage({id:f.project.id,agentId:f.agent.id,text:'第一条'});assert.equal(f.lead.projectBusy(f.project.id),true);await f.lead.wait(f.agent.id);
  const pid=f.lead.detail(f.project.id,f.agent.id).agent.pid;
  f.lead.sendMessage({id:f.project.id,agentId:f.agent.id,text:'第二条'});await f.lead.wait(f.agent.id);
  assert.equal(f.runtime.opens.length,1);assert.equal(f.lead.detail(f.project.id,f.agent.id).agent.pid,pid);
  assert.equal(f.lead.projectBusy(f.project.id),false);assert.equal(f.lead.isBusy(),true);
  assert.deepEqual(f.lead.detail(f.project.id,f.agent.id).messages.map(m=>m.role),['user','assistant','user','assistant']);
  assert.ok(f.lead.events(f.project.id,0).some(e=>e.runId===first.id&&e.agentId===f.agent.id&&e.text==='片段'));
  const other=f.lead.createAgent({id:f.project.id,title:'独立会话'});assert.deepEqual(f.lead.detail(f.project.id,other.id).messages,[]);
  const reopened=new Store(f.db);try{assert.equal(reopened.agents.messages(f.project.id,f.agent.id).at(-1)?.text,'回复：第二条');}finally{reopened.close();}
 }finally{await f.close();}
});

test('单实际执行时拒绝并行和同 Agent 重复，正常运行不阻止删除其他空闲项目',async()=>{
 const releases=new Map<string,()=>void>();const f=await fixture(new FakeRuntime(async(turn,agent)=>new Promise((resolve,reject)=>{releases.set(agent.agentId,()=>resolve({text:'完成'}));turn.signal.addEventListener('abort',()=>reject(Error('aborted')),{once:true});})));
 try{
  const b=f.lead.createAgent({id:f.project.id,title:'B'});const spare=join(f.root,'spare');await mkdir(spare);const idle=await f.lead.addProject({path:spare});
  f.lead.sendMessage({id:f.project.id,agentId:f.agent.id,text:'A'});
  assert.throws(()=>f.lead.sendMessage({id:f.project.id,agentId:b.id,text:'B'}),/另一项任务/);
  assert.throws(()=>f.lead.sendMessage({id:f.project.id,agentId:f.agent.id,text:'重复'}),/正在处理/);
  assert.throws(()=>f.lead.deleteProject(f.project.id),/先退出/);f.lead.deleteProject(idle.id);await tick();assert.equal(releases.size,1);
  releases.get(f.agent.id)!();await f.lead.wait(f.agent.id);
  f.lead.sendMessage({id:f.project.id,agentId:b.id,text:'B'});await tick();releases.get(b.id)!();await f.lead.wait(b.id);
  assert.notEqual(f.lead.detail(f.project.id,f.agent.id).agent.pid,f.lead.detail(f.project.id,b.id).agent.pid);
 }finally{await f.close();}
});

test('停止当前请求后保留进程，同一 Agent 可继续发送',async()=>{
 let calls=0;const f=await fixture(new FakeRuntime(async turn=>{if(++calls===1)return waitForAbort(turn.signal);return {text:'继续成功'};}));
 try{
  f.lead.sendMessage({id:f.project.id,agentId:f.agent.id,text:'长任务'});await tick();const pid=f.lead.detail(f.project.id,f.agent.id).agent.pid;
  f.lead.cancel(f.project.id,f.agent.id);await f.lead.wait(f.agent.id);assert.equal(f.lead.detail(f.project.id,f.agent.id).runs[0]?.status,'cancelled');
  assert.throws(()=>f.lead.cancel(f.project.id,f.agent.id),/没有可停止/);
  f.lead.sendMessage({id:f.project.id,agentId:f.agent.id,text:'下一条'});await f.lead.wait(f.agent.id);
  assert.equal(f.lead.detail(f.project.id,f.agent.id).messages.at(-1)?.text,'继续成功');assert.equal(f.lead.detail(f.project.id,f.agent.id).agent.pid,pid);assert.equal(f.runtime.opens.length,1);
 }finally{await f.close();}
});

test('退出后重启保持 Agent ID 和 sessionFile，同时获得新进程',async()=>{
 const f=await fixture();try{
  await f.lead.startAgent(f.project.id,f.agent.id);const before=f.store.agents.get(f.project.id,f.agent.id);
  await f.lead.exitAgent(f.project.id,f.agent.id);assert.equal(f.lead.detail(f.project.id,f.agent.id).agent.status,'exited');assert.equal(f.lead.detail(f.project.id,f.agent.id).agent.exitReason,'manual');
  await f.lead.startAgent(f.project.id,f.agent.id);const after=f.store.agents.get(f.project.id,f.agent.id);
  assert.equal(after.id,before.id);assert.equal(after.sessionFile,before.sessionFile);assert.notEqual(after.pid,before.pid);assert.equal(after.generation,2);assert.equal(f.runtime.opens[1]?.sessionFile,before.sessionFile);
 }finally{await f.close();}
});

test('空闲自动退出，活动请求不被空闲计时器结束',async()=>{
 const f=await fixture(new FakeRuntime(turn=>waitForAbort(turn.signal)),30);try{
  f.lead.sendMessage({id:f.project.id,agentId:f.agent.id,text:'长请求'});await new Promise(r=>setTimeout(r,70));assert.equal(f.runtime.closes.length,0);
  f.lead.cancel(f.project.id,f.agent.id);await f.lead.wait(f.agent.id);await new Promise(r=>setTimeout(r,70));
  assert.equal(f.lead.detail(f.project.id,f.agent.id).agent.status,'exited');assert.equal(f.lead.detail(f.project.id,f.agent.id).agent.exitReason,'idle');
 }finally{await f.close();}
});

test('启动异常和 ready 拒绝均可观察，失败不伪造进程可用',async()=>{
 for(const mode of ['open','ready']){const runtime=new FakeRuntime();if(mode==='open')runtime.failOpen=Error('创建失败');else runtime.failReady=Error('恢复文件损坏');const f=await fixture(runtime);try{
  await assert.rejects(f.lead.startAgent(f.project.id,f.agent.id),mode==='open'?/创建失败/:/恢复文件损坏/);
  const agent=f.lead.detail(f.project.id,f.agent.id).agent;assert.equal(agent.pid,null);assert.equal(agent.status,'failed');assert.match(agent.error??'',mode==='open'?/创建失败/:/恢复文件损坏/);
 }finally{await f.close();}}
});

test('请求失败保存系统消息，退出前禁止删除，退出后原子删除 Agent 消息和事件',async()=>{
 const f=await fixture(new FakeRuntime(async()=>{throw Error('模型额度不足');}));try{
  await assert.rejects(f.lead.addProject({path:f.repo}),/已经添加/);f.lead.sendMessage({id:f.project.id,agentId:f.agent.id,text:'你好'});await f.lead.wait(f.agent.id);
  const detail=f.lead.detail(f.project.id,f.agent.id);assert.equal(detail.runs[0]?.status,'failed');assert.equal(detail.messages.at(-1)?.role,'system');assert.match(detail.messages.at(-1)?.text??'',/模型额度不足/);
  assert.throws(()=>f.lead.deleteProject(f.project.id),/先退出/);await f.lead.exitAgent(f.project.id,f.agent.id);f.lead.deleteProject(f.project.id);assert.deepEqual(f.lead.list(),[]);
  const reopened=new Store(f.db);try{assert.deepEqual(reopened.agents.all(),[]);}finally{reopened.close();}
 }finally{await f.close();}
});

test('BUG-0058：恢复无法确认身份的 PID 时保留记录、运行门禁且不终止无关进程',async()=>{
 const f=await fixture();try{
  const pending=f.store.agents.startTurn(f.project.id,f.agent.id,'中断请求',null);
  f.store.agents.save({...f.store.agents.get(f.project.id,f.agent.id),pid:process.pid});await f.lead.recover();
  assert.equal(f.store.agents.get(f.project.id,f.agent.id).pid,process.pid);assert.equal(f.store.agents.runs(f.project.id,f.agent.id).find(r=>r.id===pending.id)?.status,'interrupted');
    assert.equal(f.lead.isBusy(),true);
  await assert.rejects(f.lead.startAgent(f.project.id,f.agent.id),/旧执行进程/);
  assert.throws(()=>f.lead.createAgent({id:f.project.id,title:'不能启动'}),/旧执行进程/);assert.throws(()=>f.lead.deleteProject(f.project.id),/先退出/);
  process.kill(process.pid,0);
 }finally{f.store.agents.save({...f.store.agents.get(f.project.id,f.agent.id),pid:null});await f.close();}
});

test('BUG-0058：恢复未确认的遗留 Run 后仍保留 PID 和全局运行门禁',async()=>{
 const f=await fixture();try{
  const id=runId.parse(randomUUID());
  f.store.pushRun({id,projectId:f.project.id,kind:'manager',status:'running',pid:process.pid,startedAt:new Date().toISOString(),finishedAt:null,error:null});
  await f.lead.recover();
  const recovered=f.store.activeRuns().find(run=>run.id===id);
  assert.equal(recovered?.status,'interrupted');assert.equal(recovered?.pid,process.pid);assert.equal(f.lead.isBusy(),true);
  assert.throws(()=>f.lead.createAgent({id:f.project.id,title:'未确认 Run 不得放行'}),/旧执行进程/);
  process.kill(process.pid,0);
 }finally{await f.close();}
});

test('BUG-0073：恢复状态与保留 PID 在同一更新中落库，中途崩溃不解禁',async()=>{
 const f=await fixture();try{
  const id=runId.parse(randomUUID());
  f.store.pushRun({id,projectId:f.project.id,kind:'manager',status:'running',pid:process.pid,startedAt:new Date().toISOString(),finishedAt:null,error:null});
  const finish=f.store.finishRun.bind(f.store);
  f.store.finishRun=(run,status,error,...rest)=>{Reflect.apply(finish,null,[run,status,error,...rest]);throw Error('合成恢复崩溃');};
  await assert.rejects(f.lead.recover(),/合成恢复崩溃/);
  const recovered=f.store.activeRuns().find(run=>run.id===id);
  assert.equal(recovered?.status,'interrupted');assert.equal(recovered?.pid,process.pid);
  assert.throws(()=>f.lead.createAgent({id:f.project.id,title:'恢复崩溃后仍不得放行'}),/旧执行进程/);
  process.kill(process.pid,0);
 }finally{await f.close();}
});

test('BUG-0041：未确认历史运行仍阻止所有项目新运行与删除',async()=>{
 const f=await fixture();try{
  f.store.pushRun({id:runId.parse(randomUUID()),projectId:f.project.id,kind:'manager',status:'interrupted',pid:process.pid,startedAt:new Date().toISOString(),finishedAt:null,error:null});
  const other=await f.lead.addProject({path:f.root});assert.throws(()=>f.lead.createAgent({id:other.id,title:'拒绝'}),/旧执行进程/);assert.throws(()=>f.lead.deleteProject(other.id),/旧执行进程/);
 }finally{await f.close();}
});

test('旧版数据库整库重建为新架构，不迁移旧数据', async () => {
  const root = await mkdtemp(join(tmpdir(), 'goallead-wipe-'));
  const db = join(root, 'state.sqlite');
  try {
    const { DatabaseSync } = await import('node:sqlite');
    const legacy = new DatabaseSync(db);
    // 与生产旧库一致：子表带外键且有残留行；父表先删会在 foreign_keys=ON 下失败。
    legacy.exec(`PRAGMA foreign_keys=ON;
      CREATE TABLE projects(id TEXT PRIMARY KEY,path TEXT UNIQUE NOT NULL,data TEXT NOT NULL);
      CREATE TABLE repositories(id TEXT PRIMARY KEY,project_id TEXT NOT NULL UNIQUE,data TEXT NOT NULL,FOREIGN KEY(project_id) REFERENCES projects(id));
      CREATE TABLE workspaces(id TEXT PRIMARY KEY,project_id TEXT NOT NULL,repository_id TEXT NOT NULL,path TEXT NOT NULL UNIQUE,data TEXT NOT NULL,FOREIGN KEY(project_id) REFERENCES projects(id),FOREIGN KEY(repository_id) REFERENCES repositories(id));
      CREATE TABLE sessions(id TEXT PRIMARY KEY,workspace_id TEXT NOT NULL,data TEXT NOT NULL,FOREIGN KEY(workspace_id) REFERENCES workspaces(id));
      CREATE TABLE events(id INTEGER PRIMARY KEY AUTOINCREMENT,project_id TEXT NOT NULL,run_id TEXT NOT NULL,at TEXT NOT NULL,data TEXT NOT NULL,session_id TEXT,FOREIGN KEY(project_id) REFERENCES projects(id));
      PRAGMA user_version=2;`);
    legacy.prepare('INSERT INTO projects VALUES(?,?,?)').run('9b1d9f24-6d2f-4f8e-9c3a-2f5b8a1c0d11', '/tmp/legacy', '{}');
    legacy.prepare('INSERT INTO repositories VALUES(?,?,?)').run('r1', '9b1d9f24-6d2f-4f8e-9c3a-2f5b8a1c0d11', '{}');
    legacy.prepare('INSERT INTO workspaces VALUES(?,?,?,?,?)').run('w1', '9b1d9f24-6d2f-4f8e-9c3a-2f5b8a1c0d11', 'r1', '/tmp/legacy', '{}');
    legacy.prepare('INSERT INTO sessions VALUES(?,?,?)').run('s1', 'w1', '{}');
    legacy.prepare('INSERT INTO events(project_id,run_id,at,data,session_id) VALUES(?,?,?,?,?)').run('9b1d9f24-6d2f-4f8e-9c3a-2f5b8a1c0d11', 'run1', 'now', '{}', 's1');
    legacy.close();
    const store = new Store(db);
    assert.equal(store.list().length, 0);
    store.add({ id: projectId.parse('9b1d9f24-6d2f-4f8e-9c3a-2f5b8a1c0d22'), path: root, name: 'new', createdAt: new Date().toISOString() });
    assert.equal(store.list().length, 1);
    store.close();
  } finally { await rm(root, { recursive: true, force: true }); }
});


test('未启动和手动退出的 Agent 在恢复时保留状态与退出原因',async()=>{
 const f=await fixture();try{
  await f.lead.recover();assert.equal(f.lead.detail(f.project.id,f.agent.id).agent.status,'exited');assert.equal(f.lead.detail(f.project.id,f.agent.id).agent.exitReason,null);
  await f.lead.startAgent(f.project.id,f.agent.id);await f.lead.exitAgent(f.project.id,f.agent.id);await f.lead.recover();
  const agent=f.lead.detail(f.project.id,f.agent.id).agent;assert.equal(agent.status,'exited');assert.equal(agent.exitReason,'manual');
 }finally{await f.close();}
});

test('进程崩溃使当前轮失败并保留错误，不被请求结束覆盖成正常退出',async()=>{
 const runtime=new FakeRuntime();let crash:(error:string|null)=>void=()=>{};let failTurn:(error:Error)=>void=()=>{};
 const open=runtime.openAgent.bind(runtime);runtime.openAgent=(input,onExit,onSpawn)=>{crash=onExit;return open(input,onExit,onSpawn);};
 runtime.onRun=()=>new Promise((_,reject)=>{failTurn=reject;});const f=await fixture(runtime);try{
  f.lead.sendMessage({id:f.project.id,agentId:f.agent.id,text:'执行中进程退出'});await tick();crash('进程异常退出');failTurn(Error('通道关闭'));await f.lead.wait(f.agent.id);
  const detail=f.lead.detail(f.project.id,f.agent.id);assert.equal(detail.agent.status,'failed');assert.equal(detail.agent.pid,null);assert.match(detail.agent.error??'',/异常退出|通道关闭/);assert.equal(detail.runs[0]?.status,'failed');
 }finally{await f.close();}
});

test('退出未获确认时保留 PID 并禁止发送，重试确认后允许重新启动',async()=>{
 const runtime=new FakeRuntime();const open=runtime.openAgent.bind(runtime);let failClose=true;
 runtime.openAgent=(input,onExit,onSpawn)=>{const process=open(input,onExit,onSpawn);return {...process,close:async()=>{if(failClose){failClose=false;throw Error('退出尚未确认');}await process.close();}};};
 const f=await fixture(runtime);try{
  const ready=await f.lead.startAgent(f.project.id,f.agent.id);await assert.rejects(f.lead.exitAgent(f.project.id,f.agent.id),/退出尚未确认/);
  assert.equal(f.lead.detail(f.project.id,f.agent.id).agent.pid,ready.pid);assert.equal(f.lead.detail(f.project.id,f.agent.id).agent.status,'stopping');
  assert.throws(()=>f.lead.sendMessage({id:f.project.id,agentId:f.agent.id,text:'不能发送'}),/正在退出/);
  await f.lead.exitAgent(f.project.id,f.agent.id);assert.equal(f.lead.detail(f.project.id,f.agent.id).agent.pid,null);await f.lead.startAgent(f.project.id,f.agent.id);
 }finally{await f.close();}
});

test('ready 前登记实际 PID，shutdown 能结束尚在启动的进程并等待启动拒绝',async()=>{
 const runtime=new FakeRuntime();const open=runtime.openAgent.bind(runtime);let rejectReady:(error:Error)=>void=()=>{};
 runtime.openAgent=(input,onExit,onSpawn)=>{const process=open(input,onExit,onSpawn);return {...process,ready:new Promise((_,reject)=>{rejectReady=reject;}),close:async()=>{rejectReady(Error('启动被停止'));await process.close();}};};
 const f=await fixture(runtime);try{
  const starting=f.lead.startAgent(f.project.id,f.agent.id);const rejected=assert.rejects(starting,/启动被停止/);await tick();
  const agent=f.lead.detail(f.project.id,f.agent.id).agent;assert.equal(agent.status,'starting');assert.ok(agent.pid);
  await f.lead.shutdown();await rejected;assert.equal(f.lead.detail(f.project.id,f.agent.id).agent.pid,null);assert.equal(runtime.closes.length,1);
 }finally{await f.close();}
});

test('BUG-0056：退出失败及时返回并保留 PID，重试关闭可完成而非等待失联请求',async()=>{
 const runtime=new FakeRuntime();const open=runtime.openAgent.bind(runtime);let failClose=true;let finish:(value:{text:string})=>void=()=>{};
 runtime.onRun=()=>new Promise(resolve=>{finish=resolve;});
 runtime.openAgent=(input,onExit,onSpawn)=>{const process=open(input,onExit,onSpawn);return {...process,close:async()=>{
  if(failClose)throw Error('退出尚未确认');finish({text:'停止后不能接受的结果'});await process.close();
 }};};
 const f=await fixture(runtime);try{
  f.lead.sendMessage({id:f.project.id,agentId:f.agent.id,text:'挂起请求'});await tick();const pid=f.lead.detail(f.project.id,f.agent.id).agent.pid;
  const result=await Promise.race([f.lead.shutdown().then(()=>false,()=>true),new Promise<boolean>(resolve=>setTimeout(()=>resolve(false),100))]);
  assert.equal(result,true,'close 已失败时必须及时返回，不能等待无响应请求');assert.equal(f.lead.detail(f.project.id,f.agent.id).agent.pid,pid);
  assert.throws(()=>f.lead.sendMessage({id:f.project.id,agentId:f.agent.id,text:'重试仍在退出的 Agent'}),/正在退出|正在处理/);
  failClose=false;await f.lead.shutdown();assert.equal(f.lead.detail(f.project.id,f.agent.id).agent.pid,null);
  assert.equal(f.lead.detail(f.project.id,f.agent.id).runs[0]?.status,'cancelled');
 }finally{failClose=false;finish({text:'cleanup'});await f.close();}
});
