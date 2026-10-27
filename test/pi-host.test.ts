import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { PiHost } from '../src/pi-host.ts';
import type { PiChannel } from '../src/pi-host.ts';
import { defaultPiSettings, piWorkerInputSchema } from '../src/pi-contract.ts';
import { residentInputSchema } from '../src/agent-protocol.ts';
import type { ResidentInput,ResidentOutput } from '../src/agent-protocol.ts';
import type { AgentOpen,AgentProcess } from '../src/agent-contract.ts';
import { UserError } from '../src/domain.ts';

const settings=()=>({...defaultPiSettings(),agent:{provider:'fixture',model:'model',thinkingLevel:'medium' as const}});
async function harness(onResident:(input:ResidentInput,emit:(value:ResidentOutput)=>void)=>void){
 const directory=await mkdtemp(join(tmpdir(),'goallead-host-'));const received:ResidentInput[]=[];const markers:string[]=[];const channels:PiChannel[]=[];const escaped:unknown[]=[];let residentExited=false;
 const host=new PiHost({directory,busy:()=>false,spawn:marker=>{
  markers.push(marker);let message:(raw:unknown)=>void=()=>{};let exit:(code:number|null)=>void=()=>{};let closed=false;
  const channel:PiChannel={send(raw){const cloned=structuredClone(raw);
   if(cloned.kind==='inspect'){piWorkerInputSchema.parse(cloned);queueMicrotask(()=>{message({kind:'catalog',catalog:[{id:'fixture',name:'Fixture',configured:true,authTypes:['api_key'],models:[{id:'model',name:'Model',thinkingLevels:['medium']}]}]});message({kind:'done'});closed=true;exit(0);});return;}
   const input=residentInputSchema.parse(cloned);received.push(input);queueMicrotask(()=>{
    if(input.kind==='agent_open'){message({kind:'agent_ready',sessionFile:input.input.sessionFile??join(input.input.sessionDirectory,'session.jsonl')});return;}
    if(input.kind==='agent_close'){closed=true;residentExited=true;exit(0);return;}
    try{onResident(input,value=>message(value));}catch(error){escaped.push(error);}
   });
  },onMessage(fn){message=fn;},onExit(fn){exit=fn;},onSpawn(fn){queueMicrotask(()=>fn(43000+channels.length));},kill(){if(!closed){closed=true;residentExited=true;queueMicrotask(()=>exit(1));}}};channels.push(channel);return channel;
 }});
 await host.load();await host.configure(settings());
 const input:AgentOpen={agentId:randomUUID(),cwd:directory,directory,sessionDirectory:join(directory,'sessions'),sessionFile:null,instructions:'只读分析',settings:{...settings().agent,timeoutMinutes:5,maxTurns:16}};
 return {directory,host,input,received,markers,escaped,exited:()=>residentExited,async close(){await host.shutdown();await rm(directory,{recursive:true,force:true});}};
}
const turn=(text:string,onPeerAction:Parameters<AgentProcess['run']>[0]['onPeerAction']=async()=>({kind:'agents',agents:[]}))=>({id:randomUUID(),text,signal:new AbortController().signal,onEvent:()=>{},onPeerAction});

test('BUG-0039：真实 PiHost resident 通道仅传可克隆 DTO，同一通道承载多轮且结果不退出进程',async()=>{
 const h=await harness((input,emit)=>{if(input.kind==='agent_turn'){emit({kind:'agent_event',runId:input.runId,event:{kind:'message',text:'增量',exitCode:null}});emit({kind:'agent_result',runId:input.runId,text:`回复：${input.text}`});}});
 try{
  const exits:(string|null)[]=[];const process=h.host.openAgent(h.input,error=>exits.push(error));const ready=await process.ready;assert.ok(ready.pid>0);
  const events:string[]=[];for(const text of ['第一条','第二条']){const result=await process.run({...turn(text),onEvent:event=>events.push(event.text)});assert.equal(result.text,`回复：${text}`);}
  assert.deepEqual(events,['增量','增量']);assert.deepEqual(exits,[]);assert.equal(h.exited(),false);
  assert.equal(h.received.filter(m=>m.kind==='agent_open').length,1);assert.equal(h.received.filter(m=>m.kind==='agent_turn').length,2);
  const run=h.received.find(m=>m.kind==='agent_turn');assert.ok(run);assert.deepEqual(Object.keys(run).sort(),['kind','runId','text']);
  assert.equal(h.markers.at(-1),join(h.input.sessionDirectory,`process-${h.input.agentId}`));
  await process.close();assert.equal(h.exited(),true);assert.deepEqual(exits,[null]);
 }finally{await h.close();}
});

test('平级工具请求携带当前 runId，可信回调结果回传并继续当前消息',async()=>{
 const requestId=randomUUID();let asked:string|null=null;
 const h=await harness((input,emit)=>{
  if(input.kind==='agent_turn'){asked=input.runId;emit({kind:'peer_request',runId:input.runId,requestId,action:{kind:'list'}});}
  if(input.kind==='peer_result'){assert.equal(input.runId,asked);assert.equal(input.requestId,requestId);assert.equal(input.result.ok,true);emit({kind:'agent_result',runId:input.runId,text:'工具结果已收到'});}
 });try{
  const process=h.host.openAgent(h.input,()=>{});const actions:unknown[]=[];
  const result=await process.run(turn('查看同伴',async action=>{actions.push(action);return {kind:'agents',agents:[]};}));
  assert.equal(result.text,'工具结果已收到');assert.deepEqual(actions,[{kind:'list'}]);assert.ok(h.received.some(m=>m.kind==='peer_result'));await process.close();
 }finally{await h.close();}
});

for(const mode of ['sync','async'] as const)test(`BUG-0049：平级工具回调 ${mode} 失败返回工具错误并隐藏未知错误细节`,async()=>{
 const requestId=randomUUID();const h=await harness((input,emit)=>{
  if(input.kind==='agent_turn')emit({kind:'peer_request',runId:input.runId,requestId,action:{kind:'list'}});
  if(input.kind==='peer_result')emit({kind:'agent_result',runId:input.runId,text:'错误已处理'});
 });try{
  const process=h.host.openAgent(h.input,()=>{});
  const callback=()=>{if(mode==='sync')throw new UserError('找不到 Agent。',404);return Promise.reject(Error('fixture-secret-must-not-leak'));};
  const result=await process.run(turn('工具失败',callback));assert.equal(result.text,'错误已处理');assert.deepEqual(h.escaped,[]);
  const reply=h.received.find(m=>m.kind==='peer_result');assert.ok(reply?.kind==='peer_result');assert.deepEqual(reply.result,{ok:false,error:mode==='sync'?'找不到 Agent。':'协作请求未完成。'});await process.close();
 }finally{await h.close();}
});

test('旧 runId 的文本与工具请求不污染当前轮，取消确认后进程仍可继续',async()=>{
 const stale=randomUUID();let turns=0;const h=await harness((input,emit)=>{
  if(input.kind==='agent_turn'){
   emit({kind:'agent_event',runId:stale,event:{kind:'message',text:'旧片段',exitCode:null}});
   emit({kind:'peer_request',runId:stale,requestId:randomUUID(),action:{kind:'list'}});
   emit({kind:'agent_result',runId:stale,text:'旧结果'});
   if(++turns>1)emit({kind:'agent_result',runId:input.runId,text:'继续成功'});
  }else if(input.kind==='agent_cancel')emit({kind:'agent_error',runId:input.runId,error:'当前请求已停止'});
 });try{
  const process=h.host.openAgent(h.input,()=>{});const controller=new AbortController();let tools=0;const events:string[]=[];
  const first=process.run({...turn('取消',async()=>{tools++;return {kind:'agents',agents:[]};}),signal:controller.signal,onEvent:event=>events.push(event.text)});
  await new Promise(resolve=>setImmediate(resolve));controller.abort();await assert.rejects(first,/停止/);assert.equal(h.exited(),false);
  assert.deepEqual(events,[]);assert.equal(tools,0);assert.equal((await process.run(turn('继续'))).text,'继续成功');await process.close();
 }finally{await h.close();}
});
