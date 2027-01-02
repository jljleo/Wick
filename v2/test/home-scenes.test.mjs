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
const three = Buffer.from('synthetic-private-third-window').toString('base64');
const pictures = body => JSON.stringify(body).match(/data:image\/jpeg;base64,[a-zA-Z0-9+/=]+/g)?.map(s => s.split(',')[1]) ?? [];

function send(f, text, source = 'text') {
  const id = f.app.submit({ operationId: randomUUID(), text }, source, source === 'resend' ? undefined : f.app.beginCapture());
  return 'S' + f.rows().find(row => row.id === id).seq;
}

async function fixture(t, initialFrames = [one, two]) {
  const frames = [...initialFrames];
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

test('current turn direct-pushes capture, historical turns degrade to markers, and zero pixels hit disk', async t => {
  const { f, ask } = await fixture(t);
  const first = await ask('今天星期几', 'voice');
  const second = await ask('再问一次', 'voice');
  assert.equal(f.payloads.length, 2);
  assert.deepEqual(f.payloads.map(pictures), [[one], [two]]);
  assert.match(JSON.stringify(f.payloads[1].tools), /view_screen/);
  assert.match(JSON.stringify(f.payloads[1]), new RegExp(first + '.*' + second));
  f.service.readWindows = { ids: [second, first] };
  await ask('比较刚才两张', 'resend');
  assert.deepEqual(f.payloads.map(pictures), [[one], [two], [], [two, one]]);
  assert.deepEqual(f.published.map(p => p.text), ['OK', 'OK', 'OK']);
  const db = new DatabaseSync(join(f.root, 'home.sqlite'), { readOnly: true });
  assert.equal(db.prepare('SELECT count(*) AS n FROM usage_records').get().n, 4);
  db.close();
  await f.quit();
  for (const file of readdirSync(f.root, { recursive: true, withFileTypes: true })) {
    if (!file.isFile()) continue;
    const data = readFileSync(join(file.parentPath, file.name));
    if (file.name.endsWith('.jsonl')) {
      const messages = data.toString().trim().split('\n').map(line => JSON.parse(line).message).filter(Boolean);
      assert.equal(messages.find(m => m.stopReason === 'toolUse').content.at(-1).name, 'view_screen');
      const result = messages.find(m => m.role === 'toolResult');
      assert.deepEqual(result.content.map(c => c.type), ['text', 'text']);
      assert.equal(result.toolName, 'view_screen');
    } else assert.equal(data.includes('view_screen'), false, file.name);
    for (const secret of [one, two, 'data:image/jpeg', '"type":"image"']) assert.equal(data.includes(secret), false, file.name);
  }
  await f.start();
  await ask('再看看上一张', 'resend');
  assert.deepEqual(pictures(f.payloads.at(-1)), []);
  assert.deepEqual(f.payloads.at(-1).tools, f.payloads[0].tools);
  assert.doesNotMatch(JSON.stringify(f.payloads.at(-1).input), /屏幕截图 S[13]\]/);
});

test('resend sends no pixels, recalled images do not replay into later turns, and revocation clears stored shots', async t => {
  const { f, windows, ask } = await fixture(t);
  const a = await ask('第一张', 'voice');
  await ask('第二张', 'voice');
  f.service.readWindows = { ids: [a] };
  await ask('看第一张', 'resend');
  await ask('上面写了什么', 'resend');
  assert.deepEqual(f.payloads.map(pictures), [[one], [two], [], [one], []]);
  windows.allowed = () => false;
  assert.throws(() => send(f, '继续'), /permission/);
  assert.equal(f.payloads.length, 5);
  assert.equal(f.rows().some(m => m.text === '继续'), false);
  await ask('继续', 'resend');
  assert.deepEqual(pictures(f.payloads.at(-1)), []);
  windows.allowed = () => true;
  f.service.readWindows = { ids: [a] };
  await ask('再问', 'resend');
  assert.deepEqual(pictures(f.payloads.at(-1)), []);
  assert.match(JSON.stringify(f.payloads.at(-1)), /不可用/);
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

test('a checklist-only revocation with stale Electron state clears stored shots and prevents old recall', async t => {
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
  assert.deepEqual(pictures(f.payloads.at(-1)), [one]);
  screen = 'denied';
  privacy.list({ sender: host, senderFrame: host.mainFrame });
  screen = 'granted';
  f.service.readWindows = { ids: [first] };
  await ask('回看第一张', 'resend');
  assert.deepEqual(f.payloads.slice(-2).map(pictures), [[], []]);
  assert.match(JSON.stringify(f.payloads.at(-1)), /不可用/);
  await ask('查看新图');
  assert.deepEqual(pictures(f.payloads.at(-1)), [two]);
});

for (const { source, lookup, sent } of [
  { source: 'initial direct-push', lookup: false, sent: [] },
  { source: 'tool result', lookup: true, sent: [[]] },
]) {
  test('revocation at Pi dispatch blocks the ' + source + ' and recovery permits only new captures', async t => {
    const { f, windows, ask } = await fixture(t, [one, two, three]);
    const first = await ask('第一张');
    assert.deepEqual(pictures(f.payloads.at(-1)), [one]);
    if (lookup) f.service.readWindows = { ids: [first] };

    let screen = 'granted';
    const privacy = privacyHandlers({}, { getMediaAccessStatus: () => 'granted' }, async () => {}, {
      cacheMs: 300, now: () => 0, preflightScreen: () => screen,
      onDenied: () => f.app.clearScenes(),
    });
    const baseCapture = windows.capture;
    let captured = false;
    if (!lookup) {
      windows.capture = async valid => {
        const frame = await baseCapture(valid);
        captured = true;
        return frame;
      };
    }
    windows.allowed = fresh => {
      const allowed = privacy.granted('screen', { fresh });
      if (!lookup && captured && !fresh) screen = 'denied';
      return allowed;
    };
    if (lookup) f.service.hold = 'inference';
    const before = f.payloads.length;
    send(f, '第一张里写了什么', lookup ? 'resend' : 'text');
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
    assert.equal(f.rows().at(-1).error, 'denied');

    windows.capture = baseCapture;
    screen = 'granted';
    windows.allowed = fresh => privacy.granted('screen', { fresh });
    const recovered = f.payloads.length;
    f.service.readWindows = { ids: [first] };
    await ask('重新查看第一张', 'resend');
    assert.deepEqual(f.payloads.slice(recovered).map(pictures), [[], []]);
    assert.match(JSON.stringify(f.payloads.at(-1).input), /不可用/);
    const current = await ask('查看新图');
    assert.deepEqual(pictures(f.payloads.at(-1)), [lookup ? two : three]);
    f.service.readWindows = { ids: [current] };
    await ask('回看新图', 'resend');
    assert.deepEqual(pictures(f.payloads.at(-1)), [lookup ? two : three]);
  });
}

test('unknown or malformed requests cannot widen scope or trigger another capture, while duplicates deduplicate', async t => {
  const { f, windows, ask } = await fixture(t);
  const a = await ask('第一张', 'voice');
  windows.capture = () => assert.fail('must not take a replacement');
  for (const args of [{ ids: [randomUUID()] }, { ids: [a], extra: true }]) {
    f.service.readWindows = args;
    await ask('看一眼', 'resend');
    assert.match(JSON.stringify(f.payloads.at(-1)), /不可用/);
    assert.deepEqual(pictures(f.payloads.at(-1)), []);
  }
  f.service.readWindows = { ids: [a, a] };
  await ask('看一眼重复', 'resend');
  assert.match(JSON.stringify(f.payloads.at(-1)), /重复请求/);
  assert.deepEqual(pictures(f.payloads.at(-1)), [one]);
});

test('switching destinations drops shots even after switching back', async t => {
  const { f, ask } = await fixture(t);
  const id = await ask('原窗口', 'voice');
  assert.deepEqual(pictures(f.payloads.at(-1)), [one]);
  for (const modelId of ['gpt-4.1', 'gpt-5.4']) {
    await f.models.run(1, { type: 'select', selection: { providerId: 'openai', modelId } });
    f.service.readWindows = { ids: [id] };
    await ask('之前的窗口', 'resend');
    assert.equal(f.payloads.at(-1).model, modelId);
    assert.ok(!JSON.stringify(f.payloads.at(-2).input.filter(m => m.role === 'user')).includes(id));
    assert.deepEqual(pictures(f.payloads.at(-2)), []);
    assert.match(JSON.stringify(f.payloads.at(-1)), /不可用/);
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
  assert.deepEqual(f.payloads.map(pictures), [[one], [two]]);
  assert.ok(!JSON.stringify(f.payloads[0]).includes(b));
  assert.match(JSON.stringify(f.payloads[1]), /不可用/);
  assert.match(JSON.stringify(f.payloads[1]), new RegExp(a + '.*' + b));
});

test('a tool continuation and automatic context keep the actual user question last', async t => {
  const { f, ask } = await fixture(t);
  const a = await ask('我的窗口', 'voice');
  f.service.readWindows = { ids: [a] };
  await ask('看一下', 'resend');
  await ask('上一张里选中的是哪项', 'resend');
  assert.match(JSON.stringify(f.payloads.at(-1).input.at(-1)), /上一张里选中的是哪项/);
  assert.equal(f.payloads.at(-1).input.filter(m => m.role === 'user').length, 3);
});

test('2-round historical recall fetches 3 historical images across two view_screen rounds cleanly', async t => {
  const { f, ask } = await fixture(t, [one, two, three]);
  const a = await ask('第一张', 'voice');
  const b = await ask('第二张', 'voice');
  const c = await ask('第三张', 'voice');
  const before = f.payloads.length;
  f.service.readWindows = [{ ids: [a, b] }, { ids: [c] }];
  await ask('对比刚才三张', 'resend');
  assert.deepEqual(f.payloads.slice(before).map(pictures), [[], [one, two], [one, two, three]]);
  assert.equal(f.published.at(-1).text, 'OK');
});

test('graceful convergence past 2 tool rounds stops further tool calls and returns text answer', async t => {
  const { f, ask } = await fixture(t, [one, two, three]);
  const a = await ask('第一张', 'voice');
  const b = await ask('第二张', 'voice');
  const c = await ask('第三张', 'voice');
  const before = f.payloads.length;
  f.service.readWindows = [{ ids: [a] }, { ids: [b] }, { ids: [c] }];
  await ask('再全看一遍', 'resend');
  const turnPayloads = f.payloads.slice(before);
  assert.deepEqual(turnPayloads.map(pictures), [[], [one], [one, two], [one, two]]);
  assert.match(JSON.stringify(turnPayloads.at(-1)), /次数上限/);
  assert.equal(f.published.at(-1).text, 'OK');
});

test('a fourth consecutive tool call after convergence fails cleanly instead of looping', async t => {
  const { f, ask } = await fixture(t, [one, two, three]);
  const a = await ask('第一张', 'voice');
  const b = await ask('第二张', 'voice');
  const c = await ask('第三张', 'voice');
  const before = f.payloads.length;
  f.service.readWindows = [{ ids: [a] }, { ids: [b] }, { ids: [c] }, { ids: [a] }];
  send(f, '一直调工具', 'resend');
  const runId = f.app.state().running;
  await until(() => !f.app.state().running);
  assert.deepEqual(f.failures.shift(), { runId, status: 'failed' });
  assert.equal(f.payloads.slice(before).length, 4);
  assert.equal(f.rows().at(-1).error, 'model');
});

test('interrupted turns count the visible outcome and associate unsent recovered speech with its own window', async t => {
  const { f, ask } = await fixture(t);
  const a = await ask('蓝色', 'voice');
  const b = send(f, '红色', 'voice');
  f.app.stop(f.app.state().running);
  await f.app.ready();
  await ask('查看红色那条', 'resend');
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
  await until(() => !f.app.state().running);
  assert.deepEqual(f.failures, []);
  assert.equal(f.payloads.length, 1);
  assert.match(JSON.stringify(f.payloads[0].tools), /view_screen/);
  assert.ok(JSON.stringify(f.payloads[0]).includes(one));
  assert.equal(f.published[0].text, 'OK');
  for (const text of ['第二轮', '第三轮']) {
    send(f, text);
    await until(() => !f.app.state().running);
  }
  const [turn2, turn3] = f.payloads.slice(-2);
  assert.deepEqual(turn3.tools, turn2.tools);
  assert.ok(!JSON.stringify(turn2.messages.slice(0, -1)).includes(one));
  const normalized = body => JSON.parse(JSON.stringify(body.messages, (key, value) => key === 'cache_control' ? undefined : value));
  assert.deepEqual(normalized(turn3).slice(0, turn2.messages.length - 1), normalized(turn2).slice(0, -1));
  f.service.readWindows = { ids: [id] };
  send(f, '回看第一张', 'resend');
  await until(() => !f.app.state().running);
  const [recallInit, recallFollow] = f.payloads.slice(-2);
  assert.ok(!JSON.stringify(recallInit).includes(one));
  assert.ok(JSON.stringify(recallFollow).includes(one));
});

test('a failed new screen has its own unavailable marker and never borrows the preceding frame', async t => {
  const { f, ask, windows } = await fixture(t);
  await ask('第一张', 'voice');
  windows.capture = async () => undefined;
  f.service.readWindows = { ids: ['S3'] };
  await ask('第二张');
  const body = JSON.stringify(f.payloads.at(-2).input);
  assert.match(body, /\[屏幕截图 S1\].*第一张.*\[屏幕截图 S3 不可用\].*第二张/);
  assert.deepEqual(f.payloads.map(pictures), [[one], [], []]);
  assert.deepEqual(f.payloads[0].tools, f.payloads[2].tools);
});

test('a tool result awaiting Home publication disappears when stopped', async t => {
  const { f, ask } = await fixture(t);
  await ask('第一张', 'voice');
  f.defer = true;
  f.service.readWindows = { ids: ['S1'] };
  f.app.submit({ operationId: randomUUID(), text: '读一下' }, 'resend');
  await until(() => f.held);
  assert.deepEqual(pictures(f.payloads.at(-1)), [one]);
  f.app.stop(f.app.state().running);
  f.defer = false;
  await f.app.ready();
  await ask('下一轮', 'resend');
  assert.deepEqual(pictures(f.payloads.at(-1)), []);
});

test('a cancelled in-flight tool call cannot send a continuation or replay into the next answer', async t => {
  const { f, ask } = await fixture(t);
  await ask('第一张', 'voice');
  f.service.hold = 'inference';
  f.service.readWindows = { ids: ['S1'] };
  send(f, '请查看这张图', 'resend');
  await until(() => f.service.release);
  assert.deepEqual(f.payloads.map(pictures), [[one], []]);
  f.app.stop(f.app.state().running);
  f.service.hold = undefined;
  f.service.release();
  await f.app.ready();
  await ask('改问别的', 'resend');
  assert.deepEqual(f.payloads.map(pictures), [[one], [], []]);
  assert.equal(f.published.length, 2);
});

test('restarting cannot reuse a previous number and retired frames cannot replace new captures', async t => {
  const { f, ask } = await fixture(t);
  const code = await ask('第一条新文字');
  assert.deepEqual(pictures(f.payloads.at(-1)), [one]);
  await f.quit();
  await f.start();
  f.service.readWindows = { ids: [code] };
  await ask('请回看第一条', 'resend');
  assert.deepEqual(pictures(f.payloads.at(-1)), []);
  assert.match(JSON.stringify(f.payloads.at(-1)), /不可用/);
  const next = await ask('请看第二条');
  assert.ok(Number(next.slice(1)) > Number(code.slice(1)));
  assert.deepEqual(pictures(f.payloads.at(-1)), [two]);
});

test('Pi executes parallel calls with partial success and never rehydrates older runs', async t => {
  const { f, ask } = await fixture(t, [one, two, three]);
  const a = await ask('甲');
  const b = await ask('乙');
  const c = await ask('丙');
  const replies = [];
  f.onReply = r => replies.push(r);
  f.service.readWindows = { parallel: [{ ids: ['bad', a, a] }, { ids: [b] }, { ids: [c] }] };
  await ask('回查', 'resend');
  assert.deepEqual(replies.map(r => r.stopReason), ['toolUse', 'stop']);
  assert.ok(!JSON.stringify(replies).includes(one));
  assert.deepEqual(pictures(f.payloads.at(-1)), [one, two]);
  assert.match(JSON.stringify(f.payloads.at(-1)), /不可用.*重复请求.*超出/);
  await ask('继续', 'resend');
  assert.deepEqual(pictures(f.payloads.at(-1)), []);
});

test('Pi drains steer during view_screen before the very next fetch and binds both inputs', async t => {
  const { f, ask } = await fixture(t);
  const a = await ask('甲');
  f.service.readWindows = { ids: [a] };
  let invoked = false;
  f.onTool = async () => {
    invoked = true;
    send(f, '只回答颜色', 'resend');
    await new Promise(resolve => setImmediate(resolve));
  };
  const sent = t.mock.method(f.store, 'sent');
  await ask('回查', 'resend');
  assert.equal(invoked, true);
  assert.deepEqual(sent.mock.calls.map(c => c.arguments[0].inputs.length), [1, 2]);
  assert.equal(f.payloads.length, 3);
  assert.deepEqual(pictures(f.payloads.at(-1)), [one]);
  assert.match(JSON.stringify(f.payloads.at(-1).input.at(-1)), /只回答颜色/);
});

test('stop after native tool result hides both entries across restart', async t => {
  const { f, ask } = await fixture(t);
  const a = await ask('甲');
  f.service.readWindows = { ids: [a] };
  f.onTool = () => { f.service.hold = 'inference'; };
  send(f, '回查', 'resend');
  await until(() => f.service.release);
  assert.deepEqual(pictures(f.payloads.at(-1)), [one]);
  f.app.stop(f.app.state().running);
  f.service.hold = undefined;
  f.service.release();
  await f.app.ready();
  await f.quit();
  const dir = join(f.root, 'home');
  const entries = readFileSync(join(dir, readdirSync(dir).find(n => n.endsWith('.jsonl'))), 'utf8').trim().split('\n').map(JSON.parse);
  const pair = entries.filter(e => e.message?.stopReason === 'toolUse' || e.message?.role === 'toolResult');
  assert.equal(pair.length, 2);
  for (const e of pair) assert.equal(entries.filter(edit => edit.targetId === e.id && edit.replacement === null).length, 1);
  assert.equal(entries.filter(e => e.message?.stopReason === 'stop').length, 1);
  await f.start();
  await ask('继续', 'resend');
  assert.doesNotMatch(JSON.stringify(f.payloads.at(-1).input), /function_call/);
});

test('a malformed item does not suppress a valid sibling and a reused call ID cannot hydrate older results', async t => {
  const { f, ask } = await fixture(t);
  const a = await ask('甲');
  const b = await ask('乙');
  f.service.fixedToolStep = 1;
  f.service.readWindows = { ids: [null, a, 'x'.repeat(160)] };
  await ask('看甲', 'resend');
  assert.deepEqual(pictures(f.payloads.at(-1)), [one]);
  f.service.readWindows = { ids: [b] };
  await ask('看乙', 'resend');
  assert.deepEqual(pictures(f.payloads.at(-1)), [two]);
  const results = f.payloads.at(-1).input.filter(m => m.type === 'function_call_output');
  assert.equal(results.length, 2);
  assert.equal(results[0].call_id, results[1].call_id);
  assert.deepEqual(pictures(results[0]), []);
  assert.deepEqual(pictures(results[1]), [two]);
});

test('revoking access inside the native tool callback prevents follow-up dispatch', async t => {
  const { f, ask, windows } = await fixture(t);
  const a = await ask('甲');
  f.service.readWindows = { ids: [a] };
  f.onTool = () => { windows.allowed = () => false; };
  send(f, '回查', 'resend');
  await until(() => !f.app.state().running);
  assert.equal(f.rows().at(-1).error, 'denied');
  assert.deepEqual(f.payloads.map(pictures), [[one], []]);
});

for (const [source, spare] of [['voice', 140], ['text', 900]]) {
  test(source + ' steer prioritizes live and approved images before the tool schema and future recall', async t => {
    const { estimate } = await import('../core/budget.ts');
    const { f, ask } = await fixture(t, [one, two, three]);
    const a = await ask('甲');
    const b = await ask('乙');
    const bind = f.models.bind;
    t.mock.method(f.models, 'bind', (...args) => {
      const lease = bind(...args);
      const call = lease.call;
      lease.call = (request, signal) => {
        if (request.inputs.length === 2 && request.messages.at(-1).role === 'user') {
          lease.spec.contextWindow = lease.spec.maxTokens + estimate(request.messages, 'answer') + 2 * 4096 + spare;
        }
        return call(request, signal);
      };
      return lease;
    });
    f.service.readWindows = spare === 140 ? { ids: [a] } : [{ ids: [a] }, { ids: [b] }];
    f.onTool = async () => {
      f.onTool = undefined;
      send(f, '只回答颜色', source);
      await new Promise(resolve => setImmediate(resolve));
    };
    await ask('回查', 'resend');
    const steered = f.payloads[3];
    assert.deepEqual(pictures(steered), [one, three]);
    assert.match(JSON.stringify(steered.input), /只回答颜色/);
    if (spare === 140) {
      assert.ok(!steered.tools?.length);
      assert.doesNotMatch(JSON.stringify(steered.input), /function_call/);
    } else {
      assert.equal(steered.tools[0].name, 'view_screen');
      assert.match(JSON.stringify(f.payloads.at(-1).input), /次数上限/);
      assert.deepEqual(pictures(f.payloads.at(-1)), [one, three]);
    }
  });
}
