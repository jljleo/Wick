import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { join } from 'node:path';
import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { homeFixture } from './home-host-fixture.mjs';
import { until } from './home-fixtures.mjs';
import { privacyHandlers } from '../main/privacy.ts';
import { homeIpc } from '../main/home-ipc.ts';

const one = Buffer.from('synthetic-private-first-window').toString('base64');
const two = Buffer.from('synthetic-private-second-window').toString('base64');
const pictures = body => JSON.stringify(body).match(/data:image\/jpeg;base64,[a-zA-Z0-9+/=]+/g)?.map(s => s.split(',')[1]) ?? [];

function send(f, text, source = 'text') {
  const id = f.app.submit({ operationId: randomUUID(), text }, source, source === 'resend' ? undefined : f.app.beginCapture());
  return 'S' + f.rows().find(row => row.id === id).seq;
}

async function fixture(t) {
  const frames = [one, two];
  const windows = { allowed: () => true, capture: async () => frames.shift() };
  const f = await homeFixture(t, undefined, windows);
  async function ask(text, source = 'text') {
    const id = send(f, text, source);
    await until(() => !f.app.state().running);
    assert.deepEqual(f.failures, []);
    return id;
  }
  return { f, windows, ask };
}

test('ordinary voice requests send no pixels, then the model reads two selected windows, with no disk replay', async t => {
  const { f, ask } = await fixture(t);
  const first = await ask('今天星期几', 'voice');
  const second = await ask('再问一次', 'voice');
  assert.equal(f.payloads.length, 2);
  assert.deepEqual(f.payloads.map(pictures), [[], []]);
  assert.match(JSON.stringify(f.payloads[1].tools), /view_screen/);
  assert.match(JSON.stringify(f.payloads[1]), new RegExp(first + '.*' + second));
  f.service.readWindows = { ids: [second, first] };
  await ask('比较刚才两张');
  assert.deepEqual(f.payloads.map(pictures), [[], [], [], [two, one]]);
  assert.deepEqual(f.published.map(p => p.text), ['OK', 'OK', 'OK']);
  const db = new DatabaseSync(join(f.root, 'home.sqlite'), { readOnly: true });
  assert.equal(db.prepare('SELECT count(*) AS n FROM usage_records').get().n, 4);
  db.close();
  await f.quit();
  for (const file of readdirSync(f.root, { recursive: true, withFileTypes: true })) {
    if (!file.isFile()) continue;
    const data = readFileSync(join(file.parentPath, file.name));
    for (const secret of [one, two, 'view_screen']) assert.equal(data.includes(secret), false, file.name);
  }
  await f.start();
  await ask('再看看上一张');
  assert.deepEqual(pictures(f.payloads.at(-1)), []);
  assert.deepEqual(f.payloads.at(-1).tools, f.payloads[0].tools);
  assert.doesNotMatch(JSON.stringify(f.payloads.at(-1).input), /屏幕截图 S[13]\]/);
});

test('only explicitly viewed images follow the active context, never unviewed images or stale permissions', async t => {
  const { f, windows, ask } = await fixture(t);
  const a = await ask('第一张', 'voice');
  await ask('第二张', 'voice');
  f.service.readWindows = { ids: [a] };
  await ask('看第一张', 'resend');
  await ask('上面写了什么', 'resend');
  assert.deepEqual(f.payloads.map(pictures), [[], [], [], [one], [one]]);
  windows.allowed = () => false;
  assert.throws(() => send(f, '继续'), /permission/);
  assert.equal(f.payloads.length, 5);
  assert.equal(f.rows().some(m => m.text === '继续'), false);
  await ask('继续', 'resend');
  assert.deepEqual(pictures(f.payloads.at(-1)), []);
  windows.allowed = () => true;
  await ask('再问');
  assert.deepEqual(pictures(f.payloads.at(-1)), []);
});

test('a failed capture preflight after IPC authorization rejects the whole send and permits retry', async t => {
  const { f, windows } = await fixture(t);
  const host = { mainFrame: {} };
  const event = { sender: host, senderFrame: host.mainFrame };
  const statuses = ['granted', 'denied', 'granted', 'unknown'];
  const privacy = privacyHandlers(host, { getMediaAccessStatus: () => 'granted' }, async () => {}, {
    cacheMs: 300, now: () => 0, preflightScreen: () => statuses.shift() ?? 'granted', onDenied: () => f.app.clearScenes(),
  });
  windows.allowed = fresh => privacy.granted('screen', { fresh });
  const capture = t.mock.method(windows, 'capture');
  const prepare = t.mock.fn();
  const run = homeIpc(host, () => f.app, windows.allowed, assert.fail, {}, prepare);
  const cmd = { type: 'send', operationId: randomUUID(), text: '新问题' };
  for (let i = 0; i < 2; i++) {
    const reply = await run(event, cmd);
    assert.deepEqual(reply, { kind: 'error', error: 'permission' });
    assert.deepEqual(f.rows(), []);
    assert.equal(f.app.state().running, null);
    assert.equal(f.service.count('inference'), 0);
    assert.equal(capture.mock.callCount(), 0);
    assert.equal(prepare.mock.callCount(), 0);
  }
  assert.deepEqual(statuses, []);
  assert.equal((await run(event, cmd)).kind, 'saved');
  await until(() => !f.app.state().running);
  assert.equal(f.service.count('inference'), 1);
  assert.equal(capture.mock.callCount(), 1);
  assert.deepEqual(f.rows().filter(m => m.role === 'user').map(m => m.text), ['新问题']);
});

test('a send awaiting model preparation loses its capture token on revocation, while a fresh retry stays idempotent', async t => {
  const { f, windows } = await fixture(t);
  const host = { mainFrame: {} };
  const event = { sender: host, senderFrame: host.mainFrame };
  const loading = Promise.withResolvers();
  let granted = true;
  windows.allowed = () => granted;
  const run = homeIpc(host, () => f.app, windows.allowed, assert.fail, {}, () => loading.promise);
  const cmd = { type: 'send', operationId: randomUUID(), text: '等待模型' };
  const pending = run(event, cmd);
  granted = false;
  await new Promise(resolve => setImmediate(resolve));
  granted = true;
  loading.resolve();
  assert.deepEqual(await pending, { kind: 'error', error: 'permission' });
  assert.deepEqual(f.rows(), []);
  assert.equal(f.service.count('inference'), 0);
  const token = f.app.beginCapture();
  const submission = { operationId: cmd.operationId, text: cmd.text };
  const id = f.app.submit(submission, 'text', token);
  assert.equal(f.app.submit(submission, 'text', token), id);
  assert.throws(() => f.app.submit({ ...submission, operationId: randomUUID() }, 'text', token), /permission/);
  await until(() => !f.app.state().running);
  assert.equal(f.service.count('inference'), 1);
  assert.deepEqual(f.rows().filter(m => m.role === 'user').map(m => m.text), [cmd.text]);
});

test('a checklist-only revocation with stale Electron state removes viewed originals from later model requests', async t => {
  const { f, windows, ask } = await fixture(t);
  const host = { mainFrame: {} };
  let screen = 'granted';
  const privacy = privacyHandlers(host, {
    isTrustedAccessibilityClient: () => true,
    getMediaAccessStatus: () => 'granted',
  }, async () => {}, {
    cacheMs: 300, preflightScreen: () => screen, onDenied: () => f.app.clearScenes(),
  });
  windows.allowed = (fresh = true) => privacy.granted('screen', { fresh });
  const first = await ask('第一张', 'voice');
  f.service.readWindows = { ids: [first] };
  await ask('查看第一张', 'resend');
  assert.deepEqual(pictures(f.payloads.at(-1)), [one]);
  screen = 'denied';
  privacy.list({ sender: host, senderFrame: host.mainFrame });
  screen = 'granted';
  f.service.readWindows = { ids: [first] };
  const current = await ask('回看第一张');
  assert.deepEqual(f.payloads.slice(-2).map(pictures), [[], []]);
  assert.match(JSON.stringify(f.payloads.at(-1)), /不可用/);
  f.service.readWindows = { ids: [current] };
  await ask('查看新图', 'resend');
  assert.deepEqual(pictures(f.payloads.at(-1)), [two]);
});

for (const { source, replay, lookup, sent } of [
  { source: 'initial replay', replay: true, sent: [] },
  { source: 'tool result', lookup: true, sent: [[]] },
  { source: 'replay after a missing screenshot lookup', replay: true, lookup: true, sent: [[one]] },
]) {
  test('revocation at Pi dispatch blocks the ' + source + ' and recovery permits only new captures', async t => {
    const { f, windows, ask } = await fixture(t);
    const first = await ask('第一张');
    if (replay) {
      f.service.readWindows = { ids: [first] };
      await ask('先看第一张', 'resend');
      assert.deepEqual(pictures(f.payloads.at(-1)), [one]);
    }
    if (lookup) f.service.readWindows = { ids: [replay ? 'S999' : first] };

    let screen = 'granted';
    const privacy = privacyHandlers({}, { getMediaAccessStatus: () => 'granted' }, async () => {}, {
      cacheMs: 300, now: () => 0, preflightScreen: () => screen,
      onDenied: () => f.app.clearScenes(),
    });
    windows.allowed = fresh => {
      const allowed = privacy.granted('screen', { fresh });
      if (!lookup) screen = 'denied';
      return allowed;
    };
    if (lookup) f.service.hold = 'inference';
    const before = f.payloads.length;
    send(f, '第一张里写了什么', 'resend');
    const runId = f.app.state().running;
    if (lookup) {
      await until(() => f.service.release);
      screen = 'denied';
      f.service.hold = undefined;
      f.service.release();
    }
    await until(() => !f.app.state().running);
    assert.deepEqual(f.payloads.slice(before).map(pictures), sent);
    assert.deepEqual(f.failures.shift(), { runId, status: 'failed' });

    screen = 'granted';
    windows.allowed = fresh => privacy.granted('screen', { fresh });
    const recovered = f.payloads.length;
    f.service.readWindows = { ids: [first] };
    const current = await ask('重新查看第一张');
    assert.deepEqual(f.payloads.slice(recovered).map(pictures), [[], []]);
    assert.match(JSON.stringify(f.payloads.at(-1).input), /不可用/);
    f.service.readWindows = { ids: [current] };
    await ask('查看新图', 'resend');
    assert.deepEqual(f.payloads.slice(recovered).map(pictures), [[], [], [], [two]]);
  });
}

test('unknown or malformed requests cannot widen scope or trigger another capture', async t => {
  const { f, windows, ask } = await fixture(t);
  const a = await ask('第一张', 'voice');
  windows.capture = () => assert.fail('must not take a replacement');
  for (const args of [{ ids: [randomUUID()] }, { ids: [a], extra: true }, { ids: [a, a] }]) {
    f.service.readWindows = args;
    await ask('看一眼', 'resend');
    assert.match(JSON.stringify(f.payloads.at(-1)), /不可用/);
    assert.deepEqual(pictures(f.payloads.at(-1)), []);
  }
});

test('switching destinations drops shots even after switching back', async t => {
  const { f, ask } = await fixture(t);
  const id = await ask('原窗口', 'voice');
  for (const modelId of ['gpt-4.1', 'gpt-5.4']) {
    await f.models.run(1, { type: 'select', selection: { providerId: 'openai', modelId } });
    await ask('之前的窗口');
    assert.equal(f.payloads.at(-1).model, modelId);
    assert.ok(!JSON.stringify(f.payloads.at(-1)).includes(id));
    assert.deepEqual(pictures(f.payloads.at(-1)), []);
  }
});

test('stopping while a request awaits a stable screenshot marker cannot send late pixels or a second request', async t => {
  const { f, windows } = await fixture(t);
  const pending = Promise.withResolvers();
  windows.capture = () => pending.promise;
  const id = send(f, '看图', 'voice');
  f.service.readWindows = { ids: [id] };
  await until(() => f.app.state().running);
  f.app.stop(f.app.state().running);
  pending.resolve(one);
  await f.app.ready();
  await f.quit();
  assert.deepEqual(f.payloads.map(pictures), []);
  assert.equal(f.published.length, 0);
});

test('a later voice correction cannot enter an earlier request while it is in flight', async t => {
  const { f } = await fixture(t);
  f.service.hold = 'inference';
  const a = send(f, '第一张', 'voice');
  await until(() => f.service.release);
  const b = send(f, '第二张', 'voice');
  f.service.hold = undefined;
  f.service.readWindows = { ids: [b] };
  f.service.release();
  await until(() => !f.app.state().running);
  assert.deepEqual(f.failures, []);
  assert.deepEqual(f.payloads.map(pictures), [[], [], []]);
  assert.ok(!JSON.stringify(f.payloads[0]).includes(b));
  assert.match(JSON.stringify(f.payloads[1]), /不可用/);
  assert.match(JSON.stringify(f.payloads[2]), new RegExp(a + '.*' + b));
});

test('a tool continuation and automatic context keep the actual user question last', async t => {
  const { f, ask } = await fixture(t);
  const a = await ask('我的窗口', 'voice');
  f.service.readWindows = { ids: [a] };
  await ask('看一下');
  await ask('上一张里选中的是哪项');
  assert.match(JSON.stringify(f.payloads.at(-1).input.at(-1)), /上一张里选中的是哪项/);
  assert.equal(f.payloads.at(-1).input.filter(m => m.role === 'user').length, 3);
});

test('reading only the new window keeps the previously seen image in the same comparison request', async t => {
  const { f, ask } = await fixture(t);
  const a = await ask('第一张', 'voice');
  f.service.readWindows = { ids: [a] };
  await ask('上面写了什么', 'resend');
  const b = await ask('第二张', 'voice');
  f.service.readWindows = { ids: [b] };
  await ask('和刚才的对比一下');
  assert.deepEqual(pictures(f.payloads.at(-2)), [one]);
  assert.deepEqual(pictures(f.payloads.at(-1)), [one, two]);
  f.service.readWindows = { ids: [b, a] };
  await ask('重新对比');
  assert.deepEqual(pictures(f.payloads.at(-1)), [one, two, two, one]);
});

test('interrupted turns count the visible outcome and associate unsent recovered speech with its own window', async t => {
  const { f, ask } = await fixture(t);
  const a = await ask('蓝色', 'voice');
  const b = send(f, '红色', 'voice');
  f.app.stop(f.app.state().running);
  await f.app.ready();
  await ask('查看红色那条');
  const body = f.payloads.at(-1);
  assert.match(JSON.stringify(body.input), /蓝色.*红色.*本轮执行已停止.*查看红色那条/);
  assert.match(JSON.stringify(body.input), new RegExp(a + '.*蓝色.*' + b + '.*红色'));
  assert.deepEqual(body.tools, f.payloads[0].tools);
});

for (const selection of [
  { providerId: 'opencode-go', modelId: 'deepseek-v4.1-flash' },
  { providerId: 'anthropic', modelId: 'claude-sonnet-4-6', thinkingLevel: 'off' },
]) test('controlled image round trip through ' + selection.providerId, async t => {
  const f = await homeFixture(t, selection, { allowed: () => true, capture: async () => one });
  const id = send(f, '查看本次画面', 'voice');
  f.service.readWindows = { ids: [id] };
  await until(() => !f.app.state().running);
  assert.deepEqual(f.failures, []);
  assert.equal(f.payloads.length, 2);
  assert.match(JSON.stringify(f.payloads[0].tools), /view_screen/);
  assert.ok(!JSON.stringify(f.payloads[0]).includes(one));
  assert.ok(JSON.stringify(f.payloads[1]).includes(one));
  assert.equal(f.published[0].text, 'OK');
  for (const text of ['第二轮', '第三轮']) {
    send(f, text);
    await until(() => !f.app.state().running);
    const [before, after] = f.payloads.slice(-2);
    assert.deepEqual(after.tools, before.tools);
    const normalized = body => JSON.parse(JSON.stringify(body.messages, (key, value) => key === 'cache_control' ? undefined : value));
    assert.deepEqual(normalized(after).slice(0, before.messages.length), normalized(before));
  }
});

test('a failed new screen has its own unavailable marker and never borrows the preceding frame', async t => {
  const { f, ask, windows } = await fixture(t);
  await ask('第一张', 'voice');
  windows.capture = async () => undefined;
  f.service.readWindows = { ids: ['S3'] };
  await ask('第二张');
  const body = JSON.stringify(f.payloads.at(-2).input);
  assert.match(body, /\[屏幕截图 S1\].*第一张.*\[屏幕截图 S3 不可用\].*第二张/);
  assert.deepEqual(f.payloads.map(pictures), [[], [], []]);
  assert.deepEqual(f.payloads[0].tools, f.payloads[2].tools);
});

test('a tool result awaiting Home publication disappears when stopped', async t => {
  const { f, ask } = await fixture(t);
  f.defer = true;
  f.service.readWindows = { ids: ['S1'] };
  f.app.submit({ operationId: randomUUID(), text: '读一下' }, 'text', f.app.beginCapture());
  await until(() => f.held);
  assert.deepEqual(pictures(f.payloads.at(-1)), [one]);
  f.app.stop(f.app.state().running);
  f.defer = false;
  await f.app.ready();
  await ask('下一轮');
  assert.deepEqual(pictures(f.payloads.at(-1)), []);
});

test('a cancelled in-flight tool call cannot send a continuation or replay into the next answer', async t => {
  const { f, ask } = await fixture(t);
  f.service.hold = 'inference';
  f.service.readWindows = { ids: ['S1'] };
  send(f, '请查看这张图');
  await until(() => f.service.release);
  assert.deepEqual(f.payloads.map(pictures), [[]]);
  f.app.stop(f.app.state().running);
  f.service.hold = undefined;
  f.service.release();
  await f.app.ready();
  await ask('改问别的');
  assert.deepEqual(f.payloads.map(pictures), [[], []]);
  assert.equal(f.published.length, 1);
});

test('restarting cannot reuse a previous number and retired frames cannot replace new captures', async t => {
  const { f, ask } = await fixture(t);
  const code = await ask('第一条新文字');
  await f.quit();
  await f.start();
  f.service.readWindows = { ids: [code] };
  const next = await ask('请回看第一条');
  assert.ok(Number(next.slice(1)) > Number(code.slice(1)));
  assert.deepEqual(pictures(f.payloads.at(-1)), []);
  assert.match(JSON.stringify(f.payloads.at(-1)), /不可用/);
  f.service.readWindows = { ids: [next] };
  await ask('请再看第二条');
  assert.deepEqual(pictures(f.payloads.at(-1)), [two]);
});
