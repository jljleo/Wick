import assert from 'node:assert/strict';
import test from 'node:test';

import { parseCombo, shortcutLabel, voiceShortcut } from '../core/voice-shortcut.ts';

test('voice shortcuts accept only physical modifiers and canonical, non-reserved combos', () => {
  for (const [value, label] of Object.entries({
    left_option: '左 Option', right_option: '右 Option', left_command: '左 Command', right_command: '右 Command',
    left_control: '左 Control', right_control: '右 Control', left_shift: '左 Shift', right_shift: '右 Shift', fn: 'Fn',
  })) {
    assert.equal(voiceShortcut.parse(value), value);
    assert.equal(shortcutLabel(value), label);
    assert.equal(parseCombo(value), undefined);
  }
  for (const [accelerator, code, modifiers, label] of [
    ['Control+Shift+V', 9, 5, '⌃⇧V'], ['Alt+Space', 49, 2, '⌥Space'],
    ['Control+Alt+Shift+Command+0', 29, 15, '⌃⌥⇧⌘0'], ['Alt+A', 0, 2, '⌥A'],
  ]) {
    assert.equal(voiceShortcut.parse(accelerator), accelerator);
    assert.deepEqual(parseCombo(accelerator), { accelerator, code, modifiers });
    assert.equal(shortcutLabel(accelerator), label);
  }
  for (const value of ['', 'V', 'Space', 'Alt', 'Escape', 'Alt+Escape', 'Control+Shift', 'Shift+V', 'Alt+v',
    'Alt+V\n', 'Alt+Alt+V', 'Shift+Control+V', 'Ctrl+V', 'Command+Space', 'Control+Space',
    'Command+W', 'Command+Q', 'Command+V', 'Command+C', 'Command+X', 'Command+Z', 'Shift+Command+3',
    'Control+Command+Q', 'Command+R', 'Command+A', 'Command+S', 'Control+Shift+Command+4', 'Alt+constructor', '__proto__', 'toString']) {
    assert.equal(voiceShortcut.safeParse(value).success, false, value);
    assert.equal(parseCombo(value), undefined, value);
  }
  for (const value of [null, 9, ['fn'], { accelerator: 'Alt+A', code: 0 }]) {
    assert.equal(voiceShortcut.safeParse(value).success, false);
    assert.equal(parseCombo(value), undefined);
  }
});

test('纯修饰组合保留物理键，顺序固定，拒绝重复、混合与非法键', () => {
  for (const [value, codes, label] of [
    ['left_control+left_option', [59, 58], '左⌃左⌥'],
    ['right_control+left_option', [62, 58], '右⌃左⌥'],
    ['left_control+right_option', [59, 61], '左⌃右⌥'],
    ['left_shift+right_command', [56, 54], '左⇧右⌘'],
    ['left_control+right_option+right_shift+left_command', [59,61,60,55], '左⌃右⌥右⇧左⌘'],
  ]) {
    assert.equal(voiceShortcut.parse(value), value);
    assert.deepEqual(parseCombo(value), { accelerator: value, codes });
    assert.equal(shortcutLabel(value), label);
  }
  for (const value of ['left_control+left_control','left_control+fn','left_option+left_control',
    'left_control+V','left_control+__proto__','left_control+', 'left_control+right_control+left_option+right_option+left_shift']) {
    assert.equal(voiceShortcut.safeParse(value).success, false);
  }
});
