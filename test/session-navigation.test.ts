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
 const context={button:{dataset:{project:'p'}},navigationRequest:0,flushDraft:async()=>{},
   selected:'q',selectedSession:'old',selectedWorkspace:null,restoringNavigation:false,
   lastSessionByProject:new Map([['p','archived-session']]),project:{},renderedSessionId:'old',
   workspaceInfo:{},workspaceInfoId:'w',signature:'',sessionListSignature:'',events:[],eventCursor:1,
   renderEvents:()=>{},refresh:async()=>{restored=context.restoringNavigation;}};
 await vm.runInNewContext('(async()=>{'+source.slice(i,j)+'})()',context);
 assert.equal(restored,true);assert.equal(context.selected,'p');
});
