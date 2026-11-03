import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { icon } from '../web/icons.js';
import { readFile } from 'node:fs/promises';

const [html, workspace, detail] = await Promise.all([
  readFile(new URL('../web/index.html', import.meta.url), 'utf8'),
  readFile(new URL('../web/task-workspace.js', import.meta.url), 'utf8'),
  readFile(new URL('../web/task-detail.js', import.meta.url), 'utf8'),
]);
function region(text, first, last) {
  const start = text.indexOf(first), end = text.indexOf(last, start + first.length);
  assert.ok(start >= 0 && end > start, 'missing production region: ' + first);
  return text.slice(start, end);
}
const context = vm.createContext({});
vm.runInContext(region(workspace, 'const escape =', '\nconst format =') + '\nglobalThis.escape = escape;', context);
const escape = context.escape;

test('主导航和设置图标包含实际 SVG 路径，不是空壳', () => {
  for (const name of ['home', 'layout', 'users', 'chart', 'settings']) {
    assert.match(icon(name), /<(?:path|circle|rect|polyline)\b/, name);
  }
});

test('首页 B 是活跃监视台，任务页保留完整档案，群聊仅属于具体任务', () => {
  assert.match(html, /src="\/task-workspace\.js"/);
  for (const id of ['page-home', 'page-tasks', 'page-agents', 'page-usage', 'task-dialog',
    'home-alerts', 'home-running', 'task-grid', 'task-messages', 'task-pending', 'task-events', 'task-screenshots', 'new-task-dialog'])
    assert.ok(html.includes('id="' + id + '"'), id);
  for (const obsolete of ['id="workspace-chat"', 'id="agent-grid"',
    'id="home-results"', 'id="home-usage"', 'id="home-agents"'])
    assert.ok(!html.includes(obsolete), obsolete);
  assert.match(workspace, /getWorkspace\(\)/);
  assert.match(workspace, /sendTaskMessage\(/);
  assert.doesNotMatch(workspace, /sendAgentMessage\(|createAgent\(/);
});

test('首页监视卡与任务档案卡使用不同信息层级', () => {
  assert.match(workspace, /function monitorCard\(/);
  assert.match(workspace, /function taskCard\(/);
  const monitor = region(workspace, 'function monitorCard(', '\nfunction taskCard(');
  const archive = region(workspace, 'function taskCard(', '\nfunction empty(');
  assert.match(monitor, /participants/);
  assert.doesNotMatch(archive, /session-line/);
});

test('任务卡片对模型及项目文本编码，不插入 HTML 元素', () => {
  const runtime = vm.createContext({ escape, icon, projectName: () => 'Project <img src=x>', statusName: {waiting:'等待你'} });
  vm.runInContext(region(workspace, 'function taskCard(', '\nfunction empty(') + '\nglobalThis.taskCard=taskCard;', runtime);
  const card = runtime.taskCard({id:'safe-id',projectId:'project',title:'<script>alert(1)</script>',
    status:'waiting', participants:[{name:'Agent'}],
    pending:[{agentName:'Agent <svg onload=bad()>',request:{prompt:'<img src=x onerror=bad()>'}}]});
  for (const escaped of ['&lt;script&gt;alert(1)&lt;/script&gt;', 'Project &lt;img src=x&gt;',
    '&lt;img src=x onerror=bad()&gt;']) assert.ok(card.includes(escaped), escaped);
  // 卡片里的箭头来自受信 icons 模块，其余标签必须仍是转义文本。
  assert.doesNotMatch(card.replace(/<svg[\s\S]*?<\/svg>/g, ''), /<script|<svg|onerror="|onload="/);
});

test('首页监视卡只列出当前活跃 Session，不混入已退出历史参与者', () => {
  const runtime = vm.createContext({ escape, icon, time: () => '刚刚', projectName: () => '项目', statusName: {running:'运行中'} });
  vm.runInContext(region(workspace, 'const sessionStatusName =', '\nfunction taskCard(') + '\nglobalThis.monitorCard=monitorCard;', runtime);
  const card = runtime.monitorCard({id:'task',projectId:'project',title:'任务',status:'running',action:'当前动作',updatedAt:'now',pending:[],
    participants:[{name:'活跃 Agent',status:'running',action:'正在执行'},{name:'历史 Agent',status:'exited',action:'旧动作'}]});
  assert.match(card, /活跃 Agent/);
  assert.doesNotMatch(card, /历史 Agent|旧动作/);
});

test('动态问答选项安全转义，不执行模型提供的 HTML', () => {
  const runtime = vm.createContext({ escape });
  vm.runInContext(region(detail, '  function requestFields(', '  function renderPending(') +
    '\nglobalThis.requestFields=requestFields;', runtime);
  const fields = runtime.requestFields({kind:'questions',questions:[{id:'q1',prompt:'<script>bad()</script>',
    required:true,options:[{id:'a',label:'<img onerror=bad()>',description:'<svg/onload=bad()>',recommended:true}]}]},'answer');
  for (const escaped of ['&lt;script&gt;bad()&lt;/script&gt;', '&lt;img onerror=bad()&gt;',
    '&lt;svg/onload=bad()&gt;']) assert.ok(fields.includes(escaped), escaped);
  assert.doesNotMatch(fields, /<script|<img |<svg/);
});

test('已删除任务的用量保留但不展示失效详情入口', () => {
  const node = {innerHTML:''}, totals={input:3,output:2,cacheRead:1,cacheWrite:0,totalTokens:6};
  const runtime = vm.createContext({escape, short: value => String(value),empty:value=>value,
    writeIfChanged:(node,text)=>{node.innerHTML=text;},
    $:id=>{assert.equal(id,'#usage-content');return node;},
    usageError:'', currentUsage:{entries:1,totals,byDay:[{date:'2026-11-02',totals}],
      byTask:[{taskId:'deleted',title:'已删除<script>x()</script>',available:false,totals}],
      byAgent:[{name:'Alpha',totals}],byModel:[{provider:'fixture',model:'model',totals}]}});
  vm.runInContext(region(workspace, 'function renderUsage() {', '\nfunction render() {')+'\nrenderUsage();',runtime);
  assert.ok(node.innerHTML.includes('已删除&lt;script&gt;x()&lt;/script&gt;'));
  assert.doesNotMatch(node.innerHTML, /data-task-id="deleted"/);
});

test('空闲任务可删除，但正在运行、启动及停止的进程仍必须受门禁限制', () => {
  const matched = detail.match(/const active = task => ([^\n]+);/);
  assert.ok(matched);
  const runtime = vm.createContext({});
  vm.runInContext('globalThis.active = task => '+matched[1]+';',runtime);
  assert.equal(runtime.active({participants:[{status:'idle'}]}),false);
  for (const status of ['starting','running','stopping'])
    assert.equal(runtime.active({participants:[{status}]}),true,status);
  assert.match(detail, /#task-delete'\)\.disabled = active\(task\)/);
  assert.match(detail, /goallead\.deleteTask\(/);
});

test('任务身份约束迟到应答、草稿、定向发送与截图', () => {
  for (const expression of ['const key = () =>', 'const pendingKey = item =>', 'taskId !== id',
    'attempt !== readAttempt', 'detail?.task.pending.some', 'sendTaskMessage({ taskId: id, sessionId',
    'getTaskScreenshot({ taskId: id, sessionId', 'drafts.get(draftKey) === submitted',
    'id !== taskId || !button.isConnected'])
    assert.ok(detail.includes(expression),expression);
});

test('未知结果禁止自动重复建任务和首次发送', () => {
  for (const expression of ['pendingNew || createUncertain', 'createUncertain = true',
    '请关闭并检查任务列表，再决定是否重新创建', '先检查该任务记录，再决定是否补发'])
    assert.ok(workspace.includes(expression),expression);
});
