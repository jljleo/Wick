import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, mkdir, writeFile, rm, readFile, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../src/store.ts';
import { Workbench } from '../src/workbench.ts';
import { exec, git, gitState, snapshot } from '../src/repository.ts';
import { resultSchema,projectSchema,projectId,taskId as taskIdSchema } from '../src/domain.ts';
import type { Agent, AgentRequest } from '../src/domain.ts';

const clock='2026-10-19T00:00:00.000Z';
const model={provider:'example',model:'test',thinkingLevel:'medium' as const};
const result=resultSchema.parse({kind:'answer',title:'测试',message:'回答',questions:[],plan:null,evidence:[],findings:[],checks:[],diagram:{nodes:[],edges:[]}});
const planResult=resultSchema.parse({...result,kind:'plan',plan:{goal:'修改',scope:['测试'],steps:[{title:'修改',detail:'修改文件'}],acceptance:['通过'],risks:[]}});
async function tempRepo(){
  const root=await mkdtemp(join(tmpdir(),'codelead-wss-')),repo=join(root,'repo');
  await mkdir(repo);
  await git(repo,['init','-q']);
  await writeFile(join(repo,'test.txt'),'initial\n');
  await git(repo,['add','.']);
  await git(repo,['-c','user.name=Test','-c','user.email=test@example.com','commit','-q','-m','initial']);
  return {root,repo,db:join(root,'database','app.sqlite'),close:()=>rm(root,{recursive:true,force:true})};
}
async function createLegacy(db:string,path:string){
  await mkdir(join(db,'..'),{recursive:true});
  const connection=new DatabaseSync(db);
  connection.exec('PRAGMA journal_mode=WAL; CREATE TABLE projects(id TEXT PRIMARY KEY,path TEXT UNIQUE NOT NULL,data TEXT NOT NULL); CREATE TABLE events(id INTEGER PRIMARY KEY AUTOINCREMENT,project_id TEXT NOT NULL,run_id TEXT NOT NULL,at TEXT NOT NULL,data TEXT NOT NULL); CREATE INDEX events_project ON events(project_id,id);');
  const id=projectId.parse(randomUUID()),runId=randomUUID(),taskId=taskIdSchema.parse(randomUUID()),reviewedTaskId=taskIdSchema.parse(randomUUID()),messageId=randomUUID(),docId=randomUUID(),confirmedId=randomUUID(),candidateId=randomUUID();
  const sourceEvidence={path:'conversation:'+messageId,startLine:1,endLine:1,quote:'来源文本',claim:'已确认',verification:'verified',reason:'原文一致',snapshot:'snap'};
  const old={id,name:'迁移测试',path,createdAt:clock,
    messages:[{id:messageId,role:'user',text:'来源文本',at:clock,result:null,evidence:[]}],
    tasks:[{id:taskId,version:randomUUID(),title:'未执行计划',plan:planResult.plan,
      snapshot:'snap',createdAt:clock,status:'proposed',approvedAt:clock,repairs:0,diff:'diff',review:null,error:null},
      {id:reviewedTaskId,version:randomUUID(),title:'历史已验收',plan:planResult.plan,snapshot:'snap',createdAt:clock,status:'accepted',approvedAt:clock,repairs:1,diff:'历史变更',review:{...result,kind:'review',message:'历史审查结果',checks:[{criterion:'通过',status:'pass',evidence:'历史测试记录'}]},error:null}],
    runs:[{id:runId,phase:'analysis',taskId:null,status:'succeeded',startedAt:clock,finishedAt:clock,pid:null,error:null}],
    memory:[{id:confirmedId,claim:'已确认',evidence:[sourceEvidence],status:'confirmed',snapshot:'snap',createdAt:clock},
      {id:candidateId,claim:'待确认',evidence:[],status:'candidate',snapshot:'snap',createdAt:clock}],
    documents:[{id:docId,name:'PRD',text:'项目范围',hash:'hash',createdAt:clock}]};
  connection.prepare('INSERT INTO projects VALUES(?,?,?)').run(id,path,JSON.stringify(old));
  // Committed WAL writes must be included in migration backup.
  connection.prepare('INSERT INTO events(project_id,run_id,at,data) VALUES(?,?,?,?)').run(id,runId,clock,JSON.stringify({kind:'status',text:'旧运行事件',exitCode:null}));
  connection.close();
  return {id,runId,taskId,reviewedTaskId,messageId,docId,confirmedId,candidateId};
}
test('WSS-01/02/04: legacy WAL migration preserves identities, values and backup, repeat starts are idempotent',async()=>{
  const f=await tempRepo();
  try{
    const ids=await createLegacy(f.db,f.repo);
    for(let i=0;i<3;i++){
      const store=new Store(f.db,{defaultModel:model});
      assert.equal(store.migrationVersion(),2);
      const p=store.view(ids.id);
      assert.equal(store.workspaces(ids.id).length,1);
      assert.equal(store.sessions(ids.id,p.workspace.id).length,1);
      assert.equal(p.id,ids.id);
      assert.equal(p.messages[0]?.id,ids.messageId);
      assert.equal(p.tasks[0]?.id,ids.taskId);
      assert.equal(p.tasks[1]?.id,ids.reviewedTaskId);
      assert.equal(p.tasks[1]?.status,'accepted');
      assert.equal(p.tasks[1]?.review?.message,'历史审查结果');
      assert.equal(p.tasks[1]?.diff,'历史变更');
      assert.equal(p.runs[0]?.id,ids.runId);
      assert.equal(p.documents[0]?.id,ids.docId);
      assert.equal(p.memory.find(m=>m.id===ids.confirmedId)?.status,'confirmed');
      assert.equal(p.memory.find(m=>m.id===ids.confirmedId)?.evidence[0]?.path,'conversation:'+ids.messageId);
      const origin=await new Workbench({store,agent:{async run(){return result;}},directory:f.root})
        .readSource(ids.id,p.session.id,'conversation:'+ids.messageId,1,1);
      assert.equal(origin[0]?.text,'来源文本');
      assert.equal(p.memory.find(m=>m.id===ids.candidateId)?.originSessionId,p.session.id);
      assert.equal(p.tasks[0]?.binding,null);
      assert.equal(p.tasks[0]?.approvedAt,null);
      assert.equal(p.session.model.provider,model.provider);
      assert.equal(store.eventsFor(ids.id,p.session.id).length,1);
      assert.equal(store.eventsFor(ids.id,p.session.id)[0]?.text,'旧运行事件');
      await assert.rejects(new Workbench({store,agent:{async run(){throw Error('must not run');}},directory:f.root})
        .execute({id:ids.id,sessionId:p.session.id,task:ids.taskId,version:p.tasks[0]!.version}),/历史计划/);
      store.close();
    }
    const backup=new DatabaseSync(f.db+'.pre-workspaces.sqlite');
    assert.equal((backup.prepare('PRAGMA user_version').get() as {user_version:number}).user_version,0);
    assert.equal((backup.prepare('SELECT count(*) AS n FROM events').get() as {n:number}).n,1);
    backup.close();
  }finally{await f.close();}
});
test('WSS-03: migration errors rollback schema and rows; retry restores exactly once',async()=>{
  for(const stage of ['schema','entities','commit']){
    const f=await tempRepo();
    try{
      const ids=await createLegacy(f.db,f.repo);
      assert.throws(()=>new Store(f.db,{migrationStep:step=>{if(step===stage)throw Error('injected '+stage);}}),/injected/);
      const conn=new DatabaseSync(f.db);
      assert.equal((conn.prepare('PRAGMA user_version').get() as {user_version:number}).user_version,0);
      assert.equal((conn.prepare('SELECT count(*) AS n FROM projects').get() as {n:number}).n,1);
      assert.equal((conn.prepare('SELECT count(*) AS n FROM events').get() as {n:number}).n,1);
      const cols=conn.prepare('PRAGMA table_info(events)').all() as {name:string}[];
      assert.equal(cols.some(col=>col.name==='session_id'),false);
      conn.close();
      const store=new Store(f.db);
      assert.equal(store.eventsFor(ids.id,store.defaultSession(ids.id).id).length,1);
      assert.equal(store.workspaces(ids.id).length,1);
      store.close();
    }finally{await f.close();}
  }
});
test('WSS-05/06/09/10/12: distinct session records, durable draft and model, and parent-id enforcement',async()=>{
  const f=await tempRepo(),f2=await tempRepo();
  const store=new Store(f.db),agent:Agent={async run(){return result;}};
  const lead=new Workbench({store,agent,directory:f.root});
  try{
    const p=await lead.addProject({path:f.repo}),other=await lead.addProject({path:f2.repo});
    const a=store.defaultSession(p.id),b=lead.newSession(p.id,a.workspaceId,'S2',model);
    lead.saveDraft(p.id,a.id,'S1 草稿','plan');
    lead.saveDraft(p.id,b.id,'S2 草稿','ask');
    lead.setSessionModel(p.id,b.id,{provider:'p2',model:'m2',thinkingLevel:'high'});
    const before=store.session(p.id,a.id);
    assert.throws(()=>lead.saveDraft(p.id,a.id,'x'.repeat(20001),'ask'));
    assert.deepEqual(store.session(p.id,a.id),before);
    await lead.analyze({id:p.id,sessionId:b.id,text:'第二个会话',intent:'ask'});
    await lead.wait(p.id);
    assert.equal(store.session(p.id,a.id).messages.length,0);
    assert.equal(store.session(p.id,b.id).messages.length,2);
    assert.equal(lead.inspect(p.id,a.id).messages.length,0);
    assert.equal(lead.inspect(p.id,b.id).session.draft,'S2 草稿');
    assert.deepEqual(lead.inspect(p.id,b.id).session.model,{provider:'p2',model:'m2',thinkingLevel:'high'});
    assert.throws(()=>store.session(other.id,b.id),/不属于/);
    assert.throws(()=>store.workspace(other.id,lead.inspect(p.id,b.id).workspace.id),/不属于/);
    assert.throws(()=>store.eventsFor(other.id,b.id,0),/不属于/);
    const run=store.session(p.id,b.id).runs[0]!;
    assert.throws(()=>store.eventsFor(p.id,a.id,0,run.id),/不属于/);
    assert.throws(()=>store.eventFor(p.id,a.id,run.id,{kind:'status',text:'wrong',exitCode:null}),/不属于/);
    assert.throws(()=>store.newSession(other.id,a.workspaceId),/不属于/);
    assert.throws(()=>lead.archiveSession(other.id,b.id,true),/不属于/);
    lead.archiveSession(p.id,b.id,true);
    assert.ok(store.session(p.id,b.id).archivedAt);
    assert.ok(store.session(p.id,b.id).messages.length);
    lead.archiveSession(p.id,b.id,false);
    assert.equal(store.session(p.id,b.id).archivedAt,null);
    store.close();
    const reopened=new Store(f.db);
    assert.equal(reopened.session(p.id,a.id).draft,'S1 草稿');
    assert.equal(reopened.session(p.id,b.id).draft,'S2 草稿');
    assert.equal(reopened.session(p.id,b.id).intent,'ask');
    reopened.close();
  }finally{await f.close();await f2.close();}
});
test('WSS-17/18/19: existing worktrees share common-dir, symlinks dedupe, unrelated repos rejected, Git status parses -z',async()=>{
  const f=await tempRepo(),g=await tempRepo();
  const checkout=join(f.root,'alternate with spaces');
  const store=new Store(f.db),lead=new Workbench({store,agent:{async run(){return result;}},directory:f.root});
  try{
    const p=await lead.addProject({path:f.repo});
    await git(f.repo,['worktree','add','-q','-b','branch-alt',checkout]);
    const ws=await lead.addExistingWorkspace(p.id,checkout,'备用检出');
    assert.equal(ws.projectId,p.id);
    assert.equal(store.workspaces(p.id).length,2);
    assert.equal((await gitState(f.repo)).commonDir,(await gitState(checkout)).commonDir);
    const symlinkPath=join(f.root,'shortcut');
    await symlink(checkout,symlinkPath);
    assert.equal((await lead.addExistingWorkspace(p.id,symlinkPath,'重复')).id,ws.id);
    await assert.rejects(lead.addExistingWorkspace(p.id,g.repo,'别的仓库'),/其他仓库/);
    await writeFile(join(checkout,'new untracked.txt'),'new');
    await writeFile(join(checkout,'test.txt'),'modified');
    const changed=await gitState(checkout);
    assert.equal(changed.untracked,1);
    assert.equal(changed.modified,1);
    assert.equal(changed.changedFiles,2);
    const firstHead=changed.head;
    await git(checkout,['add','-A']);
    await git(checkout,['-c','user.name=Test','-c','user.email=test@example.com','commit','-q','-m','second']);
    assert.notEqual((await gitState(checkout)).head,firstHead);
    await git(checkout,['checkout','--detach','-q']);
    assert.equal((await gitState(checkout)).detached,true);
    assert.equal((await gitState(checkout)).branch,null);
    const gstatus=await lead.status(p.id,ws.id);
    assert.equal(gstatus.ok,true);
  }finally{store.close();await f.close();await g.close();}
});

test('WSS-21/22: permission is bound to the specific worktree, branch, HEAD and snapshot through acceptance',async()=>{
  const f=await tempRepo();
  const store=new Store(f.db);
  const calls:{kind:string}[]=[];
  const lead=new Workbench({store,directory:f.root,agent:{async run(request){
    calls.push({kind:request.kind});
    return request.kind==='analysis'?planResult:request.kind==='review'?resultSchema.parse({...result,kind:'review'}):null;
  }}});
  try{
    const p=await lead.addProject({path:f.repo}),sid=store.defaultSession(p.id).id;
    await lead.analyze({id:p.id,sessionId:sid,text:'修改文件',intent:'plan'});
    await lead.wait(p.id);
    const task=lead.inspect(p.id,sid).tasks[0]!;
    assert.ok(task.binding);
    await git(f.repo,['checkout','-q','-b','other']);
    await assert.rejects(lead.execute({id:p.id,sessionId:sid,task:task.id,version:task.version}),/仓库.*变化/);
    await git(f.repo,['checkout','-q','-']);
    await writeFile(join(f.repo,'test.txt'),'dirty\n');
    await assert.rejects(lead.execute({id:p.id,sessionId:sid,task:task.id,version:task.version}),/仓库.*变化/);
    await git(f.repo,['checkout','--','test.txt']);
    await lead.execute({id:p.id,sessionId:sid,task:task.id,version:task.version});
    await lead.wait(p.id);
    assert.equal(lead.inspect(p.id,sid).tasks[0]?.status,'needs_review');
    await writeFile(join(f.repo,'test.txt'),'outside change\n');
    await assert.rejects(lead.accept(p.id,task.id,sid),/变化/);
    await git(f.repo,['checkout','--','test.txt']);
    const before=calls.length;
    await lead.accept(p.id,task.id,sid);
    assert.equal(lead.inspect(p.id,sid).tasks[0]?.status,'accepted');
    assert.equal(calls.length,before);
  }finally{await lead.shutdown();store.close();await f.close();}
});
test('WSS-23/24/25: delayed events are session-owned; parallel sessions retain independent drafts, events and cancellation ownership',async()=>{
  const f=await tempRepo();
  const store=new Store(f.db);
  let release!:()=>void;
  const gate=new Promise<void>(resolve=>{release=resolve;});
  const requests:AgentRequest[]=[];
  const agent:Agent={async run(request){requests.push(request);
    await gate;
    request.onEvent({kind:'status',text:'late event',exitCode:null});
    return result;
  }};
  const lead=new Workbench({store,agent,directory:f.root});
  try{
    const p=await lead.addProject({path:f.repo});
    const s1=store.defaultSession(p.id),s2=lead.newSession(p.id,s1.workspaceId,'second');
    const run=await lead.analyze({id:p.id,sessionId:s1.id,text:'第一会话',intent:'ask'});
    lead.saveDraft(p.id,s2.id,'第二会话草稿','ask');
    await lead.analyze({id:p.id,sessionId:s2.id,text:'允许共享目录并发',intent:'ask'});
    assert.throws(()=>lead.cancel(p.id,run.id,s2.id),/没有可停止/);
    release();await lead.wait(p.id);
    assert.equal(requests.length,2);
    assert.equal(store.session(p.id,s1.id).messages.length,2);
    assert.equal(store.session(p.id,s2.id).messages.length,2);
    assert.equal(store.session(p.id,s2.id).draft,'第二会话草稿');
    assert.deepEqual(store.eventsFor(p.id,s1.id).map(e=>e.text),['late event']);
    assert.deepEqual(store.eventsFor(p.id,s2.id).map(e=>e.text),['late event']);
    assert.deepEqual(store.eventsFor(p.id,s1.id,store.eventsFor(p.id,s1.id)[0]!.id),[]);
    store.close();
    const restored=new Store(f.db);
    assert.equal(restored.eventsFor(p.id,s1.id).length,1);
    assert.equal(restored.eventsFor(p.id,s2.id).length,1);
    restored.close();
  }finally{release();await lead.shutdown();await f.close();}
});
test('WSS-20/26: stale worktree retains history; candidate knowledge is private and confirmed origin can be opened',async()=>{
  const f=await tempRepo();
  const store=new Store(f.db);
  let userSource='';
  const agent:Agent={async run(request){
    const sourceId=request.prompt.match(/conversation:([0-9a-f-]{36})/)?.[1];
    if(sourceId)userSource='conversation:'+sourceId;
    const claim=request.prompt.includes('第二条知识')?'第二条知识':'只允许成年人';
    return resultSchema.parse({...result,evidence:[{path:userSource,startLine:1,endLine:1,quote:claim,claim}]});
  }};
  const lead=new Workbench({store,agent,directory:f.root});
  try{
    const p=await lead.addProject({path:f.repo}),a=store.defaultSession(p.id),b=lead.newSession(p.id,a.workspaceId,'另一个会话');
    await lead.analyze({id:p.id,sessionId:a.id,text:'只允许成年人',intent:'ask'});await lead.wait(p.id);
    const candidate=lead.inspect(p.id,a.id).memory.find(x=>x.status==='candidate');
    assert.ok(candidate);
    assert.equal(lead.inspect(p.id,b.id).memory.length,0);
    await assert.rejects(lead.readSource(p.id,b.id,userSource,1,1),/不属于/);
    await assert.rejects(lead.confirmMemory(p.id,candidate.id,b.id),/无权确认/);
    await lead.confirmMemory(p.id,candidate.id,a.id);
    const visible=lead.inspect(p.id,b.id).memory;
    assert.equal(visible[0]?.status,'confirmed');
    const original=await lead.readSource(p.id,b.id,userSource,1,1);
    assert.match(original[0]?.text??'',/只允许成年人/);
    await lead.analyze({id:p.id,sessionId:b.id,text:'第二条知识',intent:'ask'});await lead.wait(p.id);
    const nextCandidate=lead.inspect(p.id,b.id).memory.find(x=>x.status==='candidate'&&x.originSessionId===b.id);
    assert.ok(nextCandidate);
    assert.equal(lead.inspect(p.id,a.id).memory.filter(x=>x.status==='candidate').length,0);
    await lead.confirmMemory(p.id,nextCandidate.id,b.id);
    assert.equal(lead.inspect(p.id,a.id).memory.filter(x=>x.status==='confirmed').length,2);
    const w2=join(f.root,'w2');
    await git(f.repo,['worktree','add','-q','-b','different-branch',w2]);
    const workspace=await lead.addExistingWorkspace(p.id,w2,'w2');
    const s3=lead.newSession(p.id,workspace.id,'W2');
    const view=await lead.inspectFresh(p.id,s3.id);
    assert.ok(view.workspace.id===workspace.id);
    await writeFile(join(w2,'test.txt'),'another branch changed\n');
    const stale=await lead.inspectFresh(p.id,s3.id);
    assert.equal(stale.memory.filter(m=>m.status==='stale').length,2);
    await rm(w2,{recursive:true,force:true});
    const offline=await lead.inspectFresh(p.id,s3.id);
    assert.equal(offline.workspace.id,workspace.id);
    assert.equal((await lead.status(p.id,workspace.id)).ok,false);
    await assert.rejects(lead.analyze({id:p.id,sessionId:s3.id,text:'失效路径',intent:'ask'}));
    assert.equal(lead.inspect(p.id,a.id).messages.length,2);
  }finally{await lead.shutdown();store.close();await f.close();}
});

test('WSS-03: a later migration attempt refreshes a stale backup after additional committed WAL events',async()=>{
  const f=await tempRepo();
  try{
    const ids=await createLegacy(f.db,f.repo);
    assert.throws(()=>new Store(f.db,{migrationStep:step=>{if(step==='entities')throw Error('injected');}}),/injected/);
    const conn=new DatabaseSync(f.db);
    conn.exec('PRAGMA journal_mode=WAL');
    conn.prepare('INSERT INTO events(project_id,run_id,at,data) VALUES(?,?,?,?)')
      .run(ids.id,ids.runId,clock,JSON.stringify({kind:'status',text:'新提交的 WAL 事件',exitCode:null}));
    conn.close();
    const store=new Store(f.db);
    assert.equal(store.eventsFor(ids.id,store.defaultSession(ids.id).id).length,2);
    store.close();
    const backup=new DatabaseSync(f.db+'.pre-workspaces.sqlite');
    assert.equal((backup.prepare('SELECT COUNT(*) AS n FROM events').get() as {n:number}).n,2);
    backup.close();
  }finally{await f.close();}
});

test('WSS-19: porcelain -z counts rename, deletion, and untracked filenames with spaces once',async()=>{
  const f=await tempRepo();
  try{
    await writeFile(join(f.repo,'remove me.txt'),'delete\n');
    await git(f.repo,['add','remove me.txt']);
    await git(f.repo,['-c','user.name=Test','-c','user.email=test@example.com','commit','-q','-m','more files']);
    await git(f.repo,['mv','test.txt','renamed with spaces.txt']);
    await git(f.repo,['rm','-q','remove me.txt']);
    await writeFile(join(f.repo,'untracked file.txt'),'untracked\n');
    const state=await gitState(f.repo);
    assert.equal(state.renamed,1);
    assert.equal(state.deleted,1);
    assert.equal(state.untracked,1);
    assert.equal(state.changedFiles,3);
  }finally{await f.close();}
});
test('WSS-09/11: creating sessions freezes current default mode and model without changing existing sessions',async()=>{
  const f=await tempRepo();const store=new Store(f.db);
  const lead=new Workbench({store,agent:{async run(){return result;}},directory:f.root});
  try{
    const p=await lead.addProject({path:f.repo,model,intent:'ask'}),a=store.defaultSession(p.id);
    assert.equal(a.intent,'ask');assert.deepEqual(a.model,model);
    const changed={provider:'other',model:'new-model',thinkingLevel:'high' as const};
    const b=lead.newSession(p.id,a.workspaceId,'new',changed,'plan');
    assert.equal(b.intent,'plan');assert.deepEqual(b.model,changed);
    assert.equal(store.session(p.id,a.id).intent,'ask');
    assert.deepEqual(store.session(p.id,a.id).model,model);
  }finally{store.close();await f.close();}
});
test('WSS-10: database write failure rolls back original session draft; retry updates only its owner',async()=>{
 const f=await tempRepo();const store=new Store(f.db);
 const lead=new Workbench({store,agent:{async run(){return result;}},directory:f.root});
 const fault=new DatabaseSync(f.db);
 try{
   const p=await lead.addProject({path:f.repo}),a=store.defaultSession(p.id);
   const b=lead.newSession(p.id,a.workspaceId,'S2');
   lead.saveDraft(p.id,a.id,'old','plan');
   lead.saveDraft(p.id,b.id,'independent','ask');
   fault.exec("CREATE TRIGGER deny_session_update BEFORE UPDATE ON sessions BEGIN SELECT RAISE(ABORT,'simulated storage failure'); END;");
   assert.throws(()=>lead.saveDraft(p.id,a.id,'new','ask'),/simulated storage failure/);
   assert.equal(store.session(p.id,a.id).draft,'old');
   assert.equal(store.session(p.id,a.id).intent,'plan');
   assert.equal(store.session(p.id,b.id).draft,'independent');
   fault.exec('DROP TRIGGER deny_session_update');
   lead.saveDraft(p.id,a.id,'retry','ask');
   assert.equal(store.session(p.id,a.id).draft,'retry');
   assert.equal(store.session(p.id,b.id).draft,'independent');
 }finally{fault.close();store.close();await f.close();}
});





test('WSS-01/17: migrated real repository can analyze and attach an existing worktree after application startup',async()=>{
  const f=await tempRepo();
  try{
    const ids=await createLegacy(f.db,f.repo);
    const store=await Store.open(f.db,{directory:f.root,defaultModel:model});
    try{
      const lead=new Workbench({store,agent:{async run(){return result;}},directory:f.root});
      const view=store.view(ids.id);
      assert.equal(store.repository(ids.id).commonDir,(await gitState(f.repo)).commonDir);
      assert.equal((await lead.status(ids.id,view.workspace.id)).ok,true);
      await lead.analyze({id:ids.id,sessionId:view.session.id,text:'升级后分析',intent:'ask'});
      await lead.wait(ids.id);
      assert.equal(store.session(ids.id,view.session.id).runs.at(-1)?.status,'succeeded');
      const checkout=join(f.root,'legacy-worktree');
      await git(f.repo,['worktree','add','-q','-b','legacy-worktree',checkout]);
      assert.ok(await lead.addExistingWorkspace(ids.id,checkout,'升级工作区'));
      // Repair databases created by the incomplete v2 implementation as well.
      store.setCommonDir(ids.id,f.repo);
    }finally{store.close();}
    const reopened=await Store.open(f.db,{directory:f.root});
    assert.equal(reopened.repository(ids.id).commonDir,(await gitState(f.repo)).commonDir);
    reopened.close();
  }finally{await f.close();}
});

function legacyRunPid(db:string,id:string,pid:number|null){
  const connection=new DatabaseSync(db);
  try{
    const row=connection.prepare('SELECT data FROM projects WHERE id=?').get(id);
    assert.ok(row && typeof row.data==='string');
    const project=projectSchema.parse(JSON.parse(row.data));
    const run=project.runs[0];assert.ok(run);
    run.pid=pid;run.status='running';run.finishedAt=null;
    connection.prepare('UPDATE projects SET data=? WHERE id=?').run(JSON.stringify(project),id);
    return run.id;
  }finally{connection.close();}
}

test('WSS-01/25: legacy startup recovers dead and identified worker PIDs without replay, unknown live PID stays untouched',async t=>{
  for(const kind of ['dead','worker','unrelated'] as const){
    const f=await tempRepo();
    let worker:ReturnType<typeof spawn>|undefined;
    try{
      const ids=await createLegacy(f.db,f.repo);
      let pid=process.pid;
      if(kind==='dead'){
        const child=spawn(process.execPath,['-e','']);
        assert.ok(child.pid);pid=child.pid;await once(child,'exit');
      }else if(kind==='worker'){
        const marker=join(f.root,'runs',ids.runId);
        worker=spawn(process.execPath,['-e','setInterval(()=>{},1000)','--','--codelead-pi',marker]);
        assert.ok(worker.pid);pid=worker.pid;
        await once(worker,'spawn');
      }
      legacyRunPid(f.db,ids.id,pid);
      if(kind==='worker'){
        try{await exec('ps',['-p',String(pid),'-o','command=']);}
        catch{
          await assert.rejects(Store.open(f.db,{directory:f.root}),/无法确认停止/);
          process.kill(pid,0);
          t.diagnostic('ps unavailable: verified safe refusal; identified-worker termination requires unrestricted verification.');
          continue;
        }
      }
      if(kind==='unrelated'){
        await assert.rejects(Store.open(f.db,{directory:f.root}),/无法确认停止/);
        process.kill(process.pid,0);
        const unchanged=new DatabaseSync(f.db);
        assert.equal(unchanged.prepare('PRAGMA user_version').get()?.user_version,0);
        const row=unchanged.prepare('SELECT data FROM projects WHERE id=?').get(ids.id);
        assert.ok(row && typeof row.data==='string');
        assert.equal(projectSchema.parse(JSON.parse(row.data)).runs[0]?.pid,process.pid);
        unchanged.close();
      }else{
        const store=await Store.open(f.db,{directory:f.root});
        const migrated=store.view(ids.id);
        assert.equal(migrated.runs[0]?.pid,null);
        assert.equal(migrated.runs[0]?.status,'interrupted');
        assert.equal(migrated.runs.length,1);
        assert.equal(migrated.messages.length,1);
        store.close();
        const backup=new DatabaseSync(f.db+'.pre-workspaces.sqlite');
        const row=backup.prepare('SELECT data FROM projects WHERE id=?').get(ids.id);
        assert.ok(row && typeof row.data==='string');
        assert.equal(projectSchema.parse(JSON.parse(row.data)).runs[0]?.pid,pid);
        backup.close();
      }
    }finally{worker?.kill();await f.close();}
  }
});

test('WSS-06: independent session plans and runs retain IDs and order after database restart',async()=>{
  const f=await tempRepo();
  let store=new Store(f.db);
  try{
    const lead=new Workbench({store,directory:f.root,agent:{async run(request){
      request.onEvent({kind:'status',text:request.prompt.includes('第二个计划')?'S2':'S1',exitCode:null});
      return planResult;
    }}});
    const p=await lead.addProject({path:f.repo}),s1=store.defaultSession(p.id),s2=lead.newSession(p.id,s1.workspaceId,'second');
    for(const [session,text] of [[s1,'第一个计划'],[s2,'第二个计划']] as const){
      await lead.analyze({id:p.id,sessionId:session.id,text,intent:'plan'});await lead.wait(p.id);
    }
    const before=[s1,s2].map(session=>({session:store.session(p.id,session.id),events:store.eventsFor(p.id,session.id)}));
    assert.equal(before[0]?.session.tasks.length,1);
    assert.equal(before[1]?.session.tasks.length,1);
    assert.notEqual(before[0]?.session.tasks[0]?.id,before[1]?.session.tasks[0]?.id);
    store.close();store=new Store(f.db);
    for(const record of before){
      assert.deepEqual(store.session(p.id,record.session.id),record.session);
      assert.deepEqual(store.eventsFor(p.id,record.session.id),record.events);
    }
    const connection=new DatabaseSync(f.db);
    const row=connection.prepare('SELECT data FROM projects WHERE id=?').get(p.id);
    assert.ok(row && typeof row.data==='string');
    const project=JSON.parse(row.data);
    assert.equal('messages' in project,false);assert.equal('tasks' in project,false);assert.equal('runs' in project,false);
    connection.close();
  }finally{store.close();await f.close();}
});

test('WSS-21: HEAD-only changes invalidate execution and acceptance on the same branch and file tree',async()=>{
  const f=await tempRepo(),store=new Store(f.db);
  const lead=new Workbench({store,directory:f.root,agent:{async run(request){return request.kind==='analysis'?planResult:request.kind==='review'?resultSchema.parse({...result,kind:'review'}):null;}}});
  try{
    const p=await lead.addProject({path:f.repo}),sid=store.defaultSession(p.id).id;
    await lead.analyze({id:p.id,sessionId:sid,text:'计划一',intent:'plan'});await lead.wait(p.id);
    const first=lead.inspect(p.id,sid).tasks[0];assert.ok(first);
    const previous=await gitState(f.repo);
    await git(f.repo,['-c','user.name=Test','-c','user.email=test@example.com','commit','--allow-empty','-qm','HEAD only']);
    const changed=await gitState(f.repo);
    assert.equal(changed.branch,previous.branch);assert.equal(changed.changedFiles,0);assert.notEqual(changed.head,previous.head);
    await assert.rejects(lead.execute({id:p.id,sessionId:sid,task:first.id,version:first.version}),/变化/);
    await lead.analyze({id:p.id,sessionId:sid,text:'计划二',intent:'plan'});await lead.wait(p.id);
    const second=lead.inspect(p.id,sid).tasks[1];assert.ok(second);
    await lead.execute({id:p.id,sessionId:sid,task:second.id,version:second.version});await lead.wait(p.id);
    assert.equal(lead.inspect(p.id,sid).tasks[1]?.status,'needs_review');
    await git(f.repo,['-c','user.name=Test','-c','user.email=test@example.com','commit','--allow-empty','-qm','HEAD only after review']);
    await assert.rejects(lead.accept(p.id,second.id,sid),/变化/);
    assert.equal(lead.inspect(p.id,sid).tasks[1]?.status,'needs_review');
  }finally{await lead.shutdown();store.close();await f.close();}
});

test('BUG-0021: visiting an older session never changes session order',async()=>{
 const f=await tempRepo();const store=new Store(f.db);const lead=new Workbench({store,agent:{run:async()=>result} as Agent,directory:f.root});
 try{
  const p=await lead.addProject({path:f.repo}),v=store.view(p.id),old=v.session.id;
  store.updateSession(p.id,old,s=>{s.createdAt='2026-01-01T00:00:00Z';});
  const newer=lead.newSession(p.id,v.workspace.id);
  const before=lead.sessions(p.id,v.workspace.id).map(s=>s.id);
  lead.visitSession(p.id,old);
  assert.deepEqual(lead.sessions(p.id,v.workspace.id).map(s=>s.id),before);
  assert.equal(before[0],newer.id);
 }finally{store.close();await f.close();}
});
test('BUG-0020: delete archived and last sessions, reopen empty project, remove project and reimport without touching checkout',async()=>{
 const f=await tempRepo();let store=new Store(f.db);let lead=new Workbench({store,agent:{} as Agent,directory:f.root});
 try{
  const p=await lead.addProject({path:f.repo}),v=store.view(p.id),sid=v.session.id;
  lead.archiveSession(p.id,sid,true);lead.deleteSession(p.id,sid);
  assert.equal(lead.sessions(p.id,v.workspace.id).length,0);
  assert.equal((await lead.inspectFresh(p.id)).session,null);
  assert.equal(lead.list().length,1);
  store.close();store=new Store(f.db);lead=new Workbench({store,agent:{} as Agent,directory:f.root});
  assert.equal((await lead.inspectFresh(p.id)).session,null);
  lead.deleteProject(p.id);assert.equal(lead.list().length,0);
  assert.equal(await readFile(join(f.repo,'test.txt'),'utf8'),'initial\n');
  await lead.addProject({path:f.repo});assert.equal(lead.list().length,1);
 }finally{store.close();await f.close();}
});
test('created Git worktree has independent branch, accepts local worktree, rejects foreign repo and existing path',async()=>{
 const f=await tempRepo(),other=await tempRepo();const store=new Store(f.db);const lead=new Workbench({store,agent:{} as Agent,directory:f.root});
 try{
  const p=await lead.addProject({path:f.repo}),target=join(f.root,'feature');
  const ws=await lead.createWorkspace(p.id,target,'codex/feature');
  assert.equal((await gitState(target)).branch,'codex/feature');
  assert.equal((await gitState(f.repo)).branch,(await git(f.repo,['branch','--show-current'])).trim());
  assert.equal((await lead.addExistingWorkspace(p.id,target,'local')).id,ws.id);
  await writeFile(join(target,'feature.txt'),'feature only\n');await git(target,['add','.']);
  await git(target,['-c','user.name=Test','-c','user.email=test@example.com','commit','-qm','feature']);
  const child=await lead.createWorkspace(p.id,join(f.root,'child'),'codex/child',ws.id);
  assert.equal((await gitState(child.path)).head,(await gitState(target)).head);
  assert.notEqual((await gitState(child.path)).head,(await gitState(f.repo)).head);
  await assert.rejects(lead.addExistingWorkspace(p.id,other.repo,'foreign'),/其他仓库/);
  await assert.rejects(lead.createWorkspace(p.id,target,'codex/duplicate'));
  assert.equal(store.workspaces(p.id).length,3);
  lead.deleteProject(p.id);assert.equal(await readFile(join(target,'test.txt'),'utf8'),'initial\n');
 }finally{store.close();await f.close();await other.close();}
});

test('BUG-0022: deleting a session atomically removes dependent knowledge while preserving independent sources',async()=>{
 const f=await tempRepo();let store=new Store(f.db);let lead=new Workbench({store,agent:{} as Agent,directory:f.root});
 try{
  const p=await lead.addProject({path:f.repo}),v=store.view(p.id),sid=v.session.id,other=lead.newSession(p.id,v.workspace.id);
  const mid=randomUUID(),at=new Date().toISOString(),revision=await snapshot(f.repo);
  const evidence=(path:string)=>({path,startLine:1,endLine:1,quote:'initial',claim:'claim',verification:'verified' as const,reason:'matches',snapshot:revision});
  store.updateScoped(p.id,sid,current=>{
   current.messages.push({id:mid,role:'user',text:'initial',at,result:null,evidence:[]});
   current.memory.push(
    {id:'dependent',originSessionId:sid,claim:'conversation claim',evidence:[evidence('conversation:'+mid)],status:'confirmed',snapshot:revision,createdAt:at},
    {id:'cross-session',originSessionId:other.id,claim:'mixed claim',evidence:[evidence('test.txt'),evidence('conversation:'+mid)],status:'stale',snapshot:revision,createdAt:at},
    {id:'private',originSessionId:sid,claim:'private candidate',evidence:[evidence('test.txt')],status:'candidate',snapshot:revision,createdAt:at},
    {id:'file',originSessionId:sid,claim:'file claim',evidence:[evidence('test.txt')],status:'confirmed',snapshot:revision,createdAt:at},
    {id:'other',originSessionId:other.id,claim:'other candidate',evidence:[evidence('test.txt')],status:'candidate',snapshot:revision,createdAt:at});
  });
  assert.equal((await lead.readSource(p.id,other.id,'conversation:'+mid,1,1))[0]?.text,'initial');
  const failing=new DatabaseSync(f.db);
  try{
   failing.exec("CREATE TRIGGER reject_delete BEFORE DELETE ON sessions BEGIN SELECT RAISE(ABORT,'delete failed'); END");
   assert.throws(()=>lead.deleteSession(p.id,sid),/delete failed/);
   assert.equal(store.session(p.id,sid).id,sid);
   assert.equal(store.view(p.id,other.id).memory.length,5);
   assert.equal((await lead.readSource(p.id,other.id,'conversation:'+mid,1,1))[0]?.text,'initial');
   failing.exec('DROP TRIGGER reject_delete');
  }finally{failing.close();}
  lead.deleteSession(p.id,sid);
  assert.deepEqual(store.view(p.id,other.id).memory.map(m=>m.id),['file','other']);
  assert.equal(store.view(p.id,other.id).memory[0]?.originSessionId,undefined);
  assert.equal((await lead.readSource(p.id,other.id,'test.txt',1,1))[0]?.text,'initial');
  store.close();store=new Store(f.db);lead=new Workbench({store,agent:{} as Agent,directory:f.root});
  assert.deepEqual((await lead.inspectFresh(p.id,other.id)).memory.map(m=>m.id),['file','other']);
 }finally{store.close();await f.close();}
});

test('first analysis names the session from the model result and later analyses keep it',async()=>{
  const f=await tempRepo();
  let reply=result;
  const store=new Store(f.db),lead=new Workbench({store,directory:f.root,agent:{async run(){return reply;}}});
  try{
    const p=await lead.addProject({path:f.repo}),session=store.defaultSession(p.id);
    assert.equal(store.session(p.id,session.id).title,'新任务');
    await lead.analyze({id:p.id,sessionId:session.id,text:'完善年龄校验逻辑',intent:'ask'});await lead.wait(p.id);
    assert.equal(store.session(p.id,session.id).title,'测试');
    reply={...result,title:'第二次分析'};
    await lead.analyze({id:p.id,sessionId:session.id,text:'再看看',intent:'ask'});await lead.wait(p.id);
    assert.equal(store.session(p.id,session.id).title,'测试');
  }finally{await lead.shutdown();store.close();await f.close();}
});
