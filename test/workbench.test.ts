import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../src/store.ts';
import { Workbench } from '../src/workbench.ts';
import { resultSchema } from '../src/domain.ts';
import type { Agent, AgentRequest } from '../src/domain.ts';
import { git, snapshot, safeFile, verifyEvidence } from '../src/repository.ts';
import { extractDocument } from '../src/documents.ts';

const answer = resultSchema.parse({ kind: 'answer', title: '规则', message: '成年人可用', questions: [], plan: null,
  evidence: [{ path: 'rule.js', startLine: 1, endLine: 1, quote: 'age >= 18', claim: '成年人可用' }],
  findings: [], checks: [], diagram: { nodes: [], edges: [] } });
const plan = resultSchema.parse({ ...answer, kind: 'plan', plan: { goal: '添加校验', scope: ['年龄校验'],
  steps: [{ title: '实现', detail: '验证年龄' }], acceptance: ['拒绝无效年龄'], risks: [] } });
const review = resultSchema.parse({ ...answer, kind: 'review', message: '需人工确认', checks: [{ criterion: '拒绝无效年龄', status: 'pending', evidence: '未验证' }] });

async function fixture(agent: Agent) {
  const root = await mkdtemp(join(tmpdir(), 'codelead-test-'));
  const repo = join(root, 'repo');
  const { mkdir } = await import('node:fs/promises');
  await mkdir(repo);
  await git(repo, ['init', '-q']);
  await writeFile(join(repo, 'rule.js'), 'export const eligible = age => age >= 18;\n');
  const db = join(root, 'data', 'state.sqlite');
  const store = new Store(db);
  const lead = new Workbench({ store, agent, directory: join(root, 'data') });
  const project = await lead.addProject({ path: repo });
  return { root, repo, db, store, lead, project, async close() { await lead.shutdown(); store.close(); await rm(root, { recursive: true, force: true }); } };
}

test('business answer is source-checked, persists after reopening, and memory needs confirmation', async () => {
  const f = await fixture({ async run() { return answer; } });
  try {
    await f.lead.analyze({ id: f.project.id, text: '规则是什么', intent: 'ask' }); await f.lead.wait(f.project.id);
    const p = f.lead.inspect(f.project.id);
    assert.equal(p.messages.at(-1)?.evidence[0]?.verification, 'verified');
    assert.equal(p.memory[0]?.status, 'candidate');
    assert.ok(p.memory[0]); await f.lead.confirmMemory(p.id, p.memory[0].id);
    const reopened = new Store(f.db);
    assert.equal(reopened.get(p.id).memory[0]?.status, 'confirmed'); reopened.close();
    await writeFile(join(f.repo, 'rule.js'), 'export const eligible = age => age >= 21;\n');
    await f.lead.analyze({ id: p.id, text: '再检查', intent: 'ask' }); await f.lead.wait(p.id);
    assert.equal(f.lead.inspect(p.id).memory[0]?.status, 'stale');
    assert.equal(f.lead.inspect(p.id).messages.at(-1)?.evidence[0]?.verification, 'unverified');
  } finally { await f.close(); }
});
test('stale plan cannot authorize coding; repeated execution cannot start another run', async () => {
  let calls = 0;
  const f = await fixture({ async run(request) { calls++; return request.kind === 'analysis' ? plan : request.kind === 'review' ? review : null; } });
  try {
    await f.lead.analyze({ id: f.project.id, text: '添加校验', intent: 'plan' }); await f.lead.wait(f.project.id);
    const task = f.lead.inspect(f.project.id).tasks[0]; assert.ok(task);
    await writeFile(join(f.repo, 'extra.txt'), 'new untracked content');
    await assert.rejects(f.lead.execute({ id: f.project.id, task: task.id, version: task.version }), /仓库.*变化/);
    assert.equal(calls, 1);
    await rm(join(f.repo, 'extra.txt'));
    const results = await Promise.allSettled([f.lead.execute({ id: f.project.id, task: task.id, version: task.version }), f.lead.execute({ id: f.project.id, task: task.id, version: task.version })]);
    assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
    await f.lead.wait(f.project.id);
    assert.equal(calls, 3);
    assert.equal(f.lead.inspect(f.project.id).tasks[0]?.status, 'needs_review');
    await assert.rejects(f.lead.execute({ id: f.project.id, task: task.id, version: task.version }), /已执行/);
    await f.lead.accept(f.project.id, task.id);
    assert.equal(f.lead.inspect(f.project.id).tasks[0]?.status, 'accepted');
  } finally { await f.close(); }
});
test('one running task blocks new analysis; cancellation waits for runner exit', async () => {
  let calls = 0;
  const f = await fixture({ async run(request) {
    calls++;
    await new Promise<void>(resolve => request.signal.addEventListener('abort', () => resolve(), { once: true }));
    throw new Error('cancelled');
  } });
  try {
    await f.lead.analyze({ id: f.project.id, text: '分析', intent: 'ask' });
    await assert.rejects(f.lead.analyze({ id: f.project.id, text: '再次分析', intent: 'ask' }), /正在执行/);
    f.lead.cancel(f.project.id); await f.lead.wait(f.project.id);
    assert.equal(calls, 1);
    assert.equal(f.lead.inspect(f.project.id).runs.at(-1)?.status, 'cancelled');
  } finally { await f.close(); }
});
test('approved delivery bounds automatic fixes and never converts failed review to acceptance', async () => {
  let coding = 0;
  let reviews = 0;
  const f = await fixture({ async run(request) {
    if (request.kind === 'analysis') return plan;
    if (request.kind === 'coding') { coding++; return null; }
    reviews++;
    return { ...review, checks: [{ criterion: '拒绝无效年龄', status: 'fail', evidence: '仍未实现' }] };
  } });
  try {
    await f.lead.analyze({ id: f.project.id, text: '计划', intent: 'plan' }); await f.lead.wait(f.project.id);
    const task = f.lead.inspect(f.project.id).tasks[0]; assert.ok(task);
    await f.lead.execute({ id: f.project.id, task: task.id, version: task.version }); await f.lead.wait(f.project.id);
    assert.equal(coding, 3); assert.equal(reviews, 3);
    assert.equal(f.lead.inspect(f.project.id).tasks[0]?.repairs, 2);
    assert.equal(f.lead.inspect(f.project.id).tasks[0]?.status, 'needs_review');
    assert.equal(f.lead.inspect(f.project.id).tasks[0]?.review?.checks[0]?.status, 'fail');
  } finally { await f.close(); }
});
test('startup marks unfinished execution interrupted and never starts another coding run', async () => {
  let calls = 0;
  const f = await fixture({ async run() { calls++; return plan; } });
  try {
    await f.lead.analyze({ id: f.project.id, text: '计划', intent: 'plan' }); await f.lead.wait(f.project.id);
    f.store.update(f.project.id, project => { const run = project.runs[0]; assert.ok(run); run.status = 'running'; run.pid = null; });
    await f.lead.recover();
    assert.equal(f.lead.inspect(f.project.id).runs[0]?.status, 'interrupted');
    assert.equal(calls, 1);
  } finally { await f.close(); }
});
test('source reader rejects traversal, secret files, and symlinks outside repository', async () => {
  const f = await fixture({ async run() { return answer; } });
  try {
    await writeFile(join(f.root, 'outside'), 'private'); await symlink(join(f.root, 'outside'), join(f.repo, 'link'));
    await writeFile(join(f.repo, '.env'), 'secret');
    await assert.rejects(safeFile(f.repo, '../outside'));
    await assert.rejects(safeFile(f.repo, 'link'));
    await assert.rejects(safeFile(f.repo, '.env'));
    const evidence = await verifyEvidence(f.project, { ...answer, evidence: [{ ...answer.evidence[0]!, quote: 'invented quote' }] }, 'version');
    assert.equal(evidence[0]?.verification, 'unverified');
  } finally { await f.close(); }
});
test('snapshot detects tracked and untracked content changes and attachment extraction is explicit', async () => {
  const f = await fixture({ async run() { return answer; } });
  try {
    const before = await snapshot(f.repo);
    await writeFile(join(f.repo, 'rule.js'), 'changed'); assert.notEqual(await snapshot(f.repo), before);
    const doc = await extractDocument('prd.md', Buffer.from('# 需求\n只允许成年人'), join(f.root, 'imports'));
    assert.match(doc.text, /成年人/);
    await assert.rejects(extractDocument('scan.exe', Buffer.from('bad'), f.root), /支持/);
    await assert.rejects(extractDocument('empty.md', Buffer.alloc(0), f.root), /不能为空/);
    assert.match(await readFile(join(f.repo, 'rule.js'), 'utf8'), /changed/);
  } finally { await f.close(); }
});

test('BUG-0017: external edits before automatic repair block the next coding call and review records its actual snapshot',async()=>{
  const {writeFileSync}=await import('node:fs');
  let codingCalls=0,reviewSnapshot='',injected=false;
  const f=await fixture({async run(request){
    if(request.kind==='analysis')return plan;
    if(request.kind==='coding'){
      codingCalls++;
      await writeFile(join(request.cwd,'rule.js'),'export const eligible = age => age >= 21;\n');
      reviewSnapshot=await snapshot(request.cwd);return null;
    }
    return resultSchema.parse({...review,checks:[{criterion:'年龄规则',status:'fail',evidence:'需要修复'}]});
  }});
  const update=f.store.updateScoped.bind(f.store);
  f.store.updateScoped=(id,sid,change)=>{
    const view=update(id,sid,change);
    if(!injected&&view.runs.at(-1)?.phase==='review'&&view.runs.at(-1)?.status==='succeeded'){
      injected=true;writeFileSync(join(f.repo,'rule.js'),'external edit before repair\n');
    }
    return view;
  };
  try{
    await f.lead.analyze({id:f.project.id,text:'计划',intent:'plan'});await f.lead.wait(f.project.id);
    const task=f.lead.inspect(f.project.id).tasks[0];assert.ok(task);
    await f.lead.execute({id:f.project.id,task:task.id,version:task.version});await f.lead.wait(f.project.id);
    const current=f.lead.inspect(f.project.id);
    assert.equal(injected,true);assert.equal(codingCalls,1);
    assert.equal(current.tasks[0]?.status,'failed');
    assert.match(current.tasks[0]?.error??'',/内容已经变化/);
    assert.equal(await readFile(join(f.repo,'rule.js'),'utf8'),'external edit before repair\n');
    assert.equal(current.runs.find(r=>r.phase==='review')?.binding?.snapshot,reviewSnapshot);
    assert.equal(current.runs[0]?.intent,'plan');
    assert.equal(current.runs[0]?.binding?.workspaceId,current.workspace.id);
  }finally{await f.close();}
});
