import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { setImmediate as turn } from 'node:timers/promises';
import { createOutput } from '../main/audio.ts';
import { playbackEscape } from '../main/playback-escape.ts';
import { createSpeech } from '../main/speech.ts';

test('global Escape belongs only to background audio playback', () => {
  const calls = [];
  let press;
  const sync = playbackEscape({
    register(key, callback) { calls.push(['register', key]); press = callback; return true; },
    unregister(key) { calls.push(['unregister', key]); },
  }, () => calls.push('stop'), value => calls.push(value));

  for (const phase of ['waiting', 'captions', 'synthesizing']) sync({ phase }, false);
  const playing = { phase: 'playing' };
  sync(playing, true);
  assert.deepEqual(calls, []);
  sync(playing, false);
  sync(playing, false);
  press();
  sync(playing, true);
  sync(playing, false);
  sync(null, false);
  sync(null, false);
  assert.deepEqual(calls, [
    ['register', 'Escape'], 'stop', ['unregister', 'Escape'],
    ['register', 'Escape'], ['unregister', 'Escape'],
  ]);
});

test('global Escape is released between segments until the next audio actually starts', async t => {
  const sender = { mainFrame: {} };
  const audio = { rate: 44100, samples: new Float32Array([1]) };
  const second = Promise.withResolvers();
  let segment;
  const output = createOutput(sender, ({ id, answerId, part }) => { segment = { id, answerId, part }; });
  const receipt = event => output.receipt({ sender, senderFrame: sender.mainFrame }, { ...segment, event });
  const calls = [];
  const sync = playbackEscape({
    register(key) { calls.push('register ' + key); return true; },
    unregister(key) { calls.push('unregister ' + key); },
  }, () => speech.stop(), assert.fail);
  const speech = createSpeech({
    allowed: () => true, preferences: () => ({ voice: true, captions: true }),
    synthesize: async text => text === '好。' ? audio : second.promise,
    play: output.play, changed: () => sync(speech.state().playback, false),
  });
  t.after(() => speech.close());
  speech.surface('closed');
  speech.published(randomUUID(), '好。建议先看内存，再看续航。');
  await turn();
  assert.deepEqual(calls, []);
  receipt('started');
  assert.deepEqual(calls.splice(0), ['register Escape']);
  receipt('ended');
  await turn();
  assert.deepEqual(calls.splice(0), ['unregister Escape']);
  assert.equal(speech.state().playback.phase, 'synthesizing');
  assert.equal(speech.state().playback.caption, '好。');
  second.resolve(audio);
  await turn();
  assert.deepEqual(calls, []);
  receipt('started');
  assert.deepEqual(calls.splice(0), ['register Escape']);
  assert.equal(speech.state().playback.caption, '建议先看内存，再看续航。');
  receipt('ended');
  await turn();
  assert.deepEqual(calls, ['unregister Escape']);
});

test('an Escape conflict is reported once, cleared on focus or stop and never unregistered', () => {
  const calls = [];
  const sync = playbackEscape({
    register() { calls.push('attempt'); return false; },
    unregister() { assert.fail('shortcut belongs to another owner'); },
  }, () => assert.fail('no shortcut installed'), value => calls.push(value));

  const playing = { phase: 'playing' };
  sync(playing, false);
  sync(playing, false);
  sync(playing, true);
  sync(playing, false);
  sync(null, false);
  assert.deepEqual(calls, ['attempt', true, false, 'attempt', true, false]);
});
