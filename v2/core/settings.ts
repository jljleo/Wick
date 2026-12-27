import { z } from 'zod';
import { failure, modelCommand, modelSnapshot } from './model.ts';

export const settingsRequest = z.union([modelCommand, z.object({ type: z.literal('quit') }).strict()]);
export type SettingsRequest = z.infer<typeof settingsRequest>;
const sequence = z.number().int().nonnegative();
export const settingsView = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('ready'), sequence, model: modelSnapshot }).strict(),
  z.object({ kind: z.literal('unreadable'), sequence }).strict(),
]);
export const settingsResult = z.union([
  settingsView, z.object({ kind: z.literal('error'), error: failure }).strict(),
  z.object({ kind: z.literal('quitting') }).strict(),
]);
export type SettingsView = z.infer<typeof settingsView>;
export type SettingsResult = z.infer<typeof settingsResult>;
export interface SettingsBridge {
  run(request: SettingsRequest): Promise<SettingsResult>;
  subscribe(listener: (view: SettingsView) => void): () => void;
}
