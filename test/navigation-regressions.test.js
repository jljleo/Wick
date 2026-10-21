import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {treeRows,renderProjectTree} from '../web/navigation-tree.js';
const source=readFileSync(new URL('../web/app.js',import.meta.url),'utf8');
function section(start,end){const a=source.indexOf(start),b=source.indexOf(end,a);assert.ok(a>=0&&b>a);return source.slice(a,b);}
function handler(selector,event){const start=`$('${selector}').addEventListener('${event}',`;const fragment=section(start,'\n});');return '('+fragment.slice(start.length)+'\n})';}
function elements(){const all=new Map();return sel=>{if(!all.has(sel))all.set(sel,{value:'',innerHTML:'editing title',disabled:false,hidden:true,contains:()=>false,close(){this.open=false;},showModal(){this.open=true;},reset(){},querySelector:()=>({disabled:false}),blur(){}});return all.get(sel);};}
function menuContext(){const $=elements();return {$,crypto:{randomUUID:()=>"00000000-0000-4000-8000-000000000001"},navigationRequest:0,selected:'A',selectedWorkspace:'Aw',selectedSession:null,project:{id:'A',workspace:{id:'Aw'}},treeActionScope:{pid:'A'},navigationProjects:[{id:'A',workspaces:[{id:'Aw'}]}],
 flushDraft:async()=>{},closeWorkspaceMenu(){},worktreeScope:null,worktreeChoice:null,restoringNavigation:false,renderedSessionId:null,workspaceInfoId:null,signature:'',sessionListSignature:'',events:[],eventCursor:0,
 revealTree(){},render(){},refresh:async()=>{},toast:msg=>{throw Error(msg);},window:{codelead:{}}};}
test('BUG-0024: cancelled tree navigation cannot open a worktree action on the newly selected project',async()=>{
 const ctx=menuContext();let release;const pending=new Promise(resolve=>{release=resolve;});ctx.window.codelead.getWorkspace=async()=>pending;
 vm.createContext(ctx);vm.runInContext(section('async function selectTreeContext(', '\nasync function navigateToSession'),ctx);
 const action=vm.runInContext(handler('#tree-actions','click'),ctx)({target:{closest:()=>({dataset:{treeOperation:'create'}})}});
 await new Promise(resolve=>setImmediate(resolve));ctx.navigationRequest++;ctx.selected='B';ctx.selectedWorkspace='Bw';ctx.project={id:'B',workspace:{id:'Bw'}};
 release({id:'A',workspace:{id:'Aw'}});await action;
 assert.notEqual(ctx.$('#worktree-dialog').open,true);assert.equal(ctx.worktreeScope,null);
});
test('BUG-0024: an open worktree form submits its captured project even if another navigation completes',async()=>{
 const ctx=menuContext();ctx.selectTreeContext=async()=>true;let created;
 ctx.window.codelead.createWorkspace=async input=>{created=input;return {id:'new-w'};};
 vm.createContext(ctx);await vm.runInContext(handler('#tree-actions','click'),ctx)({target:{closest:()=>({dataset:{treeOperation:'create'}})}});
 assert.equal(ctx.$('#worktree-dialog').open,true);
 ctx.selected='B';ctx.project={id:'B',workspace:{id:'Bw'}};ctx.worktreeChoice={selectionId:'directory-token'};ctx.$('#worktree-branch').value='codex/frozen-owner';
 await vm.runInContext(handler('#worktree-form','submit'),ctx)({preventDefault(){},submitter:{disabled:false}});
 assert.equal(created.id,'A');assert.equal(created.workspaceId,'Aw');assert.equal(created.selectionId,'directory-token');
});
test('BUG-0025: importing a second project never requests the previous project workspace',async()=>{
 const $=elements(),requests=[];
 const ctx={$ ,selected:'A',selectedSession:'s',selectedWorkspace:'Aw',project:{id:'A'},projectChoice:{selectionId:'repository-token'},uiSettings:{defaultIntent:'plan'},navigationRequest:0,
 refreshing:false,refreshAgain:false,treeInitialized:true,renderProviders(){},renderEvents(){},renderSessions(){},render(){},revealTree(){},toast(){},lastSessionByProject:new Map(),restoringNavigation:false,sessionEventCache:new Map(),saveNavigation(){},refreshWorkspaceInfo:async()=>{},
 window:{codelead:{addProject:async()=>({id:'B'}),getStatus:async()=>({projects:[{id:'A'},{id:'B'}],navigation:[]}),getAgentState:async()=>({}),
 getWorkspace:async(pid,wid)=>{requests.push([pid,wid]);throw Error('foreign workspace');},getProject:async pid=>{requests.push([pid]);throw Error('stop after observing request');}}}};
 vm.createContext(ctx);vm.runInContext(section('async function refresh() {',"\n$('#add-project').addEventListener"),ctx);
 await vm.runInContext(handler('#project-form','submit'),ctx)({preventDefault(){},submitter:{disabled:false}});
 assert.deepEqual(requests,[['B']]);assert.equal(ctx.selectedWorkspace,null);assert.equal(ctx.project,null);
});
for(const action of ['archiveRestore','archiveDelete'])test(`BUG-0026: ${action} refreshes settings while preserving a pending tree rename`,async()=>{
 const $=elements();let writes=0,archivesRendered=0;
 const ctx={$ ,navigationProjects:[{id:'p',name:'p',workspaces:[{id:'w',name:'w',sessions:[{id:'s',title:'editing',archivedAt:null}]}]}],expandedTree:new Set(['p:p','w:w']),renamingSession:'s',openSessionMenu:null,selectedSession:'s',sessionListSignature:'old',draftCache:new Map(),treeRows,renderProjectTree,icon:()=>'',document:{activeElement:null},renderArchives(){archivesRendered++;},renderGit(){},archiveSignature:'old',confirm:()=>true,toast:msg=>{throw Error(msg);},window:{codelead:{archiveSession:async()=>{writes++;},deleteSession:async()=>{writes++;}}}};
 vm.createContext(ctx);vm.runInContext(section('function renderSessions(){','\nasync function selectTreeContext'),ctx);ctx.refresh=async()=>vm.runInContext('renderSessions()',ctx);
 const button={dataset:{[action]:'archived',ownerProject:'p'},disabled:false,isConnected:true,blur(){}};
 await vm.runInContext(handler('#archived-tasks','click'),ctx)({target:{closest:()=>button}});
 assert.equal(writes,1);assert.equal(archivesRendered,1);assert.equal($('#session-list').innerHTML,'editing title');assert.equal(ctx.renamingSession,'s');
});
test('BUG-0027: an archived task late empty fallback cannot clear the newly selected task',async()=>{
 let release;const pending=new Promise(r=>{release=r;});const button={dataset:{sessionArchive:'As',archiveValue:'true'}};
 const ctx={event:{target:{closest:()=>button}},selected:'A',selectedSession:'As',selectedWorkspace:'Aw',project:{id:'A',workspace:{id:'Aw'}},navigationRequest:1,renderedSessionId:'As',events:[],eventCursor:0,sessionListSignature:'old',openSessionMenu:'As',draftCache:new Map(),sessionScope:()=>({pid:'A',wid:'Aw'}),flushDraft:async()=>{},refresh:async()=>{},toast:msg=>{throw Error(msg);},window:{codelead:{archiveSession:async()=>{},listSessions:async()=>pending}}};
 vm.createContext(ctx);const action=vm.runInContext(handler('#session-list','click'),ctx)(ctx.event);await new Promise(r=>setImmediate(r));ctx.navigationRequest++;ctx.selected='B';ctx.selectedSession='Bs';ctx.project={id:'B',workspace:{id:'Bw'}};release([]);await action;assert.equal(ctx.selectedSession,'Bs');
});
for(const outcome of ['success','failure'])test(`BUG-0030: old workspace ${outcome} does not change a later creation form`,async()=>{
 let resolve,reject;const pending=new Promise((a,b)=>{resolve=a;reject=b;});const $=elements();let closed=0;$('#worktree-dialog').close=()=>{closed++;};$('#worktree-error').textContent='new error';const oldButton={disabled:false};
 const ctx={$ ,selected:'A',worktreeScope:{pid:'A',wid:'Aw'},worktreeChoice:{selectionId:'choice'},window:{codelead:{createWorkspace:async()=>pending}}};vm.createContext(ctx);const action=vm.runInContext(handler('#worktree-form','submit'),ctx)({preventDefault(){},submitter:oldButton});await new Promise(r=>setImmediate(r));ctx.selected='B';ctx.worktreeScope={pid:'B',wid:'Bw'};oldButton.disabled=true;if(outcome==='success')resolve({id:'new'});else reject(Error('old error'));await action;assert.equal(closed,0);assert.equal($('#worktree-error').textContent,'new error');assert.equal(oldButton.disabled,true);
});
