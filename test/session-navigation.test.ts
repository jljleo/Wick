import {treeRows,renderProjectTree} from '../web/navigation-tree.js';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const source=readFileSync(new URL('../web/app.js',import.meta.url),'utf8');
function section(start:string,end:string){const a=source.indexOf(start),b=source.indexOf(end,a);assert.ok(a>=0&&b>a);return source.slice(a,b);}
test('BUG-0013: an existing worktree without sessions opens its empty context without creating a conversation',async()=>{
 let inspected=0,created=0;
 const context={navigationRequest:0,selected:'project-p',selectedSession:'old',selectedWorkspace:'old-w',renderedSessionId:'old',
   project:{id:'project-p'},events:[1],eventCursor:20,signature:'old',sessionListSignature:'old',archivedView:true,
   flushDraft:async()=>{},refresh:async()=>{inspected++;},navigateToSession:async()=>{created++;},
   window:{codelead:{listSessions:async()=>[]}}};
 vm.createContext(context);
 vm.runInContext(section('async function navigateToWorkspace(', '\nfunction closeWorkspaceMenu'),context);
 await vm.runInContext('navigateToWorkspace("new-w")',context);
 assert.equal(context.selectedWorkspace,'new-w');assert.equal(context.selectedSession,null);
 assert.equal(context.archivedView,false);assert.equal(inspected,1);assert.equal(created,0);
 assert.equal(context.events.length,0);
});
test('BUG-0012: window close flushes every dirty owner and stays open on any storage failure',async()=>{
 let close:()=>Promise<boolean>=async()=>false;
 const writes:{pid:string;sid:string}[]=[];
 let fail=true;
 const context={draftTimer:null,clearTimeout,
   draftCache:new Map([['s1',{projectId:'p1',unsaved:true}],['s2',{projectId:'p2',unsaved:true}]]),
   window:{codelead:{onBeforeClose:(fn:()=>Promise<boolean>)=>{close=fn;}}},
   saveDraftFor:async(pid:string,sid:string)=>{writes.push({pid,sid});if(sid==='s1'&&fail)return;context.draftCache.get(sid)!.unsaved=false;}};
 vm.runInNewContext(section('window.codelead.onBeforeClose(', '\nfunction restoreSessionEditor'),context);
 assert.equal(await close(),false);
 assert.deepEqual(writes,[{pid:'p1',sid:'s1'},{pid:'p2',sid:'s2'}]);
 fail=false;assert.equal(await close(),true);assert.equal(context.draftCache.get('s1')!.unsaved,false);
});
test('BUG-0013: a late empty-workspace list response cannot override the latest navigation',async()=>{
 let release:(rows:unknown[])=>void=()=>{};
 const delayed=new Promise<unknown[]>(resolve=>{release=resolve;});
 const context={navigationRequest:0,selected:'p',selectedSession:'s',selectedWorkspace:'w',renderedSessionId:'s',
   project:{id:'p'},events:[],eventCursor:0,signature:'',sessionListSignature:'',archivedView:false,
   flushDraft:async()=>{},refresh:async()=>{},navigateToSession:async()=>{},
   window:{codelead:{listSessions:async(_pid:string,wid:string)=>wid==='old'?delayed:[]}}};
 vm.createContext(context);
 vm.runInContext(section('async function navigateToWorkspace(', '\nfunction closeWorkspaceMenu'),context);
 const old=vm.runInContext('navigateToWorkspace("old")',context);
 await new Promise(resolve=>setImmediate(resolve));
 await vm.runInContext('navigateToWorkspace("latest")',context);
 release([]);await old;
 assert.equal(context.selectedWorkspace,'latest');assert.equal(context.selectedSession,null);
});
test('BUG-0013: project switching revalidates archived navigation hints before restoring a session',async()=>{
 const start="  if(button.dataset.project){",end="\n});\ndocument.addEventListener('click'";
 const i=source.indexOf(start),j=source.indexOf('\n});',i);assert.ok(i>=0&&j>i);
 let restored=false;
 const context={$:()=>({hidePopover:()=>{}}),button:{dataset:{project:'p'}},navigationRequest:0,flushDraft:async()=>{},
   selected:'q',selectedSession:'old',selectedWorkspace:null,restoringNavigation:false,
   lastSessionByProject:new Map([['p','archived-session']]),project:{},renderedSessionId:'old',
   workspaceInfo:{},workspaceInfoId:'w',signature:'',sessionListSignature:'',events:[],eventCursor:1,
   renderEvents:()=>{},refresh:async()=>{restored=context.restoringNavigation;}};
 await vm.runInNewContext('(async()=>{'+source.slice(i,j)+'})()',context);
 assert.equal(restored,true);assert.equal(context.selected,'p');
});

function attachTreeContext(context:any){
 Object.assign(context,{treeRows,renderProjectTree,expandedTree:new Set(['p:next-p','w:next-w','p:next','w:next-w','p:p','w:w']),icon:()=>'',renderArchives:()=>{}});
 Object.defineProperty(context,'navigationProjects',{get(){return context.project?.workspace?[{id:context.project.id,name:'Project',workspaces:[{...context.project.workspace,sessions:context.project.sessions??[]}]}]:[];}});
 return context;
}
test('BUG-0023: stale menu state cannot prevent rendering the next project or empty context',()=>{
 const start=source.indexOf('function renderSessions(){'),end=source.indexOf('\nasync function navigateToSession',start);
 for(const project of [null,{id:'next-p',workspace:{id:'next-w',name:'next'},sessions:[]}]){
  const elements=new Map<string,any>();
  const $=(sel:string)=>{
   if(!elements.has(sel))elements.set(sel,{value:'',innerHTML:'old project rows',textContent:'',title:'',disabled:false,setAttribute(){},contains(){return false;},querySelectorAll(){return [];}});
   return elements.get(sel);
  };
  const context={project,pendingNew:null,openSessionMenu:'deleted-session',sessionListSignature:'old',selectedSession:null,
   archivedView:false,draftCache:new Map(),$,
   document:{activeElement:{dataset:{}}},renderWorkspaceMenu(){},renderGit(){}};
  attachTreeContext(context);
 vm.runInNewContext(source.slice(start,end)+'\nrenderSessions();',context);
  assert.match($('#session-list').innerHTML,/发起会话|暂无项目/);
  assert.equal(context.openSessionMenu,null);
 }
});
test('polling does not re-render the task list when nothing changed',()=>{
 const start=source.indexOf('function renderSessions(){'),end=source.indexOf('\nasync function navigateToSession',start);
 const list={innerHTML:'old',contains(){return false;}};
 const context={project:{id:'p',workspace:{id:'w',name:'w'},sessions:[{id:'s',title:'name',archivedAt:null}]},pendingNew:null,openSessionMenu:null,
  selectedSession:'s',sessionListSignature:'old',archivedView:false,draftCache:new Map(),
  $:(sel:string)=>sel==='#session-list'?list:{value:'',setAttribute(){}},document:{activeElement:null},renderWorkspaceMenu(){},renderGit(){}};
 attachTreeContext(context);
 vm.runInNewContext(source.slice(start,end)+'\nrenderSessions();',context);
 const rendered=list.innerHTML;
 assert.notEqual(rendered,'old');
 vm.runInNewContext(source.slice(start,end)+'\nrenderSessions();',context);
 assert.equal(list.innerHTML,rendered);
});

test('BUG-0023: production project deletion refreshes the sidebar and clears a pending conversation',async()=>{
 const elements=new Map<string,any>();
 const $=(sel:string)=>{
  if(!elements.has(sel))elements.set(sel,{value:'',innerHTML:'deleted project rows',hidePopover(){},contains(){return false;},setAttribute(){}});
  return elements.get(sel);
 };
 let removed=false;
 const context:any={selected:'old-p',selectedSession:'old-s',selectedWorkspace:'old-w',project:{id:'old-p'},
  pendingNew:{pid:'old-p',wid:'old-w'},pendingDrafts:new Map(),openSessionMenu:null,sessionListSignature:'old',navigationRequest:0,renderedSessionId:'old-s',workspaceInfoId:'old-w',events:[],eventCursor:0,signature:'',
  draftCache:new Map(),sessionEventCache:new Map(),lastSessionByProject:new Map(),archivedView:false,document:{activeElement:null},$,
  confirm:()=>true,flushDraft:async()=>{},window:{codelead:{deleteProject:async(id:string)=>{assert.equal(id,'old-p');removed=true;}}},
  toast:(msg:string)=>{throw Error(msg);},renderWorkspaceMenu(){},renderGit(){}};
 attachTreeContext(context);
 vm.createContext(context);
 vm.runInContext(section('function renderSessions(){','\nasync function navigateToSession'),context);
 context.refresh=async()=>{context.selected='next-p';context.project={id:'next-p',workspace:{id:'next-w',name:'next'},sessions:[]};vm.runInContext('renderSessions()',context);};
 vm.runInContext(section('async function deleteTreeProject(',"\n$('#archived-tasks')"),context);
 await vm.runInContext('deleteTreeProject("old-p")',context);
 assert.equal(removed,true);assert.equal(context.pendingNew,null);
 assert.match($('#session-list').innerHTML,/发起会话|暂无项目/);
});

test('tree selection binds project, workspace and task together and rejects a late navigation response',async()=>{
 let release:(value:any)=>void=()=>{};const delayed=new Promise(resolve=>{release=resolve;});
 const writes:any[]=[];
 const context:any={navigationRequest:0,flushDraft:async()=>{},selected:'old',selectedSession:'old-s',selectedWorkspace:'old-w',project:{},restoringNavigation:false,renderedSessionId:null,
  workspaceInfoId:null,signature:'',sessionListSignature:'',events:[],eventCursor:0,revealTree:(...args:any[])=>writes.push(args),render(){},refresh:async()=>{},
  window:{codelead:{visitSession:async()=>{},getProject:async(pid:string,sid:string)=>pid==='slow'?delayed:{id:pid,session:{id:sid}},getWorkspace:async(pid:string,wid:string)=>({id:pid,workspace:{id:wid}})}}};
 vm.createContext(context);vm.runInContext(section('async function selectTreeContext(', '\nasync function navigateToSession'),context);
 const slow=vm.runInContext('selectTreeContext("slow","slow-w","slow-s")',context);
 await new Promise(r=>setImmediate(r));await vm.runInContext('selectTreeContext("next","next-w","next-s")',context);
 release({id:'slow'});await slow;
 assert.equal(context.selected,'next');assert.equal(context.selectedWorkspace,'next-w');assert.equal(context.selectedSession,'next-s');
 assert.deepEqual(writes,[['next','next-w']]);
});
test('settings restores an archived task using its owner without navigating the current task',async()=>{
 const start="$('#archived-tasks').addEventListener('click',async event=>{",a=source.indexOf(start)+start.length,b=source.indexOf('\n});',a);
 let restored:any;let refreshed=0;
 const button:any={dataset:{archiveRestore:'archived-s',ownerProject:'other-p'},disabled:false,isConnected:true,blur(){}};
 const context={event:{target:{closest:()=>button}},selected:'current-p',selectedSession:'current-s',archiveSignature:'old',
  window:{codelead:{archiveSession:async(input:any)=>{restored=input;}}},refresh:async()=>{refreshed++;},toast:(msg:string)=>{throw Error(msg);}};
 await vm.runInNewContext('(async()=>{'+source.slice(a,b)+'})()',context);
 assert.equal(restored.id,'other-p');assert.equal(restored.sessionId,'archived-s');assert.equal(restored.archived,false);
 assert.equal(context.selected,'current-p');assert.equal(context.selectedSession,'current-s');assert.equal(button.disabled,false);assert.equal(refreshed,1);
});

test('archived task deletion cancellation does not invoke the bridge',async()=>{
 const start="$('#archived-tasks').addEventListener('click',async event=>{",a=source.indexOf(start)+start.length,b=source.indexOf('\n});',a);
 let deleted=false;
 const button={dataset:{archiveDelete:'s',ownerProject:'p'},disabled:false};
 await vm.runInNewContext('(async()=>{'+source.slice(a,b)+'})()',{
  event:{target:{closest:()=>button}},confirm:()=>false,window:{codelead:{deleteSession:async()=>{deleted=true;}}}});
 assert.equal(deleted,false);assert.equal(button.disabled,false);
});
