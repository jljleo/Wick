import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { createServer } from 'node:net';
import { mkdtemp, mkdir, writeFile, readFile, readdir, rm, access, realpath, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fauxProvider, fauxAssistantMessage, fauxToolCall } from '@earendil-works/pi-ai';
import type { JsonObject } from '@earendil-works/pi-ai';
import { SessionManager } from '@earendil-works/pi-coding-agent';
import { createPiRuntime, runPi, validatePiSubmission, piInstallationId, selectChatGPTModels, piCatalog } from '../src/pi-agent.ts';
import { PiHost } from '../src/pi-host.ts';
import type { SpawnPi } from '../src/pi-host.ts';
import { defaultPiSettings } from '../src/pi-contract.ts';
import { resultSchema } from '../src/domain.ts';
import { git, snapshot } from '../src/repository.ts';
import { Store } from '../src/store.ts';
import { Workbench } from '../src/workbench.ts';

const plan = resultSchema.parse({ kind: 'plan', title: '完善年龄校验', message: '补充输入检查。', questions: [],
  plan: { goal: '拒绝无效年龄', scope: ['rule.js'], steps: [{ title: '校验年龄', detail: '拒绝非数字和负数。' }], acceptance: ['负数返回 false'], risks: [] },
  evidence: [{ path: 'rule.js', startLine: 1, endLine: 1, quote: 'age >= 18', claim: '当前只检查最低年龄。' }],
  findings: [], checks: [], diagram: { nodes: [], edges: [] } });
const settings = { ...defaultPiSettings(), provider: 'faux', model: 'faux-1' };
const tool = (name: string, args: JsonObject) => fauxAssistantMessage(fauxToolCall(name, args), { stopReason: 'toolUse' });

test('ChatGPT model picker uses account availability and ordering instead of the API key catalog', () => {
  const models = selectChatGPTModels({ models: [
    { slug: 'gpt-6.1-sol', display_name: '账号首选', visibility: 'list' },
    { slug: 'gpt-6-sol', display_name: '隐藏模型', visibility: 'hide' },
    { slug: 'unknown-new-model', display_name: 'SDK 尚不支持', visibility: 'list' },
    { slug: 'gpt-6-luna', display_name: '账号次选', visibility: 'list' },
  ] }, ['gpt-5.4-mini', 'gpt-6-luna', 'gpt-6-sol', 'gpt-6.1-sol'].map(id => ({ id, name: id, thinkingLevels: ['off', 'low', 'medium'] as const })));
  assert.deepEqual(models, [
    { id: 'gpt-6.1-sol', name: '账号首选', thinkingLevels: ['off', 'low', 'medium'] },
    { id: 'gpt-6-luna', name: '账号次选', thinkingLevels: ['off', 'low', 'medium'] },
  ]);
  assert.throws(() => selectChatGPTModels({ data: [{ id: 'gpt-5.4-mini' }] }, []));
});

test('OpenAI OAuth 模型发现失败只影响 OpenAI，不清空其他供应商', async () => {
  const fakeRuntime = {
    getProviders: () => [
      { id: 'openai', name: 'OpenAI', auth: { apiKey: true, oauth: true } },
      { id: 'anthropic', name: 'Anthropic', auth: { apiKey: true, oauth: false } },
    ],
    getModels: (provider: string) => provider === 'openai'
      ? [{ id: 'gpt-6-sol', name: 'GPT', api: 'openai-responses' }]
      : [{ id: 'claude-sonnet', name: 'Claude', api: 'anthropic-messages' }],
    hasConfiguredAuth: (provider: string) => provider === 'openai',
    isUsingOAuth: (provider: string) => provider === 'openai',
    getAuth: async () => ({ auth: { apiKey: 'fixture-token-not-real' } }),
  } as unknown as Parameters<typeof piCatalog>[0];
  const denied = async () => { throw new Error('Simulated subscription discovery failure'); };
  const catalog = await piCatalog(fakeRuntime, AbortSignal.timeout(500), denied as typeof fetch);
  assert.equal(catalog.length, 2);
  assert.deepEqual(catalog.find(item => item.id === 'openai')?.models, []);
  assert.match(catalog.find(item => item.id === 'openai')?.warning ?? '', /OpenAI 账号订阅/);
  assert.equal(catalog.find(item => item.id === 'openai')?.configured, true);
  assert.equal(catalog.find(item => item.id === 'anthropic')?.models[0]?.id, 'claude-sonnet');
  assert.equal(catalog.find(item => item.id === 'anthropic')?.warning, undefined);
  assert.ok(!JSON.stringify(catalog).includes('fixture-token-not-real'));

  const invalid = await piCatalog(fakeRuntime, AbortSignal.timeout(500),
    async () => new Response(JSON.stringify({ data: [] }), { status: 200 }));
  assert.equal(invalid.length, 2);
  assert.equal(invalid.find(item => item.id === 'anthropic')?.models.length, 1);
  assert.match(invalid.find(item => item.id === 'openai')?.warning ?? '', /暂不可用/);

  const filtered = await piCatalog(fakeRuntime, AbortSignal.timeout(500),
    async () => new Response(JSON.stringify({ models: [
      { slug: 'gpt-6-sol', display_name: '订阅模型', visibility: 'list' },
    ] }), { status: 200 }));
  assert.equal(filtered.find(item => item.id === 'openai')?.models[0]?.name, '订阅模型');
  assert.equal(filtered.find(item => item.id === 'openai')?.warning, undefined);
  assert.equal(filtered.find(item => item.id === 'anthropic')?.models.length, 1);
});

test('OpenAI API Key 配置不强制检查 ChatGPT 订阅模型列表', async () => {
  const runtime = {
    getProviders: () => [{ id: 'openai', name: 'OpenAI', auth: { apiKey: true, oauth: true } }],
    getModels: () => [{ id: 'gpt-6-sol', name: 'SDK 模型' }],
    hasConfiguredAuth: () => true,
    isUsingOAuth: () => false,
  } as unknown as Parameters<typeof piCatalog>[0];
  let requests = 0;
  const catalog = await piCatalog(runtime, AbortSignal.timeout(500),
    (async () => { requests++; throw new Error('Should not call ChatGPT models'); }) as typeof fetch);
  assert.equal(requests, 0);
  assert.equal(catalog[0]?.models[0]?.id, 'gpt-6-sol');
  assert.equal(catalog[0]?.warning, undefined);
});

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'codelead-pi-')); const repo = join(root, 'repo'); const directory = join(root, 'pi');
  await mkdir(repo); await git(repo, ['init', '-q']);
  await writeFile(join(repo, 'rule.js'), 'export const eligible = age => age >= 18;\n');
  const runtime = await createPiRuntime(directory); const faux = fauxProvider();
  runtime.registerNativeProvider(faux.provider); await runtime.refresh({ allowNetwork: false });
  const request: Parameters<typeof runPi>[0]['request'] = { kind: 'analysis', cwd: repo, prompt: '请分析年龄规则并制定计划。', runDirectory: join(root, 'run') };
  return { root, repo, directory, runtime, faux, request, close: () => rm(root, { recursive: true, force: true }) };
}

test('real Pi SDK reads sources, submits a plan, and reopens both SDK history and project state', async () => {
  const f = await fixture(); const store = new Store(join(f.root, 'state.sqlite'));
  try {
    await mkdir(join(f.repo, '.pi', 'extensions'), { recursive: true });
    const marker = join(f.root, 'extension-ran');
    await writeFile(join(f.repo, '.pi', 'extensions', 'untrusted.ts'), `import {writeFileSync} from 'node:fs';writeFileSync(${JSON.stringify(marker)},'bad');export default function() {}`);
    let checkedContext = false;
    f.faux.setResponses([
      (context) => {
        const serialized = JSON.stringify(context);
        assert.ok(serialized.includes('read_repo')); assert.ok(serialized.includes('submit_plan'));
        const names = context.messages.flatMap(message => message.role === 'system' ? message.toolsAdded?.map(tool => tool.name) ?? [] : []);
        assert.deepEqual(names.sort(), ['list_repo', 'read_repo', 'search_repo', 'submit_plan']);
        return tool('read_repo', { path: 'rule.js', startLine: 1, endLine: 1 });
      },
      context => { checkedContext = true; assert.ok(JSON.stringify(context).includes('age >= 18')); return tool('submit_plan', plan); },
      fauxAssistantMessage('已提交计划。'),
    ]);
    const lead = new Workbench({ store, directory: join(f.root, 'data'), agent: {
      async run(request) {
        if (request.kind === 'coding') throw new Error('This test never authorizes coding');
        return runPi({ directory: f.directory, runtime: f.runtime, settings, request: { ...request, kind: request.kind }, signal: request.signal, onEvent: request.onEvent });
      },
    } });
    const p = await lead.addProject({ path: f.repo }); const before = await snapshot(f.repo);
    await lead.analyze({ id: p.id, text: '完善校验', intent: 'plan' }); await lead.wait(p.id);
    const current = lead.inspect(p.id); assert.equal(current.tasks[0]?.status, 'proposed'); assert.equal(checkedContext, true);
    assert.equal(current.messages.at(-1)?.evidence[0]?.verification, 'verified');
    assert.equal(await snapshot(f.repo), before); await assert.rejects(access(marker));
    const reopened = new Store(join(f.root, 'state.sqlite')); assert.equal(reopened.get(p.id).tasks[0]?.title, plan.title); reopened.close();
    const runId = current.runs[0]?.id; assert.ok(runId);
    const runDirectory = join(f.root, 'data', 'runs', runId);
    const sessionName = (await readdir(runDirectory)).find(name => name.endsWith('.jsonl')); assert.ok(sessionName);
    const restored = SessionManager.open(join(runDirectory, sessionName));
    assert.ok(JSON.stringify(restored.getEntries()).includes('submit_plan'));
    const receipt = JSON.parse(await readFile(join(runDirectory, 'agent-result.json'), 'utf8'));
    assert.deepEqual(receipt.result, plan); assert.equal(receipt.model, 'faux-1');
    await lead.shutdown();
  } finally { store.close(); await f.close(); }
});

test('Pi can correct an invalid submission, and plain text never becomes an executable plan', async () => {
  const f = await fixture();
  try {
    f.faux.setResponses([tool('submit_plan', { ...plan, plan: null }), tool('submit_plan', plan), fauxAssistantMessage('done')]);
    assert.deepEqual(await runPi({ ...f, settings, signal: new AbortController().signal, onEvent() {} }), plan);
    f.faux.setResponses([fauxAssistantMessage('我已经完成了'), fauxAssistantMessage('还是只有文本')]);
    await assert.rejects(runPi({ ...f, request: { ...f.request, runDirectory: join(f.root, 'plain') }, settings, signal: new AbortController().signal, onEvent() {} }), /未提交有效/);
    assert.equal(f.faux.state.callCount, 5);
    assert.throws(() => validatePiSubmission({ ...plan, questions: [{ question: '需要确认', recommendation: '先确认' }] }, 'analysis'), /待确认/);
    assert.throws(() => validatePiSubmission(plan, 'review'), /kind=review/);
  } finally { await f.close(); }
});

test('Pi read tools deny traversal, secrets, symlinks, and unregistered write tools', async () => {
  const f = await fixture();
  try {
    await writeFile(join(f.repo, '.env'), 'SHOULD_NOT_APPEAR=private');
    await writeFile(join(f.root, 'outside.txt'), 'outside-private'); await symlink(join(f.root, 'outside.txt'), join(f.repo, 'link.txt'));
    const answer = { ...plan, kind: 'answer', plan: null };
    f.faux.setResponses([
      tool('read_repo', { path: '../outside.txt', startLine: 1, endLine: 1 }),
      tool('read_repo', { path: '.env', startLine: 1, endLine: 1 }),
      tool('read_repo', { path: 'link.txt', startLine: 1, endLine: 1 }),
      tool('write', { path: 'new.txt', content: 'bad' }),
      context => { const serialized = JSON.stringify(context); assert.ok(!serialized.includes('outside-private')); assert.ok(!serialized.includes('SHOULD_NOT_APPEAR=private')); return tool('submit_plan', answer); },
      fauxAssistantMessage('done'),
    ]);
    await runPi({ ...f, settings, signal: new AbortController().signal, onEvent() {} });
    await assert.rejects(access(join(f.repo, 'new.txt')));
  } finally { await f.close(); }
});

test('Pi aborts ongoing inference and bounds repeated model/tool turns', async () => {
  const f = await fixture();
  try {
    const controller = new AbortController();
    f.faux.setResponses([fauxAssistantMessage('测试输出'.repeat(20000))]);
    const running = runPi({ ...f, settings, signal: controller.signal, onEvent(event) { if (event.kind === 'message') controller.abort(); } });
    await assert.rejects(running, /停止|中止/);
    f.faux.setResponses([tool('list_repo', { prefix: '' }), tool('list_repo', { prefix: '' }), tool('list_repo', { prefix: '' }), fauxAssistantMessage('end')]);
    await assert.rejects(runPi({ ...f, request: { ...f.request, runDirectory: join(f.root, 'budget') }, settings: { ...settings, maxTurns: 2 }, signal: new AbortController().signal, onEvent() {} }), /轮数上限/);
  } finally { await f.close(); }
});

const spawnNode: SpawnPi = marker => {
  const child = fork(new URL('../src/pi-worker.ts', import.meta.url), ['--codelead-pi', marker], { execArgv: [], stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
  return { send: message => { child.send(message); }, onMessage: listener => { child.on('message', listener); },
    onExit: listener => { child.once('exit', listener); }, onSpawn: listener => { child.once('spawn', () => { if (child.pid) listener(child.pid); }); },
    kill: () => { child.kill('SIGKILL'); },
  };
};
async function until(check: () => boolean) {
  const deadline = Date.now() + 8000;
  while (!check()) { if (Date.now() > deadline) throw new Error('SDK worker timed out'); await new Promise(resolve => setTimeout(resolve, 25)); }
}
test('Pi SDK process detects without inference, saves model settings, and keeps authentication out of project IPC', async () => {
  const root = await mkdtemp(join(tmpdir(), 'codelead-pi-host-'));
  const host = new PiHost({ directory: root, spawn: spawnNode, busy: () => false });
  try {
    await host.load(); const initial = host.snapshot();
    const provider = initial.catalog.find(provider => provider.id === 'openai'); assert.ok(provider?.models[0]);
    await host.configure({ ...defaultPiSettings(), provider: provider.id, model: provider.models[0].id });
    host.startLogin('openai', 'api_key');
    await until(() => { const auth = host.snapshot().auth; return auth.state === 'running' && auth.prompt?.type === 'secret'; });
    assert.equal(host.snapshot().locked, true);
    assert.throws(() => host.replyLogin(''), /非空|API Key/);
    assert.throws(() => host.replyLogin(' \t '), /非空|API Key/);
    const pendingAuth = host.snapshot().auth;
    assert.equal(pendingAuth.state, 'running');
    if (pendingAuth.state === 'running') assert.equal(pendingAuth.prompt?.type, 'secret');
    host.replyLogin('sk-fixture-not-a-real-key');
    await until(() => host.snapshot().auth.state !== 'running');
    assert.equal(host.snapshot().auth.state, 'succeeded'); assert.equal(host.snapshot().available, true);
    assert.ok(!JSON.stringify(host.snapshot()).includes('sk-fixture-not-a-real-key'));
    const reopened = new PiHost({ directory: root, spawn: spawnNode, busy: () => false }); await reopened.load();
    assert.equal(reopened.snapshot().settings.provider, 'openai'); assert.equal(reopened.snapshot().available, true);
    assert.ok(!JSON.stringify(reopened.snapshot()).includes('sk-fixture-not-a-real-key'));
    const disconnected = await reopened.disconnect('openai');
    assert.equal(disconnected.catalog.find(item => item.id === 'openai')?.configured, false);
    assert.equal(disconnected.available, false);
    assert.equal(disconnected.settings.provider, '');
    assert.equal(disconnected.settings.model, '');
    assert.equal(disconnected.auth.state, 'succeeded');
    assert.match(disconnected.auth.message, /断开/);
    assert.equal(reopened.dismissAuth().auth.state, 'idle');
    await assert.rejects(reopened.disconnect('openai'), /未配置/);
    const disconnectedReopen = new PiHost({ directory: root, spawn: spawnNode, busy: () => false });
    await disconnectedReopen.load();
    assert.equal(disconnectedReopen.snapshot().available, false);
    assert.equal(disconnectedReopen.snapshot().settings.provider, '');
    await disconnectedReopen.shutdown();
    await reopened.shutdown();
    host.startLogin('openai', 'api_key'); await until(() => { const auth = host.snapshot().auth; return auth.state === 'running' && !!auth.prompt; });
    host.cancelLogin(); await host.shutdown(); assert.equal(host.snapshot().auth.state, 'cancelled');
  } finally { await host.shutdown(); await rm(root, { recursive: true, force: true }); }
});

test('认证进程结束但目录仍未配置时不得报告认证成功', async () => {
  const root = await mkdtemp(join(tmpdir(), 'codelead-pi-unconfigured-'));
  const catalog = [{ id: 'mock', name: 'Mock', authTypes: ['api_key'] as ('api_key' | 'oauth')[],
    models: [{ id: 'model', name: 'Mock model', thinkingLevels: ['off'] as const }], configured: false }];
  const fakeSpawn: SpawnPi = () => {
    let receive: (raw: unknown) => void = () => {};
    let exited: (code: number | null) => void = () => {};
    return {
      send: message => {
        if (message.kind !== 'inspect' && message.kind !== 'login') return;
        queueMicrotask(() => {
          receive({ kind: 'catalog', catalog });
          receive({ kind: 'done' });
          exited(0);
        });
      },
      onMessage: callback => { receive = callback; },
      onExit: callback => { exited = callback; },
      onSpawn: () => {},
      kill: () => {},
    };
  };
  const host = new PiHost({ directory: root, spawn: fakeSpawn, busy: () => false });
  try {
    await host.load();
    host.startLogin('mock', 'api_key');
    await until(() => host.snapshot().auth.state !== 'running');
    const auth = host.snapshot().auth;
    assert.equal(auth.state, 'failed');
    if (auth.state === 'failed') assert.match(auth.message, /没有发现已保存/);
    assert.equal(host.snapshot().catalog[0]?.configured, false);
    assert.equal(host.snapshot().available, false);
  } finally { await host.shutdown(); await rm(root, { recursive: true, force: true }); }
});

test('ChatGPT OAuth identifies the CodeLead installation and cancels before external authorization', async context => {
  const probe = createServer();
  try { await new Promise<void>((resolve, reject) => { probe.once('error', reject); probe.listen(1455, '127.0.0.1', resolve); }); }
  catch (error) {
    if (error && typeof error === 'object' && 'code' in error && ['EADDRINUSE', 'EPERM', 'EACCES'].includes(String(error.code))) {
      context.skip('OAuth callback port is unavailable; do not interfere with an active sign-in'); return;
    }
    throw error;
  } finally { if (probe.listening) await new Promise<void>(resolve => probe.close(() => resolve())); }
  const root = await mkdtemp(join(tmpdir(), 'codelead-pi-oauth-'));
  const host = new PiHost({ directory: root, spawn: spawnNode, busy: () => false });
  try {
    const ids = await Promise.all([piInstallationId(root), piInstallationId(root)]);
    assert.equal(ids[0], ids[1]); assert.equal(await piInstallationId(root), ids[0]);
    await host.load();
    const provider = host.snapshot().catalog.find(provider => provider.id === 'openai'); assert.ok(provider?.models[0]);
    await host.configure({ ...defaultPiSettings(), provider: provider.id, model: provider.models[0].id });
    host.startLogin('openai', 'oauth');
    await until(() => { const auth = host.snapshot().auth; return auth.state !== 'running' || !!auth.url; });
    const auth = host.snapshot().auth;
    assert.ok(auth.state === 'running' && auth.url, 'SDK must reach its official OAuth URL instead of failing for a missing device ID');
    const url = new URL(auth.url);
    assert.equal(url.origin, 'https://auth.openai.com');
    assert.equal(url.searchParams.get('agent_name_hint'), 'CodeLead');
    assert.equal(url.searchParams.get('ext_agent_host_id'), `urn:uuid:${ids[0]}`);
    assert.equal(url.searchParams.get('resource'), 'https://api.openai.com/v1');
    assert.ok(url.searchParams.get('scope')?.split(' ').includes('chatgpt.tokens.use.direct'));
    host.cancelLogin(); await host.shutdown(); assert.equal(host.snapshot().auth.state, 'cancelled');
    await writeFile(join(root, 'device-id'), 'broken');
    await assert.rejects(piInstallationId(root), /原文件已保留/);
    assert.equal(await readFile(join(root, 'device-id'), 'utf8'), 'broken');
  } finally { await host.shutdown(); await rm(root, { recursive: true, force: true }); }
});

test('认证失败保留 worker 的安全错误原因，不替换成泛化提示', async () => {
  const root = await mkdtemp(join(tmpdir(), 'codelead-auth-error-'));
  const catalog = [{ id: 'openai-codex', name: 'OpenAI Codex (legacy)', authTypes: ['oauth'], models: [], configured: false }];
  const message = '授权码换取令牌失败（HTTP 400）。请重新发起登录；网页成功不代表凭证已保存。';
  const spawn: SpawnPi = () => {
    let receive: (raw: unknown) => void = () => {};
    let exited: (code: number | null) => void = () => {};
    return {
      send: input => queueMicrotask(() => {
        if (input.kind === 'inspect') { receive({ kind: 'catalog', catalog }); receive({ kind: 'done' }); }
        else if (input.kind === 'login') receive({ kind: 'error', message });
        exited(0);
      }),
      onMessage: callback => { receive = callback; }, onExit: callback => { exited = callback; },
      onSpawn: () => {}, kill: () => {},
    };
  };
  const host = new PiHost({ directory: root, spawn, busy: () => false });
  try {
    await host.load(); host.startLogin('openai-codex', 'oauth');
    await until(() => host.snapshot().auth.state !== 'running');
    assert.deepEqual(host.snapshot().auth, { state: 'failed', message });
    assert.equal(host.snapshot().catalog[0]?.configured, false);
  } finally { await host.shutdown(); await rm(root, { recursive: true, force: true }); }
});

test('BUG-0034: actual SDK list/search/read tools work without Git and omit secrets',async()=>{
 const f=await fixture(),local=join(f.root,'local');await mkdir(local);await writeFile(join(local,'rule.js'),'export const eligible = age => age >= 18;\n');await writeFile(join(local,'.env'),'SECRET_SHOULD_NOT_APPEAR');const oldPath=process.env.PATH;
 try{
  f.faux.setResponses([
   tool('list_repo',{prefix:''}),
   context=>{const text=JSON.stringify(context.messages.at(-1));assert.ok(text.includes('rule.js'));assert.ok(!JSON.stringify(context.messages.at(-1)).includes('.env'));assert.ok(!text.includes('SECRET_SHOULD_NOT_APPEAR'));return tool('search_repo',{prefix:'',query:'age >= 18'});},
   context=>{const text=JSON.stringify(context.messages.at(-1));assert.ok(text.includes('rule.js'));assert.ok(text.includes('export const eligible = age => age >= 18;'));return tool('read_repo',{path:'rule.js',startLine:1,endLine:1});},
   context=>{assert.ok(JSON.stringify(context.messages.at(-1)).includes('1: export const eligible = age => age >= 18;'));return tool('submit_plan',plan);},fauxAssistantMessage('done'),
  ]);
  process.env.PATH='/nonexistent-codelead-git';
  const result=await runPi({directory:f.directory,runtime:f.runtime,settings,request:{cwd:local,prompt:'inspect local source',runDirectory:join(f.root,'run'),kind:'analysis'},signal:AbortSignal.timeout(10000),onEvent:()=>{}});
  assert.ok(result);assert.equal(result.kind,'plan');
 }finally{if(oldPath===undefined)delete process.env.PATH;else process.env.PATH=oldPath;await rm(f.root,{recursive:true,force:true});}
});

test('BUG-0035: actual SDK codes and runs approved shell checks without Git before read-only review',async()=>{
 const f=await fixture(),local=join(f.root,'local-coding');await mkdir(local);await writeFile(join(local,'rule.js'),'export const eligible = age => age >= 18;\n');const store=new Store(join(f.root,'local.sqlite'));const prior=process.env.PATH;let permissions=0;
 const checked=resultSchema.parse({...plan,kind:'review',plan:null,evidence:[],checks:[{criterion:'shell check',status:'pass',evidence:'actual command exit 0'}]});
 const lead=new Workbench({store,directory:join(f.root,'data'),agent:{async run(r){
  if(r.kind==='analysis')f.faux.setResponses([tool('submit_plan',plan),fauxAssistantMessage('plan submitted')]);
  else if(r.kind==='coding')f.faux.setResponses([tool('write',{path:'rule.js',content:'export const eligible = age => age >= 21;\n'}),tool('bash',{command:"printf 'checked\\n' > command-output.txt; test -s command-output.txt"}),fauxAssistantMessage('implemented')]);
  else{assert.match(r.prompt,/\+export const eligible = age => age >= 21/);assert.match(r.prompt,/"exitCode":0/);f.faux.setResponses([tool('submit_review',checked),fauxAssistantMessage('review submitted')]);}
  return runPi({directory:f.directory,runtime:f.runtime,settings,request:r,signal:r.signal,onEvent:r.onEvent,askPermission:async(_command,cwd)=>{permissions++;assert.equal(cwd,await realpath(local));return true;}});
 }}});
 try{process.env.PATH='/nonexistent-codelead-git';const p=await lead.addProject({path:local});await lead.analyze({id:p.id,text:'update',intent:'plan'});await lead.wait(p.id);const t=lead.inspect(p.id).tasks[0]!;assert.ok(t);await lead.execute({id:p.id,task:t.id,version:t.version});await lead.wait(p.id);const actual=lead.inspect(p.id).tasks[0]!;assert.equal(actual.status,'needs_review',actual.error??'');assert.match(await readFile(join(local,'rule.js'),'utf8'),/age >= 21/);assert.equal(await readFile(join(local,'command-output.txt'),'utf8'),'checked\n');assert.equal(permissions,1);assert.ok(store.eventsFor(p.id,lead.inspect(p.id).session.id).some(e=>e.kind==='command'&&e.exitCode===0));await lead.accept(p.id,t.id);assert.equal(lead.inspect(p.id).tasks[0]?.status,'accepted');}
 finally{if(prior===undefined)delete process.env.PATH;else process.env.PATH=prior;await lead.shutdown();store.close();await f.close();}
});

test('BUG-0035: coding write tool rejects traversal, symlinked and sensitive directories without Git',async()=>{
 const f=await fixture(),local=join(f.root,'local-write');await mkdir(local);const canonical=await realpath(local);const outside=join(f.root,'outside');await mkdir(outside);await symlink(outside,join(local,'link'));
 f.faux.setResponses([
  tool('write',{path:'../outside-new/escape.txt',content:'bad'}),
  context=>{assert.ok(JSON.stringify(context.messages.at(-1)).includes('isError":true'));return tool('write',{path:'link/evil.txt',content:'bad'});},
  context=>{const text=JSON.stringify(context.messages.at(-1));assert.ok(text.includes('isError":true'));assert.ok(text.includes('符号链接'));return tool('write',{path:'.git/hooks/evil',content:'bad'});},
  context=>{assert.ok(JSON.stringify(context.messages.at(-1)).includes('isError":true'));return fauxAssistantMessage('denied');},
 ]);
 try{
  await runPi({directory:f.directory,runtime:f.runtime,settings,request:{cwd:canonical,prompt:'write files',runDirectory:join(f.root,'run'),kind:'coding',authorization:{taskId:crypto.randomUUID(),version:crypto.randomUUID()}},signal:AbortSignal.timeout(10000),onEvent:()=>{},askPermission:async()=>true});
  await access(join(f.root,'outside-new')).then(()=>assert.fail('outside-new directory must not be created'),()=>{});
  await access(join(outside,'evil.txt')).then(()=>assert.fail('evil.txt must not exist'),()=>{});
  await access(join(local,'.git')).then(()=>assert.fail('.git must not be created'),()=>{});
 }finally{await rm(f.root,{recursive:true,force:true});}
});
