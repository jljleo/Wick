import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { createServer } from 'node:net';
import { mkdtemp, mkdir, writeFile, readFile, readdir, rm, access, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fauxProvider, fauxAssistantMessage, fauxToolCall } from '@earendil-works/pi-ai';
import type { JsonObject } from '@earendil-works/pi-ai';
import { SessionManager } from '@earendil-works/pi-coding-agent';
import { createPiRuntime, runPi, validatePiSubmission, piInstallationId, selectChatGPTModels } from '../src/pi-agent.ts';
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
    host.replyLogin('sk-fixture-not-a-real-key');
    await until(() => host.snapshot().auth.state !== 'running');
    assert.equal(host.snapshot().auth.state, 'succeeded'); assert.equal(host.snapshot().available, true);
    assert.ok(!JSON.stringify(host.snapshot()).includes('sk-fixture-not-a-real-key'));
    const reopened = new PiHost({ directory: root, spawn: spawnNode, busy: () => false }); await reopened.load();
    assert.equal(reopened.snapshot().settings.provider, 'openai'); assert.equal(reopened.snapshot().available, true);
    assert.ok(!JSON.stringify(reopened.snapshot()).includes('sk-fixture-not-a-real-key'));
    await reopened.shutdown();
    host.startLogin('openai', 'api_key'); await until(() => { const auth = host.snapshot().auth; return auth.state === 'running' && !!auth.prompt; });
    host.cancelLogin(); await host.shutdown(); assert.equal(host.snapshot().auth.state, 'cancelled');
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
