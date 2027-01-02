import assert from 'node:assert/strict';
import { test } from 'node:test';
import { voiceKey, voiceKeys } from '../core/dictation.ts';
import { voiceBinding } from '../core/voice-shortcut.ts';
import { createDictation } from '../main/dictation.ts';

const drain = () => new Promise(resolve => setImmediate(resolve));
const granted = { microphone: 'granted', speechRecognition: 'granted' };
const disabled = { key: 'none', holdMs: 300, tapActive: false, accessibility: 'granted' };

async function fixture(t, overrides = {}) {
  const events = new Map();
  const listen = name => fn => {
    events.set(name, fn);
    return () => events.delete(name);
  };
  const calls = [], sent = [], states = [], keys = [], bindings = [];
  let permitted = true;
  const helper = {
    onVoiceHotkey: assert.fail, onNativeSttFinal: listen('final'), onNativeSttError: listen('error'),
    onAudioLevel: listen('level'), onNativeSttPartial: listen('partial'),
    async setVoiceHotkey(input) {
      keys.push(input);
      return { ...disabled, ...input };
    },
    async getSpeechPermissions() { return granted; },
    async startAudioCapture(input) { calls.push(input); },
    async stopAudioCapture() { calls.push('stop'); },
    async cancelAudioCapture() { calls.push('cancel'); },
    ...overrides,
  };
  const begun = [], discarded = [], submitted = [];
  const ports = {
    combo: {
      reset() { events.delete('key'); },
      held: () => events.has('key'),
      bind(binding, send) { bindings.push(binding); events.set('key', send); return true; },
    },
    inputCaptions: () => false,
    beginCapture() {
      const token = 'screen-' + begun.length;
      begun.push(token);
      return token;
    },
    discardCapture: token => discarded.push(token),
    held: async () => true, allowed: () => permitted, interrupt: () => calls.push('interrupt'),
    submit(text, token) { sent.push(text); submitted.push(token); }, changed: () => states.push(controller.state()),
  };
  const controller = createDictation(helper, ports);
  t.after(() => controller.close());
  const key = action => events.get('key')?.(action);
  const hold = async (audio = true) => {
    key('ptt_prepare');
    key('ptt_start');
    await drain();
    if (audio) events.get('level')?.(0.1);
  };
  controller.enable(voiceBinding('left_option'));
  controller.enable(voiceBinding('left_option'));
  await drain();
  return {
    controller, helper, ports, begun, discarded, submitted, key, hold, events, calls, keys, bindings, sent, states,
    revoke() { permitted = false; },
    final: text => events.get('final')?.(text),
    error: (code, message = 'private') => events.get('error')?.({ code, message }),
  };
}

const capture = { mode: 'native_stt', locale: 'zh' };

test('录音前和提交前均须重新预检录屏，连续字幕不逐条强制探测', async t => {
  const f = await fixture(t);
  f.ports.inputCaptions = () => true;
  let screen = false;
  let checks = 0;
  f.ports.allowed = fresh => {
    if (!fresh) return true;
    checks++;
    return screen;
  };
  await f.hold();
  assert.equal(f.calls.some(event => event.mode === capture.mode), false);
  assert.equal(f.controller.state()?.reason, 'denied');
  screen = true;
  await f.hold();
  assert.equal(f.controller.state()?.phase, 'listening');
  const before = checks;
  for (const text of ['开', '开始', '开始录音']) f.events.get('partial')(text);
  assert.equal(checks, before);
  assert.equal(f.controller.state().preview, '开始录音');
  f.key('ptt_end');
  await drain();
  screen = false;
  f.final('不提交');
  await drain();
  assert.deepEqual(f.sent, []);
  assert.equal(f.controller.state()?.reason, 'denied');
  assert.deepEqual(f.discarded, ['screen-0']);
});

const bindings = [
  ['left_option', '左 Option', 58], ['right_option', '右 Option', 61], ['fn', 'Fn', 63],
  ['left_control', '左 Control', 59], ['right_control', '右 Control', 62],
  ['left_shift', '左 Shift', 56], ['right_shift', '右 Shift', 60],
  ['left_command', '左 Command', 55], ['right_command', '右 Command', 54],
];

test('语音键枚举与物理键码一一对应，不能直接指定原生 custom 或任意键码', () => {
  assert.deepEqual(new Set(voiceKey.options), new Set(bindings.map(([key]) => key)));
  for (const [key, label, code] of bindings) {
    assert.equal(voiceKey.parse(key), key);
    assert.equal(voiceKeys[key].label, label);
    assert.equal(voiceKeys[key].code, code);
  }
  for (const value of ['none', 'custom', 'option', 58, '58', '__proto__']) {
    assert.equal(voiceKey.safeParse(value).success, false);
  }
});

test('逐键注册 300ms 长按并按同一物理键复核，同键重复启用不打断聆听', async t => {
  const f = await fixture(t);
  const checked = [];
  f.ports.held = async key => { checked.push(key); return true; };
  for (const [key, , code] of bindings) {
    f.controller.enable(voiceBinding(key));
    f.controller.enable(voiceBinding(key));
    await drain();
    assert.deepEqual(f.keys.at(-1), { key: 'none', holdMs: 300 });
    assert.deepEqual(f.bindings.at(-1), { accelerator: key, codes: [code] });
    await f.hold();
    assert.equal(checked.at(-1), code);
    const listening = f.controller.state();
    assert.equal(listening.phase, 'listening');
    f.controller.enable(voiceBinding(key));
    await drain();
    assert.deepEqual(f.controller.state(), listening);
    f.controller.cancel(listening.id);
    f.key('ptt_end');
    await drain();
    assert.equal(f.calls.at(-1), 'cancel');
  }
  assert.equal(f.keys.length, bindings.length);
  assert.equal(f.bindings.length, bindings.length);
  assert.deepEqual(f.begun, []);
});

test('改键同步清理预览，旧按键、音量、转写和错误回调不能影响新一轮', async t => {
  const f = await fixture(t);
  f.ports.inputCaptions = () => true;
  await f.hold();
  const old = new Map(f.events);
  old.get('partial')('旧字幕');
  f.controller.enable(voiceBinding('fn'));
  assert.equal(f.controller.state(), null);
  assert.equal(f.events.has('partial'), false);
  await drain();
  assert.equal(f.calls.at(-1), 'cancel');
  old.get('key')('ptt_prepare');
  old.get('key')('ptt_start');
  await drain();
  assert.equal(f.controller.state(), null);
  await f.hold(false);
  old.get('level')(1);
  assert.equal(f.controller.state().phase, 'starting');
  f.events.get('level')(1);
  old.get('partial')('迟到');
  old.get('final')('旧句');
  old.get('error')({ code: 'capture_failed' });
  old.get('key')('ptt_end');
  assert.equal(f.controller.state().phase, 'listening');
  assert.ok(!('preview' in f.controller.state()));
  f.key('ptt_end');
  f.final('新句');
  await drain();
  assert.deepEqual(f.sent, ['新句']);
});

test('松键等待 stop 时改键同步丢弃截图，取消回执前不注册新键', async t => {
  const stop = Promise.withResolvers(), cancel = Promise.withResolvers();
  const f = await fixture(t, {
    stopAudioCapture: () => stop.promise, cancelAudioCapture: () => cancel.promise,
  });
  await f.hold();
  f.key('ptt_end');
  await drain();
  f.final('不要发送');
  f.controller.enable(voiceBinding('right_option'));
  assert.deepEqual(f.discarded, ['screen-0']);
  await f.hold();
  stop.resolve();
  await drain();
  assert.equal(f.keys.length, 1);
  assert.equal(f.bindings.length, 1);
  cancel.resolve();
  await drain();
  assert.deepEqual(f.keys.map(k => k.key), ['none', 'none']);
  assert.deepEqual(f.bindings.map(k => k.accelerator), ['left_option', 'right_option']);
  assert.deepEqual(f.sent, []);
  assert.equal(f.controller.state(), null);
});

test('连续改键又改回原键，跳过排队的中间键，旧回执和回调均失效', async t => {
  const f = await fixture(t);
  const old = f.events.get('key');
  const pending = Promise.withResolvers(), last = Promise.withResolvers();
  const log = [];
  f.helper.setVoiceHotkey = async ({ key }) => {
    log.push(key);
    return log.length === 1 ? pending.promise : last.promise;
  };
  f.controller.enable(voiceBinding('left_control'));
  await drain();
  f.controller.enable(voiceBinding('right_control'));
  f.controller.enable(voiceBinding('left_option'));
  await drain();
  assert.deepEqual(log, ['none']);
  pending.resolve(disabled);
  await f.hold();
  assert.deepEqual(log, ['none', 'none']);
  assert.deepEqual(f.bindings.map(k => k.accelerator), ['left_option']);
  assert.deepEqual(f.calls, []);
  last.resolve(disabled);
  await drain();
  assert.deepEqual(f.bindings.map(k => k.accelerator), ['left_option', 'left_option']);
  old('ptt_prepare');
  old('ptt_start');
  await drain();
  assert.deepEqual(f.calls, []);
  await f.hold();
  assert.equal(f.controller.state().phase, 'listening');
});

test('改键注册失败后保留 shortcut，旧键和新键都不能触发，重新启用可恢复', async t => {
  const f = await fixture(t);
  const old = f.events.get('key');
  const register = f.ports.combo.bind;
  f.ports.combo.bind = () => false;
  f.controller.enable(voiceBinding('fn'));
  await drain();
  assert.equal(f.keys.at(-1).key, 'none');
  old('ptt_prepare');
  old('ptt_start');
  await f.hold();
  assert.deepEqual(f.calls, []);
  assert.equal(f.controller.state().reason, 'shortcut');
  f.ports.combo.bind = register;
  f.controller.enable(voiceBinding('fn'));
  await drain();
  await f.hold();
  assert.equal(f.controller.state().phase, 'listening');
});

test('改键时已失去授权仍立即作废旧会话，恢复后旧键也不能启动', async t => {
  const f = await fixture(t);
  await f.hold();
  f.key('ptt_end');
  f.revoke();
  f.controller.enable(voiceBinding('fn'));
  assert.equal(f.controller.state(), null);
  assert.deepEqual(f.discarded, ['screen-0']);
  await drain();
  assert.deepEqual(f.keys.map(k => k.key), ['none', 'none']);
  assert.deepEqual(f.bindings.map(k => k.accelerator), ['left_option']);
  f.ports.allowed = () => true;
  await f.hold();
  assert.equal(f.controller.state(), null);
});

test('左 Option 按下即停播，短按、组合键、孤立 start 都不开麦', async t => {
  const f = await fixture(t);
  assert.deepEqual(f.keys, [{ key: 'none', holdMs: 300 }]);
  assert.deepEqual(f.bindings, [{ accelerator: 'left_option', codes: [58] }]);
  f.key('ptt_prepare');
  assert.deepEqual(f.calls, ['interrupt']);
  f.key('cancel');
  f.key('ptt_start');
  f.key('hands_free_toggle');
  await drain();
  assert.deepEqual(f.calls, ['interrupt']);
  assert.equal(f.controller.state(), null);
});

test('只用中文端侧采集，松开等待 final，一轮只投递一次，状态不含原文', async t => {
  const f = await fixture(t);
  await f.hold();
  const { id } = f.controller.state();
  assert.ok(id);
  assert.deepEqual(f.controller.state(), { id, phase: 'listening' });
  assert.deepEqual(f.calls, ['interrupt', 'interrupt', capture]);
  f.key('ptt_end');
  await drain();
  assert.deepEqual(f.controller.state(), { id, phase: 'recognizing' });
  assert.deepEqual(f.sent, []);
  f.final('  不要改  ');
  f.final('重放');
  await drain();
  assert.deepEqual(f.sent, ['不要改']);
  assert.equal(f.controller.state(), null);
  assert.ok(f.calls.includes('stop'));
  assert.equal(JSON.stringify(f.states).includes('不要改'), false);
});

test('提前到达的 final 也要等松开和 stop 回执，期间取消则丢弃', async t => {
  const stop = Promise.withResolvers();
  const f = await fixture(t, { stopAudioCapture: () => stop.promise });
  await f.hold();
  f.final('第一句');
  assert.deepEqual(f.begun, []);
  await drain();
  assert.equal(f.controller.state().phase, 'captured');
  assert.equal(f.states.at(-1).phase, 'captured');
  assert.deepEqual(f.sent, []);
  f.key('ptt_end');
  await drain();
  assert.deepEqual(f.sent, []);
  f.controller.cancel(f.controller.state().id);
  assert.deepEqual(f.discarded, ['screen-0']);
  stop.resolve();
  await drain();
  assert.deepEqual(f.sent, []);
  await f.hold();
  f.final('第二句');
  f.key('ptt_end');
  await drain();
  assert.deepEqual(f.sent, ['第二句']);
  assert.deepEqual(f.submitted, ['screen-1']);
  assert.deepEqual(f.discarded, ['screen-0']);
});

test('查询权限时松键或锁定，不得在返回后开始采集', async t => {
  const probe = Promise.withResolvers();
  const f = await fixture(t, { getSpeechPermissions: () => probe.promise });
  await f.hold(false);
  assert.equal(f.controller.state().phase, 'starting');
  f.key('ptt_end');
  probe.resolve(granted);
  await drain();
  assert.deepEqual(f.calls, ['interrupt']);
  assert.equal(f.controller.state(), null);
  await f.hold();
  f.revoke();
  f.final('撤权');
  f.key('ptt_end');
  await drain();
  assert.deepEqual(f.sent, []);
  assert.equal(f.calls.at(-1), 'cancel');
});

test('首次语音授权只由长按触发，未获授权时松开中止原生请求', async t => {
  const f = await fixture(t, {
    async getSpeechPermissions() { return { ...granted, speechRecognition: 'not-determined' }; },
  });
  await f.hold(false);
  assert.equal(f.controller.state().phase, 'starting');
  assert.deepEqual(f.calls, ['interrupt', 'interrupt', capture]);
  f.key('ptt_end');
  await drain();
  assert.equal(f.calls.at(-1), 'cancel');
  f.events.get('level')(0.2);
  f.final('迟到');
  assert.equal(f.controller.state(), null);
  assert.deepEqual(f.sent, []);
});

test('原生 start 和取消均需回执，快速重按不接收旧结果，旧 id 无法取消新会话', async t => {
  const start = Promise.withResolvers(), cancel = Promise.withResolvers();
  const log = [];
  const f = await fixture(t, {
    async startAudioCapture() { log.push('start'); await start.promise; },
    async cancelAudioCapture() { log.push('cancel'); await cancel.promise; },
  });
  await f.hold();
  const old = f.controller.state().id;
  f.key('cancel');
  await f.hold();
  assert.deepEqual(log, ['start']);
  start.resolve();
  await drain();
  f.final('旧结果');
  f.error('capture_failed');
  assert.deepEqual(log, ['start', 'cancel']);
  cancel.resolve();
  await drain();
  assert.deepEqual(log, ['start', 'cancel', 'start']);
  f.events.get('level')(0.1);
  f.controller.cancel(old);
  assert.notEqual(f.controller.state().id, old);
  f.key('ptt_end');
  f.final('新结果');
  await drain();
  assert.deepEqual(f.sent, ['新结果']);
});

test('上一轮取消未确认时禁止继续采集，恢复后可重试', async t => {
  const f = await fixture(t, { async cancelAudioCapture() { throw new Error(); } });
  await f.hold();
  f.controller.cancel();
  await f.hold();
  assert.equal(f.controller.state().reason, 'unavailable');
  assert.deepEqual(f.calls, ['interrupt', 'interrupt', capture, 'interrupt']);
  f.key('ptt_end');
  f.helper.cancelAudioCapture = async () => {};
  await f.hold();
  assert.equal(f.controller.state().phase, 'listening');
});

test('reset 后仅重新 enable 有效，close 永久撤销监听和快捷键', async t => {
  const f = await fixture(t);
  await f.hold();
  f.controller.reset();
  await f.hold();
  assert.equal(f.controller.state(), null);
  assert.equal(f.calls.at(-1), 'cancel');
  f.controller.enable(voiceBinding('left_option'));
  await drain();
  await f.hold();
  assert.equal(f.controller.state().phase, 'listening');
  f.controller.close();
  f.controller.enable(voiceBinding('left_option'));
  await drain();
  assert.equal(f.events.size, 0);
  assert.equal(f.controller.state(), null);
  assert.deepEqual(f.keys.map(k => k.key), ['none', 'none', 'none', 'none']);
  assert.deepEqual(f.bindings.map(k => k.accelerator), ['left_option', 'left_option']);
});

test('reset 前的注册回执不授权后一轮，注册失败须解除原生监听', async t => {
  const first = Promise.withResolvers(), next = Promise.withResolvers();
  const log = [];
  const f = await fixture(t, {
    async setVoiceHotkey(input) {
      log.push(input.key);
      if (log.length === 1) return first.promise;
      return log.length === 3 ? next.promise : disabled;
    },
  });
  f.controller.reset();
  f.controller.enable(voiceBinding('left_option'));
  first.resolve(disabled);
  await drain();
  await f.hold();
  assert.deepEqual(f.calls, []);
  next.resolve({ ...disabled, tapActive: true });
  await drain();
  assert.equal(f.controller.state().reason, 'shortcut');
  assert.deepEqual(log, ['none', 'none', 'none', 'none']);
  assert.deepEqual(f.bindings, []);
});

test('旧助手停用失败或辅助功能不可用时不能启动新的物理按键监听', async t => {
  for (const result of [null, { ...disabled, key: 'left_option' }, { ...disabled, accessibility: 'denied' }]) {
    const f = await fixture(t, {
      async setVoiceHotkey() {
        if (result === null) throw new Error('offline');
        return result;
      },
    });
    await f.hold();
    assert.equal(f.controller.state()?.reason, 'shortcut');
    assert.deepEqual(f.bindings, []);
    assert.deepEqual(f.calls, []);
  }
});

test('权限拒绝不启动，录音中丢失系统语音权限也会主动取消', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let speechRecognition = 'restricted';
  const f = await fixture(t, {
    async getSpeechPermissions() { return { ...granted, speechRecognition }; },
  });
  await f.hold();
  assert.equal(f.controller.state().reason, 'denied');
  assert.deepEqual(f.calls, ['interrupt']);
  f.key('ptt_end');
  speechRecognition = 'granted';
  await f.hold();
  speechRecognition = 'denied';
  t.mock.timers.tick(1500);
  await drain();
  assert.equal(f.controller.state().reason, 'denied');
  assert.equal(f.calls.at(-1), 'cancel');
});

test('未松键最多 60 秒，松键后最多等 10 秒，超时清理并自动恢复', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = await fixture(t);
  await f.hold();
  t.mock.timers.tick(60_000);
  await drain();
  assert.equal(f.controller.state().reason, 'timeout');
  assert.equal(f.calls.at(-1), 'cancel');
  f.key('ptt_end');
  await f.hold();
  f.key('ptt_end');
  await drain();
  t.mock.timers.tick(10_000);
  await drain();
  assert.equal(f.controller.state().reason, 'timeout');
  assert.deepEqual(f.discarded, ['screen-0']);
  f.final('超时');
  t.mock.timers.tick(5000);
  assert.equal(f.controller.state(), null);
  assert.deepEqual(f.sent, []);
});

for (const timing of ['前', '后']) {
  test(`松键后在 stop 回执${timing}收到未检测到语音，静默结束且可立即重试`, async t => {
    const stop = Promise.withResolvers();
    const f = await fixture(t, { stopAudioCapture: () => stop.promise });
    await f.hold();
    f.key('ptt_end');
    if (timing === '后') stop.resolve();
    await drain();
    f.error('capture_failed', 'No speech detected');
    assert.deepEqual(f.discarded, ['screen-0']);
    assert.equal(f.controller.state(), null);
    if (timing === '前') stop.resolve();
    f.final('迟到');
    await drain();
    assert.equal(f.calls.at(-1), 'cancel');
    assert.equal(f.states.some(state => state?.phase === 'error'), false);
    assert.deepEqual(f.sent, []);

    await f.hold();
    f.key('ptt_end');
    f.final('再试一次');
    await drain();
    assert.deepEqual(f.sent, ['再试一次']);
  });
}

test('松键后相似的采集错误和同文案的权限错误仍须报告', async t => {
  const f = await fixture(t);
  for (const [code, message, reason] of [
    ['capture_failed', 'No speech detected.', 'unavailable'],
    ['speech_recognition_denied', 'No speech detected', 'denied'],
  ]) {
    await f.hold();
    f.key('ptt_end');
    await drain();
    f.error(code, message);
    assert.equal(f.controller.state().reason, reason);
  }
  assert.deepEqual(f.sent, []);
});

test('原生错误、空结果、发送失败只返回有限原因，稍后清除', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = await fixture(t);
  for (const [code, reason] of [
    ['native_offline_unavailable', 'offline'], ['microphone_denied', 'denied'],
    ['speech_recognition_denied', 'denied'], ['capture_failed', 'unavailable'],
  ]) {
    await f.hold();
    f.error(code);
    assert.equal(f.controller.state().reason, reason);
    f.key('ptt_end');
  }
  f.ports.submit = () => { throw new Error('private'); };
  for (const [text, reason] of [['   ', 'empty'], ['private', 'send']]) {
    await f.hold();
    f.key('ptt_end');
    f.final(text);
    await drain();
    assert.equal(f.controller.state().reason, reason);
  }
  assert.deepEqual(f.discarded, ['screen-0', 'screen-1']);
  assert.equal(JSON.stringify(f.states).includes('private'), false);
  t.mock.timers.tick(5000);
  assert.equal(f.controller.state(), null);
});

test('首次授权的 final 先于音量事件到达，仍需松键与权限复核才能投递', async t => {
  let speechRecognition = 'not-determined';
  const f = await fixture(t, {
    async getSpeechPermissions() { return { ...granted, speechRecognition }; },
  });
  await f.hold(false);
  speechRecognition = 'granted';
  f.final('同意后才说');
  assert.deepEqual(f.sent, []);
  f.key('ptt_end');
  await drain();
  assert.deepEqual(f.sent, ['同意后才说']);
  await f.hold();
  f.final('撤销');
  speechRecognition = 'denied';
  f.key('ptt_end');
  await drain();
  assert.equal(f.controller.state().reason, 'denied');
  assert.deepEqual(f.sent, ['同意后才说']);
  assert.deepEqual(f.discarded, ['screen-1']);
});

test('start 未确认前的旧音量和 final 都不能为新会话提交', async t => {
  const pending = Promise.withResolvers();
  const f = await fixture(t, { startAudioCapture: () => pending.promise });
  await f.hold();
  f.events.get('level')(0.1);
  f.final('旧句');
  pending.resolve();
  await drain();
  assert.equal(f.controller.state().phase, 'starting');
  f.events.get('level')(0.1);
  f.key('ptt_end');
  f.final('新句');
  await drain();
  assert.deepEqual(f.sent, ['新句']);
});

test('start 或 stop 命令失败也要取消，未确认的转写不投递', async t => {
  for (const command of ['startAudioCapture', 'stopAudioCapture']) {
    const f = await fixture(t, { async [command]() { throw new Error('private'); } });
    await f.hold();
    f.final('private');
    f.key('ptt_end');
    await drain();
    assert.equal(f.controller.state().reason, 'unavailable');
    assert.deepEqual(f.discarded, command === 'stopAudioCapture' ? ['screen-0'] : []);
    assert.equal(f.calls.at(-1), 'cancel');
    assert.deepEqual(f.sent, []);
  }
});

test('松开后正在加载对话模型时取消，不发送先前的转写', async t => {
  const f = await fixture(t);
  const loading = Promise.withResolvers();
  let requested = 0;
  f.ports.prepare = () => { requested++; return loading.promise; };
  await f.hold();
  f.key('ptt_end');
  f.final('不应该发送');
  await drain();
  assert.equal(requested, 1);
  f.controller.cancel();
  assert.deepEqual(f.discarded, ['screen-0']);
  loading.resolve();
  await drain();
  assert.equal(f.controller.state(), null);
  assert.deepEqual(f.sent, []);
});

test('已授权也必须等到首个音频缓冲区再显示录音中', async t => {
  const f = await fixture(t);
  f.key('ptt_prepare');
  f.key('ptt_start');
  await drain();
  assert.equal(f.controller.state().phase, 'starting');
  f.events.get('level')(0);
  assert.equal(f.controller.state().phase, 'listening');
});

test('左右 Option 的聚合按下事件不能在物理左键已松开时开麦', async t => {
  const f = await fixture(t);
  f.ports.held = async () => false;
  await f.hold();
  assert.deepEqual(f.calls, ['interrupt']);
  assert.equal(f.controller.state(), null);
  f.key('ptt_end');
  f.final('误触');
  await drain();
  assert.deepEqual(f.sent, []);
});

test('单键物理复核中取消或松手，成功回执和迟到结果不能复活本轮', async t => {
  const f = await fixture(t);
  for (const action of ['cancel', 'ptt_end']) {
    const reply = Promise.withResolvers();
    f.ports.held = () => reply.promise;
    await f.hold(false);
    assert.equal(f.controller.state()?.phase, 'starting');
    f.key(action);
    reply.resolve(true);
    await drain();
    f.final('旧结果');
    f.key('ptt_end');
    await drain();
    assert.equal(f.controller.state(), null);
    assert.deepEqual(f.sent, []);
    assert.deepEqual(f.begun, []);
    assert.ok(!f.calls.some(event => event.mode === capture.mode));
  }
  f.ports.held = async () => true;
  await f.hold();
  f.key('ptt_end');
  f.final('新结果');
  await drain();
  assert.deepEqual(f.sent, ['新结果']);
});

test('松键同步开始一次截图，stop 和 final 均不重截，成功转交令牌后不丢弃', async t => {
  const stop = Promise.withResolvers();
  const f = await fixture(t, { stopAudioCapture: () => stop.promise });
  await f.hold();
  assert.deepEqual(f.begun, []);
  f.key('ptt_end');
  assert.deepEqual(f.begun, ['screen-0']);
  f.key('ptt_end');
  f.final('回答');
  await drain();
  assert.deepEqual(f.submitted, []);
  stop.resolve();
  await drain();
  assert.deepEqual(f.submitted, ['screen-0']);
  assert.deepEqual(f.begun, ['screen-0']);
  assert.deepEqual(f.discarded, []);
  assert.ok(!JSON.stringify(f.states).includes('screen-0'));
});

test('松键截图失败仍投递纯文字，不补截', async t => {
  for (const unavailable of [() => undefined, () => { throw new Error(); }]) {
    const f = await fixture(t);
    const begin = t.mock.fn(unavailable);
    f.ports.beginCapture = begin;
    await f.hold();
    f.key('ptt_end');
    f.final('只发文字');
    await drain();
    assert.equal(begin.mock.callCount(), 1);
    assert.deepEqual(f.sent, ['只发文字']);
    assert.deepEqual(f.submitted, [undefined]);
    assert.deepEqual(f.discarded, []);
  }
});

test('快速重按、过期取消、关闭都只释放各自未提交的截图', async t => {
  const f = await fixture(t);
  await f.hold();
  const first = f.controller.state().id;
  f.key('ptt_end');
  await f.hold();
  assert.deepEqual(f.discarded, ['screen-0']);
  f.key('ptt_end');
  f.controller.cancel(first);
  assert.deepEqual(f.discarded, ['screen-0']);
  f.controller.close();
  f.controller.close();
  assert.deepEqual(f.discarded, ['screen-0', 'screen-1']);
});

test('输入字幕只在聆听时整段替换、去重、限制尾部，松键后只提交 final', async t => {
  const f = await fixture(t);
  f.ports.inputCaptions = () => true;
  await f.hold(false);
  assert.equal(f.events.has('partial'), false);
  f.events.get('level')(0);
  const partial = f.events.get('partial');
  assert.ok(partial);
  partial(' 临时一句 ');
  assert.equal(f.controller.state().preview, '临时一句');
  const count = f.states.length;
  partial('临时一句');
  assert.equal(f.states.length, count);
  partial('改口');
  assert.equal(f.controller.state().preview, '改口');
  partial('  ');
  assert.ok(!('preview' in f.controller.state()));
  partial('🙂'.repeat(200) + '尾');
  const { preview } = f.controller.state();
  assert.ok(preview.length <= 128 && preview.endsWith('🙂尾') && preview.isWellFormed());
  f.key('ptt_end');
  assert.equal(f.events.has('partial'), false);
  partial('迟到');
  assert.ok(!('preview' in f.controller.state()));
  await drain();
  assert.deepEqual(f.sent, []);
  f.final('最终一句');
  await drain();
  assert.deepEqual(f.sent, ['最终一句']);
});

test('输入字幕关闭不订阅，重开不恢复旧文字，提前 final 只在松键后完整提交', async t => {
  const f = await fixture(t);
  await f.hold();
  assert.equal(f.events.has('partial'), false);
  f.ports.inputCaptions = () => true;
  f.controller.captionsChanged(true);
  const old = f.events.get('partial');
  old('旧字幕');
  f.ports.inputCaptions = () => false;
  f.controller.captionsChanged(false);
  assert.ok(!('preview' in f.controller.state()));
  assert.equal(f.events.has('partial'), false);
  f.ports.inputCaptions = () => true;
  f.controller.captionsChanged(true);
  old('旧回调');
  assert.ok(!('preview' in f.controller.state()));
  const fresh = f.events.get('partial');
  fresh('新字幕');
  const final = '完整'.repeat(100) + '结束';
  f.final(final);
  fresh('迟到');
  assert.equal(f.controller.state().phase, 'captured');
  assert.ok(f.controller.state().preview.endsWith('结束') && f.controller.state().preview.length <= 128);
  assert.equal(f.events.has('partial'), false);
  f.controller.captionsChanged(false);
  f.controller.captionsChanged(true);
  assert.ok(!('preview' in f.controller.state()));
  assert.deepEqual(f.sent, []);
  f.key('ptt_end');
  await drain();
  assert.deepEqual(f.sent, [final]);
});

test('输入字幕取消、错误、重新按下和关闭都释放监听，迟到回调和空 final 不可提交', async t => {
  const f = await fixture(t);
  f.ports.inputCaptions = () => true;
  await f.hold();
  const old = f.events.get('partial');
  assert.ok(old);
  old('临时');
  f.controller.cancel(f.controller.state().id);
  assert.equal(f.events.has('partial'), false);
  await f.hold();
  old('旧会话');
  assert.ok(!('preview' in f.controller.state()));
  f.events.get('partial')('不能兜底');
  f.key('ptt_end');
  f.final(' ');
  await drain();
  assert.equal(f.controller.state().reason, 'empty');
  await f.hold();
  f.events.get('partial')('私密');
  f.error('capture_failed');
  assert.equal(f.events.has('partial'), false);
  assert.ok(!('preview' in f.controller.state()));
  await f.hold();
  f.events.get('partial')('不保留');
  f.controller.close();
  assert.equal(f.events.size, 0);
  assert.equal(f.controller.state(), null);
  assert.deepEqual(f.sent, []);
});

test('组合键隔离旧原生事件，松键仅提交一次，换键取消未完成输入', async t => {
  const f = await fixture(t);
  const monitor = f.ports.combo;
  const old = f.events.get('key');
  let action;
  const combo = { accelerator: 'Control+Shift+V', modifiers: 5, code: 9 };
  f.ports.combo = {
    reset() { monitor.reset(); action = undefined; }, held: () => true,
    bind(value, send) { assert.deepEqual(value, combo); action = send; return true; },
  };
  f.controller.enable(combo);
  await drain();
  assert.equal(f.keys.at(-1).key, 'none');
  old('ptt_prepare'); old('ptt_start');
  await f.hold();
  assert.equal(f.controller.state(), null);
  const saved = action;
  action('ptt_prepare'); action('ptt_start');
  await drain();
  f.events.get('level')(1);
  assert.equal(f.controller.state()?.phase, 'listening');
  action('ptt_end');
  f.final('组合键提交');
  await drain();
  assert.deepEqual(f.sent, ['组合键提交']);
  assert.equal(f.begun.length, 1);
  action('ptt_prepare'); action('ptt_start');
  await drain();
  f.events.get('level')(1);
  f.ports.combo.bind = monitor.bind;
  f.controller.enable(voiceBinding('right_option'));
  await drain();
  assert.equal(action, undefined);
  saved('ptt_end');
  f.final('旧快捷键');
  assert.equal(f.controller.state(), null);
  assert.deepEqual(f.sent, ['组合键提交']);
  assert.equal(f.begun.length, 1);
});

test('录入后取消，恢复同一快捷键也不接受暂停前排队的回调', async t => {
  const f = await fixture(t);
  const old = f.events.get('key');
  f.controller.reset();
  f.controller.enable(voiceBinding('left_option'));
  await drain();
  old('ptt_prepare');
  old('ptt_start');
  await drain();
  assert.deepEqual(f.calls, []);
  await f.hold();
  assert.equal(f.controller.state()?.phase, 'listening');
});
