import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { homeFixture } from './home-host-fixture.mjs';
import { until } from './home-fixtures.mjs';

test('preparation only notifies when it changes the visible Home state', async t => {
  const f = await homeFixture(t);
  const changes = [];
  f.onChange = () => changes.push({ state: f.app.state(), items: f.rows() });
  f.defer = true;
  f.send('准备本轮');
  const running = { state: f.app.state(), items: f.rows() };
  await until(() => f.held?.type === 'answer');
  assert.deepEqual(changes, [running]);
  f.app.stop(running.state.running);
  await f.app.ready();
  assert.deepEqual(changes.map(c => c.state.recovering), [false, true, false]);
  assert.equal(changes.at(-1).items[0].status, 'stopped');
});

test('one durable round on the selected M1 model, idempotent acknowledgement, no inference or playback on restart', async t => {
  const f = await homeFixture(t);
  const operation = randomUUID();
  const home = f.store.home;
  const first = f.send('我叫小王', operation);
  assert.equal(f.send('我叫小王', operation), first);
  assert.throws(() => f.send('偷换正文', operation), /invalid/);
  await until(() => f.published.length, '回答并未发布');
  assert.equal(f.rows().length, 2);
  assert.deepEqual(f.published, [{ id: f.rows()[1].id, text: 'OK', stored: 'OK' }]);
  assert.equal(f.service.count('inference'), 1);
  await f.quit();
  await f.start();
  assert.equal(f.store.home, home);
  assert.equal(f.send('我叫小王', operation), first);
  assert.equal(f.published.length, 1);
  assert.equal(f.service.count('inference'), 1);
  f.send('我叫什么');
  await until(() => f.published.length === 2);
  assert.match(JSON.stringify(f.payloads.at(-1)), /我叫小王.*OK.*我叫什么/);
  assert.deepEqual(f.rows().map(m => m.role), ['user', 'assistant', 'user', 'assistant']);
  const db = new DatabaseSync(join(f.root, 'home.sqlite'), { readOnly: true });
  assert.equal(db.prepare('SELECT count(*) AS n FROM usage_records').get().n, 2);
  db.close();
});

test('a new request id cannot obtain a second answer for the same inputs before publication', async t => {
  const f = await homeFixture(t);
  const sent = f.store.sent;
  const calls = [];
  t.mock.method(f.store, 'sent', request => {
    sent(request);
    calls.push(request);
  });
  f.defer = true;
  f.send('只发一次');
  await until(() => f.held?.type === 'answer');
  const first = f.held;
  const repeat = { ...calls[0], requestId: randomUUID() };
  const result = await f.events.call(repeat, new AbortController().signal);
  assert.equal(result.ok, false);
  assert.equal(f.service.count('inference'), 1);
  assert.equal(calls.length, 1);
  f.events.event(first);
  await f.quit();
  await f.start();
  assert.equal(f.app.state().blocked, null);
  assert.equal(f.rows().length, 2);
  assert.equal(f.published.length, 1);
});

test('failure to acknowledge a durable save has no effect on the model or previous history', async t => {
  const f = await homeFixture(t);
  const db = new DatabaseSync(join(f.root, 'home.sqlite'));
  db.exec('BEGIN EXCLUSIVE');
  try { assert.throws(() => f.send('写入失败'), /storage/); }
  finally { db.exec('ROLLBACK'); db.close(); }
  assert.equal(f.service.count('inference'), 0);
  assert.deepEqual(f.rows(), []);
  assert.equal(f.app.state().running, null);
  f.send('继续');
  await until(() => f.published.length);
  assert.doesNotMatch(JSON.stringify(f.payloads), /写入失败/);
});

test('Home rejects untrusted settings without selecting a replacement, M1 tests stay outside Home', async t => {
  const f = await homeFixture(t);
  await f.models.run(1, { type: 'test' });
  assert.deepEqual(f.rows(), []);
  assert.equal(f.service.count('inference'), 1);
  await f.models.run(1, { type: 'disconnect', providerId: 'openai', confirm: true });
  assert.throws(() => f.send('不可发送'), /unavailable|reconnect/);
  assert.equal(f.service.count('inference'), 1);
  assert.deepEqual(f.rows(), []);
});

test('each failed execution notifies once after save, even with steering, duplicate events and restart', async t => {
  const f = await homeFixture(t);
  f.service.fault.inference = 503;
  f.onFailure = () => { throw new Error('notification unavailable'); };
  const expected = [];
  for (const text of ['第一轮', '第二轮']) {
    const operation = randomUUID();
    const id = f.send(text, operation);
    f.send('补充说明');
    const runId = f.app.state().running;
    await until(() => !f.app.state().running);
    await f.app.ready();
    expected.push({ runId, status: 'failed' });
    f.events.event({ type: 'failure', runId, error: 'model' });
    assert.equal(f.send(text, operation), id);
    assert.deepEqual(f.failures, expected);
    assert.equal(f.app.state().blocked, null);
  }
  await f.quit();
  await f.start();
  delete f.service.fault.inference;
  f.send('继续');
  await until(() => f.published.length);
  assert.deepEqual(f.failures, expected);
});

test('stops, worker loss and failed storage writes do not notify', async t => {
  const f = await homeFixture(t);
  f.send('停止');
  f.app.stop(f.app.state().running);
  await f.app.ready();
  f.send('中断');
  f.events.lost();
  await f.app.ready();
  f.send('保存失败');
  t.mock.method(f.store, 'finish', () => false);
  f.events.event({ type: 'failure', runId: f.app.state().running, error: 'model' });
  assert.equal(f.app.state().blocked, 'storage');
  assert.deepEqual(f.rows().map(row => row.status), ['stopped', 'interrupted', 'running']);
  assert.deepEqual(f.failures, []);
});
