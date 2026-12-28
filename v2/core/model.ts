import { z } from 'zod';

export const level = z.enum(['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']);
export const authMethod = z.enum(['oauth', 'api_key']);
export const providerId = z.string().regex(/^[a-z0-9][a-z0-9-]{0,79}$/);
export const modelId = z.string().min(1).max(300).regex(/^[^\x00-\x1f]+$/);
export const selection = z.object({ providerId, modelId, thinkingLevel: level.optional() }).strict();
export type Selection = z.infer<typeof selection>;
export type Level = z.infer<typeof level>;
export type AuthMethod = z.infer<typeof authMethod>;
export const providerIssue = z.enum(['offline', 'reconnect', 'denied', 'limited', 'empty', 'timeout', 'storage']);
export type ProviderIssue = z.infer<typeof providerIssue>;
export const modelStatus = z.enum(['setup', 'ready', 'reconnect', 'unavailable']);
export type ModelStatus = z.infer<typeof modelStatus>;
export const modelInfo = z.object({
  id: modelId, name: z.string().min(1).max(300), levels: z.array(level),
}).strict();
export type ModelInfo = z.infer<typeof modelInfo>;
export const providerInfo = z.object({
  id: providerId, name: z.string().min(1).max(120), methods: z.array(authMethod),
  method: authMethod.optional(), issue: providerIssue.optional(), models: z.array(modelInfo),
  disabledModels: z.array(modelInfo).optional(),
}).strict();
export type ProviderInfo = z.infer<typeof providerInfo>;

export function sameModel(a: Selection | null, b: Selection) {
  return a?.providerId === b.providerId && a.modelId === b.modelId;
}

const operation = { providerId, operationId: z.uuid() };
const option = z.enum(['browser', 'copy_code', 'device-code']);
const step = z.discriminatedUnion('kind', [
  z.object({ id: z.uuid(), kind: z.enum(['waiting', 'secret', 'account', 'gateway', 'manual_code']) }).strict(),
  z.object({ id: z.uuid(), kind: z.literal('device'), code: z.string().regex(/^[a-zA-Z0-9 -]{2,32}$/) }).strict(),
  z.object({ id: z.uuid(), kind: z.literal('select'), options: z.array(option).min(1).max(3) }).strict(),
]);
export const authState = z.object({ ...operation, method: authMethod, step }).strict();
export type AuthState = z.infer<typeof authState>;
export const modelCommand = z.discriminatedUnion('type', [
  z.object({ type: z.literal('read') }).strict(),
  z.object({ type: z.literal('start'), providerId, method: authMethod }).strict(),
  z.object({ type: z.literal('answer'), ...operation, stepId: z.uuid(), value: z.string().min(1).max(8192) }).strict(),
  z.object({ type: z.literal('cancel'), ...operation }).strict(),
  z.object({ type: z.literal('save-models'), providerId,
    changes: z.array(z.object({ modelId, enabled: z.boolean() }).strict()).min(1),
  }).strict(),
  z.object({ type: z.literal('refresh'), providerId }).strict(),
  z.object({ type: z.literal('select'), selection }).strict(),
  z.object({ type: z.literal('test') }).strict(),
  z.object({ type: z.literal('stop-test') }).strict(),
  z.object({ type: z.literal('disconnect'), providerId, confirm: z.literal(true) }).strict(),
]);
export type ModelCommand = z.infer<typeof modelCommand>;
export const failure = z.enum([...providerIssue.options, 'invalid', 'unsafe', 'busy', 'unsupported', 'stale',
  'cancelled', 'unavailable', 'auth', 'model', 'truncated', 'closing',
  'missing-session', 'bad-request', 'quota', 'rate-limit', 'service-error', 'model-not-found']);
export type Failure = z.infer<typeof failure>;
const connection = z.object({
  ...operation, state: z.enum(['saved', 'failed', 'cancelled']), error: failure.optional(),
}).strict();
export type Connection = z.infer<typeof connection>;
export const modelSnapshot = z.object({
  revision: z.number().int().nonnegative(), selection: selection.nullable(), providers: z.array(providerInfo),
  status: modelStatus, notice: z.literal('adjusted').optional(), auth: authState.optional(),
  connection: connection.optional(), test: z.enum(['running', 'passed', ...failure.options]).optional(),
  refreshing: z.array(providerId), saving: z.boolean(),
}).strict();
export type ModelSnapshot = z.infer<typeof modelSnapshot>;
