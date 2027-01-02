import { z } from 'zod';
import { failure, modelCommand, modelSnapshot } from './model.ts';
import { voiceShortcut } from './voice-shortcut.ts';
import { preference, preferences } from './home.ts';

export const settingsRequest = z.union([modelCommand, z.object({ type: z.literal('quit') }).strict(),
  z.object({ type: z.literal('voice-key-recording'), id: z.uuid(), active: z.boolean() }).strict(),
  z.object({ type: z.literal('voice-key'), value: voiceShortcut, id: z.uuid().optional() }).strict()
    .refine(command => command.id !== undefined || command.value === 'left_option'),
  z.object({ type: z.literal('preference'), key: preference, value: z.boolean() }).strict()]);
export type SettingsRequest = z.infer<typeof settingsRequest>;
const sequence = z.number().int().nonnegative();
export const settingsView = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('ready'), sequence, model: modelSnapshot, preferences: preferences.optional() }).strict(),
  z.object({ kind: z.literal('unreadable'), sequence }).strict(),
]);
export const settingsResult = z.union([
  settingsView, z.object({ kind: z.literal('error'), error: failure }).strict(),
  z.object({ kind: z.literal('recording') }).strict(),
  z.object({ kind: z.literal('quitting') }).strict(),
]);
export type SettingsView = z.infer<typeof settingsView>;
export type SettingsResult = z.infer<typeof settingsResult>;
export interface SettingsBridge {
  run(request: SettingsRequest): Promise<SettingsResult>;
  subscribe(listener: (view: SettingsView) => void, showModel: () => void): () => void;
}
