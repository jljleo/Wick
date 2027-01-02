import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setImmediate as turn } from 'node:timers/promises';
import { homeIpc } from '../main/home-ipc.ts';
import { privacyHandlers } from '../main/privacy.ts';
import { until } from './home-fixtures.mjs';
import { homeFixture } from './home-host-fixture.mjs';
import { createVoiceInput } from '../main/voice-input.ts';
import { createVoiceCombo } from '../main/voice-combo.ts';
import { parseCombo, voiceBinding } from '../core/voice-shortcut.ts';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';

async function setup(t, fixture, combo, allowed = () => true, overrides = {}) {
  const shots = [];
  const f = fixture ?? await homeFixture(t, undefined, {
    allowed: () => true, capture: async () => { shots.push(f.rows().filter(m => m.role === 'user').length); return 'YWJj'; },
  });
  const calls = [], events = {};
  const helper = {
    onVoiceHotkey(fn) { events.legacy = fn; return () => { delete events.legacy; }; },
    onNativeSttFinal(fn) { events.final = fn; return () => {}; },
    onNativeSttError() { return () => {}; },
    onAudioLevel(fn) { events.level = fn; return () => {}; },
    onNativeSttPartial(fn) { events.partial = fn; return () => { delete events.partial; }; },
    async getSpeechPermissions() { return { microphone: 'granted', speechRecognition: 'granted' }; },
    async setVoiceHotkey({ key }) { calls.push(key); return { key, tapActive: key !== 'none', accessibility: 'granted' }; },
    async startAudioCapture() { calls.push('mic'); },
    async stopAudioCapture() { calls.push('stop'); },
    async cancelAudioCapture() { calls.push('cancel'); },
    ...overrides,
  };
  combo ??= {
    reset() { delete events.key; },
    held: () => !!events.key,
    bind: t.mock.fn((binding, send) => { events.key = send; return true; }),
  };
  let host;
  const input = createVoiceInput(helper, {
    model: () => host, status: async () => 'ready', prepare: async () => { calls.push('prepare'); host = f.models; }, home: () => f.app,
    combo, held: async () => true, allowed, interrupt: () => calls.push('interrupt'), changed() {},
  });
  t.after(() => input.close());
  input.surface(false);
  await turn();
  const press = async () => {
    events.key?.('ptt_prepare');
    events.key?.('ptt_start');
    await turn();
    events.level?.(0.2);
  };
  return { ...events, events, press, calls, f, input, shots, combo,
    key: value => events.key?.(value), final: text => events.final?.(text) };
}

test('native speech interrupts playback and submits only the final text to the same Home', async t => {
  const { key, final, press, calls, f } = await setup(t);
  await press();
  assert.ok(calls.indexOf('interrupt') >= 0 && calls.indexOf('interrupt') < calls.indexOf('mic'));
  assert.deepEqual(f.rows(), []);
  assert.ok(!calls.includes('prepare'), 'model waits for a final submission');
  key('ptt_end');
  await turn();
  final('我改口了，别打开。');
  await turn();
  assert.deepEqual(f.rows().filter(m => m.role === 'user').map(m => m.text), ['我改口了，别打开。']);
});

for (const captions of [false, true]) {
  test(`左 Option 按住时 Esc 即使旧助手漏报取消也不截屏或提交，下一次可正常说话（字幕${captions ? '开' : '关'}）`, async t => {
    const output = new PassThrough();
    const combo = createVoiceCombo({ register: assert.fail, unregister: assert.fail }, args => {
      assert.deepEqual(args, ['--watch-voice-modifier', '58']);
      queueMicrotask(() => output.write('ready\n'));
      return Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: output, kill() {} });
    });
    const { events, f, input, final, calls, shots } = await setup(t, undefined, combo);
    f.app.preference('inputCaptions', captions);
    const hold = async () => {
      events.legacy?.('ptt_prepare');
      events.legacy?.('ptt_start');
      output.write('prepare\nheld\n');
      await turn();
      events.level(1);
      assert.equal(input.state()?.phase, 'listening');
    };
    await hold();
    if (captions) events.partial('临时字幕');
    if (captions) final('提前返回的结果');
    output.write('cancel\n');
    events.legacy?.('ptt_end');
    final('迟到的结果');
    await turn();
    assert.deepEqual({ shots, rows: f.rows().filter(m => m.role === 'user').map(m => m.text) }, { shots: [], rows: [] });
    assert.equal(input.state(), null);
    assert.equal(events.legacy, undefined);
    assert.equal(events.partial, undefined);
    assert.equal(f.service.count('inference'), 0);
    assert.ok(!calls.includes('stop'));
    assert.equal(calls.at(-1), 'cancel');
    await hold();
    output.write('released\n');
    final('重新说话');
    await until(() => f.service.count('inference') === 1);
    assert.deepEqual(shots, [0]);
    assert.deepEqual(f.rows().filter(m => m.role === 'user').map(m => m.text), ['重新说话']);
  });
}

test('a failed capture preflight on release cancels recording and drops early and late finals even after immediate recovery', async t => {
  let screen = 'granted';
  const privacy = privacyHandlers({}, { getMediaAccessStatus: () => 'granted' }, async () => {}, {
    cacheMs: 300, now: () => 0, preflightScreen() {
      const read = screen;
      screen = 'granted';
      return read;
    }, onDenied: () => f.app.clearScenes(),
  });
  const allowed = fresh => privacy.granted('screen', { fresh });
  const capture = t.mock.fn(async () => 'YWJj');
  const f = await homeFixture(t, undefined, { allowed, capture });
  const { key, final, press, calls, input } = await setup(t, f, undefined, allowed);
  for (const status of ['denied', 'unknown']) {
    await press();
    assert.equal(input.state().phase, 'listening');
    if (status === 'denied') final('提前返回');
    screen = status;
    key('ptt_end');
    final('迟到的内容');
    await turn();
    assert.deepEqual(f.rows(), []);
    assert.equal(input.state()?.reason, 'denied');
    assert.deepEqual(calls.slice(-2), ['stop', 'cancel']);
    assert.ok(!calls.includes('prepare'));
    assert.equal(capture.mock.callCount(), 0);
    assert.equal(f.service.count('inference'), 0);
  }
  await press();
  key('ptt_end');
  final('恢复后新录音');
  await until(() => f.service.count('inference') === 1);
  assert.equal(capture.mock.callCount(), 1);
  assert.deepEqual(f.rows().filter(m => m.role === 'user').map(m => m.text), ['恢复后新录音']);
});

test('restoring screen access after a denied capture reply cannot revive an outstanding transcript', async t => {
  const frame = Promise.withResolvers();
  let screen = 'granted';
  const clear = t.mock.fn(() => f.app.clearScenes());
  const privacy = privacyHandlers({}, { getMediaAccessStatus: () => 'granted' }, async () => {}, {
    cacheMs: 300, now: () => 0, preflightScreen: () => screen, onDenied: clear,
  });
  const allowed = fresh => privacy.granted('screen', { fresh });
  const capture = t.mock.fn(() => frame.promise);
  const f = await homeFixture(t, undefined, { allowed, capture });
  const { key, final, press, input } = await setup(t, f, undefined, allowed);
  await press();
  key('ptt_end');
  await turn();
  assert.equal(capture.mock.callCount(), 1);
  assert.equal(input.state().phase, 'recognizing');
  screen = 'denied';
  frame.resolve('YWJj');
  await turn();
  assert.equal(clear.mock.callCount(), 1);
  screen = 'granted';
  final('撤权前的转写');
  await turn();
  assert.deepEqual(f.rows(), []);
  assert.equal(f.service.count('inference'), 0);
  assert.equal(input.state()?.reason, 'denied');
  await press();
  key('ptt_end');
  final('恢复后新录音');
  await until(() => f.service.count('inference') === 1);
  assert.deepEqual(f.rows().filter(m => m.role === 'user').map(m => m.text), ['恢复后新录音']);
});

test('松键或取消先写入停录命令，截图不等回执和转写，取消后不启动预检或截图', async t => {
  const log = [];
  const reply = Promise.withResolvers();
  const allowed = fresh => { log.push(fresh ? 'fresh' : 'probe'); return true; };
  const f = await homeFixture(t, undefined, {
    allowed, capture: async () => { log.push('image'); return 'YWJj'; },
  });
  const { press, key, final, input } = await setup(t, f, undefined, allowed, {
    async stopAudioCapture() {
      await Promise.resolve();
      await Promise.resolve();
      log.push('stop');
      await reply.promise;
    },
    async cancelAudioCapture() {
      await Promise.resolve();
      await Promise.resolve();
      log.push('cancel');
    },
  });
  await press();
  log.length = 0;
  key('cancel');
  await turn();
  assert.deepEqual(log, ['cancel']);
  await press();
  log.length = 0;
  key('ptt_end');
  input.cancel();
  await turn();
  assert.deepEqual(log, ['cancel']);
  await press();
  log.length = 0;
  key('ptt_end');
  final('松键后立即转写');
  await turn();
  assert.deepEqual(log.slice(0, 3), ['stop', 'fresh', 'image']);
  assert.deepEqual(f.rows(), []);
  reply.resolve();
  await until(() => f.service.count('inference') === 1);
  assert.equal(log.filter(event => event === 'image').length, 1);
});

test('locking during recognition discards the final and only a fresh press after unlock can submit', async t => {
  const { key, final, press, f, input } = await setup(t);
  await press();
  key('ptt_end');
  input.surface(true);
  final('迟到的转写');
  await turn();
  assert.equal(input.state(), null);
  assert.deepEqual(f.rows(), []);
  input.surface(false);
  await turn();
  await press();
  key('ptt_end');
  await turn();
  final('新一轮');
  await turn();
  assert.equal(f.rows()[0].text, '新一轮');
});

test('an answer that starts between key down and the hold threshold also stops before capture', async t => {
  const { key, calls, input } = await setup(t);
  key('ptt_prepare');
  calls.push('new playback');
  key('ptt_start');
  await turn();
  assert.deepEqual(calls.slice(-3), ['new playback', 'interrupt', 'mic']);
  input.cancel();
  assert.equal(input.state(), null);
});

test('losing the configured model cancels capture, and restoring it requires another press', async t => {
  const { key, final, press, f, input } = await setup(t);
  await press();
  input.modelChanged('setup');
  key('ptt_end');
  final('旧模型');
  await turn();
  assert.equal(input.state(), null);
  await press();
  assert.equal(input.state(), null);
  input.modelChanged('ready');
  await turn();
  await press();
  key('ptt_end');
  final('新模型');
  await turn();
  assert.deepEqual(f.rows().filter(m => m.role === 'user').map(m => m.text), ['新模型']);
});

test('closing settings or finishing a connection test with the same destination preserves the utterance', async t => {
  const { key, final, press, f, input } = await setup(t);
  await press();
  const before = input.state();
  input.modelChanged('ready');
  assert.deepEqual(input.state(), before);
  key('ptt_end');
  final('保留这句话');
  await turn();
  assert.equal(f.rows()[0].text, '保留这句话');
});

test('dictation and steering capture on release before storage, even with identical text', async t => {
  const { key, press, final, f, input, shots } = await setup(t);
  await press();
  input.cancel();
  key('ptt_end');
  final('不要发送');
  await turn();
  assert.deepEqual(shots, []);
  f.service.hold = 'inference';
  for (let i = 0; i < 2; i++) {
    await press();
    assert.equal(shots.length, i);
    key('ptt_end');
    assert.equal(shots.length, i);
    await turn();
    assert.equal(shots.length, i + 1);
    final('看一下这个');
    await turn();
    assert.equal(shots.length, i + 1);
  }
  assert.deepEqual(shots, [0, 1]);
  const ids = f.rows().filter(m => m.role === 'user').map(m => m.id);
  assert.equal(ids.length, 2);
  assert.notEqual(ids[0], ids[1]);
  f.app.submit({ operationId: crypto.randomUUID(), text: '语音无截图' }, 'voice');
  assert.deepEqual(shots, [0, 1]);
  const owner = { mainFrame: {} };
  const run = homeIpc(owner, () => f.app, () => true, () => {}, {});
  const saved = await run({ sender: owner, senderFrame: owner.mainFrame },
    { type: 'send', operationId: crypto.randomUUID(), text: '我打字' });
  assert.equal(saved.kind, 'saved');
  assert.deepEqual(shots, [0, 1, 3]);
  f.app.stop(f.app.state().running);
});

test('release passes the same token to Home, discards on lock, and never replaces a missing frame', async t => {
  const tokens = ['cancelled', 'accepted', undefined];
  const submitted = [], discarded = [];
  const app = {
    state: () => ({ blocked: null, preferences: { inputCaptions: false } }),
    readPreferences: () => ({ voiceKey: 'left_option' }),
    beginCapture: t.mock.fn(() => tokens.shift()),
    discardCapture: token => discarded.push(token),
    submit: ({ text }, source, token) => submitted.push({ text, source, token }),
  };
  const models = { snapshot: () => ({ status: 'ready' }), targetRevision: 0 };
  const { press, key, final, input, calls } = await setup(t, { app, models });
  await press();
  key('ptt_end');
  assert.equal(app.beginCapture.mock.callCount(), 1);
  assert.ok(!calls.includes('prepare'));
  input.surface(true);
  assert.deepEqual(discarded, ['cancelled']);
  input.surface(false);
  await turn();
  for (const text of ['有截图', '纯文字']) {
    await press();
    key('ptt_end');
    final(text);
    await turn();
  }
  assert.equal(app.beginCapture.mock.callCount(), 3);
  assert.deepEqual(submitted, [
    { text: '有截图', source: 'voice', token: 'accepted' },
    { text: '纯文字', source: 'voice', token: undefined },
  ]);
  assert.deepEqual(discarded, ['cancelled']);
});

test('输入字幕只出现在当前 Home 听写快照，Esc、锁屏或目标改变后迟到结果无效', async t => {
  const { events, press, f, input, key, final, shots } = await setup(t);
  const owner = { mainFrame: {} };
  const handle = homeIpc(owner, () => f.app, () => true, assert.fail, { state: () => ({ playback: null, unavailable: false }) }, undefined, input);
  const run = command => handle({ sender: owner, senderFrame: owner.mainFrame }, command);
  f.app.preference('inputCaptions', true);
  for (const stop of ['escape', 'lock', 'model']) {
    await press();
    const partial = events.partial;
    assert.ok(partial);
    partial('私密临时文字');
    const view = run({ type: 'read' });
    assert.equal(view.state.dictation.preview, '私密临时文字');
    assert.deepEqual(view.page.items, []);
    if (stop === 'escape') {
      const observed = { kind: 'dictation', id: view.state.dictation.id };
      assert.equal(run({ type: 'escape', observed }).kind, 'ok');
    } else if (stop === 'lock') input.surface(true);
    else input.modelChanged('setup');
    partial('迟到');
    assert.equal(events.partial, undefined);
    assert.equal(input.state(), null);
    assert.deepEqual(f.payloads, []);
    assert.deepEqual(shots, []);
    input.surface(false);
    input.modelChanged('ready');
    await turn();
  }
  await press();
  events.partial('不能进入历史');
  key('ptt_end');
  assert.ok(!('preview' in run({ type: 'read' }).state.dictation));
  final('仅正式输入');
  await until(() => f.payloads.length > 0);
  assert.match(JSON.stringify(f.payloads), /仅正式输入/);
  assert.deepEqual(f.rows().filter(m => m.role === 'user').map(m => m.text), ['仅正式输入']);
  assert.doesNotMatch(JSON.stringify(f.payloads), /不能进入历史|私密临时文字/);
});

test('保存组合键后只启用新键，切换中不能恢复旧录音，解锁后按持久化配置注册', async t => {
  const { input, f, combo, calls, press, key, final } = await setup(t);
  assert.deepEqual(combo.bind.mock.calls[0].arguments[0], { accelerator: 'left_option', codes: [58] });
  combo.bind.mock.resetCalls();
  await press();
  input.surface(true);
  f.store.setVoiceKey('Control+Shift+V');
  input.shortcutChanged();
  key('ptt_end');
  final('不该提交');
  await turn();
  assert.deepEqual(f.rows(), []);
  assert.equal(combo.bind.mock.callCount(), 0);
  input.surface(false);
  await turn();
  assert.equal(combo.bind.mock.callCount(), 1);
  assert.deepEqual(combo.bind.mock.calls[0].arguments[0], { accelerator: 'Control+Shift+V', code: 9, modifiers: 5 });
  f.store.setVoiceKey('right_option');
  input.shortcutChanged();
  await turn();
  assert.equal(calls.at(-1), 'none');
  assert.deepEqual(combo.bind.mock.calls[1].arguments[0], { accelerator: 'right_option', codes: [61] });
});

test('录入占用的键直接接管，按 Esc 后继续按住也不重启、不截屏、不提交', async t => {
  const active = new Map();
  const children = [];
  const combo = createVoiceCombo({
    register(key, handler) { active.set(key, handler); return true; },
    unregister(key) { active.delete(key); },
  }, args => {
    const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), kill: t.mock.fn() });
    if (args[0] === '--watch-voice-modifier') {
      queueMicrotask(() => child.stdout.write('ready\n'));
      return child;
    }
    children.push(child);
    return child;
  });
  const { input, f, calls, events, final, shots } = await setup(t, undefined, combo);
  const key = 'Control+Shift+V';
  input.surface(true);
  assert.ok(combo.reserve(parseCombo(key)));
  const press = active.get(key);
  press();
  assert.equal(children.length, 0);
  f.store.setVoiceKey(key);
  input.surface(false);
  await turn();
  assert.equal(active.get(key), press);
  press();
  children[0].stdout.write('held\n');
  await turn();
  events.level(1);
  assert.equal(input.state()?.phase, 'listening');
  children[0].stdout.write('cancel\n');
  press();
  final('不应提交');
  children[0].emit('close', 0);
  await turn();
  assert.equal(children.length, 1);
  assert.equal(input.state(), null);
  assert.ok(calls.includes('cancel'));
  assert.deepEqual(shots, []);
  assert.deepEqual(f.rows(), []);
  input.surface(true);
  assert.equal(active.size, 0);
  assert.ok(combo.reserve(parseCombo('Alt+Space')));
  input.surface(false);
  await turn();
  assert.deepEqual([...active.keys()], [key]);
});

test('单键监听失败后不能提交，重新录入复用已就绪的监听，旧进程不得提交新录音', async t => {
  const children = [];
  const combo = createVoiceCombo({ register: assert.fail, unregister: assert.fail }, args => {
    const child = Object.assign(new EventEmitter(), {
      args, stdin: new PassThrough(), stdout: new PassThrough(), kill: t.mock.fn(),
    });
    children.push(child);
    return child;
  });
  const { input, f, events, final, shots, calls } = await setup(t, undefined, combo);
  const [first] = children;
  first.emit('error', new Error('spawn'));
  assert.equal(input.state()?.reason, 'shortcut');
  assert.equal(first.kill.mock.callCount(), 1);
  input.surface(true);
  const ready = combo.reserve(voiceBinding('left_option'));
  const second = children[1];
  assert.deepEqual(second.args, ['--watch-voice-modifier', '58']);
  second.stdout.write('ready\n');
  assert.equal(await ready, true);
  assert.equal(second.stdin.read(), null);
  input.surface(false);
  await turn();
  assert.equal(children.length, 2);
  assert.equal(second.stdin.read().toString(), 'arm\n');
  second.stdout.write('prepare\nheld\n');
  await turn();
  events.level(1);
  assert.equal(input.state()?.phase, 'listening');
  first.stdout.write('released\n');
  first.emit('close', 0);
  assert.equal(input.state()?.phase, 'listening');
  second.emit('close', 1);
  second.stdout.write('released\n');
  final('旧进程退出');
  await turn();
  assert.equal(input.state()?.reason, 'shortcut');
  assert.equal(calls.at(-1), 'none');
  assert.ok(calls.includes('cancel'));
  assert.deepEqual(shots, []);
  assert.deepEqual(f.rows(), []);
});

test('纯修饰组合松开提交一次，Esc 和进程异常不截图，锁屏后旧事件无效', async t => {
  const children = [];
  const combo = createVoiceCombo({ register: assert.fail, unregister: assert.fail }, () => {
    const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), kill: t.mock.fn() });
    children.push(child);
    queueMicrotask(() => child.stdout.write('ready\n'));
    return child;
  });
  const { input, f, events, final, shots } = await setup(t, undefined, combo);
  const single = children.shift();
  f.store.setVoiceKey('left_control+left_option');
  input.shortcutChanged();
  await turn();
  assert.equal(single.kill.mock.callCount(), 1);
  single.stdout.write('prepare\nheld\n');
  single.emit('close', 1);
  assert.equal(input.state(), null);
  const hold = async child => {
    child.stdout.write('prepare\nheld\n');
    await turn();
    events.level(1);
    assert.equal(input.state()?.phase, 'listening');
  };
  const first = children[0];
  await hold(first);
  first.stdout.write('cancel\n');
  final('取消');
  await turn();
  assert.deepEqual(shots, []);
  await hold(first);
  first.stdout.write('released\n');
  await turn();
  final('松开');
  await until(() => f.rows().some(m => m.role === 'user'));
  await hold(first);
  first.emit('close', 1);
  await turn();
  assert.equal(input.state()?.reason, 'shortcut');
  input.surface(true);
  input.surface(false);
  await turn();
  await hold(children[1]);
  input.surface(true);
  assert.equal(children[1].kill.mock.callCount(), 1);
  children[1].stdout.write('released\n');
  final('已锁屏');
  await turn();
  assert.equal(shots.length, 1);
  assert.deepEqual(f.rows().filter(m => m.role === 'user').map(m => m.text), ['松开']);
});
