import { randomUUID } from 'node:crypto';
import { basename, isAbsolute, join, relative, resolve } from 'node:path';
import { readFile, realpath, stat } from 'node:fs/promises';
import { Store } from './store.ts';
import { projectId, UserError, userAnswerSchema } from './domain.ts';
import type { PlanEvent, ProjectId, UserAnswer, UserRequest } from './domain.ts';
import { agentView, newAgent, peerActionSchema, peerResultSchema } from './agent-contract.ts';
import type { AgentProcess, AgentRecord, AgentRuntime, PeerAction, PeerResult } from './agent-contract.ts';
import type { PiModelSelection, PiSettings } from './pi-contract.ts';
import { localDirectory } from './repository.ts';
import { recoverAgentProcess } from './process.ts';
import { BUILTIN_AGENTS } from './workspace-contract.ts';
import type { AgentDefinitionInput, WorkspaceSnapshot } from './workspace-contract.ts';
import { taskSummary, taskDetail } from './workspace-view.ts';
import { listAgentSkills } from './agent-skill-catalog.ts';
import { readSavedSessionUsage } from './saved-session-usage.ts';

type Resident = { process:AgentProcess; ready:Promise<void>; generation:number; timer:ReturnType<typeof setTimeout>|null; closing:boolean };
type Request = { controller:AbortController; result:Promise<{text:string}>; done:Promise<void>; runId:string };
type Trail = { agents:string[]; budget:{count:number}; signal?:AbortSignal; pause?:()=>void; resume?:()=>void };
type WaitingInput = { projectId:ProjectId; agentId:string } &
  ({kind:'plan';plan:PlanEvent}|{kind:'user_input';request:UserRequest});
type Waiting = WaitingInput & { runId:string; resolve:(result:PeerResult)=>void; reject:(error:Error)=>void };
const failure = (error:unknown) => error instanceof Error ? error.message.slice(0,1000) : '请求未完成。';
export class Workbench {
  #store:Store; #runtime:AgentRuntime; #directory:string; #settings:()=>PiSettings; #idleMs:number;
  #residents=new Map<string,Resident>(); #active=new Map<string,Request>(); #waiting=new Map<string,Waiting>(); #shuttingDown=false;
  #suspended = new Set<string>();
  #hasExecuting(){return [...this.#active.keys()].some(agentId=>!this.#suspended.has(agentId)&&![...this.#waiting.values()].some(waiting=>waiting.agentId===agentId));}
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
  workspace(): WorkspaceSnapshot {
    return { projects: this.list(), tasks: this.#store.workspace.tasks().map(task => taskSummary(this.#store, task.id)),
      agents: this.#store.workspace.definitions({ includeArchived: true }), skills: listAgentSkills(), busy: this.#hasExecuting() };
  }
  getTask(taskId: string) { return taskDetail(this.#store, taskId); }
  createTask(input: { projectId: ProjectId; title: string; model?: PiModelSelection }) {
    this.#unconfirmed();
    if (this.#hasExecuting()) throw new UserError('已有另一项任务正在执行，请等待或先暂停。', 409);
    this.#store.get(input.projectId); // Return a domain 404 before any FK-constrained workspace insert.
    const definition = this.#store.workspace.definition(BUILTIN_AGENTS.general);
    const model = input.model ?? definition.model ?? this.#settings().agent;
    if (!model.provider || !model.model) throw new UserError('请先选择默认 Agent 模型。', 409);
    if (this.#store.workspace.tasks(input.projectId).length >= 100) throw new UserError('每个项目最多保留 100 项任务。', 409);
    const created = this.#store.workspace.createTask({ ...input, model, definition });
    return taskSummary(this.#store, created.task.id);
  }
  addTaskAgent(input: { taskId: string; definitionId: string }) {
    const definition = this.#store.workspace.definition(input.definitionId);
    this.#store.workspace.joinTask(input.taskId, definition, definition.model ?? this.#settings().agent);
    return taskSummary(this.#store, input.taskId);
  }
  #taskTarget(taskId: string, sessionId?: string) {
    const task = this.#store.workspace.task(taskId);
    const member = this.#store.workspace.participant(taskId, sessionId ?? task.primarySessionId);
    return { task, member };
  }
  sendTaskMessage(input: { taskId: string; sessionId?: string; text: string }) {
    const { task, member } = this.#taskTarget(input.taskId, input.sessionId);
    if (task.paused) throw new UserError('任务已暂停，请使用「调整并继续」。', 409);
    const run = this.sendMessage({ id: task.projectId, agentId: member.sessionId, text: input.text });
    return { runId: run.id };
  }
  async cancelTask(taskId: string) {
    const task = this.#store.workspace.task(taskId);
    const members = this.#store.workspace.participants(taskId);
    for (const member of members) {
      if (this.#active.has(member.sessionId)) this.cancel(task.projectId, member.sessionId);
      else this.#rejectWaiting(member.sessionId, new UserError('任务已停止。'));
    }
    await Promise.all(members.map(member => this.wait(member.sessionId)));
    this.#store.workspace.setPaused(taskId, false);
    return taskSummary(this.#store, taskId);
  }
  async pauseTask(taskId: string) {
    await this.cancelTask(taskId);
    this.#store.workspace.setPaused(taskId, true);
    return taskSummary(this.#store, taskId);
  }
  async exitTask(taskId: string) {
    const task = this.#store.workspace.task(taskId);
    await this.cancelTask(taskId);
    await Promise.all(this.#store.workspace.participants(taskId).map(member => this.exitAgent(task.projectId, member.sessionId)));
  }
  async deleteTask(taskId: string) {
    const task = this.#store.workspace.task(taskId);
    const members = this.#store.workspace.participants(taskId);
    if (members.some(member => this.#active.has(member.sessionId))) throw new UserError('请先暂停或取消任务，再删除记录。', 409);
    for (const member of members) await this.exitAgent(task.projectId, member.sessionId);
    this.#store.workspace.deleteTask(taskId);
  }
  interveneTask(input: { taskId: string; sessionId?: string; text: string }) {
    const { task, member } = this.#taskTarget(input.taskId, input.sessionId);
    const run = this.intervene({ id: task.projectId, agentId: member.sessionId, text: input.text });
    this.#store.workspace.setPaused(task.id, false);
    return { runId: run.id };
  }
  answerTaskRequest(input: { taskId: string; sessionId: string; requestId: string; answer: UserAnswer }) {
    const { task, member } = this.#taskTarget(input.taskId, input.sessionId);
    this.respondToRequest({ id: task.projectId, agentId: member.sessionId, requestId: input.requestId, answer: input.answer });
  }
  answerTaskPlan(input: { taskId: string; sessionId: string; planId: string; revision: number; accepted: boolean }) {
    const { task, member } = this.#taskTarget(input.taskId, input.sessionId);
    this.respondToPlan({ id: task.projectId, agentId: member.sessionId, planId: input.planId, revision: input.revision, accepted: input.accepted });
  }
  taskScreenshot(input: { taskId: string; sessionId: string; eventId: number; path: string }) {
    const { task, member } = this.#taskTarget(input.taskId, input.sessionId);
    return this.readScreenshot({ id: task.projectId, agentId: member.sessionId, eventId: input.eventId, path: input.path });
  }
  saveAgentDefinition(input: AgentDefinitionInput & { id?: string }) { return this.#store.workspace.saveDefinition(input); }
  archiveAgentDefinition(id: string, archived: boolean) { this.#store.workspace.archiveDefinition(id, archived); }
  inspect(id:ProjectId){
    const agents=this.#store.agents.list(id);const titles=new Map(agents.map(agent=>[agent.id,agent.title]));
    const conversation=this.#store.agents.conversation(id).map(message=>({...message,taskId:message.agentId,
      taskTitle:titles.get(message.agentId)??'已删除任务'})).sort((a,b)=>a.at.localeCompare(b.at));
    const pendingPlans=new Map<string,PlanEvent>();const pendingRequests=new Map<string,UserRequest>();
    for(const event of this.#store.agents.pending(id)){
      if(event.plan)pendingPlans.set(event.agentId,event.plan);
      if(event.interaction)pendingRequests.set(event.agentId,event.interaction.request);
    }
    return {...this.#store.get(id),busy:this.projectBusy(id),agents:agents.map(agentView),
      tasks:agents.map(agent=>{const latestRun=this.#store.agents.latestRun(id,agent.id);
        return {...agentView(agent),latestRun,
          pendingPlan:pendingPlans.get(agent.id)??null,
          pendingRequest:pendingRequests.get(agent.id)??null};}),
      conversation,messages:this.#store.messages(id),taskGroups:this.#store.taskGroups(id)};
  }
  detail(id:ProjectId,agentId:string){return {agent:agentView(this.#store.agents.get(id,agentId)),messages:this.#store.agents.messages(id,agentId),runs:this.#store.agents.runs(id,agentId)};}
  events(id:ProjectId,after:number){this.#store.get(id);return this.#store.agents.events(id,after);}
  async readScreenshot(input:{id:ProjectId;agentId:string;eventId:number;path:string}){
    const event=this.#store.agents.storedEvent(input.id,input.agentId,input.eventId);
    if(!event.browser?.screenshots.includes(input.path))throw new UserError('该截图未登记在当前任务事件中。',403);
    let root:string, file:string;
    try {
      root=await realpath(join(this.#directory,'agents',input.agentId,'browser'));
      file=await realpath(resolve(root,input.path));
    } catch { throw new UserError('截图文件不存在或不可读取。',404); }
    const path=relative(root,file);
    if(!path||path==='..'||path.startsWith(`..${'/'}`)||path.startsWith(`..${'\\'}`)||isAbsolute(path))throw new UserError('截图路径超出任务工作区。',403);
    const info=await stat(file);if(!info.isFile())throw new UserError('截图不是普通文件。',403);
    if(info.size>10*1024*1024)throw new UserError('截图超过 10 MiB 大小限制。',413);
    const bytes=await readFile(file);if(bytes.length>10*1024*1024)throw new UserError('截图超过 10 MiB 大小限制。',413);
    if(bytes.length<8||bytes.subarray(0,8).toString('hex')!=='89504e470d0a1a0a')throw new UserError('截图不是有效 PNG 内容。',415);
    return `data:image/png;base64,${bytes.toString('base64')}`;
  }
  async addProject({path,name}:{path:string;name?:string}){
    const canonical=await localDirectory(path);return this.#store.add({id:projectId.parse(randomUUID()),path:canonical,name:name?.trim()||basename(canonical),createdAt:new Date().toISOString()});
  }
  deleteProject(id:ProjectId){
    if(this.#store.agents.list(id).some(a=>this.#residents.has(a.id)||a.pid!==null))throw new UserError('请先退出项目中的 Agent，才能删除项目。',409);
    this.#unconfirmed();this.#store.deleteProject(id);
  }
  deleteAgent(id: ProjectId, agentId: string) {
    const agent = this.#store.agents.get(id, agentId);
    if (this.#active.has(agentId) || [...this.#waiting.values()].some(request => request.agentId === agentId)
      || this.#residents.has(agentId) || agent.pid !== null || ['starting','running','stopping','idle'].includes(agent.status)) {
      throw new UserError('请先停止任务并退出 Agent 进程，才能删除任务。', 409);
    }
    this.#store.agents.delete(id, agentId);
  }
  createAgent(input:{id:ProjectId;title:string;instructions?:string}){
    this.#unconfirmed();this.#store.get(input.id);
    if(this.#hasExecuting())throw new UserError('已有另一项任务正在执行，请等待或先暂停。',409);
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
    const definition = this.#store.workspace.forSession(agentId)?.definition;
    const sessionDirectory=join(this.#directory,'agents',agentId,'sessions');
    this.#record(id,agentId,{status:'starting',generation,action:'正在启动',error:null,exitReason:null});
    let handle:AgentProcess;
    try {handle=this.#runtime.openAgent({agentId,cwd:project.path,directory:join(this.#directory,'pi'),sessionDirectory,
      sessionFile:record.sessionFile,instructions:record.instructions,
      ...(definition ? { definitionId: definition.id, role: definition.role, toolIds: definition.toolIds, skillIds: definition.skillIds } : {}),
      settings:{...record.model,timeoutMinutes:settings.timeoutMinutes,maxTurns:settings.maxTurns}},error=>{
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
    const member=this.#store.workspace.forSession(input.agentId);
    if(member&&this.#store.workspace.definition(member.definitionId).archived)throw new UserError('该 Agent 配置已停用。',409);
    if(this.#hasExecuting()&&!this.#active.has(input.agentId))throw new UserError('已有另一项任务正在执行，请等待或先暂停。',409);
    if(this.#active.has(input.agentId))throw new UserError('Agent 正在处理上一条消息，请等待或停止。',409);
    if(trail.agents.includes(input.agentId)||trail.agents.length>=4)throw new UserError('协作请求形成循环等待或超过 4 层。',409);
    const entry=this.#ensure(input.id,input.agentId);if(entry.timer){clearTimeout(entry.timer);entry.timer=null;}
    const turn=this.#store.agents.startTurn(input.id,input.agentId,input.text,trail.agents.at(-1)??null);
    const controller=new AbortController();const abort=()=>controller.abort();
    trail.signal?.addEventListener('abort',abort,{once:true});if(trail.signal?.aborted)controller.abort();
    const timeout=new AbortController();let timer:ReturnType<typeof setTimeout>|null=null;
    const pause=()=>{if(timer){clearTimeout(timer);timer=null;}};
    const resume=()=>{pause();timer=setTimeout(()=>timeout.abort(),this.#settings().timeoutMinutes*60000+5000);timer.unref();};
    const signal=AbortSignal.any([controller.signal,timeout.signal]);
    const abortWaiting=()=>{this.#rejectWaiting(input.agentId,new UserError('本次请求已停止。'));this.#cancelPending(input.id,input.agentId,turn.id);};
    signal.addEventListener('abort',abortWaiting,{once:true});if(signal.aborted)abortWaiting();resume();
    const next:Trail={agents:[...trail.agents,input.agentId],budget:trail.budget,signal,pause,resume};
    const result=Promise.resolve().then(async()=>{
      await entry.ready;signal.throwIfAborted();
      return entry.process.run({id:turn.id,text:turn.text,signal,onEvent:event=>{
        if(this.#active.get(input.agentId)?.runId!==turn.id)return;
        if (event.usage && this.#store.workspace.forSession(input.agentId))
          this.#store.workspace.recordUsage(input.agentId, event.usageHistorical ? null : turn.id, event.usage);
        if (signal.aborted) return;
        this.#store.agents.event(input.id,input.agentId,turn.id,event);
        if(event.kind==='status')this.#record(input.id,input.agentId,{action:event.text.slice(0,500)});
      },onPeerAction:action=>this.#peer(input.id,input.agentId,action,next)});
    }).then(value=>{signal.throwIfAborted();if(!value.text.trim())throw new UserError('Agent 没有返回有效回复。');
      this.#store.agents.finishTurn(input.id,input.agentId,turn.id,'succeeded',value.text,null);return value;
    }).catch(error=>{
      this.#rejectWaiting(input.agentId,new UserError(signal.aborted?'本次请求已停止。':'本次请求未完成。'));
      this.#cancelPending(input.id,input.agentId,turn.id,signal.aborted?'本次请求已停止。':'本次请求未完成。');
      this.#store.agents.finishTurn(input.id,input.agentId,turn.id,signal.aborted?'cancelled':'failed',null,signal.aborted?'本次请求已停止或超时。':failure(error));throw error;
    }).finally(()=>{
      pause();trail.signal?.removeEventListener('abort',abort);signal.removeEventListener('abort',abortWaiting);controller.abort();this.#active.delete(input.agentId);this.#suspended.delete(input.agentId);
      if(this.#residents.get(input.agentId)===entry&&!entry.closing)this.#idle(input.id,input.agentId,entry);
    });
    const done=result.then(()=>{},()=>{});this.#active.set(input.agentId,{controller,result,done,runId:turn.id});return turn;
  }
  #pending(key:string,waiting:WaitingInput,trail:Trail):Promise<PeerResult>{
    if(this.#waiting.has(key))throw new UserError('相同人工请求已经存在。',409);
    const runId=this.#active.get(waiting.agentId)?.runId;
    if(!runId)throw new UserError('当前任务已结束，不能创建人工请求。',409);
    this.#record(waiting.projectId,waiting.agentId,{action:waiting.kind==='plan'?'等待你确认方案':'等待你处理请求'});
    const pending=this.#store.agents.pending(waiting.projectId);
    if(waiting.kind==='plan'&&!pending.some(event=>{const plan=event.plan;
      return event.runId===runId&&plan?.planId===waiting.plan.planId&&plan.revision===waiting.plan.revision;}))
      this.#store.agents.event(waiting.projectId,waiting.agentId,runId,{kind:'change',text:`方案 ${waiting.plan.revision} 待确认`,exitCode:null,plan:waiting.plan});
    if(waiting.kind==='user_input'&&!pending.some(event=>event.runId===runId&&event.interaction?.requestId===waiting.request.requestId))
      this.#store.agents.event(waiting.projectId,waiting.agentId,runId,{kind:'status',text:'Agent 请求人工处理',exitCode:null,
        interaction:{requestId:waiting.request.requestId,phase:'requested',request:waiting.request,answer:null,reason:null}});
    return new Promise<PeerResult>((resolve,reject)=>{this.#waiting.set(key,{...waiting,runId,resolve,reject});trail.pause?.();})
      .then(result=>{trail.budget.count=0;return result;})
      .finally(()=>{this.#waiting.delete(key);trail.resume?.();});
  }
  async #peer(id:ProjectId,agentId:string,raw:PeerAction,trail:Trail):Promise<PeerResult>{
    trail.signal?.throwIfAborted();if(++trail.budget.count>8)throw new UserError('本次协作已达到 8 次工具调用上限。',409);
    const action=peerActionSchema.parse(raw);
    const member = this.#store.workspace.forSession(agentId);
    if(action.kind==='list')return peerResultSchema.parse({kind:'agents',agents:member
      ? this.#store.workspace.definitions().filter(definition => !definition.archived).map(definition => ({id:definition.id,title:definition.name,status:'exited' as const}))
      : this.#store.agents.list(id).map(a=>({id:a.id,title:a.title,status:a.status}))});
    if (action.kind === 'delegate') {
      if (!member || !member.definition.toolIds.includes('delegate') || member.definition.role === 'specialist')
        throw new UserError('当前参与者没有委派权限。', 403);
      const definition = this.#store.workspace.definition(action.definitionId);
      if (definition.id === member.definitionId) throw new UserError('不能委派给自己或形成循环。', 409);
      if (definition.archived) throw new UserError('该 Agent 配置已停用。', 409);
      if (trail.agents.length >= 4) throw new UserError('协作请求形成循环等待或超过 4 层。', 409);
      const target = this.#store.workspace.joinTask(member.taskId, definition, definition.model ?? this.#settings().agent);
      if (trail.agents.includes(target.session.id)) throw new UserError('协作请求形成循环等待。', 409);
      this.#suspended.add(agentId); trail.pause?.();
      this.#record(id, agentId, { action: '正在等待 ' + definition.name });
      this.#store.agents.event(id, agentId, this.#active.get(agentId)?.runId ?? null,
        { kind: 'status', text: member.definition.name + ' → ' + definition.name + '：' + action.message.slice(0, 400), exitCode: null });
      try {
        const turn = this.sendMessage({ id, agentId: target.session.id, text: action.message }, trail);
        const active = this.#active.get(target.session.id)!;
        const reply = await active.result;
        trail.signal?.throwIfAborted();
        return { kind: 'reply', agentId: target.session.id, runId: turn.id, text: reply.text };
      } finally {
        if (this.#hasExecuting()) this.#active.get(agentId)?.controller.abort();
        this.#suspended.delete(agentId); trail.resume?.();
      }
    }
    if(action.kind==='create'||action.kind==='request')throw new UserError('首版不支持同行协作。',409);
    if(action.kind==='plan'){
      const key=`${agentId}:${action.plan.planId}:${action.plan.revision}`;
      if(action.plan.change==='minor'){
        const plan={...action.plan,phase:'accepted' as const};
        this.#store.agents.event(id,agentId,this.#active.get(agentId)?.runId??null,{kind:'change',text:`方案 ${plan.revision} 已记录`,exitCode:null,plan});
        return {kind:'plan',planId:plan.planId,revision:plan.revision,accepted:true};
      }
      return this.#pending(key,{kind:'plan',projectId:id,agentId,plan:action.plan},trail);
    }
    return this.#pending(`${agentId}:${action.request.requestId}`,{kind:'user_input',projectId:id,agentId,request:action.request},trail);
  }
  respondToPlan(input:{id:ProjectId;agentId:string;planId:string;revision:number;accepted:boolean}){
    const key=`${input.agentId}:${input.planId}:${input.revision}`;const live=this.#waiting.get(key);
    if(live&&live.kind!=='plan')throw new UserError('找不到等待处理的方案或版本已失效。',409);
    const persisted=live?undefined:this.#store.agents.pending(input.id).find(event=>event.agentId===input.agentId&&
      event.plan?.planId===input.planId&&event.plan.revision===input.revision);
    if(!live&&!persisted?.plan)throw new UserError('找不到等待处理的方案或版本已失效。',409);
    if(this.#hasExecuting())throw new UserError('已有另一项任务正在执行，请等待或先暂停。',409);
    const source=live?.kind==='plan'?live.plan:persisted!.plan!;const runId=live?.kind==='plan'?live.runId:persisted!.runId;
    const plan={...source,phase:input.accepted?'accepted' as const:'rejected' as const};
    if(!live)this.sendMessage({id:input.id,agentId:input.agentId,text:`应用恢复后处理此前未确认方案。用户已${input.accepted?'确认':'拒绝'} PlanId=${plan.planId} revision=${plan.revision}。\n方案摘要：${plan.summary}\n方案详情：${plan.details}\n请在同一任务中基于保存的会话和当前页面状态继续；若方案被拒绝，不得按旧方案执行。如仍需人工，请生成新的结构化请求。`});
    this.#store.agents.event(input.id,input.agentId,runId,{kind:input.accepted?'change':'status',
      text:input.accepted?`方案 ${plan.revision} 已确认`:`方案 ${plan.revision} 未接受`,exitCode:null,plan});
    if(live?.kind==='plan'){
      this.#waiting.delete(key);live.resolve({kind:'plan',planId:plan.planId,revision:plan.revision,accepted:input.accepted});
    }
  }
  respondToRequest(input:{id:ProjectId;agentId:string;requestId:string;answer:UserAnswer}){
    const key=`${input.agentId}:${input.requestId}`;const live=this.#waiting.get(key);
    if(live&&live.kind!=='user_input')throw new UserError('找不到等待处理的人工请求或请求已失效。',409);
    const persisted=live?undefined:this.#store.agents.pending(input.id).find(event=>event.agentId===input.agentId&&event.interaction?.requestId===input.requestId);
    if(!live&&!persisted?.interaction)throw new UserError('找不到等待处理的人工请求或请求已失效。',409);
    if(this.#hasExecuting())throw new UserError('已有另一项任务正在执行，请等待或先暂停。',409);
    const answer=userAnswerSchema.parse(input.answer);const request=live?.kind==='user_input'?live.request:persisted!.interaction!.request;
    if(request.kind==='questions'){
      if(!answer.answers||answer.confirmed!==undefined||answer.optionId!==undefined||answer.text!==undefined)
        throw new UserError('请逐题回答当前请求。');
      const replies=new Map<string,NonNullable<UserAnswer['answers']>[number]>();
      for(const reply of answer.answers){
        const question=request.questions.find(question=>question.id===reply.questionId);
        if(!question||replies.has(reply.questionId))throw new UserError('回答包含未知或重复的问题。');
        if(reply.optionId!==undefined&&!question.options.some(option=>option.id===reply.optionId))throw new UserError('请选择当前问题的有效选项。');
        replies.set(reply.questionId,reply);
      }
      if(!answer.answers.some(reply=>reply.optionId||reply.text?.trim()))throw new UserError('请至少选择或填写一项回答，也可以说明尚未确定。');
    }else{
      if(answer.answers!==undefined)throw new UserError('回答格式与当前请求不符。');
      if(request.kind==='confirmation'&&typeof answer.confirmed!=='boolean')throw new UserError('请选择确认或拒绝。');
      if(request.kind==='choice'&&((answer.optionId!==undefined&&!request.options.some(option=>option.id===answer.optionId))||(!answer.optionId&&!answer.text?.trim())))throw new UserError('请选择有效选项或填写回答。');
      if(request.kind==='input'&&!answer.text?.trim())throw new UserError('请输入回答内容。');
    }
    const runId=live?.kind==='user_input'?live.runId:persisted!.runId;
    if(!live){
      // Preserve bounded multiline answers without JSON escaping expanding the recovery turn beyond its limit.
      const response=request.kind==='questions'?request.questions.flatMap(question=>{
        const reply=answer.answers?.find(reply=>reply.questionId===question.id);if(!reply)return [];
        const option=question.options.find(option=>option.id===reply.optionId);
        return [`问题：${question.prompt}\n问题ID：${question.id}\n选项：${option?`${option.label} (${option.id})`:'未选择'}\n回答：${reply.text??''}`];
      }).join('\n\n'):JSON.stringify(answer);
      this.sendMessage({id:input.id,agentId:input.agentId,text:`应用恢复后继续此前中断的人工请求。原请求：${request.prompt}\n用户已明确回答：${response}\n请在同一任务中基于保存的会话和当前页面状态继续，不要假定中断前未确认的浏览器动作已成功。如仍需人工，请生成新的结构化请求。`});
    }
    this.#store.agents.event(input.id,input.agentId,runId,{kind:'status',text:'用户已处理人工请求',exitCode:null,
      interaction:{requestId:request.requestId,phase:'answered',request,answer,reason:null}});
    if(live?.kind==='user_input'){
      this.#waiting.delete(key);live.resolve({kind:'user_input',requestId:request.requestId,answer});
    }
  }
  #rejectWaiting(agentId:string,error:Error){
    for(const [key,waiting] of this.#waiting){if(waiting.agentId!==agentId)continue;this.#waiting.delete(key);
      try {
        if(waiting.kind==='plan')this.#store.agents.event(waiting.projectId,agentId,waiting.runId,
          {kind:'status',text:'方案等待已取消',exitCode:null,plan:{...waiting.plan,phase:'rejected'}});
        else this.#store.agents.event(waiting.projectId,agentId,waiting.runId,{kind:'status',text:'人工请求已取消',exitCode:null,
          interaction:{requestId:waiting.request.requestId,phase:'cancelled',request:waiting.request,answer:null,reason:error.message}});
      } finally { waiting.reject(error); }
    }
  }
  #cancelPending(id:ProjectId,agentId:string,runId:string,reason='本次请求已停止。'){
    for(const event of this.#store.agents.pending(id)){
      if(event.agentId!==agentId||event.runId!==runId)continue;
      if(event.plan)this.#store.agents.event(id,agentId,runId,{kind:'status',text:'方案等待已取消',exitCode:null,plan:{...event.plan,phase:'rejected'}});
      else if(event.interaction)this.#store.agents.event(id,agentId,runId,{kind:'status',text:'人工请求已取消',exitCode:null,
        interaction:{...event.interaction,phase:'cancelled',answer:null,reason}});
    }
  }
  cancel(id:ProjectId,agentId:string){this.#store.agents.get(id,agentId);const active=this.#active.get(agentId);
    if(!active)throw new UserError('该 Agent 没有可停止的请求。',409);
    this.#rejectWaiting(agentId,new UserError('本次请求已停止。'));active.controller.abort();}
  async pauseAgent(id:ProjectId,agentId:string){
    this.cancel(id,agentId);await this.wait(agentId);return agentView(this.#store.agents.get(id,agentId));
  }
  intervene(input:{id:ProjectId;agentId:string;text:string}){
    if(this.#active.has(input.agentId))throw new UserError('请先暂停并等待当前执行停止。',409);
    const text=input.text.trim();if(!text||text.length>4000)throw new UserError('介入内容不能为空且不能超过 4000 字。');
    return this.sendMessage({id:input.id,agentId:input.agentId,
      text:`用户已暂停并介入当前任务。请结合现有行动痕迹、页面状态与以下输入判断：简单、可逆且无敏感副作用的调整可直接继续；复杂或敏感路线先用 submit_plan 与用户讨论，确认前不得执行新的浏览器动作。介入内容：\n${text}`});
  }
  async exitAgent(id:ProjectId,agentId:string,reason:'manual'|'idle'|'shutdown'='manual'){
    const record=this.#store.agents.get(id,agentId);const entry=this.#residents.get(agentId);
    if(!entry){if(record.pid!==null)throw new UserError('Agent 进程退出状态尚未确认，请重新恢复。',409);return;}
    entry.closing=true;if(entry.timer)clearTimeout(entry.timer);
    this.#record(id,agentId,{status:'stopping',action:'正在退出进程',exitReason:reason});
    this.#rejectWaiting(agentId,new UserError('Agent 正在退出。'));this.#active.get(agentId)?.controller.abort();await entry.process.close();await this.#active.get(agentId)?.done;
  }
  async recover(){
    for(const run of this.#store.activeRuns()){
      const confirmedStopped=run.pid===null||await recoverAgentProcess(run.pid,join(this.#directory,'runs',run.id)).catch(()=>false);
      this.#store.finishRun(run.id,'interrupted','服务中断，未自动重试。',confirmedStopped?null:run.pid);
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
    for (const agent of this.#store.agents.all()) {
      if (!agent.sessionFile || agent.pid !== null || !this.#store.workspace.forSession(agent.id)) continue;
      try {
        const entries = await readSavedSessionUsage({ agentId: agent.id, sessionFile: agent.sessionFile,
          sessionDirectory: join(this.#directory, 'agents', agent.id, 'sessions'), cwd: this.#store.get(agent.projectId).path });
        for (const entry of entries) this.#store.workspace.recordUsage(agent.id, null, entry);
      } catch {
        this.#store.agents.event(agent.projectId, agent.id, null,
          { kind: 'error', text: '历史会话用量暂未采集：文件缺失、损坏或归属不符，原文件已保留。', exitCode: null });
      }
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
