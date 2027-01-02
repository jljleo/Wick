import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { startSession } from '../pi/home-session.ts';
import { openTranscript, recoverInputs } from '../pi/transcript.ts';
import { fixtureModel, input, newProfile, reply, until } from './home-fixtures.mjs';

const small = { ...fixtureModel, contextWindow: 4000, maxTokens: 400 };
const big = { ...fixtureModel, contextWindow: 200_000, maxTokens: 20_000 };
const largeInput = '小王选了蓝色，不要红色。' + '甲'.repeat(1550);
const recentInput = '近期原文 ' + '乙'.repeat(950);
const question = '我选了什么？' + '丙'.repeat(1200);

function response(text, tokens = 125) {
  const result = reply(text);
  return { ...result, usage: { ...result.usage, input: tokens - 7, totalTokens: tokens } };
}

async function fixture(t) {
  const root = await newProfile(t);
  const home = randomUUID();
  const calls = [];
  let manager = openTranscript(root, home, false);
  let current;
  const f = {
    home, calls,
    disk: () => openTranscript(root, home, true),
    summaries: () => f.disk().getBranch().filter(e => e.type === 'compaction'),
    async start(spec = big) {
      if (current) {
        await current.close();
        manager = f.disk();
      }
      const runId = randomUUID();
      current = await startSession(manager, runId, spec, async (request, signal) => {
        calls.push(request);
        return f.respond?.(request, signal) ?? response(request.kind === 'handoff' ? 'H1 蓝色' : '已记住');
      }, async () => ({ content: [{ type: 'text', text: '屏幕截图 S1' }], isError: false }));
      return { session: current, runId };
    },
    async ask(text, spec = big) {
      const { session } = await f.start(spec);
      await session.prompt(input(text));
      return session.answer();
    },
  };
  t.after(async () => current?.close());
  return f;
}

async function history(f) {
  const first = await f.ask(largeInput);
  const recent = await f.ask(recentInput);
  return { first, recent };
}

test('the answer and summary budgets include their own system instructions and reserve the output cap', async () => {
  const { limits, estimate } = await import('../core/budget.ts');
  assert.equal(limits(big).capacity, 180000);
  assert.equal(limits({ ...big, maxTokens: 60000 }).capacity, 140000);
  const one = [{ role: 'user', text: '测试' }];
  assert.ok(estimate(one, 'answer') > 50);
  assert.ok(estimate([...one, ...one], 'answer') > estimate(one, 'answer'));
  assert.notEqual(estimate(one, 'answer'), estimate(one, 'handoff'));
});

test('Pi compacts before a large Chinese paste, updates the native summary and keeps the original branch', async t => {
  const f = await fixture(t);
  const { first, recent } = await history(f);
  const current = await f.ask(question, small);
  assert.deepEqual(f.calls.map(c => c.kind), ['answer', 'answer', 'handoff', 'answer']);
  const preflight = f.calls[2];
  assert.deepEqual(preflight.inputs, []);
  assert.deepEqual(f.calls[1].messages.map(m => m.entry), [first.inputs[0].entry, first.entry, recent.inputs[0].entry]);
  assert.deepEqual(f.calls[3].messages.map(m => m.entry), [undefined, recent.inputs[0].entry, recent.entry, current.inputs[0].entry]);
  assert.ok(f.calls.every(r => !('kept' in r)));
  assert.ok(!('entry' in preflight.messages[0]));
  assert.ok(!('entry' in f.calls[3].messages[0]));
  assert.equal(preflight.runId, f.calls[3].runId);
  assert.deepEqual(preflight.messages.map(m => m.role), ['user']);
  assert.match(preflight.messages[0].text, /# Conversation.*选了蓝色.*# Instructions.*concise checkpoint/s);
  assert.doesNotMatch(preflight.messages[0].text, /近期原文|我选了什么/);
  assert.match(f.calls[3].messages[0].text, /<summary>.*H1 蓝色\n<\/summary>/s);
  assert.deepEqual(f.calls[3].messages.slice(1).map(m => m.text), [recentInput, '已记住', question]);
  assert.equal(f.summaries().length, 1);
  assert.ok(f.disk().getEntry(first.entry));
  assert.ok(f.disk().getEntry(recent.inputs[0].entry));
  await f.ask('补充预算。' + '财'.repeat(900));
  f.respond = r => response(r.kind === 'answer' ? '绿色' :
    r.messages[0].text.includes('<conversation>') ? 'H2 蓝色，预算待定' : '确认过颜色');
  await f.ask('改选绿色，待定预算。' + '丁'.repeat(1450), small);
  assert.equal(f.summaries().length, 2);
  assert.deepEqual(f.calls.slice(-3).map(r => r.kind), ['handoff', 'handoff', 'answer']);
  assert.match(f.calls.at(-3).messages[0].text, /近期原文.*<previous-summary>.*H1 蓝色/s);
  assert.match(f.calls.at(-2).messages[0].text, /# Conversation.*我选了什么/s);
  await f.ask('跨日重开继续', small);
  const last = JSON.stringify(f.calls.at(-1).messages);
  assert.equal(last.match(/H2/g).length, 1);
  assert.match(last, /H2 蓝色，预算待定.*确认过颜色.*补充预算.*改选绿色.*跨日重开继续/);
  assert.doesNotMatch(last, /H1|甲甲甲|乙乙乙/);
  assert.equal(f.disk().getSessionId(), f.home);
});

test('Pi uses the last answer usage for native compaction at the next prompt', async t => {
  const f = await fixture(t);
  await f.ask(largeInput);
  f.respond = r => r.kind === 'handoff' ? response('原生摘要') : response('已完成', 3250);
  const receipt = await f.ask(recentInput, small);
  assert.equal(receipt.text, '已完成');
  assert.deepEqual(f.calls.map(c => c.kind), ['answer', 'answer']);
  assert.equal(f.summaries().length, 0);
  await f.ask('继续', small);
  assert.deepEqual(f.calls.map(c => c.kind), ['answer', 'answer', 'handoff', 'answer']);
  assert.deepEqual(f.calls[2].inputs, []);
  assert.equal(f.summaries().length, 1);
  assert.match(JSON.stringify(f.calls.at(-1).messages), /原生摘要.*近期原文.*已完成.*继续/);
});

test('failed auto-compaction cannot invalidate the already completed answer', async t => {
  const f = await fixture(t);
  await f.ask(largeInput);
  f.respond = r => r.kind === 'handoff' ? { ok: false, error: 'service-error' } : response('可发布', 3250);
  const receipt = await f.ask(recentInput, small);
  await assert.rejects(f.ask('新一轮', small), /service-error/);
  assert.deepEqual(f.calls.map(c => c.kind), ['answer', 'answer', 'handoff']);
  assert.equal(receipt.text, '可发布');
  assert.deepEqual(f.summaries(), []);
  assert.ok(f.disk().getEntry(receipt.entry));
});

test('a small model does not compact every short answer', async t => {
  const f = await fixture(t);
  for (let i = 0; i < 4; i++) await f.ask('短'.repeat(300), small);
  assert.deepEqual(f.calls.map(r => r.kind), Array(4).fill('answer'));
});

test('an oversized current input fails before contacting the provider and is never silently shortened', async t => {
  const f = await fixture(t);
  await assert.rejects(f.ask('太长'.repeat(3000), small), /context/);
  assert.equal(f.calls.length, 0);
});

test('the final projected request must still fit after Pi retains recent history', async t => {
  const f = await fixture(t);
  await history(f);
  await assert.rejects(f.ask('单独放得下' + '中'.repeat(2750), small), { message: 'context' });
  assert.deepEqual(f.calls.map(c => c.kind), ['answer', 'answer', 'handoff']);
});

test('oversized steering cannot leak a partial answer or send a shortened follow-up', async t => {
  const f = await fixture(t);
  const held = Promise.withResolvers();
  f.respond = () => held.promise;
  const { session } = await f.start(small);
  const task = session.prompt(input('第一条'));
  await until(() => f.calls.length);
  await session.steer(input('补'.repeat(3800)));
  held.resolve(response('中间候选'));
  await task;
  assert.throws(() => session.answer(), { message: 'context' });
  assert.equal(f.calls.length, 1);
});

test('switching to a model too small even for the summary never borrows an old provider or leaves a partial handoff', async t => {
  const f = await fixture(t);
  await f.ask('超长历史' + '长'.repeat(4900));
  await f.ask(recentInput);
  await assert.rejects(f.ask('新模型', small), /context/);
  assert.equal(f.calls.length, 2);
  assert.deepEqual(f.summaries(), []);
});

test('steering during preflight survives compaction in order and binds repeated messages once each', async t => {
  const f = await fixture(t);
  await history(f);
  const held = Promise.withResolvers();
  f.respond = r => r.kind === 'handoff' ? held.promise : response('最终确认');
  const { session } = await f.start(small);
  const prompts = [question, '本轮更正', '相同', '相同'].map(input);
  const first = session.prompt(prompts[0]);
  await until(() => f.calls.length === 3);
  for (const prompt of prompts.slice(1)) await session.steer(prompt);
  held.resolve(response('小王偏好蓝色'));
  await first;
  const { inputs } = session.answer();
  assert.deepEqual(inputs.map(i => i.id), prompts.map(p => p.id));
  assert.deepEqual(f.calls[2].inputs, []);
  assert.doesNotMatch(JSON.stringify(f.calls[2].messages), /我选了什么|本轮更正|相同/);
  const final = f.calls.at(-1);
  assert.equal(final.kind, 'answer');
  const users = final.messages.filter(m => m.role === 'user').slice(-4);
  assert.deepEqual(users.map(m => m.text), prompts.map(p => p.text));
  assert.deepEqual(users.map(m => m.entry), inputs.map(i => i.entry));
});

for (const phase of ['while summarizing', 'after summary', 'queued while summarizing']) {
  test('closing aborts pending work and prevents late answers: ' + phase, async t => {
    const f = await fixture(t);
    await history(f);
    const pending = Promise.withResolvers();
    let active;
    f.respond = (r, signal) => {
      if (r.kind === 'handoff' && phase === 'after summary') return response('已完成摘要');
      active = signal;
      return pending.promise;
    };
    const { session } = await f.start(small);
    const task = session.prompt(input(question));
    await until(() => active);
    if (phase === 'queued while summarizing') await session.steer(input('迟到插话'));
    const count = f.calls.length;
    const closing = session.close();
    assert.equal(active.aborted, true);
    pending.resolve(response('LATE_TEXT'));
    await Promise.allSettled([task]);
    await closing;
    assert.throws(() => session.answer());
    assert.equal(session.agent.pendingMessageCount, 0);
    assert.equal(f.calls.length, count);
    assert.equal(f.summaries().length, phase === 'after summary' ? 1 : 0);
    assert.doesNotMatch(JSON.stringify(f.disk().getBranch()), /LATE_TEXT/);
  });
}

for (const error of ['truncated', 'denied']) {
  test('native preflight can fall back to fitting history only for a recoverable failure: ' + error, async t => {
    const f = await fixture(t);
    f.respond = () => response('完成', 3250);
    await history(f);
    f.respond = r => r.kind === 'handoff' ? { ok: false, error } : response('继续');
    const result = f.ask('短追问', small);
    if (error === 'denied') {
      await assert.rejects(result, { message: 'denied' });
      assert.deepEqual(f.calls.map(c => c.kind), ['answer', 'answer', 'handoff']);
    } else {
      await result;
      assert.deepEqual(f.calls.map(c => c.kind), ['answer', 'answer', 'handoff', 'answer']);
      assert.deepEqual(f.calls.at(-1).messages.map(m => m.text), [largeInput, '完成', recentInput, '完成', '短追问']);
    }
    assert.deepEqual(f.calls[2].inputs, []);
    assert.deepEqual(f.summaries(), []);
  });
}

for (const error of ['truncated', 'model', 'bad-request', 'missing-session', 'model-not-found']) {
  test('a rejected preflight cannot send the oversized original or write a summary: ' + error, async t => {
    const f = await fixture(t);
    await history(f);
    f.respond = () => ({ ok: false, error });
    await assert.rejects(f.ask(question, small), { message: 'context' });
    assert.deepEqual(f.calls.map(r => r.kind), ['answer', 'answer', 'handoff']);
    assert.deepEqual(f.summaries(), []);
  });
}

test('non-recoverable preflight failures retain the provider error and never send an answer', async t => {
  for (const error of ['limited', 'quota', 'rate-limit', 'service-error', 'offline', 'denied', 'reconnect']) {
    const f = await fixture(t);
    await history(f);
    f.respond = () => ({ ok: false, error });
    await assert.rejects(f.ask(question, small), { message: error });
    assert.deepEqual(f.calls.map(r => r.kind), ['answer', 'answer', 'handoff']);
    assert.deepEqual(f.summaries(), []);
  }
});

test('an invalid retention boundary must not discard the complete conversation on reopen', async t => {
  const f = await fixture(t);
  await history(f);
  await f.ask(question, small);
  const m = f.disk();
  const { readFile, writeFile } = await import('node:fs/promises');
  const file = m.getSessionFile();
  const rows = (await readFile(file, 'utf8')).trimEnd().split('\n').map(row => JSON.parse(row));
  rows.find(row => row.type === 'compaction').firstKeptEntryId = 'unknown';
  await writeFile(file, rows.map(row => JSON.stringify(row)).join('\n') + '\n');
  await assert.rejects(f.ask('不能继续', small), /recovery/);
});

test('an unpublished steering candidate cannot reach a summary before stop or after recovery', async t => {
  const f = await fixture(t);
  const gate = Promise.withResolvers();
  f.respond = request => request.kind === 'handoff' ? response('上下文摘要')
    : f.calls.length === 1 ? gate.promise : response('未发布的末答', 3250);
  const { session, runId } = await f.start(small);
  const inputs = [input('选椅子'), input(recentInput)];
  const first = session.prompt(inputs[0]);
  await until(() => f.calls.length);
  await session.steer(inputs[1]);
  gate.resolve(response('旧候选不得进摘要'));
  await first;
  await session.agent.waitForIdle();
  await session.close();
  const disk = f.disk();
  const restored = recoverInputs(disk, { runId, status: 'stopped', inputs });
  assert.deepEqual(f.calls.map(c => c.kind), ['answer', 'answer']);
  f.respond = undefined;
  const next = await f.ask('继续', small);
  assert.deepEqual(f.calls[2].messages.map(m => m.entry),
    [...restored.inputs.map(i => i.entry), restored.marker, next.inputs[0].entry]);
  await f.ask('再看看' + '大'.repeat(1300), small);
  await f.ask('继续挑选' + '黄'.repeat(1550), small);
  assert.ok(f.summaries().length > 0);
  assert.doesNotMatch(JSON.stringify(f.calls.slice(2)), /旧候选不得进摘要|未发布的末答/);
});

test('native compaction accepts text-only tool history and carries it into handoff', async t => {
  const f = await fixture(t);
  let first = true;
  f.respond = () => {
    if (!first) return response('已记住');
    first = false;
    return { ok: true, stopReason: 'toolUse', content: [
      { type: 'toolCall', name: 'view_screen', id: 'lookup', arguments: { ids: ['S1'] } },
    ], usage: response('').usage };
  };
  await f.ask(largeInput, { ...big, vision: true });
  await f.ask(recentInput);
  await f.ask(question, small);
  const summary = f.calls.find(r => r.kind === 'handoff');
  assert.match(summary.messages[0].text, /view_screen/);
  assert.doesNotMatch(JSON.stringify(summary), /"type":"image"/);
  assert.ok(f.summaries().length);
});
