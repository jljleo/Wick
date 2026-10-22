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
 closeWorkspaceMenu(){},worktreeScope:null,worktreeChoice:null,restoringNavigation:false,renderedSessionId:null,workspaceInfoId:null,signature:'',sessionListSignature:'',events:[],eventCursor:0,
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
for(const action of ['archiveRestore','archiveDelete'])test(`BUG-0026: ${action} refreshes settings and re-renders the tree`,async()=>{
 const $=elements();let writes=0,archivesRendered=0;
 const ctx={$ ,navigationProjects:[{id:'p',name:'p',workspaces:[{id:'w',name:'w',sessions:[{id:'s',title:'editing',archivedAt:null}]}]}],expandedTree:new Set(['p:p','w:w']),pendingNew:null,openSessionMenu:null,selectedSession:'s',sessionListSignature:'old',draftCache:new Map(),treeRows,renderProjectTree,icon:()=>'',document:{activeElement:null},renderArchives(){archivesRendered++;},renderGit(){},archiveSignature:'old',confirm:()=>true,toast:msg=>{throw Error(msg);},window:{codelead:{archiveSession:async()=>{writes++;},deleteSession:async()=>{writes++;}}}};
 vm.createContext(ctx);vm.runInContext(section('function renderSessions(){','\nasync function selectTreeContext'),ctx);ctx.refresh=async()=>vm.runInContext('renderSessions()',ctx);
 const button={dataset:{[action]:'archived',ownerProject:'p'},disabled:false,isConnected:true,blur(){}};
 await vm.runInContext(handler('#archived-tasks','click'),ctx)({target:{closest:()=>button}});
 assert.equal(writes,1);assert.equal(archivesRendered,1);assert.match($('#session-list').innerHTML,/editing/);
});
test('BUG-0027: an archived task late empty fallback cannot clear the newly selected task',async()=>{
 let release;const pending=new Promise(r=>{release=r;});const button={dataset:{sessionArchive:'As',archiveValue:'true'}};
 const ctx={event:{target:{closest:()=>button}},selected:'A',selectedSession:'As',selectedWorkspace:'Aw',project:{id:'A',workspace:{id:'Aw'}},navigationRequest:1,renderedSessionId:'As',events:[],eventCursor:0,sessionListSignature:'old',openSessionMenu:'As',draftCache:new Map(),sessionScope:()=>({pid:'A',wid:'Aw'}),refresh:async()=>{},toast:msg=>{throw Error(msg);},window:{codelead:{archiveSession:async()=>{},listSessions:async()=>pending}}};
 vm.createContext(ctx);const action=vm.runInContext(handler('#session-list','click'),ctx)(ctx.event);await new Promise(r=>setImmediate(r));ctx.navigationRequest++;ctx.selected='B';ctx.selectedSession='Bs';ctx.project={id:'B',workspace:{id:'Bw'}};release([]);await action;assert.equal(ctx.selectedSession,'Bs');
});
for(const outcome of ['success','failure'])test(`BUG-0030: old workspace ${outcome} does not change a later creation form`,async()=>{
 let resolve,reject;const pending=new Promise((a,b)=>{resolve=a;reject=b;});const $=elements();let closed=0;$('#worktree-dialog').close=()=>{closed++;};$('#worktree-error').textContent='new error';const oldButton={disabled:false};
 const ctx={$ ,selected:'A',worktreeScope:{pid:'A',wid:'Aw'},worktreeChoice:{selectionId:'choice'},window:{codelead:{createWorkspace:async()=>pending}}};vm.createContext(ctx);const action=vm.runInContext(handler('#worktree-form','submit'),ctx)({preventDefault(){},submitter:oldButton});await new Promise(r=>setImmediate(r));ctx.selected='B';ctx.worktreeScope={pid:'B',wid:'Bw'};oldButton.disabled=true;if(outcome==='success')resolve({id:'new'});else reject(Error('old error'));await action;assert.equal(closed,0);assert.equal($('#worktree-error').textContent,'new error');assert.equal(oldButton.disabled,true);
});

test('the new-task button only opens a draft conversation and never creates a record upfront',async()=>{
 const $=elements();let created=0,focused=false;const message={value:'',disabled:true,focus(){focused=true;}};
 const ctx={$:(sel)=>sel==='#message'?message:$(sel),pendingNew:null,pendingDrafts:new Map(),selected:'p',selectedWorkspace:'w',project:{id:'p',workspace:{id:'w'}},
  selectTreeContext:async()=>{ctx.pendingNew=null;return true;},refreshGitStatus:async()=>{},render(){},toast:msg=>{throw Error(msg);},
  window:{codelead:{newSession:async()=>{created++;}}}};
 vm.createContext(ctx);
 vm.runInContext(section('async function newTreeTask(',"\n$('#tree-expand-all')"),ctx);
 await vm.runInContext('newTreeTask("p","w")',ctx);
 assert.equal(created,0);assert.equal(ctx.pendingNew?.pid,'p');assert.equal(ctx.pendingNew?.wid,'w');assert.equal(focused,true);
});
test('sending the first message creates the session with a message-derived title and analyzes it',async()=>{
 const $=elements();const message={value:'  第一行标题说明需求\n第二行补充  ',disabled:false};let created,analyzed;
 const ctx={$:(sel)=>sel==='#message'?message:$(sel),pendingNew:{pid:'p',wid:'w'},pendingDrafts:new Map(),selected:'p',selectedWorkspace:'w',project:{id:'p',workspace:{id:'w'}},
  submitting:false,busy:()=>false,intent:'plan',uiSettings:{defaultIntent:'plan'},modelState:null,draftCache:new Map(),queueDraft(){},sessionModelAvailable:()=>true,
  selectTreeContext:async()=>{ctx.pendingNew=null;ctx.selectedSession='created-s';ctx.project={id:'p',session:{id:'created-s'}};return true;},
  refresh:async()=>{},toast:msg=>{throw Error(msg);},
  window:{codelead:{newSession:async input=>{created=input;return {id:'created-s'};},analyze:async input=>{analyzed=input;}}}};
 vm.createContext(ctx);
 vm.runInContext(section('function composingNew(){','\nfunction workspaceUnavailable'),ctx);
 const submit=vm.runInContext(handler('#chat-form','submit'),ctx);
 await submit({preventDefault(){}});
 assert.equal(created.id,'p');assert.equal(created.workspaceId,'w');assert.equal(created.title,'第一行标题说明需求');
 assert.equal(analyzed.sessionId,'created-s');assert.equal(analyzed.text,'第一行标题说明需求\n第二行补充');
 assert.equal(ctx.pendingNew,null);assert.equal(message.value,'');
});
test('selecting another task discards the pending conversation without creating a record',async()=>{
 let created=0;const ctx={navigationRequest:0,selected:'p',selectedSession:null,selectedWorkspace:'w',project:{},restoringNavigation:false,renderedSessionId:null,
  pendingNew:{pid:'p',wid:'w'},openSessionMenu:null,workspaceInfoId:null,signature:'',sessionListSignature:'',events:[],eventCursor:0,revealTree(){},render(){},refresh:async()=>{},
  window:{codelead:{visitSession:async()=>{},getProject:async(pid,sid)=>({id:pid,session:{id:sid}}),newSession:async()=>{created++;}}}};
 vm.createContext(ctx);vm.runInContext(section('async function selectTreeContext(','\nasync function navigateToSession'),ctx);
 await vm.runInContext('selectTreeContext("p","w","other-s")',ctx);
 assert.equal(ctx.pendingNew,null);assert.equal(created,0);assert.equal(ctx.selectedSession,'other-s');
});
test('a failed first send keeps the typed text for retry',async()=>{
 const $=elements();const message={value:'需求内容',disabled:false};let toasted;
 const ctx={$:(sel)=>sel==='#message'?message:$(sel),pendingNew:{pid:'p',wid:'w'},pendingDrafts:new Map(),selected:'p',selectedWorkspace:'w',project:{id:'p',workspace:{id:'w'}},
  submitting:false,busy:()=>false,intent:'plan',uiSettings:{defaultIntent:'plan'},modelState:null,draftCache:new Map(),queueDraft(){},sessionModelAvailable:()=>true,
  selectTreeContext:async()=>{ctx.pendingNew=null;ctx.selectedSession='created-s';ctx.project={id:'p',session:{id:'created-s'}};message.value='';return true;},
  refresh:async()=>{},toast:msg=>{toasted=msg;},
  window:{codelead:{newSession:async()=>({id:'created-s'}),analyze:async()=>{throw Error('模型不可用');}}}};
 vm.createContext(ctx);
 vm.runInContext(section('function composingNew(){','\nfunction workspaceUnavailable'),ctx);
 const submit=vm.runInContext(handler('#chat-form','submit'),ctx);
 await submit({preventDefault(){}});
 assert.equal(toasted,'模型不可用');assert.equal(message.value,'需求内容');
});
test('typing while a send is in flight is not clobbered when the send completes',async()=>{
 const $=elements();const message={value:'原始需求',disabled:false};let release;const pending=new Promise(r=>{release=r;});
 const ctx={$:(sel)=>sel==='#message'?message:$(sel),pendingNew:null,pendingDrafts:new Map(),selected:'p',selectedWorkspace:'w',selectedSession:'s',
  project:{id:'p',workspace:{id:'w'},session:{id:'s'}},submitting:false,busy:()=>false,intent:'plan',draftCache:new Map(),sessionModelAvailable:()=>true,
  refresh:async()=>{},toast:msg=>{throw Error(msg);},
  window:{codelead:{analyze:async()=>pending}}};
 vm.createContext(ctx);
 vm.runInContext(section('function composingNew(){','\nfunction workspaceUnavailable'),ctx);
 vm.runInContext(section('function queueDraft(){','\nfunction restoreSessionEditor'),ctx);
 const submit=vm.runInContext(handler('#chat-form','submit'),ctx);
 await vm.runInContext('queueDraft()',ctx);
 const flight=submit({preventDefault(){}});
 await new Promise(r=>setImmediate(r));
 message.value='补充内容';
 await vm.runInContext('queueDraft()',ctx);
 release({});
 await flight;
 assert.equal(message.value,'补充内容');
});
test('model picker stores the choice in memory for a pending conversation and passes it at creation',async()=>{
 const $=elements();const message={value:'需求',disabled:false};let created,setModel=0;
 const ctx={$:(sel)=>sel==='#message'?message:$(sel),pendingNew:{pid:'p',wid:'w',model:null},pendingDrafts:new Map(),selected:'p',selectedWorkspace:'w',project:{id:'p',workspace:{id:'w'}},
  submitting:false,busy:()=>false,intent:'plan',uiSettings:{defaultIntent:'plan'},draftCache:new Map(),queueDraft(){},sessionModelAvailable:()=>true,
  modelState:{locked:false,configurationLocked:false,settings:{provider:'mock',model:'test',thinkingLevel:'medium'},catalog:[{id:'mock',name:'Mock',configured:true,models:[{id:'test',name:'Test',thinkingLevels:['medium','high']}]}]},
  selectTreeContext:async()=>{ctx.pendingNew=null;ctx.selectedSession='created-s';ctx.project={id:'p',session:{id:'created-s'}};return true;},
  setModelPickerOpen(){},renderModelSelector(){},refresh:async()=>{},toast:msg=>{throw Error(msg);},
  window:{codelead:{setSessionModel:async()=>{setModel++;},newSession:async input=>{created=input;return {id:'created-s'};},analyze:async()=>{}}}};
 vm.createContext(ctx);
 vm.runInContext(section('function composingNew(){','\nfunction workspaceUnavailable'),ctx);
 const pick=vm.runInContext(handler('#model-list','click'),ctx);
 await pick({target:{closest:(sel)=>sel==='[data-provider][data-model]'?{dataset:{provider:'mock',model:'test'}}:null}});
 assert.equal(setModel,0);
 const submit=vm.runInContext(handler('#chat-form','submit'),ctx);
 await submit({preventDefault(){}});
 assert.deepEqual(JSON.parse(JSON.stringify(created.model)),{provider:'mock',model:'test',thinkingLevel:'medium'});
});
