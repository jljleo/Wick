import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { setImmediate as turn } from 'node:timers/promises';
import { createOutput } from '../main/audio.ts';
import { globalEscape } from '../main/playback-escape.ts';
import { createSpeech } from '../main/speech.ts';

function activity(playback = null, running = null, dictation = null) {
  return { speech: { playback }, running, dictation };
}

test('Escape stays local on focus, and covers all background playback phases', () => {
  const calls = [];
  let press;
  const sync = globalEscape({
    register(key, callback) { calls.push(['register', key]); press = callback; return true; },
    unregister(key) { calls.push(['unregister', key]); },
  }, target => calls.push(target), value => calls.push(value));

  for (const phase of ['waiting', 'captions', 'synthesizing', 'playing']) {
    const state = activity({ phase, id: phase });
    sync(state, true);
    assert.deepEqual(calls, []);
    sync(state, false);
    sync(state, false);
    press();
    const old = press;
    sync(state, true);
    old();
    sync(state, false);
    old();
    sync(activity(), false);
    sync(activity(), false);
    press();
    assert.deepEqual(calls.splice(0), [
      ['register', 'Escape'], { kind: 'playback', id: phase }, ['unregister', 'Escape'],
      ['register', 'Escape'], ['unregister', 'Escape'],
    ]);
  }
});

test('global Escape stays registered from synthesis through both segments and their gap', async t => {
  const sender = { mainFrame: {} };
  const audio = { rate: 44100, samples: new Float32Array([1]) };
  const second = Promise.withResolvers();
  let segment;
  const output = createOutput(sender, ({ id, answerId, part }) => { segment = { id, answerId, part }; });
  const receipt = event => output.receipt({ sender, senderFrame: sender.mainFrame }, { ...segment, event });
  const calls = [];
  const sync = globalEscape({
    register(key) { calls.push('register ' + key); return true; },
    unregister(key) { calls.push('unregister ' + key); },
  }, () => speech.stop(), assert.fail);
  const speech = createSpeech({
    allowed: () => true, preferences: () => ({ voice: true, captions: true, inputCaptions: false, voiceKey: 'left_option' }),
    synthesize: async text => text === '好。' ? audio : second.promise,
    play: output.play, changed: () => sync(activity(speech.state().playback), false),
  });
  t.after(() => speech.close());
  speech.surface('closed');
  speech.published(randomUUID(), '好。建议先看内存，再看续航。');
  await turn();
  assert.deepEqual(calls.splice(0), ['register Escape']);
  receipt('started');
  assert.deepEqual(calls, []);
  receipt('ended');
  await turn();
  assert.deepEqual(calls, []);
  assert.equal(speech.state().playback.phase, 'synthesizing');
  assert.equal(speech.state().playback.caption, '好。');
  second.resolve(audio);
  await turn();
  assert.deepEqual(calls, []);
  receipt('started');
  assert.deepEqual(calls, []);
  assert.equal(speech.state().playback.caption, '建议先看内存，再看续航。');
  receipt('ended');
  await turn();
  assert.deepEqual(calls, ['unregister Escape']);
});

test('an Escape conflict is reported once, cleared on focus or stop and never unregistered', () => {
  const calls = [];
  const sync = globalEscape({
    register() { calls.push('attempt'); return false; },
    unregister() { assert.fail('shortcut belongs to another owner'); },
  }, () => assert.fail('no shortcut installed'), value => calls.push(value));

  const playing = activity({ phase: 'playing', id: 'p' });
  sync(playing, false);
  sync(playing, false);
  sync(playing, true);
  sync(playing, false);
  sync(activity(), false);
  assert.deepEqual(calls, ['attempt', true, false, 'attempt', true, false]);
});

test('Escape recovers during the same long sentence without a playback or focus update', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const attempts = [];
  const calls = [];
  const sync = globalEscape({
    register(key, callback) {
      assert.equal(key, 'Escape');
      attempts.push(callback);
      return attempts.length > 1;
    },
    unregister(key) { calls.push('release ' + key); },
  }, target => calls.push(target), value => calls.push(value));

  sync(activity({ phase: 'playing', id: 'p' }), false);
  assert.deepEqual(calls, [true]);
  t.mock.timers.tick(250);
  assert.deepEqual(calls, [true, false]);
  t.mock.timers.tick(10_000);
  assert.equal(attempts.length, 2);
  attempts[0]();
  attempts[1]();
  sync(activity(), false);
  attempts[1]();
  assert.deepEqual(calls, [true, false, { kind: 'playback', id: 'p' }, 'release Escape']);
});

test('a lasting Escape conflict backs off, reports once and still recovers when released', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const notices = [];
  let attempts = 0;
  let busy = true;
  const sync = globalEscape({
    register() { attempts++; return !busy; },
    unregister() { assert.equal(busy, false); },
  }, assert.fail, value => notices.push(value));

  const playing = activity({ phase: 'playing', id: 'p' });
  for (let i = 0; i < 100; i++) {
    sync(playing, false);
    t.mock.timers.tick(100);
  }
  assert.deepEqual(notices, [true]);
  assert.ok(attempts <= 10, 'persistent conflict retried too frequently');
  busy = false;
  t.mock.timers.tick(2000);
  assert.deepEqual(notices, [true, false]);
  sync(activity(), false);
});

test('focus, completion, loss of access and replacement revoke pending Escape retries', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const playing = activity({ phase: 'playing', id: 'p' });
  for (const [state, focused] of [[playing, true], [activity(), false], [undefined, false], [activity(null, 'r'), false]]) {
    const calls = [];
    let press;
    const sync = globalEscape({
      register(_key, callback) { calls.push('attempt'); press = callback; return calls.length > 1; },
      unregister() { calls.push('release'); },
    }, target => calls.push(target), value => calls.push(value));
    sync(playing, false);
    const stale = press;
    sync(state, focused);
    t.mock.timers.tick(10_000);
    stale();
    if (state?.running) {
      press();
      sync(undefined, false);
      assert.deepEqual(calls, ['attempt', true, 'attempt', false, { kind: 'execution', id: 'r' }, 'release']);
    } else assert.deepEqual(calls, ['attempt', true, false]);
  }
});

test('background dictation owns Escape through recognition and releases it on cancel', () => {
  const calls = [];
  let press;
  const sync = globalEscape({
    register(key, callback) { calls.push(key); press = callback; return true; },
    unregister(key) { calls.push('release ' + key); },
  }, target => calls.push(target), assert.fail);
  sync(activity(null, null, { phase: 'listening', id: 'd1' }), true);
  assert.deepEqual(calls, []);
  for (const phase of ['starting', 'listening', 'captured', 'recognizing']) {
    sync(activity(null, null, { phase, id: 'd1' }), false);
  }
  assert.equal(typeof press, 'function');
  press();
  sync(activity(), false);
  assert.deepEqual(calls, ['Escape', { kind: 'dictation', id: 'd1' }, 'release Escape']);
});

test('dictation, playback and execution each own one press, stale registrations never target the next run', () => {
  const calls = [];
  let press;
  const sync = globalEscape({
    register(_key, callback) { press = callback; return true; },
    unregister() {},
  }, target => calls.push(target), assert.fail);
  const voice = { phase: 'synthesizing', id: 'p1' };
  sync(activity(voice, 'r1', { phase: 'recognizing', id: 'd1' }), false);
  const cancel = press;
  cancel();
  sync(activity(voice, 'r1'), false);
  cancel();
  press();
  sync(activity(null, 'r1', { phase: 'error', reason: 'empty', id: 'd1' }), false);
  const stop = press;
  stop();
  sync(activity(null, 'r2'), false);
  stop();
  press();
  sync(undefined, false);
  press();
  assert.deepEqual(calls, [
    { kind: 'dictation', id: 'd1' }, { kind: 'playback', id: 'p1' },
    { kind: 'execution', id: 'r1' }, { kind: 'execution', id: 'r2' },
  ]);
});
