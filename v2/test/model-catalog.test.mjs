import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { observeRenewals } from '../pi/renewal.ts';
import { openModels } from '../main/models.ts';

async function profile(t) {
  const dir = await mkdtemp(join(tmpdir(), 'wick-m1-catalog-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}
const key = 'test-ONLY+a/2=%!#$-*';
const label = { providerId: 'openai', modelId: 'gpt-5.4' };
const connect = (host, id, value = key) => host.directory.login(id, 'api_key', {
  signal: new AbortController().signal, notify() {}, prompt: async () => value,
});
const find = (host, id) => host.snapshot().providers.find(p => p.id === id);

test('only an explicit V2 credential can refresh, select or resolve a model', async t => {
  const dir = await profile(t);
  const original = process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY = 'ambient-should-never-be-used';
  t.after(() => {
    if (original === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = original;
  });
  const host = await openModels(dir);
  assert.equal(host.snapshot().selection, null);
  assert.equal(find(host, 'openai').method, undefined);
  assert.deepEqual(find(host, 'openai').models, []);
  await assert.rejects(host.select(label), /reconnect/);
  await assert.rejects(host.directory.resolve('openai'), /reconnect/);
  await assert.rejects(host.directory.refresh('openai', new AbortController().signal), /reconnect/);
  await connect(host, 'openai');
  assert.equal((await host.directory.resolve('openai')).auth.apiKey, key);
  const restored = await openModels(dir);
  assert.equal((await restored.directory.resolve('openai')).auth.apiKey, key);
  assert.ok(!JSON.stringify(restored.snapshot()).includes(key));
  assert.equal(process.env.OPENAI_API_KEY, 'ambient-should-never-be-used');
  assert.equal((await stat(join(dir, 'pi/connections/openai.json'))).mode & 0o777, 0o600);
});

test('provider admission is branch specific and never lists text-only models', async t => {
  const host = await openModels(await profile(t));
  assert.deepEqual(find(host, 'openai').methods, ['oauth', 'api_key']);
  assert.deepEqual(find(host, 'github-copilot').methods, ['api_key']);
  assert.deepEqual(find(host, 'google-vertex').methods, ['api_key']);
  for (const id of ['azure', 'typesafe', 'google-ai-ultra', 'amazon-bedrock']) assert.equal(find(host, id), undefined);
  await connect(host, 'deepseek');
  assert.ok(find(host, 'deepseek').models.some(m => m.id === 'deepseek-flash'));
  assert.ok(!find(host, 'deepseek').models.some(m => m.id === 'deepseek-v4-pro'));
  await assert.rejects(host.select({ providerId: 'deepseek', modelId: 'deepseek-v4-pro' }), /unavailable/);
  for (const [id, method] of [['github-copilot', 'oauth'], ['google-vertex', 'service-account'], ['amazon-bedrock', 'aws-profile'], ['../openai', 'api_key']]) {
    await assert.rejects(host.directory.login(id, method, { prompt: assert.fail, notify: assert.fail }), /unsupported/);
  }
});

test('a stale image catalog cannot re-enable a known text-only model on restart', async t => {
  const dir = await profile(t);
  const host = await openModels(dir);
  await connect(host, 'deepseek');
  const path = join(dir, 'pi/connections/deepseek.json');
  const account = JSON.parse(await readFile(path, 'utf8'));
  const { id, name, api, baseUrl, reasoning, maxTokens, contextWindow } =
    host.directory.model({ providerId: 'deepseek', modelId: 'deepseek-flash' });
  const item = { id, name, api, baseUrl, reasoning, maxTokens, contextWindow };
  const stale = { providerId: 'deepseek', modelId: 'deepseek-v4-pro' };
  account.catalog = [item, { ...item, id: stale.modelId }, { ...item, id: 'unknown-same-endpoint' }];
  await writeFile(path, JSON.stringify(account));
  await writeFile(join(dir, 'pi/selection.json'), JSON.stringify(stale));
  const restored = await openModels(dir);
  assert.deepEqual(find(restored, 'deepseek').models.map(m => m.id), [id]);
  assert.equal(restored.snapshot().status, 'unavailable');
  assert.deepEqual(restored.snapshot().selection, stale);
  await assert.rejects(restored.select(stale), /unavailable/);
});

test('unsafe stored values are never interpolated or executed at login or restart', async t => {
  const dir = await profile(t);
  const host = await openModels(dir);
  const marker = join(dir, 'executed');
  for (const value of ['${OPENAI_API_KEY}', '$OPENAI_API_KEY', '!touch ' + marker, ' key ', '', '\r\n', '$(touch ' + marker + ')']) {
    await assert.rejects(connect(host, 'openai', value), /unsafe/);
  }
  for (const value of ['<ADC>', 'gcp-vertex-credentials']) await assert.rejects(connect(host, 'google-vertex', value), /unsafe/);
  await connect(host, 'openai');
  const file = join(dir, 'pi/connections/openai.json');
  const raw = JSON.parse(await readFile(file, 'utf8'));
  raw.credential.key = '!touch ' + marker;
  await writeFile(file, JSON.stringify(raw));
  await assert.rejects(openModels(dir), e => e.message === 'corrupt');
  assert.ok(!(await readdir(dir)).includes('executed'));
  assert.equal(JSON.parse(await readFile(file, 'utf8')).credential.key, raw.credential.key);
});

test('selection uses both ids, keeps supported strength and maps medium through Pi', async t => {
  const dir = await profile(t);
  const host = await openModels(dir);
  for (const id of ['openai', 'deepseek', 'anthropic', 'github-copilot']) await connect(host, id);
  await host.select(label);
  assert.deepEqual(host.snapshot().selection, { ...label, thinkingLevel: 'medium' });
  await host.select({ ...label, thinkingLevel: 'off' });
  await host.select(label);
  assert.equal(host.snapshot().selection.thinkingLevel, 'off');
  await host.select({ providerId: 'openai', modelId: 'gpt-4.1' });
  assert.deepEqual(host.snapshot().selection, { providerId: 'openai', modelId: 'gpt-4.1' });
  await host.select({ providerId: 'deepseek', modelId: 'deepseek-flash' });
  assert.equal(host.snapshot().selection.thinkingLevel, 'high');
  const first = { providerId: 'anthropic', modelId: 'claude-sonnet-5' };
  await host.select({ ...first, thinkingLevel: 'high' });
  const restored = await openModels(dir);
  assert.deepEqual(restored.snapshot().selection, { ...first, thinkingLevel: 'high' });
  await restored.select({ providerId: 'github-copilot', modelId: first.modelId });
  assert.equal(restored.snapshot().selection.providerId, 'github-copilot');
  assert.equal(restored.snapshot().selection.thinkingLevel, 'medium');
});

test('invalidated strength is repaired visibly, missing models are never silently replaced', async t => {
  const dir = await profile(t);
  const host = await openModels(dir);
  await connect(host, 'openai');
  const path = join(dir, 'pi/selection.json');
  await writeFile(path, JSON.stringify({ ...label, thinkingLevel: 'minimal' }));
  const restored = await openModels(dir);
  assert.equal(restored.snapshot().selection.thinkingLevel, 'medium');
  assert.equal(restored.snapshot().notice, 'adjusted');
  assert.equal(JSON.parse(await readFile(path, 'utf8')).thinkingLevel, 'medium');
  await writeFile(path, JSON.stringify({ ...label, modelId: 'retired' }));
  const retired = await openModels(dir);
  assert.equal(retired.snapshot().status, 'unavailable');
  assert.equal(retired.snapshot().selection.modelId, 'retired');
});

test('bad selection stays intact, failed save preserves last visible choice', async t => {
  const dir = await profile(t);
  const host = await openModels(dir);
  await connect(host, 'openai');
  await host.select(label);
  const path = join(dir, 'pi/selection.json');
  await writeFile(path, '{"bad":"fake-secret"');
  await assert.rejects(openModels(dir), e => e.message === 'corrupt');
  assert.equal(await readFile(path, 'utf8'), '{"bad":"fake-secret"');
  await rm(path);
  await mkdir(path);
  await assert.rejects(host.select({ ...label, thinkingLevel: 'high' }), /storage/);
  assert.deepEqual(host.snapshot().selection, { ...label, thinkingLevel: 'medium' });
});

test('a successful scoped catalog remains readable after offline restart without remote calls', async t => {
  const dir = await profile(t);
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push(String(url));
    assert.equal(new Headers(init.headers).has('Authorization'), false);
    return Response.json([], { status: 200 });
  });
  const host = await openModels(dir);
  assert.equal(calls.length, 0);
  await connect(host, 'openai');
  await host.directory.refresh('openai', new AbortController().signal);
  assert.equal(calls.length, 1);
  assert.ok(calls[0].startsWith('https://pi.dev/api/models/providers/openai?'));
  await host.select({ ...label, thinkingLevel: 'high' });
  const restored = await openModels(dir);
  assert.equal(restored.snapshot().status, 'ready');
  assert.equal(restored.snapshot().selection.thinkingLevel, 'high');
  assert.equal(calls.length, 1);
  const entry = JSON.parse(await readFile(join(dir, 'pi/connections/openai.json'), 'utf8'));
  assert.ok(entry.catalog.some(m => m.id === label.modelId));
  assert.equal(entry.catalog.some(m => m.headers), false);
});

test('external model overrides and a symlink to a legacy profile never become V2 inputs', async t => {
  const dir = await profile(t);
  const legacy = await profile(t);
  await writeFile(join(legacy, 'auth.json'), '{"openai":{"type":"api_key","key":"unused-legacy"}}');
  const { symlink } = await import('node:fs/promises');
  await symlink(legacy, join(dir, 'pi'));
  await assert.rejects(openModels(dir), /storage/);
  assert.deepEqual(await readdir(legacy), ['auth.json']);
});

test('corruption after opening cannot be overwritten by a later model or credential write', async t => {
  const dir = await profile(t);
  const host = await openModels(dir);
  await connect(host, 'openai');
  await host.select(label);
  const path = join(dir, 'pi/selection.json');
  const connection = join(dir, 'pi/connections/openai.json');
  for (const file of [path, connection]) await writeFile(file, '{invalid');
  await assert.rejects(host.select({ ...label, thinkingLevel: 'high' }), /corrupt/);
  await assert.rejects(connect(host, 'openai'), /corrupt/);
  for (const file of [path, connection]) assert.equal(await readFile(file, 'utf8'), '{invalid');
});

test('a static Codex list cannot grant ChatGPT account visibility', async t => {
  const host = await openModels(await profile(t));
  assert.equal(find(host, 'openai-codex'), undefined);
  await assert.rejects(host.directory.login('openai-codex', 'oauth', { prompt: assert.fail, notify: assert.fail }), /unsupported/);
  assert.deepEqual(find(host, 'openai').methods, ['oauth', 'api_key']);
});

test('OpenRouter cannot substitute the public catalog for an unauthorized or empty user catalog', async t => {
  const dir = await profile(t);
  const host = await openModels(dir);
  const signal = new AbortController().signal;
  let status = 401;
  let data = [];
  let personal = 0;
  t.mock.method(globalThis, 'fetch', observeRenewals(async (url, init) => {
    if (String(url).startsWith('https://pi.dev/')) return Response.json([]);
    assert.equal(String(url), 'https://openrouter.ai/api/v1/models/user');
    assert.ok(new Headers(init.headers).get('authorization') === 'Bearer ' + key);
    personal++;
    return Response.json({ data }, { status });
  }));
  await connect(host, 'openrouter');
  await assert.rejects(host.directory.refresh('openrouter', signal), /401/);
  assert.equal(find(host, 'openrouter').models.length, 0);
  status = 200;
  await host.directory.refresh('openrouter', signal);
  assert.equal(find(host, 'openrouter').issue, 'empty');
  data = [{ id: 'openai/gpt-5.4', top_provider: { context_length: 9000, max_completion_tokens: 3010 },
    pricing: { prompt: '0.000007', completion: '0.000012' } }, { id: 'unknown' }];
  await host.directory.refresh('openrouter', signal);
  assert.deepEqual(find(host, 'openrouter').models.map(m => m.id), ['openai/gpt-5.4']);
  assert.equal(personal, 3);
  const model = (await openModels(dir)).directory.model({ providerId: 'openrouter', modelId: 'openai/gpt-5.4' });
  assert.equal(model.contextWindow, 9000);
  assert.equal(model.maxTokens, 3010);
  assert.equal(model.cost.input, 7);
  await connect(host, 'openrouter');
  assert.equal(find(await openModels(dir), 'openrouter').models.length, 0);
});
