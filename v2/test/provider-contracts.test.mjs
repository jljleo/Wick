import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { format } from 'node:util';
import { getSupportedThinkingLevels } from '@earendil-works/pi-ai';
import { openModels } from '../main/models.ts';
import { interaction } from '../pi/interaction.ts';
import { probe } from '../pi/probe.ts';

test('the other admitted OAuth modules complete with isolated browser, copy-code and device inputs', async t => {
  const profile = await mkdtemp(join(tmpdir(), 'wick-m1-oauth-'));
  t.after(() => rm(profile, { recursive: true, force: true }));
  const { directory } = await openModels(profile);
  let sockets = 0;
  t.mock.method(Socket.prototype, 'connect', () => { sockets++; throw new Error('no network'); });
  const cases = [
    ['anthropic', 'browser', 'claude.ai'], ['anthropic', 'copy_code', 'claude.ai'],
    ['openrouter', null, 'openrouter.ai'], ['radius', 'browser', 'pi.dev'],
    ['radius', 'device-code', 'pi.dev'], ['xai', null, 'auth.x.ai'],
    ['meta', null, 'auth.meta.com'], ['kimi-coding', null, 'auth.kimi.com'],
  ];
  for (const [id, option, issuer] of cases) await t.test([id, option].filter(Boolean).join(' '), async sub => {
    const pages = [];
    const steps = [];
    const access = 'synthetic-' + id;
    const uri = 'https://' + issuer + '/activate';
    sub.mock.method(globalThis, 'fetch', async input => {
      const url = new URL(input.url ?? input);
      const endpoint = url.origin + url.pathname;
      if (endpoint === 'https://radius.pi.dev/v1/oauth') return Response.json({ authorizationEndpoint: uri });
      if (['https://auth.x.ai/oauth2/device/code', 'https://auth.meta.com/oidc/device/authorization/',
        'https://auth.kimi.com/api/oauth/device_authorization', 'https://radius.pi.dev/v1/oauth/device'].includes(endpoint)) {
        return Response.json({ user_code: 'TEST-ONLY', device_code: 'synthetic-device', verification_uri: uri,
          verification_uri_complete: uri, expires_in: 30, interval: 1 });
      }
      if (endpoint === 'https://openrouter.ai/api/v1/auth/keys') return Response.json({ key: access });
      if (endpoint === 'https://api.meta.ai/muse-code/key') return Response.json({ api_key: access });
      assert.ok(['https://platform.claude.com/v1/oauth/token', 'https://auth.x.ai/oauth2/token',
        'https://auth.kimi.com/api/oauth/token', 'https://auth.meta.com/oidc/device/token/',
        'https://radius.pi.dev/v1/oauth/token'].includes(endpoint), 'unrecognized token endpoint');
      return Response.json({ access_token: access, refresh_token: 'synthetic-refresh', expires_in: 3600 });
    });
    const flow = interaction(1, id, 'oauth', async address => { pages.push(new URL(address)); }, () => {
      const { step } = flow.state;
      steps.push(step.kind);
      assert.doesNotMatch(JSON.stringify(flow.state), /synthetic-|state=|code_challenge|callback_url/);
      if (step.kind === 'select') flow.answer(step.id, option);
      if (step.kind === 'manual_code') {
        const params = pages[0].searchParams;
        const target = new URL(params.get('callback_url') ?? params.get('redirect_uri'));
        target.searchParams.set('code', 'synthetic-code');
        if (params.has('state')) target.searchParams.set('state', params.get('state'));
        flow.answer(step.id, option === 'copy_code' ? 'synthetic-code' : target.href);
      }
    }, 5000);
    await directory.login(id, 'oauth', flow.io);
    assert.deepEqual(pages.map(p => p.hostname), [issuer]);
    assert.ok(steps.includes(['xai', 'meta', 'kimi-coding'].includes(id) || option === 'device-code' ? 'device' : 'manual_code'));
    const { auth } = await (await openModels(profile)).directory.resolve(id);
    assert.ok(auth.apiKey === access || auth.headers?.Authorization === 'Bearer ' + access);
  });
  assert.equal(sockets, 0);
});

test('each admitted API key adapter sends only the literal input, one fixed text, and no retry after 429', async t => {
  const profile = await mkdtemp(join(tmpdir(), 'wick-m1-providers-'));
  t.after(() => rm(profile, { recursive: true, force: true }));
  const key = 'WICK_LITERAL_KEY';
  const sentinel = 'fixture-ambient-forbidden';
  process.env[key] = sentinel;
  process.env.CLOUDFLARE_ACCOUNT_ID = sentinel;
  process.env.GOOGLE_API_KEY = sentinel;
  process.env.OPENAI_API_KEY = sentinel;
  process.env.ANTHROPIC_API_KEY = sentinel;
  process.env.OPENAI_ORG_ID = sentinel;
  process.env.OPENAI_PROJECT_ID = sentinel;
  process.env.OPENAI_LOG = 'debug';
  process.env.ANTHROPIC_LOG = 'debug';
  process.env.OPENAI_CUSTOM_HEADERS = 'X-Custom: ' + sentinel;
  process.env.ANTHROPIC_CUSTOM_HEADERS = 'X-Custom: ' + sentinel;
  process.env.GOOGLE_VERTEX_BASE_URL = 'https://' + sentinel + '.invalid';
  process.env.GOOGLE_GEMINI_BASE_URL = 'https://' + sentinel + '.invalid';
  const calls = [];
  let sockets = 0;
  let logged = false;
  for (const method of ['log', 'debug', 'warn', 'info', 'error']) {
    t.mock.method(console, method, (...args) => {
      const line = format(...args);
      if (line.includes(key) || line.includes(sentinel)) logged = true;
    });
  }
  t.mock.method(Socket.prototype, 'connect', () => { sockets++; throw new Error('no network'); });
  t.mock.method(globalThis, 'fetch', async (input, init) => {
    const request = new Request(input, { ...init, duplex: 'half' });
    const body = await request.text();
    const data = JSON.parse(body);
    const headers = JSON.stringify([...request.headers]);
    const url = new URL(request.url);
    const budget = data.thinking?.budget_tokens ?? data.generationConfig?.thinkingConfig?.thinkingBudget ?? 0;
    const limit = data.max_output_tokens ?? data.max_tokens ?? data.max_completion_tokens ??
      data.generationConfig?.maxOutputTokens ?? data.options?.maxTokens;
    calls.push({
      post: request.method === 'POST', tls: url.protocol === 'https:',
      openCodeSession: !!request.headers.get('x-opencode-session'),
      literal: [...request.headers.values()].some(value => value === key || value === 'Bearer ' + key) ||
        url.searchParams.get('key') === key,
      ambient: (headers + body + url.href).includes(sentinel),
      fixed: body.split('Reply only with OK.').length === 2 && !data.tools?.length,
      single: !data.fallbacks?.length && !data.models?.length && !data.fallback_models?.length &&
        !headers.includes('server-side-fallback'),
      bounded: Number.isSafeInteger(limit) && limit > 0 && limit <= 2176 &&
        budget <= 2048,
      limit, budget, explicitThinking: data.thinking?.type === 'enabled',
    });
    return Response.json({ error: { message: 'controlled' } }, { status: 429 });
  });
  const host = await openModels(profile);
  const providers = host.snapshot().providers.filter(p => p.methods.includes('api_key'));
  for (const { id } of providers) {
    await host.directory.login(id, 'api_key', {
      signal: new AbortController().signal, notify() {},
      prompt: async p => p.type === 'secret' ? key : 'my-account',
    });
  }
  assert.equal(calls.length, 0);
  const restored = await openModels(profile);
  let models = 0, cases = 0;
  const budgets = new Map();
  for (const { id } of providers) await t.test(id, async () => {
    await restored.directory.use(id, async runtime => {
      const list = runtime.getModels(id).filter(m => m.input.includes('image'));
      assert.ok(list.length);
      for (const model of list) {
        models++;
        for (const level of model.reasoning ? getSupportedThinkingLevels(model) : [undefined]) {
          calls.length = 0;
          cases++;
          const result = await probe(runtime, model, level, 'api_key', AbortSignal.timeout(3000))
            .catch(error => error.message === 'HTTP 429' ? 'limited' : 'other');
          assert.equal(result, 'limited', model.id);
          assert.equal(calls.length, 1, model.id);
          const { limit, budget, explicitThinking, ...sent } = calls[0];
          if (model.api === 'anthropic-messages' && explicitThinking) assert.ok(budget >= 1024, model.id);
          assert.deepEqual(sent, { post: true, tls: true, literal: true, ambient: false, fixed: true,
            single: true, bounded: true, openCodeSession: id === 'opencode' || id === 'opencode-go' }, model.id + ' ' + level);
          const expected = { minimal: 1024, low: 1280, medium: 1536, high: 2048, xhigh: 2048, max: 2048 };
          assert.equal(limit, Math.min(model.maxTokens, 128 + (expected[level] ?? 0)), model.id + ' ' + level);
          if (budget > 0) {
            assert.equal(budget, expected[level], model.id);
            budgets.set(level, budget);
          }
        }
      }
    });
  });
  t.diagnostic(JSON.stringify({ providers: providers.length, models, cases, budgets: Object.fromEntries(budgets), sockets, logged }));
  assert.equal(process.env.OPENAI_API_KEY, sentinel);
  assert.equal(logged, false);
  assert.equal(sockets, 0);
});

test('the selected Anthropic model must answer without server-side fallback', async t => {
  const profile = await mkdtemp(join(tmpdir(), 'wick-m1-fallback-'));
  t.after(() => rm(profile, { recursive: true, force: true }));
  const { directory } = await openModels(profile);
  const providerId = 'anthropic';
  await directory.login(providerId, 'api_key', {
    signal: new AbortController().signal, notify() {}, prompt: async () => 'fixture-only',
  });
  const model = directory.model({ providerId, modelId: 'claude-fable-5' });
  let fallback = false;
  t.mock.method(globalThis, 'fetch', async () => {
    const events = [
      { type: 'message_start', message: { id: 'msg', model: fallback ? 'claude-opus-5' : model.id,
        role: 'assistant', content: [], usage: { input_tokens: 2, output_tokens: 0 } } },
      ...(fallback ? [{ type: 'content_block_start', index: 0, content_block: { type: 'fallback' } }] : []),
      { type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } },
      { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: 'OK' } },
      { type: 'content_block_stop', index: 1 },
      { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 1 } },
      { type: 'message_stop' },
    ];
    const body = events.map(e => 'event: ' + e.type + '\ndata: ' + JSON.stringify(e) + '\n\n').join('');
    return new Response(body, { headers: { 'content-type': 'text/event-stream' } });
  });
  const run = () => directory.use(providerId, runtime => probe(runtime, model, 'medium', 'api_key', AbortSignal.timeout(3000)));
  await run();
  fallback = true;
  await assert.rejects(run(), /model/);
});

test('overlapping Pi operations restore vendor settings after the last operation, including failure', async t => {
  const profile = await mkdtemp(join(tmpdir(), 'wick-sdk-env-'));
  t.after(() => rm(profile, { recursive: true, force: true }));
  const before = process.env.OPENAI_PROJECT_ID;
  t.after(() => {
    if (before === undefined) delete process.env.OPENAI_PROJECT_ID;
    else process.env.OPENAI_PROJECT_ID = before;
  });
  process.env.OPENAI_PROJECT_ID = 'fixture-project';
  const { directory } = await openModels(profile);
  await directory.login('openai', 'api_key', {
    signal: new AbortController().signal, notify() {}, prompt: async () => 'fixture-only',
  });
  await directory.use('openai', async () => {
    await assert.rejects(directory.use('openai', async () => { throw new Error('controlled'); }), /controlled/);
    assert.equal(process.env.OPENAI_PROJECT_ID, undefined);
  });
  assert.equal(process.env.OPENAI_PROJECT_ID, 'fixture-project');
});
