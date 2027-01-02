import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setImmediate as turn } from 'node:timers/promises';
import { escapeTarget } from '../core/home.ts';
import { homeIpc } from '../main/home-ipc.ts';
import { backgroundEscape, globalEscape } from '../main/playback-escape.ts';
import { createSpeech } from '../main/speech.ts';
import { createVoiceInput } from '../main/voice-input.ts';
import { until } from './home-fixtures.mjs';
import { homeFixture } from './home-host-fixture.mjs';

function voiceInput(t, f, speech, changed) {
  const native = {};
  const input = createVoiceInput({
    onAudioLevel(fn) { native.level = fn; return () => {}; },
    onNativeSttFinal(fn) { native.final = fn; return () => {}; },
    onNativeSttError: () => () => {},
    setVoiceHotkey: async () => ({ key: 'none', tapActive: false, accessibility: 'granted' }),
    getSpeechPermissions: async () => ({ microphone: 'granted', speechRecognition: 'granted' }),
    async startAudioCapture() {}, async stopAudioCapture() {}, async cancelAudioCapture() {},
  }, {
    home: () => f.app, model: () => f.models, status: async () => 'ready',
    combo: { reset() {}, held: () => true, bind(_, send) { native.key = send; return true; } },
    held: async () => true, allowed: () => true, interrupt: speech.stop, changed,
  });
  t.after(() => input.close());
  return { input, native };
}

for (const [focus, focused] of [['岛内', true], ['其他应用', false]]) {
  test(`${focus} Esc 取消插话或停止朗读后，须再次按 Esc 才停止原任务`, async t => {
    const shots = [];
    const frame = Promise.withResolvers();
    const f = await homeFixture(t, undefined, {
      allowed: () => true, capture(valid) { shots.push(valid); return frame.promise; },
    });
    const audio = Promise.withResolvers();
    const play = t.mock.fn();
    const speech = createSpeech({
      allowed: () => true, preferences: () => f.app.state().preferences,
      synthesize: () => audio.promise, play, changed,
    });
    t.after(() => speech.close());

    const { input, native } = voiceInput(t, f, speech, changed);

    const owner = { mainFrame: {} };
    const handle = homeIpc(owner, () => f.app, () => true, assert.fail, speech, undefined, input);
    const run = command => handle({ sender: owner, senderFrame: owner.mainFrame }, command);
    let shortcut;
    const interrupt = backgroundEscape({
      input, speech, focused: () => focused, ready: () => true, stopExecution: f.app.stop,
    });
    const sync = globalEscape({
      register(_, callback) { shortcut = callback; return true; },
      unregister() { shortcut = undefined; },
    }, interrupt, assert.fail);
    function changed() {
      sync({ dictation: input.state(), speech: speech.state(), running: f.app.running }, focused);
    }
    f.onChange = changed;
    speech.surface(focused ? 'pinned' : 'closed');
    input.surface(false);

    function captureEscape() {
      if (!focused) {
        assert.equal(typeof shortcut, 'function');
        return shortcut;
      }
      assert.equal(shortcut, undefined);
      const observed = escapeTarget(run({ type: 'read' }).state) ?? null;
      return () => run({ type: 'escape', observed });
    }
    function pressEscape(expected = 'ok') {
      const press = captureEscape();
      const result = press();
      if (focused) assert.equal(result.kind, expected);
    }

    f.send('上一轮');
    await until(() => f.published.length);
    const [answer] = f.published;
    f.defer = true;
    const question = f.send('继续分析');
    await until(() => f.held?.type === 'answer');
    const runId = f.app.running;
    const previousShortcut = shortcut;

    for (const phase of ['listening', 'recognizing']) {
      native.key('ptt_prepare');
      native.key('ptt_start');
      await turn();
      native.level(0.2);
      if (phase === 'recognizing') {
        native.key('ptt_end');
        await turn();
        assert.equal(shots[0](), true);
      }
      assert.equal(input.state().phase, phase);
      pressEscape();
      assert.equal(input.state(), null);
      native.key('ptt_end');
      native.final('迟到的插话');
      await turn();
      assert.equal(shots.length, phase === 'listening' ? 0 : 1);
      assert.equal(f.app.running, runId);
      assert.equal(f.rows().at(-1).id, question);
    }
    assert.equal(shots[0](), false);
    frame.resolve('YWJj');
    if (!focused) previousShortcut();
    assert.equal(f.app.running, runId);

    const read = { type: 'read-aloud', answerId: answer.id };
    assert.equal(run(read).kind, 'ok');
    const first = speech.state().playback;
    const old = captureEscape();
    assert.equal(run(read).kind, 'ok');
    const playing = speech.state().playback;
    assert.notEqual(playing.id, first.id);
    const result = old();
    assert.deepEqual(speech.state().playback, playing);
    if (focused) assert.deepEqual(result, { kind: 'error', error: 'stale' });
    pressEscape();
    audio.resolve({ rate: 44100, samples: new Float32Array([1]) });
    await turn();
    assert.equal(play.mock.callCount(), 0);
    assert.equal(speech.state().playback, null);
    assert.equal(f.app.answer(answer.id), answer.text);
    assert.equal(f.app.running, runId);

    pressEscape();
    f.events.event(f.held);
    assert.equal(f.app.running, null);
    assert.deepEqual(f.published, [answer]);
    assert.deepEqual(f.rows().map(m => [m.text, m.status]), [
      ['上一轮', 'completed'], [answer.text, 'completed'], ['继续分析', 'stopped'],
    ]);
    assert.equal(shortcut, undefined);
    if (focused) pressEscape('idle');
  });
}
