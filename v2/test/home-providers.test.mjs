import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Socket } from 'node:net';
import { test } from 'node:test';
import { getSupportedThinkingLevels } from '@earendil-works/pi-ai';
import { homeModel } from '../core/home-protocol.ts';
import { openModels } from '../main/models.ts';
import { describeModel, infer } from '../pi/inference.ts';
import { newProfile } from './home-fixtures.mjs';

test('Home adapters send one scoped request with the reserved output budget for every admitted API key model and level', async t => {
  const host = await openModels(await newProfile(t));
  const providers = host.snapshot().providers.filter(p => p.methods.includes('api_key'));
  const key = 'fixture-isolated-key';
  const messages = [{ role: 'user', text: '第一句' }, { role: 'assistant', text: '已完成' },
    { role: 'user', text: '/补充原文' }];
  const calls = [];
  let sockets = 0, models = 0, cases = 0;
  t.mock.method(Socket.prototype, 'connect', () => { sockets++; throw new Error('no network'); });
  t.mock.method(globalThis, 'fetch', async (input, init) => {
    const request = new Request(input, { ...init, duplex: 'half' });
    const raw = await request.text();
    const data = JSON.parse(raw);
    const target = new URL(request.url);
    const headers = JSON.stringify([...request.headers]);
    calls.push({
      openCodeSession: !!request.headers.get('x-opencode-session'),
      scoped: target.protocol === 'https:' && request.method === 'POST' &&
        ([...request.headers.values()].some(value => value === key || value === 'Bearer ' + key) || target.searchParams.get('key') === key),
      unique: !data.tools?.length && !data.fallbacks?.length && !data.models?.length && !data.fallback_models?.length &&
        !headers.includes('server-side-fallback'),
      messages: /Wick/.test(raw) && /第一句.*已完成.*补充原文/.test(raw) && !raw.includes(key),
      limit: data.max_output_tokens ?? data.max_tokens ?? data.max_completion_tokens ??
        data.generationConfig?.maxOutputTokens ?? data.options?.maxTokens,
      thinking: data.thinking?.budget_tokens ?? data.generationConfig?.thinkingConfig?.thinkingBudget ?? 0,
    });
    return Response.json({ error: { message: 'controlled' } }, { status: 429 });
  });
  const failures = new Map();
  for (const { id } of providers) {
    await host.directory.login(id, 'api_key', { signal: new AbortController().signal, notify() {},
      prompt: async p => p.type === 'secret' ? key : 'my-account' });
    await host.directory.use(id, async runtime => {
      const sessionId = host.homeSessionId(id, host.directory.version(id));
      for (const model of runtime.getModels(id).filter(m => m.input.includes('image'))) {
        models++;
        for (const thinkingLevel of model.reasoning ? getSupportedThinkingLevels(model) : [undefined]) {
          cases++;
          calls.length = 0;
          const spec = homeModel.parse(describeModel({ providerId: id, modelId: model.id, thinkingLevel }, model, 'api_key'));
          const request = { runId: randomUUID(), requestId: randomUUID(), kind: 'answer', messages,
            inputs: [{ id: randomUUID(), entry: 'fixture' }] };
          const code = await infer(runtime, model, spec, 'api_key', request, {
            sessionId, signal: AbortSignal.timeout(3000), beforeSend() {}, record() {},
          })
            .then(() => 'unexpected', e => e.message === 'HTTP 429' ? 'limited' : 'other');
          const wire = calls[0];
          if (code !== 'limited' || calls.length !== 1 || !wire?.scoped || !wire.unique || !wire.messages ||
              wire.openCodeSession !== (id === 'opencode' || id === 'opencode-go') ||
              wire.limit !== spec.maxTokens || wire.thinking >= spec.maxTokens) {
            const kind = JSON.stringify([model.api, code, calls.length, spec.maxTokens, wire]);
            if (!failures.has(kind)) failures.set(kind, [id, model.id, thinkingLevel]);
          }
        }
      }
    });
  }
  t.diagnostic(JSON.stringify({ providers: providers.length, models, cases, sockets, failures: [...failures].slice(0, 10) }));
  assert.equal(sockets, 0);
  assert.equal(failures.size, 0);
});
