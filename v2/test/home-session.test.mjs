import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { SessionManager } from '@earendil-works/pi-coding-agent';
import { modelRequest } from '../core/home-protocol.ts';
import { openTranscript, recoverInputs } from '../pi/transcript.ts';

async function profile(t) {
  const root = await mkdtemp(join(tmpdir(), 'wick-pi-home-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(join(root, 'AGENTS.md'), 'PROJECT_SENTINEL');
  return root;
}

for (const where of ['first', 'ordinary', 'previous summary', 'new summary']) {
  test('reopening the Home preserves one outcome and retains the accepted input: ' + where, async t => {
    const root = await profile(t);
    const home = randomUUID();
    const manager = SessionManager.create(root, root, { id: home });
    const runId = randomUUID();
    const ask = text => manager.appendMessage({ role: 'user', content: text, timestamp: Date.now() });
    if (where !== 'first') ask('保留这条');
    if (where === 'previous summary') manager.appendCompaction('旧摘要', null, 100);
    const inputs = [input('PRIVATE_ABORTED')];
    const pending = { runId, status: 'stopped', inputs };
    manager.appendCustomEntry('wick.delivery', { runId, id: inputs[0].id });
    const excluded = ask('PRIVATE_ABORTED');
    if (where === 'new summary') manager.appendCompaction('PRIVATE_ABORTED', null, 100);
    const recovered = recoverInputs(manager, pending);
    const file = manager.getSessionFile();
    const reopened = openTranscript(root, home, true);
    assert.deepEqual(recoverInputs(reopened, pending), recovered);
    assert.equal(reopened.getEntries().filter(e => e.customType === 'wick.outcome').length, 1);
    const messages = reopened.buildSessionContext().messages;
    assert.equal(messages.at(-1).content, '本轮执行已停止');
    assert.equal(JSON.stringify(messages).split('PRIVATE_ABORTED').length, 2);
    if (where === 'previous summary') assert.equal(messages[0].summary, '旧摘要');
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
  assert.equal(session.agent.autoCompactionEnabled, true);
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
  const candidate = manager.getBranch().find(e => e.type === 'message' && e.message.role === 'assistant');
  const entries = receipt.inputs.map(i => i.entry);
  assert.deepEqual(requests[1].messages.map(m => m.entry), [entries[0], candidate.id, ...entries.slice(1)]);
  assert.deepEqual(modelRequest.parse(requests[1]), requests[1]);
  assert.equal(modelRequest.safeParse({ ...requests[1], kept: entries }).success, false);
  assert.equal(requests[1].inputs.length, 4);
  assert.doesNotMatch(JSON.stringify(requests), /PROJECT_SENTINEL|\/Users\/|\/private\/|tools|apiKey/);
  assert.equal(session.agent.cacheWarmingStatus.state, 'inactive');
});

test('an answer cannot borrow entry IDs when Pi changes the projected context', async t => {
  const manager = openTranscript(await profile(t), randomUUID(), false);
  manager.appendMessage({ role: 'user', content: '重复', timestamp: 1 });
  const requests = [];
  const session = await startSession(manager, randomUUID(), fixtureModel, async request => {
    requests.push(request);
    return reply();
  });
  t.after(() => session.close());
  session.agent.agent.transformContext = async messages => messages.filter(m => m.timestamp !== 1);
  await session.prompt(input('重复'));
  assert.deepEqual(requests, []);
  assert.throws(() => session.answer(), { message: 'storage' });
});

test('abort during preflight and after the first request retains accepted text but cannot publish late results', async t => {
  for (const phase of ['before', 'streaming']) {
    const root = await profile(t);
    const home = randomUUID();
    const runId = randomUUID();
    const manager = openTranscript(root, home, false);
    const inputs = [input('PRIVATE_ABORTED')];
    const requests = [];
    const gate = Promise.withResolvers();
    const turn = await startSession(manager, runId, fixtureModel, async (request, signal) => {
      requests.push(request);
      signal.addEventListener('abort', () => gate.resolve(reply('LATE')), { once: true });
      return gate.promise;
    });
    const first = turn.prompt(inputs[0]).catch(() => {});
    if (phase === 'streaming') {
      await until(() => requests.length);
      inputs.push(input('LATE_STEER'));
      await turn.steer(inputs[1]);
    }
    const closing = turn.close();
    gate.resolve(reply('LATE'));
    await Promise.all([first, closing]);
    assert.equal(requests.length, phase === 'before' ? 0 : 1);
    assert.throws(() => turn.answer());
    const after = openTranscript(root, home, false);
    const restored = recoverInputs(after, { runId, status: 'stopped', inputs });
    const next = await startSession(openTranscript(root, home, false), randomUUID(), fixtureModel, async request => {
      requests.push(request);
      return reply();
    });
    await next.prompt(input('下一轮'));
    const receipt = next.answer();
    assert.equal(receipt.text, '完成');
    const request = requests.at(-1);
    assert.deepEqual(request.messages.map(m => m.text), [...inputs.map(i => i.text), '本轮执行已停止', '下一轮']);
    assert.deepEqual(request.messages.map(m => m.entry),
      [...restored.inputs.map(i => i.entry), restored.marker, receipt.inputs[0].entry]);
    await next.close();
  }
});

test('abort waits for a queued steer before clearing it and excludes late results', async t => {
  const root = await profile(t);
  const home = randomUUID();
  const manager = openTranscript(root, home, false);
  const runId = randomUUID();
  const inputs = [input('中断执行'), input('迟到插话')];
  const seen = [];
  const released = Promise.withResolvers();
  const paused = Promise.withResolvers();
  const s = await startSession(manager, runId, fixtureModel, async request => {
    seen.push(request);
    return released.promise;
  });
  const original = s.agent.steer.bind(s.agent);
  t.mock.method(s.agent, 'steer', async (...args) => { await paused.promise; return original(...args); });
  const prompt = s.prompt(inputs[0]);
  await until(() => seen.length);
  const steer = s.steer(inputs[1]);
  const closing = s.close();
  released.resolve(reply('不可发布'));
  paused.resolve();
  await Promise.all([closing, prompt, steer]);
  assert.equal(seen.length, 1);
  assert.equal(s.agent.pendingMessageCount, 0);
  const disk = openTranscript(root, home, true);
  recoverInputs(disk, { runId, status: 'stopped', inputs });
  const next = await startSession(disk, randomUUID(), fixtureModel, async req => { seen.push(req); return reply(); });
  await next.prompt(input('新问题'));
  await next.close();
  assert.deepEqual(seen[1].messages.map(m => m.text), ['中断执行', '迟到插话', '本轮执行已停止', '新问题']);
});

test('persisted Home rejects missing, mismatched and damaged files without rewriting them', async t => {
  const root = await profile(t);
  const home = randomUUID();
  assert.throws(() => openTranscript(root, home, true));
  const m = openTranscript(root, home, false);
  m.appendMessage({ role: 'user', content: '记录', timestamp: Date.now() });
  const other = randomUUID();
  assert.throws(() => openTranscript(root, other, true));
  const separate = openTranscript(root, other, false);
  separate.appendMessage({ role: 'user', content: '其他会话', timestamp: 1 });
  assert.deepEqual(openTranscript(root, home, true).buildSessionContext().messages.map(m => m.content), ['记录']);
  const file = m.getSessionFile();
  const saved = await readFile(file, 'utf8');
  for (const damaged of [saved + '{', saved + 'bad\n', saved.replace(home, randomUUID()), saved.replace(root, '/tmp')]) {
    await writeFile(file, damaged);
    assert.throws(() => openTranscript(root, home, true));
    assert.equal(await readFile(file, 'utf8'), damaged);
  }
});

test('recovery rejects persisted image blocks even in an otherwise valid user entry', async t => {
  const root = await profile(t);
  const home = randomUUID();
  const manager = openTranscript(root, home, false);
  manager.appendMessage({ role: 'user', content: [{ type: 'image', data: 'secret', mimeType: 'image/jpeg' }], timestamp: 0 });
  manager.appendCustomMessageEntry('wick.outcome', '本轮执行已停止', false);
  assert.throws(() => openTranscript(root, home, true), /recovery/);
});
