import { z } from 'zod';
import { voiceKey, voiceKeys } from './dictation.ts';

const symbols: Record<string, string> = { 'Control+': '⌃', 'Alt+': '⌥', 'Shift+': '⇧', 'Command+': '⌘' };
const sides = {
  left_control: '左⌃', right_control: '右⌃', left_option: '左⌥', right_option: '右⌥',
  left_shift: '左⇧', right_shift: '右⇧', left_command: '左⌘', right_command: '右⌘',
};
const ordered = Object.keys(sides) as (keyof typeof sides)[];

export function modifierChord(keys: string[]) {
  const match = ordered.filter(key => keys.includes(key));
  return match.length === keys.length && match.length >= 2 && match.length <= 4 ? match.join('+') : '';
}

function physicalKeys(value: string) {
  if (!value.startsWith('left_') && !value.startsWith('right_')) return;
  const keys = value.split('+');
  if (modifierChord(keys) === value) return keys as (keyof typeof sides)[];
}
// macOS HIToolbox/Events.h, kVK_ANSI_* and kVK_Space.
const codes: Record<string, number> = {
  A: 0, S: 1, D: 2, F: 3, H: 4, G: 5, Z: 6, X: 7, C: 8, V: 9, B: 11,
  Q: 12, W: 13, E: 14, R: 15, Y: 16, T: 17, 1: 18, 2: 19, 3: 20, 4: 21,
  6: 22, 5: 23, 9: 25, 7: 26, 8: 28, 0: 29, O: 31, U: 32, I: 34, P: 35,
  L: 37, J: 38, K: 40, N: 45, M: 46, Space: 49,
};
const reserved = new Set([
  'Command+Space', 'Alt+Command+Space', 'Control+Space', 'Control+Alt+Space', 'Control+Command+Space',
  'Control+Command+Q', 'Control+Command+F', 'Control+Shift+Command+Q',
  'Alt+Command+D', 'Alt+Command+H', 'Alt+Command+V', 'Alt+Shift+Command+V',
  'Control+C', 'Control+Z', 'Control+D',
  ...Array.from('ACFHLMNOPQRSTVWXZ', key => 'Command+' + key),
  ...Array.from('3456NQSTVWZ', key => 'Shift+Command+' + key),
  ...Array.from('3456', key => 'Control+Shift+Command+' + key),
]);

export function parseCombo(value: string) {
  if (typeof value !== 'string' || reserved.has(value)) return;
  const keys = physicalKeys(value);
  if (keys) return { accelerator: value, codes: keys.map(key => voiceKeys[key].code) };
  const parts = /^(Control\+)?(Alt\+)?(Shift\+)?(Command\+)?([A-Z0-9]|Space)$/.exec(value);
  if (!parts) return;
  const [, control, alt, shift, command, key] = parts;
  if (!control && !alt && !command) return;
  const modifiers = (control ? 1 : 0) | (alt ? 2 : 0) | (shift ? 4 : 0) | (command ? 8 : 0);
  return { accelerator: value, code: codes[key!]!, modifiers };
}

export function voiceBinding(value: string) {
  const single = voiceKey.safeParse(value);
  if (single.success) return { accelerator: single.data, codes: [voiceKeys[single.data].code] };
  return parseCombo(value);
}

export const voiceShortcut = z.string().refine(value => !!voiceBinding(value));

export function shortcutLabel(value: string): string {
  const single = voiceKey.safeParse(value);
  if (single.success) return voiceKeys[single.data].label;
  const keys = physicalKeys(value);
  if (keys) return keys.map(key => sides[key]).join('');
  return value.replace(/[A-Za-z]+\+/g, part => symbols[part] ?? part);
}
