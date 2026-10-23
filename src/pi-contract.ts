import { z } from 'zod';
import { managerResultSchema, taskMutationResultSchema, taskMutationSchema } from './domain.ts';

export const piSettingsSchema = z.object({
  version: z.literal(1), provider: z.string().trim().max(160), model: z.string().trim().max(200),
  thinkingLevel: z.enum(['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']).default('medium'),
  timeoutMinutes: z.number().int().min(1).max(30), maxTurns: z.number().int().min(2).max(40),
}).strict();
export type PiSettings = z.infer<typeof piSettingsSchema>;
export type AgentModelSettings = PiSettings;
export const defaultPiSettings = (): PiSettings => ({ version: 1, provider: '', model: '', thinkingLevel: 'medium', timeoutMinutes: 5, maxTurns: 16 });
export const piCatalogSchema = z.array(z.object({ id: z.string(), name: z.string(),
  authTypes: z.array(z.enum(['api_key', 'oauth'])),
  models: z.array(z.object({ id: z.string(), name: z.string(), thinkingLevels: z.array(z.enum(['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'])) })), configured: z.boolean(),
  warning: z.string().max(500).optional(),
}));
export type PiCatalog = z.infer<typeof piCatalogSchema>;
export const piPromptSchema = z.object({
  type: z.enum(['text', 'secret', 'select', 'manual_code']), message: z.string(),
  options: z.array(z.object({ id: z.string(), label: z.string() })),
});
export type PiPrompt = z.infer<typeof piPromptSchema>;
export type PiAuthState = { state: 'idle' } | { state: 'running'; message: string; url: string | null; code: string | null; prompt: PiPrompt | null }
  | { state: 'succeeded' | 'failed' | 'cancelled'; message: string };
export type PiSnapshot = { settings: PiSettings; catalog: PiCatalog; locked: boolean; configurationLocked?:boolean; available: boolean; detail: string; auth: PiAuthState; authProvider: string | null };
export type AgentState = PiSnapshot;
const piRunBase = { cwd: z.string().min(1), prompt: z.string().max(1_000_000), runDirectory: z.string().min(1) };
export const piRunSchema = z.discriminatedUnion('kind', [
  z.object({ ...piRunBase, kind: z.literal('manager') }).strict(),
]);
const taskHostResultSchema = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), value: taskMutationResultSchema }).strict(),
  z.object({ ok: z.literal(false), error: z.string().min(1).max(1000) }).strict(),
]);
export const piWorkerInputSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('inspect'), directory: z.string() }).strict(),
  z.object({ kind: z.literal('login'), directory: z.string(), provider: z.string(), authType: z.enum(['api_key', 'oauth']) }).strict(),
  z.object({ kind: z.literal('logout'), directory: z.string(), provider: z.string().min(1).max(160) }).strict(),
  z.object({ kind: z.literal('auth_reply'), value: z.string().max(16000) }).strict(),
  z.object({ kind: z.literal('task_result'), requestId: z.uuid(), result: taskHostResultSchema }).strict(),
  z.object({ kind: z.literal('run'), directory: z.string(), settings: piSettingsSchema, request: piRunSchema }).strict(),
  z.object({ kind: z.literal('stop') }).strict(),
]);
export type PiWorkerInput = z.infer<typeof piWorkerInputSchema>;
export const piWorkerOutputSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('catalog'), catalog: piCatalogSchema }),
  z.object({ kind: z.literal('auth'), message: z.string(), url: z.string().nullable(), code: z.string().nullable() }),
  z.object({ kind: z.literal('prompt'), prompt: piPromptSchema.nullable() }),
  z.object({ kind: z.literal('event'), event: z.object({ kind: z.enum(['status', 'message', 'command', 'change', 'error']), text: z.string(), exitCode: z.number().nullable() }) }),
  z.object({ kind: z.literal('task_request'), requestId: z.uuid(), mutation: taskMutationSchema }),
  z.object({ kind: z.literal('result'), result: managerResultSchema.nullable() }),
  z.object({ kind: z.literal('done') }),
  z.object({ kind: z.literal('error'), message: z.string() }),
]);
export type PiWorkerOutput = z.infer<typeof piWorkerOutputSchema>;
