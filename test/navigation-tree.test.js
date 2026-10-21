import {test} from 'node:test';
import assert from 'node:assert/strict';
import {renderProjectTree,taskStatus,treeRows} from '../web/navigation-tree.js';
const rows=[{id:'p',name:'Project',workspaces:[{id:'w',name:'Workspace',path:'/repo',sessions:[{id:'s',title:'Task',archivedAt:null,busy:false,lastRunStatus:null},{id:'a',title:'Archived',archivedAt:'today',busy:false,lastRunStatus:null}]}]},{id:'q',name:'Other',workspaces:[]}];
test('multi-project tree keeps archived tasks out and renders all three levels',()=>{
 const html=renderProjectTree(rows,{expanded:new Set(['p:p','w:w']),selectedSession:'s'});
 assert.match(html,/Project/);assert.match(html,/Workspace/);assert.match(html,/Task/);assert.match(html,/Other/);assert.doesNotMatch(html,/Archived/);
 assert.match(html,/aria-level="3"/);assert.match(html,/data-session-select="s"/);
});
test('collapse hides descendants while search retains ancestors without changing saved expansion',()=>{
 const expanded=new Set();assert.deepEqual(treeRows(rows,{expanded}).map(r=>r.key),['p:p','p:q']);
 assert.deepEqual(treeRows(rows,{expanded,query:'Task'}).map(r=>r.key),['p:p','w:w','s:s']);assert.equal(expanded.size,0);
 assert.doesNotMatch(renderProjectTree(rows,{expanded}),/data-session-select="s"/);
});
test('tree escapes labels and keeps stable source task order',()=>{
 const data=structuredClone(rows);data[0].name='<img>';data[0].workspaces[0].sessions.push({id:'t',title:'Second',archivedAt:null});
 const html=renderProjectTree(data,{expanded:new Set(['p:p','w:w'])});assert.match(html,/&lt;img&gt;/);assert.ok(html.indexOf('data-session-select="s"')<html.indexOf('data-session-select="t"'));
});
test('task status distinguishes discussion from completed delivery',()=>{
 assert.equal(taskStatus({busy:true}),'执行中');assert.equal(taskStatus({lastTaskStatus:'accepted'}),'已验收');
 assert.equal(taskStatus({lastRunStatus:'succeeded',hasMessages:true}),'讨论中');assert.equal(taskStatus({}),'未开始');
});
test('task menu only offers archive, more-buttons carry no floating hint, and new session starts from +',()=>{
 const html=renderProjectTree(rows,{expanded:new Set(['p:p','w:w']),openSessionMenu:'s'});
 assert.match(html,/归档任务/);assert.doesNotMatch(html,/重命名|删除任务/);
 assert.match(html,/class="tree-action" data-no-hint/);assert.doesNotMatch(html,/class="tree-action" title=/);
 assert.match(html,/title="发起新会话"/);
 const empty=renderProjectTree([{id:'p',name:'P',workspaces:[{id:'w',name:'W',path:'/r',sessions:[]}]}],{expanded:new Set(['p:p','w:w'])});
 assert.match(empty,/点击 \+ 发起会话/);
});
