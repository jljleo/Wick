import { z } from 'zod';

const order = z.array(z.enum(['codex', 'wick'])).min(1).max(2)
  .refine(items => items.includes('wick') && new Set(items).size === items.length);
const connection = z.object({
  enabled: z.boolean(), consentAcceptedAt: z.iso.datetime().nullable(),
}).strict();
export const externalSettingsSchema = z.object({
  codex: connection, developerToolOrder: order, confirmedProjectPaths: z.array(z.string().startsWith('/')),
}).strict().refine(value => !value.codex.enabled || !!value.codex.consentAcceptedAt);

export const externalUpdateSchema = z.object({
  codex: connection.partial({ consentAcceptedAt: true }).optional(),
  developerToolOrder: order.optional(),
}).strict().refine(value => !!(value.codex || value.developerToolOrder))
  .refine(value => !value.codex?.enabled || !!value.codex.consentAcceptedAt);

export type ExternalSettings = z.infer<typeof externalSettingsSchema>;
export type ExternalUpdate = z.infer<typeof externalUpdateSchema>;
export type CodexEnvironment = { version: string | null; loggedIn: boolean; desktopInstalled: boolean };
export type ExternalState = Omit<ExternalSettings, 'confirmedProjectPaths'> & { environment: CodexEnvironment | null };
