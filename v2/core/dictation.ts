import { z } from 'zod';

export const voiceKeys = {
  left_option: { label: '左 Option', code: 58 },
  right_option: { label: '右 Option', code: 61 },
  fn: { label: 'Fn', code: 63 },
  left_control: { label: '左 Control', code: 59 },
  right_control: { label: '右 Control', code: 62 },
  left_shift: { label: '左 Shift', code: 56 },
  right_shift: { label: '右 Shift', code: 60 },
  left_command: { label: '左 Command', code: 55 },
  right_command: { label: '右 Command', code: 54 },
} as const;
export type VoiceKey = keyof typeof voiceKeys;
export const voiceKey = z.enum(Object.keys(voiceKeys) as VoiceKey[]);

export const previewLimit = 128;

export const dictationState = z.union([
  z.object({ id: z.uuid(), phase: z.enum(['starting', 'recognizing']) }).strict(),
  z.object({
    id: z.uuid(), phase: z.enum(['listening', 'captured']), preview: z.string().min(1).max(previewLimit).optional(),
  }).strict(),
  z.object({
    id: z.uuid(), phase: z.literal('error'),
    reason: z.enum(['denied', 'offline', 'unavailable', 'empty', 'timeout', 'send', 'shortcut']),
  }).strict(),
]);
export type DictationState = z.infer<typeof dictationState>;

export function activeDictation(state?: DictationState | null) {
  return state && state.phase !== 'error' ? state : undefined;
}
