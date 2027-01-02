import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { toHome } from '../core/home-protocol.ts';
import { fixtureModel, input, newProfile, reply, usage } from './home-fixtures.mjs';
import { homeFixture } from './home-host-fixture.mjs';

export const utilityProcess = {};
let homeProcess;
test.before(async () => {
  const hook = registerHooks({ resolve(name, context, next) {
    if (name === 'electron' && context.parentURL.endsWith('/home-process.ts')) {
      return { url: import.meta.url, shortCircuit: true };
    }
    return next(name, context);
  } });
  try { ({ homeProcess } = await import('../main/home-process.ts')); }
  finally { hook.deregister(); }
});

const result = { content: [{ type: 'text', text: '屏幕截图 S1' }], isError: false };
const call = { type: 'toolCall', id: 'read', name: 'view_screen', arguments: { ids: ['S1'] } };

async function start(t, tool) {
  const root = await newProfile(t);
  const source = new URL('../pi/home.ts', import.meta.url).href;
  const commands = [];
  let child;
  utilityProcess.fork = (_, __, { cwd, env }) => {
    child = spawn(process.execPath, ['--input-type=module', '-e', `
      process.parentPort = {
        postMessage: data => process.send(data),
        on: (_, fn) => process.on('message', data => fn({ data })),
      };
      await import(${JSON.stringify(source)});
    `], { cwd, env, stdio: ['ignore', 'ignore', 'inherit', 'ipc'] });
    child.postMessage = command => { commands.push(command); child.send(command); };
    return child;
  };
  const completed = Promise.withResolvers();
  const requests = [];
  const port = homeProcess(root, {
    async call(request) {
      requests.push(request);
      return requests.length === 1 ? { ok: true, stopReason: 'toolUse', content: [call], usage } : reply('完成');
    },
    tool, event: completed.resolve, lost: () => completed.resolve({ type: 'lost' }),
  });
  t.after(() => port.close());
  await port.prepare({ home: randomUUID(), required: false, pending: null, lastEntry: null });
  port.send({ type: 'start', runId: randomUUID(), spec: { ...fixtureModel, vision: true }, input: input('查看') });
  return { child, port, commands, requests, completed: completed.promise };
}

for (const error of [undefined, 'stale', 'cancelled']) {
  test('Home process round-trips ' + (error ?? 'success') + ' through the Pi tool callback', { timeout: 15000 }, async t => {
    const { completed, requests, commands } = await start(t, async () => {
      if (error) throw new Error(error);
      return result;
    });
    assert.equal((await completed).type, 'answer');
    const message = requests[1].messages.at(-1);
    assert.equal(message.role, 'toolResult');
    assert.equal(message.isError, !!error);
    assert.equal(message.content[0].text, error ?? result.content[0].text);
    const command = commands.find(c => c.type === 'tool_result');
    assert.deepEqual(command.reply, error ? { ok: false, error } : { ok: true, result });
    assert.equal(toHome.safeParse({ ...command, reply: { ...command.reply, extra: true } }).success, false);
    assert.equal(toHome.safeParse({ ...command, reply: { ok: false, error: 'secret' } }).success, false);
  });
}

for (const action of ['cancel', 'close', 'exit']) {
  test('Home deduplicates tool calls and aborts pending work on ' + action, { timeout: 15000 }, async t => {
    const started = Promise.withResolvers();
    const gate = Promise.withResolvers();
    const tool = t.mock.fn((event, signal) => { started.resolve({ event, signal }); return gate.promise; });
    const { port, child, commands } = await start(t, tool);
    const { event, signal } = await started.promise;
    child.emit('message', event);
    if (action === 'exit') {
      child.kill();
      await new Promise(resolve => child.once('exit', resolve));
    } else if (action === 'cancel') {
      // Preparing the same Home closes the active Pi session without exiting the child.
      const { runId, input } = commands.find(c => c.type === 'start');
      await port.prepare({ ...commands[0].state, pending: { runId, status: 'stopped', inputs: [input] } });
    } else await port.close();
    gate.resolve(result);
    await setImmediate();
    assert.equal(tool.mock.callCount(), 1);
    assert.equal(signal.aborted, true);
    assert.equal(commands.some(c => c.type === 'tool_result'), false);
  });
}

test('Home shutdown waits for the outstanding tool task before closing storage', async t => {
  const f = await homeFixture(t);
  const pending = Promise.withResolvers();
  const bind = f.models.bind;
  t.mock.method(f.models, 'bind', (...args) => ({ ...bind(...args), tool: () => pending.promise }));
  f.service.hold = 'inference';
  f.send('测试关闭');
  await f.app.ready();
  const task = f.events.tool({ runId: f.app.running }, new AbortController().signal);
  const close = t.mock.method(f.store, 'close');
  const closed = Promise.withResolvers();
  const closeDriver = f.driver.close;
  t.mock.method(f.driver, 'close', async () => { await closeDriver(); closed.resolve(); });
  const shutdown = f.app.shutdown();
  f.service.release?.();
  await closed.promise;
  await setImmediate();
  const early = close.mock.callCount();
  pending.resolve(result);
  await Promise.all([task, shutdown]);
  assert.equal(early, 0);
  assert.equal(close.mock.callCount(), 1);
});
