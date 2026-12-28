import { test } from 'node:test';
import assert from 'node:assert/strict';
import { settingsSession } from '../main/settings-ipc.ts';
import { settingsView, settingsResult, settingsRequest } from '../core/settings.ts';

const empty = { revision: 0, status: 'setup', selection: null, providers: [], refreshing: [], saving: false };
function fixture() {
  const calls = [], events = [];
  const owner = { id: 42, mainFrame: {} };
  const event = { sender: owner, senderFrame: owner.mainFrame };
  const service = {
    current: owner,
    model: empty,
    async run(id, cmd) { calls.push([id, cmd.type]); return this.model; },
    interrupt() { calls.push(['interrupt']); this.changed(this.model); },
    async shutdown() { calls.push(['shutdown']); return { storageFailure: false }; },
    snapshot() { return this.model; },
  };
  const session = settingsSession({
    owner: () => service.current,
    provide: async changed => { service.changed = changed; await service.loading; return service; },
    send: view => events.push(view),
    status: () => {},
    quit: () => calls.push(['quit']),
  });
  return { service, session, event, owner, calls, events };
}

test('settings IPC accepts only the current main frame and one strict request, including quit', async () => {
  const { event, service, session, calls } = fixture();
  for (const untrusted of [{ ...event, sender: {} }, { ...event, senderFrame: null }, { ...event, senderFrame: {} }]) {
    for (const type of ['read', 'quit']) assert.deepEqual(await session.handle(untrusted, { type }), { kind: 'error', error: 'invalid' });
  }
  for (const args of [[], ['read'], [{ type: 'read' }, 1], [{ type: 'quit', url: 'file:///tmp' }],
    [{ type: 'test', url: 'https://outside' }], [{ type: 'start', method: 'api_key', providerId: 'openai', credential: 'bad' }]]) {
    assert.equal((await session.handle(event, ...args)).error, 'invalid');
  }
  assert.deepEqual(calls, []);
  const view = await session.handle(event, { type: 'read' });
  assert.equal(view.kind, 'ready');
  assert.deepEqual(calls, [[42, 'read']]);
  service.current = undefined;
  assert.deepEqual(await session.handle(event, { type: 'quit' }), { kind: 'error', error: 'invalid' });
});

test('model status, setup and test work without a system permission probe', async () => {
  const { service, session, event, calls, events } = fixture();
  service.model = { ...empty, status: 'ready' };
  assert.equal(await session.status(), 'ready');
  for (const request of [{ type: 'read' }, { type: 'start', providerId: 'openai', method: 'api_key' }, { type: 'test' }]) {
    assert.equal((await session.handle(event, request)).kind, 'ready');
  }
  service.changed({ ...service.model, test: 'passed' });
  assert.equal(events.at(-1).model.test, 'passed');
  assert.deepEqual(calls, [[42, 'read'], [42, 'start'], [42, 'test']]);
});

test('release during initial loading prevents a stale operation and permits a fresh read', async () => {
  const { service, session, event, calls } = fixture();
  const gate = Promise.withResolvers();
  service.loading = gate.promise;
  const late = session.handle(event, { type: 'test' });
  session.release();
  gate.resolve();
  assert.deepEqual(await late, { kind: 'error', error: 'stale' });
  assert.equal((await session.handle(event, { type: 'read' })).kind, 'ready');
  assert.deepEqual(calls, [[42, 'read']]);
});

test('shutdown drains a loading host and rejects new requests and late events', async () => {
  const { service, session, event, calls, events } = fixture();
  const gate = Promise.withResolvers();
  service.loading = gate.promise;
  const late = session.handle(event, { type: 'test' });
  const shutdown = session.shutdown();
  gate.resolve();
  assert.deepEqual(await shutdown, { storageFailure: false });
  assert.deepEqual(await late, { kind: 'error', error: 'stale' });
  assert.deepEqual(await session.handle(event, { type: 'test' }), { kind: 'error', error: 'closing' });
  service.changed(empty);
  assert.deepEqual(events, []);
  assert.deepEqual(calls, [['shutdown']]);
});

test('strict events and replies cannot include nested credentials or provider errors', async () => {
  const { session, event, service, events } = fixture();
  const view = await session.handle(event, { type: 'read' });
  assert.ok(settingsResult.safeParse(view).success);
  assert.ok(settingsView.safeParse(view).success);
  assert.equal(settingsView.safeParse({ kind: 'locked', sequence: 1 }).success, false);
  assert.equal(settingsResult.safeParse({ kind: 'error', error: 'locked' }).success, false);
  assert.equal(settingsRequest.safeParse({ type: 'disconnect', providerId: 'openai', confirm: false }).success, false);
  for (const model of [{ ...empty, key: 'bad' },
    { ...empty, providers: [{ id: 'openai', name: 'OpenAI', models: [], methods: [], token: 'bad' }] }]) {
    assert.equal(settingsResult.safeParse({ ...view, model }).success, false);
    service.model = model;
    assert.equal((await session.handle(event, { type: 'read' })).kind, 'error');
    service.changed(model);
    assert.doesNotMatch(JSON.stringify(events), /bad/);
  }
});

test('closing a window interrupts a pending test, drops its result and keeps quit available on reopen', async () => {
  const { session, event, service, calls, events, owner } = fixture();
  const gate = Promise.withResolvers();
  const started = Promise.withResolvers();
  service.run = async () => { started.resolve(); await gate.promise; return empty; };
  const late = session.handle(event, { type: 'test' });
  await Promise.race([started.promise, late.then(() => assert.fail('test did not start'))]);
  service.current = undefined;
  session.release();
  assert.deepEqual(calls, [['interrupt']]);
  assert.deepEqual(events, []);
  service.current = owner;
  gate.resolve();
  assert.deepEqual(await late, { kind: 'error', error: 'stale' });
  assert.deepEqual(await session.handle(event, { type: 'quit' }), { kind: 'quitting' });
  assert.equal(calls.at(-1)[0], 'quit');
});

test('only the owner can change a single registered Home preference and model commands cannot supply settings', async () => {
  const owner = { id: 1, mainFrame: {} };
  const event = { sender: owner, senderFrame: owner.mainFrame };
  const preferences = { voice: true, captions: false };
  const session = settingsSession({
    owner: () => owner, send() {}, status() {}, quit() {},
    home: () => ({ readPreferences: () => preferences, preference(key, value) { preferences[key] = value; } }),
    provide: async () => ({ run: async () => empty, snapshot: () => empty }),
  });
  const wanted = { type: 'preference', key: 'captions', value: true };
  for (const raw of [{ ...wanted, key: 'keepWarm' }, { ...wanted, extra: 1 }, { ...wanted, key: 'modelId' }, { ...wanted, value: 'true' }]) {
    assert.equal((await session.handle(event, raw)).error, 'invalid');
  }
  assert.equal((await session.handle({ ...event, senderFrame: {} }, wanted)).error, 'invalid');
  assert.equal((await session.handle(event, { type: 'read' })).preferences.captions, false);
  assert.deepEqual((await session.handle(event, wanted)).preferences, { voice: true, captions: true });
  assert.equal(preferences.captions, true);
});

test('status uses the lightweight reader before loading the full host and falls back to the host once loaded', async () => {
  let provided = 0;
  let fastReads = 0;
  let model = { ...empty, status: 'ready' };
  const session = settingsSession({
    owner: () => undefined,
    readStatus: async () => { fastReads++; return 'ready'; },
    provide: async () => { provided++; return { run: async () => model, snapshot: () => model, interrupt() {}, shutdown: async () => ({ storageFailure: false }) }; },
    send() {}, status() {}, quit() {},
  });
  assert.equal(await session.status(), 'ready');
  assert.equal(fastReads, 1);
  assert.equal(provided, 0);
  await session.prepare();
  assert.equal(provided, 1);
  model = { ...empty, status: 'reconnect' };
  assert.equal(await session.status(), 'reconnect');
  assert.equal(fastReads, 1);
});
