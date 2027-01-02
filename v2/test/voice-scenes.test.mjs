import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createVoiceScenes } from '../main/voice-scenes.ts';
import { privacyHandlers } from '../main/privacy.ts';
import { windowContext } from '../pi/voice-windows.ts';

function answer(...ids) {
  const inputs = ids.map(id => ({ id: String(id), entry: 'e' + id }));
  return { kind: 'answer', runId: 'run', inputs,
    messages: inputs.map(({ entry }) => ({ entry, role: 'user', text: '对比' })) };
}
const add = (book, id) => book.attach(book.begin(), String(id), 'run', id);
const model = { maxTokens: 500, contextWindow: 100000 };
async function context(view, request, spec = model) {
  return windowContext(view, request, spec, { messages: request.messages.map(m => ({ role: m.role, content: m.text, timestamp: 0 })) });
}
const call = (...ids) => ({ role: 'assistant', content: [{ type: 'toolCall', name: 'view_screen',
  id: 'read', arguments: { ids } }] });

test('revocation before dispatch blocks prepared history, then discards old and late pixels across reauthorization', async () => {
  let screen = 'granted';
  const privacy = privacyHandlers({}, { getMediaAccessStatus: () => 'granted' }, async () => {}, {
    cacheMs: 300, now: () => 0, preflightScreen: () => screen, onDenied: () => book.clear(),
  });
  const late = Promise.withResolvers();
  const frames = ['old', late.promise, 'new'];
  const book = createVoiceScenes({
    allowed: (fresh = true) => privacy.granted('screen', { fresh }),
    capture: async () => frames.shift(),
  });
  add(book, 1);
  const first = answer(1);
  const view = book.open(first);
  const seen = await (await context(view, first)).followUp(call('S1'));
  assert.deepEqual(seen.selected, ['S1']);
  view.stage(seen.exchange);
  book.publish('run');
  const replay = await context(book.open(first), first);
  assert.deepEqual(replay.previous, ['S1']);
  add(book, 2);
  screen = 'denied';
  assert.throws(() => replay.check(replay.previous), /denied/);
  screen = 'granted';
  late.resolve('late');
  add(book, 3);
  const next = answer(1, 2, 3);
  const recovered = await context(book.open(next), next);
  assert.deepEqual(recovered.previous, []);
  assert.throws(() => replay.check(replay.previous), /denied/);
  assert.deepEqual((await recovered.followUp(call('S1'))).selected, []);
  assert.deepEqual((await recovered.followUp(call('S2'))).selected, []);
  const fresh = await recovered.followUp(call('S3'));
  assert.deepEqual(fresh.selected, ['S3']);
  assert.equal(fresh.context.messages.at(-1).content.at(-1).data, 'new');
});

test('one fresh permission check covers all images at each dispatch, including history and a new comparison', async () => {
  let checks = 0;
  const book = createVoiceScenes({ allowed() { checks++; return true; }, capture: async () => 'frame' });
  for (const id of [1, 2, 3]) add(book, id);
  const request = answer(1, 2, 3);
  const view = book.open(request);
  view.stage((await (await context(view, request)).followUp(call('S1'))).exchange);
  book.publish('run');
  const windows = await context(book.open(request), request);
  const { attached } = await windows.followUp(call('S2', 'S3'));
  assert.deepEqual(attached, ['S1', 'S2', 'S3']);
  checks = 0;
  windows.check(attached);
  assert.equal(checks, 1);
  windows.check(attached);
  assert.equal(checks, 2);
  windows.check([]);
  assert.equal(checks, 2);
});

test('release captures are individually cancellable, including late replies and loss of permission', async () => {
  let allowed = true;
  const shots = [];
  const book = createVoiceScenes({ allowed: () => allowed, capture: valid => {
    const item = Promise.withResolvers();
    shots.push({ ...item, valid });
    return item.promise;
  } });
  const token = book.begin();
  add(book, 1);
  add(book, 2);
  book.discard(token);
  assert.equal(shots[0].valid(), false);
  const view = book.open(answer(1));
  assert.equal(await view.read('S2'), undefined);
  shots[2].resolve('second');
  shots[0].resolve('cancelled');
  shots[1].resolve('first');
  assert.equal(await view.read('S1'), 'first');
  assert.equal(book.open({ ...answer(1), kind: 'handoff' }), undefined);
  book.clear();
  assert.equal(await view.read('S1'), undefined);
  assert.equal(await book.open(answer(2)).read('S2'), undefined);
  add(book, 3);
  const late = book.open(answer(3)).read('S3');
  allowed = false;
  shots[3].resolve('private');
  assert.equal(await late, undefined);
  allowed = true;
  assert.equal(await book.open(answer(3)).read('S3'), undefined);
});

test('compaction retires only the anchored exchange, retaining raw originals for explicit queries', async () => {
  const book = createVoiceScenes({ allowed: () => true, capture: async () => 'first' });
  add(book, 1);
  const request = answer(1);
  const view = book.open(request);
  const reply = await (await context(view, request)).followUp(call('S1'));
  view.stage(reply.exchange);
  book.publish('run');
  const next = { ...answer(2), runId: 'next' };
  const full = { ...next, messages: [...request.messages, ...next.messages] };
  const played = await context(book.open(full), full);
  assert.deepEqual(played.previous, ['S1']);
  assert.deepEqual(played.initial.messages.slice(0, -1), reply.context.messages);
  const compressed = book.open(next);
  assert.deepEqual(compressed.history, []);
  assert.equal(await compressed.read('S1'), 'first');
  assert.deepEqual(book.open(full).history, []);
});

test('capture failure is explicit, eviction preserves its marker and never supplies a replacement', async () => {
  let count = 0;
  const book = createVoiceScenes({ allowed: () => true, capture: async () => {
    if (++count === 2) throw new Error('capture');
    return 'frame' + count;
  } });
  add(book, 1);
  add(book, 2);
  const before = await book.open(answer(1, 2)).markers();
  assert.deepEqual([...before.values()], ['[屏幕截图 S1]', '[屏幕截图 S2 不可用]']);
  const ids = Array.from({ length: 34 }, (_, i) => i + 1);
  for (const id of ids.slice(2)) add(book, id);
  const request = answer(...ids);
  const view = book.open(request);
  assert.deepEqual([...(await view.markers()).values()].slice(0, 2), [...before.values()]);
  assert.equal(ids.filter(id => view.valid('S' + id)).length, 32);
  const reply = await (await context(view, request)).followUp(call('S1', 'S34'));
  assert.deepEqual(reply.selected, []);
  assert.match(reply.context.messages.at(-1).content[0].text, /该截图已释放，不可用/);
});

test('tight budgets leave tools static and never send a partial comparison or oversized capture', async () => {
  const frames = ['one', 'two', 'a'.repeat(2 * 1024 * 1024 + 1)];
  const book = createVoiceScenes({ allowed: () => true, capture: async () => frames.shift() });
  for (const id of [1, 2, 3]) add(book, id);
  const request = answer(1, 2, 3);
  const view = book.open(request);
  assert.equal(await view.read('S3'), undefined);
  const result = await context(view, request, { ...model, contextWindow: 7000 });
  assert.deepEqual(result.initial.tools, (await context(view, request)).initial.tools);
  assert.equal(result.initial.tools[0].parameters.properties.ids.maxItems, 2);
  const reply = await result.followUp(call('S1', 'S2'));
  assert.deepEqual(reply.selected, []);
  assert.ok(reply.context.messages.at(-1).isError);
  assert.equal(await context(view, request, { ...model, contextWindow: 1800 }), undefined);
});

for (const [count, size] of [[8, 32], [4, 1024 ** 2]]) test('batch folding at ' + count + ' views preserves two recent originals', async () => {
  const book = createVoiceScenes({ allowed: () => true, capture: async () => 'a'.repeat(size) });
  const ids = [];
  for (let id = 1; id <= count; id++) {
    ids.push(id);
    add(book, id);
    const request = answer(...ids);
    const view = book.open(request);
    const windows = await context(view, request);
    assert.equal(windows.previous.length, id - 1);
    view.stage((await windows.followUp(call('S' + id))).exchange);
    book.publish('run');
  }
  const request = answer(...ids);
  const view = book.open(request);
  const windows = await context(view, request);
  assert.deepEqual(windows.previous, ['S' + (count - 1), 'S' + count]);
  assert.match(JSON.stringify(windows.initial.messages[0]), /原图已折叠/);
  assert.deepEqual((await windows.followUp(call('S1'))).selected, ['S1']);
});

test('a pair of large new frames fits below the body cap by folding old exchanges before sending', async () => {
  const frames = [2 ** 21 - 4, 2 ** 21 - 4, 2 ** 21, 2 ** 21];
  const book = createVoiceScenes({ allowed: () => true, capture: async () => 'a'.repeat(frames.shift()) });
  for (const id of [1, 2, 3, 4]) add(book, id);
  const request = answer(1, 2, 3, 4);
  const view = book.open(request);
  const first = await context(view, request);
  view.stage((await first.followUp(call('S1', 'S2'))).exchange);
  book.publish('run');
  const next = await context(book.open(request), request);
  const reply = await next.followUp(call('S3', 'S4'));
  assert.deepEqual(reply.selected, ['S3', 'S4']);
  assert.ok(Buffer.byteLength(JSON.stringify(reply.context)) < 8 * 1024 * 1024);
  assert.equal((await view.read('S1')).length, 2 ** 21 - 4);
});

test('aborted steering rolls back batch folding along with the eighth unpublished exchange', async () => {
  const book = createVoiceScenes({ allowed: () => true, capture: async () => 'frame' });
  const ids = [];
  for (let id = 1; id <= 8; id++) {
    ids.push(id);
    add(book, id);
    const request = answer(...ids);
    const view = book.open(request);
    view.stage((await (await context(view, request)).followUp(call('S' + id))).exchange);
    if (id < 8) book.publish('run');
  }
  const steer = answer(...ids, 9);
  assert.deepEqual((await context(book.open(steer), steer)).previous, ['S7', 'S8']);
  book.abort('run');
  const next = { ...steer, runId: 'new' };
  assert.deepEqual((await context(book.open(next), next)).previous, ids.slice(0, 7).map(i => 'S' + i));
});

test('released codes stay distinct from unknown IDs after repeated compactions until privacy reset', async () => {
  const book = createVoiceScenes({ allowed: () => true, capture: async () => 'frame' });
  const ids = Array.from({ length: 33 }, (_, index) => index + 1);
  for (const id of ids) add(book, id);
  await book.open(answer(...ids)).markers();
  for (const start of [1, 2, 3]) {
    const request = { ...answer(33 + start), runId: 'new' + start, messages: answer(...ids.slice(start), 33 + start).messages };
    const view = book.open(request);
    assert.equal(view.released('S100'), false);
    const reply = await (await context(view, request)).followUp(call('S1'));
    assert.match(reply.context.messages.at(-1).content[0].text, /该截图已释放，不可用/);
  }
  book.clear();
  assert.equal(book.open(answer(34)).released('S1'), false);
});
