import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { test } from 'node:test';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { installTransport, resolveModel, withServer } from '../scripts/local-model.mjs';

async function folder(t) {
  const path = await mkdtemp(join(tmpdir(), 'wick-server-test-'));
  t.after(() => rm(path, { recursive: true, force: true }));
  return path;
}

test('local model requires one GGUF or an explicit selection and never downloads', async t => {
  const dir = await folder(t);
  await assert.rejects(resolveModel(dir), /WICK_TEST_GGUF/);
  const model = join(dir, 'model.gguf');
  await writeFile(model, 'GGUF');
  assert.equal(await resolveModel(dir), model);
  await writeFile(join(dir, 'other.gguf'), 'GGUF');
  await assert.rejects(resolveModel(dir), /WICK_TEST_GGUF/);
  assert.equal(await resolveModel(dir, model), model);
  await assert.rejects(resolveModel(dir, 'https://example.invalid/model.gguf'), /GGUF/);
});

async function shellServer(t, script, onExit) {
  const home = await folder(t);
  const spawn = childProcess.spawn;
  const launch = t.mock.method(childProcess, 'spawn', (server, args, options) => {
    const child = spawn(server, ['-c', script, server, ...args], options);
    if (onExit) child.once('exit', onExit);
    return child;
  });
  syncBuiltinESMExports();
  t.after(() => { launch.mock.restore(); syncBuiltinESMExports(); });
  return { server: '/bin/sh', home, model: 'fixture', timeout: 700 };
}

test('a dead local server cannot start an application journey', async t => {
  const options = await shellServer(t, 'exit 7');
  await assert.rejects(withServer(options, () => assert.fail()), /exit 7/);
});

test('a local server exit takes precedence when the next poll is late', async t => {
  const options = await shellServer(t, 'exit 7', () => {
    const late = performance.now() + options.timeout;
    t.mock.method(performance, 'now', () => late);
  });
  await assert.rejects(withServer(options, () => assert.fail()), /exit 7/);
});

test('an unready local server is reaped on timeout without starting a journey', async t => {
  const options = await shellServer(t, 'echo $$ > "$HOME/pid"\nexec /bin/sleep 20');
  const pid = join(options.home, 'pid');
  await assert.rejects(withServer(options, () => assert.fail()), /timeout/);
  const child = Number(await readFile(pid, 'utf8'));
  assert.throws(() => process.kill(child, 0), { code: 'ESRCH' });
});

test('only a single fixed test message can reach loopback, with fresh headers', async t => {
  const dir = await folder(t);
  const calls = [];
  const net = { fetch: async (url, init) => {
    calls.push({ url, init });
    return new Response('data: {"choices":[{"delta":{"content":"Hello"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
      { headers: { 'content-type': 'text/event-stream' } });
  } };
  const app = { isPackaged: true, getPath: () => dir };
  const opts = { profile: dir, port: 3245, key: 'local-only', alias: 'local-model' };
  const url = 'https://api.deepseek.com/chat/completions';
  const body = { model: 'deepseek-flash', messages: [{ role: 'user', content: 'Reply only with OK.' }], stream: true };
  const init = { method: 'POST', credentials: 'omit', cache: 'no-store', redirect: 'error',
    headers: { authorization: 'Bearer fixture', 'x-private': 'private' }, body: JSON.stringify(body) };
  const electron = { app, net, shell: {} };
  assert.throws(() => installTransport(electron, { ...opts, profile: 'other' }), /profile/);
  installTransport(electron, opts);
  t.after(() => { delete globalThis.fixture; });
  await assert.rejects(net.fetch('https://example.invalid', init), /blocked/);
  for (const extra of [{ tools: [{}] }, { messages: [{ role: 'user', content: 'draft' }] }, { stream: false }]) {
    await assert.rejects(net.fetch(url, { ...init, body: JSON.stringify({ ...body, ...extra }) }), /blocked/);
  }
  assert.equal(calls.length, 0);
  const response = await net.fetch(url, init);
  assert.match(await response.text(), /Hello/);
  await globalThis.fixture.inspect;
  assert.equal(globalThis.fixture.wire.text, true);
  assert.equal(globalThis.fixture.wire.repliedOK, false);
  await assert.rejects(net.fetch(url, init), /blocked/);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'http://127.0.0.1:3245/v1/chat/completions');
  assert.deepEqual(calls[0].init.headers, { 'content-type': 'application/json', authorization: 'Bearer local-only' });
  assert.equal(JSON.parse(calls[0].init.body).model, 'local-model');
});

test('stream diagnostics handle fragmented data and separate a valid reply from an incomplete stream', async t => {
  const profile = await folder(t);
  const app = { isPackaged: true, getPath: () => profile };
  t.after(() => { delete globalThis.fixture; });
  for (const malformed of [false, true]) {
    const chunk = content => 'data: ' + JSON.stringify({ choices: [{ delta: { content } }] }) + '\n\n';
    const text = chunk(' O') + chunk('k.') + (malformed ? 'data: {\n' : 'data: [DONE]\n\n');
    const net = { fetch: async () => new Response(new ReadableStream({
      start(controller) {
        for (const part of [text.slice(0, 12), text.slice(12)]) controller.enqueue(new TextEncoder().encode(part));
        controller.close();
      },
    })) };
    installTransport({ app, net, shell: {} }, { profile, port: 2345, alias: 'local', key: 'fixture' });
    const res = await net.fetch('https://api.deepseek.com/chat/completions', {
      method: 'POST', credentials: 'omit', cache: 'no-store', redirect: 'error',
      body: JSON.stringify({ model: 'deepseek-flash', messages: [{ role: 'user', content: 'Reply only with OK.' }], stream: true }),
    });
    assert.equal(await res.text(), text);
    await globalThis.fixture.inspect;
    const { wire } = globalThis.fixture;
    if (malformed) assert.equal(wire.invalidStream, true);
    else assert.equal(wire.repliedOK, true);
    assert.equal(wire.stop, undefined);
  }
});
