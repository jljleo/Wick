import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { selectChatGPTModels, piCatalog, piInstallationId } from '../src/pi-agent.ts';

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

test('安装标识稳定且并发创建保持同一身份',async()=>{
  const directory=await mkdtemp(join(tmpdir(),'goallead-installation-'));
  try {const ids=await Promise.all(Array.from({length:8},()=>piInstallationId(directory)));assert.equal(new Set(ids).size,1);assert.match(ids[0]!,/^[0-9a-f-]{36}$/);}
  finally{await rm(directory,{recursive:true,force:true});}
});
