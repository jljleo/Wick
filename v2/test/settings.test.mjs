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
  const preferences = { voice: true, captions: false, inputCaptions: false, voiceKey: 'left_option' };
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
  assert.deepEqual((await session.handle(event, wanted)).preferences, { voice: true, captions: true, inputCaptions: false, voiceKey: 'left_option' });
  assert.equal(preferences.captions, true);
  const input = { ...wanted, key: 'inputCaptions' };
  for (const command of [{ ...input, value: 1 }, { ...input, preview: '伪造' }]) {
    assert.equal((await session.handle(event, command)).error, 'invalid');
  }
  assert.equal(preferences.inputCaptions, false);
  assert.deepEqual((await session.handle(event, input)).preferences, { voice: true, captions: true, inputCaptions: true, voiceKey: 'left_option' });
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

function shortcutSession() {
  const { event, owner, service } = fixture();
  const effects = [];
  const prefs = { voice: true, captions: false, inputCaptions: false, voiceKey: 'left_option' };
  const hooks = {
    recording(active) { effects.push(active); },
    available(value) { effects.push('check ' + value); return value !== 'Alt+Space'; },
    changed() { effects.push('registered ' + prefs.voiceKey); },
  };
  const home = {
    readPreferences: () => ({ ...prefs }),
    setVoiceKey(value) { effects.push('write ' + value); prefs.voiceKey = value; },
  };
  const session = settingsSession({
    owner: () => owner, hooks, home: () => home,
    provide: async changed => { service.changed = changed; await service.loading; return service; },
    send() {}, status() {}, quit() {},
  });
  const id = crypto.randomUUID();
  const begin = { type: 'voice-key-recording', active: true, id };
  const end = { ...begin, active: false };
  const save = { type: 'voice-key', value: 'Control+Shift+V', id };
  const run = command => session.handle(event, command);
  return { run, event, service, session, home, hooks, prefs, effects, begin, end, save };
}

test('shortcut IPC pauses synchronously only for a trusted strict request, checks before write and registers after', async () => {
  const { event, run, session, begin, end, save, effects } = shortcutSession();
  for (const command of [begin, end, save]) {
    assert.equal((await session.handle({ ...event, senderFrame: {} }, command)).error, 'invalid');
    assert.equal((await session.handle({ ...event, sender: {} }, command)).error, 'invalid');
    assert.equal((await run({ ...command, code: 9 })).error, 'invalid');
  }
  for (const command of [{ type: 'voice-key', value: 'Control+Shift+V' }, { ...save, value: 'Command+Q' }, { ...save, accelerator: 'Control+Shift+V' },
    { ...save, label: '合法' }, { ...save, value: 9 }, { type: 'preference', key: 'voiceKey', value: true }]) {
    assert.equal((await run(command)).error, 'invalid');
  }
  assert.deepEqual(effects, []);
  const started = run(begin);
  assert.deepEqual(effects, [true]);
  assert.equal((await started).kind, 'recording');
  assert.equal((await run(save)).preferences.voiceKey, save.value);
  await run(end);
  assert.deepEqual(effects, [true, 'check Control+Shift+V', 'write Control+Shift+V', 'registered Control+Shift+V', false]);
  assert.equal((await run({ type: 'voice-key', value: 'left_option' })).preferences.voiceKey, 'left_option');
});

test('conflicting shortcuts, unavailable storage and failed pause leave the saved key intact and resume listening', async () => {
  const { run, prefs, hooks, home, effects, begin, save, end } = shortcutSession();
  await run(begin);
  assert.equal((await run({ ...save, value: 'Alt+Space' })).error, 'busy');
  await run(end);
  assert.deepEqual(effects, [true, 'check Alt+Space', false]);
  home.setVoiceKey = () => { throw new Error('locked'); };
  await run(begin);
  assert.equal((await run(save)).error, 'storage');
  await run(end);
  assert.deepEqual(effects.slice(3), [true, 'check Control+Shift+V', false]);
  hooks.recording = active => { effects.push(active); if (active) throw new Error('failed'); };
  assert.equal((await run(begin)).kind, 'error');
  assert.deepEqual(effects.slice(6), [true, false]);
  assert.equal(prefs.voiceKey, 'left_option');
});

test('lost focus invalidates pending shortcut writes, late ends cannot resume a new recording', async () => {
  const { run, service, session, prefs, begin, end, save, effects } = shortcutSession();
  const gate = Promise.withResolvers();
  service.loading = gate.promise;
  await run(begin);
  const late = run(save);
  session.stopRecording();
  await run({ ...begin, id: crypto.randomUUID() });
  await run(end);
  gate.resolve();
  assert.equal((await late).error, 'stale');
  assert.deepEqual(effects, [true, false, true]);
  assert.equal(prefs.voiceKey, 'left_option');
  session.release();
  assert.deepEqual(effects, [true, false, true, false]);
  await run(begin);
  await session.shutdown();
  assert.deepEqual(effects.slice(4), [true, false]);
  assert.equal((await run(begin)).error, 'closing');
});

test('纯修饰键等原生检测就绪再保存，启动失败和失焦保留原偏好', async () => {
  for (const blur of [false, true]) {
    const { run, session, hooks, prefs, begin, save } = shortcutSession();
    const started = Promise.withResolvers();
    const ready = Promise.withResolvers();
    hooks.available = () => { started.resolve(); return ready.promise; };
    await run(begin);
    const result = run({ ...save, value: 'left_control+left_option' });
    await started.promise;
    assert.equal(prefs.voiceKey, 'left_option');
    if (blur) session.stopRecording();
    ready.resolve(blur);
    assert.equal((await result).error, blur ? 'stale' : 'unavailable');
    assert.equal(prefs.voiceKey, 'left_option');
  }
});
