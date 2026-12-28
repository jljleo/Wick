import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';

test('reading local model status skips Pi SDK imports and matches openModels', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'wick-v2-status-fast-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const piAi = import.meta.resolve('@earendil-works/pi-ai');
  const piAgent = import.meta.resolve('@earendil-works/pi-coding-agent');
  const loaded = [];
  const hook = registerHooks({ load(url, context, next) {
    if (url === piAi || url === piAgent) loaded.push(url);
    return next(url, context);
  } });
  t.after(() => hook.deregister());

  const { readModelStatus } = await import('../pi/model-status.ts');
  assert.equal(await readModelStatus(dir), 'setup');

  await mkdir(join(dir, 'pi', 'connections'), { recursive: true });
  await writeFile(join(dir, 'pi', 'selection.json'), JSON.stringify({ providerId: 'openai', modelId: 'gpt-4.1' }));
  assert.equal(await readModelStatus(dir), 'reconnect');

  const conn = join(dir, 'pi', 'connections', 'openai.json');
  const account = { version: randomUUID(), credential: { type: 'api_key', key: 'test-key-123' } };
  await writeFile(conn, JSON.stringify(account));
  assert.equal(await readModelStatus(dir), 'ready');

  await writeFile(conn, JSON.stringify({ ...account, disabledModelIds: ['gpt-4.1'] }));
  assert.equal(await readModelStatus(dir), 'unavailable');

  await writeFile(conn, JSON.stringify({ ...account, reconnect: true }));
  assert.equal(await readModelStatus(dir), 'reconnect');

  await writeFile(conn, JSON.stringify({ version: randomUUID(), credential: { type: 'oauth', access: 'a', refresh: 'r', expires: 9999999999 } }));
  assert.equal(await readModelStatus(dir), 'unavailable');

  await writeFile(join(dir, 'pi', 'connections', 'deepseek.json'), JSON.stringify({
    version: randomUUID(),
    credential: { type: 'api_key', key: 'test-key-123' },
    catalog: [{ id: 'deepseek-v4-pro', name: 'DeepSeek V4 Pro', api: 'openai-completions', baseUrl: 'https://api.deepseek.com', reasoning: true, maxTokens: 8192, contextWindow: 128000 }],
  }));
  await writeFile(join(dir, 'pi', 'selection.json'), JSON.stringify({ providerId: 'deepseek', modelId: 'deepseek-v4-pro' }));
  assert.equal(await readModelStatus(dir), 'unavailable');

  await writeFile(join(dir, 'pi', 'connections', 'deepseek.json'), '{bad');
  assert.equal(await readModelStatus(dir), 'unavailable');

  await rm(join(dir, 'pi', 'connections', 'deepseek.json'));
  await writeFile(join(dir, 'pi', 'selection.json'), JSON.stringify({ providerId: 'openai', modelId: 'gpt-4.1' }));
  await writeFile(conn, JSON.stringify({
    version: randomUUID(),
    credential: { type: 'oauth', access: 'a', refresh: 'r', expires: 9999999999 },
    catalog: [{ id: 'gpt-4.1', name: 'GPT-4.1', api: 'openai-responses', baseUrl: 'https://api.openai.com/v1', reasoning: false, maxTokens: 32768, contextWindow: 1047576 }],
  }));
  const prevHost = process.env.PI_OAUTH_CALLBACK_HOST;
  process.env.PI_OAUTH_CALLBACK_HOST = 'evil.example';
  try { assert.equal(await readModelStatus(dir), 'unavailable'); }
  finally {
    if (prevHost === undefined) delete process.env.PI_OAUTH_CALLBACK_HOST;
    else process.env.PI_OAUTH_CALLBACK_HOST = prevHost;
  }
  assert.deepEqual(loaded, []);
});

test('opening the model host does not initialize the Home agent entry', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'wick-v2-model-loading-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const entry = import.meta.resolve('@earendil-works/pi-coding-agent');
  let loaded = false;
  const hook = registerHooks({ load(url, context, next) {
    if (url === entry) loaded = true;
    return next(url, context);
  } });
  t.after(() => hook.deregister());
  const { createModelHost } = await import('../main/model-host.ts');
  const host = await createModelHost(dir, { changed() {}, async openExternal() {} });
  t.after(() => host.shutdown());
  assert.ok(host.snapshot().providers.length);
  assert.equal(loaded, false);
});
