import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,rm,realpath} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {Store} from '../src/store.ts';
import {Workbench} from '../src/workbench.ts';
import {git} from '../src/repository.ts';
import {resultSchema} from '../src/domain.ts';
const answer=resultSchema.parse({kind:'answer',title:'answer',message:'answer',questions:[],plan:null,evidence:[],findings:[],checks:[],diagram:{nodes:[],edges:[]}});
async function fixture(){const root=await mkdtemp(join(tmpdir(),'shared-workspace-')),repo=join(root,'repo');await mkdir(repo);await git(repo,['init','-q']);await writeFile(join(repo,'file.txt'),'initial\n');await git(repo,['add','.']);await git(repo,['-c','user.name=Test','-c','user.email=test@example.invalid','commit','-qm','initial']);return{root,repo};}
test('BUG-0028: 120/121/200 character branches register; 201 characters fail before Git writes',async()=>{
 const f=await fixture(),store=new Store(join(f.root,'db')),lead=new Workbench({store,agent:{async run(){return answer;}},directory:f.root});
 try{const p=await lead.addProject({path:f.repo});for(const length of [120,121,200]){const branch='codex/'+'a'.repeat(length-6);const ws=await lead.createWorkspace(p.id,join(f.root,'copy-'+length),branch);assert.ok(ws.name.length<=120);assert.equal((await git(ws.path,['branch','--show-current'])).trim(),branch);}const invalid='codex/'+'a'.repeat(195);await assert.rejects(lead.createWorkspace(p.id,join(f.root,'invalid'),invalid),/分支/);assert.equal((await git(f.repo,['branch','--list',invalid])).trim(),'');assert.equal(store.workspaces(p.id).length,4);}
 finally{await lead.shutdown();store.close();await rm(f.root,{recursive:true,force:true});}
});
test('BUG-0029: creating a workspace while a task runs still registers successfully',async()=>{
 const f=await fixture(),store=new Store(join(f.root,'db'));let release=()=>{};const gate=new Promise<void>(r=>{release=r;});
 const lead=new Workbench({store,agent:{async run(){await gate;return answer;}},directory:f.root});
 try{const p=await lead.addProject({path:f.repo});await lead.analyze({id:p.id,text:'read',intent:'ask'});const ws=await lead.createWorkspace(p.id,join(f.root,'copy'),'codex/concurrent');assert.ok(ws.id);assert.equal(lead.isBusy(),true);assert.equal(store.workspaces(p.id).length,2);}
 finally{release();await lead.shutdown();store.close();await rm(f.root,{recursive:true,force:true});}
});
test('shared workspace tasks overlap; cancellation and events remain owned by their run',async()=>{
 const f=await fixture(),store=new Store(join(f.root,'db'));const requests:any[]=[];const releases=new Map<string,()=>void>();
 const lead=new Workbench({store,agent:{async run(request){requests.push(request);await new Promise<void>(resolve=>{releases.set(request.prompt,resolve);request.signal.addEventListener('abort',()=>resolve(),{once:true});});if(request.signal.aborted)throw Error('stopped');request.onEvent({kind:'status',text:'only-B',exitCode:null});return answer;}},directory:f.root});
 try{const p=await lead.addProject({path:f.repo}),a=store.defaultSession(p.id),b=lead.newSession(p.id,a.workspaceId,'B');const ar=await lead.analyze({id:p.id,sessionId:a.id,text:'A',intent:'ask'});await lead.analyze({id:p.id,sessionId:b.id,text:'B',intent:'ask'});assert.equal(requests.length,2);assert.equal(requests[0].cwd,requests[1].cwd);lead.cancel(p.id,ar.id,a.id);await new Promise(r=>setImmediate(r));assert.equal(requests[1].signal.aborted,false);assert.equal(store.session(p.id,b.id).runs.at(-1)?.status,'running');for(const release of releases.values())release();await lead.wait(p.id);assert.equal(store.session(p.id,a.id).runs.at(-1)?.status,'cancelled');assert.equal(store.session(p.id,b.id).runs.at(-1)?.status,'succeeded');assert.deepEqual(store.eventsFor(p.id,a.id),[]);assert.equal(store.eventsFor(p.id,b.id)[0]?.text,'only-B');}
 finally{for(const release of releases.values())release();await lead.shutdown();store.close();await rm(f.root,{recursive:true,force:true});}
});
test('non-Git directory always has a default workspace and reports why copies cannot be created',async()=>{
 const f=await fixture(),local=join(f.root,'plain');await mkdir(local);const store=new Store(join(f.root,'db')),lead=new Workbench({store,agent:{async run(){return answer;}},directory:f.root});
 try{const p=await lead.addProject({path:local});const ws=lead.workspaces(p.id)[0]!;assert.equal(ws.path,await realpath(local));const capability=await lead.workspaceCapability(p.id,ws.id);assert.equal(capability.available,false);assert.match(capability.reason,/Git 仓库/);await assert.rejects(lead.createWorkspace(p.id,join(f.root,'copy'),'codex/no-git'),/Git 仓库/);}
 finally{await lead.shutdown();store.close();await rm(f.root,{recursive:true,force:true});}
});
test('workspace creation recovers a completed Git checkout after registration failure without duplicating it',async()=>{
 const f=await fixture(),store=new Store(join(f.root,'db')),lead=new Workbench({store,agent:{async run(){return answer;}},directory:f.root});
 try{const p=await lead.addProject({path:f.repo});const original=store.addWorkspace.bind(store);let fail=true;store.addWorkspace=(...args)=>{if(fail)throw Error('injected registration failure');return original(...args);};const target=join(f.root,'retry');await assert.rejects(lead.createWorkspace(p.id,target,'codex/retry'),/登记失败/);assert.equal(store.workspaces(p.id).length,1);fail=false;const w=await lead.createWorkspace(p.id,target,'codex/retry');assert.equal(store.workspaces(p.id).length,2);assert.equal((await lead.createWorkspace(p.id,target,'codex/retry')).id,w.id);}
 finally{await lead.shutdown();store.close();await rm(f.root,{recursive:true,force:true});}
});
test('workspace validation rejects source descendants before creating a Git branch',async()=>{
 const f=await fixture(),store=new Store(join(f.root,'db')),lead=new Workbench({store,agent:{async run(){return answer;}},directory:f.root});
 try{const p=await lead.addProject({path:f.repo});await assert.rejects(lead.createWorkspace(p.id,join(f.repo,'nested'),'codex/nested'),/之外/);assert.equal((await git(f.repo,['branch','--list','codex/nested'])).trim(),'');}
 finally{await lead.shutdown();store.close();await rm(f.root,{recursive:true,force:true});}
});
test('BUG-0031: retry never claims a pre-existing Git worktree after a rejected creation',async()=>{
 const f=await fixture(),store=new Store(join(f.root,'db')),lead=new Workbench({store,agent:{async run(){return answer;}},directory:f.root});
 try{const p=await lead.addProject({path:f.repo}),target=join(f.root,'already-there');await git(f.repo,['worktree','add','-b','codex/existing',target]);for(let i=0;i<2;i++)await assert.rejects(lead.createWorkspace(p.id,target,'codex/existing'),/已存在/);assert.equal(store.workspaces(p.id).length,1);}
 finally{await lead.shutdown();store.close();await rm(f.root,{recursive:true,force:true});}
});
test('BUG-0032: non-Git local project nested in a Git repository uses one content baseline for analysis and knowledge',async()=>{
 const f=await fixture(),local=join(f.repo,'local');await mkdir(local);await writeFile(join(local,'source.txt'),'local evidence\n');const store=new Store(join(f.root,'db'));
 const lead=new Workbench({store,agent:{async run(){return {...answer,evidence:[{path:'source.txt',startLine:1,endLine:1,quote:'local evidence',claim:'local fact'}]};}},directory:f.root});
 try{const p=await lead.addProject({path:local});await lead.analyze({id:p.id,text:'read',intent:'ask'});await lead.wait(p.id);const memory=lead.inspect(p.id).memory[0]!;assert.equal(memory.evidence[0]?.verification,'verified');await lead.confirmMemory(p.id,memory.id);assert.equal(lead.inspect(p.id).memory[0]?.status,'confirmed');}
 finally{await lead.shutdown();store.close();await rm(f.root,{recursive:true,force:true});}
});
test('BUG-0033: correcting an existing branch name in the same creation target can retry successfully',async()=>{
 const f=await fixture(),store=new Store(join(f.root,'db')),lead=new Workbench({store,agent:{async run(){return answer;}},directory:f.root});
 try{const p=await lead.addProject({path:f.repo}),target=join(f.root,'corrected'),branch=(await git(f.repo,['branch','--show-current'])).trim();await assert.rejects(lead.createWorkspace(p.id,target,branch),/分支已存在/);assert.ok((await lead.createWorkspace(p.id,target,'codex/corrected')).id);}
 finally{await lead.shutdown();store.close();await rm(f.root,{recursive:true,force:true});}
});

test('missing Git binary preserves a usable local default and disables copy creation',async()=>{
 const root=await mkdtemp(join(tmpdir(),'no-git-')),local=join(root,'local');await mkdir(local);await writeFile(join(local,'file.txt'),'local content');const store=new Store(join(root,'db')),lead=new Workbench({store,agent:{async run(){return answer;}},directory:root});const oldPath=process.env.PATH;
 try{process.env.PATH='/nonexistent-codelead-git';const p=await lead.addProject({path:local}),ws=lead.workspaces(p.id)[0]!;const status=await lead.status(p.id,ws.id);assert.equal('local' in status&&status.local,true);const capability=await lead.workspaceCapability(p.id,ws.id);assert.equal(capability.available,false);assert.match(capability.reason,/未检测到可用的 Git/);await assert.rejects(lead.createWorkspace(p.id,join(root,'copy'),'codex/no-git'),/Git/);await lead.analyze({id:p.id,text:'read',intent:'ask'});await lead.wait(p.id);assert.equal(lead.inspect(p.id).runs.at(-1)?.status,'succeeded');}
 finally{if(oldPath===undefined)delete process.env.PATH;else process.env.PATH=oldPath;await lead.shutdown();store.close();await rm(root,{recursive:true,force:true});}
});
