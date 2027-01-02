import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { controlledService } from './model-service.mjs';
import { createModelHost } from '../main/model-host.ts';
import { createRuntime } from '../pi/sdk.ts';
import { loginHosts } from '../pi/admission.ts';
import { openModels } from '../main/models.ts';
import { cacheModels } from '../pi/accounts.ts';
import { observeRenewals } from '../pi/renewal.ts';
import { modelSnapshot } from '../core/model.ts';
import { modelReply } from '../core/home-protocol.ts';

const current = { providerId: 'openai', modelId: 'gpt-5.4' };
const source = (host, id = 'openai') => host.snapshot().providers.find(p => p.id === id);
const ids = auth => ({ operationId: auth.operationId, providerId: auth.providerId });
const reply = (auth, value) => ({ type: 'answer', ...ids(auth), stepId: auth.step.id, value });
const wait = async predicate => {
  for (let attempt = 0; attempt < 500; attempt++) {
    if (predicate()) return;
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  assert.fail('missing state transition');
};

async function fixture(t, options = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'wick-m1-host-'));
  const service = controlledService();
  t.mock.method(globalThis, 'fetch', observeRenewals(service.fetch));
  const seen = [];
  const links = [];
  const open = () => createModelHost(dir, {
    openExternal: async url => { links.push(new URL(url)); },
    changed: snapshot => seen.push(snapshot), ...options,
  });
  const host = await open();
  t.after(async () => {
    service.release?.();
    await host.shutdown();
    await rm(dir, { force: true, recursive: true });
    assert.doesNotMatch(JSON.stringify(seen), /fixture-|code_challenge|client_id|state=|authorization_code|eyJ/);
  });
  const run = command => host.run(1, command);
  async function start(providerId = 'openai', method = 'api_key', step = method === 'api_key' ? 'secret' : 'manual_code') {
    await run({ type: 'start', providerId, method });
    await wait(() => host.snapshot().auth?.step.kind === step);
    return host.snapshot().auth;
  }
  async function connect(providerId = 'openai', key = service.key) {
    await run(reply(await start(providerId), key));
    await wait(() => !host.snapshot().auth && !host.snapshot().refreshing.length);
    return host.snapshot().connection;
  }
  const select = (selection = current) => run({ type: 'select', selection });
  async function oauth() {
    const auth = await start('openai', 'oauth');
    const link = links.at(-1);
    assert.equal(link.origin + link.pathname, 'https://auth.openai.com/api/accounts/authorize');
    const url = new URL(link.searchParams.get('redirect_uri'));
    url.search = new URLSearchParams({ state: link.searchParams.get('state'), code: 'fixture-code', client_id: 'fixture-client' });
    await run(reply(auth, url.href));
    await wait(() => !host.snapshot().auth && !host.snapshot().refreshing.length);
    return host.snapshot().connection;
  }
  return { host, dir, service, run, start, connect, open, oauth, links, seen, select };
}

test('host binds each answer to its window, provider, login and one step, rejects forbidden input', async t => {
  const { host, start, run, service } = await fixture(t);
  for (const providerId of ['openai-codex', 'github-copilot', 'amazon-bedrock', 'google-vertex']) {
    await assert.rejects(run({ type: 'start', providerId, method: 'oauth' }), /unsupported/);
  }
  for (const bad of [{ type: 'read', path: '/tmp' }, { type: 'test', input: 'other' },
    { type: 'start', providerId: 'openai', method: 'oauth', url: 'https://invalid' }]) {
    await assert.rejects(run(bad), /^Error: invalid$/);
  }
  const auth = await start('cloudflare-ai-gateway');
  const answer = reply(auth, service.key);
  await assert.rejects(host.run(2, answer), /stale/);
  await assert.rejects(run({ ...answer, providerId: 'openai' }), /stale/);
  await assert.rejects(run({ ...answer, operationId: crypto.randomUUID() }), /stale/);
  await assert.rejects(run({ type: 'start', method: 'api_key', providerId: 'openai' }), /busy/);
  await run(answer);
  await assert.rejects(run(answer), /stale/);
  await wait(() => host.snapshot().auth?.step.kind === 'account');
  await run(reply(host.snapshot().auth, 'my-account'));
  await wait(() => host.snapshot().auth?.step.kind === 'gateway');
  await run({ type: 'cancel', ...ids(auth) });
  await wait(() => !host.snapshot().auth);
  await assert.rejects(run(answer), /stale/);
  assert.equal(host.snapshot().connection.state, 'cancelled');
  assert.equal(service.calls.length, 0);
});

test('real SDK, literal credential and exactly one bounded request per test, with explicit supported strength', async t => {
  const { host, service, connect, select, run } = await fixture(t);
  assert.equal((await connect()).state, 'saved');
  assert.equal(service.count('catalog'), 1);
  for (const [modelId, thinkingLevel, effort] of [
    ['gpt-5.4', undefined, 'medium'], ['gpt-5.4', 'high', 'high'], ['gpt-5.4', 'off', 'none'], ['gpt-4.1', undefined, null],
  ]) {
    const count = service.count('inference');
    await select({ providerId: 'openai', modelId, thinkingLevel });
    assert.equal(host.snapshot().test, undefined);
    assert.equal(service.count('inference'), count);
    await run({ type: 'test' });
    assert.equal(host.snapshot().test, 'passed');
    assert.equal(service.count('inference'), count + 1);
    const call = service.calls.at(-1);
    assert.equal(call.model, modelId);
    assert.equal(call.effort, effort);
    assert.ok(call.authMatched && call.isolated && call.maxOutput === ({ medium: 1664, high: 2176 }[effort] ?? 128), JSON.stringify(call));
  }
});

test('OAuth state, cancellation, denial, manual callback and subscription filtering stay scoped', async t => {
  const { host, start, service, links, oauth, run, select } = await fixture(t);
  const first = await start('openai', 'oauth');
  const old = links.at(-1);
  await run({ type: 'cancel', ...ids(first) });
  await wait(() => !host.snapshot().auth);
  assert.equal(service.calls.length, 0);
  const pending = await start('openai', 'oauth');
  const wrong = new URL(old.searchParams.get('redirect_uri'));
  wrong.search = new URLSearchParams({ state: old.searchParams.get('state'), code: 'fixture-stale', client_id: 'fixture-id' });
  await run(reply(pending, wrong.href));
  await wait(() => !host.snapshot().auth);
  assert.equal(host.snapshot().connection.state, 'failed');
  assert.equal(service.calls.length, 0);
  service.fault.token = 403;
  assert.equal((await oauth()).error, 'denied');
  assert.equal(source(host).method, undefined);
  delete service.fault.token;
  assert.equal((await oauth()).state, 'saved');
  assert.equal(source(host).method, 'oauth');
  assert.deepEqual(source(host).models.map(m => m.id).sort(), ['gpt-4.1', 'gpt-5.4']);
  assert.equal(service.count('visible'), 1);
  await select();
  await run({ type: 'test' });
  assert.equal(host.snapshot().test, 'passed');
  assert.equal(service.calls.every(c => c.authMatched), true);
});

test('no successful probe for empty, unfinished, oversized, rejected, throttled or missing replies', async t => {
  const { host, run, select, service, connect } = await fixture(t, { requestMs: 350 });
  await connect();
  await select();
  const keepAlive = setInterval(() => {}, 500);
  t.after(() => clearInterval(keepAlive));
  for (const [fault, expected] of [['empty', 'model'], ['incomplete', 'model'], ['truncated', 'truncated'], ['too-long', 'model'],
    [403, 'denied'], [429, 'limited'], ['offline', 'offline'], ['hang', 'timeout'], [401, 'reconnect']]) {
    const count = service.count('inference');
    service.fault.inference = fault;
    await run({ type: 'test' });
    assert.equal(host.snapshot().test, expected, String(fault));
    assert.equal(service.count('inference'), count + 1);
  }
  assert.equal(host.snapshot().status, 'reconnect');
  assert.equal(source(host).method, 'api_key');
  await assert.rejects(run({ type: 'test' }), /unavailable/);
});

test('OpenCode sessions isolate probes, providers and Home connections across runs', async t => {
  const { host, service, connect, select, open, seen } = await fixture(t);
  const wire = [];
  service.observe = (body, headers) => {
    const session = headers.get('x-opencode-session');
    wire.push({ session, affinity: headers.get('session-id'), cache: body.prompt_cache_key });
    if (body.model === 'deepseek-v4.1-flash' && !session) service.fault.inference = 'missing-session';
  };
  async function send(kind, target = host) {
    const count = wire.length;
    if (kind === 'probe') {
      assert.equal((await target.run(1, { type: 'test' })).test, 'passed');
    } else {
      const runId = crypto.randomUUID();
      const lease = target.bind(runId, { sent() {}, usage() {} });
      const result = await lease.call({
        runId, requestId: crypto.randomUUID(), kind, messages: [{ role: 'user', text: '你好' }],
        inputs: [{ id: crypto.randomUUID(), entry: 'test' }],
      }, AbortSignal.timeout(3000));
      lease.cancel();
      assert.equal(result.ok, true, result.error);
      const { session } = wire.at(-1);
      assert.notEqual(session, runId);
      assert.notEqual(session, lease.version);
      assert.ok(!JSON.stringify(lease.spec).includes(session ?? 'x-opencode-session'));
    }
    assert.equal(wire.length, count + 1);
    return wire.at(-1).session;
  }
  const modelId = 'deepseek-v4.1-flash';
  const sessions = new Set();
  for (const providerId of ['opencode-go', 'opencode']) {
    await connect(providerId);
    await select({ providerId, modelId });
    const home = await send('handoff');
    const probes = [await send('probe'), await send('probe')];
    assert.equal(await send('answer'), home);
    for (const id of [home, ...probes]) {
      assert.match(id, /^[a-f0-9-]{36}$/);
      assert.ok(!sessions.has(id));
      sessions.add(id);
    }
  }
  await connect();
  await select();
  for (const kind of ['probe', 'answer']) {
    await send(kind);
    assert.deepEqual(wire.at(-1), { session: null, affinity: null, cache: undefined });
  }
  await select({ providerId: 'opencode-go', modelId });
  assert.equal(await send('answer'), wire[0].session);
  await connect('opencode-go');
  const reconnected = await send('answer');
  assert.ok(reconnected && !sessions.has(reconnected));
  const reopened = await open();
  t.after(() => reopened.shutdown());
  const restarted = await send('answer', reopened);
  assert.ok(restarted && restarted !== reconnected && !sessions.has(restarted));
  for (const id of [...sessions, reconnected, restarted]) assert.ok(!JSON.stringify(seen).includes(id));
});

test('probe and Home report only safe HTTP failure codes without retrying', async t => {
  const { host, run, connect, select } = await fixture(t);
  const providerId = 'opencode-go';
  await connect(providerId);
  await select({ providerId, modelId: source(host, providerId).models[0].id });
  const runId = crypto.randomUUID();
  const lease = host.bind(runId, { sent() {}, usage() {} });
  const message = 'fixture-private-response Bearer secret MissingSessionID insufficient_quota 401';
  const response = (status, fields) => () => Response.json({ type: 'error', error: { message, ...fields } }, { status });
  for (const [expected, reply] of [
    ['missing-session', response(400, { type: 'MissingSessionID' })],
    ['missing-session', response(400, { code: 'MissingSessionID' })],
    ['bad-request', response(400, { code: 'invalid_request_error' })],
    ['bad-request', () => new Response('{"error":{"type":"MissingSessionID"', { status: 400 })],
    ['bad-request', response(400, { type: 'MissingSessionID', padding: 'x'.repeat(65536) })],
    ['model-not-found', response(404, { type: 'MissingSessionID' })],
    ['quota', response(429, { code: 'insufficient_quota' })],
    ['rate-limit', response(429, { code: 'rate_limit_exceeded' })],
    ['rate-limit', response(429, { type: 'rate_limit_error' })],
    ['limited', response(429, { code: 'reconnect' })],
    ['service-error', response(503, { code: 'invalid_token' })],
    ['denied', response(403, { type: 'MissingSessionID' })],
  ]) {
    await t.test(expected, async t => {
      const fetch = t.mock.method(globalThis, 'fetch', async () => reply());
      const tested = await run({ type: 'test' });
      const result = await lease.call({
        runId, requestId: crypto.randomUUID(), kind: 'answer', messages: [{ role: 'user', text: '你好' }],
        inputs: [{ id: crypto.randomUUID(), entry: 'test' }],
      }, new AbortController().signal);
      assert.equal(fetch.mock.callCount(), 2);
      assert.deepEqual([tested.test, result], [expected, { ok: false, error: expected }]);
      assert.equal(modelSnapshot.safeParse(tested).success, true);
      assert.equal(modelReply.safeParse(result).success, true);
      assert.equal(tested.status, 'ready');
    });
  }
});

test('an unfinished or oversized HTTP error cannot block classification or expose its partial JSON', { timeout: 4000 }, async t => {
  const { host, run, connect, select } = await fixture(t);
  await connect();
  await select();
  for (const padding of ['', 'x'.repeat(65536)]) {
    let cancelled = false;
    let end;
    const body = new ReadableStream({
      start(controller) {
        controller.enqueue(Buffer.from(JSON.stringify({ error: { code: 'insufficient_quota', padding } })));
        end = setTimeout(() => controller.close(), 1500);
      },
      cancel() { clearTimeout(end); cancelled = true; return new Promise(() => {}); },
    });
    t.mock.method(globalThis, 'fetch', async () => new Response(body, { status: 429 }));
    await run({ type: 'test' });
    assert.equal(host.snapshot().test, 'limited');
    assert.equal(cancelled, true);
  }
});

test('successful auth with failed refresh keeps the new credential, old personal data cannot cross accounts', async t => {
  const { host, run, service, oauth, select, open, start } = await fixture(t);
  assert.equal((await oauth()).state, 'saved');
  await select();
  service.fault.visible = 'offline';
  await run({ type: 'refresh', providerId: 'openai' });
  assert.equal(source(host).issue, 'offline');
  assert.equal(source(host).models.length, 2);
  const active = await start('openai', 'oauth');
  await run({ type: 'cancel', ...ids(active) });
  await wait(() => !host.snapshot().auth);
  assert.equal(source(host).models.length, 2);
  const retried = await oauth();
  assert.equal(retried.state, 'saved');
  assert.equal(retried.error, 'offline');
  assert.equal(source(host).models.length, 0);
  const restored = await open();
  assert.equal(source(restored).models.length, 0);
  assert.equal(restored.snapshot().status, 'unavailable');
  assert.equal(restored.snapshot().selection.modelId, current.modelId);
  delete service.fault.visible;
  await restored.run(1, { type: 'refresh', providerId: 'openai' });
  assert.equal(restored.snapshot().status, 'ready');
  await restored.shutdown();
});

test('an expired credential stays invalid through a public catalog refresh, cancellation and restart', async t => {
  const { host, open, start, run, service, connect, select } = await fixture(t);
  await connect();
  await select();
  service.fault.inference = 401;
  await run({ type: 'test' });
  assert.equal(host.snapshot().status, 'reconnect');
  await run({ type: 'refresh', providerId: 'openai' });
  assert.equal(host.snapshot().status, 'reconnect');
  service.fault.catalog = 'offline';
  await run({ type: 'refresh', providerId: 'openai' });
  assert.equal(source(host).issue, 'reconnect');
  const attempted = await start();
  await run({ type: 'cancel', ...ids(attempted) });
  await wait(() => !host.snapshot().auth);
  const restored = await open();
  assert.equal(restored.snapshot().status, 'reconnect');
  assert.equal(restored.snapshot().selection.modelId, current.modelId);
  await assert.rejects(restored.run(1, { type: 'test' }), /unavailable/);
  await restored.shutdown();
  assert.equal(service.count('inference'), 1);
  delete service.fault.inference;
  delete service.fault.catalog;
  await connect();
  assert.equal(host.snapshot().status, 'ready');
  await run({ type: 'test' });
  assert.equal(host.snapshot().test, 'passed');
});

test('401 on an account-specific refresh survives a new runtime and does not erase the original selection', async t => {
  const { open, run, service, oauth, select } = await fixture(t);
  await oauth();
  await select();
  service.fault.visible = 401;
  await run({ type: 'refresh', providerId: 'openai' });
  const restored = await open();
  assert.equal(restored.snapshot().status, 'reconnect');
  assert.equal(restored.snapshot().selection.modelId, current.modelId);
  await restored.shutdown();
  assert.equal(service.count('inference'), 0);
});

test('a public catalog 401 cannot revoke an unrelated provider credential', async t => {
  const { host, open, run, service, connect, select } = await fixture(t);
  await connect();
  await select();
  service.fault.catalog = 401;
  await run({ type: 'refresh', providerId: 'openai' });
  assert.equal(service.calls.at(-1).kind, 'catalog');
  assert.equal(service.calls.at(-1).authMatched, true);
  assert.equal(host.snapshot().status, 'ready');
  assert.equal(source(host).issue, 'offline');
  const restored = await open();
  assert.equal(restored.snapshot().status, 'ready');
  assert.equal((await restored.run(2, { type: 'test' })).test, 'passed');
  assert.equal(service.count('inference'), 1);
  await restored.shutdown();
});

test('a Radius 401 is from the authenticated account catalog and survives restart', async t => {
  const { connect, host, open, service } = await fixture(t);
  let authenticated = 0;
  t.mock.method(globalThis, 'fetch', observeRenewals(async (input, init) => {
    if (String(input) === 'https://radius.pi.dev/v1/config' &&
        new Headers(init.headers).get('authorization') === 'Bearer ' + service.key) authenticated++;
    return Response.json({ error: 'unauthorized' }, { status: 401 });
  }));
  const connection = await connect('radius');
  assert.equal(authenticated, 1);
  assert.equal(connection.state, 'saved');
  assert.equal(source(host, 'radius').issue, 'reconnect');
  const restored = await open();
  assert.equal(source(restored, 'radius').issue, 'reconnect');
  await restored.shutdown();
});

test('only confirmed OAuth renewal failures require reconnect, durable OpenRouter tests the model directly', async t => {
  const targets = {
    'kimi-coding': 'auth.kimi.com', meta: 'api.meta.ai', radius: 'radius.pi.dev',
    openai: 'auth.openai.com', anthropic: 'platform.claude.com', xai: 'auth.x.ai',
  };
  assert.deepEqual([...loginHosts.keys()].sort(), [...Object.keys(targets), 'openrouter'].sort());
  const failures = [
    [401, null, 'reconnect'], [401, 'invalid_token', 'reconnect'],
    [400, 'invalid_grant', 'reconnect'], [400, 'invalid_request', 'denied'],
    [429, 'invalid_grant', 'limited'], [503, 'invalid_grant', 'offline'],
  ];
  const cases = Object.entries(targets).flatMap(([id, origin]) => [
    ...failures,
    [403, 'forbidden', ['kimi-coding', 'meta'].includes(id) ? 'reconnect' : 'denied'],
  ].map(row => [id, origin, ...row]));
  cases.push(
    ['meta', targets.meta, 403, 'expired', 'reconnect'],
    ['radius', targets.radius, 401, 'unauthorized', 'reconnect'],
    ['radius', targets.radius, 503, 'invalid_token', 'offline'],
    ['openai', targets.openai, 401, 'expired', 'reconnect'],
    ['openai', targets.openai, 503, 'temporary failure, reference 401', 'offline'],
    ['openai', targets.openai, 429, 'rate limit, reference 401', 'limited'],
    ['xai', targets.xai, 429, null, 'limited'], ['xai', targets.xai, 503, null, 'offline'],
    ['kimi-coding', targets['kimi-coding'], 503, null, 'offline', 4],
    ['openrouter', 'openrouter.ai', 401, null, 'reconnect'],
    ['openrouter', 'openrouter.ai', 429, 'invalid_grant', 'limited'],
    ['openrouter', 'openrouter.ai', 503, 'invalid_token', 'service-error'],
  );
  for (const [id, origin, status, error, expected, requests = 1] of cases) {
    const name = [id, id === 'openrouter' ? 'inference' : 'renewal', status, error ?? 'empty', requests + ' request(s)'];
    await t.test(name.join(' '), async t => {
      const { open, selection } = await expiredSession(t, id);
      const calls = [];
      t.mock.method(globalThis, 'fetch', observeRenewals(async input => {
        calls.push(new URL(input.url ?? input).hostname);
        return error === null ? new Response(null, { status }) :
          Response.json({ error, error_description: 'fixture-private-response invalid_grant 401' }, { status });
      }));
      const app = await open();
      await app.run(1, { type: 'select', selection });
      assert.equal(calls.length, 0);
      const tested = await app.run(1, { type: 'test' });
      await app.shutdown();
      assert.deepEqual(calls, Array(requests).fill(origin));
      assert.equal(tested.test, expected);
      assert.equal(tested.status, expected === 'reconnect' ? 'reconnect' : 'ready');
      const restored = await open();
      assert.equal(restored.snapshot().status, tested.status);
      assert.deepEqual(restored.snapshot().selection, tested.selection);
      assert.equal(calls.length, requests);
      await restored.shutdown();
    });
  }
});

async function expiredSession(t, id) {
  const { host, dir, open } = await fixture(t);
  await host.shutdown();
  const runtime = await createRuntime(dir);
  const catalog = cacheModels(runtime.getModels(id)).slice(0, 1);
  await runtime.dispose();
  const credential = { type: 'oauth', access: 'fixture-access', refresh: 'fixture-refresh', expires: 1 };
  if (id === 'radius') credential.gateway = 'https://radius.pi.dev';
  if (id === 'openai') credential.clientId = 'fixture-client';
  if (id === 'openrouter') Object.assign(credential, { refresh: '', expires: Number.MAX_SAFE_INTEGER });
  await writeFile(join(dir, 'pi/connections', id + '.json'), JSON.stringify({ version: crypto.randomUUID(), credential, catalog }));
  return { dir, open, selection: { providerId: id, modelId: catalog[0].id } };
}

test('overlapping renewals keep their own HTTP status and never consume unscoped requests', async t => {
  const first = await expiredSession(t, 'xai');
  const second = await expiredSession(t, 'radius');
  const one = await first.open();
  const two = await second.open();
  await one.run(1, { type: 'select', selection: first.selection });
  await two.run(1, { type: 'select', selection: second.selection });
  const held = Promise.withResolvers();
  let waiting = false;
  t.mock.method(globalThis, 'fetch', observeRenewals(async input => {
    const host = new URL(input.url ?? input).hostname;
    if (host === 'auth.x.ai') {
      waiting = true;
      await held.promise;
      return new Response(null, { status: 401 });
    }
    return new Response(null, { status: host === 'radius.pi.dev' ? 429 : 503 });
  }));
  const pending = one.run(1, { type: 'test' });
  try {
    await wait(() => waiting);
    assert.equal((await two.run(1, { type: 'test' })).test, 'limited');
    assert.equal((await fetch('https://unrelated.invalid')).status, 503);
  } finally { held.resolve(); }
  assert.equal((await pending).test, 'reconnect');
  assert.equal(two.snapshot().status, 'ready');
  await Promise.all([one.shutdown(), two.shutdown()]);
});

test('OAuth renewal success persists across reopen, OpenRouter uses its durable key without renewal', async t => {
  for (const id of loginHosts.keys()) await t.test(id, async t => {
    const { dir } = await expiredSession(t, id);
    let requests = 0;
    t.mock.method(globalThis, 'fetch', observeRenewals(async () => {
      requests++;
      return Response.json({ api_key: 'fixture-new', access_token: 'fixture-new', refresh_token: 'fixture-rotated',
        expires_in: 3600, scope: 'chatgpt.tokens.use.direct' });
    }));
    for (let i = 0; i < 2; i++) {
      const { directory } = await openModels(dir);
      const { auth } = await directory.resolve(id);
      const key = id === 'openrouter' ? 'fixture-access' : 'fixture-new';
      assert.ok(auth.apiKey === key || auth.headers?.Authorization === 'Bearer ' + key);
    }
    assert.equal(requests, id === 'openrouter' ? 0 : 1);
  });
});

test('refresh coalesces, repeated tests and late results cannot overwrite a changed selection', async t => {
  const { host, run, service, select, connect } = await fixture(t);
  await connect();
  await select();
  service.hold = 'inference';
  const a = run({ type: 'test' });
  await wait(() => service.release);
  await assert.rejects(run({ type: 'test' }), /busy/);
  await Promise.all([run({ type: 'refresh', providerId: 'openai' }), run({ type: 'refresh', providerId: 'openai' })]);
  assert.equal(service.count('catalog'), 2);
  await select({ ...current, thinkingLevel: 'off' });
  service.release();
  await a;
  assert.equal(host.snapshot().test, undefined);
  assert.equal(service.count('inference'), 1);
  service.hold = undefined;
  await run({ type: 'test' });
  assert.equal(host.snapshot().test, 'passed');
  await connect('deepseek');
  assert.equal(host.snapshot().selection.thinkingLevel, 'off');
  assert.equal(host.snapshot().test, 'passed');
  await assert.rejects(run({ type: 'disconnect', providerId: 'openai', confirm: false }), /invalid/);
  assert.equal(host.snapshot().test, 'passed');
  await run({ type: 'disconnect', providerId: 'openai', confirm: true });
  assert.equal(source(host, 'deepseek').method, 'api_key');
  assert.equal(source(host).method, undefined);
  assert.equal(host.snapshot().selection, null);
  assert.equal(host.snapshot().test, undefined);
  await select({ providerId: 'deepseek', modelId: 'deepseek-flash' });
  await run({ type: 'test' });
  assert.equal(host.snapshot().test, 'passed');
  assert.equal(service.calls.at(-1).effort, 'high');
});

test('failing credential, selection and disconnect writes report the actual durable state', async t => {
  const { host, dir, connect, select, run, open } = await fixture(t);
  const file = join(dir, 'pi/connections/openai.json');
  await mkdir(file);
  assert.equal((await connect()).error, 'storage');
  assert.equal(source(host).method, undefined);
  await rm(file, { recursive: true });
  assert.equal((await connect()).state, 'saved');
  await select();
  const path = join(dir, 'pi/selection.json');
  const raw = await readFile(path, 'utf8');
  await writeFile(path, 'unreadable');
  await assert.rejects(select({ ...current, thinkingLevel: 'high' }), /storage/);
  assert.equal(host.snapshot().selection.thinkingLevel, 'medium');
  await assert.rejects(run({ type: 'disconnect', providerId: 'openai', confirm: true }), /storage/);
  assert.equal(source(host).method, undefined);
  assert.equal(host.snapshot().status, 'reconnect');
  await writeFile(path, raw);
  const restored = await open();
  assert.equal(restored.snapshot().status, 'reconnect');
  await assert.rejects(restored.run(1, { type: 'test' }), /unavailable/);
  assert.equal((await host.shutdown()).storageFailure, true);
});

test('device flow cancels cleanly and unanswered challenges expire, even after the window goes away', async t => {
  const { host, run, service, links, start } = await fixture(t, { authMs: 300 });
  const device = await start('xai', 'oauth', 'device');
  assert.equal(links[0].origin, 'https://auth.x.ai');
  host.interrupt();
  await wait(() => !host.snapshot().auth);
  assert.equal(host.snapshot().connection.state, 'cancelled');
  assert.equal(service.count('poll'), 0);
  await assert.rejects(run({ type: 'cancel', ...ids(device) }), /stale/);
  const prompt = await start();
  await wait(() => !host.snapshot().auth);
  assert.equal(host.snapshot().connection.error, 'timeout');
  await assert.rejects(run(reply(prompt, service.key)), /stale/);
  await host.shutdown();
  await assert.rejects(run({ type: 'read' }), /closing/);
});

test('an in-flight catalog from account A never repopulates B, including after a disconnected restart', async t => {
  const { host, run, service, oauth, open } = await fixture(t);
  await oauth();
  service.hold = 'visible';
  const old = run({ type: 'refresh', providerId: 'openai' });
  await wait(() => service.release);
  service.hold = undefined;
  service.fault.visible = 'offline';
  assert.equal((await oauth()).error, 'offline');
  service.release();
  await old;
  assert.equal(source(host).models.length, 0);
  const b = await open();
  assert.equal(source(b).models.length, 0);
  delete service.fault.visible;
  await b.run(1, { type: 'refresh', providerId: 'openai' });
  assert.equal(source(b).models.length, 2);
  await b.run(1, { type: 'disconnect', providerId: 'openai', confirm: true });
  assert.equal(source(await open()).method, undefined);
});

async function rotation(t) {
  const { host, dir, service, select, oauth, open } = await fixture(t);
  await oauth();
  await select();
  await host.shutdown();
  const file = join(dir, 'pi/connections/openai.json');
  const entry = JSON.parse(await readFile(file, 'utf8'));
  entry.credential.expires = 1;
  await writeFile(file, JSON.stringify(entry));
  const restored = await open();
  assert.equal(service.count('token'), 1);
  service.hold = 'token';
  const run = cmd => restored.run(2, cmd);
  const checking = run({ type: 'test' });
  await wait(() => service.release);
  assert.equal(service.calls.at(-1).rotation, true);
  return { host: restored, dir, service, run, checking, file, open };
}

test('cancelled rotation writes its replacement token before shutdown, with no inference after cancel', async t => {
  const { host, service, run, checking, file, open } = await rotation(t);
  await run({ type: 'stop-test' });
  let closed = false;
  const closing = host.shutdown().then(() => { closed = true; });
  await new Promise(resolve => setTimeout(resolve, 35));
  assert.equal(closed, false);
  service.release();
  await Promise.all([checking, closing]);
  assert.equal(service.count('inference'), 0);
  assert.ok(JSON.parse(await readFile(file, 'utf8')).credential.access === service.expected);
  const after = await open();
  assert.equal(after.snapshot().test, undefined);
  assert.equal((await after.run(3, { type: 'test' })).test, 'passed');
  assert.equal(service.count('token'), 2);
  assert.equal(service.calls.at(-1).authMatched, true);
});

test('disconnect and reauthentication both win over a cancelled rotation', async t => {
  for (const action of ['disconnect', 'replace']) await t.test(action, async t => {
    const { host, service, run, checking, file, open } = await rotation(t);
    service.hold = undefined;
    let finish;
    if (action === 'disconnect') finish = run({ type: 'disconnect', providerId: 'openai', confirm: true });
    else {
      await run({ type: 'start', providerId: 'openai', method: 'api_key' });
      await wait(() => host.snapshot().auth?.step.kind === 'secret');
      await run(reply(host.snapshot().auth, service.key));
      finish = wait(() => !host.snapshot().auth);
    }
    service.release();
    await Promise.all([checking, finish]);
    await host.shutdown();
    const saved = JSON.parse(await readFile(file, 'utf8'));
    assert.equal(saved?.credential.type, action === 'replace' ? 'api_key' : undefined);
    assert.equal(source(await open()).method, saved?.credential.type);
    assert.equal(service.count('inference'), 0);
  });
});

test('credential and selection revalidation fail closed before a probe can leave the device', async t => {
  const { dir, service, run, connect, select, host } = await fixture(t);
  await connect();
  await select();
  for (const path of ['pi/connections/openai.json', 'pi/selection.json']) {
    const saved = await readFile(join(dir, path), 'utf8');
    await writeFile(join(dir, path), 'fixture-private-response');
    await run({ type: 'test' });
    assert.equal(host.snapshot().test, 'storage');
    assert.equal(service.count('inference'), 0);
    await writeFile(join(dir, path), saved);
  }
});

test('rotation write failure during cancellation survives SDK settlement and is reported on quit', async t => {
  const { host, service, run, checking, file } = await rotation(t);
  await writeFile(file, 'fixture-private-response');
  await run({ type: 'stop-test' });
  const closing = host.shutdown();
  service.release();
  await checking;
  assert.equal((await closing).storageFailure, true);
  assert.equal(service.count('inference'), 0);
  assert.ok((await readFile(file, 'utf8')) === 'fixture-private-response');
});

test('authorization links are checked for issuer, HTTPS and route before browser delegation', async () => {
  const { trustedLogin } = await import('../pi/interaction.ts');
  for (const url of ['http://auth.openai.com/api/accounts/authorize', 'https://auth.openai.com:444/api/accounts/authorize',
    'https://auth.openai.com/settings', 'https://auth.openai.com.bad/path', 'https://user@auth.openai.com/api/accounts/authorize',
    'file:///tmp/test']) assert.throws(() => trustedLogin('openai', url), /unsafe/);
});

test('saved login releases UI before directory returns and survives closing settings', async t => {
  const { host, run, service, start, select } = await fixture(t);
  service.hold = 'catalog';
  await run(reply(await start(), service.key));
  await wait(() => !!service.release);
  assert.equal(host.snapshot().connection?.state, 'saved');
  assert.equal(host.snapshot().auth, undefined);
  assert.deepEqual(host.snapshot().refreshing, ['openai']);
  await select();
  host.interrupt();
  service.hold = undefined;
  service.release();
  await wait(() => !host.snapshot().refreshing.length);
  assert.equal(source(host).issue, undefined);
  assert.equal(host.snapshot().status, 'ready');
  assert.equal(service.count('inference'), 0);
});

const off = { modelId: 'gpt-4.1', enabled: false };
const batch = (...changes) => ({ type: 'save-models', providerId: 'openai', changes });
const disable = batch(off);

test('model enablement survives refresh and restart and protects the default', async t => {
  const { host, oauth, run, select, service, open } = await fixture(t);
  await oauth();
  await select();
  await run(disable);
  assert.deepEqual(source(host).models.map(m => m.id), [current.modelId]);
  assert.deepEqual(source(host).disabledModels.map(m => m.id), [off.modelId]);
  await assert.rejects(select({ ...current, modelId: off.modelId }), /unavailable/);
  await assert.rejects(run(batch({ ...off, modelId: current.modelId })), /invalid/);
  await assert.rejects(run(batch({ ...off, modelId: 'invented' })), /unavailable/);
  await assert.rejects(run(batch({ ...off, enabled: 'true' })), /invalid/);
  await run({ type: 'refresh', providerId: 'openai' });
  const restored = await open();
  try {
    assert.deepEqual(source(restored).models.map(m => m.id), [current.modelId]);
    await restored.run(1, batch({ ...off, enabled: true }));
    assert.equal(source(restored).models.length, 2);
  } finally { await restored.shutdown(); }
  assert.equal(service.count('inference'), 0);
});

test('model enablement belongs to one connection and never changes the catalog issue', async t => {
  const { host, oauth, run } = await fixture(t);
  await oauth();
  await assert.rejects(run(batch(off, { ...off, modelId: 'unknown' })), /unavailable/);
  await assert.rejects(run(batch(off, off)), /invalid/);
  assert.equal(source(host).models.length, 2);
  await run(batch(off, { ...off, modelId: current.modelId }));
  assert.equal(source(host).models.length, 0);
  assert.equal(source(host).issue, undefined);
  await oauth();
  assert.equal(source(host).models.length, 2);
});

test('model enablement during a refresh survives a late catalog response', async t => {
  const { host, oauth, run, service } = await fixture(t);
  await oauth();
  service.hold = 'visible';
  const refresh = run({ type: 'refresh', providerId: 'openai' });
  await wait(() => service.release);
  await run(disable);
  await run(disable);
  service.release();
  await refresh;
  assert.deepEqual(source(host).models.map(m => m.id), [current.modelId]);
  assert.deepEqual(source(host).disabledModels.map(m => m.id), [off.modelId]);
});

test('switching immediately after cancel drains the old login before admitting another', async t => {
  const { run, start, host } = await fixture(t);
  const first = await start();
  const cancelled = run({ type: 'cancel', ...ids(first) });
  const second = await start('anthropic', 'api_key');
  await cancelled;
  assert.equal(second.providerId, 'anthropic');
  await assert.rejects(run(reply(first, 'fixture-stale')), /stale/);
  assert.equal(host.snapshot().auth.operationId, second.operationId);
});

test('a provider renewal deadline is a timeout without losing the connection', async t => {
  const { open, selection } = await expiredSession(t, 'openai');
  t.mock.method(globalThis, 'fetch', observeRenewals(async () => {
    throw new DOMException('deadline', 'TimeoutError');
  }));
  const host = await open();
  t.after(() => host.shutdown());
  await host.run(1, { type: 'select', selection });
  const result = await host.run(1, { type: 'test' });
  assert.equal(result.status, 'ready');
  assert.equal(result.test, 'timeout');
});

test('a pending renewal loses write permission as soon as a disconnect or replacement is requested', async t => {
  const { Accounts } = await import('../pi/accounts.ts');
  for (const operation of ['disconnect', 'replace']) {
    const path = await mkdtemp(join(tmpdir(), 'wick-m2-rotate-'));
    t.after(() => rm(path, { recursive: true, force: true }));
    await mkdir(join(path, 'connections'));
    const accounts = new Accounts(path);
    const credential = { type: 'oauth', access: 'first', refresh: 'fixture', expires: 1 };
    await accounts.store('openai', true).modify('openai', async () => credential);
    const paused = Promise.withResolvers();
    const release = Promise.withResolvers();
    const rotating = accounts.store('openai').modify('openai', async () => {
      paused.resolve();
      await release.promise;
      return { ...credential, access: 'rotated-too-late' };
    });
    await paused.promise;
    const change = operation === 'disconnect' ? accounts.store('openai').delete('openai') :
      accounts.store('openai', true).modify('openai', async () => ({ ...credential, access: 'replacement' }));
    const rejected = assert.rejects(rotating, /cancelled/);
    release.resolve();
    await change;
    await rejected;
    const reopened = new Accounts(path);
    await reopened.load('openai', ['oauth']);
    assert.equal(reopened.get('openai')?.credential.access, operation === 'disconnect' ? undefined : 'replacement');
    assert.equal(accounts.writeFailed, false);
  }
});

test('dictation destination only changes when its provider, model or account changes', async t => {
  const { host, connect, select } = await fixture(t);
  const original = host.targetRevision;
  await connect();
  assert.equal(host.targetRevision, original);
  await select();
  const selected = host.targetRevision;
  assert.ok(selected > original);
  host.interrupt();
  await select();
  assert.equal(host.targetRevision, selected);
  await connect('openai', 'replacement-credential');
  assert.ok(host.targetRevision > selected);
});
