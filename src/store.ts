import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { mkdirSync, renameSync, unlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { z } from 'zod';
import { eventSchema, projectId, projectSchema, UserError } from './domain.ts';
import type { Project, ProjectId, RunId, AgentEvent, StoredEvent } from './domain.ts';
import { projectRecordSchema, repositoryRecordSchema, workspaceRecordSchema, sessionRecordSchema } from './workspace-domain.ts';
import type { ProjectRecord, RepositoryRecord, WorkspaceRecord, SessionRecord, ModelPreference, ProjectView, WorkspaceView, SessionRow } from './workspace-domain.ts';
import { recoverAgentProcess } from './process.ts';
import { gitCommonDir } from './repository.ts';

const rowSchema = z.object({ data:z.string() });
const now = () => new Date().toISOString();
const json = (value:unknown) => JSON.stringify(value);
const read = <T>(schema:z.ZodType<T>, row:unknown):T => schema.parse(JSON.parse(rowSchema.parse(row).data));
const modelDefault:ModelPreference = {provider:'',model:'',thinkingLevel:'medium'};
const makeSession = (workspaceId:string, title:string, model:ModelPreference, createdAt=now()):SessionRecord => ({
  id:randomUUID(),workspaceId,title,draft:'',intent:'plan',model,archivedAt:null,
  createdAt,updatedAt:createdAt,lastVisitedAt:createdAt,messages:[],tasks:[],runs:[],
});

export class Store {
  static async open(path:string, options:{directory:string;defaultModel?:ModelPreference}) {
    mkdirSync(dirname(path),{recursive:true});
    const database=new DatabaseSync(path);
    const stoppedLegacyRuns=new Set<string>();
    try{
      const version=z.object({user_version:z.number()}).parse(database.prepare('PRAGMA user_version').get()).user_version;
      const hasProjects=database.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='projects'").get();
      if(version<2 && hasProjects){
        for(const row of database.prepare('SELECT data FROM projects').all()){
          const project=read(projectSchema,row);
          for(const run of project.runs.filter(run=>run.status==='running'||(run.status==='interrupted'&&run.pid!==null))){
            if(run.pid!==null && !await recoverAgentProcess(run.pid,join(options.directory,'runs',run.id)))
              throw new UserError('仍有无法确认停止的旧执行进程，迁移已暂停；请确认原执行进程后重启。',409);
            stoppedLegacyRuns.add(run.id);
          }
        }
      }
    }finally{database.close();}
    const store=new Store(path,{defaultModel:options.defaultModel,stoppedLegacyRuns});
    try{
      for(const project of store.list()){
        const repository=store.repository(project.id);
        if(repository.commonDir!==null&&(!repository.commonDir || repository.commonDir===project.path)){
          let commonDir:string;
          try{commonDir=await gitCommonDir(project.path);}
          catch{continue;} // A missing checkout retains history and is never replaced with another directory.
          store.setCommonDir(project.id,commonDir);
        }
      }
      return store;
    }catch(error){store.close();throw error;}
  }
  #db:DatabaseSync;
  readonly path:string;
  readonly backupPath:string;
  #defaultModel:ModelPreference;
  constructor(path:string, opts:{defaultModel?:ModelPreference; migrationStep?:(step:string)=>void;stoppedLegacyRuns?:ReadonlySet<string>}={}) {
    this.path=path;this.backupPath=path+'.pre-workspaces.sqlite';this.#defaultModel=opts.defaultModel??modelDefault;
    mkdirSync(dirname(path),{recursive:true});
    this.#db=new DatabaseSync(path);
    try {
      this.#db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
        CREATE TABLE IF NOT EXISTS projects(id TEXT PRIMARY KEY,path TEXT UNIQUE NOT NULL,data TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS events(id INTEGER PRIMARY KEY AUTOINCREMENT,project_id TEXT NOT NULL,
          run_id TEXT NOT NULL,at TEXT NOT NULL,data TEXT NOT NULL,
          FOREIGN KEY(project_id) REFERENCES projects(id));
        CREATE INDEX IF NOT EXISTS events_project ON events(project_id,id);`);
      if (Number((this.#db.prepare('PRAGMA user_version').get() as {user_version:number}).user_version)<2) this.#migrate(opts.migrationStep,opts.stoppedLegacyRuns);
    } catch(error) {this.#db.close();throw error;}
  }
  #migrate(step?:(step:string)=>void,stoppedLegacyRuns:ReadonlySet<string>=new Set()){
    const rows=this.#db.prepare('SELECT data FROM projects').all();
    const legacy=rows.map(row=>projectSchema.parse(JSON.parse(rowSchema.parse(row).data)));
    if(legacy.some(p=>p.runs.some(r=>r.pid!==null&&(r.status==='running'||r.status==='interrupted')&&!stoppedLegacyRuns.has(r.id)))){
      throw new UserError('仍有未确认停止的旧执行进程；须先在旧版本确认进程停止再迁移。',409);
    }
    // A fresh, transaction-consistent copy includes committed WAL data even after a previous failed attempt.
    if(rows.length > 0 || (this.#db.prepare('SELECT count(*) AS n FROM events').get() as {n:number}).n > 0){
      const tmp=this.backupPath+'.'+randomUUID()+'.tmp';
      try{
        this.#db.exec("VACUUM INTO '"+tmp.replaceAll("'","''")+"'");
        renameSync(tmp,this.backupPath);
      }finally{try{unlinkSync(tmp);}catch(error){
        if(!(error && typeof error==='object' && 'code' in error && error.code==='ENOENT'))throw error;
      }}
    }
    this.#db.exec('BEGIN IMMEDIATE');
    try{
      this.#db.exec(`
        CREATE TABLE IF NOT EXISTS repositories(id TEXT PRIMARY KEY,project_id TEXT NOT NULL UNIQUE,
          data TEXT NOT NULL,FOREIGN KEY(project_id) REFERENCES projects(id));
        CREATE TABLE IF NOT EXISTS workspaces(id TEXT PRIMARY KEY,project_id TEXT NOT NULL,
          repository_id TEXT NOT NULL,path TEXT NOT NULL UNIQUE,data TEXT NOT NULL,
          FOREIGN KEY(project_id) REFERENCES projects(id),FOREIGN KEY(repository_id) REFERENCES repositories(id));
        CREATE INDEX IF NOT EXISTS workspaces_project ON workspaces(project_id);
        CREATE TABLE IF NOT EXISTS sessions(id TEXT PRIMARY KEY,workspace_id TEXT NOT NULL,
          data TEXT NOT NULL,FOREIGN KEY(workspace_id) REFERENCES workspaces(id));
        CREATE INDEX IF NOT EXISTS sessions_workspace ON sessions(workspace_id);
        ALTER TABLE events ADD COLUMN session_id TEXT;
        CREATE INDEX IF NOT EXISTS events_session ON events(session_id,id);
      `);
      step?.('schema');
      for(const old of legacy) {
        const repo:RepositoryRecord={id:randomUUID(),projectId:old.id,commonDir:'',createdAt:old.createdAt};
        const ws:WorkspaceRecord={id:randomUUID(),projectId:old.id,repositoryId:repo.id,path:old.path,name:'默认工作区',createdAt:old.createdAt};
        const session=makeSession(ws.id,'历史会话',this.#defaultModel,old.createdAt);
        session.messages=old.messages.map(m=>({...m,sessionId:session.id}));
        session.tasks=old.tasks.map(t=>({...t,sessionId:session.id,workspaceId:ws.id,
          approvedAt: t.status==='proposed'?null:t.approvedAt,binding:null}));
        session.runs=old.runs.map(r=>({...r,sessionId:session.id,workspaceId:ws.id,
          model:this.#defaultModel}));
        for(const run of session.runs){
          if(!stoppedLegacyRuns.has(run.id))continue;
          run.status='interrupted';run.pid=null;run.finishedAt=now();run.error='服务中断。未自动重试，已有改动保留。';
          const task=session.tasks.find(task=>task.id===run.taskId);
          if(task){task.status='interrupted';task.error='请先检查仓库改动，再重新制定计划。';}
        }
        const record=projectRecordSchema.parse({id:old.id,name:old.name,createdAt:old.createdAt,
          memory:old.memory.map(memory=>memory.status==='candidate'?{...memory,originSessionId:session.id}:memory),documents:old.documents,repositoryId:repo.id,defaultWorkspaceId:ws.id});
        this.#db.prepare('INSERT INTO repositories VALUES(?,?,?)').run(repo.id,old.id,json(repo));
        this.#db.prepare('INSERT INTO workspaces VALUES(?,?,?,?,?)').run(ws.id,old.id,repo.id,ws.path,json(ws));
        this.#db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(session.id,ws.id,json(sessionRecordSchema.parse(session)));
        this.#db.prepare('UPDATE projects SET data=? WHERE id=?').run(json(record),old.id);
        for(const run of old.runs){
          this.#db.prepare('UPDATE events SET session_id=? WHERE project_id=? AND run_id=?').run(session.id,old.id,run.id);
        }
      }
      step?.('entities');
      const dangling=this.#db.prepare('SELECT COUNT(*) AS n FROM events WHERE session_id IS NULL').get() as {n:number};
      if(dangling.n) throw new UserError('旧执行事件缺少来源会话，迁移已回滚。');
      const counts=this.#db.prepare('SELECT COUNT(*) AS n FROM projects').get() as {n:number};
      if(counts.n!==legacy.length)throw new Error('迁移项目数量不一致。');
      this.#db.exec('PRAGMA user_version=2');step?.('commit');
      this.#db.exec('COMMIT');
    }catch(error){this.#db.exec('ROLLBACK');throw error;}
  }
  migrationVersion(){return (this.#db.prepare('PRAGMA user_version').get() as {user_version:number}).user_version;}
  list():Project[]{
    return this.#db.prepare('SELECT id FROM projects ORDER BY rowid DESC').all()
      .map(row=>this.get(projectId.parse((row as {id:string}).id)));
  }
  #record(id:ProjectId):ProjectRecord {
    const row=this.#db.prepare('SELECT data FROM projects WHERE id=?').get(id);
    if(!row)throw new UserError('找不到该项目。',404);
    return read(projectRecordSchema,row);
  }
  repository(id:ProjectId):RepositoryRecord {
    const row=this.#db.prepare('SELECT data FROM repositories WHERE project_id=?').get(id);
    if(!row)throw new UserError('找不到项目仓库。',404);
    return read(repositoryRecordSchema,row);
  }
  workspaces(id:ProjectId):WorkspaceRecord[]{
    this.#record(id);
    return this.#db.prepare('SELECT data FROM workspaces WHERE project_id=? ORDER BY rowid').all(id)
      .map(row=>read(workspaceRecordSchema,row));
  }
  workspace(id:ProjectId,workspaceId:string):WorkspaceRecord{
    const row=this.#db.prepare('SELECT data FROM workspaces WHERE id=? AND project_id=?').get(workspaceId,id);
    if(!row)throw new UserError('工作区不属于这个项目。',403);
    return read(workspaceRecordSchema,row);
  }
  sessions(id:ProjectId,workspaceId:string):SessionRow[]{
    this.workspace(id,workspaceId);
    return this.#db.prepare('SELECT data FROM sessions WHERE workspace_id=?').all(workspaceId)
      .map(row=>read(sessionRecordSchema,row))
      .map(({id,workspaceId,title,archivedAt,createdAt,updatedAt,lastVisitedAt,runs,tasks,messages})=>({
        id,workspaceId,title,archivedAt,createdAt,updatedAt,lastVisitedAt,
        busy:runs.some(r=>r.status==='running'||(r.status==='interrupted'&&r.pid!==null)),
        lastRunStatus:runs.at(-1)?.status??null,lastTaskStatus:tasks.at(-1)?.status??null,hasMessages:messages.length>0
      })).sort((a,b)=>b.createdAt.localeCompare(a.createdAt)||b.id.localeCompare(a.id));
  }
  session(id:ProjectId,sessionId:string):SessionRecord{
    const row=this.#db.prepare('SELECT s.data AS data,w.project_id AS projectId FROM sessions s JOIN workspaces w ON w.id=s.workspace_id WHERE s.id=?').get(sessionId) as {data:string;projectId:string}|undefined;
    if(!row||row.projectId!==id)throw new UserError('会话不属于这个项目。',403);
    return sessionRecordSchema.parse(JSON.parse(row.data));
  }
  defaultSession(id:ProjectId):SessionRecord {
    const record=this.#record(id);
    const all=this.#db.prepare('SELECT s.data FROM sessions s JOIN workspaces w ON w.id=s.workspace_id WHERE w.project_id=? ORDER BY s.rowid').all(id).map(row=>read(sessionRecordSchema,row));
    if(!all.length)throw new UserError('当前项目还没有会话。',404);
    return all.find(row=>row.workspaceId===record.defaultWorkspaceId && !row.archivedAt)
      ??all.find(row=>!row.archivedAt)??all[0]!;
  }
  view(id:ProjectId,sessionId?:string):ProjectView {
    const record=this.#record(id),session=sessionId?this.session(id,sessionId):this.defaultSession(id);
    const workspace=this.workspace(id,session.workspaceId),repository=this.repository(id);
    const workspaces=this.workspaces(id);
    return {...record,path:workspace.path,messages:session.messages,tasks:session.tasks,runs:session.runs,
      repository,workspace,session,workspaces,sessions:this.sessions(id,workspace.id)};
  }
  get(id:ProjectId):Project{
    const ws=this.workspaces(id);
    return ws.some(w=>this.sessions(id,w.id).length)?this.view(id):this.workspaceView(id,this.#record(id).defaultWorkspaceId);
  }
  deleteProject(id:ProjectId){
    this.#record(id);
    this.#db.exec('BEGIN IMMEDIATE');
    try{
      this.#db.prepare('DELETE FROM events WHERE project_id=?').run(id);
      this.#db.prepare('DELETE FROM sessions WHERE workspace_id IN (SELECT id FROM workspaces WHERE project_id=?)').run(id);
      this.#db.prepare('DELETE FROM workspaces WHERE project_id=?').run(id);
      this.#db.prepare('DELETE FROM repositories WHERE project_id=?').run(id);
      this.#db.prepare('DELETE FROM projects WHERE id=?').run(id);
      this.#db.exec('COMMIT');
    }catch(error){this.#db.exec('ROLLBACK');throw error;}
  }
  deleteSession(id:ProjectId,sid:string){
    this.#db.exec('BEGIN IMMEDIATE');
    try{
      const session=this.session(id,sid),record=this.#record(id);
      const sources=new Set(session.messages.map(message=>'conversation:'+message.id));
      // A retained claim must not outlive the conversation evidence needed to verify it.
      record.memory=record.memory.filter(memory=>
        !(memory.status==='candidate'&&memory.originSessionId===sid)
        &&!memory.evidence.some(item=>sources.has(item.path)));
      for(const memory of record.memory)if(memory.originSessionId===sid)delete memory.originSessionId;
      this.#db.prepare('UPDATE projects SET data=? WHERE id=?').run(json(projectRecordSchema.parse(record)),id);
      this.#db.prepare('DELETE FROM events WHERE project_id=? AND session_id=?').run(id,sid);
      this.#db.prepare('DELETE FROM sessions WHERE id=?').run(sid);
      this.#db.exec('COMMIT');
    }catch(error){this.#db.exec('ROLLBACK');throw error;}
  }
  workspaceView(id:ProjectId,workspaceId:string):WorkspaceView {
    const record=this.#record(id),workspace=this.workspace(id,workspaceId);
    return {...record,path:workspace.path,repository:this.repository(id),workspace,
      workspaces:this.workspaces(id),sessions:this.sessions(id,workspaceId),session:null,
      messages:[],tasks:[],runs:[],memory:record.memory.filter(item=>item.status!=='candidate')};
  }
  add(project:Project,defaultModel:ModelPreference=this.#defaultModel,commonDir:string|null=project.path,defaultIntent:'plan'|'ask'='plan'):Project {
    const id=project.id,repositoryId=randomUUID(),workspaceId=randomUUID();
    const repo:RepositoryRecord={id:repositoryId,projectId:id,commonDir,createdAt:project.createdAt};
    const workspace:WorkspaceRecord={id:workspaceId,projectId:id,repositoryId,path:project.path,name:'默认工作区',createdAt:project.createdAt};
    const session=makeSession(workspaceId,'新任务',defaultModel,project.createdAt);
    session.intent=defaultIntent;
    session.messages=project.messages;session.tasks=project.tasks;session.runs=project.runs;
    const record=projectRecordSchema.parse({id,name:project.name,createdAt:project.createdAt,
      repositoryId,defaultWorkspaceId:workspaceId,memory:project.memory,documents:project.documents});
    this.#db.exec('BEGIN IMMEDIATE');
    try{
      this.#db.prepare('INSERT INTO projects VALUES(?,?,?)').run(id,project.path,json(record));
      this.#db.prepare('INSERT INTO repositories VALUES(?,?,?)').run(repo.id,id,json(repo));
      this.#db.prepare('INSERT INTO workspaces VALUES(?,?,?,?,?)').run(workspace.id,id,repo.id,workspace.path,json(workspace));
      this.#db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(session.id,workspace.id,json(session));
      this.#db.exec('COMMIT');
    }catch(error){this.#db.exec('ROLLBACK');
      if(error instanceof Error&&error.message.includes('UNIQUE'))throw new UserError('该仓库已经添加。',409);
      throw error;}
    return project;
  }
  setCommonDir(id:ProjectId,commonDir:string) {
    const repo=this.repository(id);
    this.#db.prepare('UPDATE repositories SET data=? WHERE id=?').run(json({...repo,commonDir}),repo.id);
  }
  addWorkspace(id:ProjectId,path:string,name:string):WorkspaceRecord {
    const existing=this.#db.prepare('SELECT data FROM workspaces WHERE path=?').get(path);
    if(existing){
      const same=read(workspaceRecordSchema,existing);
      if(same.projectId!==id)throw new UserError('此目录已经绑定到另一个项目。',409);
      return same;
    }
    const repo=this.repository(id);
    const ws=workspaceRecordSchema.parse({id:randomUUID(),projectId:id,repositoryId:repo.id,path,name,createdAt:now()});
    this.#db.prepare('INSERT INTO workspaces VALUES(?,?,?,?,?)').run(ws.id,id,repo.id,path,json(ws));
    return ws;
  }
  renameWorkspace(id:ProjectId,workspaceId:string,name:string):WorkspaceRecord {
    const workspace=workspaceRecordSchema.parse({...this.workspace(id,workspaceId),name});
    this.#db.prepare('UPDATE workspaces SET data=? WHERE id=?').run(json(workspace),workspaceId);
    return workspace;
  }
  newSession(id:ProjectId,workspaceId:string,title='新任务',model:ModelPreference=this.#defaultModel,intent:'plan'|'ask'='plan'):SessionRecord {
    this.workspace(id,workspaceId);
    const session=makeSession(workspaceId,title,model);
    session.intent=intent;
    this.#db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(session.id,workspaceId,json(session));
    return session;
  }
  updateSession(id:ProjectId,sid:string,change:(session:SessionRecord)=>void):SessionRecord {
    this.#db.exec('BEGIN IMMEDIATE');
    try{
      const session=this.session(id,sid);
      change(session);session.updatedAt=now();
      const result=sessionRecordSchema.parse(session);
      this.#db.prepare('UPDATE sessions SET data=? WHERE id=?').run(json(result),sid);
      this.#db.exec('COMMIT');return result;
    }catch(error){this.#db.exec('ROLLBACK');throw error;}
  }
  updateScoped(id:ProjectId,sid:string,change:(project:ProjectView)=>void):ProjectView {
    this.#db.exec('BEGIN IMMEDIATE');
    try{
      const view=this.view(id,sid);
      change(view);
      const validated=projectSchema.parse(view);
      const session=sessionRecordSchema.parse({...view.session,
        messages:validated.messages,tasks:validated.tasks,runs:validated.runs});
      const record=projectRecordSchema.parse({...this.#record(id),
        name:validated.name,memory:validated.memory,documents:validated.documents});
      this.#db.prepare('UPDATE projects SET data=? WHERE id=?').run(json(record),id);
      this.#db.prepare('UPDATE sessions SET data=? WHERE id=?').run(json(session),sid);
      this.#db.exec('COMMIT');return this.view(id,sid);
    }catch(error){this.#db.exec('ROLLBACK');throw error;}
  }
  update(id:ProjectId,change:(project:Project)=>void):Project {
    const sid=this.defaultSession(id).id;
    return this.updateScoped(id,sid,change);
  }
  eventFor(projectId:ProjectId,sessionId:string,runId:RunId,event:AgentEvent){
    const session=this.session(projectId,sessionId);
    if(!session.runs.some(r=>r.id===runId&&(!r.sessionId||r.sessionId===sessionId)))
      throw new UserError('执行不属于该会话。',403);
    this.#db.prepare('INSERT INTO events(project_id,run_id,at,data,session_id) VALUES(?,?,?,?,?)')
      .run(projectId,runId,now(),json(eventSchema.parse({...event,text:event.text.slice(0,16000)})),sessionId);
  }
  event(projectId:ProjectId,runId:RunId,event:AgentEvent){
    this.eventFor(projectId,this.defaultSession(projectId).id,runId,event);
  }
  eventsFor(projectId:ProjectId,sessionId:string,after=0,runId?:RunId):StoredEvent[]{
    const session=this.session(projectId,sessionId);
    if(runId&&!session.runs.some(r=>r.id===runId&&(!r.sessionId||r.sessionId===sessionId)))
      throw new UserError('执行不属于该会话。',403);
    const rows=runId?this.#db.prepare('SELECT id,project_id AS projectId,run_id AS runId,at,data FROM events WHERE session_id=? AND run_id=? ORDER BY id LIMIT 3000').all(sessionId,runId):
      this.#db.prepare('SELECT id,project_id AS projectId,run_id AS runId,at,data FROM events WHERE session_id=? AND id>? ORDER BY id LIMIT 500').all(sessionId,after);
    return rows.map(row=>{
      const x=row as {id:number;projectId:string;runId:string;at:string;data:string};
      return {...eventSchema.parse(JSON.parse(x.data)),id:x.id,projectId:x.projectId,runId:x.runId,at:x.at};
    });
  }
  events(projectId:ProjectId,after=0,runId?:RunId){return this.eventsFor(projectId,this.defaultSession(projectId).id,after,runId);}
  close(){this.#db.close();}
}
