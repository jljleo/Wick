import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { prepare, prepared } from '../core/home-protocol.ts';
import { openHomeStore } from '../main/home-store.ts';
import { homeDriver } from '../pi/home-driver.ts';
import { openTranscript } from '../pi/transcript.ts';
import { newProfile, usage } from './home-fixtures.mjs';

async function profile(t, prior = true) {
  const root = await newProfile(t);
  const folder = join(root, 'home');
  const pin = { selection: { providerId: 'openai', modelId: 'gpt-5.4' }, version: randomUUID() };
  let store = openHomeStore(root);
  const db = new DatabaseSync(join(root, 'home.sqlite'));
  t.after(() => { store.close(); db.close(); });
  const pi = openTranscript(folder, store.home, false);
  const accept = (text, runId) => store.accept({ text, operationId: randomUUID() }, runId, pin);
  function reopen() {
    store.close();
    store = openHomeStore(root);
  }
  function send(text, stop = false) {
    const runId = randomUUID();
    const before = pi.getLeafId() ? { kind: 'leaf', entry: pi.getLeafId() } : { kind: 'unwritten' };
    const { id } = accept(text, runId);
    db.prepare('UPDATE executions SET start_position=? WHERE id=?').run(JSON.stringify(before), runId);
    pi.appendCustomEntry('wick.delivery', { runId, id });
    const inputs = [{ id, entry: pi.appendMessage({ role: 'user', content: text, timestamp: 1 }) }];
    store.sent({ runId, kind: 'answer', inputs });
    if (stop) {
      accept('未消费的插话', runId);
      store.finish(runId, 'stopped');
      return { runId, before };
    }
    const entry = pi.appendMessage({ role: 'assistant', content: [{ type: 'text', text: 'OK' }], timestamp: 2,
      usage, api: 'openai-responses', provider: 'wick-home', model: 'gpt-5.4', stopReason: 'stop' });
    assert.ok(store.publish({ runId, inputs, entry, text: 'OK' }));
  }
  async function restart() {
    reopen();
    const driver = homeDriver(folder, assert.fail, assert.fail);
    try {
      do {
        const state = prepare.parse(store.prepare());
        const ready = prepared.parse(await driver.prepare(state));
        assert.equal(ready.restored?.runId, state.pending?.runId);
        assert.equal(ready.restored?.inputs.length, state.pending?.inputs.length);
        store.restored(ready);
      } while (store.hasPending());
      return openTranscript(folder, store.home, true);
    } finally { await driver.close(); }
  }
  if (prior) send('上轮');
  return { db, pi, accept, send, reopen, restart, history: () => store.history().items };
}

test('legacy rollback persisted before SQLite acknowledgement keeps the original bindings and branch', async t => {
  const f = await profile(t);
  const pending = f.send('停止', true);
  f.pi.branch(pending.before.entry);
  const marker = f.pi.appendCustomEntry('wick.restore', pending);
  const file = f.pi.getSessionFile();
  const original = await readFile(file);
  const refs = f.db.prepare('SELECT id,entry_id,requested FROM messages ORDER BY seq');
  const bindings = refs.all();
  const history = f.history();
  for (let i = 0; i < 2; i++) {
    const disk = await f.restart();
    assert.equal(disk.getLeafId(), marker);
    assert.deepEqual(await readFile(file), original);
    assert.deepEqual(refs.all(), bindings);
    assert.deepEqual(f.history(), history);
  }
});

test('legacy rollback on the first turn can return to the unwritten root', async t => {
  const f = await profile(t, false);
  const pending = f.send('停止', true);
  f.pi.resetLeaf();
  const marker = f.pi.appendCustomEntry('wick.restore', pending);
  await f.restart();
  const disk = await f.restart();
  assert.equal(disk.getLeafId(), marker);
  assert.deepEqual(disk.buildSessionContext().messages, []);
  assert.deepEqual(f.history().map(m => m.text), ['停止', '未消费的插话']);
});

test('legacy interruption before begin stays in history without replay after a later published turn', async t => {
  const f = await profile(t);
  const { id } = f.accept('A', randomUUID());
  f.reopen();
  f.send('B');
  const history = f.history();
  const file = f.pi.getSessionFile();
  const original = await readFile(file);
  await f.restart();
  const disk = await f.restart();
  assert.deepEqual(await readFile(file), original);
  assert.deepEqual(disk.buildSessionContext().messages.filter(m => m.role === 'user').map(m => m.content), ['上轮', 'B']);
  assert.deepEqual(f.history(), history);
  assert.equal(f.history().find(m => m.id === id).status, 'interrupted');
  assert.equal(f.db.prepare('SELECT entry_id FROM messages WHERE id=?').get(id).entry_id, null);
});

test('legacy checkpoint alone still recovers the interrupted inputs once when no rollback was written', async t => {
  const f = await profile(t);
  f.send('停止', true);
  await f.restart();
  const disk = await f.restart();
  assert.deepEqual(disk.buildSessionContext().messages.filter(m => m.role === 'user').map(m => m.content),
    ['上轮', '停止', '未消费的插话']);
  assert.equal(disk.getEntries().filter(e => e.customType === 'wick.outcome').length, 1);
});

for (const damage of ['run', 'parent', 'checkpoint', 'duplicate', 'missing checkpoint', 'binding']) {
  test('legacy rollback rejects inconsistent ' + damage + ' without rewriting the transcript', async t => {
    const f = await profile(t);
    const { runId, before } = f.send('停止', true);
    if (damage === 'missing checkpoint') f.db.prepare('UPDATE executions SET start_position=NULL WHERE id=?').run(runId);
    if (damage === 'binding') f.db.prepare('UPDATE messages SET entry_id=? WHERE run_id=? AND ordinal=1').run('wrong', runId);
    if (damage !== 'parent') f.pi.branch(before.entry);
    if (damage === 'duplicate') {
      f.pi.appendCustomEntry('wick.restore', { runId, before });
      f.pi.branch(before.entry);
    }
    f.pi.appendCustomEntry('wick.restore', {
      runId: damage === 'run' ? randomUUID() : runId,
      before: damage === 'checkpoint' ? { kind: 'empty' } : before,
    });
    const file = f.pi.getSessionFile();
    const original = await readFile(file);
    await assert.rejects(f.restart(), /recovery|stale/);
    assert.deepEqual(await readFile(file), original);
    assert.equal(f.db.prepare('SELECT restored FROM executions WHERE id=?').get(runId).restored, 0);
  });
}

test('a later current-format answer cannot excuse a corrupt unresolved run', async t => {
  const f = await profile(t);
  f.accept('A', randomUUID());
  f.reopen();
  f.send('B');
  f.db.exec('UPDATE executions SET start_position=NULL');
  const file = f.pi.getSessionFile();
  const original = await readFile(file);
  await assert.rejects(f.restart(), /recovery/);
  assert.deepEqual(await readFile(file), original);
});

test('a legacy checkpoint cannot rewind behind the last published answer', async t => {
  const f = await profile(t);
  const before = { kind: 'leaf', entry: f.pi.getLeafEntry().parentId };
  const { runId } = f.send('停止', true);
  f.db.prepare('UPDATE executions SET start_position=? WHERE id=?').run(JSON.stringify(before), runId);
  const file = f.pi.getSessionFile();
  const original = await readFile(file);
  await assert.rejects(f.restart(), /recovery/);
  assert.deepEqual(await readFile(file), original);
});

test('a damaged legacy checkpoint blocks recovery but keeps SQLite history readable', async t => {
  const f = await profile(t);
  const { runId } = f.send('停止', true);
  const history = f.history();
  f.db.prepare('UPDATE executions SET start_position=? WHERE id=?').run('{', runId);
  await assert.rejects(f.restart());
  assert.deepEqual(f.history(), history);
});

test('the main process rejects a legacy receipt for a current run with no stored checkpoint', async t => {
  const root = await newProfile(t);
  const store = openHomeStore(root);
  t.after(() => store.close());
  const runId = randomUUID();
  const { id } = store.accept({ text: '提问', operationId: randomUUID() }, runId,
    { selection: { providerId: 'openai', modelId: 'gpt-5.4' }, version: randomUUID() });
  store.finish(runId, 'stopped');
  const restored = { runId, marker: 'wrong', inputs: [{ id, entry: null }] };
  assert.equal(prepared.safeParse({ restored }).success, false);
  const forged = prepared.parse({ restored: { ...restored, legacyBefore: { kind: 'unwritten' } } });
  assert.throws(() => store.restored(forged), /recovery/);
  assert.equal(store.prepare().pending.runId, runId);
});

test('a pending current turn cannot reuse an outcome owned by another run', async t => {
  const f = await profile(t);
  const runId = randomUUID();
  const { id, text } = f.accept('A', runId);
  f.pi.appendCustomEntry('wick.delivery', { runId, id });
  f.pi.appendMessage({ role: 'user', content: text, timestamp: 3 });
  f.pi.appendCustomMessageEntry('wick.outcome', '本轮执行已中断', false, { runId: randomUUID() });
  await assert.rejects(f.restart(), /recovery/);
});
