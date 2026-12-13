import { z } from 'zod';

export const thinkingLevelSchema = z.enum(['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']);
export type ThinkingLevel = z.infer<typeof thinkingLevelSchema>;
export const piModelSelectionSchema = z.object({
  provider: z.string().trim().max(160),
  model: z.string().trim().max(200),
  thinkingLevel: thinkingLevelSchema.default('medium'),
}).strict();
export type PiModelSelection = z.infer<typeof piModelSelectionSchema>;

const runLimits = {
  timeoutMinutes: z.number().int().min(1).max(30),
  maxTurns: z.number().int().min(2).max(40),
};
export const piSettingsSchema = z.object({
  version: z.literal(3), agent: piModelSelectionSchema, ...runLimits,
}).strict();
const dualSettingsSchema = z.object({ version: z.literal(2), manager: piModelSelectionSchema,
  worker: piModelSelectionSchema, ...runLimits }).strict();
const legacyPiSettingsSchema = z.object({ version: z.literal(1), ...piModelSelectionSchema.shape, ...runLimits }).strict();
export type PiSettings = z.infer<typeof piSettingsSchema>;
export type AgentModelSettings = PiSettings;
export const piExecutionSettingsSchema = piModelSelectionSchema.extend(runLimits);
export type PiExecutionSettings = z.infer<typeof piExecutionSettingsSchema>;
export const defaultPiSettings = (): PiSettings => ({ version: 3,
  agent: { provider: '', model: '', thinkingLevel: 'medium' }, timeoutMinutes: 5, maxTurns: 16 });
export function parseStoredPiSettings(raw: unknown): PiSettings {
  const current = piSettingsSchema.safeParse(raw);
  if (current.success) return current.data;
  const dual = dualSettingsSchema.safeParse(raw);
  if (dual.success) return { version: 3, agent: dual.data.manager,
    timeoutMinutes: dual.data.timeoutMinutes, maxTurns: dual.data.maxTurns };
  const legacy = legacyPiSettingsSchema.parse(raw);
  return { version: 3, agent: { provider: legacy.provider, model: legacy.model, thinkingLevel: legacy.thinkingLevel },
    timeoutMinutes: legacy.timeoutMinutes, maxTurns: legacy.maxTurns };
}

export const piCatalogSchema = z.array(z.object({ id: z.string(), name: z.string(),
  authTypes: z.array(z.enum(['api_key', 'oauth'])),
  models: z.array(z.object({ id: z.string(), name: z.string(), thinkingLevels: z.array(thinkingLevelSchema),
    supportsImage: z.boolean().default(false) }).strict()), configured: z.boolean(),
  warning: z.string().max(500).optional(),
}).strict());
export type PiCatalog = z.infer<typeof piCatalogSchema>;
export const piPromptSchema = z.object({
  type: z.enum(['text', 'secret', 'select', 'manual_code']), message: z.string(),
  options: z.array(z.object({ id: z.string(), label: z.string() }).strict()),
}).strict();
export type PiPrompt = z.infer<typeof piPromptSchema>;
export type PiAuthState = { state: 'idle' } | { state: 'running'; message: string; url: string | null; code: string | null; prompt: PiPrompt | null }
  | { state: 'cancelling' | 'succeeded' | 'failed' | 'cancelled'; message: string };
export type PiSnapshot = { settings: PiSettings; catalog: PiCatalog; locked: boolean; configurationLocked?:boolean; backgroundRefresh?: boolean; available: boolean; detail: string; auth: PiAuthState; authProvider: string | null };
export type AgentState = PiSnapshot;
export const piWorkerInputSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('inspect'), directory: z.string(), mode: z.enum(['cache', 'auto', 'force']).optional() }).strict(),
  z.object({ kind: z.literal('probe'), directory: z.string(), provider: z.string().min(1).max(160), model: z.string().min(1).max(200) }).strict(),
  z.object({ kind: z.literal('login'), directory: z.string(), provider: z.string(), authType: z.enum(['api_key', 'oauth']) }).strict(),
  z.object({ kind: z.literal('logout'), directory: z.string(), provider: z.string().min(1).max(160) }).strict(),
  z.object({ kind: z.literal('auth_reply'), value: z.string().max(16000) }).strict(),
  z.object({ kind: z.literal('stop') }).strict(),
  z.object({
    kind: z.literal('complete_json'),
    directory: z.string(),
    provider: z.string().min(1).max(160),
    model: z.string().min(1).max(200),
    thinkingLevel: thinkingLevelSchema.default('low'),
    systemPrompt: z.string().min(1).max(8000),
    userPrompt: z.string().min(1).max(32000),
  }).strict(),
]);
export type PiWorkerInput = z.infer<typeof piWorkerInputSchema>;
export const piWorkerOutputSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('catalog'), catalog: piCatalogSchema }).strict(),
  z.object({ kind: z.literal('probe_result'), ok: z.boolean(), message: z.string().max(500) }).strict(),
  z.object({ kind: z.literal('auth'), message: z.string(), url: z.string().nullable(), code: z.string().nullable() }).strict(),
  z.object({ kind: z.literal('prompt'), prompt: piPromptSchema.nullable() }).strict(),
  z.object({ kind: z.literal('done') }).strict(),
  z.object({ kind: z.literal('auth_state'), provider: z.string(), configured: z.boolean() }).strict(),
  z.object({ kind: z.literal('error'), message: z.string() }).strict(),
  z.object({
    kind: z.literal('complete_result'),
    rawText: z.string().max(64000),
    usage: z.object({
      inputTokens: z.number().int().nonnegative(),
      outputTokens: z.number().int().nonnegative(),
      totalTokens: z.number().int().nonnegative(),
    }).strict().optional(),
  }).strict(),
]);
export type PiWorkerOutput = z.infer<typeof piWorkerOutputSchema>;
