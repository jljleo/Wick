import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { registerHooks } from 'node:module';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import { setImmediate } from 'node:timers/promises';

export const app = { isPackaged: true };
const children = [];
export function spawn(file, args, options) {
  const child = Object.assign(new EventEmitter(), {
    file, args, options, pid: children.length + 1, stdin: new PassThrough(), stdout: new PassThrough(),
    kill() { this.killed = true; },
  });
  children.push(child);
  return child;
}

process.resourcesPath = '/fixture/Resources';
registerHooks({ resolve(specifier, context, next) {
  if (context.parentURL?.endsWith('/voice-engine.ts') && ['electron', 'node:child_process'].includes(specifier)) {
    return { url: import.meta.url, shortCircuit: true };
  }
  return next(specifier, context);
} });
let createVoiceEngine;
test.before(async () => { ({ createVoiceEngine } = await import('../main/voice-engine.ts')); });

function setup(t) {
  children.length = 0;
  const engine = createVoiceEngine(100);
  t.after(engine.close);
  return engine;
}

function frame(id, samples = [0, 0.5, -0.25]) {
  const header = Buffer.alloc(40);
  header.write(id);
  header.writeUInt32LE(samples.length, 36);
  return Buffer.concat([header, Buffer.from(new Float32Array(samples).buffer)]);
}

test('native voice receives plain text only on stdin and returns split mono PCM without model files', async t => {
  const engine = setup(t);
  assert.equal(engine.pid(), undefined);
  const input = '-o /tmp/x $(echo x)\n[[slnc 10000]]\u0000你好';
  const reply = engine.synthesize(input, new AbortController().signal);
  const child = children[0];
  assert.ok(child);
  assert.equal(child.file, join(process.resourcesPath, 'native/wick-voice'));
  assert.deepEqual(child.args, []);
  assert.ok(!child.options.shell);
  assert.ok(!Object.values(child.options.env).includes(input));
  const wire = child.stdin.read().toString();
  assert.equal(wire.split('\n').length, 2);
  const request = JSON.parse(wire);
  assert.match(request.text, /你好/);
  assert.doesNotMatch(request.text, /[\[\]\p{Cc}]/u);
  const data = frame(request.id);
  child.stdout.write(data.subarray(0, 7));
  await setImmediate();
  child.stdout.write(data.subarray(7, 42));
  await setImmediate();
  child.stdout.write(data.subarray(42));
  assert.deepEqual(await reply, { rate: 44100, samples: new Float32Array([0, 0.5, -0.25]) });
  assert.equal(engine.pid(), child.pid);
});

test('failed startup and a truncated reply reject promptly and allow retry', async t => {
  const engine = setup(t);
  const signal = new AbortController().signal;
  const missing = engine.synthesize('尝试', signal);
  children[0].emit('error', new Error('ENOENT'));
  await assert.rejects(missing, /unavailable/);
  const retry = engine.synthesize('重试', signal);
  const child = children[1];
  child.stdout.write(frame(JSON.parse(child.stdin.read()).id).subarray(0, 42));
  await setImmediate();
  child.emit('exit', 1);
  await assert.rejects(retry, /unavailable/);
  assert.equal(engine.pid(), undefined);
});

for (const [name, corrupt] of [
  ['silence', id => frame(id, [0, 0.00001])],
  ['NaN', id => frame(id, [0.5, NaN])],
  ['wrong owner', () => frame(crypto.randomUUID())],
  ['oversized audio', id => { const data = frame(id); data.writeUInt32LE(44100 * 120 + 1, 36); return data; }],
]) {
  test('native voice rejects ' + name + ' and releases the process', async t => {
    const engine = setup(t);
    const result = engine.synthesize('测试', new AbortController().signal);
    const child = children[0];
    child.stdout.write(corrupt(JSON.parse(child.stdin.read()).id));
    await assert.rejects(result, /unavailable/);
    assert.equal(child.killed, true);
    assert.equal(engine.pid(), undefined);
  });
}

test('abort kills only the pending process, stale data and exit cannot affect a new request', async t => {
  const engine = setup(t);
  const stop = new AbortController();
  const old = engine.synthesize('旧回答', stop.signal);
  const child = children[0];
  await assert.rejects(engine.synthesize('并发', stop.signal), /busy/);
  stop.abort();
  await assert.rejects(old, /unavailable/);
  assert.equal(child.killed, true);
  await assert.rejects(engine.synthesize('已取消', stop.signal), { name: 'AbortError' });
  assert.equal(children.length, 1);
  const next = engine.synthesize('新回答', new AbortController().signal);
  child.stdout.write(frame(JSON.parse(child.stdin.read()).id));
  child.emit('exit');
  const replacement = children[1];
  replacement.stdout.write(frame(JSON.parse(replacement.stdin.read()).id, [0.75]));
  assert.deepEqual((await next).samples, new Float32Array([0.75]));
  engine.close();
  assert.equal(replacement.killed, true);
});

test('native voice reuses the active helper and releases idle and hung helpers', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const engine = setup(t);
  for (const text of ['第一句', '第二句']) {
    const reply = engine.synthesize(text, new AbortController().signal);
    const child = children[0];
    child.stdout.write(frame(JSON.parse(child.stdin.read()).id));
    await reply;
    t.mock.timers.tick(90);
    assert.equal(engine.pid(), child.pid);
  }
  t.mock.timers.tick(10);
  assert.equal(children[0].killed, true);
  const hung = engine.synthesize('超时', new AbortController().signal);
  t.mock.timers.tick(30_000);
  await assert.rejects(hung, /unavailable/);
  assert.equal(children[1].killed, true);
});
