import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { createVoiceCombo } from '../main/voice-combo.ts';

const chord = { accelerator: 'Control+Shift+V', code: 9, modifiers: 5 };
function fixture() {
  const keys = new Map(), sessions = [], actions = [];
  const shortcut = {
    register(key, handler) {
      if (keys.has(key)) return false;
      keys.set(key, handler);
      return true;
    },
    unregister(key) { assert.ok(keys.delete(key)); },
  };
  const combo = createVoiceCombo(shortcut, args => {
    const child = Object.assign(new EventEmitter(), {
      stdin: new PassThrough(), stdout: new PassThrough(), args, killed: false,
      kill() { this.killed = true; },
    });
    sessions.push(child);
    return child;
  });
  return { combo, keys, sessions, actions, bind: () => combo.bind(chord, event => actions.push(event)) };
}

test('a voice combo reserves only its own accelerator and never takes an occupied key', () => {
  const { combo, keys, bind } = fixture();
  keys.set('Escape', () => {});
  assert.ok(combo.reserve(chord));
  const reserved = keys.get(chord.accelerator);
  reserved();
  assert.equal(combo.held(), false);
  assert.ok(bind());
  assert.equal(keys.get(chord.accelerator), reserved);
  combo.reset();
  assert.deepEqual([...keys.keys()], ['Escape']);
  keys.set(chord.accelerator, () => {});
  assert.equal(combo.reserve(chord), false);
  assert.equal(bind(), false);
  combo.reset();
  assert.equal(keys.size, 2);
});

test('Escape cancels immediately and blocks repeat until the primary key is released', () => {
  const { combo, keys, sessions, actions, bind } = fixture();
  bind();
  const press = keys.get(chord.accelerator);
  press();
  sessions[0].stdout.write('held\ncancel\n');
  assert.equal(combo.held(), false);
  press();
  assert.equal(sessions.length, 1);
  sessions[0].stdout.write('released\n');
  sessions[0].emit('close', 0);
  assert.deepEqual(actions, ['ptt_prepare', 'ptt_start', 'cancel']);
  press();
  assert.equal(sessions.length, 2);
  combo.reset();
});

test('a combo prepares once, ignores key repeat and ends exactly once on physical release', () => {
  const { combo, keys, sessions, actions, bind } = fixture();
  assert.ok(bind());
  const press = keys.get(chord.accelerator);
  press(); press();
  assert.equal(sessions.length, 1);
  const child = sessions[0];
  assert.deepEqual(child.args.slice(0,3), ['--watch-voice-key', '9', '5']);
  assert.deepEqual(actions, ['ptt_prepare']);
  child.stdout.write('hel');
  assert.equal(combo.held(), false);
  child.stdout.write('d\n');
  assert.equal(combo.held(), true);
  press();
  child.stdout.write('released\n');
  child.emit('close', 0);
  assert.equal(combo.held(), false);
  assert.deepEqual(actions, ['ptt_prepare','ptt_start','ptt_end']);
  press();
  sessions[1].emit('close', 1);
  assert.equal(actions.at(-1), 'cancel');
  combo.reset();
  assert.equal(keys.size, 0);
});

test('rebind drops stale key events, a watcher failure cancels without submitting', () => {
  const { combo, keys, sessions, actions, bind } = fixture();
  bind();
  const old = keys.get(chord.accelerator);
  old();
  sessions[0].stdout.write('held\n');
  combo.reset();
  assert.equal(sessions[0].killed, true);
  bind();
  old();
  sessions[0].stdout.write('released\n');
  assert.equal(sessions.length, 1);
  keys.get(chord.accelerator)();
  sessions[1].stdout.write('held\n');
  sessions[0].emit('close', 0);
  assert.ok(combo.held());
  sessions[1].emit('error', new Error('error'));
  assert.equal(combo.held(), false);
  assert.deepEqual(actions, ['ptt_prepare','ptt_start','ptt_prepare','ptt_start','cancel']);
  combo.reset();
});

test('物理修饰键在绑定后才检测，不占用 Electron 注册，重复使用同一监听并隔离旧事件', async () => {
  const { combo, keys, sessions, actions, bind } = fixture();
  const pair = { accelerator: 'left_control+left_option', codes: [59, 58] };
  const ready = combo.reserve(pair);
  assert.equal(keys.size, 0);
  const child = sessions[0];
  child.stdout.write('ready\n');
  assert.ok(await ready);
  assert.equal(child.stdin.read(), null);
  combo.reset(pair);
  assert.ok(combo.bind(pair, action => actions.push(action)));
  assert.equal(sessions.length, 1);
  assert.equal(child.stdin.read().toString(), 'arm\n');
  assert.deepEqual(child.args, ['--watch-voice-modifiers', '59', '58']);
  child.stdout.write('prepare\ncancel\npre');
  child.stdout.write('pare\nheld\n');
  assert.ok(combo.held());
  child.stdout.write('released\n');
  assert.equal(combo.held(), false);
  assert.ok(bind());
  assert.ok(child.killed);
  child.stdout.write('prepare\nheld\n');
  child.emit('close', 0);
  assert.deepEqual(actions, ['ptt_prepare','cancel','ptt_prepare','ptt_start','ptt_end']);
  combo.reset();
});

test('无法创建或启动纯修饰键检测时不可保存，重置终止待命进程', async () => {
  const pair = { accelerator: 'left_control+left_option', codes: [59, 58] };
  const broken = createVoiceCombo({}, () => { throw new Error('spawn'); });
  assert.equal(await broken.reserve(pair), false);
  for (const stop of ['error', 'close', 'reset']) {
    const { combo, sessions } = fixture();
    const ready = combo.reserve(pair);
    if (stop === 'reset') combo.reset();
    else sessions[0].emit(stop, 1);
    assert.equal(await ready, false);
    assert.ok(sessions[0].killed);
  }
});
