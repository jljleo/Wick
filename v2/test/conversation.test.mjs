import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

const state = { running: null, blocked: null, recovering: false, preferences: { voice: true, captions: false, inputCaptions: false, voiceKey: 'left_option' } };
const messages = Array.from({ length: 130 }, (_, i) => ({ id: randomUUID(), seq: i + 1, text: '消息 ' + i, role: 'user',
  runId: randomUUID(), status: 'completed', time: i + 1, error: null }));
function page(end, running = null) {
  return { kind: 'view', state: { ...state, running }, page: { items: messages.slice(Math.max(0,end - 40),end), more: end > 40 } };
}
async function fixture(run, isOpen) {
  const { conversation } = await import('../renderer/conversation.ts');
  let count = 0;
  const chat = conversation({ run, subscribe() {} }, () => { count++; }, isOpen);
  return { chat, count: () => count };
}

test('a saved send reads the new history once through the host change event', async () => {
  let reads = 0;
  const { chat } = await fixture(async cmd => {
    if (cmd.type === 'read') return page(reads++);
    if (cmd.type === 'send') {
      await chat.refresh();
      return { kind: 'saved', id: messages[0].id };
    }
    assert.fail(cmd.type);
  });
  await chat.refresh();
  chat.edit('发送');
  await chat.send();
  assert.equal(reads, 2);
  assert.equal(chat.draft, '');
  assert.deepEqual(chat.items, [messages[0]]);
});

test('typing updates only the composer unless it clears a save error', async () => {
  const { chat, count } = await fixture(async cmd => cmd.type === 'read' ? page(40) :
    { kind: 'error', error: 'storage' }, () => true);
  await chat.refresh();
  const initial = count();
  const edits = [];
  const renderComposer = () => edits.push([chat.draft, chat.canSend]);
  chat.edit(' ', renderComposer);
  chat.edit('发', renderComposer);
  chat.edit('发送', renderComposer);
  assert.equal(count(), initial);
  assert.deepEqual(edits, [[' ', false], ['发', true], ['发送', true]]);

  await chat.send();
  assert.equal(chat.error, 'storage');
  const failed = count();
  chat.edit('重试', renderComposer);
  assert.equal(chat.error, undefined);
  assert.equal(chat.draft, '重试');
  assert.equal(count(), failed + 1);
  chat.edit('', renderComposer);
  assert.equal(count(), failed + 1);
  assert.deepEqual(edits.at(-1), ['', false]);
});

test('late acknowledgments do not erase a newer edit with the same text, failed saves keep the draft', async () => {
  const gate = Promise.withResolvers();
  const calls = [];
  const { chat } = await fixture(async cmd => {
    if (cmd.type === 'read') return page(0);
    calls.push(cmd);
    return calls.length === 1 ? gate.promise : calls.length === 2 ? { kind: 'error', error: 'storage' } :
      { kind: 'saved', id: randomUUID() };
  });
  await chat.refresh();
  chat.edit('   ');
  await chat.send();
  assert.equal(calls.length, 0);
  chat.edit('原文');
  const first = chat.send();
  await chat.send();
  assert.equal(calls.length, 1);
  chat.edit('新文字');
  chat.edit('原文');
  gate.resolve({ kind: 'saved', id: randomUUID() });
  await first;
  assert.equal(chat.draft, '原文');
  await chat.send();
  assert.equal(chat.error, 'storage');
  assert.equal(chat.draft, '原文');
  await chat.send();
  assert.equal(chat.draft, '');
  assert.equal(new Set(calls.map(c => c.operationId)).size, 3);
});

test('history can load older pages and fill a burst of new messages without duplicating or omitting rows', async () => {
  let size = 81;
  const { chat } = await fixture(async cmd => page(cmd.before ? cmd.before - 1 : size));
  await chat.refresh();
  assert.equal(chat.items[0].seq, 42);
  await chat.older();
  assert.equal(chat.items[0].seq, 2);
  size = 130;
  await chat.refresh();
  await chat.older();
  assert.deepEqual(chat.items.map(m => m.id), messages.map(m => m.id));
  assert.equal(chat.more, false);
});

test('a failed read is not empty history, and revocation cannot expose a late result', async () => {
  const gate = Promise.withResolvers();
  let count = 0;
  const { chat } = await fixture(async () => ++count === 1 ? { kind: 'error', error: 'history' } : gate.promise);
  await chat.refresh();
  assert.equal(chat.readError, 'history');
  const late = chat.refresh();
  chat.lock();
  gate.resolve(page(11));
  await late;
  assert.deepEqual(chat.items, []);
  assert.equal(chat.state, undefined);
});

test('a typed stop request bypasses sending and is only confirmed after the host replies', async () => {
  const id = randomUUID();
  const calls = [];
  const gate = Promise.withResolvers();
  const { chat } = await fixture(async cmd => {
    if (cmd.type === 'read') return page(3, id);
    calls.push(cmd);
    return gate.promise;
  });
  await chat.refresh();
  chat.edit('请停止当前回答');
  const sent = chat.send();
  assert.equal(chat.stopping, true);
  assert.equal(chat.draft, '请停止当前回答');
  gate.resolve({ kind: 'error', error: 'stale' });
  await sent;
  assert.equal(chat.error, 'stale');
  assert.equal(chat.draft, '请停止当前回答');
  assert.deepEqual(calls, [{ type: 'stop', runId: id }]);
  chat.lock();
});

test('speaker controls pass durable IDs only, and the visible answer gets one receipt for the active playback', async () => {
  const calls = [];
  const view = page(3);
  const answerId = view.page.items[2].id;
  const id = randomUUID();
  view.state.speech = { playback: { id, answerId, phase: 'waiting', caption: null }, unavailable: false };
  const { chat } = await fixture(async command => {
    if (command.type === 'read') return view;
    calls.push(command);
    return { kind: 'ok' };
  });
  await chat.refresh();
  await chat.presented(answerId, randomUUID());
  await chat.presented(answerId, id);
  await chat.presented(answerId, id);
  await chat.silence();
  await chat.readAloud(answerId);
  chat.lock();
  await chat.presented(answerId, id);
  await chat.silence();
  assert.deepEqual(calls, [
    { type: 'presented', answerId, id }, { type: 'silence', id }, { type: 'read-aloud', answerId },
  ]);
});

test('only a new failure pulses, for 3.5 seconds regardless of history refreshes', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const view = page(1);
  const runId = messages[0].runId;
  view.page.items[0] = { ...messages[0], status: 'failed' };
  const { chat } = await fixture(async () => view);
  await chat.refresh();
  assert.equal(chat.notice, undefined);
  chat.pulseFailure(runId);
  t.mock.timers.tick(3499);
  chat.pulseFailure(runId);
  await chat.refresh();
  assert.deepEqual(chat.notice, { marker: 'failed', runId });
  t.mock.timers.tick(1);
  assert.equal(chat.notice, undefined);
  await chat.refresh();
  assert.equal(chat.notice, undefined);
  chat.pulseFailure(runId);
  assert.equal(chat.notice, undefined);
  chat.pulseFailure(randomUUID());
  assert.equal(chat.notice.marker, 'failed');
  chat.clearNotice();
  await chat.refresh();
  assert.equal(chat.notice, undefined);
  chat.pulseFailure(randomUUID());
  assert.equal(chat.notice.marker, 'failed');
  chat.lock();
  assert.equal(chat.notice, undefined);
  await chat.refresh();
  chat.pulseFailure(runId);
  assert.equal(chat.notice.marker, 'failed');
  view.state.running = randomUUID();
  await chat.refresh();
  assert.equal(chat.notice, undefined);
});

function failedPage(end) {
  const view = page(end);
  view.page.items = view.page.items.map(m => m.seq === 8 || m.seq === 9
    ? { ...m, runId: messages[7].runId, status: 'failed' }
    : m.seq === 130 ? { ...m, status: 'failed' } : m);
  return view;
}

test('an explicit resend references only the last failed message once and leaves the draft and history intact', async () => {
  const view = failedPage(9);
  const last = view.page.items.at(-1);
  last.text = '  最后的补充\n保持原文  ';
  const gate = Promise.withResolvers();
  const calls = [];
  const { chat } = await fixture(async cmd => {
    if (cmd.type === 'read') return view;
    calls.push(cmd);
    return gate.promise;
  });
  await chat.refresh();
  assert.equal(chat.resendableId, last.id);
  chat.edit('未发送的草稿');
  await chat.resend(messages[7].id);
  assert.deepEqual(calls, []);
  const first = chat.resend(last.id);
  chat.edit('继续编辑');
  await chat.resend(last.id);
  assert.equal(chat.resendableId, undefined);
  gate.resolve({ kind: 'saved', id: randomUUID() });
  await first;
  await chat.refresh();
  await chat.resend(last.id);
  assert.equal(chat.resendableId, undefined);
  assert.equal(chat.draft, '继续编辑');
  assert.deepEqual(chat.items, view.page.items);
  assert.equal(calls.length, 1);
  assert.match(calls[0].operationId, /^[a-f0-9-]{36}$/);
  assert.deepEqual(calls[0], { type: 'resend', operationId: calls[0].operationId, id: last.id });
});

test('fresh text and interjections are new sends even when they match a failed message', async () => {
  const view = failedPage(9);
  const text = view.page.items.at(-1).text;
  const calls = [];
  const { chat } = await fixture(async cmd => {
    if (cmd.type === 'read') return view;
    calls.push(cmd);
    return { kind: 'saved', id: randomUUID() };
  });
  for (const running of [null, randomUUID()]) {
    view.state.running = running;
    await chat.refresh();
    chat.edit(text);
    await chat.send();
  }
  assert.equal(calls.length, 2);
  assert.notEqual(calls[0].operationId, calls[1].operationId);
  for (const { operationId } of calls) assert.match(operationId, /^[a-f0-9-]{36}$/);
  assert.deepEqual(calls, calls.map(({ operationId }) => ({ type: 'send', operationId, text })));
});

test('resend rejects stale rows, stopped or interrupted turns, and unavailable or busy history', async () => {
  let view = failedPage(9);
  const last = view.page.items.at(-1);
  const calls = [];
  const { chat } = await fixture(async cmd => {
    if (cmd.type === 'read') return view;
    calls.push(cmd);
    return { kind: 'saved', id: randomUUID() };
  }, () => true);
  const unavailable = async () => {
    assert.equal(chat.resendableId, undefined);
    await chat.resend(last.id);
    assert.deepEqual(calls, []);
  };
  await unavailable();
  for (const update of [{ status: 'stopped' }, { status: 'interrupted' }, { status: 'completed' },
    { status: 'running' }, { role: 'assistant' }]) {
    view.page.items[8] = { ...last, ...update };
    await chat.refresh();
    await unavailable();
  }
  view.page.items[8] = last;
  for (const update of [{ running: randomUUID() }, { recovering: true }, { blocked: 'storage' }]) {
    view.state = { ...state, ...update };
    await chat.refresh();
    await unavailable();
  }
  view.state = state;
  await chat.refresh();
  view = { kind: 'error', error: 'history' };
  await chat.refresh();
  await unavailable();
  chat.lock();
  await unavailable();
});

test('a refused resend can be tried explicitly again, while a saved draft retires the failed action', async () => {
  const view = failedPage(9);
  const { id } = view.page.items.at(-1);
  const calls = [];
  const { chat } = await fixture(async cmd => {
    if (cmd.type === 'read') return view;
    calls.push(cmd);
    return calls.length <= 2 ? { kind: 'error', error: 'storage' } : { kind: 'saved', id: randomUUID() };
  }, () => true);
  await chat.refresh();
  chat.edit('未发送的草稿');
  await chat.resend(id);
  assert.equal(chat.error, 'storage');
  assert.equal(chat.draft, '未发送的草稿');
  assert.equal(chat.resendableId, id);
  await chat.resend(id);
  assert.notEqual(calls[0].operationId, calls[1].operationId);
  const pending = chat.send();
  await chat.resend(id);
  await pending;
  await chat.resend(id);
  assert.equal(calls.length, 3);
  assert.equal(chat.draft, '');
});

test('reveal follows the selected run to its last failed outcome once, including older pages', async () => {
  const reads = [];
  const { chat } = await fixture(async ({ before }) => {
    reads.push(before);
    return failedPage(before ? before - 1 : 130);
  });
  chat.requestReveal(messages[7].runId);
  await chat.refresh();
  assert.deepEqual(reads, [undefined, 91, 51, 11]);
  assert.equal(chat.takeReveal(), messages[8].id);
  await chat.refresh();
  assert.equal(chat.takeReveal(), undefined);
  chat.requestReveal(messages[0].runId);
  await chat.refresh();
  assert.equal(chat.takeReveal(), undefined);
});

test('dismiss, another notification or revocation cancels an in-flight reveal', async () => {
  for (const action of ['dismiss', 'replace', 'lock']) {
    const gate = Promise.withResolvers();
    const started = Promise.withResolvers();
    const { chat } = await fixture(async ({ before }) => {
      if (!before) return failedPage(130);
      assert.equal(before, 91);
      started.resolve();
      return gate.promise;
    });
    chat.requestReveal(messages[7].runId);
    const pending = chat.refresh();
    await started.promise;
    if (action === 'dismiss') chat.requestReveal(undefined);
    if (action === 'lock') chat.lock();
    if (action === 'replace') {
      chat.requestReveal(messages[129].runId);
      await chat.refresh();
    }
    gate.resolve(failedPage(90));
    await pending;
    assert.equal(chat.takeReveal(), action === 'replace' ? messages[129].id : undefined);
    assert.equal(chat.takeReveal(), undefined);
    if (action === 'lock') assert.equal(chat.items.length, 0);
  }
});

test('a failed page read ends the reveal without retrying on the next refresh', async () => {
  let older = 0;
  const { chat } = await fixture(async ({ before }) => {
    if (!before) return failedPage(130);
    older++;
    return { kind: 'error', error: 'history' };
  });
  chat.requestReveal(messages[7].runId);
  await chat.refresh();
  assert.equal(chat.readError, 'history');
  await chat.refresh();
  assert.equal(older, 1);
  assert.equal(chat.takeReveal(), undefined);
});

test('a read already in flight when a pulse arrives cannot dismiss it with stale history', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const gate = Promise.withResolvers();
  const { chat } = await fixture(() => gate.promise);
  const pending = chat.refresh();
  chat.pulseFailure(messages[129].runId);
  gate.resolve(page(129));
  await pending;
  assert.deepEqual(chat.notice, { marker: 'failed', runId: messages[129].runId });
});

test('a reveal survives a superseding refresh and shares an ongoing older-page read', async () => {
  const gate = Promise.withResolvers();
  const reads = [];
  const { chat } = await fixture(async ({ before }) => {
    reads.push(before);
    return before === 91 ? gate.promise : failedPage(before ? before - 1 : 130);
  });
  await chat.refresh();
  const manual = chat.older();
  chat.requestReveal(messages[7].runId);
  const first = chat.refresh();
  const second = chat.refresh();
  gate.resolve(failedPage(90));
  await Promise.all([manual, first, second]);
  assert.equal(chat.takeReveal(), messages[8].id);
  assert.deepEqual(reads, [undefined, 91, undefined, undefined, 51, 11]);
  assert.equal(chat.items.length, 130);
});

test('only a completed answer can carry a bounded list of display names', async () => {
  const { message } = await import('../core/home.ts');
  const answer = { ...messages[0], role: 'assistant', artifacts: ['项目 报告.pdf', '预算.xlsx'] };
  assert.deepEqual(message.parse(answer), answer);
  assert.equal(message.safeParse({ ...answer, role: 'user' }).success, false);
  assert.equal(message.safeParse({ ...answer, status: 'failed' }).success, false);
  assert.equal(message.safeParse({ ...answer, path: '/tmp/report' }).success, false);
  for (const artifacts of [Array(33).fill('file'), ...['a'.repeat(256), '   ', '.', '..', 'a/b', 'a\\b',
    'C:report', 'x\n', 'x\u0085', 'x\u2028', '\u202etxt.exe', 'x\u2066'].map(name => [name])]) {
    assert.equal(message.safeParse({ ...answer, artifacts }).success, false, JSON.stringify(artifacts));
  }
});

for (const marker of ['completed', 'interrupted', 'stopped']) {
  test(marker + ' only pulses on a new outcome and clears after 3500 ms', async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const { runId } = messages[0];
    const running = page(1, runId);
    running.page.items[0] = { ...messages[0], status: 'running' };
    const finished = page(marker === 'completed' ? 2 : 1);
    finished.page.items[0] = { ...messages[0], status: marker };
    if (marker === 'completed') finished.page.items[1] = { ...messages[1], role: 'assistant', runId };
    let view = finished;
    const { chat, count } = await fixture(async () => view);
    await chat.refresh();
    assert.equal(chat.notice, undefined);
    chat.lock();
    view = running;
    await chat.refresh();
    view = finished;
    await chat.refresh();
    t.mock.timers.tick(3499);
    await chat.refresh();
    assert.deepEqual(chat.notice, { marker, runId });
    const before = count();
    t.mock.timers.tick(1);
    assert.equal(chat.notice, undefined);
    assert.equal(count(), before + 1);
    await chat.refresh();
    assert.equal(chat.notice, undefined);
  });
}

test('an open island consumes outcomes and clearing a notice never schedules another render', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let open = true;
  let view = page(0);
  const { chat, count } = await fixture(async () => view, () => open);
  await chat.refresh();
  view = page(1);
  view.page.items[0] = { ...messages[0], status: 'stopped' };
  await chat.refresh();
  chat.pulseFailure(randomUUID());
  open = false;
  await chat.refresh();
  assert.equal(chat.notice, undefined);
  view = page(2);
  view.page.items[1] = { ...messages[1], role: 'assistant' };
  await chat.refresh();
  assert.equal(chat.notice.marker, 'completed');
  const before = count();
  chat.clearNotice();
  t.mock.timers.tick(3500);
  assert.equal(count(), before);
  await chat.refresh();
  assert.equal(chat.notice, undefined);
});

test('persistent read, blocked and speech errors pulse once per occurrence while remaining available in Home', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const blocked = page(0);
  blocked.state.blocked = 'recovery';
  const speech = page(0);
  speech.state.speech = { unavailable: true, playback: null };
  for (const [view, notice] of [
    [{ kind: 'error', error: 'history' }, { marker: 'error', error: 'history' }],
    [blocked, { marker: 'error', error: 'recovery' }],
    [speech, { marker: 'unavailable' }],
  ]) {
    let result = view;
    const { chat } = await fixture(async () => result);
    await chat.refresh();
    t.mock.timers.tick(3499);
    await chat.refresh();
    assert.deepEqual(chat.notice, notice);
    t.mock.timers.tick(1);
    await chat.refresh();
    assert.equal(chat.notice, undefined);
    assert.equal(chat.readError ?? chat.state.blocked ?? chat.state.speech.unavailable, notice.error ?? true);
    result = page(0);
    await chat.refresh();
    result = view;
    await chat.refresh();
    assert.deepEqual(chat.notice, notice);
    chat.lock();
    assert.equal(chat.notice, undefined);
  }
});

test('a new send cancels the previous notice immediately and a failed save keeps its error after expiry', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const gate = Promise.withResolvers();
  const { chat } = await fixture(async cmd => cmd.type === 'read' ? page(1) : gate.promise);
  await chat.refresh();
  chat.pulseFailure(messages[0].runId);
  chat.edit('继续');
  const pending = chat.send();
  assert.equal(chat.notice, undefined);
  gate.resolve({ kind: 'error', error: 'storage' });
  await pending;
  assert.deepEqual(chat.notice, { marker: 'error', error: 'storage' });
  t.mock.timers.tick(3500);
  assert.equal(chat.notice, undefined);
  assert.equal(chat.error, 'storage');
});

test('late failed reads and duplicate failure events cannot replace a newer result', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const gate = Promise.withResolvers();
  let view = failedPage(9);
  const { chat } = await fixture(async () => view);
  await chat.refresh();
  chat.pulseFailure(messages[7].runId);
  t.mock.timers.tick(3000);
  view = failedPage(10);
  view.state.running = messages[9].runId;
  view.page.items[9] = { ...messages[9], status: 'running' };
  await chat.refresh();
  assert.equal(chat.notice, undefined);
  view = gate.promise;
  const pending = chat.refresh();
  chat.pulseFailure(messages[9].runId);
  gate.resolve({ kind: 'error', error: 'history' });
  await pending;
  chat.pulseFailure(messages[7].runId);
  t.mock.timers.tick(500);
  assert.deepEqual(chat.notice, { marker: 'failed', runId: messages[9].runId });
  t.mock.timers.tick(3000);
  assert.equal(chat.notice, undefined);
});

test('an in-flight result dismissed by opening the island is consumed even after closing', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const gate = Promise.withResolvers();
  let view = page(0);
  const { chat } = await fixture(async () => view);
  await chat.refresh();
  view = gate.promise;
  const pending = chat.refresh();
  chat.clearNotice();
  view = page(1);
  view.page.items[0] = { ...messages[0], status: 'interrupted' };
  gate.resolve(view);
  await pending;
  assert.equal(chat.notice, undefined);
  await chat.refresh();
  assert.equal(chat.notice, undefined);
});

test('a voice failure from an earlier answer does not replace or extend the current failure', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const view = failedPage(9);
  const { chat } = await fixture(async () => view);
  await chat.refresh();
  const runId = messages[7].runId;
  chat.pulseFailure(runId);
  t.mock.timers.tick(2000);
  view.state = { ...view.state, speech: { unavailable: true, playback: null } };
  await chat.refresh();
  assert.deepEqual(chat.notice, { marker: 'failed', runId });
  t.mock.timers.tick(1500);
  assert.equal(chat.notice, undefined);
  assert.equal(chat.state.speech.unavailable, true);
});

test('刷新失败不会在旧 Home 快照中留下输入字幕，保留取消目标和草稿', async () => {
  const view = page(1);
  const id = randomUUID();
  view.state.dictation = Object.freeze({ id, phase: 'listening', preview: '临时内容' });
  let result = view;
  const { chat } = await fixture(async () => result);
  await chat.refresh();
  chat.edit('原始草稿');
  result = { kind: 'error', error: 'history' };
  await chat.refresh();
  assert.deepEqual(chat.state.dictation, { id, phase: 'listening' });
  assert.equal(chat.draft, '原始草稿');
});
