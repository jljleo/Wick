import { test } from 'node:test';
import assert from 'node:assert/strict';

test('real Home probe forwards a known synthetic turn to a private loopback server once, with new headers', async t => {
  const { installLocalHome } = await import('../scripts/local-home.mjs');
  const sent = [];
  const service = {
    app: { isPackaged: true, getPath: () => '/tmp/wick-v2-smoke-test' }, shell: {}, ipcMain: { on() {} },
    net: { fetch: async (url, init) => {
      sent.push({ url, init });
      return new Response('data: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } });
    } },
  };
  const url = 'https://api.deepseek.com/chat/completions';
  const messages = [{ role: 'system', content: 'test' }, { role: 'user', content: '我叫小王' }];
  const args = { alias: 'local', port: 4444, key: 'isolated', profile: service.app.getPath(), messages };
  assert.throws(() => installLocalHome(service, { ...args, profile: 'other' }), /profile/);
  installLocalHome(service, args);
  t.after(() => { delete globalThis.fixture; });
  const init = { method: 'POST', credentials: 'omit', cache: 'no-store', redirect: 'error',
    headers: { authorization: 'Bearer fixture-local-only', 'extra': 'sensitive' } };
  const body = { model: 'deepseek-flash', messages, stream: true, max_tokens: 4096 };
  const send = (extra, dest = url) => service.net.fetch(dest, { ...init, body: JSON.stringify({ ...body, ...extra }) });
  await assert.rejects(send({}, 'https://example.invalid'), /blocked/);
  for (const diff of [{ stream: false }, { tools: [{}] }, { model: 'other' },
    { messages: messages.slice(1) }, { messages: [...messages, { role: 'assistant', content: 'leak' }] },
    { messages: [messages[0], { role: 'user', content: 'different' }] }]) await assert.rejects(send(diff), /blocked/);
  assert.equal(sent.length, 0);
  await send({});
  await assert.rejects(send({}), /blocked/);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].url, 'http://127.0.0.1:4444/v1/chat/completions');
  assert.deepEqual(sent[0].init.headers, { 'content-type': 'application/json', authorization: 'Bearer isolated' });
  const delivered = JSON.parse(sent[0].init.body);
  assert.deepEqual(delivered.messages, messages);
  assert.equal(delivered.model, 'local');
});
