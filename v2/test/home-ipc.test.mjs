import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { homeIpc } from '../main/home-ipc.ts';
import { homeFixture } from './home-host-fixture.mjs';

const quiet = { state: () => ({ playback: null, unavailable: false }) };

test('failure events only carry a run reference and never grant a Home command', async () => {
  const { failureNotice, homeRequest } = await import('../core/home.ts');
  const runId = randomUUID();
  for (const type of ['pulse', 'reveal']) {
    const event = { type, runId };
    assert.deepEqual(failureNotice.parse(event), event);
    assert.equal(homeRequest.safeParse(event).success, false);
    assert.equal(failureNotice.safeParse({ ...event, text: 'private' }).success, false);
  }
  assert.equal(failureNotice.safeParse({ type: 'reveal', runId: 'bad' }).success, false);
  assert.equal(failureNotice.safeParse({ type: 'send', runId }).success, false);
});

test('Home accepts text only from the permitted island frame and binds stop to the current execution', async t => {
  const fixture = await homeFixture(t);
  const owner = { mainFrame: {} };
  const event = { sender: owner, senderFrame: owner.mainFrame };
  let granted = false;
  const run = homeIpc(owner, () => fixture.app, () => granted, () => {}, quiet);
  const cmd = { type: 'send', text: '普通问题', operationId: randomUUID() };
  assert.equal(run(event, cmd).error, 'permission');
  granted = true;
  for (const bad of [{ ...event, sender: {} }, { ...event, senderFrame: {} }, { ...event, senderFrame: null }]) {
    assert.equal(run(bad, cmd).error, 'invalid');
  }
  for (const raw of [{ ...cmd, runId: randomUUID() }, { ...cmd, modelId: 'fake' }, { ...cmd, path: '/etc' },
    { ...cmd, text: '  ' }, { type: 'read', before: -2 }, { type: 'read', after: 1 }, { ...cmd, operationId: 'short' }]) {
    assert.equal(run(event, raw).error, 'invalid');
  }
  assert.equal(run(event, cmd, cmd).error, 'invalid');
  assert.equal(fixture.rows().length, 0);
  assert.equal(fixture.service.count('inference'), 0);
  const saved = run(event, cmd);
  const view = run(event, { type: 'read' });
  assert.equal(saved.kind, 'saved');
  assert.equal(view.page.items[0].id, saved.id);
  assert.doesNotMatch(JSON.stringify(view), /credential|key|fixture|connections|providerId/);
  assert.equal(run(event, { type: 'stop', runId: randomUUID() }).error, 'stale');
  assert.equal(run(event, { type: 'stop', runId: view.state.running }).kind, 'ok');
  assert.equal(fixture.rows()[0].status, 'stopped');
  granted = false;
  assert.equal(run(event, { type: 'read' }).error, 'permission');
});

test('only an explicit, standalone stop command targets the active execution and a stale command cannot cancel the next one', async t => {
  const { commandForText } = await import('../core/home.ts');
  const fixture = await homeFixture(t);
  const owner = { mainFrame: {} };
  const event = { sender: owner, senderFrame: owner.mainFrame };
  const run = homeIpc(owner, () => fixture.app, () => true, () => {}, quiet);
  const operationId = randomUUID();
  const text = '停止回答';
  assert.deepEqual(commandForText({ operationId, text }, null), { type: 'send', operationId, text });
  fixture.send('开始');
  const id = fixture.app.state().running;
  for (const text of ['先别停','别停止回答','请解释“停止”','我说的是停止这个例子','停止播报','停止吗？','取消苹果的订单']) {
    assert.deepEqual(commandForText({ text, operationId }, id), { type: 'send', text, operationId });
  }
  for (const text of ['停止','停止回答','请停止当前执行！','取消这次回答','停下','停止生成。','  停一下  ']) {
    assert.deepEqual(commandForText({ text, operationId }, id), { type: 'stop', runId: id });
  }
  const cmd = commandForText({ text, operationId }, id);
  assert.equal(run(event, cmd).kind, 'ok');
  assert.equal(fixture.rows().length, 1);
  fixture.send('另一条');
  assert.equal(run(event, cmd).error, 'stale');
  assert.equal(fixture.rows().at(-1).status, 'running');
});

test('copy is limited to an existing durable message and cannot accept arbitrary text or a revoked caller', async t => {
  const f = await homeFixture(t);
  const owner = { mainFrame: {} };
  const event = { sender: owner, senderFrame: owner.mainFrame };
  let granted = true;
  const copied = [];
  const run = homeIpc(owner, () => f.app, () => granted, text => copied.push(text), quiet);
  const id = f.send('原文保留');
  const cmd = { type: 'copy', id };
  assert.equal(run(event, { ...cmd, text: '替换' }).error, 'invalid');
  assert.equal(run(event, { ...cmd, id: randomUUID() }).error, 'stale');
  assert.equal(run(event, cmd).kind, 'ok');
  granted = false;
  assert.equal(run(event, cmd).error, 'permission');
  assert.deepEqual(copied, ['原文保留']);
});

test('the island can report its mode before the store opens, without gaining access to history or audio', () => {
  const owner = { mainFrame: {} };
  const event = { sender: owner, senderFrame: owner.mainFrame };
  let granted = true;
  const modes = [];
  const run = homeIpc(owner, () => undefined, () => granted, () => {}, { surface: mode => modes.push(mode) });
  const expand = { type: 'surface', mode: 'hover' };
  assert.equal(run(event, expand).kind, 'ok');
  assert.equal(run(event, { type: 'read' }).error, 'storage');
  assert.equal(run(event, { type: 'read-aloud', answerId: randomUUID() }).error, 'storage');
  granted = false;
  assert.equal(run(event, expand).error, 'permission');
  assert.equal(run(event, { type: 'surface', mode: 'locked' }).kind, 'ok');
  assert.deepEqual(modes, ['hover', 'locked']);
});

test('render hints, manual reading and stop respect the host frame, permission, stored answer and playback id', async t => {
  const f = await homeFixture(t);
  const owner = { mainFrame: {} };
  const event = { sender: owner, senderFrame: owner.mainFrame };
  let granted = true;
  const calls = [];
  const run = homeIpc(owner, () => f.app, () => granted, () => {}, {
    surface: value => calls.push(value), read: (id, text) => calls.push([id,text]),
    presented: (answerId, id) => calls.push([answerId,id]), stop: id => calls.push(id),
    state: () => ({ playback: null, unavailable: false }),
  });
  const user = f.send('原始问题');
  const { until } = await import('./home-fixtures.mjs');
  await until(() => f.published.length);
  const { id: answerId, text } = f.published[0];
  const id = randomUUID();
  const read = { type: 'read-aloud', answerId };
  assert.equal(run(event, { ...read, answerId: user }).error, 'stale');
  assert.equal(run({ ...event, senderFrame: {} }, read).error, 'invalid');
  assert.equal(run(event, { ...read, text: '任意文本' }).error, 'invalid');
  assert.equal(run(event, { type: 'surface', mode: 'guess' }).error, 'invalid');
  for (const command of [{ type: 'surface', mode: 'pinned' }, read, { type: 'presented', answerId, id },
    { type: 'silence', id }]) assert.equal(run(event, command).kind, 'ok');
  assert.deepEqual(calls, ['pinned',[answerId,text],[answerId,id],id]);
  granted = false;
  assert.equal(run(event, read).error, 'permission');
  assert.equal(run(event, { type: 'surface', mode: 'locked' }).kind, 'ok');
  assert.equal(calls.at(-1), 'locked');
});

test('lazy model preparation runs only for valid permitted send commands and rechecks host state after await', async t => {
  const f = await homeFixture(t);
  let destroyed = false;
  let currentHome = f.app;
  const owner = { mainFrame: {}, isDestroyed: () => destroyed };
  const event = { sender: owner, senderFrame: owner.mainFrame };
  let granted = false;
  const freshCalls = [];
  let prepares = 0;
  let gate = Promise.withResolvers();
  const speech = { ...quiet, surface() {}, presented() {}, stop() {}, read() {} };
  const run = homeIpc(owner, () => currentHome, fresh => {
    freshCalls.push(!!fresh);
    return granted;
  }, () => {}, speech, () => {
    prepares++;
    return gate.promise;
  });
  const cmd = { type: 'send', text: '延迟准备', operationId: randomUUID() };
  assert.equal(run(event, cmd).error, 'permission');
  assert.deepEqual(freshCalls, [true]);
  assert.equal(run({ ...event, senderFrame: {} }, cmd).error, 'invalid');
  assert.equal(run(event, { type: 'send', extra: true }).error, 'invalid');
  assert.equal(prepares, 0);

  granted = true;
  freshCalls.length = 0;
  assert.equal(run(event, { type: 'read' }).kind, 'view');
  assert.equal(run(event, { type: 'surface', mode: 'closed' }).kind, 'ok');
  assert.equal(run(event, { type: 'surface', mode: 'hover' }).kind, 'ok');
  assert.equal(run(event, { type: 'surface', mode: 'pinned' }).kind, 'ok');
  assert.equal(run(event, { type: 'presented', answerId: randomUUID(), id: randomUUID() }).kind, 'ok');
  assert.equal(run(event, { type: 'silence', id: randomUUID() }).kind, 'ok');
  assert.equal(run(event, { type: 'copy', id: randomUUID() }).error, 'stale');
  assert.equal(run(event, { type: 'read-aloud', answerId: randomUUID() }).error, 'stale');
  assert.equal(run(event, { type: 'stop', runId: randomUUID() }).error, 'stale');
  assert.deepEqual(freshCalls, [false, false, true, true, false, false, true, true, true]);

  let pending = run(event, cmd);
  assert.equal(prepares, 1);
  granted = false;
  gate.resolve();
  assert.equal((await pending).error, 'permission');

  granted = true;
  gate = Promise.withResolvers();
  pending = run(event, cmd);
  destroyed = true;
  gate.resolve();
  assert.equal((await pending).error, 'invalid');

  destroyed = false;
  gate = Promise.withResolvers();
  pending = run(event, cmd);
  currentHome = undefined;
  gate.resolve();
  assert.equal((await pending).error, 'storage');
  assert.equal(f.rows().length, 0);
});
