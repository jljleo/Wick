import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { startSession } from '../pi/home-session.ts';
import { openTranscript, position, recoverBranch } from '../pi/transcript.ts';
import { fixtureModel, input, newProfile, reply, until } from './home-fixtures.mjs';

const small = { ...fixtureModel, contextWindow: 4000, maxTokens: 400 };
const big = { ...fixtureModel, contextWindow: 200_000, maxTokens: 20_000 };
const largeInput = '小王选了蓝色，不要红色。' + '甲'.repeat(2300);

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
      const before = position(manager);
      current = await startSession(manager, runId, spec, async (request, signal) => {
        calls.push(request);
        return f.respond?.(request, signal) ?? reply(request.kind === 'handoff' ? 'H1 蓝色' : '已记住');
      });
      return { session: current, runId, before };
    },
    async ask(text, spec = big) {
      const { session } = await f.start(spec);
      await session.prompt(input(text));
      return session.answer();
    },
    async rollback({ session, runId, before }) {
      await session.close();
      current = undefined;
      manager = f.disk();
      recoverBranch(manager, { runId, before });
      manager = f.disk();
    },
  };
  t.after(async () => current?.close());
  return f;
}

test('A6 compares the estimated complete input against both limits, including equality and the real output cap', async () => {
  const { limits, needsHandoff, estimate } = await import('../core/budget.ts');
  assert.deepEqual(limits(big), { trigger: 150000, recent: 40000, capacity: 180000 });
  assert.equal(needsHandoff(big, 149999), false);
  assert.equal(needsHandoff(big, 150000), true);
  const early = { ...big, maxTokens: 60_000 };
  assert.equal(needsHandoff(early, 139999), false);
  assert.equal(needsHandoff(early, 140000), true);
  const one = [{ role: 'user', text: '测试' }];
  assert.ok(estimate(one, 'answer') > 50);
  assert.ok(estimate([...one, ...one], 'answer') > estimate(one, 'answer'));
  assert.notEqual(estimate(one, 'answer'), estimate(one, 'handoff'));
});

test('real Pi compacts full finished turns, carries the newest handoff across two reopens and preserves raw history', async t => {
  const f = await fixture(t);
  const original = await f.ask(largeInput);
  const recent = await f.ask('近期原文 ' + '乙'.repeat(380));
  assert.ok(f.calls.every(c => c.kind === 'answer'));
  await f.ask('我选了什么？' + '丙'.repeat(300), small);
  assert.deepEqual(f.calls.map(c => c.kind), ['answer','answer','handoff','answer']);
  const first = JSON.stringify(f.calls[2].messages);
  assert.match(first, /选了蓝色/);
  assert.match(first, new RegExp(original.entry));
  assert.doesNotMatch(first, /近期原文|我选了什么/);
  assert.deepEqual(f.calls[3].messages.map(m => m.role), ['user','user','assistant','user']);
  assert.match(JSON.stringify(f.calls[3].messages), /H1 蓝色.*近期原文.*我选了什么/);
  assert.doesNotMatch(JSON.stringify(f.calls[3].messages), /甲甲甲/);
  assert.equal(f.summaries().length, 1);
  assert.ok(f.disk().getEntry(original.entry));
  assert.ok(f.disk().getEntry(recent.inputs[0].entry));
  await f.ask('改选绿色，待定预算。' + '丁'.repeat(2450));
  f.respond = r => r.kind === 'handoff' ? reply('H2 绿色，预算待定') : reply('绿色');
  await f.ask('还有什么没定？', small);
  assert.equal(f.summaries().length, 2);
  assert.match(JSON.stringify(f.calls.at(-2).messages), /H1 蓝色.*改选绿色/);
  await f.ask('跨日重开继续', small);
  const last = JSON.stringify(f.calls.at(-1).messages);
  assert.equal(last.match(/H2/g).length, 1);
  assert.match(last, /H2 绿色，预算待定.*还有什么没定.*跨日重开继续/);
  assert.doesNotMatch(last, /H1|甲甲甲|丁丁丁/);
  assert.equal(f.disk().getSessionId(), f.home);
});

test('an oversized current input fails before contacting the provider and is never silently shortened', async t => {
  const f = await fixture(t);
  await assert.rejects(f.ask('太长'.repeat(3000), small), /context/);
  assert.equal(f.calls.length, 0);
});

test('switching to a model too small even for the summary never borrows an old provider or leaves a partial handoff', async t => {
  const f = await fixture(t);
  await f.ask('超长历史' + '长'.repeat(4900));
  await assert.rejects(f.ask('新模型', small), /context/);
  assert.equal(f.calls.length, 1);
  assert.deepEqual(f.summaries(), []);
});

test('a steering checkpoint can cross the threshold; only finished interactions enter Handoff, all current inputs remain', async t => {
  const f = await fixture(t);
  await f.ask(largeInput);
  const held = Promise.withResolvers();
  f.respond = r => r.kind === 'handoff' ? reply('小王偏好蓝色') : f.calls.length === 2 ? held.promise : reply('最终确认');
  const { session } = await f.start(small);
  const first = session.prompt(input('本轮第一条'));
  await until(() => f.calls.length === 2);
  await session.steer(input('本轮更正' + '补'.repeat(560)));
  await session.steer(input('相同'));
  await session.steer(input('相同'));
  held.resolve(reply('旧候选'));
  await first;
  assert.equal(session.answer().inputs.length, 4);
  assert.deepEqual(f.calls.map(c => c.kind), ['answer','answer','handoff','answer']);
  assert.doesNotMatch(JSON.stringify(f.calls[2].messages), /本轮|旧候选|相同/);
  assert.equal(f.calls[2].inputs.length, 4);
  assert.deepEqual(f.calls.at(-1).messages.slice(1).map(m => m.text.slice(0,4)), ['本轮第一','旧候选','本轮更正','相同','相同']);
  f.respond = undefined;
  await f.ask('下一轮' + '后'.repeat(2430));
  await f.ask('请接着说', small);
  const summary = JSON.stringify(f.calls.at(-2).messages);
  assert.match(summary, /未发布候选.*旧候选.*本轮更正.*相同.*相同.*最终回答.*最终确认/);
  assert.doesNotMatch(JSON.stringify(f.calls.at(-1).messages), /旧候选/);
});

for (const phase of ['while summarizing', 'after summary', 'queued while summarizing']) {
  test('rollback excludes an interrupted handoff and late inputs from the next request and two later summaries: ' + phase, async t => {
    const f = await fixture(t);
    await f.ask(largeInput);
    const pending = Promise.withResolvers();
    f.respond = r => {
      if (r.kind === 'handoff' && phase === 'after summary') return reply('REJECTED_DIGEST');
      return pending.promise;
    };
    const turn = await f.start(small);
    const task = turn.session.prompt(input('EXCLUDED_ID' + '丙'.repeat(700)));
    await until(() => f.calls.length >= (phase === 'after summary' ? 3 : 2));
    if (phase === 'queued while summarizing') await turn.session.steer(input('STEER_EXCLUDED'));
    const closing = f.rollback(turn);
    pending.resolve(reply('LATE_TEXT'));
    await Promise.allSettled([task]);
    await closing;
    assert.equal(f.summaries().length, 0);
    const prior = f.calls.length;
    f.respond = undefined;
    await f.ask('新任务' + '新'.repeat(600), small);
    await f.ask('另一条' + '甲'.repeat(2410));
    await f.ask('继续', small);
    assert.equal(f.summaries().length, 2);
    assert.doesNotMatch(JSON.stringify(f.calls.slice(prior)), /EXCLUDED|LATE_TEXT|REJECTED_DIGEST/);
  });
}

test('failed summary keeps the original path only if it fits; an oversized returned handoff is rejected before writing', async t => {
  for (const mode of ['fit', 'overflow', 'oversize']) {
    const f = await fixture(t);
    await f.ask(largeInput);
    f.respond = r => r.kind === 'handoff' ? mode === 'oversize' ? reply('多'.repeat(3500)) :
      { ok: false, error: 'truncated' } : reply('完成');
    const result = f.ask('追问' + '追'.repeat(mode === 'overflow' ? 1200 : 600), small);
    if (mode === 'fit') {
      await result;
      assert.match(JSON.stringify(f.calls.at(-1).messages), /选了蓝色.*追问/);
    } else await assert.rejects(result, /context/);
    assert.equal(f.calls.filter(r => r.kind === 'handoff').length, 1);
    assert.equal(f.calls.length, mode === 'fit' ? 3 : 2);
    assert.deepEqual(f.summaries(), []);
  }
});

for (const error of ['missing-session', 'bad-request', 'model-not-found']) {
  for (const fits of [true, false]) {
    test(`rejected handoff keeps the original context only when it fits (${error}, fits=${fits})`, async t => {
      const f = await fixture(t);
      await f.ask(largeInput);
      f.respond = r => r.kind === 'handoff' ? { ok: false, error } : reply('完成');
      const question = '追问' + '追'.repeat(fits ? 600 : 1200);
      const result = f.ask(question, small);
      if (fits) {
        await result;
        assert.deepEqual(f.calls.at(-1).messages.map(m => m.text), [largeInput, '已记住', question]);
      } else await assert.rejects(result, { message: 'context' });
      assert.deepEqual(f.calls.map(r => r.kind), fits ? ['answer', 'handoff', 'answer'] : ['answer', 'handoff']);
      assert.deepEqual(f.summaries(), []);
    });
  }
}

test('non-recoverable handoff failures stop before answering even when the original context fits', async t => {
  for (const error of ['limited', 'quota', 'rate-limit', 'service-error', 'offline', 'denied', 'reconnect']) {
    const f = await fixture(t);
    await f.ask(largeInput);
    f.respond = () => ({ ok: false, error });
    await assert.rejects(f.ask('追问' + '追'.repeat(600), small), { message: error });
    assert.deepEqual(f.calls.map(r => r.kind), ['answer', 'handoff']);
    assert.deepEqual(f.summaries(), []);
  }
});

test('an invalid retention boundary must not discard the complete conversation on reopen', async t => {
  const f = await fixture(t);
  await f.ask(largeInput);
  await f.ask('本次' + '字'.repeat(700), small);
  const m = f.disk();
  const { readFile, writeFile } = await import('node:fs/promises');
  const file = m.getSessionFile();
  const rows = (await readFile(file, 'utf8')).trimEnd().split('\n').map(row => JSON.parse(row));
  rows.find(row => row.type === 'compaction').firstKeptEntryId = 'unknown';
  await writeFile(file, rows.map(row => JSON.stringify(row)).join('\n') + '\n');
  await assert.rejects(f.ask('不能继续', small), /recovery/);
});
