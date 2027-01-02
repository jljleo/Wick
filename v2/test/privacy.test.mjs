import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import test from 'node:test';
import { privacyHandlers } from '../main/privacy.ts';
import { homeIpc } from '../main/home-ipc.ts';

function fixture(microphone = 'restricted') {
  const calls = [];
  const host = { mainFrame: {} };
  const event = { sender: host, senderFrame: host.mainFrame };
  const handlers = privacyHandlers(host, {
    async askForMediaAccess(source) { calls.push(['request', source]); return false; },
    isTrustedAccessibilityClient(prompt) { calls.push(prompt); return false; },
    getMediaAccessStatus(source) {
      calls.push(source);
      if (source === 'screen') throw new Error('no screen status');
      return microphone;
    },
  }, async url => { calls.push(url); });
  return { calls, event, ...handlers };
}

test('opening the checklist probes without prompting and one failure does not hide other states', () => {
  const { calls, event, list } = fixture();
  assert.deepEqual(list(event), [
    { id: 'accessibility', status: 'denied' },
    { id: 'screen', status: 'unknown' },
    { id: 'microphone', status: 'restricted' },
  ]);
  assert.deepEqual(calls, [false, 'screen', 'microphone']);
});

test('foreign senders, subframes and malformed calls have no side effects', async () => {
  const { calls, event, list, open } = fixture();
  for (const other of [{ ...event, sender: {} }, { ...event, senderFrame: {} }, { ...event, senderFrame: null }]) {
    assert.throws(() => list(other));
    await assert.rejects(open(other, 'screen'));
  }
  assert.throws(() => list(event, undefined));
  for (const args of [[], ['screen', null], [null], [['screen']], [{}], ['constructor'], ['camera'], ['file:///tmp']]) {
    await assert.rejects(open(event, ...args));
  }
  assert.deepEqual(calls, []);
});

test('only the three fixed macOS panes can be opened', async () => {
  const { calls, event, open } = fixture();
  for (const id of ['accessibility', 'screen', 'microphone']) await open(event, id);
  assert.equal(calls.splice(2, 1)[0], 'microphone');
  assert.deepEqual(calls, ['Accessibility', 'ScreenCapture', 'Microphone'].map(
    pane => `x-apple.systempreferences:com.apple.preference.security?Privacy_${pane}`,
  ));
});

test('only an explicit first microphone action asks macOS for consent', async () => {
  const { calls, event, open } = fixture('not-determined');
  assert.equal(await open(event, 'microphone'), undefined);
  assert.deepEqual(calls, ['microphone', ['request', 'microphone']]);
});

test('麦克风设置区分已拒绝与系统限制，不再次请求授权', async () => {
  for (const status of ['denied', 'restricted']) {
    const { calls, event, open } = fixture(status);
    assert.deepEqual(await open(event, 'microphone'), { id: 'microphone', restricted: status === 'restricted' });
    assert.deepEqual(calls, ['microphone', 'x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone']);
  }
});

test('coalesced permission checks reuse fresh granted probes and react immediately to list, open or invalidate', async () => {
  const host = { mainFrame: {} };
  const event = { sender: host, senderFrame: host.mainFrame };
  const calls = [];
  let clock = 1000;
  let screen = 'granted';
  let mic = 'granted';
  const handlers = privacyHandlers(host, {
    async askForMediaAccess() { return false; },
    isTrustedAccessibilityClient() { calls.push('ax'); return true; },
    getMediaAccessStatus(source) { calls.push(source); return source === 'screen' ? screen : mic; },
  }, async () => {}, { cacheMs: 1500, now: () => clock });

  assert.equal(handlers.granted('accessibility') && handlers.granted('screen') && handlers.granted('microphone'), true);
  assert.deepEqual(calls, ['ax', 'screen', 'microphone']);
  calls.length = 0;

  clock += 400;
  for (let i = 0; i < 10; i++) {
    assert.equal(handlers.granted('accessibility') && handlers.granted('screen') && handlers.granted('microphone'), true);
  }
  assert.deepEqual(calls, []);

  screen = 'denied';
  assert.equal(handlers.list(event)[1].status, 'denied');
  assert.deepEqual(calls, ['ax', 'screen', 'microphone']);
  calls.length = 0;
  assert.equal(handlers.granted('screen'), false);
  assert.deepEqual(calls, ['screen']);

  screen = 'granted';
  calls.length = 0;
  assert.equal(handlers.granted('screen'), true);
  assert.deepEqual(calls, ['screen']);

  calls.length = 0;
  clock += 1500;
  assert.equal(handlers.granted('screen'), true);
  assert.deepEqual(calls, ['screen']);

  calls.length = 0;
  handlers.invalidate();
  assert.equal(handlers.granted('microphone'), true);
  assert.deepEqual(calls, ['microphone']);

  calls.length = 0;
  assert.equal(handlers.granted('screen', { fresh: true }), true);
  assert.deepEqual(calls, ['screen']);

  calls.length = 0;
  await handlers.open(event, 'microphone');
  calls.length = 0;
  assert.equal(handlers.granted('microphone'), true);
  assert.deepEqual(calls, ['microphone']);
});

test('a failed permission probe clears previous and pending windows even without opening Home', async () => {
  const { createVoiceScenes } = await import('../main/voice-scenes.ts');
  const host = { mainFrame: {} };
  const event = { sender: host, senderFrame: host.mainFrame };
  for (const source of ['accessibility', 'screen', 'microphone']) {
    let granted = true;
    const handlers = privacyHandlers(host, {
      isTrustedAccessibilityClient() { return source !== 'accessibility' || granted; },
      getMediaAccessStatus(id) {
        if (id === 'microphone' && source === id && !granted) throw new Error('probe failed');
        return source === id && !granted ? 'denied' : 'granted';
      },
    }, async () => {}, { cacheMs: 300, onDenied: () => book.clear() });
    const pending = Promise.withResolvers();
    let current = Promise.resolve('first');
    const book = createVoiceScenes({ allowed: () => handlers.granted(source, { fresh: true }), capture: () => current });
    const request = { kind: 'answer', inputs: [{ id: 'A', entry: 'first' }], runId: 'first', messages: [{ role: 'user', entry: 'first', text: 'hi' }] };
    book.attach(book.begin(), 'A', 'first', 1);
    const view = book.open(request);
    assert.deepEqual(await view.current(), { entry: 'first', code: 'S1', data: 'first' });
    assert.equal(await view.read('S1'), 'first');
    current = pending.promise;
    book.attach(book.begin(), 'B', 'second', 2);
    granted = false;
    if (source === 'microphone') assert.equal(handlers.list(event)[2].status, 'unknown');
    else assert.equal(handlers.granted(source, { fresh: true }), false);
    granted = true;
    pending.resolve('late');
    await pending.promise;
    assert.equal(await book.open(request).current(), undefined);
    assert.equal(await book.open(request).read('S2'), undefined);
    assert.equal(await view.read('S1'), undefined);
  }
});

test('screen preflight overrides stale Electron permission on opening, revocation and recovery', () => {
  const host = { mainFrame: {} };
  const event = { sender: host, senderFrame: host.mainFrame };
  let electron = 'granted', screen = 'granted', checks = 0;
  const handlers = privacyHandlers(host, {
    isTrustedAccessibilityClient: () => true,
    getMediaAccessStatus: id => id === 'screen' ? electron : 'granted',
  }, async () => {}, {
    cacheMs: 300, now: () => 0, preflightScreen() { checks++; return screen; },
  });
  const modes = [];
  const run = homeIpc(host, () => undefined, fresh => handlers.granted('screen', { fresh }),
    () => {}, { surface: mode => modes.push(mode) });
  const surface = mode => run(event, { type: 'surface', mode });
  assert.equal(surface('hover').kind, 'ok');
  screen = 'denied';
  assert.deepEqual(surface('pinned'), { kind: 'error', error: 'permission' });
  assert.equal(handlers.list(event)[1].status, 'denied');
  assert.equal(handlers.granted('screen'), false);
  electron = 'denied';
  screen = 'granted';
  assert.equal(handlers.list(event)[1].status, 'granted');
  const before = checks;
  assert.equal(handlers.granted('screen'), true);
  assert.equal(checks, before);
  assert.equal(surface('pinned').kind, 'ok');
  assert.equal(checks, before + 1);
  assert.deepEqual(modes, ['hover', 'pinned']);
});

test('an unavailable preflight never falls back to a cached or Electron grant', () => {
  const host = { mainFrame: {} };
  const event = { sender: host, senderFrame: host.mainFrame };
  let cleared = 0;
  let result = 'granted';
  const handlers = privacyHandlers(host, {
    isTrustedAccessibilityClient: () => true,
    getMediaAccessStatus: () => 'granted',
  }, async () => {}, {
    cacheMs: 300, now: () => 0, onDenied() { cleared++; },
    preflightScreen() {
      if (!result) throw new Error('missing executable');
      return result;
    },
  });
  assert.equal(handlers.granted('screen'), true);
  result = 'unknown';
  assert.equal(handlers.list(event)[1].status, 'unknown');
  assert.equal(handlers.granted('screen'), false);
  result = undefined;
  assert.equal(handlers.list(event)[1].status, 'unknown');
  assert.equal(cleared, 3);
});

test('the native preflight is bounded and fails closed on launch errors, timeout, signals and unexpected exits', async t => {
  const { screenPreflight } = await import('../main/privacy.ts');
  const host = { mainFrame: {} };
  const event = { sender: host, senderFrame: host.mainFrame };
  const executable = '/fixture/Wick V2.app/Contents/Resources/native/wick-voice';
  let result;
  const spawn = t.mock.method(childProcess, 'spawnSync', () => {
    if (result instanceof Error) throw result;
    return result;
  });
  syncBuiltinESMExports();
  t.after(() => { spawn.mock.restore(); syncBuiltinESMExports(); });
  const handlers = privacyHandlers(host, {
    isTrustedAccessibilityClient: () => true,
    getMediaAccessStatus: () => 'granted',
  }, async () => {}, { preflightScreen: () => screenPreflight(executable) });
  for (const [response, expected] of [
    [{ status: 0 }, 'granted'], [{ status: 1 }, 'denied'], [{ status: 2 }, 'unknown'],
    [{ status: 0, error: new Error('ETIMEDOUT') }, 'unknown'],
    [{ status: null, signal: 'SIGKILL' }, 'unknown'], [new Error('ENOENT'), 'unknown'],
  ]) {
    result = response;
    assert.equal(handlers.list(event)[1].status, expected);
  }
  const [file, args, options] = spawn.mock.calls[0].arguments;
  assert.equal(file, executable);
  assert.deepEqual(args, ['--check-screen']);
  assert.equal(options.stdio, 'ignore');
  assert.ok(options.timeout > 0 && options.timeout <= 500);
  assert.equal(options.killSignal, 'SIGKILL');
});
