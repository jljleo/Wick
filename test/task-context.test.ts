import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { FakeRuntime,fixture,tick,waitForAbort } from './agent-fixture.ts';

test('单任务范围：创建或请求同行会被拒绝，不产生额外 Agent 或 turn',async()=>{
 const runtime=new FakeRuntime(async turn=>{
  const listed=await turn.onPeerAction({kind:'list'});assert.equal(listed.kind,'agents');
  if(listed.kind==='agents')assert.equal(listed.agents.length,1);
  await assert.rejects(turn.onPeerAction({kind:'create',title:'需求评审',instructions:'评审要求'}),/同行协作/);
  await assert.rejects(turn.onPeerAction({kind:'request',agentId:f.agent.id,message:'绕过限制'}),/同行协作/);
  return {text:'未启动同行'};
 });
 const f=await fixture(runtime);try{
  f.lead.sendMessage({id:f.project.id,agentId:f.agent.id,text:'尝试同行协作'});await f.lead.wait(f.agent.id);
  assert.equal(f.lead.detail(f.project.id,f.agent.id).messages.at(-1)?.text,'未启动同行');
  assert.equal(f.lead.inspect(f.project.id).agents.length,1);assert.equal(runtime.opens.length,1);
  assert.equal(f.lead.inspect(f.project.id).taskGroups.length,0);
 }finally{await f.close();}
});

test('协作列表与请求受项目边界约束，工具不能注入项目或模型参数',async()=>{
 let foreignId='';const runtime=new FakeRuntime(async turn=>{
  const list=await turn.onPeerAction({kind:'list'});assert.equal(list.kind,'agents');if(list.kind==='agents')assert.equal(list.agents.some(a=>a.id===foreignId),false);
  await assert.rejects(turn.onPeerAction({kind:'request',agentId:foreignId,message:'越权'}),/同行协作/);
  await assert.rejects(turn.onPeerAction(JSON.parse('{"kind":"create","title":"非法","instructions":"","projectId":"override"}')));
  return {text:'边界校验完成'};
 });const f=await fixture(runtime);try{
  const otherPath=join(f.root,'other');await mkdir(otherPath);const other=await f.lead.addProject({path:otherPath});foreignId=f.lead.createAgent({id:other.id,title:'私有 Agent'}).id;
  f.lead.sendMessage({id:f.project.id,agentId:f.agent.id,text:'查看同伴'});await f.lead.wait(f.agent.id);
  assert.equal(f.lead.detail(f.project.id,f.agent.id).runs[0]?.status,'succeeded');assert.deepEqual(f.lead.detail(other.id,foreignId).messages,[]);assert.equal(runtime.opens.length,1);
 }finally{await f.close();}
});

test('同行请求在首个入口即被拒绝，不启动目标任务或形成等待',async()=>{
 let a='',b='';const runtime=new FakeRuntime(async turn=>{
  await assert.rejects(turn.onPeerAction({kind:'request',agentId:b,message:'不得启动'}),/同行协作/);
  return {text:'已拒绝'};
 });const f=await fixture(runtime);try{
  a=f.agent.id;b=f.lead.createAgent({id:f.project.id,title:'B'}).id;
  f.lead.sendMessage({id:f.project.id,agentId:a,text:'开始'});await f.lead.wait(a);
  assert.equal(f.lead.detail(f.project.id,a).runs[0]?.status,'succeeded');assert.deepEqual(f.lead.detail(f.project.id,b).runs,[]);
  assert.equal(f.lead.projectBusy(f.project.id),false);assert.equal(runtime.opens.length,1);
 }finally{await f.close();}
});

test('同行请求不启动 B，独立任务在 A 停止前不被放行',async()=>{
 let a='',b='',c='';const runtime=new FakeRuntime(async(turn,agent)=>{
  if(agent.agentId===a){await assert.rejects(turn.onPeerAction({kind:'request',agentId:b,message:'不得启动'}),/同行协作/);}
  return waitForAbort(turn.signal);
 });const f=await fixture(runtime);try{
  a=f.agent.id;b=f.lead.createAgent({id:f.project.id,title:'B'}).id;c=f.lead.createAgent({id:f.project.id,title:'独立 C'}).id;
  f.lead.sendMessage({id:f.project.id,agentId:a,text:'发起协作'});
  assert.throws(()=>f.lead.sendMessage({id:f.project.id,agentId:c,text:'独立任务'}),/另一项任务/);await tick();
  assert.deepEqual(f.lead.detail(f.project.id,b).runs,[]);assert.deepEqual(f.lead.detail(f.project.id,c).runs,[]);
  f.lead.cancel(f.project.id,a);await f.lead.wait(a);
  f.lead.sendMessage({id:f.project.id,agentId:c,text:'现在可以执行'});await tick();f.lead.cancel(f.project.id,c);await f.lead.wait(c);
  assert.equal(f.lead.detail(f.project.id,c).runs[0]?.status,'cancelled');assert.deepEqual(f.lead.detail(f.project.id,b).runs,[]);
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
