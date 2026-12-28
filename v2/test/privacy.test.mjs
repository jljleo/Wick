import assert from 'node:assert/strict';
import test from 'node:test';
import { privacyHandlers } from '../main/privacy.ts';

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
