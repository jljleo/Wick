import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { PiHost } from '../src/pi/pi-host.ts';
import { probePiModel } from '../src/pi/pi-agent.ts';
import type { PiChannel } from '../src/pi/pi-host.ts';
import { defaultPiSettings, piWorkerInputSchema } from '../src/pi/pi-contract.ts';
import type { PiWorkerInput } from '../src/pi/pi-contract.ts';
import { residentInputSchema } from '../src/core/agent-protocol.ts';
import { residentProcess } from '../src/pi/resident-process.ts';
import type { ResidentInput,ResidentOutput } from '../src/core/agent-protocol.ts';
import type { AgentOpen,AgentProcess } from '../src/core/agent-contract.ts';
import { UserError } from '../src/storage/domain.ts';

const settings=()=>({...defaultPiSettings(),agent:{provider:'fixture',model:'model',thinkingLevel:'medium' as const}});
async function harness(onResident:(input:ResidentInput,emit:(value:ResidentOutput)=>void)=>void){
 const directory=await mkdtemp(join(tmpdir(),'goallead-host-'));const received:ResidentInput[]=[];const workerInputs:PiWorkerInput[]=[];const markers:string[]=[];const channels:PiChannel[]=[];const escaped:unknown[]=[];let residentExited=false;
 const host=new PiHost({directory,hasActiveExecution:()=>false,spawn:marker=>{
  markers.push(marker);let message:(raw:unknown)=>void=()=>{};let exit:(code:number|null)=>void=()=>{};let closed=false;
  const channel:PiChannel={send(raw){const cloned=structuredClone(raw);
   if(cloned.kind==='inspect'){piWorkerInputSchema.parse(cloned);workerInputs.push(cloned);queueMicrotask(()=>{message({kind:'catalog',catalog:[{id:'fixture',name:'Fixture',configured:true,authTypes:['api_key'],models:[{id:'model',name:'Model',thinkingLevels:['medium'], supportsImage: true}]}]});message({kind:'done'});closed=true;exit(0);});return;}
   const input=residentInputSchema.parse(cloned);received.push(input);queueMicrotask(()=>{
    if(input.kind==='agent_open'){message({kind:'agent_ready',sessionFile:input.input.sessionFile??join(input.input.sessionDirectory,'session.jsonl')});return;}
    if(input.kind==='agent_close'){closed=true;residentExited=true;exit(0);return;}
    try{onResident(input,value=>message(value));}catch(error){escaped.push(error);}
   });
  },onMessage(fn){message=fn;},onExit(fn){exit=fn;},onSpawn(fn){queueMicrotask(()=>fn(43000+channels.length));},kill(){if(!closed){closed=true;residentExited=true;queueMicrotask(()=>exit(1));}}};channels.push(channel);return channel;
 }});
 await host.load();await host.configure(settings());
 const input:AgentOpen={agentId:randomUUID(),cwd:directory,directory,sessionDirectory:join(directory,'sessions'),sessionFile:null,instructions:'只读分析',settings:{...settings().agent,timeoutMinutes:5,maxTurns:16}};
 return {directory,host,input,received,workerInputs,markers,escaped,exited:()=>residentExited,async close(){await host.shutdown();await rm(directory,{recursive:true,force:true});}};
}
const turn=(text:string,onPeerAction:Parameters<AgentProcess['run']>[0]['onPeerAction']=async()=>{throw new Error('unexpected peer request')})=>({id:randomUUID(),text,signal:new AbortController().signal,onEvent:()=>{},onPeerAction});

test('BUG-0035：启动恢复、自动检查和手动刷新使用不同 inspect 模式',async()=>{
 const h=await harness(()=>{});
 try{
  assert.deepEqual(h.workerInputs.map(input=>input.kind==='inspect'?input.mode:null),['cache']);
  await h.host.refresh({force:false});
  await h.host.refresh();
  assert.deepEqual(h.workerInputs.map(input=>input.kind==='inspect'?input.mode:null),['cache','auto','force']);
 }finally{await h.close();}
});

test('后台自动刷新不阻塞基于缓存模型开始任务，并允许保存模型设置',async()=>{
 const directory=await mkdtemp(join(tmpdir(),'goallead-host-background-refresh-'));
 const catalog=[{id:'fixture',name:'Fixture',configured:true,authTypes:['api_key' as const],models:[{id:'model',name:'Model',thinkingLevels:['medium' as const],supportsImage:true}]}];
 const auto:{message?:(raw:unknown)=>void;exit?:(code:number|null)=>void}={};
 let spawnCount=0;
 const host=new PiHost({directory,hasActiveExecution:()=>false,spawn:()=>{
  spawnCount+=1;
  const spawned=spawnCount;
  let message:(raw:unknown)=>void=()=>{};
  let exit:(code:number|null)=>void=()=>{};
  return {
   send(raw){
    const input=piWorkerInputSchema.parse(raw);
    if(input.kind!=='inspect')throw new Error('unexpected input');
    if(spawned===1||input.mode==='force')queueMicrotask(()=>{message({kind:'catalog',catalog});message({kind:'done'});exit(0);});
    else if(input.mode==='auto'){auto.message=message;auto.exit=exit;}
   },
   onMessage(fn){message=fn;},onExit(fn){exit=fn;},onSpawn(){},kill(){exit(1);},
  };
 }});
 try{
  await host.load();
  await host.configure(settings());
  const refreshing=host.refresh({force:false});
  assert.ok(auto.message&&auto.exit);
  const snapshot=host.snapshot();
  assert.equal(snapshot.backgroundRefresh,true);
  assert.equal(snapshot.locked,false);
  assert.equal(snapshot.configurationLocked,false);
  assert.deepEqual(host.executionSettings(settings().agent),{...settings().agent,timeoutMinutes:5,maxTurns:16});
  const updated={...settings(),timeoutMinutes:9,maxTurns:20};
  const configuredDuringRefresh=await host.configure(updated);
  assert.equal(configuredDuringRefresh.settings.timeoutMinutes,9);
  assert.equal(configuredDuringRefresh.settings.maxTurns,20);
  auto.message({kind:'catalog',catalog});auto.message({kind:'done'});auto.exit(0);
  await refreshing;
  assert.equal(host.snapshot().backgroundRefresh,false);
  assert.equal(host.snapshot().settings.timeoutMinutes,9);
  assert.equal(host.snapshot().settings.maxTurns,20);
 }finally{
  await host.shutdown().catch(()=>{});
  await rm(directory,{recursive:true,force:true});
 }
});

test('shutdown 强杀后仍未确认子进程退出时返回失败', { timeout: 10000 }, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'goallead-host-shutdown-'));
  let spawnCount = 0;
  let residentMessage: (raw: unknown) => void = () => {};
  const residentExits: Array<(code: number | null) => void> = [];
  const entries: string[] = [];
  let killCount = 0;
  const host = new PiHost({ directory, hasActiveExecution: () => false, spawn: (_marker, entry) => {
    spawnCount++; entries.push(entry);
    if (spawnCount === 1) {
      let message: (raw: unknown) => void = () => {};
      let exit: (code: number | null) => void = () => {};
      return {
        send(raw) {
          const input = piWorkerInputSchema.parse(raw);
          if (input.kind === 'inspect') queueMicrotask(() => {
            message({ kind: 'catalog', catalog: [{ id: 'fixture', name: 'Fixture', configured: true, authTypes: ['api_key'], models: [{ id: 'model', name: 'Model', thinkingLevels: ['medium'], supportsImage: true }] }] });
            message({ kind: 'done' });
            exit(0);
          });
        },
        onMessage(fn) { message = fn; },
        onExit(fn) { exit = fn; },
        onSpawn() {},
        kill() { exit(1); },
      };
    }
    return {
      send(raw) {
        const input = residentInputSchema.parse(raw);
        if (input.kind === 'agent_open') queueMicrotask(() => residentMessage({ kind: 'agent_ready', sessionFile: join(directory, 'session.jsonl') }));
      },
      onMessage(fn) { residentMessage = fn; },
      onExit(fn) { residentExits.push(fn); },
      onSpawn(fn) { queueMicrotask(() => fn(49999)); },
      kill() { killCount++; },
    };
  } });
  try {
    await host.load();
    await host.configure(settings());
    const input: AgentOpen = {
      agentId: randomUUID(), cwd: directory, directory, sessionDirectory: join(directory, 'sessions'), sessionFile: null, instructions: '',
      settings: { ...settings().agent, timeoutMinutes: 5, maxTurns: 16 },
    };
    const process = host.openAgent(input, () => {});
    await process.ready;
    assert.deepEqual(entries, ['control', 'session'], '常驻会话必须走独立的会话 Worker 入口');
    await assert.rejects(host.shutdown(), /收尾退出中|退出.*确认|未确认/);
    assert.ok(killCount >= 2);
  } finally {
    for (const exit of residentExits) exit(1);
    await new Promise(resolve => setImmediate(resolve));
    await host.shutdown().catch(() => {});
    await rm(directory, { recursive: true, force: true });
  }
});

test('登录 Worker 忽略取消与强杀时，shutdown 有界失败且不误报退出', { timeout: 13000 }, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'goallead-host-auth-shutdown-'));
  let spawnCount = 0;
  let killCount = 0;
  const loginExits: Array<(code: number | null) => void> = [];
  const host = new PiHost({ directory, hasActiveExecution: () => false, spawn: () => {
    spawnCount++;
    if (spawnCount === 1) {
      let message: (raw: unknown) => void = () => {};
      let exit: (code: number | null) => void = () => {};
      return {
        send(raw) {
          const input = piWorkerInputSchema.parse(raw);
          if (input.kind === 'inspect') queueMicrotask(() => {
            message({ kind: 'catalog', catalog: [{ id: 'fixture', name: 'Fixture', configured: true, authTypes: ['api_key'], models: [{ id: 'model', name: 'Model', thinkingLevels: ['medium'], supportsImage: true }] }] });
            message({ kind: 'done' });
            exit(0);
          });
        },
        onMessage(fn) { message = fn; },
        onExit(fn) { exit = fn; },
        onSpawn() {},
        kill() { exit(1); },
      };
    }
    return {
      send() {},
      onMessage() {},
      onExit(fn) { loginExits.push(fn); },
      onSpawn() {},
      kill() { killCount++; },
    };
  } });
  try {
    await host.load();
    host.startLogin('fixture', 'api_key');
    await assert.rejects(host.shutdown(), /收尾退出中|退出.*确认|未确认/);
    assert.ok(killCount >= 2, '应强杀重试而不能无限等待认证 Worker');
  } finally {
    for (const exit of loginExits) exit(1);
    await host.shutdown().catch(() => {});
    await rm(directory, { recursive: true, force: true });
  }
});

test('BUG-0035：目录警告不能显示为刷新成功',async()=>{
 const directory=await mkdtemp(join(tmpdir(),'goallead-host-warning-'));
 let message:(raw:unknown)=>void=()=>{};let exit:(code:number|null)=>void=()=>{};
 const warningCatalog=[{id:'fixture',name:'Fixture',configured:true,authTypes:['api_key' as const],models:[{id:'model',name:'Model',thinkingLevels:['medium' as const],supportsImage:true}],warning:'模型目录刷新失败，仍显示当前可用模型。'}];
 const host=new PiHost({directory,hasActiveExecution:()=>false,spawn:()=>({
  send(){queueMicrotask(()=>{message({kind:'catalog',catalog:warningCatalog});message({kind:'done'});exit(0);});},
  onMessage(fn){message=fn;},onExit(fn){exit=fn;},onSpawn(){},kill(){exit(1);},
 })});
 try{
  await host.load();await host.configure({...defaultPiSettings(),agent:{provider:'fixture',model:'model',thinkingLevel:'medium'}});const snapshot=await host.refresh();
  assert.equal(snapshot.catalog[0]?.warning,warningCatalog[0]!.warning);
  assert.match(snapshot.detail,/未更新|警告|失败/);assert.doesNotMatch(snapshot.detail,/目录和认证配置可用/);
 }finally{await host.shutdown();await rm(directory,{recursive:true,force:true});}
});

test('视觉目录收口：非视觉模型被 400 拒绝且不写坏 pi 配置',async()=>{
 const directory=await mkdtemp(join(tmpdir(),'goallead-host-vision-'));
 const textCatalog=[{id:'fixture',name:'Fixture',configured:true,authTypes:['api_key' as const],models:[{id:'model',name:'Model',thinkingLevels:['medium' as const]}]}];
 const host=new PiHost({directory,hasActiveExecution:()=>false,spawn:()=>({
  send(){queueMicrotask(()=>{message({kind:'catalog',catalog:textCatalog});message({kind:'done'});exit(0);});},
  onMessage(fn){message=fn;},onExit(fn){exit=fn;},onSpawn(){},kill(){exit(1);},
 })});
 let message:(raw:unknown)=>void=()=>{};let exit:(code:number|null)=>void=()=>{};
 try{
  await host.load();
  await assert.rejects(host.configure(settings()),error=>error instanceof UserError&&error.status===400&&/支持视觉输入/.test(error.message));
  assert.throws(()=>host.normalizeModelSelection({provider:'fixture',model:'model',thinkingLevel:'medium'}),error=>error instanceof UserError&&error.status===400);
  await assert.rejects(stat(join(directory,'settings.json')),{code:'ENOENT'});
 }finally{await host.shutdown();await rm(directory,{recursive:true,force:true});}
});

test('BUG-0035：登录已保存但目录警告必须保留在认证结果中',async()=>{
 const directory=await mkdtemp(join(tmpdir(),'goallead-host-login-warning-'));let message:(raw:unknown)=>void=()=>{};let exit:(code:number|null)=>void=()=>{};
 const catalog=[{id:'fixture',name:'Fixture',configured:true,authTypes:['api_key' as const],models:[{id:'model',name:'Model',thinkingLevels:['medium' as const], supportsImage: true}],warning:'模型目录刷新失败，仍显示当前可用模型。'}];
 const host=new PiHost({directory,hasActiveExecution:()=>false,spawn:()=>({
  send(){queueMicrotask(()=>{message({kind:'catalog',catalog});message({kind:'done'});exit(0);});},
  onMessage(fn){message=fn;},onExit(fn){exit=fn;},onSpawn(){},kill(){exit(1);},
 })});
 try{
  await host.load();await host.configure(settings());host.startLogin('fixture','api_key');
  const end=Date.now()+1000;while(host.snapshot().auth.state==='running'&&Date.now()<end)await new Promise(resolve=>setTimeout(resolve,1));
  const auth=host.snapshot().auth;assert.equal(auth.state,'succeeded');
  assert.match(auth.state==='succeeded'?auth.message:'',/目录未更新/);assert.doesNotMatch(auth.state==='succeeded'?auth.message:'',/^凭证已保存。实际可用性/);
 }finally{await host.shutdown();await rm(directory,{recursive:true,force:true});}
});

test('BUG-0072：取消登录后依据 worker 复核结果报告凭证是否已保存',async()=>{
 for(const saved of [true,false,null]){
  const directory=await mkdtemp(join(tmpdir(),'goallead-host-login-cancel-'));let message:(raw:unknown)=>void=()=>{};let exit:(code:number|null)=>void=()=>{};
  const catalog=(configured:boolean)=>[{id:'fixture',name:'Fixture',configured,authTypes:['api_key' as const],models:[{id:'model',name:'Model',thinkingLevels:['medium' as const], supportsImage: true}]}];
  const host=new PiHost({directory,hasActiveExecution:()=>false,spawn:()=>({
   send(raw){const input=piWorkerInputSchema.parse(raw);if(input.kind==='inspect')queueMicrotask(()=>{message({kind:'catalog',catalog:catalog(false)});message({kind:'done'});exit(0);});
    if(input.kind==='stop')queueMicrotask(()=>{if(saved!==null)message({kind:'auth_state',provider:'fixture',configured:saved});message({kind:'error',message:'模型操作已取消。'});exit(1);});},
   onMessage(fn){message=fn;},onExit(fn){exit=fn;},onSpawn(){},kill(){exit(1);},
  })});
  try{
   await host.load();await host.configure(settings());host.startLogin('fixture','api_key');host.cancelLogin();
   const end=Date.now()+1000;while(['running','cancelling'].includes(host.snapshot().auth.state)&&Date.now()<end)await new Promise(resolve=>setTimeout(resolve,1));
   const auth=host.snapshot().auth;assert.equal(auth.state,'cancelled');
   if(auth.state==='cancelled'){
    if(saved===true){assert.match(auth.message,/凭证已保存/);assert.doesNotMatch(auth.message,/未变更/);assert.equal(host.snapshot().catalog[0]?.configured,true);}
    if(saved===false)assert.match(auth.message,/账号配置未变更/);
    if(saved===null)assert.match(auth.message,/未能确认账号配置状态/);
   }
  }finally{await host.shutdown();await rm(directory,{recursive:true,force:true});}
 }
});

test('取消认证立即禁止提交迟到密钥，仍等待 Worker 确认凭证状态', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'goallead-host-cancel-reply-'));
  const sent: string[] = [];
  let workerMessage: (message: unknown) => void = () => {};
  let workerExit: (code: number | null) => void = () => {};
  const host = new PiHost({ directory, hasActiveExecution: () => false, spawn: () => {
    let message: (raw: unknown) => void = () => {};
    let exit: (code: number | null) => void = () => {};
    return {
      send(raw) {
        const input = piWorkerInputSchema.parse(raw);
        if (input.kind === 'inspect') queueMicrotask(() => {
          message({ kind: 'catalog', catalog: [{ id: 'fixture', name: 'Fixture', configured: false, authTypes: ['api_key'], models: [{ id: 'model', name: 'Model', thinkingLevels: ['medium'], supportsImage: true }] }] });
          message({ kind: 'done' });
          exit(0);
        });
        if (input.kind === 'login') {
          sent.push('login');
          workerMessage = message;
          workerExit = exit;
          queueMicrotask(() => message({ kind: 'prompt', prompt: { type: 'secret', message: 'API Key', options: [] } }));
        }
        if (input.kind === 'stop') sent.push('stop');
        if (input.kind === 'auth_reply') sent.push('auth_reply');
      },
      onMessage(fn) { message = fn; },
      onExit(fn) { exit = fn; },
      onSpawn() {},
      kill() { exit(1); },
    };
  } });
  try {
    await host.load();
    host.startLogin('fixture', 'api_key');
    await new Promise(resolve => setImmediate(resolve));
    const running = host.snapshot().auth;
    assert.equal(running.state, 'running');
    assert.equal(running.state === 'running' ? running.prompt?.type : null, 'secret');

    const cancelling = host.cancelLogin().auth;
    assert.equal(cancelling.state, 'cancelling');
    assert.match(cancelling.state === 'cancelling' ? cancelling.message : '', /取消|确认/);
    assert.throws(() => host.replyLogin('synthetic-sensitive-value'), /取消|停止|未.*认证/);
    workerMessage({ kind: 'prompt', prompt: { type: 'secret', message: '迟到的密钥输入', options: [] } });
    assert.equal(host.snapshot().auth.state, 'cancelling');
    assert.deepEqual(sent, ['login', 'stop']);

    workerMessage({ kind: 'auth_state', provider: 'fixture', configured: true });
    workerMessage({ kind: 'error', message: '模型操作已取消。' });
    workerExit(1);
    await new Promise(resolve => setImmediate(resolve));
    const final = host.snapshot().auth;
    assert.equal(final.state, 'cancelled');
    assert.match(final.state === 'cancelled' ? final.message : '', /凭证已保存/);
    assert.equal(host.snapshot().catalog.find(provider => provider.id === 'fixture')?.configured, true);
  } finally {
    workerExit(1);
    await host.shutdown().catch(() => {});
    await rm(directory, { recursive: true, force: true });
  }
});

test('BUG-0035：worker 刷新异常保留最后可用目录',async()=>{
 const directory=await mkdtemp(join(tmpdir(),'goallead-host-refresh-error-'));let message:(raw:unknown)=>void=()=>{};let exit:(code:number|null)=>void=()=>{};let calls=0;
 const catalog=[{id:'fixture',name:'Fixture',configured:true,authTypes:['api_key' as const],models:[{id:'model',name:'Model',thinkingLevels:['medium' as const],supportsImage:true}]}];
 const host=new PiHost({directory,hasActiveExecution:()=>false,spawn:()=>({
  send(){calls++;queueMicrotask(()=>{if(calls===1){message({kind:'catalog',catalog});message({kind:'done'});exit(0);}else exit(1);});},
  onMessage(fn){message=fn;},onExit(fn){exit=fn;},onSpawn(){},kill(){exit(1);},
 })});
 try{
  await host.load();await host.configure(settings());const snapshot=await host.refresh();
  assert.deepEqual(snapshot.catalog,catalog);assert.match(snapshot.detail,/未更新/);assert.equal(snapshot.available,true);
 }finally{await host.shutdown();await rm(directory,{recursive:true,force:true});}
});

test('BUG-0039：真实 PiHost resident 通道仅传可克隆 DTO，同一通道承载多轮且结果不退出进程',async()=>{
 const h=await harness((input,emit)=>{if(input.kind==='agent_turn'){emit({kind:'agent_event',runId:input.runId,event:{kind:'message',text:'增量',exitCode:null}});emit({kind:'agent_result',runId:input.runId,text:`回复：${input.text}`});}});
 try{
  const exits:(string|null)[]=[];const process=h.host.openAgent(h.input,error=>exits.push(error));const ready=await process.ready;assert.ok(ready.pid>0);
  const events:string[]=[];for(const text of ['第一条','第二条']){const result=await process.run({...turn(text),onEvent:event=>events.push(event.text)});assert.equal(result.text,`回复：${text}`);}
  assert.deepEqual(events,['增量','增量']);assert.deepEqual(exits,[]);assert.equal(h.exited(),false);
  assert.equal(h.received.filter(m=>m.kind==='agent_open').length,1);assert.equal(h.received.filter(m=>m.kind==='agent_turn').length,2);
  const run=h.received.find(m=>m.kind==='agent_turn');assert.ok(run);assert.deepEqual(Object.keys(run).sort(),['kind','maxTurns','runId','text']);
  assert.equal(h.markers.at(-1),join(h.input.sessionDirectory,`process-${h.input.agentId}`));
  const opened=h.received.find(m=>m.kind==='agent_open');assert.ok(opened?.kind==='agent_open');assert.equal('browserRuntime' in opened.input,false);
  await process.close();assert.equal(h.exited(),true);assert.deepEqual(exits,[null]);
 }finally{await h.close();}
});

test('BUG-0006：驻留关闭等待慢速浏览器清理完成，不提前强杀',async()=>{
 let message:(raw:unknown)=>void=()=>{};let exit:(code:number|null)=>void=()=>{};let cleaned=false;let killed=false;let exited=false;let cleanup:ReturnType<typeof setTimeout>|null=null;
 const channel:PiChannel={
  send(raw){const input=residentInputSchema.parse(raw);if(input.kind==='agent_open')queueMicrotask(()=>message({kind:'agent_ready',sessionFile:'/tmp/synthetic-session.jsonl'}));
   if(input.kind==='agent_close')cleanup=setTimeout(()=>{cleaned=true;exited=true;exit(0);},2500);},
  onMessage(fn){message=fn;},onExit(fn){exit=fn;},onSpawn(fn){queueMicrotask(()=>fn(4567));},
  kill(){if(exited)return;killed=true;if(cleanup)clearTimeout(cleanup);exited=true;queueMicrotask(()=>exit(1));},
 };
 const process=residentProcess(channel,{agentId:randomUUID(),cwd:'/tmp',directory:'/tmp',sessionDirectory:'/tmp',sessionFile:null,instructions:'',
  settings:{provider:'fixture',model:'model',thinkingLevel:'medium',timeoutMinutes:5,maxTurns:16}},()=>{});
 await process.ready;await process.close();assert.equal(killed,false);assert.equal(cleaned,true);
});

test('人工请求携带当前 runId，可信回答回传并继续当前消息',async()=>{
 const requestId=randomUUID();let asked:string|null=null;
 const h=await harness((input,emit)=>{
  if(input.kind==='agent_turn'){asked=input.runId;emit({kind:'peer_request',runId:input.runId,requestId,action:{kind:'user_input',request:{requestId,kind:'input',prompt:'补充范围',options:[]}}});}
  if(input.kind==='peer_result'){assert.equal(input.runId,asked);assert.equal(input.requestId,requestId);assert.equal(input.result.ok,true);emit({kind:'agent_result',runId:input.runId,text:'工具结果已收到'});}
 });try{
  const process=h.host.openAgent(h.input,()=>{});const actions:unknown[]=[];
  const result=await process.run(turn('请求补充',async action=>{actions.push(action);return {kind:'user_input',requestId,answer:{text:'公开页面'}};}));
  assert.equal(result.text,'工具结果已收到');assert.equal(actions.length,1);assert.ok(h.received.some(m=>m.kind==='peer_result'));await process.close();
 }finally{await h.close();}
});

for(const mode of ['sync','async'] as const)test(`BUG-0049：人工回调 ${mode} 失败返回工具错误并隐藏未知错误细节`,async()=>{
 const requestId=randomUUID();const h=await harness((input,emit)=>{
  if(input.kind==='agent_turn')emit({kind:'peer_request',runId:input.runId,requestId,action:{kind:'user_input',request:{requestId,kind:'input',prompt:'补充范围',options:[]}}});
  if(input.kind==='peer_result')emit({kind:'agent_result',runId:input.runId,text:'错误已处理'});
 });try{
  const process=h.host.openAgent(h.input,()=>{});
  const callback=()=>{if(mode==='sync')throw new UserError('找不到人工请求。',404);return Promise.reject(Error('fixture-secret-must-not-leak'));};
  const result=await process.run(turn('工具失败',callback));assert.equal(result.text,'错误已处理');assert.deepEqual(h.escaped,[]);
  const reply=h.received.find(m=>m.kind==='peer_result');assert.ok(reply?.kind==='peer_result');assert.deepEqual(reply.result,{ok:false,error:mode==='sync'?'找不到人工请求。':'协作请求未完成。'});await process.close();
 }finally{await h.close();}
});

test('旧 runId 的文本与工具请求不污染当前轮，取消确认后进程仍可继续',async()=>{
 const stale=randomUUID();let turns=0;const h=await harness((input,emit)=>{
  if(input.kind==='agent_turn'){
   emit({kind:'agent_event',runId:stale,event:{kind:'message',text:'旧片段',exitCode:null}});
   const requestId=randomUUID();
   emit({kind:'peer_request',runId:stale,requestId,action:{kind:'user_input',request:{requestId,kind:'input',prompt:'旧请求',options:[]}}});
   emit({kind:'agent_result',runId:stale,text:'旧结果'});
   if(++turns>1)emit({kind:'agent_result',runId:input.runId,text:'继续成功'});
  }else if(input.kind==='agent_cancel')emit({kind:'agent_error',runId:input.runId,error:'当前请求已停止'});
 });try{
  const process=h.host.openAgent(h.input,()=>{});const controller=new AbortController();let tools=0;const events:string[]=[];
  const first=process.run({...turn('取消',async()=>{tools++;throw new Error('不应调用');}),signal:controller.signal,onEvent:event=>events.push(event.text)});
  await new Promise(resolve=>setImmediate(resolve));controller.abort();await assert.rejects(first,/停止/);assert.equal(h.exited(),false);
  assert.deepEqual(events,[]);assert.equal(tools,0);assert.equal((await process.run(turn('继续'))).text,'继续成功');await process.close();
 }finally{await h.close();}
});

test('BUG-0152：迟到的后台刷新结果不会覆盖登录后的模型目录', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'goallead-host-catalog-epoch-'));
  const stale = [{ id: 'fixture', name: 'Fixture', configured: false, authTypes: ['api_key' as const],
    models: [{ id: 'model', name: 'Model', thinkingLevels: ['medium' as const], supportsImage: true }] }];
  const fresh = [{ ...stale[0]!, configured: true }];
  let spawnCount = 0;
  const auto: { message: (raw: unknown) => void; exit: (code: number | null) => void } = { message: () => {}, exit: () => {} };
  const host = new PiHost({ directory, hasActiveExecution: () => false, spawn: () => {
    spawnCount += 1;
    const spawned = spawnCount;
    let message: (raw: unknown) => void = () => {};
    let exit: (code: number | null) => void = () => {};
    return {
      send(raw) {
        const input = piWorkerInputSchema.parse(raw);
        if (input.kind === 'stop') { auto.message = message; auto.exit = exit; queueMicrotask(() => { message({ kind: 'done' }); exit(0); }); return; }
        if (input.kind === 'inspect' && input.mode === 'auto' && spawned !== 1) { auto.message = message; auto.exit = exit; return; }
        if (input.kind === 'inspect') {
          const catalog = spawned === 1 ? stale : fresh;
          queueMicrotask(() => { message({ kind: 'catalog', catalog }); message({ kind: 'done' }); exit(0); });
          return;
        }
        if (input.kind === 'login') {
          queueMicrotask(() => {
            message({ kind: 'catalog', catalog: fresh });
            message({ kind: 'auth_state', provider: 'fixture', configured: true });
            message({ kind: 'done' }); exit(0);
          });
        }
      },
      onMessage(fn) { message = fn; }, onExit(fn) { exit = fn; }, onSpawn() {}, kill() { exit(1); },
    };
  } });
  try {
    await host.load();
    assert.equal(host.snapshot().catalog[0]?.configured, false);
    const refreshing = host.refresh({ force: false });
    const kicked = await host.startLogin('fixture', 'api_key');
    assert.equal(kicked.auth.state, 'running');
    const startedAt = Date.now();
    while (host.snapshot().auth.state !== 'succeeded') {
      if (Date.now() - startedAt > 2000) throw new Error('等待登录完成超时');
      await new Promise(resolve => setTimeout(resolve, 5));
    }
    await refreshing;
    assert.equal(host.snapshot().catalog[0]?.configured, true);
    // A probe worker that answers long after being told to stop must not resurrect the old catalog.
    auto.message({ kind: 'catalog', catalog: stale });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(host.snapshot().catalog[0]?.configured, true);
    assert.equal(host.snapshot().auth.state, 'succeeded');
  } finally {
    await host.shutdown().catch(() => {});
    await rm(directory, { recursive: true, force: true });
  }
});

test('PiHost.shutdown 先发送 stop 等待 inspect worker 优雅落盘并退出，不强杀', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'goallead-host-inspect-shutdown-'));
  const catalog = [{ id: 'fixture', name: 'Fixture', configured: true, authTypes: ['api_key' as const], models: [{ id: 'model', name: 'Model', thinkingLevels: ['medium' as const], supportsImage: true }] }];
  let spawnCount = 0;
  let killCount = 0;
  const sent: string[] = [];
  let forceExit: (code: number | null) => void = () => {};
  const host = new PiHost({
    directory,
    hasActiveExecution: () => false,
    spawn: () => {
      spawnCount++;
      let message: (raw: unknown) => void = () => {};
      let exit: (code: number | null) => void = () => {};
      if (spawnCount === 1) {
        return {
          send(raw) {
            const input = piWorkerInputSchema.parse(raw);
            if (input.kind === 'inspect') queueMicrotask(() => { message({ kind: 'catalog', catalog }); message({ kind: 'done' }); exit(0); });
          },
          onMessage(fn) { message = fn; },
          onExit(fn) { exit = fn; },
          onSpawn() {},
          kill() { exit(1); },
        };
      }
      return {
        send(raw) {
          const input = piWorkerInputSchema.parse(raw);
          sent.push(input.kind);
          if (input.kind === 'stop') {
            setTimeout(() => { message({ kind: 'catalog', catalog }); message({ kind: 'done' }); exit(0); }, 20);
          }
        },
        onMessage(fn) { message = fn; },
        onExit(fn) { exit = fn; forceExit = fn; },
        onSpawn() {},
        kill() { killCount++; exit(1); },
      };
    },
  });
  try {
    await host.load();
    await host.configure(settings());
    const refreshing = host.refresh();
    assert.deepEqual(sent, ['inspect']);
    await host.shutdown();
    assert.deepEqual(sent, ['inspect', 'stop']);
    assert.equal(killCount, 0);
    await refreshing;
  } finally {
    forceExit(1);
    await rm(directory, { recursive: true, force: true });
  }
});

test('异步目录、认证链接、提示和终态发出状态变化通知', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'walla-sync-host-'));
  const changes: string[] = [];
  let receive: (raw: unknown) => void = () => {}; let finish: (code: number | null) => void = () => {};
  let host: PiHost;
  const catalog = [{ id: 'fixture', name: 'Fixture', configured: false, authTypes: ['oauth'], models: [] }];
  host = new PiHost({ directory, hasActiveExecution: () => false, onChange: () => { const state = host.snapshot(); changes.push(state.auth.state === 'running' ? `${state.auth.url ?? ''}|${state.auth.prompt?.message ?? ''}` : state.auth.state); }, spawn: () => {
    let message: (raw: unknown) => void = () => {}; let exit: (code: number | null) => void = () => {};
    return { send(input) {
      if (input.kind === 'inspect') queueMicrotask(() => { message({ kind: 'catalog', catalog }); message({ kind: 'done' }); exit(0); });
      if (input.kind === 'login') { receive = message; finish = exit; }
    }, onMessage(fn) { message = fn; }, onExit(fn) { exit = fn; }, onSpawn() {}, kill() { exit(1); } };
  } });
  try {
    await host.load(); assert.ok(changes.length >= 2);
    host.startLogin('fixture', 'oauth');
    receive({ kind: 'auth', message: '授权', url: 'https://example.org/auth', code: '1234' });
    receive({ kind: 'prompt', prompt: { type: 'text', message: '输入代码', options: [] } });
    receive({ kind: 'auth_state', provider: 'fixture', configured: true });
    receive({ kind: 'done' }); finish(0);
    await new Promise(resolve => setImmediate(resolve));
    assert.ok(changes.some(change => change.includes('https://example.org/auth')));
    assert.ok(changes.some(change => change.includes('输入代码')));
    assert.equal(changes.at(-1), 'succeeded');
    host.startLogin('fixture', 'oauth');
    receive({ kind: 'error', message: '认证失败' }); finish(1);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(changes.at(-1), 'failed');
    host.startLogin('fixture', 'oauth');
    host.cancelLogin(); finish(1);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(changes.at(-1), 'cancelled');
  } finally { await host.shutdown(); await rm(directory, { recursive: true, force: true }); }
});

test('probePiModel 执行轻量模型探测并在权限或调用失败时返回脱敏失败结论', async () => {
  const fakeModel = { id: 'm1', name: 'M1', provider: 'fixture', api: 'openai-responses' } as never;
  const okResult = await probePiModel({
    getModel: () => fakeModel,
    completeSimple: async () => ({ stopReason: 'stop' } as never),
  }, { provider: 'fixture', model: 'm1' });
  assert.equal(okResult.ok, true);

  const deniedResult = await probePiModel({
    getModel: () => fakeModel,
    completeSimple: async () => ({ stopReason: 'error', errorMessage: 'HTTP 403 Forbidden: Bearer sk-secret123' } as never),
  }, { provider: 'fixture', model: 'm1' });
  assert.equal(deniedResult.ok, false);
  assert.doesNotMatch(deniedResult.message, /sk-secret123/);

  const missingModel = await probePiModel({
    getModel: () => undefined,
    completeSimple: async () => { throw new Error('should not call'); },
  }, { provider: 'fixture', model: 'missing' });
  assert.equal(missingModel.ok, false);
  assert.match(missingModel.message, /未找到所选模型/);
});

test('testConnection 通过 probe worker 真实探测所选模型权限并脱敏异常', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'walla-host-test-conn-'));
  let failMode: 'none' | 'probe_denied' | 'worker_error' = 'none';
  const catalog = [{ id: 'fixture', name: 'Fixture', configured: true, authTypes: ['api_key' as const], models: [{ id: 'm1', name: 'M1', thinkingLevels: ['medium' as const], supportsImage: true }] }];
  const host = new PiHost({ directory, hasActiveExecution: () => false, spawn: () => {
    let message: (raw: unknown) => void = () => {}; let exit: (code: number | null) => void = () => {};
    return {
      send(raw) {
        const input = piWorkerInputSchema.parse(raw);
        if (input.kind === 'inspect') {
          queueMicrotask(() => { message({ kind: 'catalog', catalog }); message({ kind: 'done' }); exit(0); });
          return;
        }
        if (input.kind === 'probe') {
          queueMicrotask(() => {
            if (failMode === 'worker_error') { message({ kind: 'error', message: 'Authorization=Bearer sk-secret123 failed' }); exit(1); return; }
            message({ kind: 'catalog', catalog });
            if (failMode === 'probe_denied') {
              message({ kind: 'probe_result', ok: false, message: '模型认证失败或已失效：Authorization=Bearer sk-secret123' });
            } else {
              message({ kind: 'probe_result', ok: true, message: '连接正常，模型可正常调用。' });
            }
            message({ kind: 'done' });
            exit(0);
          });
        }
      },
      onMessage(fn) { message = fn; }, onExit(fn) { exit = fn; }, onSpawn() {}, kill() { exit(1); },
    };
  } });
  try {
    await host.load();
    const okResult = await host.testConnection({ provider: 'fixture', model: 'm1' });
    assert.equal(okResult.ok, true);
    assert.equal(typeof okResult.latencyMs, 'number');

    // 目录里有 m1 但实际探针失败，必须返回 ok: false 并脱敏
    failMode = 'probe_denied';
    const denied = await host.testConnection({ provider: 'fixture', model: 'm1' });
    assert.equal(denied.ok, false);
    assert.doesNotMatch(denied.message, /sk-secret123/);

    failMode = 'worker_error';
    const errResult = await host.testConnection({ provider: 'fixture', model: 'm1' });
    assert.equal(errResult.ok, false);
    assert.doesNotMatch(errResult.message, /sk-secret123/);
  } finally { await host.shutdown(); await rm(directory, { recursive: true, force: true }); }
});

test('模型配置只受设置/认证操作锁定，真实执行中的 Run 只影响 locked', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'goallead-host-idle-lock-'));
  let hasActiveExecution = false;
  const catalog = [{ id: 'fixture', name: 'Fixture', configured: true, authTypes: ['api_key' as const],
    models: [{ id: 'model', name: 'Model', thinkingLevels: ['medium' as const], supportsImage: true }] }];
  let spawnCount = 0;
  const host = new PiHost({
    directory,
    hasActiveExecution: () => hasActiveExecution,
    spawn: () => {
      spawnCount++;
      let message: (raw: unknown) => void = () => {};
      let exit: (code: number | null) => void = () => {};
      return {
        send(raw) {
          const input = piWorkerInputSchema.parse(raw);
          if (input.kind === 'inspect' || input.kind === 'logout' || input.kind === 'probe') queueMicrotask(() => {
            message({ kind: 'catalog', catalog });
            if (input.kind === 'probe') message({ kind: 'probe_result', ok: true, message: '连接正常。' });
            message({ kind: 'done' }); exit(0);
          });
        },
        onMessage(fn) { message = fn; },
        onExit(fn) { exit = fn; },
        onSpawn() {},
        kill() { exit(1); },
      };
    },
  });
  try {
    await host.load();
    assert.equal(spawnCount, 1);
    // A cached resident session process must not look like an executing Run.
    assert.equal(host.snapshot().locked, false);
    await host.configure({ ...settings(), timeoutMinutes: 9 });
    assert.equal(host.snapshot().settings.timeoutMinutes, 9);
    await host.refresh();
    hasActiveExecution = true;
    // A running task already owns its resolved model; default settings stay configurable.
    assert.equal(host.snapshot().locked, true);
    assert.equal(host.snapshot().configurationLocked, false);
    await host.configure({ ...settings(), timeoutMinutes: 7 });
    assert.equal(host.snapshot().settings.timeoutMinutes, 7);
    // Read-only probes and catalog refreshes stay available while a task executes.
    assert.equal((await host.testConnection({ provider: 'fixture', model: 'model' })).ok, true);
    await host.refresh();
  } finally {
    await host.shutdown();
    await rm(directory, { recursive: true, force: true });
  }
});

test('S01-1：force/login/testConnection 在等待后台刷新停止前抢占锁与 epoch', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'goallead-host-s01-1-'));
  const stale = [{ id: 'fixture', name: 'Fixture', configured: false, authTypes: ['api_key' as const],
    models: [{ id: 'model', name: 'Model', thinkingLevels: ['medium' as const], supportsImage: false }] }];
  const fresh = [{ ...stale[0]!, configured: true }];
  let spawnCount = 0;
  let releaseAutoStop!: () => void;
  const autoStopped = new Promise<void>(resolve => { releaseAutoStop = resolve; });
  let autoMessage: (raw: unknown) => void = () => {};
  let autoExit: (code: number | null) => void = () => {};
  const host = new PiHost({
    directory,
    hasActiveExecution: () => false,
    spawn: () => {
      spawnCount++;
      const current = spawnCount;
      let message: (raw: unknown) => void = () => {};
      let exit: (code: number | null) => void = () => {};
      return {
        send(raw) {
          const input = piWorkerInputSchema.parse(raw);
          if (input.kind === 'inspect' && current === 1) {
            queueMicrotask(() => { message({ kind: 'catalog', catalog: stale }); message({ kind: 'done' }); exit(0); });
            return;
          }
          if (input.kind === 'inspect' && input.mode === 'auto') {
            autoMessage = message;
            autoExit = exit;
            return;
          }
          if (input.kind === 'stop') {
            void autoStopped.then(() => {
              autoMessage({ kind: 'catalog', catalog: [{ ...stale[0]!, warning: '不应覆盖的新目录警告' }] });
              autoMessage({ kind: 'done' });
              autoExit(0);
            });
            return;
          }
          if (input.kind === 'inspect' && input.mode === 'force') {
            queueMicrotask(() => { message({ kind: 'catalog', catalog: fresh }); message({ kind: 'done' }); exit(0); });
          }
        },
        onMessage(fn) { message = fn; },
        onExit(fn) { exit = fn; },
        onSpawn() {},
        kill() { exit(1); },
      };
    },
  });
  try {
    await host.load();
    const bg = host.refresh({ force: false });
    const forced = host.refresh({ force: true });
    // Concurrent caller must fail immediately while force refresh is waiting for background stop.
    await assert.rejects(host.testConnection({ provider: 'fixture', model: 'model' }), /进行中/);
    releaseAutoStop();
    await Promise.all([bg, forced]);
    assert.equal(host.snapshot().catalog[0]?.configured, true);
    assert.equal(host.snapshot().catalog[0]?.warning, undefined);
  } finally {
    await host.shutdown().catch(() => {});
    await rm(directory, { recursive: true, force: true });
  }
});

test('S01-2 & S01-7 & S01-12：空白 text 提示允许跳过，cancelling 不可 dismiss，testConnection 隐藏查询参数密钥且 shutdown 保留单槽 onExit', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'goallead-host-s01-2-7-12-'));
  let loginPrompt: (prompt: unknown) => void = () => {};
  let loginFinish: (code: number | null) => void = () => {};
  let loginReplyValues: string[] = [];
  let spawnCount = 0;
  const catalog = [{ id: 'fixture', name: 'Fixture', configured: true, authTypes: ['oauth' as const],
    models: [{ id: 'm1', name: 'M1', thinkingLevels: ['medium' as const], supportsImage: false }] }];
  const host = new PiHost({
    directory,
    hasActiveExecution: () => false,
    spawn: () => {
      spawnCount++;
      let message: (raw: unknown) => void = () => {};
      let exit: (code: number | null) => void = () => {};
      return {
        send(raw) {
          const input = piWorkerInputSchema.parse(raw);
          if (input.kind === 'inspect') {
            queueMicrotask(() => { message({ kind: 'catalog', catalog }); message({ kind: 'done' }); exit(0); });
          } else if (input.kind === 'login') {
            loginPrompt = message;
            loginFinish = exit;
          } else if (input.kind === 'auth_reply') {
            loginReplyValues.push(input.value);
          } else if (input.kind === 'probe') {
            queueMicrotask(() => {
              message({ kind: 'catalog', catalog });
              message({ kind: 'probe_result', ok: false, message: 'https://example.test/api?access_token=secret-query-999' });
              message({ kind: 'done' });
              exit(0);
            });
          }
        },
        // Single-slot onExit mock: second call would overwrite prior listener!
        onMessage(fn) { message = fn; },
        onExit(fn) { exit = fn; },
        onSpawn() {},
        kill() { exit(1); },
      };
    },
  });
  try {
    await host.load();
    // S01-12: query token redaction
    const probe = await host.testConnection({ provider: 'fixture', model: 'm1' });
    assert.equal(probe.ok, false);
    assert.doesNotMatch(probe.message, /secret-query-999/);

    // S01-2: blank text prompt allowed, blank secret prompt rejected
    await host.startLogin('fixture', 'oauth');
    loginPrompt({ kind: 'prompt', prompt: { type: 'text', message: 'Press Enter or leave blank for github.com', options: [] } });
    host.replyLogin('');
    assert.deepEqual(loginReplyValues, ['']);
    loginPrompt({ kind: 'prompt', prompt: { type: 'secret', message: 'API Key', options: [] } });
    assert.throws(() => host.replyLogin('   '), /非空/);

    // S01-7: cancelling rejects dismissAuth, and shutdown waits without overwriting single-slot onExit
    host.cancelLogin();
    assert.equal(host.snapshot().auth.state, 'cancelling');
    assert.throws(() => host.dismissAuth(), /完成或取消|409/);
    loginFinish(1);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(host.snapshot().auth.state, 'cancelled');
    assert.equal(spawnCount >= 2, true);
  } finally {
    loginFinish(1);
    await host.shutdown().catch(() => {});
    await rm(directory, { recursive: true, force: true });
  }
});

test('常驻通道拒绝宿主专属交办和回执，结束当前轮并丢弃晚到的成功消息', async () => {
  const dispatchId = randomUUID(), taskId = randomUUID();
  for (const fields of [
    { taskDispatch: { kind: 'spawned' as const, dispatchId, taskIds: [taskId] } },
    { dispatchReceipt: { dispatchId, taskId, sessionId: randomUUID(), runId: randomUUID(), outcome: 'accepted' as const } },
  ]) {
    const h = await harness((input, emit) => {
      if (input.kind !== 'agent_turn') return;
      emit({ kind: 'agent_event', runId: input.runId, event: { kind: 'change', text: '已交办', exitCode: null, ...fields } });
      emit({ kind: 'agent_result', runId: input.runId, text: '成功' });
    });
    try {
      const agent = h.host.openAgent(h.input, () => {});
      const events: unknown[] = [];
      await assert.rejects(agent.run({ ...turn('继续'), onEvent: event => events.push(event) }), /无效协议/);
      assert.deepEqual(events, []);
      assert.deepEqual(h.escaped, []);
      assert.ok(h.exited());
    } finally { await h.close(); }
  }
});
