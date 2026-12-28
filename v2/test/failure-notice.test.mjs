import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { failureNotices } from '../main/failure-notice.ts';
import { newProfile } from './home-fixtures.mjs';

function fixture(marker) {
  const shown = [], clicks = [], history = [];
  class Notification extends EventEmitter {
    static isSupported() { return true; }
    static async getHistory() { return history; }
    constructor(options) { super(); this.options = options; this.id = options.id; }
    show() { shown.push(this); }
  }
  const open = () => failureNotices(Notification, id => clicks.push(id), marker);
  return { Notification, shown, clicks, history, open };
}

test('silent notices disclose no message text and independently reveal each failed run once', () => {
  const f = fixture();
  const notices = f.open();
  const ids = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
  ids.forEach(id => notices.show(id));
  assert.deepEqual(f.shown.map(n => n.options), ids.map(id => ({
    id: 'wick-v2-failure:' + id, title: 'Wick', body: '回答失败，点按查看详情。', silent: true,
  })));
  f.shown[2].emit('close');
  f.shown[3].emit('failed');
  for (const i of [1, 0, 1, 2, 3]) f.shown[i].emit('click');
  assert.deepEqual(f.clicks, [ids[1], ids[0]]);
});

test('unsupported, throwing and closed notification services never interfere with Home', async () => {
  const f = fixture();
  const notices = f.open();
  f.Notification.isSupported = () => false;
  notices.show(randomUUID());
  assert.equal(f.shown.length, 0);
  f.Notification.isSupported = () => true;
  f.Notification.prototype.show = function () { f.shown.push(this); throw new Error(); };
  notices.show(randomUUID());
  f.shown[0].emit('click');
  notices.close();
  notices.show(randomUUID());
  assert.equal(f.shown.length, 1);
  assert.deepEqual(f.clicks, []);
});

test('restore requires prior delivery, only binds owned live IDs and never reposts history', async t => {
  const marker = join(await newProfile(t), 'failure-notifications');
  const f = fixture(marker);
  const first = f.open();
  const reads = t.mock.method(f.Notification, 'getHistory');
  await first.restore();
  assert.equal(reads.mock.callCount(), 0);
  first.show(randomUUID());
  assert.equal(existsSync(marker), false);
  f.shown[0].emit('show');
  assert.equal(existsSync(marker), true);
  first.close();
  f.shown[0].emit('click');
  const id = randomUUID(), launch = randomUUID();
  const prefix = 'wick-v2-failure:';
  for (const key of [prefix + id, prefix + launch, prefix + 'invalid', 'other:' + randomUUID()]) {
    f.history.push(new f.Notification({ id: key }));
  }
  const reopened = f.open();
  await reopened.restore(prefix + launch);
  assert.deepEqual(f.clicks, [launch]);
  assert.equal(reads.mock.callCount(), 1);
  assert.equal(f.shown.length, 1);
  for (const entry of f.history) entry.emit('click');
  assert.deepEqual(f.clicks, [launch, id]);
  f.Notification.getHistory = async () => { throw new Error('unavailable'); };
  await f.open().restore('other:' + randomUUID());
  assert.deepEqual(f.clicks, [launch, id]);
});

test('older delivered notices remain clickable beyond 64 failures, including after restart', async t => {
  const marker = join(await newProfile(t), 'failure-notifications');
  const f = fixture(marker);
  const notices = f.open();
  const runs = Array.from({ length: 66 }, () => randomUUID());
  for (const id of runs) {
    notices.show(id);
    f.shown.at(-1).emit('show');
    if (id !== runs[2]) f.history.push(new f.Notification(f.shown.at(-1).options));
  }
  await new Promise(resolve => setImmediate(resolve));
  f.shown[2].emit('click');
  f.history[0].emit('click');
  assert.deepEqual(f.clicks, [runs[0]]);
  f.shown[0].emit('click');
  f.shown[3].emit('click');
  f.history[2].emit('click');
  f.history[3].emit('close');
  f.shown[4].emit('click');
  assert.deepEqual(f.clicks, [runs[0], runs[3]]);
  notices.close();
  const reopened = f.open();
  await reopened.restore();
  f.history[1].emit('click');
  assert.deepEqual(f.clicks, [runs[0], runs[3], runs[1]]);
});
