import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, readdir, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { homeFixture } from './home-host-fixture.mjs';
import { newProfile, until } from './home-fixtures.mjs';
import { openHomeStore } from '../main/home-store.ts';
import { homeDriver } from '../pi/home-driver.ts';
import { diskAnswer, openTranscript, position, recoverBranch } from '../pi/transcript.ts';
import { SessionManager } from '@earendil-works/pi-coding-agent';

async function next(f, question = '新问题') {
  const count = f.published.length;
  f.send(question);
  await until(() => f.published.length === count + 1 || f.app.state().blocked);
  assert.equal(f.app.state().blocked, null);
  return JSON.stringify(f.payloads.at(-1));
}

test('multiple supplements before one checkpoint and after model switch have one final publication', async t => {
  const f = await homeFixture(t);
  f.service.hold = 'inference';
  f.send('找电脑');
  await until(() => f.service.release);
  await f.models.run(1, { type: 'select', selection: { providerId: 'openai', modelId: 'gpt-4.1' } });
  const ids = ['预算五千', '只要苹果', '只要苹果', '先别停'].map(text => f.send(text));
  assert.equal(new Set(ids).size, 4);
  f.service.hold = undefined;
  f.service.release();
  await until(() => f.published.length);
  assert.deepEqual(f.rows().map(m => m.text), ['找电脑', '预算五千', '只要苹果', '只要苹果', '先别停', 'OK']);
  assert.deepEqual(f.payloads.map(p => p.model), ['gpt-5.4', 'gpt-5.4']);
  assert.match(JSON.stringify(f.payloads[1]), /预算五千.*只要苹果.*只要苹果.*先别停/);
  await next(f);
  assert.equal(f.payloads.at(-1).model, 'gpt-4.1');
});

test('steering in the idle/publication gap excludes the stale candidate in UI but keeps it in successful Pi context', async t => {
  const f = await homeFixture(t);
  f.service.text = 'CANDIDATE_ONLY';
  f.defer = true;
  f.send('问');
  await until(() => f.held);
  const old = f.held;
  f.service.text = '最终';
  f.defer = false;
  f.send('补充');
  f.events.event(old);
  assert.equal(f.published.length, 0);
  await until(() => f.published.length);
  assert.deepEqual(f.rows().map(m => m.text), ['问', '补充', '最终']);
  await f.quit();
  await f.start();
  assert.match(await next(f), /问.*CANDIDATE_ONLY.*补充.*最终/);
  assert.doesNotMatch(JSON.stringify(f.rows()), /CANDIDATE_ONLY/);
});

for (const action of ['stop', 'quit', 'fail', 'lost']) {
  test('unpublished input never returns after ' + action + ', before or after restart', async t => {
    const f = await homeFixture(t);
    await next(f, '保留前文');
    if (action === 'fail') f.service.fault.inference = 503;
    f.service.hold = 'inference';
    f.send('ABORTED_ONLY');
    f.send('STEER_ONLY');
    const id = f.app.state().running;
    await until(() => f.service.release);
    f.service.hold = undefined;
    const calls = f.service.count('inference');
    if (action === 'stop') f.app.stop(id);
    if (action === 'lost') {
      const teardown = f.driver.close();
      f.service.release();
      await teardown;
      f.events.lost();
    }
    const quit = action === 'quit' ? f.quit() : undefined;
    f.service.release();
    if (quit) { await quit; await f.start(); }
    await until(() => f.app.state().running === null);
    await f.app.ready();
    assert.equal(f.app.state().blocked, null);
    assert.equal(f.service.count('inference'), calls);
    assert.equal(f.published.length, 1);
    assert.equal(f.rows().at(-1).status, action === 'lost' ? 'interrupted' : action === 'fail' ? 'failed' : 'stopped');
    delete f.service.fault.inference;
    for (let repeat = 0; repeat < 2; repeat++) {
      const payload = await next(f);
      assert.match(payload, /保留前文/);
      assert.doesNotMatch(payload, /ABORTED_ONLY|STEER_ONLY/);
      await f.quit();
      await f.start();
    }
    const replay = await next(f, 'ABORTED_ONLY');
    assert.equal(replay.split('ABORTED_ONLY').length, 2);
    assert.equal(f.rows().filter(m => m.text === 'ABORTED_ONLY').length, 2);
  });
}

test('stale callback after stop and subsequent execution cannot publish or change the current execution', async t => {
  const f = await homeFixture(t);
  f.defer = true;
  f.send('未公开');
  await until(() => f.held);
  const old = f.held;
  f.app.stop(f.app.state().running);
  f.held = undefined;
  f.send('新执行');
  const current = f.app.state().running;
  f.events.event(old);
  f.events.event({ type: 'failure', runId: old.answer.runId, error: 'model' });
  assert.equal(f.app.state().running, current);
  await until(() => f.held);
  f.events.event(f.held);
  assert.deepEqual(f.rows().map(m => m.status), ['stopped', 'completed', 'completed']);
  assert.equal(f.published.length, 1);
  assert.doesNotMatch(JSON.stringify(f.payloads.at(-1)), /未公开/);
});

test('an invalid checkpoint inside the rejected input cannot resurrect its own branch', async t => {
  const root = await newProfile(t);
  const m = openTranscript(root, randomUUID(), false);
  const runId = randomUUID();
  m.appendCustomEntry('wick.delivery', { runId, id: randomUUID() });
  m.appendMessage({ role: 'user', content: 'ABORTED_ONLY', timestamp: 1 });
  const bad = position(m);
  assert.throws(() => recoverBranch(m, { runId, before: bad }), /recovery/);
});

test('an unreadable JSONL or missing final entry blocks generation and preserves the SQLite conversation', async t => {
  const f = await homeFixture(t);
  await next(f);
  await f.quit();
  const folder = join(f.root, 'home');
  const file = join(folder, (await readdir(folder)).find(x => x.endsWith('.jsonl')));
  const raw = await readFile(file, 'utf8');
  await writeFile(file, raw.trimEnd().split('\n').slice(0, -1).join('\n') + '\n');
  await f.start();
  assert.equal(f.app.state().blocked, 'recovery');
  assert.equal(f.rows().length, 2);
  assert.throws(() => f.send('不允许'), /recovery/);
  assert.equal(f.payloads.length, 1);
});

for (const cut of ['accepted', 'before file', 'first steer', 'second steer', 'stopped', 'failed', 'after marker']) {
  test('double recovery around crash point: ' + cut, async t => {
    const root = await newProfile(t);
    const folder = join(root, 'home');
    const runId = randomUUID();
    const pin = { selection: { providerId: 'openai', modelId: 'gpt-5.4' }, version: randomUUID() };
    let store = openHomeStore(root);
    const home = store.home;
    const inputs = ['中断', '相同', '相同'].map(text => store.accept({ text, operationId: randomUUID() }, runId, pin));
    const manager = openTranscript(folder, home, false);
    const before = position(manager);
    if (cut !== 'accepted') store.begin(runId, before);
    const written = ['accepted','before file'].includes(cut) ? 0 : cut === 'first steer' ? 2 : 3;
    for (let i = 0; i < written; i++) {
      manager.appendCustomEntry('wick.delivery', { runId, id: inputs[i].id });
      manager.appendMessage({ role: 'user', content: inputs[i].text, timestamp: 1 });
    }
    if (cut === 'failed') store.finish(runId, 'failed', 'offline');
    if (cut === 'stopped' || cut === 'after marker') store.finish(runId, 'stopped');
    if (cut === 'after marker') recoverBranch(manager, { runId, before });
    store.close();
    for (let reopen = 0; reopen < 2; reopen++) {
      store = openHomeStore(root);
      assert.equal(store.home, home);
      const driver = homeDriver(folder, () => assert.fail('unexpected model request'), () => assert.fail('unexpected event'));
      const ready = await driver.prepare(store.prepare());
      store.restored(ready);
      assert.deepEqual(store.prepare().pending, []);
      const status = ['stopped','after marker'].includes(cut) ? 'stopped' : cut === 'failed' ? 'failed' : 'interrupted';
      assert.deepEqual(store.history().items.map(m => m.status), [status,status,status]);
      await driver.close();
      store.close();
    }
    const read = new DatabaseSync(join(root, 'home.sqlite'), { readOnly: true });
    const ids = read.prepare('SELECT entry_id AS entry FROM messages WHERE entry_id IS NOT NULL').all();
    read.close();
    assert.equal(new Set(ids.map(i => i.entry)).size, written);
    const disk = openTranscript(folder, home, written > 0);
    assert.equal(disk.getEntries().filter(e => e.customType === 'wick.restore').length, written ? 1 : 0);
    assert.deepEqual(disk.buildSessionContext().messages, []);
  });
}

test('the host checks the persisted final assistant id before committing a delayed candidate', async t => {
  const f = await homeFixture(t);
  f.defer = true;
  f.send('验证发布边界');
  await until(() => f.held);
  f.events.event({ ...f.held, answer: { ...f.held.answer, entry: 'missing' } });
  assert.deepEqual(f.published, []);
  assert.equal(f.rows().length, 1);
  assert.equal(f.rows()[0].status, 'failed');
});

test('normal exit before first delivery and after Pi completion both keep stop intent on two restarts', async t => {
  for (const phase of ['before', 'candidate']) {
    const f = await homeFixture(t);
    f.defer = true;
    f.send('STOPPED_FIRST');
    if (phase === 'candidate') await until(() => f.held);
    await f.quit();
    f.defer = false;
    for (let i = 0; i < 2; i++) {
      await f.start();
      assert.equal(f.rows()[0].status, 'stopped');
      assert.equal(f.published.length, 0);
      assert.equal(f.service.count('inference'), phase === 'before' ? 0 : 1);
      if (i === 0) await f.quit();
    }
    assert.doesNotMatch(await next(f), /STOPPED_FIRST/);
    await f.quit();
  }
});

for (const damage of ['removed', 'altered']) {
  test('the first send after idle startup must recheck the ' + damage + ' session before writing or sending', async t => {
    const f = await homeFixture(t);
    await next(f, '保留原回答');
    await f.quit();
    await f.start();
    const folder = join(f.root, 'home');
    const path = join(folder, (await readdir(folder)).find(x => x.endsWith('.jsonl')));
    const original = await readFile(path, 'utf8');
    const altered = original.replace('保留原回答', '异常的原文');
    if (damage === 'removed') await rename(path, path + '.copy');
    else await writeFile(path, altered);
    f.send('不可外发');
    await until(() => !f.app.state().running);
    await f.app.ready();
    assert.equal(f.payloads.length, 1);
    assert.equal(f.app.state().blocked, 'recovery');
    assert.equal(f.rows()[0].text, '保留原回答');
    assert.equal(f.published.length, 1);
    if (damage === 'removed') await assert.rejects(readFile(path), { code: 'ENOENT' });
    else assert.equal(await readFile(path, 'utf8'), altered);
  });
}

test('a candidate before the final answer must have a distinct user supplement after it', async t => {
  const f = await homeFixture(t);
  await next(f, '只有一个问题');
  await f.quit();
  const folder = join(f.root, 'home');
  const path = join(folder, (await readdir(folder)).find(x => x.endsWith('.jsonl')));
  const rows = (await readFile(path, 'utf8')).trimEnd().split('\n');
  const final = JSON.parse(rows.pop());
  assert.equal(final.message.role, 'assistant');
  const inserted = { ...final, id: 'altered', message: { ...final.message, content: [{ type: 'text', text: 'EXTRA' }] } };
  rows.push(JSON.stringify(inserted), JSON.stringify({ ...final, parentId: inserted.id }));
  await writeFile(path, rows.join('\n') + '\n');
  await f.start();
  assert.equal(f.app.state().blocked, 'recovery');
  assert.equal(f.rows()[0].text, '只有一个问题');
  assert.equal(f.payloads.length, 1);
});

for (const bad of ['orphan input', 'altered user text', 'extra candidate', 'orphan on live file']) {
  test('damaged active branch cannot silently extend a verified answer: ' + bad, async t => {
    const f = await homeFixture(t);
    await next(f, '核对原文');
    if (bad !== 'orphan on live file') await f.quit();
    const folder = join(f.root, 'home');
    const file = join(folder, (await readdir(folder)).find(x => x.endsWith('.jsonl')));
    const raw = await readFile(file, 'utf8');
    const last = JSON.parse(raw.trimEnd().split('\n').at(-1));
    const extra = { ...last, parentId: last.id, id: 'tampered', message: bad === 'extra candidate' ? last.message :
      { role: 'user', content: 'ORPHAN', timestamp: 2 } };
    await writeFile(file, bad === 'altered user text' ? raw.replace('核对原文', 'ORPHAN') : raw + JSON.stringify(extra) + '\n');
    if (bad === 'orphan on live file') { f.send('新问题'); await f.app.ready(); }
    else await f.start();
    assert.equal(f.app.state().blocked, 'recovery');
    assert.equal(f.rows()[0].text, '核对原文');
    assert.equal(f.payloads.length, 1);
  });
}

for (const fault of ['in_progress', 'queued', 'pause_turn', 'incomplete-message', 'incomplete-item']) {
  test('provider has not finished even when Pi reports stop: ' + fault, async t => {
    const f = await homeFixture(t, fault === 'pause_turn'
      ? { providerId: 'anthropic', modelId: 'claude-sonnet-4-6', thinkingLevel: 'off' } : undefined);
    f.service.fault.inference = fault;
    f.service.text = '这不是最终回答';
    f.send('未完成样本');
    await until(() => f.app.state().running === null);
    await f.app.ready();
    assert.deepEqual(f.published, []);
    assert.equal(f.rows()[0].status, 'failed');
    assert.deepEqual(f.completedCalls, [{ kind: 'answer', ok: false }]);
    const db = new DatabaseSync(join(f.root, 'home.sqlite'), { readOnly: true });
    try {
      const saved = db.prepare('SELECT usage FROM usage_records').all();
      assert.equal(saved.length, 1);
      assert.equal(JSON.parse(saved[0].usage).input, 123);
    } finally { db.close(); }
    delete f.service.fault.inference;
    f.service.text = '新的回答';
    assert.doesNotMatch(await next(f), /未完成样本|这不是最终回答/);
  });
}

for (const fault of ['empty','truncated','incomplete','thinking-only','offline',503]) {
  test('invalid candidate never reaches publication or triggers extra inference with queued input: ' + fault, async t => {
    const f = await homeFixture(t);
    f.service.hold = 'inference';
    f.service.fault.inference = fault;
    f.send('未发布');
    await until(() => f.service.release);
    f.send('未消费');
    f.service.hold = undefined;
    f.service.release();
    await until(() => f.app.state().running === null);
    await f.app.ready();
    assert.deepEqual(f.published, []);
    assert.equal(f.payloads.length, 1);
    assert.deepEqual(f.rows().map(m => m.status), ['failed','failed']);
    assert.ok(f.rows()[0].error);
    delete f.service.fault.inference;
    assert.doesNotMatch(await next(f), /未发布|未消费/);
  });
}

test('a Home process lost during prepare is replaced once, revalidates disk and never resumes the pending question', async t => {
  const f = await homeFixture(t);
  await next(f, '上一轮已完成');
  const old = f.driver;
  t.mock.method(old, 'prepare', async () => {
    await old.close();
    f.events.lost();
    throw new Error('interrupted');
  });
  f.send('准备时中断');
  await f.app.ready();
  assert.equal(f.rows().at(-1).status, 'interrupted');
  assert.equal(f.app.state().blocked, null);
  assert.notEqual(f.driver, old);
  assert.equal(f.payloads.length, 1);
  const payload = await next(f);
  assert.match(payload, /上一轮已完成/);
  assert.doesNotMatch(payload, /准备时中断/);
});

test('input accepted at the exact idle notification is pumped once even if the previous pump has not returned', async t => {
  const f = await homeFixture(t);
  const report = f.events.event;
  let added = false;
  t.mock.method(f.events, 'event', message => {
    if (message.type === 'answer' && !added) {
      added = true;
      f.service.text = '包含新条件';
      f.send('精确时隙补充');
    }
    report(message);
  });
  f.send('测试空闲切换');
  await until(() => f.published.length === 1);
  assert.deepEqual(f.rows().map(row => row.text), ['测试空闲切换', '精确时隙补充', '包含新条件']);
  assert.equal(f.payloads.length, 2);
  assert.equal(JSON.stringify(f.payloads[1]).split('精确时隙补充').length, 2);
});

test('diskAnswer verifies persisted tail entries without reopening the full transcript and still rejects disk tampering', async t => {
  const root = await newProfile(t);
  const home = randomUUID();
  const manager = openTranscript(root, home, false);
  for (let i = 0; i < 60; i++) {
    const pastRun = randomUUID();
    manager.appendCustomEntry('wick.delivery', { runId: pastRun, id: randomUUID() });
    manager.appendMessage({ role: 'user', content: '历史提问 ' + i, timestamp: 1 });
    manager.appendMessage({
      role: 'assistant', content: [{ type: 'text', text: '历史回答 ' + i + '。'.repeat(20) }],
      api: 'openai-responses', provider: 'wick-home', model: 'gpt-5.4', timestamp: 2, stopReason: 'stop',
      usage: { input: 10, output: 20, cacheRead: 0, cacheWrite: 0, totalTokens: 30, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
    });
  }
  const runId = randomUUID();
  const id1 = randomUUID(), id2 = randomUUID();
  manager.appendCustomEntry('wick.delivery', { runId, id: id1 });
  const u1 = manager.appendMessage({ role: 'user', content: '第一问', timestamp: 1 });
  manager.appendCustomEntry('wick.delivery', { runId, id: id2 });
  const u2 = manager.appendMessage({ role: 'user', content: '追问', timestamp: 1 });
  const ans = manager.appendMessage({
    role: 'assistant', content: [{ type: 'text', text: '最终结论。' }],
    api: 'openai-responses', provider: 'wick-home', model: 'gpt-5.4', timestamp: 2, stopReason: 'stop',
    usage: { input: 10, output: 20, cacheRead: 0, cacheWrite: 0, totalTokens: 30, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
  });

  let fullOpens = 0;
  const origOpen = SessionManager.open;
  t.mock.method(SessionManager, 'open', function (...args) {
    fullOpens++;
    return origOpen.apply(this, args);
  });

  const pub = diskAnswer(manager, runId);
  assert.deepEqual(pub, { runId, entry: ans, text: '最终结论。', inputs: [{ id: id1, entry: u1 }, { id: id2, entry: u2 }] });
  assert.equal(fullOpens, 0);

  const file = join(root, (await readdir(root)).find(x => x.endsWith('.jsonl')));
  const raw = await readFile(file, 'utf8');
  await writeFile(file, raw.slice(0, -1));
  assert.throws(() => diskAnswer(manager, runId), /recovery/);
  await writeFile(file, raw.trimEnd().split('\n').slice(0, -1).join('\n') + '\n');
  assert.throws(() => diskAnswer(manager, runId), /recovery/);
  await writeFile(file, raw.replace('第一问', '被篡改的问题'));
  assert.throws(() => diskAnswer(manager, runId), /recovery/);

  const turn1Root = await newProfile(t);
  const turn1Home = randomUUID();
  const m1 = openTranscript(turn1Root, turn1Home, false);
  const r1 = randomUUID();
  m1.appendCustomEntry('wick.delivery', { runId: r1, id: randomUUID() });
  m1.appendMessage({ role: 'user', content: '首轮问题', timestamp: 1 });
  m1.appendMessage({
    role: 'assistant', content: [{ type: 'text', text: '首轮回答' }],
    api: 'openai-responses', provider: 'wick-home', model: 'gpt-5.4', timestamp: 2, stopReason: 'stop',
    usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
  });
  const f1 = join(turn1Root, (await readdir(turn1Root)).find(x => x.endsWith('.jsonl')));
  const lines1 = (await readFile(f1, 'utf8')).split('\n');
  lines1[0] = '{CORRUPT_HEADER';
  await writeFile(f1, lines1.join('\n'));
  assert.throws(() => diskAnswer(m1, r1), /recovery/);
});
