import { randomUUID } from 'node:crypto';
import { basename, join } from 'node:path';
import { Store } from './store.ts';
import { projectId, UserError } from './domain.ts';
import type { ProjectId } from './domain.ts';
import { agentView, newAgent, peerActionSchema, peerResultSchema } from './agent-contract.ts';
import type { AgentProcess, AgentRecord, AgentRuntime, PeerAction, PeerResult } from './agent-contract.ts';
import type { PiSettings } from './pi-contract.ts';
import { localDirectory } from './repository.ts';
import { recoverAgentProcess } from './process.ts';

type Resident = { process:AgentProcess; ready:Promise<void>; generation:number; timer:ReturnType<typeof setTimeout>|null; closing:boolean };
type Request = { controller:AbortController; result:Promise<{text:string}>; done:Promise<void>; runId:string };
type Trail = { agents:string[]; budget:{count:number}; signal?:AbortSignal };
const failure = (error:unknown) => error instanceof Error ? error.message.slice(0,1000) : '请求未完成。';
export class Workbench {
  #store:Store; #runtime:AgentRuntime; #directory:string; #settings:()=>PiSettings; #idleMs:number;
  #residents=new Map<string,Resident>(); #active=new Map<string,Request>(); #shuttingDown=false;
  constructor(input:{store:Store;agent:AgentRuntime;directory:string;settings:()=>PiSettings;idleMs?:number}) {
    this.#store=input.store;this.#runtime=input.agent;this.#directory=input.directory;this.#settings=input.settings;this.#idleMs=input.idleMs??10*60000;
  }
  isBusy(){return this.#residents.size>0 || this.#store.activeRuns().length>0 || this.#store.agents.all().some(a=>a.pid!==null);}
  projectBusy(id:ProjectId){return this.#store.agents.list(id).some(a=>this.#active.has(a.id)||['starting','stopping'].includes(a.status));}
  #unconfirmed(){
    if(this.#shuttingDown)throw new UserError('应用正在退出。',409);
    if(this.#store.activeRuns().length || this.#store.agents.all().some(a=>a.pid!==null&&!this.#residents.has(a.id)))
      throw new UserError('旧执行进程的停止状态尚未确认，暂时禁止启动新请求。',409);
  }
  list(){return this.#store.list().map(project=>({...project,busy:this.projectBusy(project.id)}));}
  inspect(id:ProjectId){return {...this.#store.get(id),busy:this.projectBusy(id),agents:this.#store.agents.list(id).map(agentView),
    messages:this.#store.messages(id),taskGroups:this.#store.taskGroups(id)};}
  detail(id:ProjectId,agentId:string){return {agent:agentView(this.#store.agents.get(id,agentId)),messages:this.#store.agents.messages(id,agentId),runs:this.#store.agents.runs(id,agentId)};}
  events(id:ProjectId,after:number){this.#store.get(id);return this.#store.agents.events(id,after);}
  async addProject({path,name}:{path:string;name?:string}){
    const canonical=await localDirectory(path);return this.#store.add({id:projectId.parse(randomUUID()),path:canonical,name:name?.trim()||basename(canonical),createdAt:new Date().toISOString()});
  }
  deleteProject(id:ProjectId){
    if(this.#store.agents.list(id).some(a=>this.#residents.has(a.id)||a.pid!==null))throw new UserError('请先退出项目中的 Agent，才能删除项目。',409);
    this.#unconfirmed();this.#store.deleteProject(id);
  }
  createAgent(input:{id:ProjectId;title:string;instructions?:string}){
    this.#unconfirmed();this.#store.get(input.id);
    if(!this.#settings().agent.provider||!this.#settings().agent.model)throw new UserError('请先选择默认 Agent 模型。',409);
    if(this.#store.agents.list(input.id).length>=100)throw new UserError('每个项目最多保留 100 个 Agent。',409);
    return agentView(this.#store.agents.create(newAgent({projectId:input.id,title:input.title,instructions:input.instructions,model:this.#settings().agent})));
  }
  #record(id:ProjectId,agentId:string,patch:Partial<AgentRecord>){return this.#store.agents.save({...this.#store.agents.get(id,agentId),...patch});}
  #ensure(id:ProjectId,agentId:string):Resident{
    this.#unconfirmed();
    const record=this.#store.agents.get(id,agentId);const existing=this.#residents.get(agentId);
    if(existing){if(existing.closing)throw new UserError('Agent 正在退出，请稍后重启。',409);return existing;}
    if(this.#residents.size>=4)throw new UserError('最多同时运行 4 个 Agent，请先退出空闲 Agent。',409);
    const settings=this.#settings();const project=this.#store.get(id);const generation=record.generation+1;
    const sessionDirectory=join(this.#directory,'agents',agentId,'sessions');
    this.#record(id,agentId,{status:'starting',generation,action:'正在启动',error:null,exitReason:null});
    let handle:AgentProcess;
    try {handle=this.#runtime.openAgent({agentId,cwd:project.path,directory:join(this.#directory,'pi'),sessionDirectory,
      sessionFile:record.sessionFile,instructions:record.instructions,settings:{...record.model,timeoutMinutes:settings.timeoutMinutes,maxTurns:settings.maxTurns}},error=>{
      const entry=this.#residents.get(agentId);if(entry?.generation!==generation)return;
      if(entry.timer)clearTimeout(entry.timer);this.#residents.delete(agentId);
      const current=this.#store.agents.get(id,agentId);
      const detail=error??(current.status==='failed'?current.error:null);
      this.#record(id,agentId,{pid:null,status:detail?'failed':'exited',action:detail??'进程已退出',error:detail,exitReason:entry.closing?current.exitReason:'crash'});
    }, pid=>{if(this.#store.agents.get(id,agentId).generation===generation)this.#record(id,agentId,{pid});});}catch(error){this.#record(id,agentId,{status:'failed',action:'启动失败',error:failure(error)});throw error;}
    const entry:Resident={process:handle,generation,timer:null,closing:false,ready:Promise.resolve()};
    this.#residents.set(agentId,entry);
    entry.ready=handle.ready.then(({pid,sessionFile})=>{
      if(this.#residents.get(agentId)!==entry)throw new UserError('Agent 启动已中断。');
      this.#record(id,agentId,{pid,sessionFile,status:entry.closing?'stopping':this.#active.has(agentId)?'running':'idle',action:entry.closing?'正在退出':this.#active.has(agentId)?'正在处理消息':'等待消息'});
      if(!this.#active.has(agentId)&&!entry.closing)this.#idle(id,agentId,entry);
    }).catch(async error=>{
      if(this.#residents.get(agentId)===entry){
        this.#record(id,agentId,{status:'failed',action:'启动失败',error:failure(error)});
        try{await handle.close();}catch{/* Retain the handle and PID until exit is confirmed. */}
      }
      throw error;
    });
    void entry.ready.catch(()=>{});return entry;
  }
  async startAgent(id:ProjectId,agentId:string){await this.#ensure(id,agentId).ready;return agentView(this.#store.agents.get(id,agentId));}
  #idle(id:ProjectId,agentId:string,entry:Resident){
    if(entry.timer)clearTimeout(entry.timer);
    entry.timer=setTimeout(()=>{if(this.#residents.get(agentId)===entry&&!this.#active.has(agentId))void this.exitAgent(id,agentId,'idle').catch(()=>{});},this.#idleMs);entry.timer.unref();
  }
  sendMessage(input:{id:ProjectId;agentId:string;text:string},trail:Trail={agents:[],budget:{count:0}}){
    if(this.#active.has(input.agentId))throw new UserError('Agent 正在处理上一条消息，请等待或停止。',409);
    if(trail.agents.includes(input.agentId)||trail.agents.length>=4)throw new UserError('协作请求形成循环等待或超过 4 层。',409);
    const entry=this.#ensure(input.id,input.agentId);if(entry.timer){clearTimeout(entry.timer);entry.timer=null;}
    const turn=this.#store.agents.startTurn(input.id,input.agentId,input.text,trail.agents.at(-1)??null);
    const controller=new AbortController();const abort=()=>controller.abort();
    trail.signal?.addEventListener('abort',abort,{once:true});if(trail.signal?.aborted)controller.abort();
    const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(this.#settings().timeoutMinutes*60000+5000)]);
    const next:Trail={agents:[...trail.agents,input.agentId],budget:trail.budget,signal};
    const result=Promise.resolve().then(async()=>{
      await entry.ready;signal.throwIfAborted();
      return entry.process.run({id:turn.id,text:turn.text,signal,onEvent:event=>{
        if(this.#active.get(input.agentId)?.runId!==turn.id)return;
        this.#store.agents.event(input.id,input.agentId,turn.id,event);
        if(event.kind==='status')this.#record(input.id,input.agentId,{action:event.text.slice(0,500)});
      },onPeerAction:action=>this.#peer(input.id,input.agentId,action,next)});
    }).then(value=>{signal.throwIfAborted();if(!value.text.trim())throw new UserError('Agent 没有返回有效回复。');
      this.#store.agents.finishTurn(input.id,input.agentId,turn.id,'succeeded',value.text,null);return value;
    }).catch(error=>{
      this.#store.agents.finishTurn(input.id,input.agentId,turn.id,signal.aborted?'cancelled':'failed',null,signal.aborted?'本次请求已停止或超时。':failure(error));throw error;
    }).finally(()=>{
      trail.signal?.removeEventListener('abort',abort);controller.abort();this.#active.delete(input.agentId);
      if(this.#residents.get(input.agentId)===entry&&!entry.closing)this.#idle(input.id,input.agentId,entry);
    });
    const done=result.then(()=>{},()=>{});this.#active.set(input.agentId,{controller,result,done,runId:turn.id});return turn;
  }
  async #peer(id:ProjectId,agentId:string,raw:PeerAction,trail:Trail):Promise<PeerResult>{
    trail.signal?.throwIfAborted();if(++trail.budget.count>8)throw new UserError('本次协作已达到 8 次工具调用上限。',409);
    const action=peerActionSchema.parse(raw);let result:PeerResult;
    if(action.kind==='list')result={kind:'agents',agents:this.#store.agents.list(id).map(a=>({id:a.id,title:a.title,status:a.status}))};
    else if(action.kind==='create'){
      const agent=this.createAgent({id,title:action.title,instructions:action.instructions});result={kind:'created',agent:{id:agent.id,title:agent.title,status:agent.status}};
    }else{
      this.#store.agents.get(id,action.agentId);
      this.#store.agents.event(id,agentId,this.#active.get(agentId)?.runId??null,{kind:'status',text:`请求 Agent：${action.agentId}`,exitCode:null});
      const run=this.sendMessage({id,agentId:action.agentId,text:action.message},trail);
      const value=await this.#active.get(action.agentId)!.result;result={kind:'reply',agentId:action.agentId,runId:run.id,text:value.text};
    }
    return peerResultSchema.parse(result);
  }
  cancel(id:ProjectId,agentId:string){this.#store.agents.get(id,agentId);const active=this.#active.get(agentId);
    if(!active)throw new UserError('该 Agent 没有可停止的请求。',409);active.controller.abort();}
  async exitAgent(id:ProjectId,agentId:string,reason:'manual'|'idle'|'shutdown'='manual'){
    const record=this.#store.agents.get(id,agentId);const entry=this.#residents.get(agentId);
    if(!entry){if(record.pid!==null)throw new UserError('Agent 进程退出状态尚未确认，请重新恢复。',409);return;}
    entry.closing=true;if(entry.timer)clearTimeout(entry.timer);
    this.#record(id,agentId,{status:'stopping',action:'正在退出进程',exitReason:reason});
    this.#active.get(agentId)?.controller.abort();await entry.process.close();await this.#active.get(agentId)?.done;
  }
  async recover(){
    for(const run of this.#store.activeRuns()){
      const confirmedStopped=run.pid===null||await recoverAgentProcess(run.pid,join(this.#directory,'runs',run.id)).catch(()=>false);
      this.#store.finishRun(run.id,'interrupted','服务中断，未自动重试。');if(!confirmedStopped)this.#store.setRunPid(run.id,run.pid);
    }
    for(const agent of this.#store.agents.all()){
      if(this.#residents.has(agent.id))continue;
      const unfinished=this.#store.agents.runs(agent.projectId,agent.id).some(run=>run.status==='running');
      if(agent.pid===null&&!unfinished&&!['starting','idle','running','stopping'].includes(agent.status))continue;
      const pid=agent.pid;
      const confirmedStopped=pid===null||await recoverAgentProcess(pid,join(this.#directory,'agents',agent.id,'sessions',`process-${agent.id}`)).catch(()=>false);
      if(agent.lastRunId){const run=this.#store.agents.runs(agent.projectId,agent.id).find(r=>r.id===agent.lastRunId);
        if(run?.status==='running')this.#store.agents.finishTurn(agent.projectId,agent.id,run.id,'interrupted',null,'服务中断，未自动重试。');}
      this.#record(agent.projectId,agent.id,{pid:confirmedStopped?null:pid,status:'interrupted',action:confirmedStopped?'已中断，可重新启动':'旧进程退出尚未确认',error:confirmedStopped?null:'旧进程退出尚未确认',exitReason:'crash'});
    }
  }
  async wait(agentId:string){await this.#active.get(agentId)?.done;}
  async shutdown(){
    this.#shuttingDown=true;
    const results=await Promise.allSettled(this.#store.agents.all().filter(a=>this.#residents.has(a.id)).map(a=>this.exitAgent(a.projectId,a.id,'shutdown')));
    const failed=results.find(r=>r.status==='rejected');
    if(failed?.status==='rejected'){this.#shuttingDown=false;throw failed.reason;}
    await Promise.all([...this.#active.values()].map(a=>a.done));
  }
}
