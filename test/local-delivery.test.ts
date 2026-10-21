import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {Store} from '../src/store.ts';
import {Workbench} from '../src/workbench.ts';
import {resultSchema} from '../src/domain.ts';
import type {Agent} from '../src/domain.ts';
const base={title:'local change',message:'result',questions:[],evidence:[],findings:[],checks:[],diagram:{nodes:[],edges:[]}};
const plan=resultSchema.parse({...base,kind:'plan',plan:{goal:'update local files',scope:['source.txt','new.txt','gone.txt'],steps:[{title:'update',detail:'modify files'}],acceptance:['files updated'],risks:[]}});
const review=resultSchema.parse({...base,kind:'review',plan:null});
async function fixture(agent:Agent){const root=await mkdtemp(join(tmpdir(),'local-delivery-')),repo=join(root,'repo'),directory=join(root,'data');await mkdir(repo);await writeFile(join(repo,'source.txt'),'existing local change\n');await writeFile(join(repo,'gone.txt'),'delete me\n');const db=join(directory,'state.sqlite'),store=new Store(db);const lead=new Workbench({store,agent,directory}),p=await lead.addProject({path:repo});return{root,repo,directory,db,store,lead,p,async close(){await lead.shutdown();store.close();await rm(root,{recursive:true,force:true});}};}
test('BUG-0035: no Git local directory completes approved coding, actual diff, review and acceptance',async()=>{
 const seen:string[]=[];const f=await fixture({async run(r){seen.push(r.kind);if(r.kind==='analysis')return plan;if(r.kind==='coding'){await writeFile(join(r.cwd,'source.txt'),'implemented\n');await writeFile(join(r.cwd,'new.txt'),'added\n');await rm(join(r.cwd,'gone.txt'));return null;}assert.match(r.prompt,/-existing local change/);assert.match(r.prompt,/\+implemented/);assert.match(r.prompt,/new.txt/);assert.match(r.prompt,/gone.txt/);return review;}});
 const prior=process.env.PATH;
 try{process.env.PATH='/nonexistent-codelead-git';await f.lead.analyze({id:f.p.id,text:'implement',intent:'plan'});await f.lead.wait(f.p.id);const t=f.lead.inspect(f.p.id).tasks[0]!;await f.lead.execute({id:f.p.id,task:t.id,version:t.version});await f.lead.wait(f.p.id);const actual=f.lead.inspect(f.p.id).tasks[0]!;assert.equal(actual.status,'needs_review',actual.error??'');assert.match(actual.diff,/\+implemented/);await f.lead.accept(f.p.id,t.id);assert.equal(f.lead.inspect(f.p.id).tasks[0]?.status,'accepted');assert.deepEqual(seen,['analysis','coding','review']);await assert.rejects(readFile(join(f.repo,'.git')));}
 finally{if(prior===undefined)delete process.env.PATH;else process.env.PATH=prior;await f.close();}
});
test('BUG-0035: local approval rejects changes after planning and after review',async()=>{
 let coding=0;const f=await fixture({async run(r){if(r.kind==='analysis')return plan;if(r.kind==='coding'){coding++;await writeFile(join(r.cwd,'source.txt'),'implemented\n');return null;}return review;}});
 try{await f.lead.analyze({id:f.p.id,text:'implement',intent:'plan'});await f.lead.wait(f.p.id);let t=f.lead.inspect(f.p.id).tasks[0]!;await writeFile(join(f.repo,'outside.txt'),'external');await assert.rejects(f.lead.execute({id:f.p.id,task:t.id,version:t.version}),/变化/);assert.equal(coding,0);await f.lead.analyze({id:f.p.id,text:'plan again',intent:'plan'});await f.lead.wait(f.p.id);t=f.lead.inspect(f.p.id).tasks.at(-1)!;await f.lead.execute({id:f.p.id,task:t.id,version:t.version});await f.lead.wait(f.p.id);assert.equal(f.lead.inspect(f.p.id).tasks.at(-1)?.status,'needs_review');await writeFile(join(f.repo,'source.txt'),'external after review');await assert.rejects(f.lead.accept(f.p.id,t.id),/变化/);}
 finally{await f.close();}
});

test('BUG-0035: persisted baseline survives reopening and missing baseline blocks writes',async()=>{
 const f=await fixture({async run(r){return r.kind==='analysis'?plan:review;}});
 try{
  await f.lead.analyze({id:f.p.id,text:'plan',intent:'plan'});await f.lead.wait(f.p.id);const t=f.lead.inspect(f.p.id).tasks[0]!;
  await f.lead.shutdown();const reopenedStore=new Store(f.db);let calls=0;
  const reopened=new Workbench({store:reopenedStore,directory:f.directory,agent:{async run(r){if(r.kind==='coding'){calls++;await writeFile(join(r.cwd,'source.txt'),'after reopen\n');return null;}return review;}}});
  try{await reopened.execute({id:f.p.id,task:t.id,version:t.version});await reopened.wait(f.p.id);const result=reopened.inspect(f.p.id).tasks[0]!;assert.equal(result.status,'needs_review',result.error??'');assert.match(result.diff,/-existing local change/);assert.equal(calls,1);}
  finally{await reopened.shutdown();reopenedStore.close();}
  await f.lead.analyze({id:f.p.id,text:'new plan',intent:'plan'});await f.lead.wait(f.p.id);const latest=f.lead.inspect(f.p.id).tasks.at(-1)!;await rm(join(f.directory,'file-baselines'),{recursive:true});await assert.rejects(f.lead.execute({id:f.p.id,task:latest.id,version:latest.version}),/基线缺失或损坏/);
 }finally{await f.close();}
});

test('BUG-0035: same workspace local tasks share files; later approval is invalidated by another task',async()=>{
 let calls=0;const f=await fixture({async run(r){if(r.kind==='analysis')return plan;if(r.kind==='coding'){calls++;await writeFile(join(r.cwd,'source.txt'),'task A change\n');return null;}return review;}});
 try{const a=f.lead.inspect(f.p.id).session,b=f.lead.newSession(f.p.id,a.workspaceId,'B');await f.lead.analyze({id:f.p.id,sessionId:a.id,text:'A',intent:'plan'});await f.lead.analyze({id:f.p.id,sessionId:b.id,text:'B',intent:'plan'});await f.lead.wait(f.p.id);const at=f.lead.inspect(f.p.id,a.id).tasks[0]!,bt=f.lead.inspect(f.p.id,b.id).tasks[0]!;await f.lead.execute({id:f.p.id,sessionId:a.id,task:at.id,version:at.version});await f.lead.wait(f.p.id);await assert.rejects(f.lead.execute({id:f.p.id,sessionId:b.id,task:bt.id,version:bt.version}),/变化/);assert.equal(calls,1);}
 finally{await f.close();}
});
