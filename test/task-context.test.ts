import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { FakeRuntime,fixture,tick,waitForAbort } from './agent-fixture.ts';
import type { PeerResult } from '../src/agent-contract.ts';

test('动态平级协作：任意 Agent 列出、创建同伴并请求回复，保留发送方及独立运行记录',async()=>{
 let observed:PeerResult|null=null;
 const runtime=new FakeRuntime(async(turn,agent)=>{
  if(agent.instructions==='评审要求')return {text:`已评审：${turn.text}`};
  const created=await turn.onPeerAction({kind:'create',title:'需求评审',instructions:'评审要求'});
  assert.equal(created.kind,'created');if(created.kind!=='created')throw Error('create failed');
  const listed=await turn.onPeerAction({kind:'list'});assert.equal(listed.kind,'agents');if(listed.kind==='agents')assert.equal(listed.agents.length,2);
  observed=await turn.onPeerAction({kind:'request',agentId:created.agent.id,message:'分析新增搜索'});
  assert.equal(observed.kind,'reply');return {text:observed.kind==='reply'?`汇总：${observed.text}`:'失败'};
 });
 const f=await fixture(runtime);try{
  f.lead.sendMessage({id:f.project.id,agentId:f.agent.id,text:'请找同伴评审'});await f.lead.wait(f.agent.id);
  assert.match(f.lead.detail(f.project.id,f.agent.id).messages.at(-1)?.text??'',/汇总：已评审/);
  const peer=f.lead.inspect(f.project.id).agents.find(a=>a.id!==f.agent.id);assert.ok(peer);assert.equal(peer.status,'idle');
  const peerRun=f.lead.detail(f.project.id,peer.id).runs[0];assert.equal(peerRun?.senderAgentId,f.agent.id);assert.equal(peerRun?.status,'succeeded');
  assert.equal(runtime.opens.length,2);assert.ok(observed);
  assert.equal(f.lead.inspect(f.project.id).taskGroups.length,0);
 }finally{await f.close();}
});

test('协作列表与请求受项目边界约束，工具不能注入项目或模型参数',async()=>{
 let foreignId='';const runtime=new FakeRuntime(async turn=>{
  const list=await turn.onPeerAction({kind:'list'});assert.equal(list.kind,'agents');if(list.kind==='agents')assert.equal(list.agents.some(a=>a.id===foreignId),false);
  await assert.rejects(turn.onPeerAction({kind:'request',agentId:foreignId,message:'越权'}),/找不到|不属于/);
  await assert.rejects(turn.onPeerAction(JSON.parse('{"kind":"create","title":"非法","instructions":"","projectId":"override"}')));
  return {text:'边界校验完成'};
 });const f=await fixture(runtime);try{
  const otherPath=join(f.root,'other');await mkdir(otherPath);const other=await f.lead.addProject({path:otherPath});foreignId=f.lead.createAgent({id:other.id,title:'私有 Agent'}).id;
  f.lead.sendMessage({id:f.project.id,agentId:f.agent.id,text:'查看同伴'});await f.lead.wait(f.agent.id);
  assert.equal(f.lead.detail(f.project.id,f.agent.id).runs[0]?.status,'succeeded');assert.deepEqual(f.lead.detail(other.id,foreignId).messages,[]);assert.equal(runtime.opens.length,1);
 }finally{await f.close();}
});

test('循环请求及时失败并回收活动状态，不形成 A 等 B 等 A 死锁',async()=>{
 let a='',b='';const runtime=new FakeRuntime(async(turn,agent)=>{
  const target=agent.agentId===a?b:a;const result=await turn.onPeerAction({kind:'request',agentId:target,message:'互相等待'});
  return {text:result.kind==='reply'?result.text:'unexpected'};
 });const f=await fixture(runtime);try{
  a=f.agent.id;b=f.lead.createAgent({id:f.project.id,title:'B'}).id;
  f.lead.sendMessage({id:f.project.id,agentId:a,text:'开始'});await f.lead.wait(a);
  assert.equal(f.lead.detail(f.project.id,a).runs[0]?.status,'failed');assert.equal(f.lead.detail(f.project.id,b).runs[0]?.status,'failed');assert.equal(f.lead.projectBusy(f.project.id),false);
  assert.match(f.lead.detail(f.project.id,a).messages.at(-1)?.text??'',/正在处理|循环/);
 }finally{await f.close();}
});

test('停止发起方传播到其等待同伴，独立并行 Agent 保持运行',async()=>{
 let a='',b='',c='';const runtime=new FakeRuntime(async(turn,agent)=>{
  if(agent.agentId===a){await turn.onPeerAction({kind:'request',agentId:b,message:'同伴长任务'});return {text:'不应成功'};}
  return waitForAbort(turn.signal);
 });const f=await fixture(runtime);try{
  a=f.agent.id;b=f.lead.createAgent({id:f.project.id,title:'B'}).id;c=f.lead.createAgent({id:f.project.id,title:'独立 C'}).id;
  f.lead.sendMessage({id:f.project.id,agentId:a,text:'发起协作'});f.lead.sendMessage({id:f.project.id,agentId:c,text:'独立任务'});await tick();
  assert.equal(f.lead.detail(f.project.id,b).runs[0]?.status,'running');f.lead.cancel(f.project.id,a);await Promise.all([f.lead.wait(a),f.lead.wait(b)]);
  assert.equal(f.lead.detail(f.project.id,b).runs[0]?.status,'cancelled');assert.equal(f.lead.detail(f.project.id,c).runs[0]?.status,'running');
  f.lead.cancel(f.project.id,c);await f.lead.wait(c);
 }finally{await f.close();}
});

test('协作调用和同时驻留数量有上限，shutdown 等待当前请求结束并回收所有进程',async()=>{
 const runtime=new FakeRuntime(async turn=>{for(let n=0;n<8;n++)await turn.onPeerAction({kind:'list'});await assert.rejects(turn.onPeerAction({kind:'list'}),/8 次/);return {text:'已限制'};});const f=await fixture(runtime);try{
  f.lead.sendMessage({id:f.project.id,agentId:f.agent.id,text:'工具上限'});await f.lead.wait(f.agent.id);
  assert.equal(f.lead.detail(f.project.id,f.agent.id).runs[0]?.status,'succeeded');
  assert.equal(f.lead.detail(f.project.id,f.agent.id).messages.at(-1)?.text,'已限制');
  const ids=[f.agent.id];for(let n=0;n<4;n++)ids.push(f.lead.createAgent({id:f.project.id,title:`同伴 ${n}`}).id);
  for(const id of ids.slice(1,4))await f.lead.startAgent(f.project.id,id);
  await assert.rejects(f.lead.startAgent(f.project.id,ids[4]!),/4 个/);
  runtime.onRun=turn=>waitForAbort(turn.signal);f.lead.sendMessage({id:f.project.id,agentId:f.agent.id,text:'退出中的请求'});await tick();await f.lead.shutdown();
  assert.equal(runtime.closes.length,4);assert.equal(f.lead.isBusy(),false);assert.equal(f.lead.detail(f.project.id,f.agent.id).runs[0]?.status,'cancelled');
  await assert.rejects(f.lead.startAgent(f.project.id,f.agent.id),/正在退出/);
 }finally{await f.close();}
});
