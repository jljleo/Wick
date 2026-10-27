import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../src/store.ts';
import { Workbench } from '../src/workbench.ts';
import type { AgentOpen, AgentProcess, AgentRuntime } from '../src/agent-contract.ts';
import { defaultPiSettings } from '../src/pi-contract.ts';

export type TurnInput = Parameters<AgentProcess['run']>[0];
export type RunHandler = (turn: TurnInput, agent: AgentOpen) => Promise<{text:string}>;
export const tick = () => new Promise<void>(resolve => setImmediate(resolve));
export const settings = () => ({ ...defaultPiSettings(), agent: { provider:'fixture',model:'model',thinkingLevel:'medium' as const } });
export class FakeRuntime implements AgentRuntime {
  opens: AgentOpen[] = []; closes: string[] = []; pids = new Map<string,number>();
  onRun: RunHandler; failOpen: Error | null = null; failReady: Error | null = null;
  constructor(onRun: RunHandler = async turn => ({ text:`回复：${turn.text}` })) { this.onRun=onRun; }
  openAgent(input:AgentOpen,onExit:(error:string|null)=>void,onSpawn?:(pid:number)=>void):AgentProcess {
    if(this.failOpen)throw this.failOpen;
    this.opens.push(input); const pid=40000+this.opens.length;this.pids.set(input.agentId,pid);queueMicrotask(()=>onSpawn?.(pid));
    let closed=false;
    return {ready:this.failReady?Promise.reject(this.failReady):Promise.resolve({pid,sessionFile:input.sessionFile??join(input.sessionDirectory,'session.jsonl')}),
      run:turn=>this.onRun(turn,input),close:async()=>{if(!closed){closed=true;this.closes.push(input.agentId);onExit(null);}}};
  }
}
export async function fixture(runtime=new FakeRuntime(),idleMs=600000) {
  const root=await mkdtemp(join(tmpdir(),'goallead-flat-'));const repo=join(root,'repo');await mkdir(repo);
  const db=join(root,'data','state.sqlite');const store=new Store(db);
  const lead=new Workbench({store,agent:runtime,directory:join(root,'data'),settings,idleMs});
  const project=await lead.addProject({path:repo});
  const agent=lead.createAgent({id:project.id,title:'项目分析'});
  return {root,repo,db,store,lead,project,agent,runtime,async close(){await lead.shutdown();store.close();await rm(root,{recursive:true,force:true});}};
}
export function waitForAbort(signal:AbortSignal):Promise<never>{
  signal.throwIfAborted();return new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(new Error('aborted')),{once:true}));
}
