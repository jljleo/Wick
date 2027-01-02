import assert from 'node:assert/strict';
import { control, isolated } from './controlled-electron.mjs';

const packaged = process.argv.includes('--packaged');
const owned = await isolated();
let app;
async function start() {
  app = await owned.launch(packaged);
  await app.firstWindow();
  assert.equal(await app.evaluate(({ app }) => app.getPath('userData')), owned.userData);
  return control(app, true);
}
try {
  const version = await start();
  const evidence = await app.evaluate(async ({ app, shell }) => {
    const fake = globalThis.fixture;
    const { createModelHost } = await fake.load('model-host');
    const { versions } = await fake.load('sdk');
    let leaks = 0;
    const host = await createModelHost(app.getPath('userData'), {
      openExternal: url => shell.openExternal(url),
      changed: state => { if (/fixture-|code_challenge|state=|client_id/.test(JSON.stringify(state))) leaks++; },
    });
    const providerId = 'openai';
    const run = command => host.run(7, command);
    const wait = async predicate => {
      for (let attempt = 0; attempt < 400; attempt++) {
        if (predicate()) return;
        await new Promise(resolve => setTimeout(resolve, 10));
      }
      throw new Error('missing login transition');
    };
    const steps = [];
    async function login(method, action) {
      fake.browser = action;
      const { auth } = await run({ type: 'start', providerId, method });
      const { operationId } = auth;
      if (method === 'api_key' || action === 'hold') {
        await wait(() => host.snapshot().auth?.step.kind === (method === 'api_key' ? 'secret' : 'manual_code'));
        const stepId = host.snapshot().auth.step.id;
        if (action === 'hold') await run({ type: 'cancel', providerId, operationId });
        else await run({ type: 'answer', providerId, operationId, stepId, value: fake.key });
      }
      await wait(() => !host.snapshot().auth && !host.snapshot().refreshing.length);
      const { state, error } = host.snapshot().connection;
      const provider = host.snapshot().providers.find(p => p.id === providerId);
      steps.push({ method, action, state, error, models: provider.models.length });
    }
    async function check(modelId, thinkingLevel) {
      const selection = { providerId, modelId, thinkingLevel };
      await run({ type: 'select', selection });
      const count = fake.count('inference');
      const state = await run({ type: 'test' });
      steps.push({ selection: state.selection, test: state.test, requests: fake.count('inference') - count });
    }
    async function disconnect() {
      const state = await run({ type: 'disconnect', providerId, confirm: true });
      steps.push({ disconnected: !state.providers.find(p => p.id === providerId).method, status: state.status });
    }
    await login('api_key', 'hold');
    await login('api_key', 'accept');
    await check('gpt-5.4');
    await check('gpt-5.4', 'high');
    await check('gpt-5.4', 'off');
    await check('gpt-4.1');
    await disconnect();
    await login('oauth', 'hold');
    await login('oauth', 'deny');
    await login('oauth', 'accept');
    await check('gpt-5.4');
    const toggle = enabled => ({ type: 'save-models', providerId, changes: [{ modelId: 'gpt-4.1', enabled }] });
    const filtered = (await run(toggle(false))).providers.find(p => p.id === providerId);
    if (filtered.models.some(m => m.id === 'gpt-4.1') ||
        !filtered.disabledModels?.some(m => m.id === 'gpt-4.1')) throw new Error('model filter');
    await run(toggle(true));
    fake.fault.visible = 'offline';
    await run({ type: 'refresh', providerId });
    const cached = host.snapshot().providers.find(p => p.id === providerId);
    delete fake.fault.visible;
    await run({ type: 'refresh', providerId });
    const recovered = host.snapshot().providers.find(p => p.id === providerId);
    fake.fault.visible = 'offline';
    await login('oauth', 'accept');
    const changedAccount = host.snapshot().providers.find(p => p.id === providerId);
    const cachedAfterSwitch = [changedAccount.models.length];
    const { storageFailure } = await host.shutdown();
    return { steps, pi: versions.ai, leaks, storageFailure, offline: cached.issue, cached: cached.models.length,
      recovered: !recovered.issue && recovered.models.length === 2, pages: fake.pages, callbacks: fake.callbacks,
      cachedAfterSwitch, pid: process.pid, calls: fake.calls, wire: fake.wire };
  });
  await app.close();
  app = undefined;
  assert.deepEqual(await start(), version);
  const reopened = await app.evaluate(async ({ app }) => {
    const fake = globalThis.fixture;
    const { createModelHost } = await fake.load('model-host');
    const host = await createModelHost(app.getPath('userData'), {
      openExternal: async () => { throw new Error('no browser'); }, changed() {},
    });
    const { providers, status } = host.snapshot();
    const account = providers.find(p => p.id === 'openai');
    const cleared = await host.run(7, { type: 'disconnect', providerId: 'openai', confirm: true });
    const { storageFailure } = await host.shutdown();
    return { pid: process.pid, type: account.method, models: account.models.length, status, requests: fake.calls.length,
      storageFailure, disconnected: !cleared.providers.find(p => p.id === 'openai').method, after: cleared.status };
  });
  assert.notEqual(reopened.pid, evidence.pid);
  assert.equal(reopened.type, 'oauth');
  assert.equal(reopened.status, 'unavailable');
  assert.equal(reopened.requests, 0);
  assert.equal(reopened.storageFailure, false);
  evidence.cachedAfterSwitch.push(reopened.models);
  evidence.steps.push({ disconnected: reopened.disconnected, status: reopened.after });
  await owned.verify();
  assert.equal(evidence.leaks, 0);
  assert.equal(evidence.storageFailure, false);
  assert.equal(evidence.pi, '1.12.0');
  assert.ok(evidence.wire?.length > 0, 'expected real loopback requests');
  assert.ok(evidence.wire.every(c => c.loopback));
  assert.equal(evidence.wire.filter(c => c.method === 'POST' && c.sse && c.authMatched && c.isolated).length, 5);
  assert.deepEqual(evidence.cachedAfterSwitch, [0, 0], 'account B must not receive cacheable responses from account A');
  assert.deepEqual(evidence.steps.filter(s => s.method).map(s => s.state), ['cancelled', 'saved', 'cancelled', 'failed', 'saved', 'saved']);
  assert.deepEqual(evidence.callbacks, [400, 200, 200]);
  assert.equal(evidence.pages.length, 4);
  assert.equal(evidence.steps.filter(s => s.test === 'passed' && s.requests === 1).length, 5);
  assert.equal(evidence.steps.filter(s => s.disconnected && s.status === 'setup').length, 2);
  assert.ok(evidence.calls.every(c => c.authMatched));
  const tests = evidence.calls.filter(c => c.kind === 'inference');
  assert.deepEqual(tests.map(c => c.effort), ['medium', 'high', 'none', null, 'medium']);
  assert.ok(tests.every(c => c.isolated));
  assert.deepEqual(tests.slice(0, 4).map(c => c.maxOutput), [1664, 2176, 128, 128]);
  assert.equal(tests[4].maxOutput, undefined, 'ChatGPT subscription omits the output cap');
  assert.equal(evidence.offline, 'offline');
  assert.equal(evidence.cached, 2);
  assert.equal(evidence.recovered, true);
  console.log(JSON.stringify({ ok: true, controlledTransport: true, ...version, ...evidence, reopened,
    outputLimits: { openaiKey: tests[0].maxOutput, chatgpt: tests[4].maxOutput ?? 'omitted' },
    sameProfile: true, outbound: owned.escaped() }, null, 2));
} finally {
  await app?.close().catch(() => {});
  await owned.cleanup();
}
