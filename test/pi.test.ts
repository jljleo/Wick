import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ModelsError } from '@earendil-works/pi-ai';
import { selectChatGPTModels, piCatalog, piInstallationId, refreshPiCatalog, clearOpenAIAccountCache } from '../src/pi/pi-agent.ts';
import type { ProviderRefreshFailure } from '../src/pi/pi-agent.ts';

test('ChatGPT model picker uses account availability and ordering instead of the API key catalog', () => {
  const models = selectChatGPTModels({ models: [
    { slug: 'gpt-6.1-sol', display_name: '账号首选', visibility: 'list' },
    { slug: 'gpt-6-sol', display_name: '隐藏模型', visibility: 'hide' },
    { slug: 'unknown-new-model', display_name: 'SDK 尚不支持', visibility: 'list' },
    { slug: 'gpt-6-luna', display_name: '账号次选', visibility: 'list' },
  ] }, ['gpt-5.4-mini', 'gpt-6-luna', 'gpt-6-sol', 'gpt-6.1-sol'].map(id => ({ id, name: id, thinkingLevels: ['off', 'low', 'medium'] as const, supportsImage: true })));
  assert.deepEqual(models, [
    { id: 'gpt-6.1-sol', name: '账号首选', thinkingLevels: ['off', 'low', 'medium'], supportsImage: true },
    { id: 'gpt-6-luna', name: '账号次选', thinkingLevels: ['off', 'low', 'medium'], supportsImage: true },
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
      ? [{ id: 'gpt-6-sol', name: 'GPT', api: 'openai-responses', input: ['text', 'image'] }]
      : [{ id: 'claude-sonnet', name: 'Claude', api: 'anthropic-messages', input: ['text', 'image'] }],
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
    getModels: () => [{ id: 'gpt-6-sol', name: 'SDK 模型', input: ['text', 'image'] }],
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

test('OpenAI OAuth 目录支持本地缓存、离线恢复、失败保留与退出清理', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'goallead-openai-cache-'));
  try {
    let authCalls = 0;
    let fetchCalls = 0;
    const runtime = {
      getProviders: () => [{ id: 'openai', name: 'OpenAI', auth: { apiKey: true, oauth: true } }],
      getModels: () => [
        { id: 'gpt-6-luna', name: 'GPT-6 Luna', api: 'openai-responses', input: ['text', 'image'] },
        { id: 'gpt-6-sol', name: 'GPT-6 Sol', api: 'openai-responses', input: ['text', 'image'] },
      ],
      hasConfiguredAuth: () => true,
      isUsingOAuth: () => true,
      getAuth: async () => { authCalls++; return { auth: { apiKey: 'fixture-token-not-real' } }; },
    } as unknown as Parameters<typeof piCatalog>[0];

    const populated = await piCatalog(
      runtime,
      AbortSignal.timeout(500),
      (async () => {
        fetchCalls++;
        return new Response(JSON.stringify({
          models: [{ slug: 'gpt-6-luna', display_name: 'GPT-6 Luna (订阅)', visibility: 'list' }],
        }), { status: 200 });
      }) as typeof fetch,
      { cacheDirectory: directory },
    );
    assert.equal(authCalls, 1);
    assert.equal(fetchCalls, 1);
    assert.deepEqual(populated[0]?.models.map(m => m.id), ['gpt-6-luna']);
    assert.equal(populated[0]?.warning, undefined);

    const cachedRaw = JSON.parse(await readFile(join(directory, 'openai-account-models.json'), 'utf8')) as { models: Array<{ id: string }> };
    assert.deepEqual(cachedRaw.models.map(m => m.id), ['gpt-6-luna']);

    const offline = await piCatalog(
      runtime,
      AbortSignal.timeout(500),
      (async () => { throw new Error('Should not fetch in offline cache mode'); }) as typeof fetch,
      { allowNetwork: false, cacheDirectory: directory },
    );
    assert.equal(authCalls, 1, '离线模式不得调用 getAuth');
    assert.deepEqual(offline[0]?.models.map(m => m.id), ['gpt-6-luna']);
    assert.equal(offline[0]?.warning, undefined);

    const failures: ProviderRefreshFailure[] = [];
    const transient = await piCatalog(
      runtime,
      AbortSignal.timeout(500),
      (async () => new Response('upstream unavailable', { status: 503 })) as typeof fetch,
      { cacheDirectory: directory, onProviderError: detail => failures.push(detail) },
    );
    assert.deepEqual(transient[0]?.models.map(m => m.id), ['gpt-6-luna'], '临时刷新失败应保留已缓存的 OpenAI 模型');
    assert.match(transient[0]?.warning ?? '', /仍显示上次可用模型/);
    assert.deepEqual(failures, [{ provider: 'openai', kind: 'catalog', reason: 'http_503' }]);

    await clearOpenAIAccountCache(directory);
    const offlineEmpty = await piCatalog(runtime, AbortSignal.timeout(500), fetch, { allowNetwork: false, cacheDirectory: directory });
    assert.deepEqual(offlineEmpty[0]?.models, []);
    assert.match(offlineEmpty[0]?.warning ?? '', /尚未缓存/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('OpenAI 与 refreshPiCatalog 区分 OAuth 失效与网络错误，且非强制模式复用 4 小时缓存', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'goallead-oauth-classify-'));
  try {
    const secret = 'secret-refresh-token-must-not-leak';
    await writeFile(join(directory, 'openai-account-models.json'), JSON.stringify({
      models: [{ id: 'gpt-6-luna', name: 'GPT-6 Luna', thinkingLevels: ['off'] }],
      updatedAt: Date.now(),
    }));
    let authCalls = 0;
    const runtime = {
      getProviders: () => [
        { id: 'openai', name: 'OpenAI', auth: { apiKey: true, oauth: true } },
        { id: 'kimi-coding', name: 'Kimi For Coding', auth: { apiKey: true, oauth: true } },
      ],
      getModels: (provider: string) => provider === 'openai'
        ? [{ id: 'gpt-6-luna', name: 'GPT-6 Luna', api: 'openai-responses', input: ['text', 'image'] }]
        : [{ id: 'kimi-for-coding', name: 'Kimi', api: 'openai-completions', input: ['text', 'image'] }],
      hasConfiguredAuth: () => true,
      isUsingOAuth: (provider: string) => provider === 'openai',
      getAuth: async () => {
        authCalls++;
        throw new ModelsError('oauth', `OAuth refresh failed for openai: ${secret}`, {
          cause: new Error(`OpenAI OAuth token request failed (400): {"error":"invalid_grant","secret":"${secret}"}`),
        });
      },
      refresh: async () => ({
        aborted: false,
        errors: new Map([['kimi-coding', new ModelsError('oauth', `OAuth refresh failed for kimi-coding: ${secret}`)]]),
      }),
    } as unknown as Parameters<typeof refreshPiCatalog>[0];

    const diagnostics: ProviderRefreshFailure[] = [];
    const auto = await refreshPiCatalog(runtime, {
      force: false,
      cacheDirectory: directory,
      onProviderError: detail => diagnostics.push(detail),
    });
    assert.equal(authCalls, 0, '4 小时内 auto 刷新应复用 OpenAI 缓存，不触发 OAuth');
    assert.deepEqual(auto.find(item => item.id === 'openai')?.models.map(m => m.id), ['gpt-6-luna']);
    assert.match(auto.find(item => item.id === 'kimi-coding')?.warning ?? '', /账号授权已失效.*重新连接/);
    assert.doesNotMatch(auto.find(item => item.id === 'kimi-coding')?.warning ?? '', /网络/);

    const forced = await refreshPiCatalog(runtime, {
      force: true,
      cacheDirectory: directory,
      onProviderError: detail => diagnostics.push(detail),
    });
    assert.equal(authCalls, 1);
    const openai = forced.find(item => item.id === 'openai');
    assert.deepEqual(openai?.models.map(m => m.id), ['gpt-6-luna']);
    assert.match(openai?.warning ?? '', /OpenAI 账号授权已失效.*重新连接/);
    assert.doesNotMatch(JSON.stringify(forced), new RegExp(secret));
    assert.doesNotMatch(JSON.stringify(diagnostics), new RegExp(secret));
    assert.ok(diagnostics.some(item => item.provider === 'openai' && item.kind === 'oauth'));
    assert.ok(diagnostics.some(item => item.provider === 'kimi-coding' && item.kind === 'oauth'));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
