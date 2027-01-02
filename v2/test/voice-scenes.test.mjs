import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createVoiceScenes } from '../main/voice-scenes.ts';
import { privacyHandlers } from '../main/privacy.ts';
import { createWindowRun } from '../pi/voice-windows.ts';

function answer(...ids) {
  const inputs = ids.map(id => ({ id: String(id), entry: 'e' + id }));
  return { kind: 'answer', runId: 'run', inputs,
    messages: inputs.map(({ entry }) => ({ entry, role: 'user', text: '对比' })) };
}
const add = (book, id) => book.attach(book.begin(), String(id), 'run', id);
const model = { maxTokens: 500, contextWindow: 100000 };
async function context(view, request, spec = model) {
  const run = createWindowRun(spec);
  let current = { ...request, requestId: 'turn0' };
  let turn = 0;
  async function project(previous = []) {
    const messages = current.messages.map(m => m.role === 'user'
      ? { role: m.role, content: m.text, timestamp: 0 } : { ...m, timestamp: 0 });
    const step = await run.project(view, current, { messages });
    if (!step) return;
    return {
      ...step, selected: step.attached.filter(id => !previous.includes(id)),
      async next(message) {
        step.begin(message.content);
        const results = [];
        for (const c of message.content) {
          const result = await run.execute({ runId: current.runId, turnId: current.requestId, toolCallId: c.id, args: c.arguments });
          results.push({ role: 'toolResult', toolName: c.name, toolCallId: c.id, ...result });
        }
        current = { ...current, requestId: 'turn' + ++turn, messages: [...current.messages, message, ...results] };
        return project(step.attached);
      },
    };
  }
  return project();
}
const call = (...ids) => ({ role: 'assistant', content: [{ type: 'toolCall', name: 'view_screen',
  id: 'read', arguments: { ids } }] });
const calls = (...groups) => ({ role: 'assistant', content: groups.map((ids, i) => ({
  type: 'toolCall', name: 'view_screen', id: 'read-' + i, arguments: { ids },
})) });

test('current ready shot is direct-pushed in initial context while historical turns stay text markers', async () => {
  const frames = ['first', 'second'];
  const book = createVoiceScenes({ allowed: () => true, capture: async () => frames.shift() });
  add(book, 1);
  add(book, 2);
  const request = answer(1, 2);
  const step = await context(book.open(request), request);
  assert.deepEqual(step.attached, ['S2']);
  assert.deepEqual(step.context.messages[0].content, [{ type: 'text', text: '[屏幕截图 S1]\n对比' }]);
  assert.deepEqual(step.context.messages[1].content, [
    { type: 'text', text: '[屏幕截图 S2]\n对比' },
    { type: 'image', data: 'second', mimeType: 'image/jpeg' },
  ]);
  assert.match(step.context.tools[0].description, /回查历史/);
});

test('revocation before initial dispatch blocks direct-pushed frame, then discards old and late pixels across reauthorization', async () => {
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
  const initial = await context(book.open(first), first);
  assert.deepEqual(initial.attached, ['S1']);
  add(book, 2);
  screen = 'denied';
  assert.throws(() => initial.check(), /denied/);
  screen = 'granted';
  late.resolve('late');
  add(book, 3);
  const next = answer(1, 2, 3);
  const recovered = await context(book.open(next), next);
  assert.deepEqual(recovered.attached, ['S3']);
  assert.throws(() => initial.check(), /denied/);
  const fresh = await recovered.next(call('S1', 'S2', 'S3'));
  assert.deepEqual(fresh.selected, []);
  assert.match(JSON.stringify(fresh.context.messages.at(-1)), /S1 不可用.*S2 不可用.*S3 已在当前上下文/);
  assert.equal(fresh.context.messages[2].content.at(-1).data, 'new');
});

test('one fresh permission check covers all images at each dispatch, including direct-pushed current and recalled history', async () => {
  let checks = 0;
  const book = createVoiceScenes({ allowed() { checks++; return true; }, capture: async () => 'frame' });
  for (const id of [1, 2, 3]) add(book, id);
  const request = answer(1, 2, 3);
  const initial = await context(book.open(request), request);
  assert.deepEqual(initial.attached, ['S3']);
  const step = await initial.next(call('S1', 'S2'));
  assert.deepEqual(step.attached, ['S3', 'S1', 'S2']);
  checks = 0;
  step.check();
  assert.equal(checks, 1);
  step.check();
  assert.equal(checks, 2);
  const empty = await context(book.open({ ...answer(4), runId: 'empty' }), { ...answer(4), runId: 'empty' });
  checks = 0;
  empty.check();
  assert.equal(checks, 0);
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
  assert.deepEqual(await view.current(), { entry: 'e1', code: 'S1', data: 'first' });
  assert.equal(await view.read('S1'), 'first');
  assert.equal(book.open({ ...answer(1), kind: 'handoff' }), undefined);
  book.clear();
  assert.equal(await view.current(), undefined);
  assert.equal(await view.read('S1'), undefined);
  assert.equal(await book.open(answer(2)).read('S2'), undefined);
  add(book, 3);
  const late = book.open(answer(3)).read('S3');
  allowed = false;
  shots[3].resolve('private');
  assert.equal(await late, undefined);
  allowed = true;
  assert.equal(await book.open(answer(3)).current(), undefined);
  assert.equal(await book.open(answer(3)).read('S3'), undefined);
});

test('compaction drops unanchored markers while retaining raw originals in memory for explicit recall', async () => {
  const frames = ['first', 'second'];
  const book = createVoiceScenes({ allowed: () => true, capture: async () => frames.shift() });
  add(book, 1);
  add(book, 2);
  await book.open(answer(1, 2)).markers();
  const compressed = { ...answer(2), runId: 'next' };
  const view = book.open(compressed);
  assert.deepEqual([...(await view.markers()).values()], ['[屏幕截图 S2]']);
  assert.deepEqual(await view.current(), { entry: 'e2', code: 'S2', data: 'second' });
  assert.equal(await view.read('S1'), 'first');
});

test('capture failure is explicit, eviction preserves its marker, and partial recall returns valid images alongside per-ID released error', async () => {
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
  const windows = await context(view, request);
  const reply = await windows.next(call('S1', 'S33'));
  assert.deepEqual(reply.selected, ['S33']);
  const toolResult = reply.context.messages.at(-1);
  assert.equal(toolResult.isError, false);
  assert.match(toolResult.content[0].text, /屏幕截图 S1 已释放，不可用/);
  assert.equal(toolResult.content[1].text, '屏幕截图 S33');
  assert.equal(toolResult.content[2].data, 'frame33');
});

test('duplicate IDs and >2 cap per followUp return per-ID errors without dropping earlier valid images', async () => {
  const frames = ['one', 'two', 'three', 'four'];
  const book = createVoiceScenes({ allowed: () => true, capture: async () => frames.shift() });
  for (const id of [1, 2, 3, 4]) add(book, id);
  const request = answer(1, 2, 3, 4);
  const windows = await context(book.open(request), request);

  const dup = await windows.next(call('S1', 'S1'));
  assert.deepEqual(dup.selected, ['S1']);
  const dupResult = dup.context.messages.at(-1);
  assert.equal(dupResult.isError, false);
  assert.equal(dupResult.content.filter(c => c.type === 'image').length, 1);
  assert.equal(dupResult.content[1].data, 'one');
  assert.match(dupResult.content[2].text, /屏幕截图 S1 重复请求，已忽略/);

  const capped = await (await context(book.open(request), request)).next(calls(['S1', 'S2'], ['S3']));
  assert.deepEqual(capped.selected, ['S1', 'S2']);
  const [firstResult, secondResult] = capped.context.messages.slice(-2);
  assert.equal(firstResult.isError, false);
  assert.deepEqual(firstResult.content.filter(c => c.type === 'image').map(c => c.data), ['one', 'two']);
  assert.equal(secondResult.isError, true);
  assert.match(secondResult.content[0].text, /屏幕截图 S3 超出单次最多查看 2 张上限/);
});

test('bounded recall converges at round 3 without reading new images, then stops at round 4', async () => {
  const frames = ['one', 'two', 'three', 'four'];
  const book = createVoiceScenes({ allowed: () => true, capture: async () => frames.shift() });
  for (const id of [1, 2, 3, 4]) add(book, id);
  const request = answer(1, 2, 3, 4);
  const rawView = book.open(request);
  const reads = new Set();
  const view = { ...rawView, async read(id) { reads.add(id); return rawView.read(id); } };
  const step0 = await context(view, request);
  const step1 = await step0.next(call('S1'));
  const step2 = await step1.next(call('S2'));
  assert.deepEqual([...reads], ['S1', 'S2']);
  const step3 = await step2.next(call('S3'));
  assert.deepEqual([...reads], ['S1', 'S2']);
  assert.deepEqual(step3.attached, step2.attached);
  const toolResult = step3.context.messages.at(-1);
  assert.equal(toolResult.isError, true);
  assert.match(toolResult.content[0].text, /次数上限/);
  await assert.rejects(step3.next(call('S3')), /model/);
});

test('tight budgets leave tools static, decline images cleanly near the budget cliff, and never send oversized captures', async () => {
  const frames = ['one', 'two', 'a'.repeat(2 * 1024 * 1024 + 1)];
  const book = createVoiceScenes({ allowed: () => true, capture: async () => frames.shift() });
  for (const id of [1, 2, 3]) add(book, id);
  const request = answer(1, 2, 3);
  const view = book.open(request);
  assert.equal(await view.read('S3'), undefined);
  assert.equal(await view.current(), undefined);
  const result = await context(view, request, { ...model, contextWindow: 8100 });
  assert.deepEqual(result.attached, []);
  assert.deepEqual(result.context.tools, (await context(view, request)).context.tools);
  assert.equal(result.context.tools[0].parameters.properties.ids.maxItems, 32);
  const reply = await result.next(call('S1', 'S2'));
  assert.deepEqual(reply.selected, ['S1']);
  assert.equal(reply.context.messages.at(-1).isError, false);
  assert.match(reply.context.messages.at(-1).content.at(-1).text, /S2 不可用/);
  assert.equal(await context(view, request, { ...model, contextWindow: 1800 }), undefined);

  let partial = 0;
  let full = 0;
  for (let cw = 9900; cw <= 12500; cw += 10) {
    const cliff = await context(view, request, { ...model, contextWindow: cw });
    assert.ok(cliff);
    const step = await cliff.next(call('S1', 'S2'));
    assert.equal(step.context.messages.at(-1).role, 'toolResult');
    if (step.selected.length === 1) partial++;
    if (step.selected.length === 2) full++;
  }
  assert.ok(partial > 0 && full > 0);

  const big = [2 ** 21, 2 ** 21, 2 ** 21, 2 ** 21];
  const bigBook = createVoiceScenes({ allowed: () => true, capture: async () => 'a'.repeat(big.shift()) });
  for (const id of [1, 2, 3, 4]) add(bigBook, id);
  const bigReq = answer(1, 2, 3, 4);
  const bigWin = await context(bigBook.open(bigReq), bigReq);
  assert.deepEqual(bigWin.attached, ['S4']);
  const round1 = await bigWin.next(call('S1', 'S2'));
  assert.deepEqual(round1.selected, ['S1', 'S2']);
  assert.ok(Buffer.byteLength(JSON.stringify(round1.context)) < 8 * 1024 * 1024);
  const round2 = await round1.next(call('S3'));
  assert.deepEqual(round2.selected, []);
  assert.equal(round2.context.messages.at(-1).isError, true);
  assert.ok(Buffer.byteLength(JSON.stringify(round2.context)) < 8 * 1024 * 1024);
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
    const windows = await context(view, request);
    const reply = await windows.next(call('S1'));
    assert.match(reply.context.messages.at(-1).content[0].text, /屏幕截图 S1 已释放，不可用/);
  }
  book.clear();
  assert.equal(book.open(answer(34)).released('S1'), false);
});

for (const bytes of [false, true]) test('all recall and convergence rounds fit the ' + (bytes ? 'byte' : 'token') + ' cliff', async () => {
  const { estimate } = await import('../core/budget.ts');
  const request = answer(1, 2, 3, 4, 5);
  request.messages[0].text = '史'.repeat(10000);
  const start = bytes ? 25536 : 768;
  const totals = new Set();
  for (let offset = start; offset <= start + (bytes ? 25000 : 9500); offset += bytes ? 256 : 128) {
    const book = createVoiceScenes({ allowed: () => true, capture: async () => 'a'.repeat(bytes ? 2 ** 21 - offset : 4) });
    for (const i of [1, 2, 3, 4]) add(book, i);
    const capacity = bytes ? 100000 : estimate(request.messages, 'answer') + 4096 + offset;
    let step = await context(book.open(request), request, { ...model, contextWindow: capacity + model.maxTokens });
    if (!step?.context.tools) continue;
    for (let round = 0; round < 3; round++) {
      const message = call('S' + (2 * round + 1), 'S' + (2 * round + 2));
      message.content[0].id = 'a'.repeat(bytes ? 3000 : 500) + round;
      const previous = step.attached;
      step = await step.next(message);
      assert.deepEqual(step.attached.slice(0, previous.length), previous);
      if (bytes) assert.ok(Buffer.byteLength(JSON.stringify(step.context)) <= 8 * 1024 * 1024);
      else assert.ok(estimate(request.messages, 'answer') + step.attached.length * 4096 +
        Math.ceil(Buffer.byteLength(JSON.stringify(step.context.messages.slice(5))) / 3) <= capacity);
    }
    assert.match(step.context.messages.at(-1).content[0].text, /次数上限/);
    totals.add(step.attached.length);
  }
  assert.ok(totals.size >= 2, JSON.stringify([...totals]));
});

test('live-only tier uses the output reservation exactly once', async () => {
  const { estimate } = await import('../core/budget.ts');
  const book = createVoiceScenes({ allowed: () => true, capture: async () => 'live' });
  add(book, 1);
  const request = answer(1);
  const spec = { maxTokens: 4096, contextWindow: 4096 + estimate(request.messages, 'answer') + 4300 };
  const live = await context(book.open(request), request, spec);
  assert.deepEqual(live?.attached, ['S1']);
  assert.equal(live.context.tools, undefined);
  assert.equal(await context(book.open(request), request, { ...spec, contextWindow: spec.contextWindow - 500 }), undefined);
});

test('parallel calls share a cap and skip malformed and previously attached ids', async () => {
  const book = createVoiceScenes({ allowed: () => true, capture: async () => 'frame' });
  for (const i of [1, 2, 3, 4]) add(book, i);
  const request = answer(1, 2, 3, 4);
  const initial = await context(book.open(request), request);
  const first = await initial.next(calls(['bad', 'S4', 'S1'], ['S2'], ['S3']));
  assert.deepEqual(first.selected, ['S1', 'S2']);
  const results = first.context.messages.slice(-3);
  assert.match(JSON.stringify(results[0]), /不可用.*S4 已在当前上下文/);
  assert.match(JSON.stringify(results[2]), /S3 超出/);
  const second = await first.next(call('S1', 'S2', 'S3'));
  assert.deepEqual(second.selected, ['S3']);
  assert.match(JSON.stringify(second.context.messages.at(-1)), /S1 已在当前上下文.*S2 已在当前上下文/);
});

test('the run rejects stale, forged or repeated tool RPCs and a continuation with unbound trailing input', async () => {
  const book = createVoiceScenes({ allowed: () => true, capture: async () => 'frame' });
  add(book, 1);
  const request = { ...answer(1, 2), requestId: 'turn' };
  const run = createWindowRun(model);
  const base = { messages: request.messages.map(m => ({ role: m.role, content: m.text, timestamp: 0 })) };
  const first = await run.project(book.open(request), request, base);
  const assistant = call('S1');
  first.begin(assistant.content);
  const rpc = { runId: 'run', turnId: 'turn', toolCallId: 'read', args: { ids: ['S1'] } };
  for (const override of [{ runId: 'old' }, { turnId: 'old' }, { toolCallId: 'other' }, { args: { ids: ['S2'] } }]) {
    await assert.rejects(run.execute({ ...rpc, ...override }), /stale/);
  }
  const result = await run.execute(rpc);
  await assert.rejects(run.execute(rpc), /stale/);
  const message = { role: 'toolResult', toolName: 'view_screen', toolCallId: 'read', ...result };
  const next = { ...request, requestId: 'next', messages: [...request.messages, assistant, message, { role: 'user', text: 'extra' }] };
  await assert.rejects(run.project(book.open(next), next, { messages: [...base.messages, assistant, message] }), /stale/);
});

test('malformed calls cannot authorize an RPC even when their parsed IDs match', async () => {
  const book = createVoiceScenes({ allowed: () => true, capture: async () => 'frame' });
  add(book, 1);
  const request = { ...answer(1, 2), requestId: 'turn' };
  const run = createWindowRun(model);
  const step = await run.project(book.open(request), request, { messages: [] });
  step.begin([{ ...call('S1').content[0], argumentsError: 'truncated' }]);
  await assert.rejects(run.execute({ runId: 'run', turnId: 'turn', toolCallId: 'read', args: { ids: ['S1'] } }), /stale/);
});

test('concurrent tool RPCs cannot spend the last slot more than once', async () => {
  const book = createVoiceScenes({ allowed: () => true, capture: async () => 'frame' });
  for (const id of [1, 2, 3]) add(book, id);
  const request = { ...answer(1, 2, 3, 4), requestId: 'turn' };
  const run = createWindowRun(model);
  const step = await run.project(book.open(request), request, { messages: [] });
  const { content } = calls(['S1'], ['S2'], ['S3']);
  step.begin(content);
  const results = await Promise.all(content.map(c => run.execute({
    runId: 'run', turnId: 'turn', toolCallId: c.id, args: c.arguments,
  })));
  assert.equal(results.filter(r => !r.isError).length, 2);
  assert.match(results.find(r => r.isError).content[0].text, /最多查看 2 张/);
});

test('FIFO eviction between approval and the steered request degrades only the released frame', async () => {
  const book = createVoiceScenes({ allowed: () => true, capture: async () => 'frame' });
  const ids = Array.from({ length: 32 }, (_, i) => i + 1);
  for (const id of ids) add(book, id);
  const request = { ...answer(...ids), requestId: 'turn' };
  const run = createWindowRun(model);
  const messages = request.messages.map(m => ({ role: m.role, content: m.text, timestamp: 0 }));
  const first = await run.project(book.open(request), request, { messages });
  const assistant = call('S1', 'S2');
  first.begin(assistant.content);
  const result = await run.execute({ runId: 'run', turnId: 'turn', toolCallId: 'read', args: assistant.content[0].arguments });
  assert.equal(result.isError, false);
  add(book, 33);
  const next = answer(...ids, 33);
  const pair = [assistant, { role: 'toolResult', toolName: 'view_screen', toolCallId: 'read', ...result }];
  next.messages.splice(-1, 0, ...pair);
  const step = await run.project(book.open(next), next, {
    messages: [...messages, ...pair, { role: 'user', content: '对比', timestamp: 0 }],
  });
  step.check();
  assert.deepEqual(step.attached, ['S33', 'S2']);
  assert.match(step.context.messages.at(-2).content[0].text, /S1 已释放/);
});

test('a steered capture too large to attach still keeps the schema for an active failed tool exchange', async () => {
  const { estimate } = await import('../core/budget.ts');
  const book = createVoiceScenes({ allowed: () => true, capture: async () => 'frame' });
  const request = { ...answer(1), requestId: 'turn' };
  const spec = { ...model, contextWindow: 15000 };
  const run = createWindowRun(spec);
  const initial = await run.project(book.open(request), request, { messages: [{ role: 'user', content: '对比' }] });
  const assistant = call('S9');
  initial.begin(assistant.content);
  const result = await run.execute({ runId: 'run', turnId: 'turn', toolCallId: 'read', args: assistant.content[0].arguments });
  assert.equal(result.isError, true);
  add(book, 2);
  const next = { ...answer(1, 2), requestId: 'next' };
  next.messages.splice(-1, 0, assistant, { role: 'toolResult', toolName: 'view_screen', toolCallId: 'read', ...result });
  next.messages.at(-1).text += '补'.repeat(spec.contextWindow - spec.maxTokens - estimate(next.messages, 'answer') - 900);
  const messages = next.messages.map(m => m.role === 'user' ? { role: 'user', content: m.text } : m);
  const step = await run.project(book.open(next), next, { messages });
  assert.deepEqual(step?.context.tools, initial.context.tools);
  assert.deepEqual(step.attached, []);
  step.begin(assistant.content);
  const limit = await run.execute({ runId: 'run', turnId: 'next', toolCallId: 'read', args: assistant.content[0].arguments });
  assert.match(limit.content[0].text, /次数上限/);
});

test('narrow remaining budget after a failed tool exchange drops tools instead of risking a convergence context error', async () => {
  const { estimate } = await import('../core/budget.ts');
  const book = createVoiceScenes({ allowed: () => true, capture: async () => 'frame' });
  const request = { ...answer(1), requestId: 'turn' };
  const spec = { ...model, contextWindow: 15000 };
  const run = createWindowRun(spec);
  const initial = await run.project(book.open(request), request, { messages: [{ role: 'user', content: '对比' }] });
  const assistant = call('S9');
  initial.begin(assistant.content);
  const result = await run.execute({ runId: 'run', turnId: 'turn', toolCallId: 'read', args: assistant.content[0].arguments });
  assert.equal(result.isError, true);
  const next = { ...answer(1, 2), requestId: 'next' };
  next.messages.splice(-1, 0, assistant, { role: 'toolResult', toolName: 'view_screen', toolCallId: 'read', ...result });
  next.messages.at(-1).text += '补'.repeat(spec.contextWindow - spec.maxTokens - estimate(next.messages, 'answer') - 300);
  const messages = next.messages.map(m => m.role === 'user' ? { role: 'user', content: m.text } : m);
  const step = await run.project(book.open(next), next, { messages });
  assert.equal(step?.context.tools, undefined);
  assert.deepEqual(step?.attached, []);
});

test('mid-capture revocation throws denied even inside the live-only budget tier', async () => {
  const { estimate } = await import('../core/budget.ts');
  const pending = Promise.withResolvers();
  let allowed = true;
  const book = createVoiceScenes({ allowed: () => allowed, capture: () => pending.promise });
  add(book, 1);
  const request = answer(1);
  const spec = { maxTokens: 4096, contextWindow: 4096 + estimate(request.messages, 'answer') + 4300 };
  const access = book.open(request);
  const projecting = createWindowRun(spec).project(access, request, { messages: [{ role: 'user', content: '问题1', timestamp: 0 }] });
  allowed = false;
  book.clear();
  pending.resolve('frame');
  await assert.rejects(projecting, /denied/);
});
