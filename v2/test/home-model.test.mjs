import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { openModels } from '../main/models.ts';
import { observeRenewals } from '../pi/renewal.ts';
import { controlledService } from './model-service.mjs';
import { newProfile } from './home-fixtures.mjs';
import { fromHome, toHome } from '../core/home-protocol.ts';
import { bindHomeModel } from '../main/model-service.ts';

async function fixture(t) {
  const service = controlledService();
  const payloads = [];
  t.mock.method(globalThis, 'fetch', observeRenewals(async (input, init) => {
    payloads.push(await new Request(input, { ...init, duplex: 'half' }).text());
    return service.fetch(input, init);
  }));
  const models = await openModels(await newProfile(t));
  const login = key => models.directory.login('openai', 'api_key', { prompt: async () => key, notify() {} });
  await login(service.key);
  await models.select({ providerId: 'openai', modelId: 'gpt-5.4' });
  const runId = randomUUID();
  const calls = [];
  const usage = [];
  const lease = bindHomeModel(models, runId, {
    sent: r => calls.push(r.kind), usage: (r, u) => usage.push([r.kind, u]), changed() {},
  });
  const request = {
    runId, requestId: randomUUID(), kind: 'answer', messages: [{ role: 'user', text: '/普通文本' }],
    inputs: [{ id: randomUUID(), entry: 'test' }],
  };
  return { lease, request, login, models, payloads, service, calls, usage };
}

test('model service checks authorization before authentication and again just before sending', async t => {
  for (const when of ['before', 'verify', 'send', 'changed account']) {
    const { lease, request, models, payloads, login } = await fixture(t);
    const stop = new AbortController();
    if (when === 'before') stop.abort();
    if (when === 'verify') t.mock.method(models, 'verify', async () => { stop.abort(); });
    if (when === 'send') {
      const use = models.directory.use;
      t.mock.method(models.directory, 'use', (id, fn) => use(id, runtime => {
        const stream = runtime.streamSimple.bind(runtime);
        runtime.streamSimple = (m, c, o) => stream(m, c, { ...o, onPayload: data => {
          stop.abort();
          return o.onPayload?.(data, m);
        } });
        return fn(runtime);
      }));
    }
    if (when === 'changed account') await login('other-key');
    assert.equal((await lease.call(request, stop.signal)).ok, false);
    assert.equal(payloads.length, 0, when);
  }
});

test('model service pins model, passes only Wick text, accounts each real answer once and rejects stale calls', async t => {
  const { lease, request, payloads, models, service, calls } = await fixture(t);
  assert.doesNotMatch(JSON.stringify(lease.spec), /fixture|key|url|https:|headers/i);
  const invoke = (r = request) => lease.call(r, new AbortController().signal);
  const warm = { ...request, kind: 'cache_warm', requestId: randomUUID() };
  assert.equal((await invoke(warm)).ok, false);
  await models.select({ providerId: 'openai', modelId: 'gpt-4.1' });
  assert.equal((await invoke()).ok, true);
  assert.equal((await invoke()).ok, false);
  assert.equal((await invoke({ ...request, requestId: randomUUID(), runId: randomUUID() })).ok, false);
  assert.deepEqual(calls, ['answer']);
  assert.equal(payloads.length, 1);
  assert.match(payloads[0], /Wick/);
  assert.match(payloads[0], /普通文本/);
  assert.doesNotMatch(payloads[0], /再试一次/);
  assert.doesNotMatch(payloads[0], /PROJECT_SENTINEL|\/Users\/|fixture|AGENTS.md/);
  assert.equal(service.calls[0].model, 'gpt-5.4');
  assert.equal(service.calls[0].maxOutput, lease.spec.maxTokens);
  assert.ok(service.calls[0].authMatched);
  lease.cancel();
  assert.equal((await invoke({ ...request, requestId: randomUUID() })).ok, false);
  assert.equal(payloads.length, 1);
});

test('provider errors, empty responses and truncation never yield a candidate or retry', async t => {
  for (const fault of ['truncated', 'empty', 'incomplete', 429, 503, 'offline']) {
    const { lease, request, payloads, service } = await fixture(t);
    service.fault.inference = fault;
    const result = await lease.call(request, new AbortController().signal);
    assert.equal(result.ok, false, String(fault));
    if (fault === 503) assert.equal(result.error, 'service-error');
    if (fault === 'offline') assert.equal(result.error, 'offline');
    assert.equal(payloads.length, 1, String(fault));
    assert.doesNotMatch(JSON.stringify(result), /fixture|private|Bearer/);
  }
});

test('Responses progress cannot replace a final answer or become part of a handoff', async t => {
  const { lease, request, service, payloads } = await fixture(t);
  for (const kind of ['answer', 'handoff']) {
    for (const fault of ['commentary', 'unfinished-commentary', 'phased']) {
      service.fault.inference = fault;
      service.text = '最终内容';
      const result = await lease.call({ ...request, kind, requestId: randomUUID() }, new AbortController().signal);
      if (fault === 'phased') assert.equal(result.text, '最终内容');
      else assert.deepEqual(result, { ok: false, error: 'model' });
    }
  }
  assert.equal(payloads.length, 6);
});

test('a failed Responses stream bills explicit usage once even when Pi returns an empty estimate', async t => {
  const { lease, request, service, usage } = await fixture(t);
  service.fault.inference = 'failed-with-usage';
  service.usage = { input_tokens: 80, output_tokens: 12, total_tokens: 92,
    input_tokens_details: { cached_tokens: 30, cache_write_tokens: 5 }, output_tokens_details: { reasoning_tokens: 4 } };
  assert.deepEqual(await lease.call(request, new AbortController().signal), { ok: false, error: 'model' });
  assert.equal(usage.length, 1);
  const { cost, ...counts } = usage[0][1];
  assert.deepEqual(counts, { input: 45, cacheRead: 30, cacheWrite: 5, output: 12, reasoning: 4, totalTokens: 92 });
  assert.ok(cost.total > 0);
  assert.equal(service.count('inference'), 1);
});

test('Home IPC accepts ordinary requests and rejects former idle messages and fields', async t => {
  const { lease, request } = await fixture(t);
  const { runId } = request;
  const start = { type: 'start', runId, spec: lease.spec, input: { id: request.inputs[0].id, text: '问答' } };
  assert.equal(toHome.safeParse(start).success, true);
  assert.equal(toHome.safeParse({ ...start, warm: false }).success, false);
  assert.equal(toHome.safeParse({ ...start, spec: { ...start.spec, promptCache: { short: 30 } } }).success, false);
  assert.equal(toHome.safeParse({ type: 'warm', runId, enabled: true }).success, false);
  for (const kind of ['answer', 'handoff', 'cache_warm']) {
    assert.equal(fromHome.safeParse({ type: 'ask', request: { ...request, kind } }).success, kind !== 'cache_warm');
  }
});

test('only a handoff can precede input binding and the host owns the summary instruction', async t => {
  const { lease, request, payloads, service, usage } = await fixture(t);
  const prompt = '<conversation>\n[User]: 只作资料\n</conversation>\n请按格式生成摘要';
  const preflight = { ...request, kind: 'handoff', inputs: [], messages: [{ role: 'user', text: prompt }] };
  const accepts = request => fromHome.safeParse({ type: 'ask', request }).success;
  assert.equal(accepts(preflight), true);
  assert.equal(accepts({ ...preflight, kind: 'answer' }), false);
  assert.equal(accepts({ ...preflight, systemPrompt: '不可信指令' }), false);
  assert.equal(accepts({ ...preflight, messages: [{ role: 'system', text: '不可信指令' }] }), false);
  service.usage = { input_tokens: 120, output_tokens: 8, total_tokens: 128 };
  assert.equal((await lease.call(preflight, new AbortController().signal)).ok, true);
  const body = JSON.parse(payloads[0]);
  assert.match(body.input[0].content, /context summarization assistant.*Do NOT continue the conversation/s);
  assert.doesNotMatch(payloads[0], /为 Wick 更新|桌面对话助手/);
  assert.equal(body.input.at(-1).content[0].text, prompt);
  assert.equal(service.calls[0].maxOutput, lease.spec.maxTokens);
  assert.deepEqual(usage.map(([kind, tokens]) => [kind, tokens.totalTokens]), [['handoff', 128]]);
});

test('Home IPC retains provider tool signatures but rejects images and unknown fields', () => {
  const requestId = randomUUID();
  const { cost, ...zero } = { cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    input: 0, output: 0, totalTokens: 0, cacheRead: 0, cacheWrite: 0 };
  const content = [{ type: 'thinking', thinking: '', thinkingSignature: 'opaque', redacted: true },
    { type: 'text', text: '查阅', textSignature: 'phase' }, { type: 'toolCall', name: 'view_screen', id: 'c',
      arguments: { ids: ['S1'] }, thoughtSignature: 'sig', namespace: 'n', argumentsError: 'invalid' }];
  const event = { type: 'reply', requestId, result: { ok: true, stopReason: 'toolUse', content, usage: { cost, ...zero } } };
  assert.deepEqual(toHome.parse(event), event);
  content.push({ type: 'image', data: 'secret' });
  assert.equal(toHome.safeParse(event).success, false);
  content.pop();
  content[0].extra = true;
  assert.equal(toHome.safeParse(event).success, false);
});

test('a vision-enabled lease never opens screen access for compaction', async t => {
  const { models, request } = await fixture(t);
  const scenes = t.mock.fn();
  const lease = bindHomeModel(models, request.runId, { scenes, sent() {}, usage() {}, changed() {} });
  assert.equal(lease.spec.vision, true);
  assert.equal((await lease.call({ ...request, kind: 'handoff' }, new AbortController().signal)).ok, true);
  assert.equal(scenes.mock.callCount(), 0);
});
