import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { SessionManager } from '@earendil-works/pi-coding-agent';
import { openTranscript, position, recoverBranch } from '../pi/transcript.ts';

async function profile(t) {
  const root = await mkdtemp(join(tmpdir(), 'wick-pi-home-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(join(root, 'AGENTS.md'), 'PROJECT_SENTINEL');
  return root;
}

for (const where of ['first', 'ordinary', 'previous summary', 'new summary']) {
  test('reopening the Home after rollback preserves the exact active branch: ' + where, async t => {
    const root = await profile(t);
    const home = randomUUID();
    const manager = SessionManager.create(root, root, { id: home });
    const runId = randomUUID();
    const ask = text => manager.appendMessage({ role: 'user', content: text, timestamp: Date.now() });
    if (where !== 'first') ask('保留这条');
    if (where === 'previous summary') manager.appendCompaction('旧摘要', null, 100);
    const before = manager.buildSessionContext().messages;
    const beforeRun = { runId, before: position(manager) };
    manager.appendCustomEntry('wick.delivery', { runId, id: randomUUID() });
    const excluded = ask('PRIVATE_ABORTED');
    if (where === 'new summary') manager.appendCompaction('PRIVATE_ABORTED', null, 100);
    const marker = recoverBranch(manager, beforeRun);
    const file = manager.getSessionFile();
    const reopened = openTranscript(root, home, true);
    assert.equal(recoverBranch(reopened, beforeRun), marker);
    assert.equal(reopened.getEntries().filter(e => e.customType === 'wick.restore').length, 1);
    assert.deepEqual(reopened.buildSessionContext().messages, before);
    assert.equal(reopened.getSessionId(), home);
    assert.ok(reopened.getEntry(excluded));
    assert.ok((await readFile(file, 'utf8')).includes('PRIVATE_ABORTED'));
  });
}

import { fixtureModel, input, reply, until } from './home-fixtures.mjs';
import { startSession } from '../pi/home-session.ts';

test('real AgentSession delivers slash text, ordered duplicate steering and no environmental instructions', async t => {
  const root = await profile(t);
  const requests = [];
  const gate = Promise.withResolvers();
  const manager = openTranscript(root, randomUUID(), false);
  const session = await startSession(manager, randomUUID(), fixtureModel, async request => {
    requests.push(request);
    return requests.length === 1 ? gate.promise : reply('按最后一条处理');
  });
  t.after(() => session.close());
  assert.equal(session.agent.autoRetryEnabled, false);
  assert.equal(session.agent.autoCompactionEnabled, false);
  assert.equal(session.agent.steeringMode, 'all');
  assert.deepEqual(session.agent.getActiveToolNames(), []);
  const asks = ['/skill:project 你好', '/login', '苹果', '苹果'].map(input);
  const first = session.prompt(asks[0]);
  await until(() => requests.length, '首问没有送达');
  for (const ask of asks.slice(1)) await session.steer(ask);
  gate.resolve(reply('中间候选'));
  await first;
  const receipt = session.answer();
  assert.equal(receipt.text, '按最后一条处理');
  assert.deepEqual(receipt.inputs.map(x => x.id), asks.map(x => x.id));
  assert.equal(new Set(receipt.inputs.map(x => x.entry)).size, asks.length);
  assert.equal(requests.length, 2);
  assert.deepEqual(requests[1].messages.map(m => m.text), [asks[0].text, '中间候选', '/login', '苹果', '苹果']);
  assert.equal(requests[1].inputs.length, 4);
  assert.doesNotMatch(JSON.stringify(requests), /PROJECT_SENTINEL|\/Users\/|\/private\/|tools|apiKey/);
  assert.equal(session.agent.cacheWarmingStatus.state, 'inactive');
});

test('abort during preflight and after the first request cannot send, publish or leak into a reopened session', async t => {
  for (const phase of ['before', 'streaming']) {
    const root = await profile(t);
    const home = randomUUID();
    const runId = randomUUID();
    const manager = openTranscript(root, home, false);
    const before = position(manager);
    const requests = [];
    const gate = Promise.withResolvers();
    const turn = await startSession(manager, runId, fixtureModel, async (request, signal) => {
      requests.push(request);
      signal.addEventListener('abort', () => gate.resolve(reply('LATE')), { once: true });
      return gate.promise;
    });
    const first = turn.prompt(input('PRIVATE_ABORTED')).catch(() => {});
    if (phase === 'streaming') {
      await until(() => requests.length);
      await turn.steer(input('LATE_STEER'));
    }
    const closing = turn.close();
    gate.resolve(reply('LATE'));
    await Promise.all([first, closing]);
    assert.equal(requests.length, phase === 'before' ? 0 : 1);
    assert.throws(() => turn.answer());
    const after = openTranscript(root, home, false);
    recoverBranch(after, { runId, before });
    const next = await startSession(openTranscript(root, home, false), randomUUID(), fixtureModel, async request => {
      assert.deepEqual(request.messages, [{ role: 'user', text: '下一轮' }]);
      return reply();
    });
    await next.prompt(input('下一轮'));
    assert.equal(next.answer().text, '完成');
    await next.close();
  }
});

test('abort waits for a queued steer before clearing it and excludes late results', async t => {
  const root = await profile(t);
  const home = randomUUID();
  const manager = openTranscript(root, home, false);
  const runId = randomUUID();
  const before = position(manager);
  const seen = [];
  const released = Promise.withResolvers();
  const paused = Promise.withResolvers();
  const s = await startSession(manager, runId, fixtureModel, async request => {
    seen.push(request);
    return released.promise;
  });
  const original = s.agent.steer.bind(s.agent);
  t.mock.method(s.agent, 'steer', async (...args) => { await paused.promise; return original(...args); });
  const prompt = s.prompt(input('中断执行'));
  await until(() => seen.length);
  const steer = s.steer(input('迟到插话'));
  const closing = s.close();
  released.resolve(reply('不可发布'));
  paused.resolve();
  await Promise.all([closing, prompt, steer]);
  assert.equal(seen.length, 1);
  assert.equal(s.agent.pendingMessageCount, 0);
  const disk = openTranscript(root, home, true);
  recoverBranch(disk, { runId, before });
  const next = await startSession(disk, randomUUID(), fixtureModel, async req => { seen.push(req); return reply(); });
  await next.prompt(input('新问题'));
  await next.close();
  assert.deepEqual(seen[1].messages, [{ role: 'user', text: '新问题' }]);
});

test('persisted Home rejects missing, mismatched and damaged files without rewriting them', async t => {
  const root = await profile(t);
  const home = randomUUID();
  assert.throws(() => openTranscript(root, home, true));
  const m = openTranscript(root, home, false);
  m.appendMessage({ role: 'user', content: '记录', timestamp: Date.now() });
  assert.throws(() => openTranscript(root, randomUUID(), false));
  const file = m.getSessionFile();
  const saved = await readFile(file, 'utf8');
  for (const damaged of [saved + '{', saved + 'bad\n', saved.replace(home, randomUUID()), saved.replace(root, '/tmp')]) {
    await writeFile(file, damaged);
    assert.throws(() => openTranscript(root, home, true));
    assert.equal(await readFile(file, 'utf8'), damaged);
  }
});
