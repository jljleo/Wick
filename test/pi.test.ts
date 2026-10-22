import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fauxProvider, fauxAssistantMessage, fauxToolCall } from '@earendil-works/pi-ai';
import type { JsonObject } from '@earendil-works/pi-ai';
import { createPiRuntime, runPi, selectChatGPTModels, piCatalog, piInstallationId } from '../src/pi-agent.ts';
import { defaultPiSettings } from '../src/pi-contract.ts';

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
  assert.ok(!JSON.stringify(catalog).includes('fixture-token-not-real'));

  const filtered = await piCatalog(fakeRuntime, AbortSignal.timeout(500),
    async () => new Response(JSON.stringify({ models: [
      { slug: 'gpt-6-sol', display_name: '订阅模型', visibility: 'list' },
    ] }), { status: 200 }));
  assert.equal(filtered.find(item => item.id === 'openai')?.models[0]?.name, '订阅模型');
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
});

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'codelead-pi-')); const repo = join(root, 'repo'); const directory = join(root, 'pi');
  await mkdir(repo);
  await writeFile(join(repo, 'rule.js'), 'export const eligible = age => age >= 18;\n');
  const runtime = await createPiRuntime(directory); const faux = fauxProvider();
  runtime.registerNativeProvider(faux.provider); await runtime.refresh({ allowNetwork: false });
  const request = { kind: 'manager' as const, cwd: repo, prompt: '这个项目是做什么的？', runDirectory: join(root, 'run') };
  return { root, repo, directory, runtime, faux, request, close: () => rm(root, { recursive: true, force: true }) };
}

test('manager 运行：只读工具可用，最终文本作为结果返回', async () => {
  const f = await fixture();
  try {
    let toolsSeen: string[] = [];
    f.faux.setResponses([
      context => {
        const names = context.messages.flatMap(message => message.role === 'system' ? message.toolsAdded?.map(tool => tool.name) ?? [] : []);
        toolsSeen = names.sort();
        return tool('read_repo', { path: 'rule.js', startLine: 1, endLine: 1 });
      },
      context => {
        assert.ok(JSON.stringify(context).includes('age >= 18'));
        return fauxAssistantMessage('这是一个年龄校验规则模块。');
      },
    ]);
    const events: string[] = [];
    const result = await runPi({ directory: f.directory, runtime: f.runtime, settings, request: f.request,
      signal: new AbortController().signal, onEvent: event => events.push(event.kind) });
    assert.deepEqual(toolsSeen, ['list_repo', 'read_repo', 'search_repo']);
    assert.equal(result?.text, '这是一个年龄校验规则模块。');
    assert.ok(events.includes('status'));
  } finally { await f.close(); }
});

test('manager 运行：纯文本工具结果也能结束；安装标识稳定且不外泄', async () => {
  const f = await fixture();
  try {
    f.faux.setResponses([fauxAssistantMessage('直接回答。')]);
    const result = await runPi({ directory: f.directory, runtime: f.runtime, settings, request: f.request,
      signal: new AbortController().signal, onEvent: () => {} });
    assert.equal(result?.text, '直接回答。');
    const first = await piInstallationId(f.directory);
    const second = await piInstallationId(f.directory);
    assert.equal(first, second);
    assert.ok(!JSON.stringify(result).includes(first));
  } finally { await f.close(); }
});

test('manager 运行：空回复被拒绝', async () => {
  const f = await fixture();
  try {
    f.faux.setResponses([fauxAssistantMessage('')]);
    await assert.rejects(
      runPi({ directory: f.directory, runtime: f.runtime, settings, request: f.request,
        signal: new AbortController().signal, onEvent: () => {} }),
      /没有返回有效回复/);
  } finally { await f.close(); }
});
