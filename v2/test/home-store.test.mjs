import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { spawnSync } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { symlink, writeFile, readFile } from 'node:fs/promises';
import { newProfile, fixtureModel, usage } from './home-fixtures.mjs';
import { openHomeStore } from '../main/home-store.ts';

export const pin = () => ({ selection: { providerId: fixtureModel.providerId, modelId: fixtureModel.modelId }, version: randomUUID() });
const send = (store, text, runId, operationId = randomUUID()) => store.accept({ text, operationId }, runId, pin());
const req = (runId, ids) => ({
  runId, requestId: randomUUID(), inputs: ids.map((id,i) => ({ id, entry: 'pi-' + i })), kind: 'answer',
});
const answer = request => ({ runId: request.runId, entry: 'pi-final', text: '正式回答', inputs: request.inputs });

test('killing the first SQLite transaction leaves a new Home usable on the next launch', async t => {
  const profile = await newProfile(t);
  const path = join(profile, 'home.sqlite');
  const crash = spawnSync(process.execPath, ['--input-type=module', '-e', `
    import { DatabaseSync } from 'node:sqlite';
    import { openHomeStore } from ${JSON.stringify(new URL('../main/home-store.ts', import.meta.url).href)};
    const exec = DatabaseSync.prototype.exec;
    DatabaseSync.prototype.exec = function (sql) {
      if (sql === 'COMMIT') process.exit(41);
      return exec.call(this, sql);
    };
    openHomeStore(process.argv[1]);
  `, profile], { encoding: 'utf8', timeout: 5000 });
  assert.equal(crash.status, 41, crash.stderr);
  assert.equal(existsSync(path), false);
  const store = openHomeStore(profile);
  const id = store.home;
  assert.deepEqual(store.history().items, []);
  store.close();
  const reopened = openHomeStore(profile);
  assert.equal(reopened.home, id);
  reopened.close();
});

test('a separate file arriving during Home initialization is never replaced', async t => {
  const profile = await newProfile(t);
  const path = join(profile, 'home.sqlite');
  const exec = DatabaseSync.prototype.exec;
  t.mock.method(DatabaseSync.prototype, 'exec', function (sql) {
    if (sql === 'COMMIT') writeFileSync(path, '其他资料', { flag: 'wx' });
    return exec.call(this, sql);
  });
  assert.throws(() => openHomeStore(profile));
  assert.equal(await readFile(path, 'utf8'), '其他资料');
});

test('atomic publication covers all accepted input ids, keeps duplicate text, and counts actual usage once per request', async t => {
  const dir = await newProfile(t);
  const store = openHomeStore(dir);
  const runId = randomUUID(), op = randomUUID();
  const first = send(store, '同样', runId, op);
  const second = send(store, '同样', runId);
  assert.equal(store.received(op, '同样'), first.id);
  assert.throws(() => store.received(op, '改动正文'));
  assert.notEqual(first.id, second.id);
  assert.throws(() => send(store, '重叠执行', randomUUID()));
  const early = req(runId, [first.id]);
  store.sent(early);
  assert.throws(() => store.sent({ ...early, requestId: randomUUID() }), /stale/);
  assert.equal(store.publish(answer(early)), null);
  assert.throws(() => store.publish(answer(req(runId, [first.id, second.id]))));
  const actual = req(runId, [first.id, second.id]);
  store.sent(actual);
  assert.throws(() => store.sent({ ...early, requestId: randomUUID() }), /stale/);
  assert.throws(() => store.publish({ ...answer(actual), entry: '' }));
  assert.throws(() => store.publish({ ...answer(actual), text: '  ' }));
  for (const request of [early, actual, { ...actual, requestId: randomUUID(), kind: 'handoff' }]) {
    store.usage(request, usage);
    store.usage(request, usage);
  }
  const id = store.publish(answer(actual));
  assert.ok(id);
  assert.equal(store.publish(answer(actual)), null);
  const home = store.home;
  store.close();
  const next = openHomeStore(dir);
  t.after(() => next.close());
  assert.equal(next.home, home);
  const page = next.history();
  assert.deepEqual(page.items.map(m => m.text), ['同样','同样','正式回答']);
  assert.deepEqual(page.items.map(m => m.id), [first.id, second.id, id]);
  assert.equal(next.received(op, '同样'), first.id);
  assert.deepEqual(next.prepare(), { home, required: true, lastEntry: answer(actual).entry, pending: null });
  const db = new DatabaseSync(join(dir, 'home.sqlite'), { readOnly: true });
  assert.deepEqual(db.prepare('SELECT kind FROM usage_records ORDER BY rowid').all().map(r => r.kind), ['answer','answer','handoff']);
  assert.equal(db.prepare("SELECT name FROM pragma_table_info('home') WHERE name='keep_warm'").get(), undefined);
  assert.doesNotMatch(db.prepare("SELECT sql FROM sqlite_schema WHERE name='usage_records'").get().sql, /cache_warm/);
  assert.deepEqual(db.prepare('SELECT covered FROM executions').get().covered, 2);
  assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
  db.close();
});

test('recent provider details stay in memory while SQLite and restarted readers keep compatible errors', async t => {
  const dir = await newProfile(t);
  const store = openHomeStore(dir);
  const cases = [
    ['missing-session', 'model'], ['bad-request', 'model'], ['model-not-found', 'model'],
    ['service-error', 'offline'], ['quota', 'limited'], ['rate-limit', 'limited'],
    ['denied', 'denied'], ['offline', 'offline'], ['limited', 'limited'], ['model', 'model'],
  ];
  for (const [detail] of cases) {
    const id = randomUUID();
    send(store, '第一次', id);
    send(store, '补充', id);
    assert.equal(store.finish(id, 'failed', detail), true);
    assert.equal(store.finish(id, 'failed', detail === 'quota' ? 'missing-session' : 'quota'), false);
  }
  assert.deepEqual(store.history().items.map(m => m.error), cases.flatMap(([detail]) => [detail, detail]));
  store.close();
  const db = new DatabaseSync(join(dir, 'home.sqlite'), { readOnly: true });
  t.after(() => db.close());
  assert.deepEqual(db.prepare('SELECT error FROM executions ORDER BY rowid').all().map(r => r.error), cases.map(([, code]) => code));
  const reopened = openHomeStore(dir);
  t.after(() => reopened.close());
  assert.deepEqual(reopened.history().items.map(m => m.error), cases.flatMap(([, code]) => [code, code]));
});

test('only the last 40 successfully recorded diagnoses retain detail across history pages', async t => {
  const store = openHomeStore(await newProfile(t));
  t.after(() => store.close());
  for (let i = 0; i < 41; i++) {
    const id = randomUUID();
    send(store, '测试', id);
    assert.equal(store.finish(id, 'failed', 'quota'), true);
  }
  assert.equal(store.finish(randomUUID(), 'failed', 'missing-session'), false);
  const recent = store.history();
  assert.deepEqual(recent.items.map(m => m.error), Array(40).fill('quota'));
  assert.deepEqual(store.history(recent.items[0].seq).items.map(m => m.error), ['limited']);
});

test('a failed write rolls back both sides of publication and blocks invalid input associations', async t => {
  const dir = await newProfile(t);
  const store = openHomeStore(dir);
  t.after(() => store.close());
  const reader = new DatabaseSync(join(dir, 'home.sqlite'));
  t.after(() => reader.close());
  const runId = randomUUID();
  const first = send(store, '测试', runId);
  const actual = req(runId, [first.id]);
  assert.throws(() => store.sent(req(runId, [randomUUID()])));
  store.sent(actual);
  assert.throws(() => store.publish({ ...answer(actual), entry: actual.inputs[0].entry }), /UNIQUE/);
  assert.equal(reader.prepare('SELECT covered FROM executions').get().covered, 0);
  reader.exec("BEGIN EXCLUSIVE");
  assert.throws(() => store.publish(answer(actual)));
  reader.exec("ROLLBACK");
  assert.equal(store.history().items.length, 1);
  assert.equal(store.history().items[0].status, 'running');
  assert.equal(reader.prepare('SELECT covered FROM executions').get().covered, 0);
  assert.ok(store.publish(answer(actual)));
});

test('separate preferences survive a reopen, unknown and linked databases remain untouched', async t => {
  const root = await newProfile(t);
  const a = openHomeStore(root);
  assert.deepEqual(a.preferences(), { voice: true, captions: false, inputCaptions: false, voiceKey: 'left_option' });
  a.preference('voice', false);
  a.preference('captions', true);
  a.close();
  const b = openHomeStore(root);
  assert.deepEqual(b.preferences(), { voice: false, captions: true, inputCaptions: false, voiceKey: 'left_option' });
  b.close();
  const linked = await newProfile(t);
  await symlink(join(root, 'home.sqlite'), join(linked, 'home.sqlite'));
  assert.throws(() => openHomeStore(linked));
  const old = await newProfile(t);
  const file = join(old, 'home.sqlite');
  await writeFile(file, '保留旧资料');
  assert.throws(() => openHomeStore(old));
  assert.equal(await readFile(file, 'utf8'), '保留旧资料');
});

test('prepare scales without per-turn SQLite queries and preserves multi-input recovery order', async t => {
  const dir = await newProfile(t);
  const store = openHomeStore(dir);
  t.after(() => store.close());
  for (let i = 0; i < 40; i++) {
    const runId = randomUUID();
    const first = send(store, '主问题 ' + i, runId);
    const second = i % 3 === 0 ? send(store, '补充 ' + i, runId) : null;
    const inputs = second
      ? [{ id: first.id, entry: 'u1-' + i }, { id: second.id, entry: 'u2-' + i }]
      : [{ id: first.id, entry: 'u1-' + i }];
    store.sent({ runId, requestId: randomUUID(), kind: 'answer', inputs });
    const ans = { runId, entry: 'a-' + i, text: '回答 ' + i, inputs };
    store.publish(ans);
    assert.ok(store.answer(store.history().items.at(-1).id) === ans.text);
  }
  const runId = randomUUID();
  const inputs = ['原问题', '相同', '相同'].map(text => send(store, text, runId)).map(({ id, text }) => ({ id, text }));
  store.finish(runId, 'stopped');
  let preparedCount = 0;
  const origPrepare = DatabaseSync.prototype.prepare;
  t.mock.method(DatabaseSync.prototype, 'prepare', function (...args) {
    preparedCount++;
    return origPrepare.apply(this, args);
  });
  const state = store.prepare();
  assert.deepEqual(state, { home: store.home, lastEntry: 'a-39', required: true, pending: { runId, status: 'stopped', inputs } });
  assert.ok(preparedCount <= 6, `expected bounded prepare statements, got ${preparedCount}`);
});

test('admission returns the durable message sequence without a post-commit lookup or changing recovery', async t => {
  const store = openHomeStore(await newProfile(t));
  t.after(() => store.close());
  const run = randomUUID();
  const first = send(store, '第一条', run);
  const second = send(store, '第二条', run);
  assert.deepEqual([first.seq, second.seq], store.history().items.map(m => m.seq));
  store.finish(run, 'stopped');
  assert.deepEqual(store.prepare().pending.inputs, [first, second].map(({ id, text }) => ({ id, text })));
});

test('input captions upgrade only version 1, preserving legacy readers and interrupted Home recovery', async t => {
  const root = await newProfile(t);
  const old = openHomeStore(root);
  const runId = randomUUID();
  const { id } = send(old, '待恢复', runId);
  old.preference('voice', false);
  old.preference('captions', true);
  old.close();
  const db = new DatabaseSync(join(root, 'home.sqlite'));
  t.after(() => db.close());
  const column = () => db.prepare("SELECT name FROM pragma_table_info('home') WHERE name='input_captions'").get();
  if (column()) db.exec('ALTER TABLE home DROP COLUMN input_captions');
  db.exec('PRAGMA user_version=2');
  assert.throws(() => openHomeStore(root), /storage/);
  assert.equal(column(), undefined);
  assert.equal(db.prepare('SELECT status FROM executions').get().status, 'running');
  db.exec('PRAGMA user_version=1');
  const upgraded = openHomeStore(root);
  assert.deepEqual(upgraded.preferences(), { voice: false, captions: true, inputCaptions: false, voiceKey: 'left_option' });
  assert.equal(upgraded.home, old.home);
  assert.equal(upgraded.original(id), '待恢复');
  assert.equal(upgraded.prepare().pending.runId, runId);
  upgraded.preference('inputCaptions', true);
  upgraded.close();
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, 1);
  assert.deepEqual({ ...db.prepare('SELECT voice,captions FROM home').get() }, { voice: 0, captions: 1 });
  const reopened = openHomeStore(root);
  t.after(() => reopened.close());
  assert.deepEqual(reopened.preferences(), { voice: false, captions: true, inputCaptions: true, voiceKey: 'left_option' });
  assert.equal(reopened.history().items[0].status, 'interrupted');
});

test('voice key upgrades v1 once, preserves switches, rejects invalid writes and tolerates corrupt disk values', async t => {
  const root = await newProfile(t);
  const original = openHomeStore(root);
  original.preference('inputCaptions', true);
  original.close();
  const db = new DatabaseSync(join(root, 'home.sqlite'));
  t.after(() => db.close());
  const column = () => db.prepare("SELECT * FROM pragma_table_info('home') WHERE name='voice_key'").get();
  if (column()) db.exec('ALTER TABLE home DROP COLUMN voice_key');
  db.exec('PRAGMA user_version=2');
  assert.throws(() => openHomeStore(root), /storage/);
  assert.equal(column(), undefined);
  db.exec('PRAGMA user_version=1');
  const upgraded = openHomeStore(root);
  assert.equal(upgraded.preferences().voiceKey, 'left_option');
  assert.equal(column().type, 'TEXT');
  assert.equal(column().notnull, 1);
  assert.equal(column().dflt_value, "'left_option'");
  upgraded.setVoiceKey('Control+Shift+V');
  assert.throws(() => upgraded.setVoiceKey('Command+Q'));
  upgraded.close();
  const reopened = openHomeStore(root);
  t.after(() => reopened.close());
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, 1);
  assert.equal(reopened.home, original.home);
  assert.deepEqual(reopened.preferences(), { voice: true, captions: false, inputCaptions: true, voiceKey: 'Control+Shift+V' });
  db.exec("UPDATE home SET voice_key='Command+Q'");
  assert.deepEqual(reopened.preferences(), { voice: true, captions: false, inputCaptions: true, voiceKey: 'left_option' });
  reopened.setVoiceKey('right_option');
  assert.equal(reopened.preferences().voiceKey, 'right_option');
});

test('保存纯修饰键并重开 Home，左右键与输入字幕偏好独立保留', async t => {
  const root = await newProfile(t);
  const home = openHomeStore(root);
  home.preference('inputCaptions', true);
  home.setVoiceKey('right_control+left_option');
  assert.throws(() => home.setVoiceKey('left_option+left_option'));
  home.close();
  const reopened = openHomeStore(root);
  t.after(() => reopened.close());
  assert.equal(reopened.preferences().voiceKey, 'right_control+left_option');
  assert.equal(reopened.preferences().inputCaptions, true);
});
