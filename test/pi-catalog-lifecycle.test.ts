import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, rm, access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { ModelRuntime } from '@earendil-works/pi-coding-agent';
import { createPiRuntime } from '../src/pi/pi-agent.ts';
import { openPiSession } from '../src/pi/pi-session.ts';
import type { PiCatalog } from '../src/pi/pi-contract.ts';
import type { AgentOpen } from '../src/core/agent-contract.ts';

const provider = 'kimi-coding';
const lastModified = new Date(Date.now() + 86_400_000).toUTCString();
const k31 = {
  id: 'k9-synthetic-remote-test', name: 'Kimi Synthetic Remote', api: 'openai-completions', provider,
  baseUrl: 'https://api.kimi.com/coding/v1', reasoning: true, input: ['text', 'image'],
  cost: { input: 2, output: 10, cacheRead: 0.2, cacheWrite: 0 },
  contextWindow: 1048576, maxTokens: 131072,
  thinkingLevelMap: { off: null, minimal: null, low: 'low', medium: null, high: 'high', xhigh: null, max: 'max' },
  compat: { supportsReasoningEffort: true, thinkingFormat: 'openai' }, type: 'chat',
};

type RefreshPiCatalog = (runtime: ModelRuntime, options?: { providers?: readonly string[]; force?: boolean; signal?: AbortSignal }) => Promise<PiCatalog>;
async function refresher(): Promise<RefreshPiCatalog> {
  const module = await import('../src/pi/pi-agent.ts');
  assert.ok('refreshPiCatalog' in module, '应用必须提供统一的显式目录刷新入口');
  return module.refreshPiCatalog as RefreshPiCatalog;
}

async function replay(run: (context: {
  requests: string[];
  useNewCatalog: () => void;
  fail: () => void;
  hang: () => void;
}) => Promise<void>) {
  const saved = new Map<string, string | undefined>();
  for (const key of Object.keys(process.env)) {
    if (/KEY|TOKEN|SECRET|PI_OFFLINE/.test(key)) { saved.set(key, process.env[key]); delete process.env[key]; }
  }
  const originalFetch = globalThis.fetch;
  const requests: string[] = [];
  let models: unknown[] = [];
  let status = 200;
  let hanging = false;
  globalThis.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input);
    assert.equal(url.origin, 'https://pi.dev');
    assert.equal(url.pathname, `/api/models/providers/${provider}`);
    assert.equal(new Headers(init?.headers).has('authorization'), false);
    requests.push(url.toString());
    if (hanging) return new Promise<Response>((_resolve, reject) => {
      const signal = init?.signal;
      if (signal?.aborted) { reject(new DOMException('Aborted', 'AbortError')); return; }
      signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true });
    });
    return new Response(status === 200 ? JSON.stringify(models) : 'synthetic unavailable', {
      status, headers: { 'content-type': 'application/json', 'last-modified': lastModified },
    });
  };
  try {
    await run({ requests, useNewCatalog: () => { models = [k31]; }, fail: () => { status = 503; }, hang: () => { hanging = true; } });
  } finally {
    globalThis.fetch = originalFetch;
    for (const [key, value] of saved) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  }
}

async function configuredRuntime(directory: string) {
  const runtime = await createPiRuntime(directory);
  await runtime.setRuntimeApiKey(provider, 'synthetic-catalog-test-not-a-real-key');
  return runtime;
}

test('BUG-0035：四小时窗口内手动刷新仍强制获取目录，只请求指定供应商', async () => {
  await replay(async ({ requests, useNewCatalog }) => {
    const directory = await mkdtemp(join(tmpdir(), 'goallead-catalog-force-'));
    try {
      const initial = await configuredRuntime(directory);
      const first = await initial.refresh({ allowNetwork: true, providers: [provider], force: true });
      assert.equal(first.errors.size, 0); assert.equal(requests.length, 1);
      assert.equal(initial.getModels(provider).some(model => model.id === k31.id), false);
      useNewCatalog();

      const rebuilt = await configuredRuntime(directory);
      await rebuilt.refresh({ allowNetwork: true, providers: [provider] });
      assert.equal(requests.length, 1, '普通刷新遵守 SDK 四小时缓存窗口');
      assert.equal(rebuilt.getModels(provider).some(model => model.id === k31.id), false);

      const refresh = await refresher();
      const catalog = await refresh(rebuilt, { providers: [provider], force: true, signal: AbortSignal.timeout(2000) });
      assert.equal(requests.length, 2, '手动刷新必须绕过四小时窗口');
      assert.equal(catalog.find(item => item.id === provider)?.models.some(model => model.id === k31.id), true);
      assert.equal(catalog.find(item => item.id === provider)?.warning, undefined);
    } finally { await rm(directory, { recursive: true, force: true }); }
  });
});

test('BUG-0035：首次认证后的单供应商刷新获得新目录', async () => {
  await replay(async ({ requests, useNewCatalog }) => {
    useNewCatalog();
    const directory = await mkdtemp(join(tmpdir(), 'goallead-catalog-login-'));
    try {
      const runtime = await configuredRuntime(directory);
      assert.equal(runtime.hasConfiguredAuth(provider), true);
      assert.equal(requests.length, 0, '保存合成凭证本身不伪装成目录刷新');
      const refresh = await refresher();
      const catalog = await refresh(runtime, { providers: [provider], force: true, signal: AbortSignal.timeout(2000) });
      assert.equal(requests.length, 1);
      assert.match(requests[0]!, /\/kimi-coding\?/);
      assert.equal(catalog.find(item => item.id === provider)?.models.some(model => model.id === k31.id), true);
    } finally { await rm(directory, { recursive: true, force: true }); }
  });
});

test('BUG-0035：目录刷新失败保留已缓存模型并返回供应商警告', async () => {
  await replay(async ({ useNewCatalog, fail }) => {
    useNewCatalog();
    const directory = await mkdtemp(join(tmpdir(), 'goallead-catalog-warning-'));
    try {
      const runtime = await configuredRuntime(directory);
      const refresh = await refresher();
      const initial = await refresh(runtime, { providers: [provider], force: true });
      assert.equal(initial.find(item => item.id === provider)?.models.some(model => model.id === k31.id), true);
      fail();
      const failed = await refresh(runtime, { providers: [provider], force: true });
      const kimi = failed.find(item => item.id === provider);
      assert.equal(kimi?.configured, true);
      assert.equal(kimi?.models.some(model => model.id === k31.id), true);
      assert.match(kimi?.warning ?? '', /目录.*(未更新|刷新失败)/);
      assert.doesNotMatch(kimi?.warning ?? '', /503|synthetic unavailable/);
    } finally { await rm(directory, { recursive: true, force: true }); }
  });
});

test('BUG-0035：目录刷新超时受调用信号约束并保留缓存警告', async () => {
  await replay(async ({ useNewCatalog, hang }) => {
    useNewCatalog();
    const directory = await mkdtemp(join(tmpdir(), 'goallead-catalog-timeout-'));
    try {
      const runtime = await configuredRuntime(directory);
      const refresh = await refresher();
      await refresh(runtime, { providers: [provider], force: true });
      hang();
      const started = Date.now();
      const catalog = await refresh(runtime, { providers: [provider], force: true, signal: AbortSignal.timeout(30) });
      assert.ok(Date.now() - started < 2000, '超时必须可取消，不能等待 SDK 重试链无限完成');
      const kimi = catalog.find(item => item.id === provider);
      assert.match(kimi?.warning ?? '', /目录.*(未更新|刷新失败)/);
      assert.equal(kimi?.models.some(model => model.id === k31.id), true);
    } finally { await rm(directory, { recursive: true, force: true }); }
  });
});

test('BUG-0036：刷新写入指定缓存，新 Runtime 离线恢复新模型', async () => {
  await replay(async ({ requests, useNewCatalog }) => {
    useNewCatalog();
    const directory = await mkdtemp(join(tmpdir(), 'goallead-catalog-cache-'));
    try {
      const runtime = await configuredRuntime(directory);
      const result = await runtime.refresh({ allowNetwork: true, providers: [provider], force: true });
      assert.equal(result.errors.size, 0);
      await access(join(directory, 'models-cache.json'));
      const before = requests.length;
      const reopened = await createPiRuntime(directory);
      assert.equal(reopened.getModels(provider).some(model => model.id === k31.id), true);
      assert.equal(requests.length, before, '缓存恢复不得联网');
    } finally { await rm(directory, { recursive: true, force: true }); }
  });
});

test('BUG-0036：原 openPiSession 从同一缓存打开新模型且不请求模型', async () => {
  await replay(async ({ requests }) => {
    const root = await mkdtemp(join(tmpdir(), 'goallead-catalog-session-'));
    const directory = join(root, 'pi'); const cwd = join(root, 'repo');
    try {
      await mkdir(directory); await mkdir(cwd);
      await writeFile(join(directory, 'models-cache.json'), JSON.stringify({
        [provider]: { models: [k31], lastModified: Date.parse(lastModified), checkedAt: Date.now() },
      }));
      const runtime = await createPiRuntime(directory);
      await runtime.login(provider, 'api_key', {
        prompt: async () => 'synthetic-catalog-test-not-a-real-key', notify: () => {}, signal: AbortSignal.timeout(2000),
      });
      assert.equal(runtime.hasConfiguredAuth(provider), true);
      const input: AgentOpen = { agentId: randomUUID(), cwd, directory, sessionDirectory: join(root, 'sessions'),
        sessionFile: null, instructions: '只打开隔离会话', settings: {
          provider, model: k31.id, thinkingLevel: 'high', timeoutMinutes: 5, maxTurns: 16,
        } };
      const before = requests.length;
      const session = await openPiSession(input, async () => { throw new Error('unexpected peer request'); });
      await session.close();
      assert.equal(requests.length, before, '打开会话只读缓存，不请求目录或模型');
    } finally { await rm(root, { recursive: true, force: true }); }
  });
});

test('BUG-0036：损坏缓存不被静默改写', async () => {
  await replay(async () => {
    const directory = await mkdtemp(join(tmpdir(), 'goallead-catalog-damaged-'));
    try {
      const cache = join(directory, 'models-cache.json');
      await writeFile(cache, '{damaged-cache');
      const runtime = await createPiRuntime(directory);
      await assert.rejects(
        runtime.setRuntimeApiKey(provider, 'synthetic-catalog-test-not-a-real-key'),
        /synchronization failed/,
      );
      assert.equal(await readFile(cache, 'utf8'), '{damaged-cache');
      assert.equal(runtime.getModels(provider).some(model => model.id === k31.id), false);
    } finally { await rm(directory, { recursive: true, force: true }); }
  });
});

test('BUG-0036：并发刷新后缓存仍是完整 JSON', async () => {
  await replay(async ({ useNewCatalog }) => {
    useNewCatalog();
    const directory = await mkdtemp(join(tmpdir(), 'goallead-catalog-concurrent-'));
    try {
      const runtime = await configuredRuntime(directory);
      await Promise.all(Array.from({ length: 4 }, () => runtime.refresh({ allowNetwork: true, providers: [provider], force: true })));
      const stored = JSON.parse(await readFile(join(directory, 'models-cache.json'), 'utf8')) as Record<string, { models: { id: string }[] }>;
      assert.equal(stored[provider]?.models.some(model => model.id === k31.id), true);
    } finally { await rm(directory, { recursive: true, force: true }); }
  });
});

test('Pi SDK 1.6.0：过期 OAuth 凭证刷新公共模型目录时不触发 OAuth 令牌刷新', async () => {
  await replay(async ({ requests, useNewCatalog }) => {
    useNewCatalog();
    const directory = await mkdtemp(join(tmpdir(), 'goallead-catalog-expired-oauth-'));
    try {
      await writeFile(join(directory, 'auth.json'), JSON.stringify({
        [provider]: { type: 'oauth', access: 'expired-access', refresh: 'single-use-refresh', expires: 0 },
      }), { mode: 0o600 });
      const runtime = await createPiRuntime(directory);
      assert.equal(runtime.hasConfiguredAuth(provider), true);
      assert.equal(runtime.isUsingOAuth(provider), true);

      const refresh = await refresher();
      const catalog = await refresh(runtime, { providers: [provider], force: true, signal: AbortSignal.timeout(2000) });
      assert.equal(requests.length, 1);
      const kimi = catalog.find(item => item.id === provider);
      assert.equal(kimi?.configured, true);
      assert.equal(kimi?.models.some(model => model.id === k31.id), true);
      assert.equal(kimi?.warning, undefined);
    } finally { await rm(directory, { recursive: true, force: true }); }
  });
});
